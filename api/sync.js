// Uppdatera-synken för JFA Admin på Vercel (samma jobb som knappen gör i Claude-artefakten):
//  1. Jotform: nya avtal och samtycken → samlingen contracts (dokument 2027)
//  2. Jotform: serieanmälan per lag → samlingen teaminfo
//  3. Notion: uppdrag med Område = JFA → samlingarna tasks / boardtasks
// Körs av en inloggad admin (Uppdatera-knappen) eller av Vercel Cron varje natt.
// Hemligheter finns bara som miljövariabler i Vercel:
//   JOTFORM_API_KEY, NOTION_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY, CRON_SECRET
import { syncTider } from './tider-notion.js';
export const config = { maxDuration: 60 };
const FORM_AV = '263072418887063', FORM_SA = '262795066340057', SERIE_FORM = '263372250270046';
const NOTION_DS = 'eac311df-2772-4603-b70b-03ecd9a3db8d', NV = '2025-09-03';
const ALLOWED = /^https:\/\/((jfa-)?admin\.jarfallafa\.se|jfa-admin(-[a-z0-9-]+)?\.vercel\.app)$/;

const hd = k => (k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: 'Bearer ' + k });
const norm = s => String(s || '').toLowerCase().normalize('NFC').replace(/[\s\-]+/g, '');
const nice = s => { s = String(s || '').trim().replace(/\s+/g, ' '); return (s === s.toLowerCase() || s === s.toUpperCase()) ? s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s; };
const nowStr = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).replace(' ', 'T').slice(0, 16);
const uuid = () => globalThis.crypto.randomUUID();

async function isAdmin(req, url, key) {
  const auth = req.headers.authorization || '';
  if (process.env.CRON_SECRET && auth === 'Bearer ' + process.env.CRON_SECRET) return true;
  const jwt = auth.replace(/^Bearer /, ''); if (!jwt) return false;
  const u = await fetch(url + '/auth/v1/user', { headers: { apikey: key, Authorization: 'Bearer ' + jwt } });
  if (!u.ok) return false; const { id } = await u.json();
  const m = await fetch(`${url}/rest/v1/members?id=eq.${id}&select=role,approved`, { headers: hd(key) });
  const rows = await m.json(); const [row] = Array.isArray(rows) ? rows : [];
  return !!row && row.approved && row.role === 'admin';
}

/* ---------- Supabase ---------- */
function db(url, key) {
  const H = { ...hd(key), 'Content-Type': 'application/json' };
  const get = async q => { const r = await fetch(`${url}/rest/v1/records?${q}`, { headers: H }); const j = await r.json(); if (!Array.isArray(j)) throw new Error('Supabase: ' + (j.message || r.status)); return j; };
  const byOld = async (coll, oldId) => (await get(`coll=eq.${coll}&data->>oldId=eq.${encodeURIComponent(oldId)}&select=id,coll,data`))[0] || null;
  const put = async (coll, oldId, data, id) => {
    const rec = { id: id || uuid(), coll, data: { ...data, oldId }, updated_at: new Date().toISOString() };
    const r = await fetch(`${url}/rest/v1/records`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rec) });
    if (!r.ok) throw new Error('Supabase: ' + (await r.text()));
  };
  return { get, byOld, put };
}

/* ---------- Jotform ---------- */
async function jot(path, key) {
  for (const host of ['https://eu-api.jotform.com', 'https://api.jotform.com']) {
    const r = await fetch(`${host}${path}${path.includes('?') ? '&' : '?'}apiKey=${encodeURIComponent(key)}`);
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.responseCode === 200) return j.content;
    if (j.responseCode === 401 && host.includes('eu-')) continue; // kontot ligger inte i EU – prova det globala API:t
    if (!host.includes('eu-')) throw new Error('Jotform: ' + (j.message || r.status));
  }
}
const subs = async (form, key) => (await jot(`/form/${form}/submissions?limit=1000&orderby=created_at`, key) || []).filter(s => s.status !== 'DELETED');
const answers = s => Object.values(s.answers || {});
const val = x => { if (!x || x.answer == null || x.answer === '') return ''; if (x.prettyFormat) return String(x.prettyFormat).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); const a = x.answer; if (Array.isArray(a)) return a.join(', '); if (typeof a === 'object') return Object.values(a).filter(Boolean).join(' '); return String(a).trim(); };
const pick = (a, re) => val(a.find(x => re.test(String(x.text || '').trim()) && x.answer != null && x.answer !== ''));

