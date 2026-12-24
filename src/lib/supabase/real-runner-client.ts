"use client";

// ====== Real runner data (Client Components) ======
// Voir real-runner.ts pour le contexte. Résout elle-même l'utilisateur
// courant ; renvoie `null` si pas de session ou si Supabase n'est pas
// configuré (mode preview sans env vars, etc.) — jamais d'exception
// propagée, même contrat que lib/supabase/badges.ts / quests.ts.

import { getSupabaseBrowserClient } from "./client";
import { toRunnerData, type RealProfileRow, type RealRunnerData } from "./real-runner";

export type { RealRunLike, RealRunnerData } from "./real-runner";

export async function fetchRealRunnerDataClient(): Promise<RealRunnerData | null> {
  try {
    const sb = getSupabaseBrowserClient();
    const { data: userData } = await sb.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) return null;

    const [runsRes, profileRes] = await Promise.all([
      sb.from("runs").select("date, distance, elevation").eq("user_id", userId),
      sb
        .from("profiles")
        .select("utmb_index, itra_performance_index, xp")
        .eq("id", userId)
        .maybeSingle(),
    ]);
    return toRunnerData(runsRes.data, profileRes.data as RealProfileRow | null);
  } catch {
    return null;
  }
}
