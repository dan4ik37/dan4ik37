// site-voice (owner 03.12 «Не видно, кто в войсе сидит, хотя есть»): who is inside each voice channel of the site server, live,
// in real headless Chrome (no npm, downloads denied). Login is faked inside the page; every voice RPC (cv_pass / cv_check /
// cv_ping / cv_ping2 / cv_leave / cv_who / site_voice_list / cam_me) goes to a LOCAL fake server that copies the SQL rules of
// community.sql (voice_here, 75 s freshness) — nothing is written to the production database. Signalling: real Supabase Realtime on a
// random test topic (as t169-e2e); TURN: the real relay (kids realm = address hidden = relay only), so "they hear each other" is real.
//  (1) A (PC, dark) and B (phone, light) join «Общий» through the real buttons and connect;
//  (2) both see each other under «Общий» in the channel list; C (PC, light, signed in, not in voice) sees both within seconds;
//  (3) G (phone, guest) sees how many are inside; (4) B leaves — A and C see it fast; (5) the call bar: drag, remember, collapse.
// Run from the site root: node scripts/voice-e2e.cjs   (CHROME=…, PYTHON=…, SHOTS=<dir> for screenshots, TAG=before|after)
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http'), { spawn } = require('child_process');
const SITE = path.resolve(process.env.SITE_DIR || path.join(__dirname, '..'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TMP = process.env.D37_TMP || (fs.existsSync('M:/d37/claude-tmp') ? 'M:/d37/claude-tmp/site-voice' : os.tmpdir());
const SHOTS = process.env.SHOTS || '', TAG = process.env.TAG || 'run';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0, n = 0;
const ok = (c, m, x) => { n++; console.log((c ? '  ✓ ' : '  ✗ ') + m + (x !== undefined ? ' ' + JSON.stringify(x) : '')); if (!c) fails++; return c; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
async function startSite(){
  if (process.env.BASE) return { base: process.env.BASE.replace(/\/$/, ''), stop(){} };
  const port = await freePort();
  const py = spawn(process.env.PYTHON || 'python', [path.join(SITE, 'scripts/serve.py'), String(port)], { cwd: SITE, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/`); if (r.ok) break; } catch (e) {} await sleep(150); }
  return { base: `http://127.0.0.1:${port}`, stop(){ try { py.kill(); } catch (e) {} } };
}

// ── local fake of the voice part of community.sql (ч. 15/16/18): voice_here, cv_pass, cv_check, cv_ping(2), cv_leave, cv_who, site_voice_list ──
const TTL = 75000, SITE_V = [{ id: 0, name: 'Общий', position: 0, limit: 0 }, { id: -1, name: 'Игра', position: 1, limit: 0 }, { id: -2, name: 'Тихий', position: 2, limit: 0 }];
const vh = new Map(), calls = [];   // key ch|uid → { ch, uid, nick, seen }
const fresh = ch => [...vh.values()].filter(r => r.ch === ch && Date.now() - r.seen < TTL).sort((a, b) => a.seen0 - b.seen0);
function fakeRpc(name, uid, nick, a, tag){
  calls.push([name, uid ? uid.slice(0, 4) : 'anon', a?.p_channel]);
  const ch = Number(a?.p_channel || 0);
  if (name === 'site_voice_list') return { ok: true, can: false, cap: 6, channels: SITE_V.map(c => ({ ...c, max: 6, n: fresh(c.id).length })) };
  if (!uid) return { __err: { code: '42501', message: 'permission denied for function ' + name } };
  if (name === 'cam_me') return { cam: false };
  if (name === 'cv_pass') {
    if (ch < 0 && !SITE_V.some(c => c.id === ch)) return { ok: false, reason: 'not_found' };
    if (fresh(ch).filter(r => r.uid !== uid).length >= 6) return { ok: false, reason: 'full', max: 6 };
    for (const [k, r] of vh) if (r.uid === uid && r.ch !== ch) vh.delete(k);
    const old = vh.get(ch + '|' + uid);
    vh.set(ch + '|' + uid, { ch, uid, nick, seen: Date.now(), seen0: old?.seen0 || Date.now() });
    return { ok: true, max: 6, cam: false, topic: tag + String(ch).replace('-', 'm'), pass: uid + '.e2e.' + ch };
  }
  if (name === 'cv_check') {
    const [pu, , pc] = String(a.p_pass || '').split('.');
    if (+pc !== ch) return null;
    const r = vh.get(ch + '|' + pu);
    return r && Date.now() - r.seen < TTL ? { uid: r.uid, nick: r.nick, role: 'user', staff: false } : null;
  }
  if (name === 'cv_ping' || name === 'cv_ping2') { const r = vh.get(ch + '|' + uid); if (r) r.seen = Date.now(); return name === 'cv_ping' ? { ok: !!r } : { ok: !!r, kicked: false, until: null, reason: '', out: [] }; }
  if (name === 'cv_leave') { vh.delete(ch + '|' + uid); return { ok: true }; }
  if (name === 'cv_who') return { ok: true, max: 6, cap: 6, limit: 0, people: fresh(ch).slice(0, 50).map(r => ({ uid: r.uid, nick: r.nick })), can_set: false };
  return { ok: false, reason: 'auth' };
}
function startFake(tag){
  return new Promise(res => {
    const srv = http.createServer((req, rs) => {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
      if (req.method === 'OPTIONS') { rs.writeHead(204, cors); rs.end(); return; }
      let b = ''; req.on('data', d => { b += d; if (b.length > 1e5) req.destroy(); });
      req.on('end', () => {
        let j = {}; try { j = JSON.parse(b || '{}'); } catch (e) {}
        const name = String(req.url).replace(/^\/rpc\//, '').replace(/\W/g, '');
        const out = fakeRpc(name, j.uid || null, String(j.nick || 'игрок').slice(0, 24), j.a || {}, tag);
        rs.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); rs.end(JSON.stringify(out === undefined ? null : out));
      });
    });
    srv.listen(0, '127.0.0.1', () => res({ url: `http://127.0.0.1:${srv.address().port}`, stop(){ srv.close(); } }));
  });
}

async function chrome({ phone, theme }){
  fs.mkdirSync(TMP, { recursive: true });
  const port = await freePort(), profile = fs.mkdtempSync(path.join(TMP, 'chr-'));
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore', env: { ...process.env, TMP, TEMP: TMP } });
  let page = null;
  for (let i = 0; i < 80 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch (e) {} if (!page) await sleep(250); }
  if (!page) { proc.kill(); throw new Error('Chrome did not start'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const cb = new Map(), errs = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && cb.has(d.id)) { const [a, b] = cb.get(d.id); cb.delete(d.id); d.error ? b(new Error(d.error.message)) : a(d.result); return; }
    if (d.method === 'Runtime.exceptionThrown') errs.push((d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text || '').slice(0, 300)); };
  const send = (method, params = {}) => new Promise((a, b) => { const i = ++id; cb.set(i, [a, b]); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.setDownloadBehavior', { behavior: 'deny' });
  const W = phone ? 390 : 1440, H = phone ? 844 : 900;
  if (phone) {
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  } else await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  const L = { d37_age_ask: String(Date.now() + 864e6), d37_app: JSON.stringify({ x: 1, v: 1 }), d37_theme: theme, d37_age: JSON.stringify({ y: new Date().getFullYear() - 17, s: 'g', fa: Date.now() - 40 * 864e5 }), d37_cookie: '1', d37_ds_tip: '1' };
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{if(!sessionStorage.getItem('sv1')){sessionStorage.setItem('sv1','1');${Object.entries(L).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)});`).join('')}}}catch(e){}` });
  const until = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch (e) {} await sleep(200); } return false; };
  const shot = async (name, clip) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const r = await send('Page.captureScreenshot', Object.assign({ format: 'png' }, clip ? { clip: Object.assign({ scale: 1 }, clip) } : {}));
    fs.writeFileSync(path.join(SHOTS, `${TAG}-${name}.png`), Buffer.from(r.data, 'base64'));
  };
  // a real touch / mouse drag (for the call bar)
  const drag = async (x0, y0, x1, y1, touch) => {
    if (touch) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
      for (let i = 1; i <= 8; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / 8, y: y0 + (y1 - y0) * i / 8 }] }); await sleep(16); }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 8; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * i / 8, y: y0 + (y1 - y0) * i / 8, button: 'left', buttons: 1 }); await sleep(16); }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 });
    }
  };
  const tap = async (x, y, touch) => {
    if (touch) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); }
  };
  const close = async () => { try { ws.close(); } catch (e) {} try { proc.kill(); } catch (e) {} await sleep(400); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {} };
  return { send, ev, until, close, errs, shot, drag, tap, W, H, phone };
}
const READY = `typeof sbClient !== 'undefined' && !!window.D37Route && !!window.D37Phone && document.readyState === 'complete'`;
const XSS = '<img src=x onerror="window.__xss=1">';
// fake login (uid null — guest) + voice RPCs to the local fake server; reads of other data — real (read only); any other write — refused here
const STUB = (fake, uid, nick) => `(async () => {
  // modules one after another, with a retry (four Chrome pages on one local server under a busy PC: a script load can drop once)
  for (const m of ['ds', 'calls']) for (let i = 0; ; i++) { try { await D37Phone.need(m); break; } catch (e) { if (i >= 4) throw e; await new Promise(r => setTimeout(r, 700)); } }
  const real = window.__realRpc = window.__realRpc || D37Phone.rpc, F = ${JSON.stringify(fake + '/rpc/')};
  const FAKE = /^(cv_pass|cv_check|cv_ping|cv_ping2|cv_leave|cv_who|site_voice_list|cam_me)$/;
  const READ = /^(cm_list_public|cm_server_get|cm_layout|cm_events|cm_catalog|ds2_info|ds3_info|dsm_info|cf_server_get|ds_people_meta|cm_notif_get|chat_info|nick17_info)$/;
  window.__rpcLog = [];
  const FX = { cm_my: [], ds_me: { ok: true, status: 'online' }, ds_friends: { ok: true, friends: [], incoming: [], outgoing: [], blocked: [], ignored: [] }, comm_ping: { ok: true } };
  D37Phone.rpc = async (n, a) => {
    window.__rpcLog.push(n);
    if (FAKE.test(n)) {
      const r = await fetch(F + n, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uid: (typeof currentUser !== 'undefined' && currentUser?.id) || null, nick: D37Phone.myNick(), a: a || {} }) });
      const j = await r.json();
      return j && j.__err ? { data: null, error: j.__err, missing: false } : { data: j, error: null };
    }
    if (n in FX) return { data: FX[n], error: null };   // own data of the faked account (as t169-e2e): no servers of my own, no friends
    if (READ.test(n)) return real(n, a);
    return { data: { ok: false, reason: 'auth' }, error: null };
  };
  ${uid ? `currentUser = { id: ${JSON.stringify(uid)} }; currentProfile = { id: currentUser.id, nick: ${JSON.stringify(nick)}, role: 'user' }; currentRole = 'user'; try { chatNick = currentProfile.nick; } catch (e) {}` : ''}
  D37DS.sv.missing = false; D37DS.sv.list = null; D37DS.sv.at = 0;
  window.dispatchEvent(new Event('d37:auth'));
  return 1;
})()`;
// who is drawn under a voice channel of the site server in the channel list (page /chat)
const LIST = ch => `[...document.querySelectorAll('.ds-chans .ds-vppl[data-vch="o${ch}"]')].map(b => b.innerText.replace(/\\s+/g, ' ').trim()).filter(Boolean).join(' | ')`;