async function syncContracts(D, key) {
  const row = await D.byOld('contracts', '2027'); const raw = row?.data || { players: [], seenAvtal: [], seenSamtycke: [] };
  const players = (raw.players || []).map(p => ({ ...p }));
  const seenA = new Set((raw.seenAvtal || []).map(String)), seenS = new Set((raw.seenSamtycke || []).map(String));
  let nA = 0, nS = 0;
  for (const [form, seen, isA] of [[FORM_AV, seenA, true], [FORM_SA, seenS, false]]) {
    for (const s of await subs(form, key)) {
      const id = String(s.id); if (seen.has(id)) continue; seen.add(id);
      const a = answers(s); const n = nice(pick(a, /^spelarens namn$/i)); if (!n) continue;
      const t = pick(a, /^lag$/i), d = String(s.created_at || '').slice(0, 10), link = `https://www.jotform.com/inbox/${form}/${id}`;
      let p = players.find(x => norm(x.n) === norm(n) || (norm(x.n).length > 3 && norm(n).startsWith(norm(x.n))) || (norm(n).length > 3 && norm(x.n).startsWith(norm(n))));
      if (!p) { p = { n, t, a: '', al: '', s: '', sl: '' }; players.push(p); }
      if (!p.t && t) p.t = t;
      if (isA) { if (!p.a || d >= p.a) { p.a = d; p.al = link; } nA++; } else { if (!p.s || d >= p.s) { p.s = d; p.sl = link; } nS++; }
    }
  }
  // Mätflaggor från samtycket (bara om fälten är ifyllda – inga värden sparas)
  let nM = 0; const num = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) && x > 0; };
  const lastSa = new Map();
  for (const s of await subs(FORM_SA, key)) { const a = s.answers || {}; const by = n => Object.values(a).find(x => x.name === n) || {};
    const nm = by('q3_fullname1').answer || {}; const n = nice(`${nm.first || ''} ${nm.last || ''}`); if (!n.trim()) continue;
    const d = String(s.created_at || ''); if (lastSa.has(norm(n)) && lastSa.get(norm(n)).d > d) continue;
    const h = num(by('spelarensLangd').answer), w = num(by('spelarensVikt').answer), ja = /^ja/i.test(String(by('4Samtycker').answer || ''));
    lastSa.set(norm(n), { d, m: h && w ? 'ok' : (h || w ? 'delvis' : 'saknas'), f: ja ? (num(by('q12_number10').answer) && num(by('q14_number12').answer) ? 'ok' : 'saknas') : 'nej' }); }
  for (const p of players) { const k = norm(p.n); const hit = lastSa.get(k) || [...lastSa.entries()].find(([x]) => x.length > 3 && (x.startsWith(k) || k.startsWith(x)))?.[1];
    if (hit && (p.m !== hit.m || p.f !== hit.f)) { p.m = hit.m; p.f = hit.f; nM++; } }
  if (nA || nS || nM || !row) {
    players.sort((a, b) => String(a.t).localeCompare(String(b.t)) || String(a.n).localeCompare(String(b.n), 'sv'));
    await D.put('contracts', '2027', { ...raw, players, seenAvtal: [...seenA], seenSamtycke: [...seenS], updated: nowStr() }, row?.id);
  }
  return { nA, nS };
}

async function syncSerie(D, key) {
  const latest = {};
  for (const s of await subs(SERIE_FORM, key)) {
    const a = answers(s); const lag = pick(a, /^lag$/i); if (!lag) continue; const d = String(s.created_at || '');
    if (latest[lag] && latest[lag].d >= d) continue;
    latest[lag] = { id: String(s.id), d, by: [pick(a, /^ditt namn/i), pick(a, /^din roll/i)].filter(Boolean).join(', '), svar: pick(a, /^svårighetsgrad/i), matcher: pick(a, /^önskat antal matcher/i), kontakt: pick(a, /^kontaktperson/i), reserv: pick(a, /^reservkontakt/i), max: pick(a, /^max antal matcher/i), onsk: pick(a, /^önskemål$/i), dagar: pick(a, /^önskad matchdag/i), ovr: pick(a, /^övrigt/i) };
  }
  let n = 0;
  for (const [t, r] of Object.entries(latest)) {
    const row = await D.byOld('teaminfo', t); const old = row?.data || {};
    if (old.serieSub === r.id) continue;
    await D.put('teaminfo', t, { ...old, team: t, svar: r.svar || old.svar || '–', matcher: r.matcher || old.matcher || '–', serieSt: ['Anmäld', 'Klar'].includes(old.serieSt) ? old.serieSt : 'Svar inkommet', serieSub: r.id, serieDate: r.d.slice(0, 10), serieLink: `https://www.jotform.com/inbox/${SERIE_FORM}/${r.id}`, serieBy: r.by.slice(0, 120), serieKontakt: r.kontakt.slice(0, 120), serieReserv: r.reserv.slice(0, 120), serieMax: r.max.slice(0, 20), serieOnsk: r.onsk.slice(0, 300), serieDagar: r.dagar.slice(0, 200), serieOvr: r.ovr.slice(0, 400) }, row?.id);
    n++;
  }
  return n;
}

