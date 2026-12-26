// Tvåvägssynk mellan träningstiderna i JFA Admin (Supabase) och databasen "Träningstider och matcher" i Notion.
//  - Varje pass är en rad. Fälten jämförs med hur raden såg ut vid förra synken (samlingen tidernotion, dokument state):
//    har bara ena sidan ändrats vinner den, har båda ändrat samma fält vinner den senaste ändringen.
//  - Nya rader i Notion blir pass i JFA Admin och tvärtom. Borttagna rader tas bort på andra sidan (med spärr mot massborttagning).
// Anropas av sidorna i traningstider/ (inloggad med redigeringsrätt), av /api/sync och av Vercel Cron.
// Hemligheter: NOTION_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY, CRON_SECRET (miljövariabler i Vercel).
export const config = { maxDuration: 60 };
const DS = '442bd421-698a-81d3-96f1-000b3e0cc3bc', NV = '2025-09-03';
const ALLOWED = /^https:\/\/((jfa-)?admin\.jarfallafa\.se|jfa-admin(-[a-z0-9-]+)?\.vercel\.app)$/;
const TYP = { tider: 'Träning vinter', matcher: 'Match vinter', tidersommar: 'Träning sommar' };
const COLL = Object.fromEntries(Object.entries(TYP).map(([a, b]) => [b, a]));
const BASE = ['P2019', 'P2018U1', 'P2018U2', 'P2018U3', 'P2017U1', 'P2017U2', 'P2016U1', 'P2016U2', 'P2015A', 'P2015U', 'F2014', 'P2014A', 'P2014U', 'F2013', 'P2013A', 'P2013U', 'F2012', 'P2012', 'P2011'];
const DAGAR = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];
const PITCH = ['1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B'];
const FMT = { '5v5': '5v5', '7v7': '7v7', '9v9L': '9v9 liten', '9v9S': '9v9 stor', '11v11': '11v11' };
const FMTR = Object.fromEntries(Object.entries(FMT).map(([a, b]) => [b, a]));
const FIELDS = ['dag', 'tid', 'plats', 'period', 'n', 'ford', 'form', 'klar', 'undantag', 'not', 'avboka', 'avbokad'];
const hd = k => (k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: 'Bearer ' + k });
const s = v => String(v ?? '').replace(/\s+/g, ' ').trim();

/* ---------- Fördelning som text: "P2019: 1A; P2018U1: 1B", "P2014A: 1, 2" (hall) eller bara "P2011" (hela) ---------- */
export const cellIds = n => (n === 8 ? PITCH : Array.from({ length: n }, (_, i) => 'Y' + (i + 1)));
export function fordText(cells, n) {
  const ids = cellIds(n), T = [...new Set(ids.map(c => cells?.[c]).filter(Boolean))];
  return T.map(t => {
    const cs = ids.filter(c => cells[c] === t);
    if (cs.length === ids.length) return t;
    return t + ': ' + (n === 8 ? cs.join(', ') : cs.map(c => c.slice(1)).join(', '));
  }).join('; ');
}
export function fordParse(text, n, teams) {
  const ids = cellIds(n), cells = {};
  for (const part of String(text || '').split(/[;\n]/).map(s).filter(Boolean)) {
    const i = part.indexOf(':'), name = s(i < 0 ? part : part.slice(0, i)), rest = i < 0 ? '' : s(part.slice(i + 1));
    const t = teams.find(x => x.toLowerCase() === name.toLowerCase());
    if (!t) throw new Error(`Laget "${name}" finns inte. Skriv t.ex. P2019: 1A; P2018U1: 1B`);
    let cs;
    if (!rest || /^hel/i.test(rest)) cs = ids;
    else {
      cs = [];
      for (const w of rest.replace(/\b(yta|ytor|plan)\b/gi, ' ').split(/[\s,+]+/).filter(Boolean)) {
        const u = w.toUpperCase();
        if (n === 8 && /^[1-4]$/.test(u)) cs.push(u + 'A', u + 'B');
        else if (n === 8 ? ids.includes(u) : ids.includes('Y' + u.replace(/^Y/, ''))) cs.push(n === 8 ? u : 'Y' + u.replace(/^Y/, ''));
        else throw new Error(`Ytan "${w}" finns inte på passet`);
      }
    }
    for (const c of cs) { if (cells[c] && cells[c] !== t) throw new Error(`${cells[c]} och ${t} har samma yta (${c.replace(/^Y/, '')})`); cells[c] = t; }
  }
  return cells;
}
export function tidNorm(v) {
  const m = s(v).match(/^(\d{1,2})(?:[:.](\d{2}))?\s*[–—-]\s*(\d{1,2})(?:[:.](\d{2}))?$/); if (!m) return null;
  const a = +m[1], b = +(m[2] || 0), c = +m[3], d = +(m[4] || 0);
  if (a > 23 || c > 24 || b > 59 || d > 59 || c * 60 + d <= a * 60 + b) return null;
  const p = x => String(x).padStart(2, '0'); return `${p(a)}:${p(b)}–${p(c)}:${p(d)}`;
}

