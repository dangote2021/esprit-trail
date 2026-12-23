-- ====== INCREMENT XP ATOMIQUE ======
-- Hardening 23/12/26 (post-audit) : lib/supabase/run-sync.ts#grantXp faisait
-- un read-then-write classique (select xp, puis update xp = ancienne_valeur
-- + montant). Deux syncs concurrents du même utilisateur (ex : deux onglets,
-- ou un retry réseau qui chevauche l'appel initial) peuvent tous les deux
-- lire la même valeur de départ et écraser le gain XP de l'autre — perte
-- d'XP silencieuse, jamais visible côté UI.
--
-- Cette fonction fait l'incrément dans la même requête SQL (xp = xp +
-- montant), donc atomique côté Postgres quel que soit le nombre d'appels
-- concurrents. Elle tourne en SECURITY INVOKER (comportement par défaut,
-- explicité ici) : elle est donc soumise à la policy RLS existante
-- `profiles_update_self` (auth.uid() = id) exactement comme l'update
-- côté client qu'elle remplace — aucune élévation de privilège introduite.
--
-- Le code appelant (run-sync.ts) tente d'abord cette RPC et, si elle
-- échoue (ex : migration pas encore jouée sur ce projet Supabase), retombe
-- sur l'ancien comportement read-then-write — donc ce fichier peut être
-- appliqué après le déploiement du code sans rien casser entre-temps.

create or replace function public.increment_profile_xp(p_user_id uuid, p_amount integer)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  new_xp integer;
begin
  if p_amount is null or p_amount <= 0 then
    select xp into new_xp from public.profiles where id = p_user_id;
    return coalesce(new_xp, 0);
  end if;

  update public.profiles
  set xp = xp + p_amount,
      updated_at = now()
  where id = p_user_id
  returning xp into new_xp;

  return new_xp;
end;
$$;

revoke all on function public.increment_profile_xp(uuid, integer) from public;
grant execute on function public.increment_profile_xp(uuid, integer) to authenticated;
