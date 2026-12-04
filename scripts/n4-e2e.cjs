// lane N (N4, ENGINE_SITE_INTEGRATION §1.2): ОБЩИЙ МИР без сервера игр — /hub/play?join=<КОД> в трёх настоящих Chrome (headless, без npm,
// загрузки запрещены). A открывает ссылку первым — его движок становится хозяином мира (хозяин-авторитет), B входит по той же ссылке
// (обычный клиент мира по каналу данных WebRTC), оба видят один мир: та же планета, те же постройки, хозяин считает обоих; C приходит
// позже и видит тот же мир. Ошибок страницы и p2p-записей в errlog нет. Мир считает хозяин: страница читает его состояние власти
// (mode_state), выдача себе 50 досок у участника откатывается хозяином (lane C 03.12).
// Запуск из корня сайта:
//   node scripts/n4-e2e.cjs                                  — локально: сайт scripts/serve.py + свой «Realtime» (t175-e2e), пакет d37/
//   BASE=https://www.dan4ik37.com node scripts/n4-e2e.cjs     — на живом сайте: настоящий Supabase Realtime и ICE сайта (вход не нужен:
//                                                              страницы — «друзья 18+» подменой списка друзей в самой странице)
const path = require('path');
process.env.PACK = process.env.PACK || path.join(__dirname, '..', 'd37');
const T = require('./t175-e2e.cjs');
const { rtHub, startSite, chrome, READY, LOADED, UIDS, FRIENDS, sleep } = T;
const BASE = (process.env.BASE || '').replace(/\/+$/, '');
let fails = 0, n = 0;
const ok = (c, m, x) => { n++; console.log((c ? '  ✓ ' : '  ✗ ') + m + (x !== undefined ? ' ' + JSON.stringify(x).slice(0, 600) : '')); if (!c) fails++; };
// errlog страницы — в window.__errs (наружу не уходит)
const ERRS = `(() => { const f = (w, e) => { (window.__errs = window.__errs || []).push(String(w) + ' | ' + String(e && e.message || '')); }; f.__w = 1; window.d37Err = f; setInterval(() => { if (window.d37Err && !window.d37Err.__w) window.d37Err = f; }, 20); })();`;
const DIAG = `(D37JoinP2P.diag() || {})`;
// «метки мира» для общего мира: планета (радиус, хэш формы планеты в начале), постройки (число), люди в мире хозяина
const MARKS = `(() => { const h = D37Hub._st.h, a = h && h.state && h.state.app; let p = {}; try { p = JSON.parse(a.planet_stats()); } catch (e) {}
  const g = h.gameStats() || {}, s = h.stats() || {}, j = D37JoinP2P.state() || {};
  return { radius: p.radius_m, parts: g.parts, drops: g.drops, chars: s.characters, links: j.links | 0, host: !!j.host, failed: j.failed || '', remote: !!(a && a.world_remote && a.world_remote()) }; })()`;
// lane M 04.12 (release check 03.12: A 26 / B 17 drops): what lies on the ground as the page's own save has it — the home
// region's `drops` (item @ x,z to the metre), the player's place, the region count — so a mismatch says WHAT differs
const DROPS = `(() => { try { const b = D37Hub._st.h.save(); const t = new TextDecoder('utf-8', { fatal: false }).decode(b);
  const i = t.indexOf('drops:'); const seg = i < 0 ? '' : t.slice(i, t.indexOf(']', i) + 1);
  const list = [...seg.matchAll(/\\("([^"]+)",\\s*\\(([-\\d.e]+),\\s*([-\\d.e]+),\\s*([-\\d.e]+)\\)\\)/g)].map(m => m[1] + '@' + Math.round(+m[2]) + ',' + Math.round(+m[4])).sort();
  const pl = /player:\\s*\\(([-\\d.e]+),\\s*([-\\d.e]+),\\s*([-\\d.e]+)/.exec(t);
  const all = [...t.matchAll(/\("([a-z0-9_]+)",\s*\(([-\d.e]+),\s*([-\d.e]+),\s*([-\d.e]+)\)\)/g)].map(m => m[1] + '@' + Math.round(+m[2]) + ',' + Math.round(+m[4])).sort();
  const byItem = {}; for (const a of all) { const k = a.split('@')[0]; byItem[k] = (byItem[k] || 0) + 1; }
  let me = null; try { me = JSON.parse(D37Hub._st.h.state.app.stats()).pos.map(Math.round); } catch (e) {}
  return { n: list.length, list: list.slice(0, 40), allN: all.length, byItem, player: pl ? [Math.round(+pl[1]), Math.round(+pl[3])] : null, pos: me, regions: (t.match(/key:/g) || []).length }; } catch (e) { return { err: String(e).slice(0, 120) }; } })()`;
const rndCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.random() * 31 | 0]).join('');

