# Database schema

All new objects use the `arena_` prefix in `public`, avoiding changes to RepoMed's existing PYQ/payment data. The migration creates players, subjects, questions, admins, rooms, participants, games, ordered game questions with server timestamps, answers/evaluations, finalized results, and an achievements extension table.

Direct browser table access is revoked except scoped Realtime reads. Client mutations and sensitive reads use `SECURITY DEFINER` RPCs with a fixed search path and explicit identity/room/host checks. Answer keys stay in `arena_questions`, which has no client read policy; `arena_game_state` returns keys only during review. Scores are written from the evaluation function, never accepted from the browser.
