// lane N (N4, ENGINE_SITE_INTEGRATION §1.2): ОБЩИЙ МИР без сервера игр — /hub/play?join=<КОД> в трёх настоящих Chrome (headless, без npm,
// загрузки запрещены). A открывает ссылку первым — его движок становится хозяином мира (хозяин-авторитет), B входит по той же ссылке
// (обычный клиент мира по каналу данных WebRTC), оба видят один мир: та же планета, те же постройки, хозяин считает обоих; C приходит
// позже и видит тот же мир. Ошибок страницы и p2p-записей в errlog нет.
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
      ok(await p.until(READY, 120000), who + ': сайт загрузился');
      ok(await p.until(LOADED, 240000), who + ': мир загрузился');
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
    ok(mA.radius > 0 && mA.radius === mB.radius && mA.parts === mB.parts && mA.drops === mB.drops, 'A и B: один мир — та же планета, те же постройки и предметы на земле', { a: mA, b: mB });
    ok(await B.until(`(() => { const d = ${DIAG}; return !d.cause && (D37JoinP2P.state() || {}).links >= 1; })()`, 2000), 'B: через 10 с всё ещё в мире A');
    // мир считает хозяин: «читерская» выдача у B (в своём мире она бы осталась) отклонена движком A и откатана у B
    const items0 = await B.ev('(D37Hub._st.h.gameStats() || {}).items');
    const said = await B.ev(`String(D37Hub._st.h.state.app.admin('game give plank 50'))`).catch(e => 'throw ' + e.message);
    await sleep(6000);
    ok(Number.isFinite(items0) && await B.until(`(D37Hub._st.h.gameStats() || {}).items === ${items0 | 0}`, 15000), 'B: выдача себе 50 досок без хозяина не прошла (мир у хозяина)', { items0, said, now: await B.ev('(D37Hub._st.h.gameStats() || {}).items') });

    // ═══ 3. C приходит позже — тот же мир ═══
    const C = await mk(2, false);
    // контроль: в СВОЁМ мире (без ссылки) та же выдача проходит — значит, откат у B сделал хозяин
    await C.send('Page.navigate', { url: site.base + '/hub/play' });
    ok(await C.until(READY, 120000) && await C.until(LOADED, 240000), 'C: свой мир загрузился (контроль)');
    const c0 = await C.ev('(D37Hub._st.h.gameStats() || {}).items');
    await C.ev(`String(D37Hub._st.h.state.app.admin('game give plank 50'))`).catch(() => '');
    ok(await C.until(`(D37Hub._st.h.gameStats() || {}).items >= ${(c0 | 0) + 50}`, 15000), 'C: в своём мире выдача 50 досок проходит (контроль)', { c0, now: await C.ev('(D37Hub._st.h.gameStats() || {}).items') });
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
