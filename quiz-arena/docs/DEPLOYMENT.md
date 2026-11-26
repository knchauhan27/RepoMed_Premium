# Deployment

Deploy the repository root as a static website on Vercel or Netlify. Set the publish directory to the root (no build command required). Quiz Arena uses the root `supabase-config.js` client and the same signed-in account as the PYQ repository. Apply the three Quiz Arena migrations and question seed to the target project, then allow the production host and `/quiz-arena/**` return path in Supabase Auth redirect URLs.

Never configure the Supabase service-role key as a frontend build variable. No Node application server or AI API is used.
