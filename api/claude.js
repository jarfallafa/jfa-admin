// Fråga Claude-rutan i JFA Admin. Sidan skickar samtalet hit, och den här funktionen frågar Claude API.
// Verktygen (läsa och ändra poster) körs i webbläsaren med användarens egen inloggning, aldrig här.
// Hemligheter finns bara som miljövariabler i Vercel: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_KEY.
export const config = { maxDuration: 60 };
const ALLOWED = /^https:\/\/((jfa-)?admin\.jarfallafa\.se|jfa-admin(-[a-z0-9-]+)?\.vercel\.app)$/;
const MODEL = 'claude-sonnet-5-6';
const hd = k => (k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: 'Bearer ' + k });

async function isAdmin(req, url, key) {
  const jwt = (req.headers.authorization || '').replace(/^Bearer /, ''); if (!jwt) return false;
  const u = await fetch(url + '/auth/v1/user', { headers: { apikey: key, Authorization: 'Bearer ' + jwt } });
  if (!u.ok) return false; const { id } = await u.json(); if (!id) return false;
  const rows = await (await fetch(`${url}/rest/v1/members?id=eq.${encodeURIComponent(id)}&select=role,approved`, { headers: hd(key) })).json();
  const row = Array.isArray(rows) ? rows[0] : null;
  return !!row && row.approved === true && ['admin', 'owner'].includes(String(row.role).toLowerCase());
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Bara POST' });
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY, ANTHROPIC_API_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) return res.status(500).json({ error: 'Miljövariabler saknas i Vercel.' });
  try {
    if (!(await isAdmin(req, SUPABASE_URL, SUPABASE_SERVICE_KEY))) return res.status(403).json({ error: 'Bara styrelse och ledning kan fråga Claude här.' });
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Claude är inte påslagen än. Nyckeln ANTHROPIC_API_KEY saknas i Vercel.' });
    const { messages, tools } = req.body || {};
    if (!Array.isArray(messages) || !messages.length || messages.length > 80 || JSON.stringify(req.body).length > 600000) return res.status(400).json({ error: 'Samtalet är för långt. Tryck på Ny och börja om.' });
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 6000, messages, ...(Array.isArray(tools) && tools.length ? { tools } : {}) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('Claude API', r.status, j.error && j.error.type, j.error && j.error.message);
      const t = r.status === 401 ? 'Nyckeln till Claude är fel. Kontrollera ANTHROPIC_API_KEY i Vercel.' : r.status === 429 || r.status === 529 ? 'Claude är upptagen just nu. Vänta en stund och försök igen.' : /credit/i.test(j.error?.message || '') ? 'Kontot hos Anthropic saknar saldo.' : 'Claude kunde inte svara. Försök igen.';
      return res.status(r.status === 429 || r.status === 529 ? 429 : 502).json({ error: t });
    }
    res.status(200).json({ content: j.content, stop_reason: j.stop_reason });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Claude kunde inte nås. Försök igen.' }); }
}