/* ---------- Notion ---------- */
const txt = p => (p?.rich_text || p?.title || []).map(x => x.plain_text).join('');
const sel = p => p?.select?.name || p?.status?.name || '';
const day = p => p?.date?.start?.slice(0, 10) || '';
const ST = { 'Att göra': 'Att göra', 'Pågår': 'Pågår', 'Väntar på annan': 'Väntar', 'Klart': 'Klart' };

async function syncNotion(D, token) {
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const pages = []; let cursor;
  do {
    const r = await fetch(`https://api.notion.com/v1/data_sources/${NOTION_DS}/query`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Notion-Version': NV, 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_size: 100, start_cursor: cursor, filter: { and: [{ property: 'Område', select: { equals: 'JFA' } }, { or: [{ property: 'Status', select: { does_not_equal: 'Klart' } }, { timestamp: 'last_edited_time', last_edited_time: { after: since } }] }] } }),
    });
    const j = await r.json(); if (!r.ok) throw new Error('Notion: ' + (j.message || r.status));
    pages.push(...j.results); cursor = j.has_more ? j.next_cursor : undefined;
  } while (cursor);
  let nNew = 0, nUpd = 0;
  for (const p of pages) {
    const hex = p.id.replace(/-/g, ''); const oid = 'n' + hex.slice(0, 24); const pr = p.properties;
    const st = ST[sel(pr['Status'])] || 'Att göra'; const prio = sel(pr['Prioritet']);
    const body = { title: txt(pr['Uppdrag']).slice(0, 200), status: st, prio: ['Hög', 'Medel', 'Låg'].includes(prio) ? prio : 'Medel', due: day(pr['Deadline']), link: 'https://app.notion.com/p/' + hex, src: 'Notion' };
    let row = await D.byOld('tasks', oid); if (!row) row = await D.byOld('boardtasks', oid);
    if (st === 'Klart') body.done = day(pr['Klart datum']) || row?.data?.done || new Date().toISOString().slice(0, 10);
    if (row) {
      const old = row.data; const changed = ['title', 'status', 'prio', 'due'].some(k => String(old[k] || '') !== String(body[k] || ''));
      if (!changed || Date.parse(p.last_edited_time) <= (Number(old.updated) || 0)) continue;
      await D.put(row.coll, oid, { ...old, ...body, updated: Date.now() }, row.id); nUpd++;
    } else {
      if (st === 'Klart') continue;
      const area = /styrelse/i.test(body.title) ? 'Styrelse' : 'Sport';
      await D.put(area === 'Styrelse' ? 'boardtasks' : 'tasks', oid, { ...body, area, who: '', note: txt(pr['Anteckning']).slice(0, 500), done: '', updated: Date.now() }); nNew++;
    }
  }
  return { nNew, nUpd };
}


