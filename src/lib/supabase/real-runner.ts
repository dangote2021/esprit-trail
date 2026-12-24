// ====== Real runner data — shared types ======
// Audit 23-12-2026, C4 : plusieurs écrans (Coach IA, éligibilité UTMB sur les
// courses, éligibilité des dossards en jeu) calculaient leurs chiffres à
// partir de MY_RUNS/ME — la persona de démo figée dans lib/data/me.ts — pour
// TOUT utilisateur, connecté ou non.
//
// Types partagés par les deux variantes de fetch (volontairement dans leur
// propre fichier, sans aucun import Supabase) :
//   - real-runner-server.ts : Server Components / Route Handlers.
//   - real-runner-client.ts : Client Components ("use client").
// Les garder séparées évite qu'un Client Component qui n'a besoin que de la
// variante client tire par erreur `next/headers` (via lib/supabase/server.ts)
// dans son bundle — Next.js refuse ce cas au build.

export type RealRunLike = { date: string; distance: number; elevation: number };

export type RealRunnerData = {
  runs: RealRunLike[];
  utmbIndex: number | null;
  itraIndex: number | null;
  xp: number | null;
};

export type RealProfileRow = {
  utmb_index: number | null;
  itra_performance_index: number | null;
  xp: number | null;
};

export function toRunnerData(
  runsData: unknown[] | null,
  profileData: RealProfileRow | null,
): RealRunnerData {
  return {
    runs: (runsData ?? []) as RealRunLike[],
    utmbIndex: profileData?.utmb_index ?? null,
    itraIndex: profileData?.itra_performance_index ?? null,
    xp: profileData?.xp ?? null,
  };
}
