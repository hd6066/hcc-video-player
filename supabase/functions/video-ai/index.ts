// Supabase Edge Function (Deno): backend for the optional AI module.
// NOT deployed or tested in this build. Deploy: supabase functions deploy video-ai
// Secrets: supabase secrets set AI_API_KEY=... AI_API_URL=https://api.openai.com/v1/chat/completions AI_MODEL=gpt-4o-mini
// Works with any OpenAI-compatible chat-completions endpoint. Keep verify_jwt enabled.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const RULES = 'Use ONLY the transcript provided. Never invent facts. If the transcript does not contain the answer, say so. Timestamps are in [mm:ss] or [h:mm:ss] form.';

async function chat(system: string, user: string, jsonMode = false): Promise<string> {
  const r = await fetch(Deno.env.get('AI_API_URL') ?? 'https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('AI_API_KEY')}` },
    body: JSON.stringify({
      model: Deno.env.get('AI_MODEL') ?? 'gpt-4o-mini', temperature: 0.2,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  if (!r.ok) throw new Error(`AI provider error ${r.status}`);
  return (await r.json()).choices[0].message.content as string;
}

const toSec = (s: string) => s.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
const langName = (l: string) => (l === 'hi' ? 'Hindi' : 'English');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const b = await req.json();
    const text: string = (b.text ?? '').slice(0, 120_000);
    switch (b.action) {
      case 'summary': {
        const how = b.mode === 'short' ? 'a short summary (3-5 sentences)' : b.mode === 'detailed' ? 'a detailed structured summary' : 'a bullet list of key points, each with its [timestamp]';
        return json({ result: await chat(`${RULES} Write ${how} in ${langName(b.lang)}.`, text) });
      }
      case 'chapters': {
        const out = await chat(`${RULES} Detect topic transitions and return JSON {"chapters":[{"t":"mm:ss","title":"..."}]} with 3-15 chapters. t must be a timestamp that appears in the transcript.`, text, true);
        const arr = (JSON.parse(out).chapters ?? []).map((c: { t: string; title: string }) => ({ t: toSec(String(c.t)), title: c.title }));
        return json({ result: arr });
      }
      case 'ask': {
        const out = await chat(`${RULES} Answer in ${langName(b.lang)}. Return JSON {"answer":"...","refs":[{"t":"mm:ss","quote":"short quote from transcript"}]}. If unknown, answer that the transcript does not say.`, `Transcript:\n${text}\n\nQuestion: ${String(b.question).slice(0, 500)}`, true);
        const j = JSON.parse(out);
        return json({ result: { answer: j.answer, refs: (j.refs ?? []).map((r: { t: string; quote: string }) => ({ t: toSec(String(r.t)), quote: r.quote })) } });
      }
      case 'translate': {
        const lines: string[] = (b.lines ?? []).slice(0, 60);
        const out = await chat(`Translate each subtitle line to ${langName(b.to)}. Keep meaning, keep order. Return JSON {"lines":[...]} with exactly ${lines.length} strings.`, JSON.stringify(lines), true);
        return json({ result: JSON.parse(out).lines });
      }
      default: return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
