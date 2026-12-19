// Hämtar JFA-uppdrag från Notion och skriver dem till Supabase (samling notion_tasks).
// Körs av en inloggad admin (knappen i sidan) eller av Vercel Cron en gång per dygn.
// Hemligheter finns bara som miljövariabler i Vercel: NOTION_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY, CRON_SECRET.
const DS = 'eac311df-2772-4603-b70b-03ecd9a3db8d'; // Notion-databasen Uppdrag
const NV = '2025-09-03';

const txt = p => (p?.rich_text || p?.title || []).map(x => x.plain_text).join('');
const sel = p => p?.select?.name || p?.status?.name || '';
const day = p => p?.date?.start?.slice(0, 10) || '';

// Nya sb_secret_-nycklar är inte JWT: de ska bara skickas i apikey, aldrig som Bearer.
const hd = k => (k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: 'Bearer ' + k });

async function isAdmin(req, url, serviceKey) {
  const auth = req.headers.authorization || '';
  if (process.env.CRON_SECRET && auth === 'Bearer ' + process.env.CRON_SECRET) return true;
  const jwt = auth.replace(/^Bearer /, ''); if (!jwt) return false;
  const u = await fetch(url + '/auth/v1/user', { headers: { apikey: serviceKey, Authorization: 'Bearer ' + jwt } });
  if (!u.ok) return false; const { id } = await u.json();
  const m = await fetch(`${url}/rest/v1/members?id=eq.${id}&select=role,approved`, { headers: hd(serviceKey) });
  const rows = await m.json(); if (!Array.isArray(rows)) throw new Error('Supabase-nyckeln fungerar inte: ' + (rows.message || m.status));
  const [row] = rows; return !!row && row.approved && row.role === 'admin';
}

export default async function handler(req, res) {
  const { NOTION_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!NOTION_TOKEN || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) return res.status(500).json({ error: 'Miljövariabler saknas i Vercel' });
  try {
    if (!(await isAdmin(req, SUPABASE_URL, SUPABASE_SERVICE_KEY))) return res.status(403).json({ error: 'Bara admin' });
    const pages = []; let cursor;
    do {
      const r = await fetch(`https://api.notion.com/v1/data_sources/${DS}/query`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + NOTION_TOKEN, 'Notion-Version': NV, 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_size: 100, start_cursor: cursor, filter: { property: 'Område', select: { equals: 'JFA' } } }),
      });
      const j = await r.json(); if (!r.ok) throw new Error('Notion: ' + (j.message || r.status));
      pages.push(...j.results); cursor = j.has_more ? j.next_cursor : undefined;
    } while (cursor);

    const recs = pages.map(p => ({
      id: p.id,
      coll: 'notion_tasks',
      data: {
        title: txt(p.properties['Uppdrag']), status: sel(p.properties['Status']), prio: sel(p.properties['Prioritet']),
        funktion: sel(p.properties['Funktion']), note: txt(p.properties['Anteckning']),
        due: day(p.properties['Deadline']), done: day(p.properties['Klart datum']), url: p.url, src: 'Notion',
      },
    }));
    const H = { ...hd(SUPABASE_SERVICE_KEY), 'Content-Type': 'application/json' };
    for (let i = 0; i < recs.length; i += 100) {
      const r = await fetch(SUPABASE_URL + '/rest/v1/records', { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(recs.slice(i, i + 100)) });
      if (!r.ok) throw new Error('Supabase: ' + (await r.text()));
    }
    // Ta bort uppdrag som inte längre finns i Notion (borttagna eller flyttade från Område JFA)
    const have = await (await fetch(SUPABASE_URL + '/rest/v1/records?coll=eq.notion_tasks&select=id', { headers: H })).json();
    if (!Array.isArray(have)) throw new Error('Supabase: ' + (have.message || 'kunde inte läsa'));
    const keep = new Set(recs.map(r => r.id)); const gone = have.map(x => x.id).filter(id => !keep.has(id));
    for (const id of gone) await fetch(`${SUPABASE_URL}/rest/v1/records?id=eq.${id}`, { method: 'DELETE', headers: H });
    res.status(200).json({ count: recs.length, removed: gone.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