/* ---------- Gemensam form för ett pass ---------- */
const nOf = d => (d.typ === 'ytor' ? Math.min(7, Math.max(1, +d.n || 1)) : 8);
export function fromDoc(d) {
  const n = nOf(d);
  return { dag: s(d.dag), tid: tidNorm(d.tid) || s(d.tid), plats: s(d.plats), period: s(d.period), n, ford: fordText(d.cells || {}, n), form: FMT[Object.values(d.fmt || {})[0]] || '', klar: !!d.klar, undantag: s(d.undantag), not: s(d.not), avboka: !!d.avboka, avbokad: !!d.avbokad };
}
const rt = p => s((p?.rich_text || p?.title || []).map(x => x.plain_text).join('')), rtRaw = p => (p?.rich_text || []).map(x => x.plain_text).join('');
export function fromPage(pr, teams, guessN) {
  const tid0 = rt(pr['Tid']), tid = tidNorm(tid0), dag = pr['Dag']?.select?.name || '', plats = rt(pr['Plats']);
  if (!dag || !tid0 || !plats) throw new Error('Fyll i Dag, Tid och Plats');
  if (!tid) throw new Error('Skriv tiden som 17:00–18:15');
  let n = pr['Antal ytor']?.number; if (n == null) n = guessN(plats);
  if (!Number.isInteger(n) || n < 1 || n > 8) throw new Error('Antal ytor ska vara 1–8 (8 = fotbollsplan)');
  return { dag, tid, plats, period: rt(pr['Period']), n, ford: fordText(fordParse(rtRaw(pr['Fördelning']), n, teams), n), form: pr['Spelform']?.select?.name || '', klar: !!pr['Bekräftad']?.checkbox, undantag: rt(pr['Undantag']), not: rt(pr['Notering']), avboka: !!pr['Ska avbokas']?.checkbox || !!pr['Avbokad']?.checkbox, avbokad: !!pr['Avbokad']?.checkbox };
}
export function merge(S, N, B, siteNewer) {
  const M = {};
  for (const f of FIELDS) M[f] = S[f] === N[f] ? S[f] : !B ? S[f] : N[f] === B[f] ? S[f] : S[f] === B[f] ? N[f] : (siteNewer ? S[f] : N[f]);
  return M;
}
export const same = (a, b) => !!a && !!b && FIELDS.every(f => a[f] === b[f]);
export function toDoc(old, M, coll, teams) {
  const d = { ...old, dag: M.dag, tid: M.tid, plats: M.plats, period: M.period, cells: fordParse(M.ford, M.n, teams), klar: M.klar };
  if (coll !== 'matcher') { d.typ = M.n === 8 ? 'plan8' : 'ytor'; d.n = M.n; }
  const opt = (k, v) => { if (v) d[k] = v; else delete d[k]; };
  opt('undantag', M.undantag); opt('not', M.not); opt('avboka', M.avboka); opt('avbokad', M.avbokad);
  const T = [...new Set(Object.values(d.cells))];
  if (M.avboka) { if (!d.avbLag && T.length) d.avbLag = T.join(', '); } else delete d.avbLag;
  if (coll === 'matcher' || M.form) { const f0 = old.fmt || {}, kvar = (FMT[Object.values(f0)[0]] || '') === M.form; d.fmt = M.form ? Object.fromEntries(T.map(t => [t, (kvar && f0[t]) || FMTR[M.form]])) : {}; } else delete d.fmt;
  delete d.bort; d.by = 'Notion'; d.at = new Date().toISOString();
  return d;
}
const T = v => ({ rich_text: v ? [{ type: 'text', text: { content: String(v).slice(0, 1900) } }] : [] });
export function toProps(M, coll, id, teams) {
  const lag = [...new Set(Object.values(fordParse(M.ford, M.n, teams)))];
  return {
    Pass: { title: [{ type: 'text', text: { content: `${M.dag} ${M.tid} ${M.plats}`.slice(0, 200) } }] },
    Typ: { select: { name: TYP[coll] } }, Dag: { select: DAGAR.includes(M.dag) ? { name: M.dag } : null }, Tid: T(M.tid), Plats: T(M.plats), Period: T(M.period),
    Lag: { multi_select: lag.map(name => ({ name })) }, 'Fördelning': T(M.ford), Spelform: { select: M.form ? { name: M.form } : null }, 'Antal ytor': { number: M.n },
    'Bekräftad': { checkbox: M.klar }, Undantag: T(M.undantag), Notering: T(M.not), 'Ska avbokas': { checkbox: M.avboka }, Avbokad: { checkbox: M.avbokad },
    Synkstatus: T('Synkad'), 'JFA-id': T(coll + '/' + id),
  };
}

