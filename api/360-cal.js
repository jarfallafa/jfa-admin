// Hämtar lagens kalendrar från 360Player (ICS-länkarna i samlingen lagkalkallor) och skriver dem till samlingen lagkal.
// Körs av Vercel Cron varje natt, eller av en inloggad admin (knappen i sidan).
// Hemligheter finns bara som miljövariabler i Vercel: SUPABASE_URL, SUPABASE_SERVICE_KEY, CRON_SECRET.
const ALLOWED = /^https:\/\/((jfa-)?admin\.jarfallafa\.se|jfa-admin(-[a-z0-9-]+)?\.vercel\.app)$/;
const hd = k => (k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: 'Bearer ' + k });

async function isAdmin(req, url, serviceKey) {
  const auth = req.headers.authorization || '';
  if (process.env.CRON_SECRET && auth === 'Bearer ' + process.env.CRON_SECRET) return true;
  const jwt = auth.replace(/^Bearer /, ''); if (!jwt) return false;
  const u = await fetch(url + '/auth/v1/user', { headers: { apikey: serviceKey, Authorization: 'Bearer ' + jwt } });
  if (!u.ok) return false; const { id } = await u.json();
  const m = await fetch(`${url}/rest/v1/members?id=eq.${id}&select=role,approved`, { headers: hd(serviceKey) });
  const rows = await m.json(); const [row] = Array.isArray(rows) ? rows : [];
  return !!row && row.approved && row.role === 'admin';
}

// UTC-tid i ICS (20261118T160000Z) → lokal tid i Stockholm som "2026-11-18T17:00"
const local = v => {
  if (!v) return '';
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/); if (!m) return '';
  if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}T00:00`;
  if (!m[7]) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]));
  const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const TYP = c => { c = (c || '').toLowerCase(); if (/practice|training/.test(c)) return 'tr'; if (/match|game/.test(c)) return 'match'; if (/cup|tournament|camp/.test(c)) return 'cup'; if (/meeting/.test(c)) return 'mote'; return 'ovr'; };
const unesc = s => (s || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

function parse(ics) {
  const lines = ics.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let e = null;
  for (const ln of lines) {
    if (ln === 'BEGIN:VEVENT') { e = {}; continue; }
    if (ln === 'END:VEVENT') { if (e) out.push(e); e = null; continue; }
    if (!e) continue;
    const i = ln.indexOf(':'); if (i < 0) continue;
    const key = ln.slice(0, i).split(';')[0]; e[key] = ln.slice(i + 1);
  }
  return out.map(x => ({
    s: local(x.DTSTART), e: local(x.DTEND), t: unesc(x.SUMMARY), loc: unesc(x.LOCATION),
    off: /CANCELLED/i.test(x.STATUS || '') || /inställ/i.test(x.SUMMARY || ''), typ: TYP(x.CATEGORIES), uid: x.UID || '',
  })).filter(x => x.s).sort((a, b) => a.s.localeCompare(b.s));
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) return res.status(500).json({ error: 'Miljövariabler saknas i Vercel' });
  try {
    if (!(await isAdmin(req, SUPABASE_URL, SUPABASE_SERVICE_KEY))) return res.status(403).json({ error: 'Bara admin' });
    const H = { ...hd(SUPABASE_SERVICE_KEY), 'Content-Type': 'application/json' };
    const src = await (await fetch(SUPABASE_URL + '/rest/v1/records?coll=eq.lagkalkallor&select=data', { headers: H })).json();
    const old = await (await fetch(SUPABASE_URL + '/rest/v1/records?coll=eq.lagkal&select=id,data', { headers: H })).json();
    if (!Array.isArray(src) || !Array.isArray(old)) throw new Error('Supabase: kunde inte läsa kalenderkällor');
    const byTeam = new Map(old.map(r => [r.data.oldId || r.data.team, r]));
    // Från början av föregående halvår, så att LOK-stödet för det senaste halvåret kan räknas fullt ut
    const nowD = new Date(); const half = nowD.getUTCMonth() < 6 ? 0 : 6;
    const startPrev = half === 6 ? Date.UTC(nowD.getUTCFullYear(), 0, 1) : Date.UTC(nowD.getUTCFullYear() - 1, 6, 1);
    const from = Math.floor(startPrev / 1000);
    const syncedAt = new Date().toISOString().slice(0, 19) + 'Z';
    const result = {}; const only = String((req.query && req.query.team) || '');
    for (const { data: k } of src) {
      const team = k.team || k.oldId; if (!k.url || !team || (only && team !== only)) continue;
      try {
        const u = new URL(String(k.url).replace(/^webcal:/i, 'https:'));
        if (u.protocol !== 'https:' || !/(^|\.)360player\.com$/i.test(u.hostname)) throw new Error('Länken är inte från 360Player');
        u.searchParams.set('from', String(from));
        const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status);
        // tom = sista dagen gruppen räknas (t.ex. P2010 t.o.m. 2026-12-31)
        const tom = /^\d{4}-\d{2}-\d{2}$/.test(k.tom || '') ? k.tom : '';
        const events = parse(await r.text()).filter(e => !tom || e.s.slice(0, 10) <= tom);
        const prev = byTeam.get(team);
        const rec = { id: prev?.id || crypto.randomUUID(), coll: 'lagkal', data: { ...(prev?.data || {}), oldId: team, team, events, source: '360Player', syncedAt }, updated_at: new Date().toISOString() };
        const w = await fetch(SUPABASE_URL + '/rest/v1/records', { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rec) });
        if (!w.ok) throw new Error('Supabase: ' + (await w.text()));
        result[team] = events.length;
      } catch (err) { result[team] = 'fel: ' + err.message; }
    }
    res.status(200).json({ syncedAt, teams: result });
  } catch (err) { res.status(500).json({ error: err.message }); }
}
