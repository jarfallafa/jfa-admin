// Längd, vikt och föräldrarnas längd från samtyckesformuläret i Jotform – för spelarprofilerna i JFA Admin (Spelarutveckling) och import till ClubFlow.
// Bara för inloggade admins. Inget sparas i JFA Admin: uppgifterna läses direkt från Jotform och skickas till den som frågar.
// Föräldrarnas längd tas bara med när familjen svarat Ja på samtyckesfrågan.
const FORM = '262795066340057';
const ALLOWED = /^https:\/\/((jfa-)?admin\.jarfallafa\.se|jfa-admin(-[a-z0-9-]+)?\.vercel\.app|app\.theclubflow\.com)$/;
const hd = k => (k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: 'Bearer ' + k });

async function isAdmin(req, url, key) {
  const jwt = (req.headers.authorization || '').replace(/^Bearer /, ''); if (!jwt) return false;
  const u = await fetch(url + '/auth/v1/user', { headers: { apikey: key, Authorization: 'Bearer ' + jwt } });
  if (!u.ok) return false; const { id } = await u.json();
  const m = await fetch(`${url}/rest/v1/members?id=eq.${id}&select=role,approved`, { headers: hd(key) });
  const rows = await m.json(); const [row] = Array.isArray(rows) ? rows : [];
  return !!row && row.approved === true && ['admin', 'owner'].includes(String(row.role).toLowerCase());
}
async function jot(path, key) {
  for (const host of ['https://eu-api.jotform.com', 'https://api.jotform.com']) {
    const r = await fetch(`${host}${path}${path.includes('?') ? '&' : '?'}apiKey=${encodeURIComponent(key)}`);
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.responseCode === 200) return j.content;
    if (!host.includes('eu-')) throw new Error('Jotform: ' + (j.message || r.status));
  }
}
// Samtyckesrutnätet: Ja/Nej per rad. Går svaret inte att läsa säkert blir det null, aldrig ett gissat ja.
function samtycke(a) {
  const x = Object.values(a).find(q => /^samtycke \(/i.test(String(q.text || '').trim())); if (!x) return () => null;
  let rows = x.drows || x.mrows || []; if (typeof rows === 'string') { try { rows = JSON.parse(rows); } catch (e) { rows = rows.split('|').map(t => ({ text: t })); } }
  rows = (Array.isArray(rows) ? rows : Object.values(rows || {})).map(r => String(r && r.text != null ? r.text : r));
  return re => {
    const i = rows.findIndex(r => re.test(r)); let v = null; const an = x.answer;
    if (Array.isArray(an)) v = i >= 0 ? an[i] : null;
    else if (an && typeof an === 'object') { const k = Object.keys(an).find(k => re.test(k)); v = k != null ? an[k] : i >= 0 ? an[i] : null; }
    const t = Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]; const ja = t.some(z => /^ja$/i.test(z.trim())), nej = t.some(z => /^nej$/i.test(z.trim()));
    return ja && !nej ? true : nej && !ja ? false : null;
  };
}
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Authorization'); }
  if (req.method === 'OPTIONS') return res.status(204).end();
  res.setHeader('Cache-Control', 'no-store');
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY, JOTFORM_API_KEY } = process.env;
  try {
    if (!(await isAdmin(req, SUPABASE_URL, SUPABASE_SERVICE_KEY))) return res.status(403).json({ error: 'Bara admin' });
    const subs = (await jot(`/form/${FORM}/submissions?limit=1000&orderby=created_at`, JOTFORM_API_KEY) || []).filter(s => s.status !== 'DELETED');
    const latest = new Map();
    for (const s of subs) {
      const a = s.answers || {}; const by = n => Object.values(a).find(x => x.name === n) || {};
      const nm = by('q3_fullname1').answer || {}; const first = String(nm.first || '').trim(), last = String(nm.last || '').trim(); if (!first) continue;
      const dob = String((by('q4_datetime2').answer || {}).datetime || '').slice(0, 10);
      const consent = /^ja/i.test(String(by('4Samtycker').answer || ''));
      const sm = samtycke(a);
      const row = { id: String(s.id || ''), at: String(s.created_at || ''), w: sm(/välmående/i), sk: sm(/skador/i), bild: sm(/bilder/i), first, last, dob, team: String(by('lag').answer || '').trim(), height: num(by('spelarensLangd').answer), weight: num(by('spelarensVikt').answer),
        consentParents: consent, father: consent ? num(by('q12_number10').answer) : null, mother: consent ? num(by('q14_number12').answer) : null, sent: String(s.created_at || '').slice(0, 10) };
      const k = (first + ' ' + last).toLowerCase() + '|' + dob;
      if (!latest.has(k) || latest.get(k).sent <= row.sent) latest.set(k, row); // senaste inskicket per spelare
    }
    res.status(200).json({ count: latest.size, rows: [...latest.values()] });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
