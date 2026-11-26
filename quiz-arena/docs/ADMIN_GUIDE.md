# Admin guide

1. Sign into RepoMed using the shared email/password or Google account.
2. In Supabase Authentication > Users, copy that user's UUID.
3. In the SQL Editor, run `insert into public.arena_admins(user_id) values ('UUID');`.
4. Open `/quiz-arena/admin.html` in the same browser session.

The dashboard supports question listing, search, filtering, create/update/delete, JSON import, and export. The service-role key is not needed. The SQL authorization table cannot be modified from the browser.
