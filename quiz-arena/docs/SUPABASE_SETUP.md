# Supabase setup

Quiz Arena uses the existing RepoMed email/password or Google Auth session. It loads the same `supabase-config.js` client used by the repository. Run the three Quiz Arena migrations in timestamp order, including the shared-account migration, in the SQL Editor or with Supabase CLI. The browser uses the existing public anon/publishable key; never use a service-role key.

Realtime must be enabled for `arena_room_participants`, `arena_games`, and `arena_answers`; the migration adds these tables to `supabase_realtime`. Configure the site's production URL in Supabase Auth URL settings. For local development, use `http://localhost:5500`.

If migration application reports that a table is already in the publication, remove that duplicate publication statement and continue; it does not affect table creation. A currently signed-in RepoMed user is required; anonymous sessions are rejected by the Arena registration RPC.
