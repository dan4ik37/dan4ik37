// 🖥 Список серверов игр сайта вживую (HUB_V2, js/features/hub-rooms.js): ДВЕ настоящие страницы Chrome и настоящий канал Realtime сайта
// (только присутствие — в базу ничего не пишется; запись сервера живёт, пока идёт тест). Страница A создаёт сервер «Шахмат» («Все»),
// страница B видит его в списке и входит; полный сервер уходит из списка, освободившийся — возвращается; перезагрузка страницы A
// сервер не теряет; A ушёл — запись пропала. Общий мир планеты здесь не проверяется: открытого для всех сервера мира нет (только по коду).
//   node scripts/hub2-live-e2e.cjs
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
const GO = p => `(window.D37Route.go(${JSON.stringify(p)}), true)`;
const PAGE = `!!window.D37Route && !!window.D37Hub && !!window.D37SiteRooms && document.readyState === 'complete' && /Шахматы/.test(document.querySelector('.md2 .md-h1')?.textContent || '') && !!document.querySelector('.md-srv')`;

(async () => {
  const site = await startSite(), A = await chrome(), B = await chrome();
  try {
    await A.view(1280, 800, false); await B.view(390, 844, true);
    await A.send('Page.navigate', { url: site.base + '/hub/mode/chess' });
    await B.send('Page.navigate', { url: site.base + '/hub/mode/chess' });
    ok(await A.until(PAGE, 30000) && await B.until(PAGE, 30000), 'обе страницы открыли «Шахматы» (страница игры)');
    ok(await A.until(`D37SiteRooms.avail()`, 15000) && await B.until(`D37SiteRooms.avail()`, 15000), 'у обеих есть связь с сайтом (Realtime)');
    // A: «Создать сервер» → «Все» → «Создать и играть»
    await A.ev(`document.querySelector('.md-acts .md-mk').click(), true`);
    ok(await A.until(`!!document.querySelector('.hub-sheet .jn-mk')`, 5000), 'A: лист «Новый сервер»');
    await A.ev(`document.querySelector('.hub-sheet .jn-mk').click(), true`);
    ok(await A.until(`!!D37SiteRooms.mine && D37SiteRooms.mine.g === 'chess' && new RegExp('chess/' + D37SiteRooms.mine.c + '$').test(location.pathname + location.hash)`, 8000), 'A: игра открылась в новой комнате');
    const code = await A.ev(`D37SiteRooms.mine.c`);
    ok(await A.until(`D37SiteRooms.listed === true`, 15000), 'A: запись сервера стоит в общем списке');
    // B видит сервер A в списке — настоящий канал, без подстановок
    ok(await B.until(`D37SiteRooms.list('chess').some(r => r.code === ${JSON.stringify(code)} && !r.mine)`, 20000), 'B: сервер A появился в списке серверов', code);
    const row = await B.ev(`(() => { const i = D37SiteRooms.list('chess').findIndex(r => r.code === ${JSON.stringify(code)}); const el = document.querySelectorAll('.md-srv .jn-row')[i]; return el ? { name: el.querySelector('.jn-name').textContent, n: el.querySelector('.jn-n').textContent, stat: document.querySelector('.md-stat-now').textContent } : null; })()`);
    ok(row && row.name === 'Сервер гостя' && row.n === '1 / 2' && /Ждут игроков/.test(row.stat), 'B: строка «Сервер гостя», «1 / 2», под названием — «Ждут игроков: …»', row);
    await B.shot('live-b-list.png');
    await B.ev(`(() => { const i = D37SiteRooms.list('chess').findIndex(r => r.code === ${JSON.stringify(code)}); document.querySelectorAll('.md-srv .jn-row')[i].querySelector('.jn-go').click(); return true; })()`);
    ok(await B.until(`new RegExp('chess/${code}$').test(location.pathname + location.hash)`, 8000), 'B: «Войти» открыл комнату A');
    // оба в комнате: сервер полный — из списка уходит
    ok(await A.until(`D37SiteRooms.mine && D37SiteRooms.mine.n === 2`, 25000), 'A: комната видит второго игрока (2 из 2)', await A.ev(`JSON.stringify(D37SiteRooms.mine)`));
    ok(await A.until(`D37SiteRooms.listed === false`, 8000), 'A: полный сервер снят из списка');
    await A.shot('live-a-room.png');
    // B ушёл назад: место освободилось — сервер снова в списке; B видит его
    await B.ev(`history.back(), true`);
    ok(await B.until(PAGE, 15000), 'B: «Назад» — страница игры');
    ok(await A.until(`D37SiteRooms.mine && D37SiteRooms.mine.n === 1 && D37SiteRooms.listed === true`, 25000), 'A: место освободилось — сервер снова в списке', await A.ev(`JSON.stringify([D37SiteRooms.mine, D37SiteRooms.listed])`));
    ok(await B.until(`D37SiteRooms.list('chess').some(r => r.code === ${JSON.stringify(code)})`, 20000), 'B: снова видит сервер A');
    // A перезагрузил страницу комнаты — сервер остаётся в списке
    await A.send('Page.reload', {});
    ok(await A.until(`!!window.D37SiteRooms && !!D37SiteRooms.mine && D37SiteRooms.mine.c === ${JSON.stringify(code)} && D37SiteRooms.listed === true`, 40000), 'A: после перезагрузки страницы комнаты сервер снова стоит в списке');
    ok(await B.until(`D37SiteRooms.list('chess').some(r => r.code === ${JSON.stringify(code)})`, 20000), 'B: сервер A на месте после перезагрузки A');
    // настоящая партия двух клиентов: B снова входит по списку, хозяин A жмёт «▶ Начать», ходы идут через стол туда и обратно
    await B.ev(`(() => { const i = D37SiteRooms.list('chess').findIndex(r => r.code === ${JSON.stringify(code)}); const r = document.querySelectorAll('.md-srv .jn-row')[i]; if (!r) return false; r.querySelector('.jn-go').click(); return true; })()`);
    ok(await B.until(`new RegExp('chess/${code}$').test(location.pathname + location.hash) && !!document.querySelector('.tb-lobby')`, 15000), 'B: снова за столом A (экран ожидания)');
    ok(await A.until(`!!document.querySelector('.tb-lobby [data-act="go"]:not([disabled])')`, 25000), 'A: двое за столом — «▶ Начать» доступна');
    await A.ev(`document.querySelector('.tb-lobby [data-act="go"]').click(), true`);
    const SQ = (n) => `document.querySelector('#gamesStage [data-sq][aria-label="${n}"]')`;
    const HAS = (n) => `!!${SQ(n)}?.querySelector('svg.ch-svg')`;
    ok(await A.until(`!document.querySelector('.tb-lobby') && !!${SQ('e2')}`, 10000) && await B.until(`!document.querySelector('.tb-lobby') && !!${SQ('e7')}`, 20000), 'партия началась у обоих (доска у A и у B)');
    ok(await A.until(`D37SiteRooms.listed === false`, 8000), 'A: партия идёт — сервер не в списке');
    const tapSq = async (C, n) => { await C.ev(`(${SQ(n)}.click(), true)`); await sleep(250); };
    await tapSq(A, 'e2'); await tapSq(A, 'e4'); await tapSq(A, 'e4');
    ok(await A.until(`${HAS('e4')} && !${HAS('e2')}`, 5000), 'A (белые): ход e2–e4 на своей доске');
    ok(await B.until(`${HAS('e4')} && !${HAS('e2')}`, 15000), 'B: ход A пришёл по сети — пешка на e4');
    await tapSq(B, 'e7'); await tapSq(B, 'e5'); await tapSq(B, 'e5');
    ok(await A.until(`${HAS('e5')} && !${HAS('e7')}`, 15000), 'A: ответ B (e7–e5) пришёл и принят хозяином стола');
    ok(await B.until(`${HAS('e5')} && !${HAS('e7')}`, 15000), 'B: свой ход подтверждён хозяином (e5 на доске B)');
    await A.shot('live-a-game.png'); await B.shot('live-b-game.png');
    // A ушёл из комнаты — запись пропала у B
    await A.ev(GO('/hub'));
    ok(await A.until(`!D37SiteRooms.mine`, 8000), 'A: ушёл из комнаты — свой сервер снят');
    ok(await B.until(`!D37SiteRooms.list('chess').some(r => r.code === ${JSON.stringify(code)})`, 25000), 'B: сервер A пропал из списка');
    // «Крокодил» (своя комната, не room.js / table.js): список серверов видит, сколько в ней людей, и что игра началась
    const KPAGE = `!!window.D37SiteRooms && /Крокодил/.test(document.querySelector('.md2 .md-h1')?.textContent || '') && !!document.querySelector('.md-srv')`;
    await A.ev(GO('/hub/mode/krokodil')); await B.ev(GO('/hub/mode/krokodil'));
    ok(await A.until(KPAGE, 20000) && await B.until(KPAGE, 20000), 'обе страницы открыли «Крокодил»');
    await A.ev(`document.querySelector('.md-acts .md-mk').click(), true`);
    await A.until(`!!document.querySelector('.hub-sheet .jn-mk')`, 5000);
    ok(await A.ev(`/Начать игру/.test(document.querySelector('.hub-sheet')?.textContent || '')`), 'A: лист «Новый сервер» «Крокодила» говорит про «▶ Начать игру»');
    await A.ev(`document.querySelector('.hub-sheet .jn-mk').click(), true`);
    ok(await A.until(`!!D37SiteRooms.mine && D37SiteRooms.mine.g === 'krokodil' && D37SiteRooms.listed === true`, 25000), 'A: сервер «Крокодила» в списке');
    const kc = await A.ev(`D37SiteRooms.mine && D37SiteRooms.mine.c`);
    ok(await B.until(`D37SiteRooms.list('krokodil').some(r => r.code === ${JSON.stringify(kc)})`, 20000), 'B: видит сервер «Крокодила»');
    await B.ev(`(() => { const i = D37SiteRooms.list('krokodil').findIndex(r => r.code === ${JSON.stringify(kc)}); document.querySelectorAll('.md-srv .jn-row')[i].querySelector('.jn-go').click(); return true; })()`);
    ok(await A.until(`D37SiteRooms.mine && D37SiteRooms.mine.n === 2 && D37SiteRooms.listed === true`, 30000), 'A: комната «Крокодила» сообщила списку «2 / 10» (было вечно 1 / 10), место ещё есть — в списке', await A.ev(`JSON.stringify([D37SiteRooms.mine, D37SiteRooms.listed])`));
    ok(await A.until(`!!document.querySelector('.kr-lobby [data-act="start"]:not([disabled])')`, 15000), 'A: «▶ Начать игру» доступна (двое)', await A.ev(`(() => { const l = document.querySelector('.kr-lobby'); return l ? { hidden: l.hidden, btn: (l.querySelector('[data-act="start"]') || {}).outerHTML || null, text: l.innerText.slice(0, 300), url: location.pathname + location.search } : { url: location.pathname + location.search, h1: document.querySelector('h1')?.textContent }; })()`));
    await A.ev(`document.querySelector('.kr-lobby [data-act="start"]').click(), true`);
    ok(await A.until(`D37SiteRooms.listed === false`, 15000), 'A: игра «Крокодила» началась — сервер снят из списка');
    await A.ev(GO('/hub')); await B.ev(GO('/hub'));
    ok(await A.until(`!D37SiteRooms.mine`, 8000), 'A: ушёл — сервер «Крокодила» снят');
    ok(!A.errs.length && !B.errs.length, 'ошибок JavaScript нет', [...A.errs, ...B.errs].slice(0, 4));
  } finally { await A.close(); await B.close(); site.stop(); }
  console.log(fails ? `\nhub2-live-e2e: упало ${fails}` : '\nhub2-live-e2e: всё прошло');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
