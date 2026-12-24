# Schéma réel Supabase — baseline du 23/12/2026

**Pourquoi ce fichier.** Le dossier `supabase/migrations/` est significativement désynchronisé de l'état réel du projet Supabase "ravito" (`kymhcdxcyrpwyxbtgrdt`) — constat de l'audit du 23/12/2026 (`AUDIT-23-12-2026.md`, 🟠). Par exemple les tables de messagerie (`messages`, `conversations`, `conversation_members`) n'existent dans aucun fichier de migration, et les policies RLS réelles de `runs`/`profiles` ont divergé de `0001_initial_schema.sql` au fil des correctifs appliqués directement en base.

Ce fichier n'est **pas une migration rejouable** : c'est un export de référence, généré par introspection directe (`information_schema` / `pg_catalog`) de la base en production au 23/12/2026, pour que ce repo redevienne une source de vérité fiable sur *ce qui existe vraiment*. Prochaine étape suggérée (pas faite ici, pour ne pas improviser une refonte du dossier `migrations/` sans validation) : soit régénérer une vraie baseline `0001` rejouable à partir de cet état réel, soit au minimum garder ce fichier à jour à chaque changement de schéma fait directement en base.

Postgres 17.6. 17 tables dans `public`, toutes avec RLS activé (vérifié : `0 rows` sur une requête listant les tables sans RLS).

---

## Tables

### badges (40 lignes)
```
id text not null
name text not null
description text not null
icon text not null
rarity text not null
category text not null
xp_reward integer not null default 0
global_unlock_rate numeric(5,2) not null default 0
```
- PK : `badges_pkey (id)`
- RLS : `badges_read_public` — SELECT `{anon,authenticated}` : `true`

### coach_plans (0 ligne)
```
id uuid not null default uuid_generate_v4()
user_id uuid not null
goal text not null
target_date date
total_weeks integer not null
plan_data jsonb not null
status text not null default 'active'
current_week integer not null default 1
created_at timestamptz not null default now()
updated_at timestamptz not null default now()
```
- PK : `coach_plans_pkey (id)` · FK : `user_id → profiles(id) ON DELETE CASCADE`
- Index : `coach_plans_user_id_idx`
- RLS (self uniquement) : `coach_plans_select_self` / `coach_plans_insert_self` / `coach_plans_update_self` / `coach_plans_delete_self` — toutes `auth.uid() = user_id`
- **Note** : table prête côté DB mais 0 ligne — aucun code applicatif actuel n'écrit dans `coach_plans` (le Coach IA stocke le plan généré côté client, cf. C4 de l'audit). Table probablement prévue pour une future persistance serveur des plans.

### conversation_members (9 lignes)
```
conversation_id uuid not null
user_id uuid not null
role text not null default 'member'
joined_at timestamptz default now()
last_read_at timestamptz default now()
muted boolean default false
```
- PK : `(conversation_id, user_id)` · FK → `conversations(id) CASCADE`, `profiles(id) CASCADE`
- Index : `conversation_members_user_idx`
- RLS : `Members read each other` (SELECT, `public`) via `is_conversation_member(...)` · `Members self-update last_read` (UPDATE, self) · `Members self-leave` (DELETE, self)

### conversations (4 lignes)
```
id uuid not null default uuid_generate_v4()
type text not null
name text
avatar text
description text
created_by uuid not null
last_message_at timestamptz default now()
last_message_preview text
last_message_author_id uuid
created_at timestamptz default now()
```
- PK : `conversations_pkey (id)` · FK : `created_by → profiles(id) ON DELETE SET NULL`, `last_message_author_id → profiles(id) ON DELETE SET NULL`
- Index : `conversations_last_message_at_idx`, `idx_conversations_created_by`, `idx_conversations_last_message_author_id`
- RLS : `Members read their conversations` (SELECT, membre) · `Authenticated users create conversations` (INSERT, `created_by = auth.uid()`) · `Admins update their conversations` (UPDATE, rôle `admin` dans `conversation_members`)

