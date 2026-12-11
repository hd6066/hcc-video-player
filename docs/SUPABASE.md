# Supabase (optional AI backend)

Only the optional AI feature uses Supabase: `supabase/functions/video-ai/index.ts`.
Library data, playlists, settings and media stay on the device (Dexie DB `hcc-video-player`). No SQL tables are needed.

## Deploy from the Supabase dashboard (works on a phone)
1. Supabase project > Edge Functions > Create function, name `video-ai`, paste the contents of `supabase/functions/video-ai/index.ts`, Deploy. Leave "Verify JWT" on.
2. Project settings > Edge Functions > Secrets, add:
   - `AI_API_KEY` = your AI provider key (server only, never in the app)
   - `AI_API_URL` = chat-completions URL, e.g. `https://api.openai.com/v1/chat/completions`
   - `AI_MODEL` = e.g. `gpt-4o-mini`
   - `AI_ACCESS_TOKEN` = any long random string (recommended: stops a leaked anon key from spending your credit)
3. In the app: Settings > AI. Enable, endpoint `https://<project>.supabase.co/functions/v1/video-ai`, the project's public anon key, and the same access token. Press "Test connection" (free, does not call the AI provider).

Or with the CLI: `supabase functions deploy video-ai` and `supabase secrets set ...`.

## Notes
- Actions: ping, summary, chapters, ask, translate. The provider must support JSON mode (`response_format: json_object`) on chat completions.
- Verified with a mock provider (token check, all actions, timestamp parsing). Not yet run against a real provider.
- The daily limit in the app is a client-side convenience, not a security control. The access token and your provider's own spending limit are the real protection.
- No speech-to-text: transcripts come only from subtitle tracks.