/* ---------- Synken ---------- */
export async function syncTider({ url, key, token, budgetMs = 40000, fetchFn = fetch }) {
  const t0 = Date.now(), out = { tillNotion: 0, franNotion: 0, borttagna: 0, fel: 0, more: false }, H = { ...hd(key), 'Content-Type': 'application/json' };
  const sbq = async (q, o = {}) => { const r = await fetchFn(`${url}/rest/v1/records${q}`, { ...o, headers: { ...H, ...(o.headers || {}) } }); const t = await r.text(); if (!r.ok) throw new Error('Supabase: ' + t.slice(0, 200)); return t ? JSON.parse(t) : null; };
  let last = 0;
  const no = async (path, method, body) => {
    for (let i = 0; ; i++) {
      const w = last + 340 - Date.now(); if (w > 0) await new Promise(z => setTimeout(z, w)); last = Date.now();
      const r = await fetchFn('https://api.notion.com/v1/' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Notion-Version': NV, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 429 && i < 3) { await new Promise(z => setTimeout(z, 1000 * (+r.headers.get('retry-after') || 1))); continue; }
      const j = await r.json(); if (!r.ok) throw new Error('Notion: ' + (j.message || r.status)); return j;
    }
  };
  // Lås så att två synkar aldrig kör samtidigt (raden frigörs efter 90 s om en körning avbryts)
  const LOCK = '6a666100-7469-4465-8e6f-000000000001', STATE = '6a666100-7469-4465-8e6f-000000000002';
  const old = '1970-01-01T00:00:00Z';
  await sbq('?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ id: LOCK, coll: 'tidernotion', data: { oldId: 'lock', till: old }, updated_at: old }) });
  const nu = new Date().toISOString();
  const got = await sbq(`?id=eq.${LOCK}&data->>till=lt.${encodeURIComponent(nu)}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ data: { oldId: 'lock', till: new Date(Date.now() + 90000).toISOString() } }) });
  if (!got || !got.length) return { ...out, busy: true };
  try {
    const rows = await sbq('?coll=in.(tider,matcher,tidersommar,tiderlag,tidersommarlag)&select=id,coll,data,updated_at&limit=2000');
    const st = (await sbq(`?id=eq.${STATE}&select=data`))[0]?.data || {}, R = { ...(st.rows || {}) };
    const extra = rows.filter(r => /lag$/.test(r.coll)).flatMap(r => r.data.extra || []);
    const docs = new Map(), used = new Set();
    for (const r of rows) { if (!TYP[r.coll]) continue; const id = String(r.data.oldId || r.id); if (r.data.spegel || /^tbm-/.test(id)) continue; docs.set(r.coll + '/' + id, r); Object.values(r.data.cells || {}).forEach(t => t && used.add(t)); }
    const teams = [...new Set([...BASE, ...extra, ...used])];
    const guessN = p => { for (const r of docs.values()) if (s(r.data.plats).toLowerCase() === p.toLowerCase()) return r.coll === 'matcher' ? 8 : nOf(r.data); return /\bIP\b|vallen|konstgräs/i.test(p) ? 8 : 1; };
    const live = k => { const r = docs.get(k); return r && !r.data.bort ? r : null; };
    const pages = []; let cursor;
    do { const j = await no(`data_sources/${DS}/query`, 'POST', { page_size: 100, start_cursor: cursor }); pages.push(...j.results.filter(p => !p.archived && !p.in_trash)); cursor = j.has_more ? j.next_cursor : undefined; } while (cursor);
    // Befintliga pass skrivs bara om ingen har ändrat dem på sidan sedan vi läste – annars väntar de till nästa synk
    const putDoc = async (coll, id, data, r) => {
      const rec = { id: r?.id || globalThis.crypto.randomUUID(), coll, data: { ...data, oldId: id }, updated_at: new Date().toISOString() };
      if (r) { const q = await sbq(`?id=eq.${r.id}&updated_at=eq.${encodeURIComponent(r.updated_at)}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ data: rec.data, updated_at: rec.updated_at }) }); if (!q.length) return false; docs.set(coll + '/' + id, q[0]); return true; }
      await sbq('', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(rec) }); docs.set(coll + '/' + id, rec); return true;
    };
    const slut = () => { if (Date.now() - t0 > budgetMs) { out.more = true; return true; } return false; };
    const felRad = async (p, msg) => { out.fel++; const t = 'Fel: ' + msg; if (rt(p.properties['Synkstatus']) !== t.replace(/\s+/g, ' ')) await no('pages/' + p.id, 'PATCH', { properties: { Synkstatus: T(t) } }); };
    const saveState = async () => { await sbq('?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ id: STATE, coll: 'tidernotion', data: { oldId: 'state', rows: R, at: new Date().toISOString() }, updated_at: new Date().toISOString() }) }); };
    try {
      // En kopierad rad i Notion har samma JFA-id: originalet (raden vi känner till, annars den äldsta) behåller det, kopian blir ett nytt pass
      const byKey = new Map(), nya = [];
      for (const p of pages.sort((a, b) => a.created_time.localeCompare(b.created_time))) {
        const k = rt(p.properties['JFA-id']); if (!k || !TYP[k.split('/')[0]]) { nya.push(p); continue; }
        const cur = byKey.get(k); if (!cur) byKey.set(k, p); else if (R[k]?.p === p.id) { nya.push(cur); byKey.set(k, p); } else nya.push(p);
      }
      for (const [k, p] of byKey) {
        if (slut()) break;
        const i = k.indexOf('/'), coll = k.slice(0, i), id = k.slice(i + 1), r = live(k);
        if (!r) { await no('pages/' + p.id, 'PATCH', { in_trash: true }); delete R[k]; out.borttagna++; continue; }
        const S = fromDoc(r.data); let N;
        try { N = fromPage(p.properties, teams, guessN); } catch (e) { await felRad(p, e.message); continue; }
        const B = R[k]?.b, M = merge(S, N, B, Date.parse(r.data.at || r.updated_at || 0) >= Date.parse(p.last_edited_time));
        try { fordParse(M.ford, M.n, teams); } catch (e) { await felRad(p, e.message); continue; }
        if (!same(M, S)) { if (!(await putDoc(coll, id, toDoc(r.data, M, coll, teams), r))) { out.more = true; continue; } out.franNotion++; }
        const st0 = rt(p.properties['Synkstatus']), lagN = (p.properties['Lag']?.multi_select || []).map(x => x.name).sort().join(), lagM = [...new Set(Object.values(fordParse(M.ford, M.n, teams)))].sort().join();
        if (!same(M, N) || st0 !== 'Synkad' || lagN !== lagM || rt(p.properties['Pass']) !== s(`${M.dag} ${M.tid} ${M.plats}`)) { await no('pages/' + p.id, 'PATCH', { properties: toProps(M, coll, id, teams) }); if (!same(M, N)) out.tillNotion++; }
        R[k] = { p: p.id, b: M };
      }
      for (const p of nya) {
        if (slut()) break; const pr = p.properties;
        if (!pr['Dag']?.select && !rt(pr['Tid']) && !rt(pr['Plats'])) continue; // tom rad som någon håller på med
        let N; try { N = fromPage(pr, teams, guessN); } catch (e) { await felRad(p, e.message); continue; }
        const coll = COLL[pr['Typ']?.select?.name] || 'tider'; if (coll === 'matcher' && N.n !== 8) { await felRad(p, 'Matcher spelas på fotbollsplan (8 ytor)'); continue; }
        const id = 'n' + p.id.replace(/-/g, '').slice(-20), k = coll + '/' + id;
        if (!live(k)) { await putDoc(coll, id, toDoc({}, N, coll, teams), docs.get(k)); out.franNotion++; }
        await no('pages/' + p.id, 'PATCH', { properties: toProps(N, coll, id, teams) }); R[k] = { p: p.id, b: N }; byKey.set(k, p);
      }
      if (!out.more) {
        const saknas = [...docs.keys()].filter(k => live(k) && !byKey.has(k)), bort = saknas.filter(k => R[k]);
        if (bort.length > 10) out.stopp = `${bort.length} rader saknas i Notion. Inget togs bort i JFA Admin.`;
        else for (const k of bort) { if (slut()) break; const r = docs.get(k), i = k.indexOf('/'); if (!(await putDoc(k.slice(0, i), k.slice(i + 1), { ...r.data, bort: true, by: 'Notion', at: new Date().toISOString() }, r))) continue; delete R[k]; out.borttagna++; }
        for (const k of saknas.filter(k => !bort.includes(k))) {
          if (slut()) break; const i = k.indexOf('/'), coll = k.slice(0, i), id = k.slice(i + 1), S = fromDoc(docs.get(k).data);
          const p = await no('pages', 'POST', { parent: { type: 'data_source_id', data_source_id: DS }, properties: toProps(S, coll, id, teams) }); R[k] = { p: p.id, b: S }; out.tillNotion++;
        }
        for (const k of Object.keys(R)) if (!live(k) && !byKey.has(k)) delete R[k];
      }
    } finally { await saveState(); }
    return out;
  } finally { await sbq(`?id=eq.${LOCK}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ data: { oldId: 'lock', till: old } }) }).catch(() => {}); }
}

async function mayRun(req, url, key) {
  const auth = req.headers.authorization || ''; if (process.env.CRON_SECRET && auth === 'Bearer ' + process.env.CRON_SECRET) return true;
  const jwt = auth.replace(/^Bearer /, ''); if (!jwt) return false;
  const u = await fetch(url + '/auth/v1/user', { headers: { apikey: key, Authorization: 'Bearer ' + jwt } }); if (!u.ok) return false;
  const { id } = await u.json(), rows = await (await fetch(`${url}/rest/v1/members?id=eq.${id}&select=role,approved`, { headers: hd(key) })).json(), m = Array.isArray(rows) && rows[0];
  return !!m && !!m.approved && ['admin', 'owner'].includes(String(m.role).toLowerCase());
}
export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const { SUPABASE_URL: url, SUPABASE_SERVICE_KEY: key, NOTION_TOKEN: token } = process.env;
  if (!url || !key || !token) return res.status(500).json({ error: 'Miljövariabler saknas i Vercel' });
  try {
    if (!(await mayRun(req, url, key))) return res.status(403).json({ error: 'Kräver redigeringsrätt' });
    res.status(200).json(await syncTider({ url, key, token }));
  } catch (e) { res.status(500).json({ error: e.message }); }
}