### guilde_members (6 lignes)
```
guilde_id uuid not null
user_id uuid not null
role text not null default 'member'
joined_at timestamptz not null default now()
```
- PK : `(guilde_id, user_id)` · FK → `guildes(id) CASCADE`, `profiles(id) CASCADE`
- Index : `guilde_members_user_id_idx`
- RLS : `guilde_members_read_all` (SELECT, `public`, `true`) · `guilde_members_insert_self` / `guilde_members_delete_self` (self uniquement)
- **Rappel audit (🟠)** : `guilde_members_insert_self` ne vérifie que `auth.uid() = user_id`, jamais `guildes.join_rule` — raccourci MVP assumé (cf. `guildes.ts:188-193`), pas corrigé seul sans discussion produit (file de demandes / codes d'invitation à concevoir).

### guildes (2 lignes)
```
id uuid not null default uuid_generate_v4()
name text not null
emoji text not null default '⚔️'
tagline text
description text
category text
location text
max_members integer not null default 20
join_rule text not null default 'open'
captain_id uuid not null
vibe text[] not null default '{}'
created_at timestamptz not null default now()
```
- PK : `guildes_pkey (id)` · FK : `captain_id → profiles(id) ON DELETE SET NULL`
- Index : `guildes_captain_id_idx`
- RLS : `guildes_read_all` (SELECT, `public`, `true`) · `guildes_create_any` (INSERT, `captain_id = auth.uid()`) · `guildes_update_captain` (UPDATE, capitaine uniquement)

### messages (10 lignes)
```
id uuid not null default uuid_generate_v4()
conversation_id uuid not null
author_id uuid not null
text text not null
attachment jsonb
created_at timestamptz default now()
edited_at timestamptz
deleted_at timestamptz
```
- PK : `messages_pkey (id)` · FK → `conversations(id) CASCADE`, `author_id → profiles(id) ON DELETE SET NULL`
- Index : `idx_messages_author_id`, `messages_conversation_created_idx`
- RLS : `Members read messages` (SELECT, membre de la conversation) · `Members send messages` (INSERT, auteur = soi + membre) · `Authors edit/delete own messages` (UPDATE, auteur uniquement — **pas de policy DELETE dédiée**, le "delete" se fait via `deleted_at` soft-delete sous l'UPDATE policy)

### profiles (10 lignes)
```
id uuid not null
username text not null
display_name text not null
avatar text default '🏃'
xp integer not null default 0
weekly_target integer not null default 3
weekly_progress integer not null default 0
streak integer not null default 0
mode text not null default 'adventure'
loot_style text not null default 'gamer'
joined_at timestamptz not null default now()
updated_at timestamptz not null default now()
utmb_index integer
utmb_category_index jsonb
itra_performance_index integer
itra_level integer
watches text[] not null default '{}'
```
- PK : `profiles_pkey (id)` · FK : `id → auth.users(id) ON DELETE CASCADE` · UNIQUE : `username`
- RLS : `profiles_read_all` (SELECT, `public`, `true` — **vérifié intentionnel/safe**, aucune colonne sensible dans la liste ci-dessus) · `profiles_insert_self` / `profiles_update_self` (self uniquement)
- **Hardening 23/12/26 (cette session)** : `utmb_index` / `itra_performance_index` / `utmb_category_index` étaient lus par plusieurs écrans réels (profil public, classement officiel UTMB/ITRA, quêtes) mais jamais écrits par aucun code applicatif (`TrailIndices.tsx` restait 100 % localStorage). Fix : `TrailIndices.tsx` synchronise désormais ces colonnes vers Supabase quand l'utilisateur est authentifié (avec backfill ponctuel des saisies locales antérieures). Voir PR de cette session.

### push_subscriptions (0 ligne)
```
id uuid not null default gen_random_uuid()
user_id uuid not null
endpoint text not null
p256dh text not null
auth text not null
user_agent text
created_at timestamptz not null default now()
last_sent_at timestamptz
```
- PK : `push_subscriptions_pkey (id)` · FK : `user_id → auth.users(id) ON DELETE CASCADE` · UNIQUE : `(user_id, endpoint)`
- Index : `idx_push_subscriptions_user`
- RLS : `users manage own push subs` (ALL, `public`, `user_id = auth.uid()`) — une seule policy couvre SELECT/INSERT/UPDATE/DELETE
- **Note** : 0 ligne — fonctionnalité notifications push probablement pas encore branchée côté client (aucun abonnement enregistré à ce jour).

### quest_definitions (12 lignes)
```
id text not null
title text not null
description text not null
icon text
period text not null
target numeric not null
unit text not null
xp_reward integer not null default 0
active boolean not null default true
```
- PK : `quest_definitions_pkey (id)`
- RLS : `quest_definitions_read_public` (SELECT, `{anon,authenticated}`, `true`)

### runs (28 lignes)
```
id uuid not null default uuid_generate_v4()
user_id uuid not null
date timestamptz not null
title text not null
location text
distance numeric(6,2) not null
elevation integer not null default 0
duration integer not null
avg_pace text
terrain text
source text
external_id text
xp_earned integer not null default 0
polyline text
created_at timestamptz not null default now()
```
- PK : `runs_pkey (id)` · FK : `user_id → profiles(id) ON DELETE CASCADE` · UNIQUE : `(source, external_id)` (anti-doublon retry/sync, cf. `insertRun()`)
- Index : `runs_user_date_idx`
- RLS (**durcie en 2 étapes cette session, cf. C1 de l'audit** — l'ancienne `runs_read_all` autorisait `using(true)`, une lecture publique de TOUTES les colonnes y compris `location`/`polyline`) :
  - `runs_read_self` (SELECT, `public`) : `auth.uid() = user_id` — **remplace `runs_read_all`**
  - `runs_insert_self` / `runs_update_self` / `runs_delete_self` : `auth.uid() = user_id` (inchangées, déjà correctement scopées)
- **Vue publique associée** : `public.runs_public_stats` (voir section Vues) expose `user_id, distance, elevation, date` à `anon`/`authenticated` pour les 3 écrans qui ont besoin d'une lecture agrégée inter-utilisateurs (classements, stats de guilde, profil public) sans exposer `location`/`polyline`.

### user_badges (1 ligne)
```
user_id uuid not null
badge_id text not null
unlocked_at timestamptz not null default now()
run_id uuid
```
- PK : `(user_id, badge_id)` · FK → `badges(id) CASCADE`, `runs(id) ON DELETE SET NULL`, `profiles(id) CASCADE`
- Index : `user_badges_badge_id_idx`, `user_badges_run_id_idx`
- RLS : `user_badges_read_public` (SELECT, `public`, `true`) · `user_badges_insert_self` (self uniquement — **pas de policy UPDATE/DELETE**, les badges débloqués ne sont ni modifiables ni supprimables côté client, cohérent avec la logique métier)

### user_integrations (0 ligne)
```
user_id uuid not null
provider text not null
external_user_id text
access_token text not null
refresh_token text
expires_at timestamptz
scope text
connected_at timestamptz not null default now()
last_sync_at timestamptz
raw jsonb
```
- PK : `(user_id, provider)` · FK : `user_id → profiles(id) ON DELETE CASCADE`
- RLS (self uniquement, les 4 commandes) : `user_integrations_select_self` / `_insert_self` / `_update_self` / `_delete_self`
- **Note** : 0 ligne — cohérent avec le retrait de l'intégration Strava (PR `remove-strava-integration`) ; table conservée pour une future ré-intégration (Garmin/Coros/Suunto ?) mais actuellement inutilisée.
- ⚠️ Contient `access_token`/`refresh_token` en clair (`text`, pas de chiffrement colonne) — à garder à l'esprit si une intégration OAuth est réactivée un jour.

### user_off_races (2 lignes)
```
id uuid not null default uuid_generate_v4()
submitter_id uuid not null
name text not null
tagline text not null
location text not null
country text not null default 'France'
distance numeric not null
elevation integer not null
category text not null
vibe text not null
soul text
record_holder text
record_time text
cover text
status text not null default 'published'
created_at timestamptz default now()
```
- PK : `user_off_races_pkey (id)` · FK : `submitter_id → profiles(id) ON DELETE CASCADE`
- Index : `user_off_races_submitter_idx`
- RLS : lecture publique des courses `status = 'published'` (`anon`/`authenticated`) · soumission/édition/suppression réservées au `submitter_id`

### user_quests (96 lignes)
```
user_id uuid not null
quest_id text not null
progress numeric not null default 0
completed_at timestamptz
expires_at timestamptz not null
created_at timestamptz not null default now()
```
- PK : `(user_id, quest_id, expires_at)` · FK → `quest_definitions(id) CASCADE`, `profiles(id) CASCADE`
- Index : `user_quests_quest_id_idx`
- RLS (self uniquement, les 4 commandes)
- **Hardening 23/12/26 (session précédente)** : `syncQuests()` upsert la progression seule puis update conditionnel `completed_at` par quête fraîchement complétée — atomique côté Postgres, l'XP n'est plus re-crédité pour la même completion.

### user_races (1 ligne)
```
id uuid not null default uuid_generate_v4()
submitter_id uuid not null
name text not null
tagline text not null
location text not null
country text not null default 'France'
date timestamptz not null
distance numeric not null
elevation integer not null
category text not null
itra_points integer default 0
difficulty integer not null
official_url text
hero_image text
status text not null default 'published'
created_at timestamptz default now()
```
- PK : `user_races_pkey (id)` · FK : `submitter_id → profiles(id) ON DELETE CASCADE`
- Index : `user_races_date_idx`, `user_races_submitter_idx`
- RLS : même pattern que `user_off_races` (lecture publique si `published`, écriture self)

### user_wishlist_races (0 ligne)
```
user_id uuid not null
race_id text not null
added_at timestamptz default now()
```
- PK : `(user_id, race_id)` · FK : `user_id → profiles(id) ON DELETE CASCADE`
- RLS (self uniquement) : `Users read own wishlist` / `Users insert own wishlist` / `Users remove own wishlist`

---

## Vues

### `public.runs_public_stats`
```sql
SELECT user_id, distance, elevation, date FROM runs;
```
Créée le 23/12/2026 (fix C1, étape 1/2) — `with (security_invoker = false)`, propriétaire privilégié, donc reste lisible par `anon`/`authenticated` même après le verrouillage de `runs` elle-même. Grants : `SELECT` uniquement pour `anon`/`authenticated` (les privilèges par défaut Supabase sur les nouveaux objets du schéma `public` — INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER — ont été explicitement révoqués, cf. conversation du 23/12/26 : sans cette révocation, la vue étant auto-updatable, elle aurait permis de contourner les RLS de `runs` en écriture).

---

## Fonctions (schéma `public`)

| Fonction | Signature | Sécurité |
|---|---|---|
| `create_conversation` | `(p_type text, p_name text, p_avatar text, p_description text, p_member_ids uuid[]) → uuid` | DEFINER |
| `handle_new_user` | trigger | DEFINER |
| `handle_updated_at` | trigger | INVOKER |
| `increment_profile_xp` | `(p_user_id uuid, p_amount integer) → integer` | INVOKER |
| `is_conversation_member` | `(p_conversation_id uuid, p_user_id uuid) → boolean` | DEFINER |
| `touch_conversation_on_message` | trigger | DEFINER |
| `unread_count_for_user` | `→ integer` | DEFINER |

- `increment_profile_xp` : ajoutée le 23/12/2026 (migration `0003_increment_profile_xp.sql`, appliquée cette session — jamais jouée avant). `SECURITY INVOKER` explicite (soumise à `profiles_update_self`, aucune élévation de privilège). Grant initial Supabase incluait `anon` par défaut (même mécanisme que pour la vue ci-dessus) — révoqué, ne reste que `authenticated`/`service_role`/`postgres`.
- Les 5 fonctions `SECURITY DEFINER` (`create_conversation`, `handle_new_user`, `is_conversation_member`, `touch_conversation_on_message`, `unread_count_for_user`) n'ont pas été ré-auditées ligne à ligne cette session (hors périmètre de cet export de schéma) — à garder en tête pour un futur audit de sécurité si la messagerie ou l'onboarding évoluent.

---

## Écarts connus avec `supabase/migrations/`

- `0001_initial_schema.sql` documente `runs_read_public`/`runs_modify_self` sur `runs` — la réalité (avant le fix C1) était `runs_read_all`/`runs_insert_self`/`runs_update_self`/`runs_delete_self`, et après le fix C1 c'est `runs_read_self` (ci-dessus). Le fichier de migration n'a pas été mis à jour rétroactivement (changements faits directement en base via le SQL Editor, pas de nouvelle migration versionnée pour chaque étape du fix C1 — seule `0004_runs_public_stats_view.sql`, créée localement, documente la vue ; elle n'a jamais été poussée sur GitHub, cf. conversation).
- `messages`, `conversations`, `conversation_members`, `push_subscriptions`, `user_off_races`, `user_wishlist_races`, `coach_plans` n'apparaissent dans aucun fichier de `supabase/migrations/` alors qu'elles existent et sont utilisées (sauf `coach_plans`/`push_subscriptions`, provisionnées mais vides) en production.
- `0002_remove_strava_integration.sql` reconnaît lui-même ce problème de désynchronisation plus générale.

**Recommandation inchangée depuis l'audit** : regénérer une vraie baseline SQL rejouable à partir de cet état réel (ou a minima garder ce fichier à jour) avant de reprendre un développement actif qui dépendrait d'un schéma local cohérent (ex : tests, environnement de dev local Supabase).
