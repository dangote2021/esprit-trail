// ====== Real runner data (Server Components / Route Handlers) ======
// Voir real-runner.ts pour le contexte. `userId` vient typiquement de
// `await getSupabaseUser()` (lib/supabase/server.ts) — passer `null` si pas
// de session, la fonction renvoie alors `null` sans requête. Même contrat de
// repli silencieux que lib/supabase/badges.ts / quests.ts : `null` en cas
// d'échec, charge à l'appelant de retomber sur ses valeurs par défaut
// (jamais sur MY_RUNS/ME).

import { getSupabaseServerClient } from "./server";
import { toRunnerData, type RealProfileRow, type RealRunnerData } from "./real-runner";

export type { RealRunLike, RealRunnerData } from "./real-runner";

export async function fetchRealRunnerDataServer(
  userId: string | null,
): Promise<RealRunnerData | null> {
  if (!userId) return null;
  try {
    const supabase = await getSupabaseServerClient();
    const [runsRes, profileRes] = await Promise.all([
      supabase.from("runs").select("date, distance, elevation").eq("user_id", userId),
      supabase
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
