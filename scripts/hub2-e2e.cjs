// 🎮 Меню игр /hub «как в Роблоксе» (HUB_V2, R-LATE-1203-09; js/features/hub2.js + страница игры js/features/modepage.js):
// узкая шапка, строка мелких кнопок, «С людьми» одной строкой, ряды карточек; карточка открывает СТРАНИЦУ игры, «Назад» возвращает в меню;
// страница главного мира — «Где появиться», «Твой путь», сохранение; ничего прежнего не потеряно; откат (localhost d37_hub_v2 = 0) — меню
// плитками. Настоящий Chrome (headless, без npm, загрузки запрещены), телефон 390×844 и ПК 1920×1080. Движок не запускается.
//   node scripts/hub2-e2e.cjs            (картинки — SHOTS, по умолчанию M:/d37/claude-tmp/site-hub/e2e)
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { spawn } = require('child_process');
const SITE = path.resolve(process.env.SITE_DIR || path.join(__dirname, '..'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TMP = process.env.D37_TMP || (fs.existsSync('M:/d37/claude-tmp') ? 'M:/d37/claude-tmp/site-hub/e2e' : os.tmpdir());
const SHOTS = process.env.SHOTS || TMP;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, x) => { console.log((c ? '  ✓ ' : '  ✗ ') + m + (x !== undefined ? ' ' + JSON.stringify(x) : '')); if (!c) fails++; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

async function startSite(){
  if (process.env.BASE) return { base: process.env.BASE.replace(/\/$/, ''), stop(){} };
  const port = await freePort();
  const py = spawn(process.env.PYTHON || 'python', [path.join(SITE, 'scripts/serve.py'), String(port)], { cwd: SITE, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/`); if (r.ok) break; } catch (e) {} await sleep(150); }
  return { base: `http://127.0.0.1:${port}`, stop(){ try { py.kill(); } catch (e) {} } };
}
async function chrome(){
  fs.mkdirSync(TMP, { recursive: true });
  const port = 9300 + Math.floor(Math.random() * 600), profile = fs.mkdtempSync(path.join(TMP, 'chr-'));
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--disable-background-timer-throttling', '--window-size=1366,800', 'about:blank'], { stdio: 'ignore', env: { ...process.env, TMP, TEMP: TMP } });
  let page = null;
  for (let i = 0; i < 80 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch (e) {} if (!page) await sleep(250); }
  if (!page) { proc.kill(); throw new Error('Chrome не запустился'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const cb = new Map(), errs = [];
  const send = (method, params = {}) => new Promise((a, b) => { const i = ++id; cb.set(i, [a, b]); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && cb.has(d.id)) { const [a, b] = cb.get(d.id); cb.delete(d.id); d.error ? b(new Error(d.error.message)) : a(d.result); return; }
    if (d.method === 'Runtime.exceptionThrown') errs.push((d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text || '').slice(0, 300));
    if (d.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
  };
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.setDownloadBehavior', { behavior: 'deny' });
  const L = { d37_join_on: '1', d37_age_ask: String(Date.now() + 864e6), d37_app: JSON.stringify({ x: 1, v: 1 }), d37_ds_tip: '1' };
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{${Object.entries(L).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)});`).join('')}}catch(e){}` });
  const until = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch (e) {} await sleep(200); } return false; };
  const view = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile });
  const shot = async (name) => { fs.mkdirSync(SHOTS, { recursive: true }); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64')); console.log('    картинка ' + path.join(SHOTS, name)); };
  const close = async () => { try { ws.close(); } catch (e) {} try { proc.kill(); } catch (e) {} await sleep(500); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {} };
  return { send, ev, until, view, shot, close, errs };
}
const READY = `!!window.D37Route && !!window.D37Hub && !!window.D37Hub2 && document.readyState === 'complete' && !!document.querySelector('#hub-page .hv [data-row="continue"] .hv-cont')`;
const FAKE_SAVE = `D37Hub._idb.put('planet', { bytes: new TextEncoder().encode('D37S\\u0001\\u0000GAME"progress": "(v:1,stage:2,era:1,field:1,deeds:[],crafted:[plank],heritage:[],journal:[])"'), at: Date.now(), gt: 1500, cloud: { on: false, ver: null } })`;
const GO = p => `(window.D37Route.go(${JSON.stringify(p)}), true)`;

(async () => {
  const site = await startSite(), C = await chrome();
  try {
    for (const [name, w, h, mobile] of [['телефон 390×844', 390, 844, true], ['ПК 1920×1080', 1920, 1080, false]]) {
      console.log('— ' + name);
      await C.view(w, h, mobile);
      await C.send('Page.navigate', { url: site.base + '/hub' });
      ok(await C.until(READY), 'меню рядами нарисовано');
      await C.ev(`D37Hub._idb.put('planet', null).then(() => D37Hub._idb.put('creative', null)).then(() => { localStorage.removeItem('d37_hub_recent'); localStorage.removeItem('d37_hub_gfx'); D37Hub.render(''); return true; })`);
      await C.until(READY);
      const m = await C.ev(`(() => { const q = s => [...document.querySelectorAll(s)]; return {
        rows: q('#hub-page .hv [data-row]').map(s => s.dataset.row), old: !!document.querySelector('.hub-grid, .hub-tile'),
        cards: q('.hv-card:not(.hv-tool)').map(a => a.getAttribute('href')), tools: q('.hv-tool').map(a => a.getAttribute('href')),
        utils: q('.hv-bar [data-tile]').map(b => b.dataset.tile), h1: getComputedStyle(document.querySelector('.hv-h1')).fontSize,
        overflow: document.documentElement.scrollWidth > innerWidth + 1, cont: q('[data-row="continue"] .hv-cont').map(c => [c.dataset.game, c.querySelector('.hv-go').getAttribute('href'), c.querySelector('.hv-tag').textContent]),
        ws: [...new Set(q('.hv-sec:not([data-row="continue"]) .hv-card .hv-cov').map(c => Math.round(c.getBoundingClientRect().width)))], pics: q('.hv-cov img').length, lazy: q('.hv-cov img').every(i => i.loading === 'lazy') }; })()`);
      ok(['continue', 'world', 'modes', 'mini', 'make'].every(r => m.rows.includes(r)) && !m.old, 'ряды: Продолжить, Наш мир, Режимы, Мини-игры, Творчество; плиток старого меню нет', m.rows);
      ok(m.cards.length >= 25 && m.cards.every(x => /^\/hub\/mode\/[a-z0-9-]+$/.test(x)), 'карточки игр ведут на страницу игры, а не сразу в игру', m.cards.length);
      ok(['e-play', 'e-creative', 'world', 'e-klet', 'e-hole2'].every(id => m.cards.includes('/hub/mode/' + id)) && ['/play', '/hub/wardrobe'].every(x => m.tools.includes(x)) && m.tools.some(x => /^\/play\/studio/.test(x)),
        'прежние плитки на месте: мир, творческий, Мир Денчика, Клеточки, Чёрная дыра 2, Студия, Мини-игры, Гардероб', m.tools);
      ok(['wardrobe', 'gfx', 'howto', 'save', 'shots', 'invite'].every(t => m.utils.includes(t)), 'строка кнопок: Гардероб, Графика, Как играть, Сохранение, Снимки, Позвать друга', m.utils);
      ok(parseFloat(m.h1) <= 28 && !m.overflow && m.ws.length <= 2, 'мелкий заголовок, страница не шире экрана, карточки одного размера', { h1: m.h1, ws: m.ws });
      ok(m.pics >= 20 && m.lazy, 'картинки есть и грузятся лениво', m.pics);
      ok(m.cont.length === 1 && m.cont[0][0] === 'e-play' && m.cont[0][1] === '/hub/play/new' && /не начат/.test(m.cont[0][2]), '«Продолжить» без сохранения: твой мир ещё не начат, ▶ — новый мир', m.cont);
      ok(await C.until(`!!document.querySelector('.jn-slim:not([hidden]) .jn-quick') && !!document.querySelector('.jn-slim .jn-codei') && getComputedStyle(document.querySelector('.jn-slim .jn-list')).display === 'none' || !!document.querySelector('.jn-slim.jn-isoff')`, 8000), '«С людьми»: быстрая игра и код одной строкой, без списка');
      ok(await C.ev(`document.querySelector('.jn-slim').getBoundingClientRect().height <= ${mobile ? 190 : 110}`), '«С людьми» — невысокая строка', await C.ev(`Math.round(document.querySelector('.jn-slim').getBoundingClientRect().height)`));
      ok(await C.ev(`(document.querySelector('.hv-bar [data-tile="howto"]').click(), !!document.querySelector('.hub-sheet .hub-sheet-row'))`), '«Как играть» открывает лист');
      await C.ev(`document.querySelector('.hub-sheet-x').click(), true`);
      ok(await C.ev(`(() => { const t = document.querySelector('.hv-bar [data-tile="gfx"]'); t.click(); const a = localStorage.getItem('d37_hub_gfx'); const s = t.querySelector('.hub-ts').textContent; localStorage.removeItem('d37_hub_gfx'); return a === 'max' && /Красиво/.test(s); })()`), '«Графика» переключает вариант');
      ok(await C.ev(`(document.querySelector('.hv-bar [data-tile="save"]').click(), !!document.querySelector('.hub-sheet'))`), '«Сохранение» открывает лист');
      await C.ev(`document.querySelector('.hub-sheet-x').click(), true`);
      await C.shot(`hub2-${mobile ? 'ph' : 'pc'}-menu.png`);
      // карточка → страница игры → «Назад» в меню
      await C.ev(`document.querySelector('.hv-card[data-game="e-klet"]').click(), true`);
      ok(await C.until(`location.pathname === '/hub/mode/e-klet' && !!document.querySelector('.md2 .md-play')`, 8000), 'карточка «Клеточки» открыла страницу игры');
      ok(await C.until(`(() => { const mp = document.querySelector('button.md-play-mp'), mk = document.querySelector('.md-mk'), so = document.querySelector('a.md-solo'); return !!mp && !mp.hidden && !!mk && !mk.hidden && !!so && /Один/.test(so.textContent) && so.getAttribute('href') === '/hub/play/klet2' && document.querySelectorAll('.md-play:not([hidden])').length === 1; })()`, 10000),
        'сначала мультиплеер: главная кнопка «Играть с людьми», рядом «Создать сервер» и «Один, с ботами»');
      ok(await C.ev(`(document.querySelector('.md-mk').click(), !!document.querySelector('.hub-sheet .jn-mk'))`), '«Создать сервер» открывает лист сервера (кто может войти, сколько игроков)');
      await C.ev(`document.querySelector('.hub-sheet-x').click(), true`);
      ok(await C.ev(`/До 16 игроков/.test(document.querySelector('.md-stat-mp')?.textContent || '') && /Друзья/.test(document.querySelector('.md-friends .md-h2')?.textContent || '') && /Войди/.test(document.querySelector('.md-friends')?.textContent || '')`), 'метка «до 16 игроков», блок «Друзья» (гостю — «войди»)');
      const k = await C.ev(`(() => ({ play: document.querySelector('a.md-solo').getAttribute('href'), h1: getComputedStyle(document.querySelector('.md-h1')).fontSize, stat: document.querySelector('.md-stat-now').textContent,
        pic: !!document.querySelector('.md-pic img'), overflow: document.documentElement.scrollWidth > innerWidth + 1 }))()`);
      ok(k.play === '/hub/play/klet2' && k.pic && /играют|никого/.test(k.stat) && parseFloat(k.h1) <= 34 && !k.overflow, 'страница: картинка, «Играть», «сейчас играют», заголовок не громадный', k);
      ok(await C.until(`/Серверы/.test(document.querySelector('.md-rooms .md-h2')?.textContent || '') && !!document.querySelector('.md-rooms .jn .jn-codei') && !!document.querySelector('.md-rooms .jn .jn-list') && document.querySelectorAll('.md-variants a').length >= 2`, 10000), 'на странице: список серверов, вход по коду и режимы игры');
      await C.shot(`hub2-${mobile ? 'ph' : 'pc'}-klet.png`);
      await C.ev(`history.back(), true`);
      ok(await C.until(`location.pathname === '/hub' && !!document.querySelector('#hub-page .hv [data-row="continue"] .hv-cont')`, 8000), '«Назад» вернул в меню');
      ok(await C.until(`[...document.querySelectorAll('[data-row="continue"] .hv-cont')].some(c => c.dataset.game === 'e-klet' && c.querySelector('.hv-go').getAttribute('href') === '/hub/play/klet2')`, 5000), '«Продолжить»: недавняя игра появилась, ▶ ведёт сразу в неё');
      // страница главного мира: без сохранения и с ним
      await C.ev(GO('/hub/mode/e-play'));
      ok(await C.until(`!!document.querySelector('.md2 .md-opts .hub-path')`, 8000), 'страница «Твой мир»: блок настроек');
      let p = await C.ev(`(() => ({ play: document.querySelector('.md-play').getAttribute('href'), txt: document.querySelector('.md-play').textContent, chips: [...document.querySelectorAll('.md-opts a.hub-chip')].map(a => a.getAttribute('href')), utils: [...document.querySelectorAll('.md-opts [data-tile]')].map(b => b.dataset.tile), h: document.querySelector('.md-h1').textContent.trim() }))()`);
      ok(p.play === '/hub/play/new' && /Новый мир/.test(p.txt) && p.chips.includes('/hub/play/tribe') && p.chips.includes('/hub/play/large') && p.chips.includes('/hub/play/random') && /Твой мир/.test(p.h), 'без сохранения: «Новый мир», «Пропустить к племени», другие планеты', p);
      ok(['save', 'gfx', 'howto', 'shots', 'invite'].every(t => p.utils.includes(t)), 'кнопки мира: сохранение, графика, как играть, снимки, позвать друга', p.utils);
      await C.ev(FAKE_SAVE);
      await C.ev(`(D37Hub.render('mode/e-play'), true)`);
      ok(await C.until(`/Продолжить/.test(document.querySelector('.md-play')?.textContent || '') && !!document.querySelector('.md-opts a.hub-chip[href="/hub/play/orbit"]')`, 8000), 'с сохранением: «Продолжить» и выбор места');
      p = await C.ev(`(() => ({ play: document.querySelector('.md-play').getAttribute('href'), chips: [...document.querySelectorAll('.md-opts a.hub-chip')].map(a => a.getAttribute('href')), on: (document.querySelector('.md-opts .hub-path-s.on .hub-path-n') || {}).textContent || '', saved: document.querySelector('.md-saved').textContent,
        fresh: !!document.querySelector('.md-opts button.hub-chip-x'), overflow: document.documentElement.scrollWidth > innerWidth + 1 }))()`);
      ok(p.play === '/hub/play' && ['/hub/play', '/hub/play/home', '/hub/play/orbit', '/hub/play/large', '/hub/play/random'].every(x => p.chips.includes(x)) && p.fresh, '«Где я был», «Домой в лагерь», «С орбиты», «Новый мир…», планеты', p.chips);
      ok(p.on === 'Посёлок' && /25 мин/.test(p.saved) && !p.overflow, '«Твой путь» показывает шаг из сохранения, строка сохранения — время в игре', { on: p.on, saved: p.saved });
      ok(await C.ev(`(() => { document.querySelector('.md-coop-mk').click(); const c = document.querySelector('.md-coop-code')?.textContent || '', g = document.querySelector('.md-coop-go')?.getAttribute('href') || ''; return /^[A-HJKMNP-Z2-9]{6}$/.test(c) && g === '/hub/play?join=' + c && !!document.querySelector('.md-coop-i'); })()`), '«Играть вместе»: «Создать сервер для друзей» даёт код и ссылку, есть вход по коду друга');
      ok(await C.ev(`/до 4/.test(document.querySelector('.md-stat-mp')?.textContent || '')`), 'метка «один или с друзьями (до 4)»');
      await C.shot(`hub2-${mobile ? 'ph' : 'pc'}-world.png`);
      await C.ev(GO('/hub'));
      ok(await C.until(`/25 мин/.test(document.querySelector('[data-row="continue"] .hv-cont[data-game="e-play"] .hv-tag')?.textContent || '') && document.querySelector('[data-row="continue"] .hv-cont[data-game="e-play"] .hv-go').getAttribute('href') === '/hub/play'`, 8000), 'меню: «Продолжить» — время в игре и ▶ в свой мир');
      // игра сайта: своя страница
      await C.ev(GO('/hub/mode/chess'));
      ok(await C.until(`!!document.querySelector('.md2 .md-play') && /Шахматы/.test(document.querySelector('.md-h1').textContent)`, 8000) && await C.ev(`/^\/play\/chess/.test(document.querySelector('.md-play').getAttribute('href')) || /chess/.test(document.querySelector('.md-play').getAttribute('href'))`), 'страница игры сайта («Шахматы»): «Играть» ведёт в игру');
      await C.ev(GO('/hub/mode/snake'));
      await C.until(`/Змейка/.test(document.querySelector('.md2 .md-h1')?.textContent || '')`, 8000);
      const solo = await C.ev(`[!!document.querySelector('.md-stat-solo'), !!document.querySelector('.md-rooms')]`);
      await C.ev(GO('/hub/mode/2048'));
      await C.until(`/2048/.test(document.querySelector('.md2 .md-h1')?.textContent || '')`, 8000);
      console.log('    змейка [метка «для одного», блок комнат]:', JSON.stringify(solo), '2048:', JSON.stringify(await C.ev(`[!!document.querySelector('.md-stat-solo'), !!document.querySelector('.md-rooms')]`)));
      await C.ev(GO('/hub/mode/tower'));
      ok(await C.until(`/Для одного игрока/.test(document.querySelector('.md2 .md-stat-solo')?.textContent || '') && !document.querySelector('.md-rooms')`, 8000), 'мини-игра на одного («Башня»): метка «Для одного игрока», блока комнат нет');
      await C.ev(`D37Hub._idb.put('planet', null).then(() => true)`);
    }
    // друзья: кто во что играет (список друзей и их занятие подставлены — входа в аккаунт в тесте нет)
    console.log('— друзья');
    await C.ev(GO('/hub/mode/e-klet'));
    await C.until(`!!document.querySelector('.md-friends')`, 8000);
    await C.ev(`(() => { const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', X = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
      currentUser = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0' };
      const P = window.D37Phone; P.friends = async () => ({ list: [A, B, X], incoming: [] });
      P.friendStatus = async () => new Map([[A, { online: true, a: { d: { g: 'klet2', c: 'ABCDEF', v: 'o', n: 2, m: 8 } } }], [B, { online: true, a: { g: 'chess' } }], [X, { online: true, a: {} }]]);
      const nick = { [A]: 'Лиса<b>', [B]: 'Барсук', [X]: 'Сова' }; P.prof = id => ({ nick: nick[id] });
      D37Hub.render('mode/e-klet'); return true; })()`);
    ok(await C.until(`document.querySelectorAll('.md-friends .hv-fr').length === 3`, 8000), 'блок «Друзья» на странице игры: три друга онлайн');
    const f = await C.ev(`(() => { const r = [...document.querySelectorAll('.md-friends .hv-fr')]; return { first: r[0].querySelector('.hv-fr-n').textContent, here: r[0].classList.contains('here'), join: !!r[0].querySelector('.hv-fr-j'), html: !!r[0].querySelector('.hv-fr-n b'), second: r[1].querySelector('.hv-fr-a').textContent }; })()`);
    ok(f.first === 'Лиса<b>' && !f.html && f.here && f.join && /Шахматы/.test(f.second), 'друг в этой игре — первым, с «Присоединиться»; у другого — во что играет; ник — текстом', f);
    await C.ev(`document.querySelector('.md-friends .hv-fr-j').click(), true`);
    ok(await C.until(`location.pathname === '/hub/play/klet2/ABCDEF'`, 5000), '«Присоединиться» ведёт на сервер друга');
    await C.ev(GO('/hub'));
    ok(await C.until(`!document.querySelector('.hv-friends')?.hidden && document.querySelectorAll('.hv-friends .hv-fr').length === 3`, 10000), 'меню: ряд «Друзья играют»');
    await C.view(390, 844, true); await sleep(400);
    await C.ev(`document.querySelector('.hv-friends').scrollIntoView(), true`);
    await C.shot('hub2-ph-friends.png');
    await C.ev(`(currentUser = null, true)`);
    // откат: старое меню плитками и прежняя страница игры
    console.log('— откат (d37_hub_v2 = 0)');
    await C.ev(`(localStorage.setItem('d37_hub_v2', '0'), true)`);
    await C.send('Page.navigate', { url: site.base + '/hub' });
    ok(await C.until(`!!document.querySelector('#hub-page .hub-menu .hub-grid [data-tile="play"] .hub-path') && !document.querySelector('.hv')`, 15000), 'старое меню плитками, нового нет');
    ok(await C.until(`document.querySelectorAll('[data-row="people"] .hc-card').length >= 3`, 15000) && await C.ev(`document.querySelectorAll('.hub-grid .hub-tile').length === 13`), 'все 13 плиток и строка «Игры игроков» с витриной');
    await C.ev(GO('/hub/mode/e-play'));
    ok(await C.until(`!!document.querySelector('.md .md-play')`, 8000) && await C.ev(`!document.querySelector('.md2') && !document.querySelector('.md-opts') && !document.querySelector('.md-stats') && document.querySelector('.md-back').textContent === '← Все игры'`), 'страница игры — прежняя');
    ok(!C.errs.length, 'ошибок JavaScript нет', C.errs.slice(0, 5));
  } finally { await C.close(); site.stop(); }
  console.log(fails ? `\nhub2-e2e: упало ${fails}` : '\nhub2-e2e: всё прошло');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
