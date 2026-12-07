# Supabase

Only the optional AI feature uses Supabase: `supabase/functions/video-ai/index.ts` (NOT deployed/tested).

```
supabase functions deploy video-ai
supabase secrets set AI_API_KEY=... AI_API_URL=https://api.openai.com/v1/chat/completions AI_MODEL=gpt-4o-mini
```
Keep verify_jwt enabled. The API key lives only in server secrets; the frontend never holds it.
Actions: summary, chapters, ask, translate. No SQL tables are required. All library data is local (Dexie DB `hcc-video-player`).