/* ---------- Årshjul → uppgifter ---------- */
// När en punkt i årshjulet närmar sig (inom 6 veckor) skapas en uppgift hos styrelsen eller sporten, en gång per år.
async function syncArshjul(D) {
  const rows = await D.get('coll=eq.arshjul&select=id,data');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
  const ahead = new Date(Date.now() + 42 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
  const ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d || ''); let n = 0;
  for (const r of rows) {
    const e = r.data || {}; if (!ok(e.start) || !e.title) continue;
    if (/^lag$/i.test(e.ring || '') && e.team && !/^(alla lag|11–15 år)$/i.test(e.team)) continue; // lagens egna punkter blir inga klubbuppgifter
    const rec = e.recurring === true || e.recurring === 'Ja';
    const end0 = ok(e.end) && e.end >= e.start ? e.end : e.start;
    const span = Math.round((Date.parse(end0) - Date.parse(e.start)) / 86400000);
    const years = rec ? [+today.slice(0, 4), +today.slice(0, 4) + 1] : [+e.start.slice(0, 4)];
    const made = Array.isArray(e.made) ? e.made.map(String) : []; let changed = false;
    for (const y of years) {
      const s0 = rec ? y + e.start.slice(4) : e.start; const d = new Date(s0 + 'T12:00:00'); d.setDate(d.getDate() + Math.max(0, span)); const en = d.toLocaleDateString('sv-SE');
      if (s0 > ahead || en < today || made.includes(String(y))) continue;
      const oid = `aw-${e.oldId || r.id}-${y}`; const area = /^(sport|lag)$/i.test(String(e.ring || '')) ? 'Sport' : 'Styrelse';
      const coll = area === 'Styrelse' ? 'boardtasks' : 'tasks';
      if (!(await D.byOld(coll, oid))) {
        await D.put(coll, oid, { title: (String(e.title) + (/^\d{1,2}:\d{2}$/.test(e.time || '') ? ' kl. ' + e.time : '')).slice(0, 200), time: /^\d{1,2}:\d{2}$/.test(e.time || '') ? e.time : '', area, status: 'Att göra', prio: 'Medel', due: en, who: String(e.who || ''), link: '', note: ('Från årshjulet' + (e.note ? ': ' + e.note : '')).slice(0, 500), src: 'Årshjul', done: '', updated: Date.now() });
        n++;
      }
      made.push(String(y)); changed = true;
    }
    if (changed) await D.put('arshjul', e.oldId || r.id, { ...e, made }, r.id);
  }
  return n;
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY, JOTFORM_API_KEY, NOTION_TOKEN } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) return res.status(500).json({ error: 'Supabase saknas i Vercels miljövariabler' });
  try {
    if (!(await isAdmin(req, SUPABASE_URL, SUPABASE_SERVICE_KEY))) return res.status(403).json({ error: 'Bara admin' });
    const D = db(SUPABASE_URL, SUPABASE_SERVICE_KEY); const parts = [], fails = [];
    if (JOTFORM_API_KEY) {
      try { const c = await syncContracts(D, JOTFORM_API_KEY); parts.push(c.nA || c.nS ? `${c.nA} ${c.nA === 1 ? 'nytt avtal' : 'nya avtal'} och ${c.nS} ${c.nS === 1 ? 'nytt samtycke' : 'nya samtycken'}` : 'inga nya avtal eller samtycken'); } catch (e) { fails.push('Jotform: ' + e.message); }
      try { const k = await syncSerie(D, JOTFORM_API_KEY); parts.push(k ? `${k} ${k === 1 ? 'nytt svar' : 'nya svar'} på serieanmälan` : 'inga nya svar på serieanmälan'); } catch (e) { fails.push('Jotform serieanmälan: ' + e.message); }
    } else fails.push('Jotform-nyckel saknas i Vercel');
    if (NOTION_TOKEN) {
      try { const n = await syncNotion(D, NOTION_TOKEN); parts.push(n.nNew || n.nUpd ? `${n.nNew} nya och ${n.nUpd} ändrade uppgifter från Notion` : 'uppgifterna är redan aktuella'); } catch (e) { fails.push('Notion: ' + e.message); }
      try { const t = await syncTider({ url: SUPABASE_URL, key: SUPABASE_SERVICE_KEY, token: NOTION_TOKEN, budgetMs: 20000 }); const k = t.franNotion + t.tillNotion + t.borttagna; if (k) parts.push(`${k} ${k === 1 ? 'träningstid synkad' : 'träningstider synkade'} med Notion`); } catch (e) { fails.push('Träningstider i Notion: ' + e.message); }
    } else fails.push('Notion-nyckel saknas i Vercel');
    try { const a = await syncArshjul(D); if (a) parts.push(`${a} ${a === 1 ? 'ny uppgift' : 'nya uppgifter'} från årshjulet`); } catch (e) { fails.push('Årshjul: ' + e.message); }
    const summary = parts.join(', ') + (fails.length ? ` (kunde inte nå ${fails.map(f => f.split(':')[0]).join(' och ')})` : '');
    try { const r = await D.byOld('meta', 'refresh'); await D.put('meta', 'refresh', { at: nowStr(), summary }, r?.id); } catch (e) {}
    res.status(200).json({ summary, fails });
  } catch (err) { res.status(500).json({ error: err.message }); }
}
