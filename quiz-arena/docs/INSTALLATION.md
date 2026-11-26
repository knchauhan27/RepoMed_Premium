# Installation

1. Sign in to RepoMed, using its existing email/password or Google flow.
2. Apply the Arena migration, room-code fix, and shared-account migration in timestamp order.
3. Apply the initial question seed in `supabase/seed/arena_questions.sql`.
4. Serve the repository root with `python3 -m http.server 5500` and open `/quiz-arena/`.

The browser requires a static HTTP origin; opening `index.html` as a `file:` URL is not supported.