(async () => {
  const rt = BASE ? null : rtHub();
  const site = BASE ? { base: BASE, stop(){} } : await startSite(rt);
  const pages = [];
  const CODE = rndCode();
  const url = site.base + '/hub/play?join=' + CODE;
  try {
    console.log('сайт ' + site.base + (BASE ? ' (живой)' : ', пакет ' + process.env.PACK) + ', код ' + CODE);
    const mk = async (i, phone) => {
      const p = await chrome({ phone, theme: i % 2 ? 'light' : 'dark', adult: true, uid: UIDS[i], inject: !BASE, block: !BASE });
      await p.send('Page.addScriptToEvaluateOnNewDocument', { source: ERRS });
      await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `setInterval(() => { if (window.D37Phone && !window.D37Phone.__f) { try { ${FRIENDS(UIDS[i])}; window.D37Phone.__f = 1; } catch (e) {} } }, 20);` });
      pages.push(p);
      return p;
    };
    const enter = async (p, who) => {
      await p.send('Page.navigate', { url });
      const tr = Date.now(), ready = await p.until(READY, 120000);
      ok(ready, who + ': сайт загрузился', ready ? { ms: Date.now() - tr } : await p.ev(`({ route: location.pathname + location.search, state: document.readyState, Route: !!window.D37Route, Hub: !!window.D37Hub, Join: !!window.D37Join, P2P: !!window.D37JoinP2P, Phone: !!window.D37Phone, pending: performance.getEntriesByType('resource').filter(r => !r.responseEnd).map(r => r.name).slice(0, 5) })`).catch(e => ({ evalFail: String(e).slice(0, 200) })));
      const t0 = Date.now(), loaded = await p.until(LOADED, 240000);
      // lane M 04.12 (release check: «page C not loading»): when a page does not load, say where it stands
      const why = loaded ? { ms: Date.now() - t0 } : await p.ev(`(() => { try { const st = D37Hub._st, h = st.h, s = h && h.state; return { route: location.pathname + location.search,
        hub: !!h, frames: s && s.frames, loaded: s && s.loaded, error: s && s.error && String(s.error).slice(0, 300), errors: (st.errors || []).slice(-4), log: s && s.log && s.log.slice(-10),
        p2p: (window.D37JoinP2P && D37JoinP2P.diag && D37JoinP2P.diag()) || null, mem: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
        errs: (window.__errs || []).slice(-4) }; } catch (e) { return { x: String(e).slice(0, 200) }; } })()`).catch(e => ({ evalFail: String(e).slice(0, 200) }));
      ok(loaded, who + ': мир загрузился', why);
      ok(await p.ev('!!(D37Hub._st.h.net && D37Hub._st.h.net.worldOk && D37Hub._st.h.net.worldOk())'), who + ': движок умеет хозяина мира (worldOk)');
    };

    // ═══ 1. A открывает ссылку первым — хозяин общего мира ═══
    const A = await mk(0, false);
    await enter(A, 'A');
    ok(await A.until(`(() => { const s = D37JoinP2P.state(); return s && s.host && ${DIAG}.role === 'host' && ${DIAG}.game === 'world' && !${DIAG}.cause; })()`, 30000), 'A: хозяин общего мира, без причины отказа', await A.ev(DIAG));
    await sleep(BASE ? 8000 : 1500);   // запись комнаты в списке (Supabase: присутствие ≤ 1 раза в 7 с)

    // ═══ 2. B входит по той же ссылке — клиент мира хозяина ═══
    const B = await mk(1, true);
    await enter(B, 'B');
    ok(await B.until(`(() => { const d = ${DIAG}, s = D37JoinP2P.state(); return d.role === 'member' && d.firstMs >= 0 && !d.cause && s && s.links >= 1; })()`, 60000), 'B: участник мира A, канал открыт, первый байт пришёл', await B.ev(DIAG));
    ok(await A.until(`(D37JoinP2P.state() || {}).links >= 1`, 20000), 'A: видит канал к B');
    const dB = await B.ev(DIAG);
    ok(dB.sig && dB.buildHost === dB.buildMe && /^[0-9a-f]{6,16}$/.test(dB.buildMe), 'B: сигнал есть, сборки равны', { sig: dB.sig, me: dB.buildMe, host: dB.buildHost, policy: dB.policy });
    ok(/p2p member/.test(await B.ev('D37Hub.debugLine()')), 'B: строка F3 с диагностикой', await B.ev('D37Hub.debugLine()'));
    await sleep(10000);
    const mA = await A.ev(MARKS), mB = await B.ev(MARKS);
    const sameAB = mA.radius > 0 && mA.radius === mB.radius && mA.parts === mB.parts && mA.drops === mB.drops;
    console.log('    drops A ' + JSON.stringify(await A.ev(DROPS)) + ' | drops B ' + JSON.stringify(await B.ev(DROPS)));
    ok(sameAB, 'A и B: один мир — та же планета, те же постройки и предметы на земле', sameAB ? { a: mA, b: mB } : { a: mA, b: mB, dropsA: await A.ev(DROPS), dropsB: await B.ev(DROPS) });
    ok(await B.until(`(() => { const d = ${DIAG}; return !d.cause && (D37JoinP2P.state() || {}).links >= 1; })()`, 2000), 'B: через 10 с всё ещё в мире A');

    // ═══ 2б. мир считает хозяин (lane C 03.12, продолжение lane N): страница читает состояние власти движка (mode_state:
    // режим «world», кто хозяин, власть вкл., последний отказ с кодом причины), «читерская» выдача себе 50 досок у B
    // откатывается хозяином за ограниченное время (движок: хозяин присылает карманы каждые POCKETS_EVERY = 120 шагов) ═══
    const MS = `(() => { try { return JSON.parse(D37Hub._st.h.state.app.mode_state() || '{}'); } catch (e) { return { err: String(e) }; } })()`;
    const sA = await A.ev(MS), sB = await B.ev(MS);
    ok(sA.game === 'world' && sA.p2p && sA.p2p.role === 'host' && sA.p2p.auth === true, 'A: mode_state — общий мир, хозяин, власть включена', sA);
    ok(sB.game === 'world' && sB.p2p && sB.p2p.role === 'member' && sB.p2p.host === (sA.p2p || {}).me && sB.authority && sB.authority.on === true, 'B: mode_state — участник, хозяин = A, власть включена', sB);
    const PL = `(() => { const g = D37Hub._st.h.gameStats() || {}; return g.items | 0; })()`;
    const items0 = await B.ev(PL), fix0 = (sB.authority || {}).pocketFixes | 0;
    const said = await B.ev(`String(D37Hub._st.h.state.app.admin('game give plank 50'))`).catch(e => 'throw ' + e.message);
    const t0 = Date.now();
    const undone = await B.until(`(() => { const s = ${MS}; return ((D37Hub._st.h.gameStats() || {}).items | 0) === ${items0} && ((s.authority || {}).pocketFixes | 0) >= ${fix0}; })()`, 15000);
    const sB2 = await B.ev(MS);
    ok(undone, 'B: выдача себе 50 досок откатана хозяином за ' + (Date.now() - t0) + ' мс (предел 15 с)', { items0, said, now: await B.ev(PL), authority: sB2.authority });
    ok(((sB2.authority || {}).pocketFixes | 0) > fix0 || !/^ок|выдан/i.test(said), 'B: откат виден в состоянии власти (pocketFixes вырос) или выдача не прошла вовсе', { before: fix0, after: sB2.authority, said });
    const sA2 = await A.ev(MS);
    ok(sA2.p2p && Number.isFinite(sA2.p2p.pocketSends) && sA2.p2p.pocketSends > 0, 'A: хозяин рассылает карманы (pocketSends)', sA2.p2p);
    ok(sA2.p2p && (sA2.p2p.lastReject === null || (sA2.p2p.lastReject && typeof sA2.p2p.lastReject.cause === 'string')), 'A: последний отказ — с кодом причины (или отказов не было)', sA2.p2p && sA2.p2p.lastReject);

    // ═══ 3. C приходит позже — тот же мир ═══
    const C = await mk(2, false);
    await enter(C, 'C');
    ok(await C.until(`(() => { const d = ${DIAG}, s = D37JoinP2P.state(); return d.role === 'member' && d.firstMs >= 0 && !d.cause && s && s.links >= 1; })()`, 60000), 'C (поздний): участник мира A', await C.ev(DIAG));
    ok(await A.until(`(D37JoinP2P.state() || {}).links >= 2`, 20000), 'A: каналы к B и C', await A.ev(MARKS));
    await sleep(8000);
    const mA2 = await A.ev(MARKS), mB2 = await B.ev(MARKS), mC = await C.ev(MARKS);
    ok(mC.radius === mA2.radius && mC.parts === mA2.parts && mC.drops === mA2.drops && mB2.parts === mA2.parts, 'A, B и C: один мир', { a: mA2, b: mB2, c: mC });
    ok(await B.ev(`!${DIAG}.cause && (D37JoinP2P.state() || {}).links >= 1`), 'B: не выпал, пока входил C');

    // ═══ 4. ошибки ═══
    const p2pErrs = [];
    for (const [p, who] of [[A, 'A'], [B, 'B'], [C, 'C']]) for (const e of await p.ev('window.__errs || []')) if (/^p2p/.test(e)) p2pErrs.push(who + ' ' + e);
    ok(p2pErrs.length === 0, 'errlog: ни одной p2p-записи', p2pErrs.slice(0, 5));
    for (const [p, who] of [[A, 'A'], [B, 'B'], [C, 'C']]) ok(p.errs.length === 0, who + ': нет ошибок страницы', p.errs.slice(0, 3));
  } catch (e) {
    ok(false, 'прогон дошёл до конца', String(e && e.stack || e).slice(0, 600));
  } finally {
    for (const p of pages) await p.close();
    site.stop();
    console.log(`\nn4-e2e: ${n - fails} из ${n} прошло${fails ? ', упало ' + fails : ''}`);
    process.exit(fails ? 1 : 0);
  }
})();