(async () => {
  const tag = 'sve2e' + Math.random().toString(36).slice(2, 9).replace(/[^a-z0-9]/g, 'a');
  const site = await startSite(), fake = await startFake(tag);
  const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', UB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', UC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const NA = 'Аня', NB = 'Боря' + XSS, NC = 'Света';
  const A = await chrome({ phone: false, theme: 'dark' }), B = await chrome({ phone: true, theme: 'light' }), C = await chrome({ phone: false, theme: 'light' }), G = await chrome({ phone: true, theme: 'dark' });
  const all = [A, B, C, G];
  try {
    // pages one after another (not all at once): each loads ~80 files from the one local server
    let loaded = 0;
    for (const [X, uid, nick] of [[A, UA, NA], [B, UB, NB], [C, UC, NC], [G, null, '']]) {
      await X.send('Page.navigate', { url: site.base + '/' });
      if (await X.until(READY, 90000)) loaded++;
      await X.ev(STUB(fake.url, uid, nick));
    }
    ok(loaded === 4, 'four Chrome pages loaded the site');
    await Promise.all([C, G].map(x => x.ev(`location.hash = '#/chat/general', 1`)));
    // ═══ (1) A and B join «Общий» with the real button ═══
    for (const X of [A, B]) {
      await X.ev(`location.hash = '#/chat/general', 1`);
      ok(await X.until(`document.querySelectorAll('.ds-chans a.ds-ch[href*="/chat/voice"]').length === 3`, 45000), `${X === A ? 'A' : 'B'}: three site voice channels in the list`,
        await X.ev(`({ url: location.pathname + location.hash, chans: [...document.querySelectorAll('.ds-chans a.ds-ch')].map(a => a.getAttribute('href')).slice(0, 12), main: (document.querySelector('#dsHost, main')?.innerText || '').slice(0, 300) })`).catch(e => String(e)));
      await X.ev(`location.hash = '#/chat/voice', 1`);
      const jb = await X.until(`!!document.querySelector('.vc [data-v="join"]')`, 40000);
      ok(jb, `${X === A ? 'A (PC)' : 'B (phone)'}: «🔊 Зайти в голосовой» is there`, jb ? undefined : await X.ev(`({ url: location.pathname + location.hash, vc: (document.querySelector('.ds-voice, .vc')?.innerText || '').slice(0, 300), main: (document.querySelector('#dsHost')?.innerText || document.body.innerText).slice(0, 500), rpc: (window.__rpcLog || []).slice(-30) })`).catch(e => String(e)));
      if (!jb) throw new Error('no join button');
      await X.ev(`document.querySelector('.vc [data-v="join"]').click(), 1`);
      ok(await X.until(`D37Calls.voiceInfo()?.channel === 0`, 20000), `${X === A ? 'A' : 'B'}: inside «Общий»`, await X.ev(`document.querySelector('.vc-err')?.innerText || ''`).catch(() => ''));
    }
    const t0 = Date.now();
    const conn = await A.until(`(D37Calls._test.net()?.peers || []).some(p => p.state === 'ok')`, 60000) && await B.until(`(D37Calls._test.net()?.peers || []).some(p => p.state === 'ok')`, 20000);
    ok(conn, 'A and B connected (hear each other)', { ms: Date.now() - t0, a: await A.ev(`D37Calls._test.net()`), relay: await A.ev(`D37Calls.hideIp() + '/' + D37Calls.relayOk()`) });
    const audio = await A.until(`[...document.querySelectorAll('#d37Audio audio')].some(a => a.srcObject && a.srcObject.getAudioTracks().some(t => t.readyState === 'live'))`, 10000);
    ok(audio, 'A plays B\'s live audio track');
    // ═══ (2) the list under «Общий» ═══
    const tL = Date.now();
    const seeA = await A.until(`(${LIST(0)}).includes(${JSON.stringify(NB.slice(0, 4))}) && (${LIST(0)}).includes(${JSON.stringify(NA)})`, 15000);
    ok(seeA, 'A: «Общий» lists A and B', await A.ev(LIST(0)));
    const seeB = await B.until(`(${LIST(0)}).includes(${JSON.stringify(NA)})`, 15000);
    ok(seeB, 'B (phone): «Общий» lists A', await B.ev(LIST(0)));
    const seeC = await C.until(`(${LIST(0)}).includes(${JSON.stringify(NA)}) && (${LIST(0)}).includes(${JSON.stringify(NB.slice(0, 4))})`, 40000);
    ok(seeC, 'C (signed in, not in voice): «Общий» lists A and B', { ms: Date.now() - tL, list: await C.ev(LIST(0)) });
    console.log('    C SEES WHO IS INSIDE AFTER ' + (Date.now() - tL) + ' ms');
    const seeG = await G.until(`/2/.test(${LIST(0)}) || (${LIST(0)}).includes(${JSON.stringify(NA)})`, 40000);
    ok(seeG, 'G (guest, phone): «Общий» shows who / how many are inside', await G.ev(LIST(0)));
    ok(!(await Promise.all(all.map(x => x.ev('!!window.__xss')))).some(Boolean), 'nick with <img> is drawn as text');
    ok(await C.ev(`!!document.querySelector('.ds-chans .ds-vppl[data-vch="o0"] .ph-ava, .ds-chans .ds-vppl[data-vch="o0"] img, .ds-chans .ds-vppl[data-vch="o0"] [class*="ava"]')`), 'C: avatars next to the names');
    if (process.env.QUICK === '1') { for (const [nm, X] of [['A', A], ['B', B], ['C', C], ['G', G]]) ok(X.errs.length === 0, `${nm}: no JS errors`, X.errs); throw new Error('QUICK stop'); }
    // screenshots: the channel column
    const colShot = async (X, name) => {
      const r = await X.ev(`(() => { const s = document.querySelector('.ds-side'); if (!s) return null; const b = s.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, innerHeight - b.y) }; })()`);
      await X.shot(name, r && r.width > 50 ? r : null);
    };
    await colShot(A, 'A-pc-dark-list'); await colShot(C, 'C-pc-light-observer');
    await B.ev(`document.querySelector('[data-ds="left"]')?.click(), 1`); await sleep(600); await B.shot('B-phone-light-list');
    await B.ev(`document.querySelector('[data-ds="left"]')?.click(), 1`);
    await G.ev(`document.querySelector('[data-ds="left"]')?.click(), 1`); await sleep(600); await G.shot('G-phone-dark-guest');
    // ═══ (5) the call bar (pill): drag, remember, collapse — on the game page it starts in a corner ═══
    if (process.env.NO_PILL !== '1') {
      await A.ev(`location.hash = '#/chat/general', 1`); await sleep(800);
      const pillBox = X => X.ev(`(() => { const p = document.querySelector('.call-pill'); if (!p || p.hidden) return null; const b = p.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), mini: p.classList.contains('cp-mini') }; })()`);
      const p0 = await pillBox(A);
      ok(!!p0, 'A: the call bar is shown outside the voice page', p0);
      await A.shot('A-pill-pc-dark');
      if (p0) {
        // drag by the bar body (not a button)
        await A.drag(p0.x + 14, p0.y + p0.h / 2, 120, A.H - 120, false); await sleep(300);
        const p1 = await pillBox(A);
        ok(p1 && Math.abs(p1.x - (120 - 14)) < 40 && Math.abs(p1.y + p1.h / 2 - (A.H - 120)) < 40, 'A: the call bar moves with the mouse', { p0, p1 });
        ok(await A.ev(`!document.querySelector('#phone.open, .ph-open, .ph-sheet.open') && !(D37Phone.isOpen?.())`), 'A: a drag does not open the call screen');
        const saved = await A.ev(`(() => { try { return localStorage.getItem('d37_pill_pos'); } catch (e) { return null; } })()`);
        ok(!!saved, 'A: position remembered on this device', saved);
        // off-screen drag stays on screen
        await A.drag(p1.x + 14, p1.y + p1.h / 2, A.W + 300, -200, false); await sleep(300);
        const p2 = await pillBox(A);
        ok(p2 && p2.x >= 0 && p2.y >= 0 && p2.x + p2.w <= A.W && p2.y + p2.h <= A.H, 'A: the bar stays on screen', p2);
        await A.ev(`location.reload(), 1`); await sleep(1500); await A.until(READY, 90000); await A.ev(STUB(fake.url, UA, NA));
        // after a reload the voice is gone (new page) — rejoin and check the bar comes back where it was
        await A.ev(`location.hash = '#/chat/voice', 1`); await A.until(`!!document.querySelector('.vc [data-v="join"]')`, 30000);
        await A.ev(`document.querySelector('.vc [data-v="join"]').click(), 1`); await A.until(`D37Calls.voiceInfo()?.channel === 0`, 20000);
        await A.ev(`location.hash = '#/chat/general', 1`); await sleep(1200);
        const p3 = await pillBox(A);
        ok(p3 && p2 && (Math.abs(p3.x - p2.x) < 6 || Math.abs(p3.x + p3.w - p2.x - p2.w) < 6) && Math.abs(p3.y - p2.y) < 6, 'A: after reload the bar is where it was left (same edge; its width follows the clock)', { p2, p3 });
        // collapse: a tap on the bar body makes it a small round button; a tap on it opens it again
        const pc = p3 || p2;
        await A.tap(pc.x + 18, pc.y + pc.h / 2, false); await sleep(300);
        const p4 = await pillBox(A);
        ok(p4 && p4.mini && p4.w <= 56 && p4.h <= 56, 'A: a tap on the bar collapses it to a small round button', p4);
        await A.shot('A-pill-mini');
        await A.tap(p4.x + p4.w / 2, p4.y + p4.h / 2, false); await sleep(300);
        const p5 = await pillBox(A);
        ok(p5 && !p5.mini, 'A: a tap on the round button opens the bar again', p5);
      }
      // phone: game page — the bar starts in a corner, away from the game's top HUD; touch drag works; buttons reachable
      await B.ev(`location.hash = '#/chat/general', 1`); await sleep(600);
      // a stand-in game HUD: the task line on top (as «СРУБИ ДЕРЕВО ТОПОРОМ»), the menu top-right, the stick bottom-left, the thumb buttons bottom-right
      const HUD = `(() => { document.getElementById('fakeHud')?.remove(); const h = document.createElement('div'); h.id = 'fakeHud';
        h.innerHTML = '<div data-h="task" style="position:fixed;left:20%;width:60%;top:64px;height:34px;z-index:9200;background:#0009;color:#fff;font:700 14px sans-serif;display:grid;place-items:center">СРУБИ ДЕРЕВО ТОПОРОМ</div>'
          + '<div data-h="menu" style="position:fixed;right:8px;top:8px;width:132px;height:44px;z-index:9200;background:#0006"></div>'
          + '<div data-h="stick" style="position:fixed;left:16px;bottom:16px;width:150px;height:150px;border-radius:50%;z-index:9200;background:#fff3"></div>'
          + '<div data-h="act" style="position:fixed;right:16px;bottom:16px;width:150px;height:200px;z-index:9200;background:#fff3"></div>';
        document.body.appendChild(h); return 1; })()`;
      const overHud = X => X.ev(`(() => { const p = document.querySelector('.call-pill').getBoundingClientRect(); return [...document.querySelectorAll('#fakeHud [data-h]')].filter(e => { const r = e.getBoundingClientRect(); return !(p.right <= r.left || p.left >= r.right || p.bottom <= r.top || p.top >= r.bottom); }).map(e => e.dataset.h); })()`);
      await B.ev(HUD);
      await B.ev(`(() => { try { localStorage.removeItem('d37_pill_pos'); } catch (e) {} document.body.classList.add('game-on'); document.documentElement.classList.add('gs-full'); D37Calls.pill(); return 1; })()`); await sleep(400);
      const g0 = await pillBox(B), hit0 = await overHud(B);
      ok(g0 && (g0.x <= 16 || g0.x + g0.w >= B.W - 16) && !hit0.length, 'B: in a game the bar starts at a screen edge, over none of the game HUD', { g0, hit0 });
      await B.shot('B-pill-game-phone-light');
      if (g0) {
        // a tap on the round button opens the bar; it stays on screen and off the HUD
        await B.tap(g0.x + g0.w / 2, g0.y + g0.h / 2, true); await sleep(400);
        const gx = await pillBox(B), hitx = await overHud(B);
        ok(gx && !gx.mini && gx.x >= 0 && gx.x + gx.w <= B.W && !hitx.length, 'B: tap opens the bar in the game, on screen, off the HUD', { gx, hitx });
        await B.shot('B-pill-game-open-phone-light');
        const btns = await B.ev(`[...document.querySelectorAll('.call-pill button')].map(b => { const r = b.getBoundingClientRect(); return [b.dataset.p, Math.round(r.width), Math.round(r.height), r.x >= 0 && r.right <= innerWidth && r.y >= 0 && r.bottom <= innerHeight]; })`);
        ok(btns.length >= 3 && btns.every(b => b[1] >= 30 && b[2] >= 30 && b[3]), 'B: bar buttons are big enough and on screen', btns);
        await B.drag(gx.x + 12, gx.y + gx.h / 2, 60, 300, true); await sleep(300);
        const g1 = await pillBox(B);
        ok(g1 && Math.abs(g1.y + g1.h / 2 - 300) < 40, 'B: the bar follows a finger', { g0, g1 });
        await B.ev(`document.querySelector('.call-pill [data-p="mute"]').click(), 1`); await sleep(200);
        ok(await B.ev(`!!D37Calls._test.room()?.mute`), 'B: 🎙 on the bar still works after a drag');
        await B.ev(`document.querySelector('.call-pill [data-p="mute"]').click(), 1`);
      }
      // PC game page (dark): the same — not over the task line
      await A.ev(HUD); await A.ev(`(() => { document.body.classList.add('game-on'); document.documentElement.classList.add('gs-full'); D37Calls.pill(); return 1; })()`); await sleep(400);
      const a0 = await pillBox(A), hitA = await overHud(A);
      ok(a0 && !hitA.length, 'A (PC): in a game the bar is over none of the game HUD', { a0, hitA });
      await A.shot('A-pill-game-pc-dark');
      await A.ev(`(() => { document.getElementById('fakeHud')?.remove(); document.body.classList.remove('game-on'); document.documentElement.classList.remove('gs-full'); return 1; })()`);
      await B.ev(`(() => { document.getElementById('fakeHud')?.remove(); document.body.classList.remove('game-on'); document.documentElement.classList.remove('gs-full'); return 1; })()`);
    }
    // ═══ (4) B leaves — A sees it at once, C soon ═══
    await A.ev(`location.hash = '#/chat/general', 1`); await sleep(500);
    await B.ev(`D37Calls.voiceLeave(), 1`);
    const tl = Date.now();
    ok(await A.until(`!(${LIST(0)}).includes(${JSON.stringify(NB.slice(0, 4))})`, 70000), 'A: B is gone from «Общий» after leaving', { ms: Date.now() - tl });
    ok(await C.until(`!(${LIST(0)}).includes(${JSON.stringify(NB.slice(0, 4))}) && (${LIST(0)}).includes(${JSON.stringify(NA)})`, 40000), 'C: B gone, A still there', { ms: Date.now() - tl, list: await C.ev(LIST(0)) });
    await A.ev(`D37Calls.voiceLeave(), 1`);
    ok(await C.until(`!(${LIST(0)})`, 40000), 'C: «Общий» empty after both left');
    for (const [nm, X] of [['A', A], ['B', B], ['C', C], ['G', G]]) ok(X.errs.length === 0, `${nm}: no JS errors`, X.errs);
    console.log('    voice RPC calls by kind: ' + JSON.stringify(calls.reduce((m, c) => (m[c[0]] = (m[c[0]] || 0) + 1, m), {})));
  } finally { for (const x of all) await x.close(); fake.stop(); site.stop(); }
  console.log(`\nvoice-e2e: ${n - fails} of ${n} passed${fails ? ', failed ' + fails : ''}`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
