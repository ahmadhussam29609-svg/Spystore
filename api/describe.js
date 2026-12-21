// /api/describe — admin sahaja. Jana keterangan produk (EN + BM) guna Claude.
// Perlukan ANTHROPIC_API_KEY dalam Vercel.
const Anthropic = require('@anthropic-ai/sdk');
const { requireAdmin } = require('./_lib/auth');

const MAX_DESC = 160;
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

const SYSTEM = `You write product descriptions for SPYSTORE, a Malaysian online store that sells digital subscriptions (streaming, music, creative apps, game top-ups).
Write one short description of the product in English and one in Malay (natural Bahasa Malaysia as Malaysians write it, not Indonesian).
Each description is one or two sentences, at most ${MAX_DESC} characters, and says what the customer gets from the app or service.
Describe only well-known features of the named app. Do not mention prices, durations, stock, warranties or delivery times (the store shows these separately), and do not make up claims about the store.
Plain text only: no emoji, no quotation marks around the text, no markdown.`;

const SCHEMA = {
  type: 'object',
  properties: { desc: { type: 'string' }, desc_ms: { type: 'string' } },
  required: ['desc', 'desc_ms'],
  additionalProperties: false,
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!requireAdmin(req, res)) return;
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(503).json({ error: 'AI description is not set up yet: add ANTHROPIC_API_KEY in Vercel.' });
  }

  const b = req.body || {};
  const name = clip(b.name, 80);
  if (!name) return res.status(400).json({ error: 'Enter the product name first.' });
  const plans = (Array.isArray(b.plans) ? b.plans : []).slice(0, 10).map(o => clip(o && o.label, 40)).filter(Boolean);
  const facts = [
    `Product name: ${name}`,
    b.type ? `Account type: ${clip(b.type, 40)}` : '',
    b.category ? `Category: ${clip(b.category, 20)}` : '',
    plans.length ? `Plans: ${plans.join(', ')}` : '',
    b.notes ? `Notes from the store owner: ${clip(b.notes, 300)}` : '',
  ].filter(Boolean).join('\n');

  try {
    const client = new Anthropic();
    const msg = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: facts }],
    }, { timeout: 25000, maxRetries: 1 });

    if (msg.stop_reason === 'refusal') return res.status(422).json({ error: 'The AI could not write a description for this product.' });
    const text = (msg.content.find(c => c.type === 'text') || {}).text || '';
    let out;
    try { out = JSON.parse(text); } catch { out = null; }
    if (!out || !out.desc || !out.desc_ms) return res.status(502).json({ error: 'The AI reply was incomplete. Please try again.' });
    return res.status(200).json({ desc: clip(out.desc, 300), desc_ms: clip(out.desc_ms, 300) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: 'ANTHROPIC_API_KEY is invalid. Check it in Vercel.' });
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'Too many AI requests. Try again in a minute.' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: `AI service error (${e.status || 'network'}). Try again.` });
    console.error('describe', e);
    return res.status(500).json({ error: 'Could not generate a description.' });
  }
};
