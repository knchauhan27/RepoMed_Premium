# RepoMed Quiz Arena

An isolated static HTML/CSS/vanilla JavaScript multiplayer quiz area backed by the same Supabase Auth session as RepoMed PYQs, plus Postgres RPCs and Realtime. Existing PYQ pages and tables are not changed. The app uses a prefixed `arena_` schema in `public`.

## Run locally

1. Sign in to RepoMed using the existing email/password or Google sign-in. Quiz Arena loads `../supabase-config.js` and reuses the same Supabase client/session.
2. Apply `supabase/migrations/20261126000000_quiz_arena.sql`, followed by the room-code fix and shared-account migration (`20261126001000` and `20261126002000`) in order. In an already configured SQL Editor project, run each migration's contents once in order.
3. Run `supabase/seed/arena_questions.sql`. This creates 380 demo items (15 MCQ + 5 short answer per subject) focused on curriculum-topic recognition/recall; they are not clinically validated exam material.
4. From the repository root run `python3 -m http.server 5500`, then open `http://localhost:5500/quiz-arena/`. If signed out, choose **Sign in or create an account**; the existing RepoMed flow returns you to the arena afterward.
5. Admins open `/quiz-arena/admin.html`; grant access by running `insert into public.arena_admins(user_id) values ('AUTH-USER-UUID');` in the trusted SQL Editor. To find the UUID, use Auth > Users.

The database seeds contain starter/demo questions. They are not validated exam material; qualified educators should review them before formal assessment.

## Deploy

Deploy this repository as a static site through Vercel or Netlify with the repository root as the publish directory. The arena reuses the root Supabase client configuration and account session. Apply all three migrations and the seed to the target Supabase project, then add the production hostname to Supabase Auth URL settings. The anon key is public by design; RLS and RPC authorization provide the security boundary.

## Game behavior

The database selects 15 MCQs and 5 short-answer questions at game start, shuffles them, records shared server timestamps, and accepts answers only before the deadline. All players read the same remaining time from the `arena_game_clock` RPC; client wall clocks are not used for the game timer. SQL functions evaluate exact normalized synonyms and calculate score/speed bonus server side. Correct answers are only included in a response during the review phase. RPC locks make answer submission and state transitions idempotent. Realtime subscriptions refresh room/game state, with clients polling the shared clock once per second as a synchronization fallback. Final results are written once and global all-time, weekly, and monthly boards read completed games.

## Question format for admin JSON

`arena_questions.answer_key` is the correct option index 1–4 for MCQs. For short answers it is an array such as `[ {"canonical":"Miosis","accepted":["miosis","pupillary constriction"],"marks":1} ]`. The short-answer comparison is deterministic normalized exact matching; no AI service is involved.

## Bulk upload from Excel

The admin page accepts `.csv` and `.json`; it does not read `.xlsx` directly. Download `quiz-arena/question-upload-template.csv`, open it in Excel, add one question per row, then use **Save As → CSV UTF-8 (Comma delimited)**. In `/quiz-arena/admin.html`, choose **Import CSV or JSON** and select the saved CSV.

Use these columns exactly: `subject`, `topic`, `question_type`, `difficulty`, `question`, `option_a`, `option_b`, `option_c`, `option_d`, `correct_option`, `answer_key_json`, `explanation`, `is_active`, `time_limit_seconds`. Subject must match a RepoMed subject name. `question_type` is `mcq` or `short_answer`; difficulty is `Easy`, `Medium`, or `Hard`. MCQs need all four options and `correct_option` as A–D (or 1–4). Leave `answer_key_json` blank for MCQs. Short-answer rows leave the option and correct-option columns blank and use JSON in `answer_key_json`, for example:

```json
[{"canonical":"Epidemiology","accepted":["epidemiology"],"marks":1},{"canonical":"Biostatistics","accepted":["biostatistics","biometry"],"marks":1}]
```

`is_active` is optional (defaults to `true`); use `false` for a question you want to keep inactive. `time_limit_seconds` is optional and accepts `20` or `30`; it defaults to 20 for MCQs and 30 for short answers. Keep commas and line breaks in cells normally—Excel will quote those cells when saving CSV. CSV imports create new questions; JSON imports continue to support updates when an item includes an `id`.

## Limitations / operational notes

Room presence is inferred from recent activity timestamps; closing a tab may take up to 45 seconds to appear offline. Arena display names come from RepoMed account metadata (up to 20 characters); email is stored for account identity but is not shown to other players. Only room host controls start/close/remove players in this release. Realtime and database behavior require applying the migrations and seed; they cannot work from static files alone.
