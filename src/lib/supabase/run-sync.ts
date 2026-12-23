"use client";

// ====== SYNC SORTIES → SUPABASE + ATTRIBUTION QUÊTES/BADGES ======
// Hardening 05/09/26 : rapport de test panel — priorité moyenne signalée :
// `user_quests` (84 lignes) et `user_badges` (0 ligne) n'étaient écrits que
// par un script SQL de seed ponctuel, jamais par l'app. En creusant plus
// loin : le problème est encore plus en amont — les sorties saisies via
// /run/manual et /run/track (lib/manual-runs.ts) ne quittaient JAMAIS le
// localStorage de l'appareil. Résultat : /leaderboard, les badges et les
// quêtes ne voyaient jamais les sorties d'un vrai joueur, même actif — seules
// les personas de seed apparaissaient dans les vues Supabase.
//
// Ce module ferme la boucle. À chaque sortie enregistrée (voir l'appel dans
// lib/manual-runs.ts) :
//   1. écrit la sortie dans `runs` si l'utilisateur est authentifié ;
//   2. recalcule les badges réellement débloqués (même moteur pur que
//      lib/badges-engine.ts, déjà utilisé pour l'affichage) et insère les
//      nouveaux dans `user_badges` ;
//   3. recalcule la progression des quêtes actives (même logique que
//      lib/quest-progress.ts, déjà utilisée pour l'affichage) et la
//      persiste dans `user_quests`, en attribuant l'XP au profil uniquement
//      au moment précis où une quête ou un badge passe de non-complété à
//      complété (jamais deux fois pour la même completion).
//
// Best-effort partout : une sortie doit rester utilisable hors-ligne / sans
// compte (mode démo) — le localStorage (source de vérité pour l'UI Quêtes)
// n'attend jamais cette synchro, qui échoue silencieusement si l'utilisateur
// n'est pas connecté ou si une requête échoue en cours de route.

import { getSupabaseBrowserClient } from "./client";
import { computeUnlockedBadges } from "@/lib/badges-engine";
import { BADGES } from "@/lib/data/badges";
import { getQuests } from "@/lib/data/quests";
import { computeProgressFromRuns, type QuestRunLike } from "@/lib/quest-progress";
import type { ManualRun } from "@/lib/manual-runs";

