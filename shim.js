/* JFA Admin på Vercel – koppling mellan artefaktens sida och Supabase.
 *
 * Artefakten i Claude anropar claude.use('db'), claude.use('user') osv. Här finns samma
 * gränssnitt, men datan ligger i Supabase-tabellen "records" (id, coll, data, updated_at)
 * och användaren loggar in med e-post och lösenord (Supabase Auth, tabellen "members").
 *
 * Dokument-id i artefakten (t.ex. "P2011" eller "prov27-…") sparas i data.oldId.
 * Nya dokument får ett fast UUID räknat från samling + id, så samma dokument alltid
 * hamnar på samma rad.
 *
 * Fråga Claude går via api/claude.js. Funktioner som bara finns i Claude (MCP-synk, nedladdningar via appen,
 * skrivbordsappen) svarar som "finns inte" – sidan visar då sina egna meddelanden.
 */
(() => {
  'use strict';
  const CFG = window.JFA_CONFIG || {};
  const ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
  // Undersidor (traningstider/*.html) laddar bara sina egna samlingar: window.JFA_EMBED = {colls:[...], map:{namn på sidan: samling}}
  const EMB = window.JFA_EMBED || null;
  const POLL_MS = 30000, FULL_MS = 5 * 60000;

  let sbP = null;
  // "Kom ihåg mig": inloggningen sparas på enheten (localStorage) eller bara tills fliken stängs (sessionStorage).
  const REM = 'jfaRemember';
  const remember = () => { try { return localStorage.getItem(REM) !== '0'; } catch (e) { return true; } };
  const store2 = {
    getItem: k => { try { return (remember() ? localStorage : sessionStorage).getItem(k) ?? sessionStorage.getItem(k) ?? localStorage.getItem(k); } catch (e) { return null; } },
    setItem: (k, v) => { try { (remember() ? localStorage : sessionStorage).setItem(k, v); (remember() ? sessionStorage : localStorage).removeItem(k); } catch (e) {} },
    removeItem: k => { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} },
  };
  const sb = () => (sbP ||= import(ESM).then(m => m.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, storage: store2 } })));

  /* ---------- Inloggning ---------- */
  const css = `
  #jfaLogin{position:fixed;inset:0;z-index:99999;display:grid;grid-template-columns:1fr 1fr;font-family:Montserrat,system-ui,sans-serif;background:#F6F2EA}
  #jfaLogin .l{background:radial-gradient(120% 80% at 30% 100%,#5b5a1f 0%,#1d4a12 45%,#0B3D0B 100%);color:#fff;display:flex;flex-direction:column;justify-content:center;padding:48px}
  #jfaLogin .l img{width:88px;height:auto;margin-bottom:22px}
  #jfaLogin h1{font-family:Anton,Impact,sans-serif;font-weight:400;font-size:56px;line-height:1;margin:0 0 14px;letter-spacing:.5px}
  #jfaLogin .l p{margin:0;opacity:.85;max-width:320px;line-height:1.5}
  #jfaLogin .r{display:flex;align-items:center;justify-content:center;padding:32px}
  #jfaLogin form{width:100%;max-width:360px;display:grid;gap:12px}
  #jfaLogin h2{font-family:Anton,Impact,sans-serif;font-weight:400;font-size:30px;margin:0;color:#14210f}
  #jfaLogin label{font-size:13px;font-weight:600;color:#14210f;display:grid;gap:6px}
  #jfaLogin input{font:inherit;padding:12px 14px;border:1px solid #d8d2c4;border-radius:12px;background:#fff}
  #jfaLogin input:focus{outline:2px solid #0B3D0B;outline-offset:1px}
  #jfaLogin button{font:inherit;font-weight:700;padding:13px;border:0;border-radius:999px;background:#0B3D0B;color:#fff;cursor:pointer;margin-top:6px}
  #jfaLogin button[disabled]{opacity:.6;cursor:wait}
  #jfaLogin label.rem{display:flex;align-items:center;gap:8px;font-weight:500;font-size:13px;cursor:pointer}
  #jfaLogin label.rem input{width:18px;height:18px;padding:0;accent-color:#0B3D0B}
  #jfaLogin .err{color:#a1260d;font-size:13px;min-height:1em;margin:0}
  #jfaLogin .sub{font-size:13px;color:#5d5a50;margin:0}
  @media(max-width:760px){#jfaLogin{grid-template-columns:1fr;grid-template-rows:auto 1fr}#jfaLogin .l{padding:28px}#jfaLogin h1{font-size:40px}}
  #jfaOut{position:fixed;left:12px;bottom:10px;z-index:9000;font:600 12px Montserrat,system-ui,sans-serif;background:rgba(255,255,255,.85);color:#0B3D0B;border:1px solid #d8d2c4;border-radius:999px;padding:5px 11px;cursor:pointer}
  `;
  function addCss() { if (document.getElementById('jfaShimCss')) return; const s = document.createElement('style'); s.id = 'jfaShimCss'; s.textContent = css; document.head.appendChild(s); }

  function showLogin(client, done, msg) {
    addCss();
    const w = document.createElement('div'); w.id = 'jfaLogin';
    w.innerHTML = `<div class="l"><img src="logo.png" alt="Järfälla Football Academy"><h1>JFA<br>Admin</h1><p>Styrelsens och sportens gemensamma arbetsyta. Bara för inbjudna.</p></div>
    <div class="r"><form autocomplete="on"><h2>Välkommen tillbaka</h2><p class="sub">Logga in med din e-postadress.</p>
    <label>E-post<input type="email" name="email" autocomplete="username" required></label>
    <label>Lösenord<input type="password" name="password" autocomplete="current-password" required></label>
    <label class="rem"><input type="checkbox" name="remember" checked> Kom ihåg mig på den här enheten</label>
    <p class="err" role="alert"></p><button type="submit">Logga in</button></form></div>`;
    const mount = () => document.body.appendChild(w);
    document.body ? mount() : document.addEventListener('DOMContentLoaded', mount, { once: true });
    const f = w.querySelector('form'), er = w.querySelector('.err'), bt = w.querySelector('button');
    if (msg) er.textContent = msg;
    f.addEventListener('submit', async e => {
      e.preventDefault(); er.textContent = ''; bt.disabled = true;
      try { localStorage.setItem(REM, f.remember.checked ? '1' : '0'); } catch (x) {}
      const { data, error } = await client.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      bt.disabled = false;
      if (error) { er.textContent = 'Fel e-post eller lösenord.'; return; }
      w.remove(); done(data.session);
    });
  }

  let member = null;
  const ready = (async () => {
    const client = await sb();
    let { data } = await client.auth.getSession();
    let session = data.session;
    for (;;) {
      if (!session) session = await new Promise(res => showLogin(client, res));
      const { data: m } = await client.from('members').select('*').eq('id', session.user.id).maybeSingle();
      member = m || null;
      if (member && member.approved) break;
      await client.auth.signOut(); session = null;
      await new Promise(res => showLogin(client, s => { session = s; res(); }, 'Kontot är inte godkänt än. Be klubbchefen om åtkomst.'));
      if (session) continue;
    }
    addCss();
    if (EMB) return { client, session };
    const out = document.createElement('button'); out.id = 'jfaOut'; out.type = 'button'; out.textContent = 'Logga ut';
    out.onclick = async () => { await client.auth.signOut(); location.reload(); };
    const add = () => document.body.appendChild(out);
    document.body ? add() : document.addEventListener('DOMContentLoaded', add, { once: true });
    return { client, session };
  })();

  /* ---------- Cache över tabellen records ---------- */
  const store = new Map();            // coll -> Map(docId -> {rid, data})
  const collL = new Map(), docL = new Map();
  let lastAt = '', loaded = null;
  const coll = c => { let m = store.get(c); if (!m) store.set(c, m = new Map()); return m; };
  const clean = d => { const o = { ...(d || {}) }; delete o.oldId; return o; };
  // Stora sidor hämtas bara när de öppnas, inte vid inloggningen
  const LAZY = ['sidor', 'tidernotion'];
  const docIdOf = r => (r.data && r.data.oldId != null && r.data.oldId !== '') ? String(r.data.oldId) : String(r.id);

  function put(r) {
    if (!r || !r.coll || LAZY.includes(r.coll) || (EMB && !EMB.colls.includes(r.coll))) return;
    const m = coll(r.coll), id = docIdOf(r);
    m.set(id, { rid: r.id, data: r.data || {} });
    if (r.updated_at && r.updated_at > lastAt) lastAt = r.updated_at;
  }
  async function fetchAll(since) {
    const { client } = await ready; const rows = []; let from = 0;
    for (;;) {
      let q = client.from('records').select('id,coll,data,updated_at').order('updated_at').range(from, from + 999);
      if (EMB) q = q.in('coll', EMB.colls); else for (const c of LAZY) q = q.neq('coll', c);
      if (since) q = q.gt('updated_at', since);
      const { data, error } = await q; if (error) throw error;
      rows.push(...data); if (data.length < 1000) break; from += 1000;
    }
    return rows;
  }
  async function full() {
    const rows = await fetchAll('');
    const touched = new Set([...store.keys()]);
    store.clear(); lastAt = '';
    rows.forEach(put); rows.forEach(r => touched.add(r.coll));
    touched.forEach(emit);
  }
  function load() { return loaded ||= full(); }
  async function poll() {
    try {
      const rows = await fetchAll(lastAt);
      const cs = new Set(); rows.forEach(r => { put(r); cs.add(r.coll); }); cs.forEach(emit);
    } catch (e) { /* nästa varv */ }
  }
  load().then(async () => {
    setInterval(poll, POLL_MS);
    setInterval(() => full().catch(() => {}), FULL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    try {
      const { client } = await ready;
      client.channel('records-all').on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, p => {
        if (p.eventType === 'DELETE') { const old = p.old || {}; for (const [c, m] of store) for (const [id, v] of m) if (v.rid === old.id) { m.delete(id); emit(c); } return; }
        put(p.new); emit(p.new.coll);
      }).subscribe();
    } catch (e) { /* realtid är frivilligt – polling räcker */ }
  }).catch(() => {});

  /* ---------- Snapshots ---------- */
  const dsnap = (c, id) => { const v = coll(c).get(id); return { id, exists: !!v, ref: docRef(c, id), data: () => (v ? clean(v.data) : undefined) }; };
  const csnap = c => { const docs = [...coll(c).keys()].map(id => dsnap(c, id)); return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f) }; };
  function emit(c) {
    (collL.get(c) || new Set()).forEach(fn => { try { fn(csnap(c)); } catch (e) { console.error(e); } });
    for (const [p, set] of docL) { const [pc, pid] = p.split('/'); if (pc === c) set.forEach(fn => { try { fn(dsnap(c, pid)); } catch (e) { console.error(e); } }); }
  }

  /* ---------- Skrivningar ---------- */
  async function ridFor(c, id) {
    const v = coll(c).get(id); if (v) return v.rid;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return id;
    const h = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('jfa-admin:' + c + '/' + id))).slice(0, 16);
    h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
    const x = [...h].map(b => b.toString(16).padStart(2, '0')).join('');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
  }
  const fail = e => { const err = new Error(e && e.message || 'Kunde inte spara'); err.code = /row-level|permission|policy/i.test(err.message) ? 'invalid_argument' : 'unknown'; return err; };
  async function write(c, id, data) {
    await load(); const { client } = await ready;
    const rid = await ridFor(c, id), row = { id: rid, coll: c, data: { ...JSON.parse(JSON.stringify(data ?? {})), oldId: id } };
    const { error } = await client.from('records').upsert(row); if (error) throw fail(error);
    put({ ...row, updated_at: '' }); emit(c); nSoon();
  }
  async function remove(c, id) {
    await load(); const { client } = await ready; const v = coll(c).get(id); if (!v) return;
    const { error } = await client.from('records').delete().eq('id', v.rid); if (error) throw fail(error);
    coll(c).delete(id); emit(c);
  }
  const newId = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789', r = crypto.getRandomValues(new Uint8Array(20)); return [...r].map(b => a[b % 36]).join(''); };

  function docRef(c, id) {
    return {
      id, path: c + '/' + id,
      async get() {
        if (LAZY.includes(c)) { const { client } = await ready; const { data, error } = await client.from('records').select('data').eq('id', await ridFor(c, id)).maybeSingle(); if (error) throw fail(error); return { id, exists: !!data, data: () => (data ? clean(data.data) : undefined) }; }
        await load(); return dsnap(c, id);
      },
      async set(data, opt) { await load(); const cur = coll(c).get(id); await write(c, id, opt && opt.merge && cur ? { ...clean(cur.data), ...data } : data); },
      async update(patch) { await load(); const cur = coll(c).get(id); if (!cur) { const e = new Error('Dokumentet finns inte'); e.code = 'not_found'; throw e; } await write(c, id, { ...clean(cur.data), ...patch }); },
      async delete() { await remove(c, id); },
      onSnapshot(fn, onErr) {
        const p = c + '/' + id; let s = docL.get(p); if (!s) docL.set(p, s = new Set()); s.add(fn);
        load().then(() => fn(dsnap(c, id)), e => onErr && onErr(e));
        return () => s.delete(fn);
      },
    };
  }
  function collRef(c) {
    return {
      id: c, path: c,
      doc: id => docRef(c, id == null ? newId() : String(id)),
      async add(data) { const id = newId(); await write(c, id, data); return docRef(c, id); },
      async get() { await load(); return csnap(c); },
      onSnapshot(fn, onErr) {
        let s = collL.get(c); if (!s) collL.set(c, s = new Set()); s.add(fn);
        load().then(() => fn(csnap(c)), e => onErr && onErr(e));
        return () => s.delete(fn);
      },
    };
  }
  const split = p => { const i = String(p).indexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; };
  const nm = c => (EMB && EMB.map && EMB.map[c]) || c;
  /* Spelarutveckling: sport/data/<namn> sparas i samlingen contracts med id "sport:<namn>:<id>".
     Då gäller exakt samma läsregler i databasen som för spelarnas avtal (bara admin). */
  const SP = 'sport/data/';
  function sportRef(n) {
    const pre = 'sport:' + n + ':', base = collRef('contracts');
    const wrap = s => { const docs = s.docs.filter(d => d.id.startsWith(pre)).map(d => ({ ...d, id: d.id.slice(pre.length) })); return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f) }; };
    const doc = id => docRef('contracts', pre + (id == null ? newId() : String(id)));
    return { id: n, path: SP + n, doc, async add(d) { const r = doc(); await r.set(d); return r; }, async get() { return wrap(await base.get()); },
      onSnapshot(fn, e) { let last = null; return base.onSnapshot(s => { const w = wrap(s), k = JSON.stringify(w.docs.map(d => [d.id, d.data()])); if (k !== last) { last = k; fn(w); } }, e); } };
  }
  const db = { collection: c => c.startsWith(SP) ? sportRef(c.slice(SP.length)) : collRef(nm(c)), doc: p => { const [c, id] = split(p); return docRef(nm(c), id); } };
  const downloads = { async save({ filename, data }) { const u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); const a = document.createElement('a'); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 10000); } };

  /* ---------- Användaren ---------- */
  const role = () => String(member && member.role || 'view').toLowerCase();
  const user = {
    id: async () => (await ready).session.user.id,
    me: async () => { const s = (await ready).session; return { name: (member && member.name) || s.user.user_metadata?.name || s.user.email, email: s.user.email }; },
    can: async () => { await ready; return !!(member && member.approved) && !['view', 'läsare', 'viewer'].includes(role()); },
    isOwner: async () => { await ready; return role() === 'owner'; },
    canEdit: async () => { await ready; return ['owner', 'admin'].includes(role()); },
  };

  /* ---------- Fråga Claude: samtalet går via /api/claude, verktygen körs här i webbläsaren ---------- */
  const API = /\.vercel\.app$/.test(location.hostname) ? '' : 'https://jfa-admin.vercel.app';
  async function sample(messages, { tools = [], signal, onText } = {}) {
    const msgs = messages.map(m => ({ role: m.role, content: m.content }));
    const defs = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema || { type: 'object', properties: {} } }));
    let text = '';
    for (let i = 0; i < 12; i++) {
      const r = await fetch(API + '/api/claude', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await window.__jfaShim.token() }, body: JSON.stringify({ messages: msgs, tools: defs }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Claude kunde inte nås (' + r.status + ').');
      const C = Array.isArray(j.content) ? j.content : [];
      const t = C.filter(b => b.type === 'text').map(b => b.text).join('');
      if (t) { text = t; if (onText) onText({ text }); }
      if (j.stop_reason !== 'tool_use') return { text: text + (j.stop_reason === 'max_tokens' ? '\n\nSvaret blev för långt och klipptes av.' : '') };
      msgs.push({ role: 'assistant', content: C });
      const out = [];
      for (const b of C.filter(b => b.type === 'tool_use')) {
        if (signal && signal.aborted) throw new DOMException('Avbrutet', 'AbortError');
        const tl = tools.find(x => x.name === b.name);
        try { if (!tl) throw new Error('Okänt verktyg'); const v = await tl.execute(b.input || {}); out.push({ type: 'tool_result', tool_use_id: b.id, content: (JSON.stringify(v) || 'ok').slice(0, 60000) }); }
        catch (e) { out.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: String(e && e.message || e) }); }
      }
      msgs.push({ role: 'user', content: out });
    }
    return { text: text || 'Det blev för många steg. Dela upp frågan och försök igen.' };
  }

  /* ---------- Träningstider ↔ Notion: körs när sidan öppnas, efter varje ändring och varje minut medan sidan syns ---------- */
  let nT = 0, nRun = false, nAgain = false, nPill = null;
  function nSay(t, bad) {
    if (!nPill) { nPill = document.createElement('button'); nPill.type = 'button'; nPill.id = 'nPill'; nPill.title = 'Synka med Notion nu'; nPill.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:50;font:600 12px/1.3 Inter,Montserrat,system-ui,sans-serif;padding:8px 12px;border-radius:999px;border:1px solid rgba(0,0,0,.15);cursor:pointer;max-width:min(340px,80vw);text-align:left'; nPill.onclick = () => nSync(); document.body.appendChild(nPill); }
    nPill.textContent = t; nPill.style.background = bad ? '#fff1ee' : '#fff'; nPill.style.color = bad ? '#8f1d0c' : '#1d4a12';
  }
  async function nSync() {
    if (nRun) { nAgain = true; return; } nRun = true; clearTimeout(nT);
    try {
      for (let i = 0; i < 6; i++) {
        nSay('Notion: synkar …');
        const r = await fetch(API + '/api/tider-notion', { method: 'POST', headers: { Authorization: 'Bearer ' + await window.__jfaShim.token() } });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'fel ' + r.status);
        if (j.franNotion || j.borttagna) await full();
        if (j.busy) { await new Promise(z => setTimeout(z, 4000)); continue; }
        const kl = new Date().toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
        if (j.stopp) nSay('Notion: ' + j.stopp, true); else if (j.fel) nSay(`Notion: synkad ${kl}, men ${j.fel} ${j.fel === 1 ? 'rad' : 'rader'} i Notion behöver rättas (se Synkstatus)`, true); else nSay('Notion: synkad ' + kl);
        if (!j.more) break;
      }
    } catch (e) { nSay('Notion: kunde inte synka. Tryck för att försöka igen.', true); console.warn('Notion-synk:', e.message); }
    nRun = false; if (nAgain) { nAgain = false; nSoon(); }
  }
  const nOn = () => EMB && EMB.colls.some(c => ['tider', 'matcher', 'tidersommar'].includes(c));
  function nSoon() { if (!nOn()) return; clearTimeout(nT); nT = setTimeout(nSync, 2500); }
  if (nOn()) load().then(async () => { if (!(await user.canEdit())) return; nSync(); setInterval(() => { if (!document.hidden) nSync(); }, 60000); }).catch(() => {});

  window.claude = {
    async use(cap) {
      if (cap === 'db') { await ready; return db; }
      if (cap === 'user') { await ready; return user; }
      if (cap === 'downloads' && EMB) return downloads;
      if (cap === 'sample' && !EMB) { await ready; return sample; }
      throw new Error(cap + ' finns bara i Claude');
    },
  };
  window.__jfaShim = { reload: () => full(), store, token: async () => { const c = await sb(); const { data } = await c.auth.getSession(); return data.session?.access_token || ''; } };
})();
