// Node runtime with a 60s ceiling: Edge functions are cut off if the response
// hasn't started within ~25s, which longer prompts (Pillars deep dive) can hit.
export const maxDuration = 60

// First model that the API accepts wins. ANTHROPIC_MODEL (Vercel env) overrides,
// so a model retirement is a settings change, not a code change.
const MODELS = [...new Set([process.env.ANTHROPIC_MODEL, 'claude-sonnet-5-5', 'claude-sonnet-4-5'].filter(Boolean))]

async function ask(model, prompt, maxTokens) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

export async function POST(req) {
  try {
    const { prompt, maxTokens } = await req.json()
    if (!prompt) return Response.json({ error: 'No prompt' }, { status: 400 })
    if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: 'ANTHROPIC_API_KEY is not set' }, { status: 500 })
    const max = Math.min(Math.max(parseInt(maxTokens, 10) || 1024, 64), 2048)

    let last = null
    for (const model of MODELS) {
      const r = await ask(model, prompt, max)
      if (r.ok) {
        const text = r.data?.content?.find(b => b.type === 'text')?.text || ''
        return Response.json({ text })
      }
      last = r
      // Unknown or retired model: try the next one. Anything else (key, billing, overload) stops here.
      if (!(r.status === 404 || r.data?.error?.type === 'not_found_error')) break
    }
    const msg = last?.data?.error?.message || `API error ${last?.status || ''}`.trim()
    console.error('claude route:', last?.status, msg)
    return Response.json({ error: msg }, { status: 502 })
  } catch (err) {
    return Response.json({ error: err.message || 'Unknown error' }, { status: 500 })
  }
}