async function getAuthenticatedUserId(): Promise<string | null> {
  try {
    const sb = getSupabaseBrowserClient();
    const { data } = await sb.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Étape 1 : écrit la sortie dans `runs`. Retourne l'id inséré (pour le FK
 *  optionnel `user_badges.run_id`), ou null si l'insertion échoue.
 *
 *  Hardening 23/12/26 (post-audit, doublons) : un retry réseau (l'insert
 *  réussit côté serveur mais la réponse n'arrive jamais côté client, qui
 *  réessaie) ou un futur appel en double à syncRunToSupabase() pour la même
 *  sortie créait jusqu'ici une ligne `runs` distincte à chaque fois (id
 *  généré par uuid_generate_v4(), aucune clé de déduplication) — double
 *  comptage dans le leaderboard, les badges et les quêtes.
 *
 *  `runs` a déjà une contrainte `unique(source, external_id)` (pensée à
 *  l'origine pour les imports Strava/Garmin). Pour manual/tracker,
 *  `external_id` restait toujours null, donc la contrainte ne protégeait
 *  rien ici (NULL <> NULL en SQL). On réutilise cette même contrainte, sans
 *  migration, en posant `external_id = "<user_id>:<run.id>"` — `run.id` est
 *  l'identifiant stable généré côté client à la saisie (cf. manual-runs.ts),
 *  le préfixe user_id élimine tout risque de collision entre deux comptes.
 *  `upsert()` sur ce conflict target : un retry/doublon met à jour la même
 *  ligne au lieu d'en créer une nouvelle. */
async function insertRun(userId: string, run: ManualRun): Promise<string | null> {
  const sb = getSupabaseBrowserClient();
  // `runs.source` n'accepte que garmin/coros/suunto/manual (contrainte en
  // base) — il n'existe pas de valeur "tracker" : les deux origines locales
  // (saisie manuelle et tracker natif Esprit Trail) sont donc enregistrées
  // sous "manual", la plus honnête des options existantes.
  const { data, error } = await sb
    .from("runs")
    .upsert(
      {
        user_id: userId,
        date: run.date,
        title: run.title,
        location: run.location ?? null,
        distance: run.distance,
        elevation: run.elevation,
        duration: run.duration,
        terrain: run.terrain ?? null,
        source: "manual",
        external_id: `${userId}:${run.id}`,
        polyline: run.polyline ?? null,
      },
      { onConflict: "source,external_id" },
    )
    .select("id")
    .single();
  if (error || !data) {
    console.error("[run-sync] insertRun", error);
    return null;
  }
  return data.id as string;
}

/** Étape 2 : diffuse les badges nouvellement débloqués dans `user_badges`.
 *  Retourne l'XP total des badges qui viennent d'être débloqués (0 si
 *  aucun nouveau). */
async function syncBadges(userId: string, runId: string | null): Promise<number> {
  const sb = getSupabaseBrowserClient();
  const [{ data: allRuns, error: runsError }, { data: profile }, { data: already }] =
    await Promise.all([
      sb.from("runs").select("distance, elevation").eq("user_id", userId),
      sb.from("profiles").select("streak").eq("id", userId).maybeSingle(),
      sb.from("user_badges").select("badge_id").eq("user_id", userId),
    ]);
  if (runsError) {
    console.error("[run-sync] syncBadges", runsError);
    return 0;
  }

  const unlocked = computeUnlockedBadges(
    allRuns ?? [],
    (profile as { streak: number | null } | null)?.streak,
  );
  const alreadyIds = new Set((already ?? []).map((b) => b.badge_id as string));
  const newlyUnlocked = [...unlocked].filter((id) => !alreadyIds.has(id));
  if (newlyUnlocked.length === 0) return 0;

  const { error: insertError } = await sb.from("user_badges").insert(
    newlyUnlocked.map((badgeId) => ({
      user_id: userId,
      badge_id: badgeId,
      run_id: runId,
    })),
  );
  if (insertError) {
    console.error("[run-sync] syncBadges insert", insertError);
    return 0;
  }

  return newlyUnlocked.reduce(
    (sum, id) => sum + (BADGES.find((b) => b.id === id)?.xpReward ?? 0),
    0,
  );
}

/** Étape 3 : recalcule et persiste la progression des quêtes actives.
 *  Retourne l'XP des quêtes qui viennent de passer complétées.
 *
 *  Hardening 06/09/26 : ce calcul se basait sur computeQuestProgress(), qui
 *  ne lit QUE le localStorage du navigateur (esprit_manual_runs). Résultat :
 *  la progression persistée dans Supabase (et l'XP qu'elle déclenche)
 *  dépendait de l'appareil/navigateur utilisé pour enregistrer la sortie,
 *  et divergeait silencieusement des vraies sorties dès qu'on changeait de
 *  device ou qu'on vidait le storage local. On lit maintenant les vraies
 *  sorties Supabase de l'utilisateur (déjà la source de vérité pour les
 *  badges, cf. syncBadges ci-dessus) via computeProgressFromRuns(). */
async function syncQuests(userId: string): Promise<number> {
  const sb = getSupabaseBrowserClient();
  const [{ data: existingRows, error }, { data: runRows, error: runsError }, { data: profileRow }] =
    await Promise.all([
      sb
        .from("user_quests")
        .select("quest_id, expires_at, completed_at")
        .eq("user_id", userId),
      sb.from("runs").select("date, distance, elevation").eq("user_id", userId),
      sb.from("profiles").select("utmb_index").eq("id", userId).maybeSingle(),
    ]);
  if (error) {
    console.error("[run-sync] syncQuests read", error);
    return 0;
  }
  if (runsError) {
    console.error("[run-sync] syncQuests runs", runsError);
  }
  const realRuns: QuestRunLike[] = (runRows ?? []) as QuestRunLike[];
  const utmbIndex = (profileRow as { utmb_index: number | null } | null)?.utmb_index ?? null;
  const existingByKey = new Map(
    (existingRows ?? []).map((r) => [
      `${r.quest_id}::${r.expires_at}`,
      r as { completed_at: string | null },
    ]),
  );

  // Hardening 23/12/26 (post-audit, race XP/quêtes) : l'ancien code calculait
  // `completed_at` à partir de `existingByKey` (une lecture figée au début de
  // cet appel) puis upsertait une ligne complète incluant cette valeur. Deux
  // syncs concurrents du même utilisateur (ex : deux onglets, ou un retry) qui
  // se chevauchent pouvaient tous les deux lire `wasCompleted = false`, et le
  // second à écrire écrasait le `completed_at` déjà posé par le premier avec
  // sa propre valeur recalculée depuis une vue tout aussi périmée — la quête
  // repassait "non complétée" puis se re-complétait plus tard, régénérant de
  // l'XP pour la même completion.
  //
  // Étape A : upsert la progression SEULE, sans jamais inclure `completed_at`
  // dans le payload. PostgREST ne génère une clause SET que pour les colonnes
  // présentes dans l'objet envoyé : cette écriture ne touche donc jamais
  // `completed_at`, quel que soit l'état de `existingByKey`.
  const progressRows = getQuests().map((quest) => ({
    user_id: userId,
    quest_id: quest.id,
    expires_at: quest.expiresAt,
    progress: computeProgressFromRuns(quest, realRuns, { utmbIndex }),
  }));
  const { error: upsertError } = await sb
    .from("user_quests")
    .upsert(progressRows, { onConflict: "user_id,quest_id,expires_at" });
  if (upsertError) {
    console.error("[run-sync] syncQuests upsert", upsertError);
    return 0;
  }

  // Étape B : pour chaque quête que notre lecture pense fraîchement
  // complétée, update conditionnel `completed_at is null`. Cette condition
  // est évaluée par Postgres au moment de l'écriture (pas au moment de notre
  // lecture plus haut) : c'est un compare-and-set atomique. Si un sync
  // concurrent a déjà posé `completed_at` entre-temps, cet update affecte 0
  // ligne (`won` vide) et on ne crédite pas l'XP une seconde fois.
  let xpGained = 0;
  for (const quest of getQuests()) {
    const progress = computeProgressFromRuns(quest, realRuns, { utmbIndex });
    const existing = existingByKey.get(`${quest.id}::${quest.expiresAt}`);
    const wasCompleted = !!existing?.completed_at;
    if (progress < quest.target || wasCompleted) continue;

    const { data: won, error: completeError } = await sb
      .from("user_quests")
      .update({ completed_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("quest_id", quest.id)
      .eq("expires_at", quest.expiresAt)
      .is("completed_at", null)
      .select("quest_id");
    if (completeError) {
      console.error("[run-sync] syncQuests complete", completeError);
      continue;
    }
    if (won && won.length > 0) xpGained += quest.xpReward;
  }
  return xpGained;
}

/** Hardening 23/12/26 (post-audit, race XP) : un read-then-write (select xp,
 *  puis update xp = ancienne_valeur + montant) perd silencieusement de l'XP
 *  quand deux syncs du même utilisateur se chevauchent (ex : deux onglets).
 *  On tente d'abord l'incrément atomique côté DB (migration
 *  0003_increment_profile_xp.sql, xp = xp + montant dans la même requête
 *  SQL). Si la RPC échoue — notamment si cette migration n'a pas encore été
 *  jouée sur ce projet Supabase — on retombe sur l'ancien comportement
 *  read-then-write, pour que ce code reste fonctionnel (juste pas encore
 *  parfaitement atomique) avant comme après l'application de la migration. */
async function grantXp(userId: string, amount: number) {
  if (amount <= 0) return;
  const sb = getSupabaseBrowserClient();

  const { error: rpcError } = await sb.rpc("increment_profile_xp", {
    p_user_id: userId,
    p_amount: amount,
  });
  if (!rpcError) return;
  console.warn(
    "[run-sync] grantXp: RPC increment_profile_xp indisponible, fallback read-then-write (migration 0003 appliquée ?)",
    rpcError,
  );

  const { data: profile } = await sb
    .from("profiles")
    .select("xp")
    .eq("id", userId)
    .maybeSingle();
  const currentXp = (profile as { xp: number | null } | null)?.xp ?? 0;
  await sb.from("profiles").update({ xp: currentXp + amount }).eq("id", userId);
}

/** Point d'entrée unique, appelé depuis lib/manual-runs.ts juste après
 *  l'écriture localStorage. Ne bloque jamais l'UI (fire-and-forget côté
 *  appelant) et ne fait rien si l'utilisateur n'est pas un vrai compte
 *  Supabase connecté (mode démo). */
export async function syncRunToSupabase(run: ManualRun): Promise<void> {
  const userId = await getAuthenticatedUserId();
  if (!userId) return;

  try {
    const runId = await insertRun(userId, run);
    const [badgeXp, questXp] = await Promise.all([
      syncBadges(userId, runId),
      syncQuests(userId),
    ]);
    await grantXp(userId, badgeXp + questXp);
  } catch (err) {
    console.error("[run-sync] syncRunToSupabase", err);
  }
}
