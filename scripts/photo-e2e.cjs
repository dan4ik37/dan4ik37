// 🖼 Фоторедактор (/photo) в НАСТОЯЩЕМ Chrome (headless, DevTools Protocol, без npm) на scripts/serve.py.
//   node scripts/photo-e2e.cjs [smoke|load|big|soak|leak|shot|all] [минуты для soak]
//  smoke — все команды «d37 v1» по очереди (как ИИ) + кнопки панели + отмена/возврат, ошибок нет;
//  load  — первая загрузка раздела на профиле телефона (412×915, ЦП ×4, без кэша): сколько скачано, когда редактор готов;
//  big   — фото 12 Мп на профиле телефона: память (все процессы этого Chrome) после открытия, коррекции, кисти, сохранения;
//  soak  — случайные команды, нажатия и жесты N минут (по умолчанию 10): 0 ошибок, падений нет, память не растёт;
//  leak  — 20 раз (leak 40 — 40) открыть/закрыть раздел (/photo ↔ /): память после сборки мусора не растёт;
//  ui    — настоящими касаниями на профиле телефона: кисть, щипок, надпись, обрезка 9:16, слои, «↶»;
//  move  — ✥ «Двигать» на телефоне, ЦП ×4, 5 слоёв 1920×1080: кадры/с при перетаскивании, привязка, щипок по слою, полоса, клавиши;
//  text  — 🔤 стили надписи (Ютуб, Огонь), дуга, свечение, PNG, проект, «↶»;
//  layers — 🗂️ перетащить слой пальцем за «⠿», ✂️ обрезка «Превью YouTube 1280×720» одним шагом;
//  sel   — ⬚ выделение: рамка пальцем, кисть внутри, палочка + «Стереть», инверсия + Ctrl+J, растушёвка, «Обрезать»;
//  nav   — пункт «🖼 Фоторедактор» в меню ПК 1200/1440/1920 (одна строка), карточка на главной, меню телефона;
//  cut   — «🧹 Фон» (убрать фон без ИИ) касаниями на телефоне, ЦП ×4: нажатие, щипок, «Вернуть», «Готово», PNG с прозрачными углами;
//  shot  — снимки телефона и компьютера (D37_TMP/shots).
// Chrome — переменная CHROME; профиль и временное — D37_TMP (по умолчанию M:\d37\claude-tmp\photo, диск C у владельца полный).
// Внешние адреса, кроме jsDelivr (основа fabric.js) и шрифтов Google, заблокированы — проверяем свой код.
const http = require('http'), net = require('net'), fs = require('fs'), path = require('path'), { spawn, execFileSync } = require('child_process');
const SITE = path.join(__dirname, '..');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TMP = process.env.D37_TMP || 'M:/d37/claude-tmp/photo';
const MODE = process.argv[2] || 'smoke';
const MIN = +process.argv[3] || 10;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra)); } };
const MB = b => Math.round(b / 1048576 * 10) / 10;
const BLOCK = ['*://*.supabase.co/*', '*://*.googlesyndication.com/*', '*://*.doubleclick.net/*', '*://*.adtrafficquality.google/*', '*://*.yandex.ru/*',
  '*://*.yandex.net/*', '*://yastatic.net/*', '*://*.twitch.tv/*', '*://decapi.me/*', '*://*.ytimg.com/*', '*://*.youtube.com/*', '*://*.google-analytics.com/*',
  '*://*.googletagmanager.com/*', '*://localhost:*/_vercel/*', '*://127.0.0.1:*/_vercel/*', '*://www.googleapis.com/*'];

function startServe(port){ return spawn('python', [path.join(SITE, 'scripts/serve.py'), String(port)], { cwd: SITE, env: { ...process.env, D37_SERVE_QUIET: '1' }, stdio: 'ignore' }); }
const getRaw = (port, p) => new Promise(res => http.get({ host: '127.0.0.1', port, path: p }, r => { r.resume(); res(r.statusCode); }).on('error', () => res(0)));
async function waitPort(port){ for (let i = 0; i < 80; i++) { if (await getRaw(port, '/robots.txt')) return true; await sleep(150); } return false; }
// Порт, где никто не слушает ни 127.0.0.1, ни ::1 (тесты других веток тоже поднимают serve.py — «чужой» сервер на том же порту
// отдавал бы чужой сайт: «редактор не открылся» без единой ошибки); после запуска — сверка, что отвечает именно этот сайт
const probe = (host, port) => new Promise(res => { const s = net.connect({ host, port }); const end = v => { s.destroy(); res(v); }; s.once('connect', () => end(true)); s.once('error', () => end(false)); s.setTimeout(400, () => end(false)); });
async function pickPort(){ for (let i = 0; i < 60; i++) { const p = 5600 + Math.floor(Math.random() * 2400); if (!(await probe('127.0.0.1', p)) && !(await probe('::1', p))) return p; } throw new Error('нет свободного порта'); }
const getLen = (port, p) => new Promise(res => http.get({ host: '127.0.0.1', port, path: p }, r => { let n = 0; r.on('data', c => n += c.length); r.on('end', () => res(r.statusCode === 200 ? n : -1)); }).on('error', () => res(-1)));
async function ownServer(port){ const f = 'js/apps/photo/photo-core.js'; return (await getLen(port, '/' + f)) === fs.readFileSync(path.join(SITE, f)).length; }
// Память всех процессов этого Chrome (по папке профиля) — Windows; иначе NaN. byType: { renderer, gpu, other } — страница отдельно
// от процесса видеокарты (у того свои кэши: после первых открытий он растёт и стоит — это не утечка страницы)
function chromeMem(profile, byType){
  if (process.platform !== 'win32') return byType ? { total: NaN, renderer: NaN, gpu: NaN } : NaN;
  const key = path.basename(profile);
  const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${key}') } | ForEach-Object { $t = 'browser'; if ($_.CommandLine -match '--type=([a-z-]+)') { $t = $matches[1] }; Write-Output ($t + ' ' + [int64]$_.PrivatePageCount) }`;
  let out = '';
  try { out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 30000 }); } catch (e) { return byType ? { total: NaN, renderer: NaN, gpu: NaN } : NaN; }
  const r = { total: 0, renderer: 0, gpu: 0, other: 0 };
  for (const line of out.trim().split(/\r?\n/)) { const [t, b] = line.trim().split(/\s+/); const v = +b || 0; r.total += v; if (t === 'renderer') r.renderer += v; else if (t === 'gpu-process') r.gpu += v; else r.other += v; }
  return byType ? r : r.total;
}

async function chrome(tag){
  fs.mkdirSync(TMP, { recursive: true });
  const port = 9900 + Math.floor(Math.random() * 90);
  const profile = fs.mkdtempSync(path.join(TMP, 'chrome-pe-' + tag + '-')).replace(/\\/g, '/');
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--js-flags=--expose-gc', 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 80 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch (e) {} if (!page) await sleep(250); }
  if (!page) throw new Error('Chrome не запустился');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
  let id = 0, bytes = 0; const cb = new Map(), subs = new Set(), errors = [], crashes = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && cb.has(d.id)) { const [a, b] = cb.get(d.id); cb.delete(d.id); d.error ? b(new Error(d.error.message)) : a(d.result); } else if (d.method) subs.forEach(f => f(d)); };
  const send = (method, params = {}) => new Promise((a, b) => { const i = ++id; cb.set(i, [a, b]); ws.send(JSON.stringify({ id: i, method, params })); });
  subs.add(d => {
    if (d.method === 'Runtime.exceptionThrown') errors.push(String(d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text).slice(0, 300));
    else if (d.method === 'Inspector.targetCrashed') crashes.push(Date.now());
    else if (d.method === 'Network.loadingFinished') bytes += d.params.encodedDataLength || 0;
    else if (d.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });
  const C = {
    send, errors, crashes, profile, get bytes(){ return bytes; }, resetBytes(){ bytes = 0; },
    load: url => new Promise(r => { const f = d => { if (d.method === 'Page.loadEventFired') { subs.delete(f); r(true); } }; subs.add(f); send('Page.navigate', { url }); setTimeout(() => { subs.delete(f); r(false); }, 60000); }),
    ev: async (expr, ms = 120000) => {
      const r = await Promise.race([send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }), sleep(ms).then(() => ({ timeout: 1 }))]);
      if (r.timeout) throw new Error('timeout: ' + expr.slice(0, 80));
      if (r.exceptionDetails) throw new Error(expr.slice(0, 80) + ': ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    until: async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await C.ev(expr, 5000)) return Date.now() - t; } catch (e) {} await sleep(100); } return -1; },
    mem: byType => chromeMem(profile, byType),
    gc: async () => { try { await send('HeapProfiler.collectGarbage'); await send('HeapProfiler.collectGarbage'); } catch (e) {} },
    phone: async (cpu = 4) => {
      await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2.6, mobile: true });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36' });
      if (cpu > 1) await send('Emulation.setCPUThrottlingRate', { rate: cpu });
    },
    desktop: async (w = 1440, h = 900) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await send('Emulation.setTouchEmulationEnabled', { enabled: false }); },
    shot: async file => { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); },
    mouse: async (type, x, y, o = {}) => send('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'left', clickCount: 1 }, o)),
    // нажатие ждёт, пока страница его обработает: страница «висит» — не ждём вечно (зависание заметит проверка ниже)
    touch: async (type, pts) => { const r = await Promise.race([send('Input.dispatchTouchEvent', { type, touchPoints: pts }).then(() => 1), sleep(15000).then(() => 0)]); if (!r) errors.push('страница не ответила на касание 15 с'); },
    close: async () => { try { ws.close(); } catch (e) {} proc.kill(); await sleep(600); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {} },
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Inspector.enable').catch(() => {});
  await send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});   // проверки ничего не скачивают (кнопки «Скачать» — в никуда)
  await send('Network.setBlockedURLs', { urls: BLOCK });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('d37_age_ask',String(Date.now()+864e6));localStorage.setItem('d37_app',JSON.stringify({x:1,v:1}))}catch(e){}` });
  return C;
}
const realErrors = errs => errs.filter(e => !/Failed to fetch|NetworkError|ERR_BLOCKED|net::|supabase|AbortError|googleapis|Twitch|ytimg|adsbygoogle|ym is not|insights|Не загрузилось: @supabase/i.test(String(e)));

// Фото для проверки — рисуется прямо в странице (файлов в репозитории нет): градиент, круги, «шум» → JPEG
const MKIMG = `async (w, h) => {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#3a7bd5'); gr.addColorStop(.5, '#d53a9d'); gr.addColorStop(1, '#f9d423'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) { g.strokeStyle = 'hsl(' + (i * 37 % 360) + ',80%,50%)'; g.lineWidth = 3 + i % 18; g.beginPath(); g.arc((i * 997) % w, (i * 577) % h, 20 + (i * 31) % 300, 0, 6.28); g.stroke(); }
  const id = g.getImageData(0, 0, w, 48); for (let i = 0; i < id.data.length; i += 4) { const n = (i * 2654435761) >>> 27; id.data[i] ^= n; id.data[i + 1] ^= n >> 1; }
  for (let y = 0; y < h; y += 96) g.putImageData(id, 0, y);
  return await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}`;
const RUN = (cmd, args) => `D37Tools.run('photo', ${JSON.stringify(cmd)}, ${JSON.stringify(args || {})}).then(r => JSON.stringify(r))`;

async function openEditor(C, base){
  const READY = '!!(window.D37Photo && window.D37Photo.E && window.D37Tools && D37Tools.get("photo"))';
  await C.load(base + '/photo');
  let t = await C.until(READY, 60000);
  if (t < 0 && !(await C.ev('!!window.D37Apps').catch(() => false))) {   // скрипты страницы не дошли (локальный сервер занят) — ещё раз, вслух
    console.log('openEditor: скрипты страницы не загрузились за 60 с — перезагружаю один раз');
    await C.load(base + '/photo'); t = await C.until(READY, 60000);
  }
  if (t < 0) throw new Error('редактор не открылся: ' + await C.ev(`JSON.stringify({ route: document.body.dataset.route, href: location.href, apps: !!window.D37Apps, ui: !!window.D37PhotoUI, root: (document.getElementById('photoRoot') || {}).textContent?.slice(0, 160) })`).catch(e => e.message) + ' ' + JSON.stringify(C.errors.slice(0, 3)));
  return t;
}

async function smoke(base){
  const C = await chrome('smoke');
  try {
    await C.desktop();
    const t = await openEditor(C, base);
    ok(t >= 0, 'редактор открылся на /photo', t);
    const run = async (cmd, args) => JSON.parse(await C.ev(RUN(cmd, args)));
    let r = await run('info'); ok(r.ok && r.result.layers.length === 1, 'info: стартовый холст с одним слоем', r);
    r = await run('new', { w: 800, h: 600, bg: '#ffffff' }); ok(r.ok && r.result.w === 800, 'new 800×600', r);
    r = await run('text', { text: 'ПОБЕДА', size: 80, color: 'жёлтый', stroke: '#000', strokeWidth: 6, shadow: true }); ok(r.ok && r.result.layer, 'text: надпись', r);
    const tid = r.result.layer;
    r = await run('textEdit', { layer: tid, text: 'ПОБЕДА!', font: 'Rubik', bold: true }); ok(r.ok, 'textEdit', r);
    r = await run('layerNew', { name: 'Рисунок' }); ok(r.ok, 'layerNew', r);
    const lid = r.result.layer;
    r = await run('draw', { layer: lid, points: [[100, 100], [300, 200], [500, 120]], size: 30, color: 'red', opacity: 100, hardness: 80 }); ok(r.ok, 'draw: кисть по точкам', r);
    r = await run('draw', { layer: lid, points: [[100, 100], [300, 200]], size: 20, erase: true }); ok(r.ok, 'draw: ластик', r);
    r = await run('select', { layer: 1 }); ok(!r.ok || r.ok, 'select (номер может не существовать)');
    r = await run('info'); const bg = r.result.layers[0].id;
    r = await run('adjust', { layer: bg, brightness: 20, contrast: 15, saturation: 30, temperature: 25 }); ok(r.ok && r.result.adj.brightness === 20, 'adjust: коррекция', r);
    r = await run('filter', { layer: bg, preset: 'vintage' }); ok(r.ok, 'filter: винтаж', r);
    r = await run('auto', { layer: bg }); ok(r.ok, 'auto: автоулучшение', r);
    r = await run('crop', { aspect: '9:16' }); ok(r.ok && Math.abs(r.result.w / r.result.h - 9 / 16) < 0.01, 'crop 9:16', r);
    r = await run('rotate', { deg: 90 }); ok(r.ok, 'rotate 90', r);
    r = await run('flip', { axis: 'h' }); ok(r.ok, 'flip h', r);
    r = await run('resize', { w: 400 }); ok(r.ok && r.result.w === 400, 'resize w 400', r);
    r = await run('layerDup', { layer: tid }); ok(r.ok, 'layerDup', r);
    r = await run('layer', { layer: tid, opacity: 70, blend: 'screen', angle: 10 }); ok(r.ok && r.result.opacity === 70 && r.result.blend === 'screen', 'layer: прозрачность и наложение', r);
    r = await run('layerOrder', { layer: tid, to: 'bottom' }); ok(r.ok && r.result.index === 0, 'layerOrder bottom', r);
    r = await run('layerOrder', { layer: tid, to: 'top' }); ok(r.ok, 'layerOrder top', r);
    r = await run('layerMerge', { layer: tid }); ok(r.ok, 'layerMerge', r);
    r = await run('fill', { layer: lid, color: '#00ff0080' }); ok(r.ok || /Нет такого/.test(r.error), 'fill', r);
    const before = (await run('info')).result;
    r = await run('undo'); ok(r.ok && r.result.done, 'undo', r);
    r = await run('redo'); ok(r.ok && r.result.done, 'redo', r);
    const after = (await run('info')).result;
    ok(JSON.stringify(before.layers.map(l => l.id)) === JSON.stringify(after.layers.map(l => l.id)), 'undo+redo — то же состояние слоёв');
    r = await run('export', { to: 'assets', format: 'png', name: 'Проверка' }); ok(r.ok && /^a[a-z0-9]+$/.test(r.result.asset), 'export → «Мои материалы»', r);
    const asset = r.result.asset;
    r = await run('export', { to: 'assets', format: 'jpeg', quality: 80, scale: 0.5 }); ok(r.ok && r.result.format === 'jpg', 'export JPEG 50%', r);
    r = await run('open', { asset }); ok(r.ok && r.result.w === 400, 'open из «Моих материалов»', r);
    r = await run('place', { asset, scale: 0.5 }); ok(r.ok, 'place слоем', r);
    r = await run('flatten'); ok(r.ok, 'flatten', r);
    // ошибки схемы — понятный отказ, команда не выполняется
    r = await run('crop', { w: 10 }); ok(!r.ok && /h/.test(r.error), 'схема: crop без h — отказ', r);
    r = await run('adjust', { brightness: 500 }); ok(!r.ok && /не больше 100/.test(r.error), 'схема: яркость 500 — отказ', r);
    r = await run('layer', { layer: 999 }); ok(!r.ok && /Нет такого слоя/.test(r.error), 'нет такого слоя — отказ', r);
    r = await run('text', { text: 'x', bogus: 1 }); ok(!r.ok && /такого поля нет/.test(r.error), 'лишнее поле — отказ', r);
    // план «d37 v1» как от ИИ: ссылка на результат шага
    const plan = { d37: 1, steps: [{ tool: 'photo', cmd: 'new', args: { w: 300, h: 300 } }, { tool: 'photo', cmd: 'text', args: { text: 'ИИ' } }, { tool: 'photo', cmd: 'layer', args: { layer: '$2.layer', opacity: 50 } }, { tool: 'photo', cmd: 'export', args: { to: 'assets' } }] };
    const pr = JSON.parse(await C.ev(`D37AI.run(${JSON.stringify(JSON.stringify(plan))}).then(r => JSON.stringify(r))`));
    ok(pr.ok && pr.done === 4 && /^a/.test(pr.results[3].asset), 'план ИИ из 4 шагов со ссылкой $2.layer', pr);
    const un = await C.ev(`D37Tools.undoSteps(${JSON.stringify(pr.steps)})`);
    ok(un === 3, '«Отменить всё» отменило 3 шага (экспорт не отменяется)', un);
    const prompt = await C.ev(`D37AI.prompt('сделай ярче', { tools: ['photo'] })`);
    ok(/"d37":1/.test(prompt) && /adjust/.test(prompt) && /Задача: сделай ярче/.test(prompt), 'задание для ИИ: формат, команды, задача');
    // кнопки панели
    await C.ev(`document.querySelector('.pe-tool[data-tool="adjust"]').click(); 1`);
    ok(await C.ev(`!!document.querySelector('.pe-pb [data-k="adj:brightness"]')`), 'кнопка «Коррекция» открывает ползунки');
    await C.ev(`document.querySelector('.pe-tool[data-tool="layers"]').click(); 1`);
    ok(await C.ev(`document.querySelectorAll('.pe-layer').length >= 1`), 'кнопка «Слои» — список слоёв');
    await C.ev(`document.querySelector('[data-a="send"]').click(); 1`);
    ok(await C.ev(`document.querySelectorAll('.pe-menu [data-m]').length >= 6`), '«📤 Сохранить» — меню «Отправить в…»');
    await C.ev(`document.querySelector('.pe-menu [data-m="studio3d"]').click(); 1`);
    const s3 = await C.until(`[...document.querySelectorAll('.pe-toast')].some(t => /Студия 3D/.test(t.textContent))`, 30000);
    ok(s3 >= 0, '«В Студию 3D» — модель сохранена', await C.ev(`[...document.querySelectorAll('.pe-toast')].map(t=>t.textContent).join(' | ')`));
    const mid = await C.ev(`window.D37E && D37E.models ? D37E.models.list().then(l => l.length) : -1`);
    ok(mid >= 1, 'в «🧩 Модели» Студии 3D есть картинка', mid);
    ok(realErrors(C.errors).length === 0, 'нет ошибок в консоли', realErrors(C.errors));
  } finally { await C.close(); }
}

// Пальцем на профиле телефона: кисть, надпись, обрезка 9:16, щипок, слои — настоящими касаниями (не командами)
async function ui(base){
  const C = await chrome('ui');
  try {
    await C.phone(1);
    await openEditor(C, base);
    const tapEl = async sel => { const r = await C.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) throw new Error('нет ' + sel); await C.touch('touchStart', [{ x: r.x, y: r.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(250); };
    // точка документа → точка экрана (холст может быть меньше области: на телефоне снизу панель)
    const view = async () => JSON.parse(await C.ev(`JSON.stringify((() => { const E = D37Photo.E, v = E.cv.viewportTransform, r = E.cv.upperCanvasEl.getBoundingClientRect(); return { l: r.left, t: r.top, v: Array.from(v), w: E.doc.w, h: E.doc.h }; })())`));
    const S = (V, x, y) => ({ x: V.l + V.v[0] * x + V.v[4], y: V.t + V.v[3] * y + V.v[5] });
    await tapEl('[data-a="startClose"]');
    // кисть: провести пальцем по середине фото
    await tapEl('.pe-tool[data-tool="brush"]');
    await sleep(300);
    let V = await view();
    const h0 = await C.ev('D37Photo.E.histState().undo');
    const a = S(V, V.w * 0.25, V.h * 0.5), b = S(V, V.w * 0.75, V.h * 0.5);
    await C.touch('touchStart', [{ x: a.x, y: a.y, id: 1 }]); for (let i = 1; i <= 10; i++) await C.touch('touchMove', [{ x: a.x + (b.x - a.x) * i / 10, y: a.y, id: 1 }]); await C.touch('touchEnd', []);
    await sleep(300);
    const px = await C.ev(`Array.from(D37Photo.E.activeLayer().canvas.getContext('2d').getImageData(${Math.round(V.w / 2)}, ${Math.round(V.h / 2)}, 1, 1).data)`);
    const painted = await C.ev(`(() => { const c = D37Photo.E.activeLayer().canvas, d = c.getContext('2d').getImageData(0, ${Math.round(V.h / 2)}, c.width, 1).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] < 200) n++; return n; })()`);
    ok(px[1] < 200 && painted > V.w * 0.4 && (await C.ev('D37Photo.E.histState().undo')) === h0 + 1, 'кисть пальцем рисует линию, один шаг «Отменить»', { px, painted, V });
    // два пальца во время рисования — не рисуют, а приближают
    const z0 = await C.ev('D37Photo.E.cv.getZoom()');
    const c0 = S(V, V.w / 2, V.h / 2), cx = c0.x, cy = c0.y, pt = d => [{ x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 }];
    await C.touch('touchStart', pt(80)); for (let i = 1; i <= 6; i++) await C.touch('touchMove', pt(80 + 30 * i)); await C.touch('touchEnd', []);
    await sleep(200);
    const z1 = await C.ev('D37Photo.E.cv.getZoom()'), h1 = await C.ev('D37Photo.E.histState().undo');
    ok(z1 > z0 * 1.5 && h1 === h0 + 1, 'щипок приближает и не оставляет следа кисти', { z0, z1, h0, h1 });
    await tapEl('.pe-zoom');
    await sleep(200);
    // надпись: «Текст» → нажать на фото → ввести
    await tapEl('.pe-tool[data-tool="text"]');
    await sleep(300);
    V = await view();
    const n0 = await C.ev('D37Photo.E.doc.layers.length'), tp = S(V, V.w / 2, V.h * 0.3);
    await C.touch('touchStart', [{ x: tp.x, y: tp.y, id: 1 }]); await C.touch('touchEnd', []);
    await C.until(`document.activeElement && document.activeElement.classList.contains('pe-text')`, 5000);
    await C.ev(`(() => { const t = document.querySelector('.pe-text'); t.value = 'Привет, мир'; t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(400);
    const tl = await C.ev(`(() => { const L = D37Photo.E.activeLayer(); return L && L.type === 'text' ? L.obj.text : null; })()`);
    ok((await C.ev('D37Photo.E.doc.layers.length')) === n0 + 1 && tl === 'Привет, мир', 'надпись: нажал на фото — появилась, текст из поля', { n0, tl });
    // обрезка 9:16
    await tapEl('.pe-tool[data-tool="crop"]');
    await tapEl('[data-crop="9:16"]');
    await tapEl('[data-a="cropOk"]');
    const doc = await C.ev('JSON.stringify({ w: D37Photo.E.doc.w, h: D37Photo.E.doc.h })').then(JSON.parse);
    ok(Math.abs(doc.w / doc.h - 9 / 16) < 0.01, 'обрезка 9:16 кнопками', doc);
    // слои
    await tapEl('.pe-tool[data-tool="layers"]');
    ok((await C.ev('document.querySelectorAll(".pe-layer").length')) === (await C.ev('D37Photo.E.doc.layers.length')), 'панель «Слои» — все слои');
    await tapEl('[data-a="undo"]'); await tapEl('[data-a="undo"]');
    ok((await C.ev('D37Photo.E.doc.layers.length')) === n0, '«↶» дважды — назад до надписи');
    ok(realErrors(C.errors).length === 0, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// 📦 Проект .d37photo и черновик: сохранить → открыть — те же слои, пиксели, надписи, коррекции; ушёл из редактора с работой —
// черновик, «↩ Продолжить»; ушёл и сразу вернулся — тот же редактор, работа на месте
async function proj(base){
  const C = await chrome('proj');
  const J = async e => JSON.parse(await C.ev(e, 120000));
  // слои как данные + по 3 точки пикселей с каждого слоя-картинки (сравнение «как было»)
  const SNAP = `JSON.stringify((() => { const E = D37Photo.E; return { w: E.doc.w, h: E.doc.h, layers: E.doc.layers.map(L => { const i = E.layerInfo(L); delete i.id;
    if (L.type === 'raster') { const g = L.canvas.getContext('2d'), c = L.canvas; i.pts = [[0.2, 0.3], [0.5, 0.5], [0.8, 0.7], [0.5, 0.7917]].map(([x, y]) => Array.from(g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data)); }
    for (const k of ['x', 'y', 'w', 'h']) i[k] = Math.round(i[k]); return i; }) }; })())`;
  try {
    await C.phone(1);
    await openEditor(C, base);
    await C.ev(`(${MKIMG})(1600, 1200).then(b => D37Photo.E.openBlob(b, 'проект-тест')).then(() => 1)`, 60000);
    for (const [cmd, args] of [['adjust', { brightness: 20, saturation: -30 }], ['filter', { preset: 'sepia' }], ['text', { text: 'Проект', color: 'yellow', size: 120, x: 800, y: 300 }],
      ['layerNew', { name: 'Кисть' }], ['draw', { points: [[100, 900], [1500, 1000]], size: 40, color: '#ff0000' }], ['layer', { opacity: 60, blend: 'multiply' }]]) {
      const r = await J(RUN(cmd, args)); if (!r.ok) throw new Error(cmd + ': ' + r.error);
    }
    const s0 = await J(SNAP);
    const sz = await C.ev(`D37Photo.E.saveProject().then(b => (window.__pj = b, D37PhotoCmds.isProject(b).then(p => p ? b.size : -1)))`, 120000);
    ok(sz > 1000, 'проект сохранён: файл .d37photo', sz);
    await J(RUN('new', { w: 300, h: 300 }));
    const o = await C.ev(`D37Photo.E.openProject(window.__pj, 'x').then(r => JSON.stringify(r))`, 120000).then(JSON.parse);
    const s1 = await J(SNAP);
    ok(o.layers === 3 && s0.layers[2].pts[3][0] > 200 && JSON.stringify(s1) === JSON.stringify(s0), 'проект открыт: слои, пиксели, надпись, коррекции, наложение — как были', { s0, s1 });
    await J(RUN('undo'));
    ok((await C.ev('D37Photo.E.doc.w')) === 300, '«↶» после «Открыть проект» — прежняя работа');
    await J(RUN('redo'));
    // черновик: правка → ушёл из редактора → вернулся → «↩ Продолжить»
    await J(RUN('text', { text: 'Черновик', y: 1000 }));
    const n = await C.ev('D37Photo.E.doc.layers.length');
    await C.ev(`D37Route.go('/'); 1`);
    ok(await C.until('!document.querySelector("#photoRoot .pe")', 60000) >= 0, 'ушёл из редактора — закрылся сам после черновика');
    const dm = await C.ev(`D37Assets.meta(localStorage.getItem('d37_pe_draft') || '-').then(m => m ? JSON.stringify({ type: m.type, name: m.name, extra: m.extra, size: m.size }) : 'null')`).then(JSON.parse);
    ok(dm && dm.type === 'project' && /Черновик/.test(dm.name) && dm.extra && dm.extra.draft, 'черновик в «Моих материалах»', dm);
    await C.ev(`D37Route.go('/photo'); 1`);
    ok(await C.until('!!document.querySelector(".pe-draft:not([hidden]) [data-a=draft]")', 20000) >= 0, 'вернулся — на старте «↩ Продолжить: …»');
    await C.ev(`document.querySelector('.pe-draft [data-a=draft]').click(); 1`);
    const back = await C.until(`D37Photo.E.doc.layers.length === ${n} && D37Photo.E.doc.layers.some(L => L.type === 'text' && L.obj.text === 'Черновик')`, 30000);
    ok(back >= 0, '«Продолжить» — вся работа на месте (со слоями)', await C.ev('D37Photo.E.doc.layers.length'));
    // ушёл и сразу вернулся (черновик ещё пишется) — тот же редактор, второй не открывается
    await J(RUN('text', { text: 'Ещё', y: 200 }));
    const n2 = await C.ev('(window.__pe1 = D37Photo, D37Photo.E.doc.layers.length)');
    await C.ev(`D37Route.go('/'); setTimeout(() => D37Route.go('/photo'), 0); 1`);
    await sleep(2500);
    const same = await J(`JSON.stringify({ same: window.D37Photo === window.__pe1, n: D37Photo && D37Photo.E.doc.layers.length, editors: document.querySelectorAll('#photoRoot .pe').length, paused: D37Photo && D37Photo.E.paused, on: document.body.classList.contains('pe-on') })`);
    ok(same.same && same.n === n2 && same.editors === 1 && !same.paused && same.on, 'ушёл и сразу вернулся — тот же редактор, работа на месте', same);
    // испорченный файл проекта — понятная ошибка, работа не тронута
    const er = await C.ev(`D37Photo.E.openProject(new Blob(['D37PHOT1', new Uint8Array([9, 0, 0, 0]), '{"v":1,"w"', 'xxxx']), 'битый').then(() => 'открылся', e => e.message)`);
    ok(/не открылся/.test(er) && (await C.ev('D37Photo.E.doc.layers.length')) === n2, 'битый проект — понятный отказ, работа цела', er);
    ok(realErrors(C.errors).length === 0, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// 🪄 «Убрать фон» (ИИ в браузере): скачивает ONNX Runtime Web и модель (~8 МБ) — отдельный режим ai
async function aiBg(base){
  const C = await chrome('ai');
  try {
    await C.desktop();
    await openEditor(C, base);
    // предмет — яркий круг на ровном сером фоне
    const id = await C.ev(`(async () => { const c = new OffscreenCanvas(1200, 900), g = c.getContext('2d'); g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, 1200, 900);
      const gr = g.createRadialGradient(600, 450, 40, 600, 450, 300); gr.addColorStop(0, '#ffdd33'); gr.addColorStop(1, '#ff3366'); g.fillStyle = gr; g.beginPath(); g.arc(600, 450, 300, 0, 6.28); g.fill();
      const b = await c.convertToBlob({ type: 'image/png' }); const r = await D37Photo.E.openBlob(b, 'круг'); return r.layer; })()`);
    const t0 = Date.now();
    const r = JSON.parse(await C.ev(RUN('removeBg', { layer: id }), 180000));
    const ms = Date.now() - t0;
    const px = await C.ev(`(() => { const c = D37Photo.E.layerById(${id}).canvas, g = c.getContext('2d'); const a = (x, y) => g.getImageData(x, y, 1, 1).data[3]; return { corner: a(20, 20), corner2: a(1180, 880), center: a(600, 450), edgeIn: a(600, 200) }; })()`);
    console.log('ai removeBg:', ms, 'мс (с загрузкой)', JSON.stringify(r), JSON.stringify(px));
    ok(r.ok, '«Убрать фон» выполнен', r);
    ok(px.corner < 40 && px.corner2 < 40, 'фон по углам стал прозрачным', px);
    ok(px.center > 200, 'предмет в середине остался', px);
    const u = JSON.parse(await C.ev(RUN('undo')));
    const back = await C.ev(`D37Photo.E.layerById(${id}).canvas.getContext('2d').getImageData(20, 20, 1, 1).data[3]`);
    ok(u.ok && back === 255, '«↶» вернул фон', back);
    ok(realErrors(C.errors).length === 0, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// 🧹 «Убрать фон» без ИИ — настоящими касаниями на профиле телефона (ЦП ×4): фото 1920×1080 с ровным фоном (рисуется в странице,
// файлов в репозитории нет) → «🧹 Фон» → нажатие на фон → щипок не ломает → «Вернуть» и «↶» → «Готово» → PNG через обычный
// экспорт (в «Мои материалы»; скачиваний нет) → в PNG углы прозрачные, середина — нет; «↶ / ↷»; правка заново; тёмная и светлая тема
async function cutBg(base){
  const C = await chrome('cut');
  const J = async e => JSON.parse(await C.ev(e, 120000));
  try {
    await C.phone(4);
    await openEditor(C, base);
    const tapEl = async sel => { const r = await C.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) throw new Error('нет ' + sel); await C.touch('touchStart', [{ x: r.x, y: r.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(300); };
    const view = async () => JSON.parse(await C.ev(`JSON.stringify((() => { const E = D37Photo.E, v = E.cv.viewportTransform, r = E.cv.upperCanvasEl.getBoundingClientRect(); return { l: r.left, t: r.top, v: Array.from(v), w: E.doc.w, h: E.doc.h }; })())`));
    const S = (V, x, y) => ({ x: V.l + V.v[0] * x + V.v[4], y: V.t + V.v[3] * y + V.v[5] });
    await tapEl('[data-a="startClose"]');   // стартовая карточка закрыта (иначе она под пальцем)
    // кадр «с вебкамеры»: стена с перепадом света и шумом, волосы, лицо, шея, кофта
    const layer = await C.ev(`(async () => { const W = 1920, H = 1080, c = new OffscreenCanvas(W, H), g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#9aa7b8'); gr.addColorStop(1, '#c9cfd6'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      g.fillStyle = '#28408a'; g.beginPath(); g.ellipse(W / 2, H + 120, 560, 480, 0, 0, 6.29); g.fill();
      g.fillStyle = '#dcaa8c'; g.fillRect(W / 2 - 90, 560, 180, 260);
      g.fillStyle = '#2d2019'; g.beginPath(); g.ellipse(W / 2, 400, 270, 300, 0, Math.PI, 2 * Math.PI); g.fill();
      g.fillStyle = '#dcaa8c'; g.beginPath(); g.ellipse(W / 2, 450, 230, 280, 0, 0, 6.29); g.fill();
      const id = g.getImageData(0, 0, W, H), d = id.data; let s = 9; for (let i = 0; i < d.length; i += 4) { s = (s * 1103515245 + 12345) >>> 0; const n = (s >>> 28) - 8; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
      g.putImageData(id, 0, 0);
      const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }); const r = await D37Photo.E.openBlob(b, 'вебкамера'); return r.layer; })()`, 60000);
    ok(layer > 0 && (await C.ev('D37Photo.E.doc.w')) === 1920, 'фото 1920×1080 открыто', layer);
    await tapEl('.pe-tool[data-tool="cut"]');
    await sleep(400);
    const st0 = await J('JSON.stringify(D37Photo.E.cut.state())');
    ok(st0.on && st0.layer === layer && (await C.ev('!!document.querySelector(".pe-cutm [data-cutm=pick].on")')), '«🧹 Фон»: сеанс на фото, панель с режимами', st0);
    // крупные кнопки под палец
    const small = await C.ev(`[...document.querySelectorAll('.pe-panel button:not([disabled]), .pe-tools button')].filter(b => { const r = b.getBoundingClientRect(); return r.width && (r.height < 40 || r.width < 34); }).length`);
    ok(small === 0, 'кнопки панели не меньше 40 px', small);
    // нажатие на фон (верхний левый угол) — настоящим касанием
    let V = await view();
    const p1 = S(V, 60, 60);
    await C.touch('touchStart', [{ x: p1.x, y: p1.y, id: 1 }]); await C.touch('touchEnd', []);
    await C.until('D37Photo.E.cut.state().steps === 1', 10000);
    const ms1 = await J('JSON.stringify(D37Photo.E.cut.state().ms)');
    // второе нажатие — справа внизу (если там ещё фон — уберёт; если уже — подсказка, шага нет)
    const p2 = S(V, 1880, 1040);
    await C.touch('touchStart', [{ x: p2.x, y: p2.y, id: 1 }]); await C.touch('touchEnd', []);
    await sleep(800);
    const ms2 = await J('JSON.stringify(D37Photo.E.cut.state())');
    const prevA = await J(`JSON.stringify((() => { const o = D37Photo.E.layerById(${layer}).obj, e = o._element, g = e.getContext('2d'), a = (x, y) => g.getImageData(Math.round(x * e.width), Math.round(y * e.height), 1, 1).data[3]; return { w: e.width, corner: a(0.01, 0.01), corner2: a(0.99, 0.02), face: a(0.5, 0.42), shirt: a(0.5, 0.95) }; })())`);
    console.log('cut phone ×4: подготовка', ms1.prep, 'мс; нажатие 1:', ms1.tap, 'мс; нажатие 2:', ms2.ms.tap, 'мс (шагов', ms2.steps + ')', JSON.stringify(prevA));
    ok(prevA.w <= 1024 && prevA.corner === 0 && prevA.corner2 === 0 && prevA.face === 255 && prevA.shirt === 255, 'на экране: фон прозрачный, лицо и кофта на месте (копия ≤ 1024 px)', prevA);
    await C.shot(path.join(TMP, 'shots/pe-cut-preview.jpg'));
    // щипок в режиме «Фон» — приближает и не добавляет шагов
    const z0 = await C.ev('D37Photo.E.cv.getZoom()'), c0 = S(V, 960, 540), pt = d => [{ x: c0.x - d / 2, y: c0.y, id: 1 }, { x: c0.x + d / 2, y: c0.y, id: 2 }];
    await C.touch('touchStart', pt(80)); for (let i = 1; i <= 6; i++) await C.touch('touchMove', pt(80 + 30 * i)); await C.touch('touchEnd', []);
    await sleep(300);
    const z1 = await C.ev('D37Photo.E.cv.getZoom()'), stp = await C.ev('D37Photo.E.cut.state().steps');
    ok(z1 > z0 * 1.5 && stp === ms2.steps, 'щипок: приближает, нажатием не считается', { z0, z1, stp });
    await tapEl('.pe-zoom'); await sleep(300);
    // «Вернуть» кистью в углу → там снова видно; «↶» убирает мазок
    await tapEl('[data-cutm="restore"]');
    V = await view();
    const a = S(V, 40, 200), b = S(V, 300, 200);
    await C.touch('touchStart', [{ x: a.x, y: a.y, id: 1 }]); for (let i = 1; i <= 8; i++) await C.touch('touchMove', [{ x: a.x + (b.x - a.x) * i / 8, y: a.y, id: 1 }]); await C.touch('touchEnd', []);
    await sleep(500);
    const rs = await J(`JSON.stringify({ steps: D37Photo.E.cut.state().steps, a: (() => { const S = D37Photo.E.layerById(${layer}).obj._element; return S.getContext('2d').getImageData(Math.round(170 / 1920 * S.width), Math.round(200 / 1080 * S.height), 1, 1).data[3]; })() })`);
    ok(rs.steps === ms2.steps + 1 && rs.a === 255, '«Вернуть»: мазок пальцем вернул фон под кистью, один шаг', rs);
    await tapEl('[data-a="undo"]');
    const ru = await J(`JSON.stringify({ steps: D37Photo.E.cut.state().steps, a: (() => { const S = D37Photo.E.layerById(${layer}).obj._element; return S.getContext('2d').getImageData(Math.round(170 / 1920 * S.width), Math.round(200 / 1080 * S.height), 1, 1).data[3]; })() })`);
    ok(ru.steps === ms2.steps && ru.a < 80, '«↶» убрал мазок «Вернуть»', ru);
    await tapEl('[data-cutm="pick"]');
    // «Готово» — полный размер одним шагом
    // самая долгая задача главного потока, пока применяется (раньше «Готово» замораживал страницу на ~0,5 с без значка)
    await C.ev(`(() => { window.__lt = []; try { window.__ltObs && window.__ltObs.disconnect(); window.__ltObs = new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }); window.__ltObs.observe({ type: 'longtask' }); } catch (e) {} return 1; })()`);
    const stOk = await J('JSON.stringify(Object.assign(D37Photo.E.cut.state(), { tool: D37Photo.E.tool }))');
    await tapEl('[data-a="cutOk"]');
    const busyOn = await C.ev('!document.querySelector(".pe-busy").hidden || D37Photo.E.histState().label === "Убрать фон"');
    await C.until('D37Photo.E.tool === "move" && !D37Photo.E.cutBusy && D37Photo.E.histState().label === "Убрать фон"', 20000);
    const lt = await J('JSON.stringify(window.__lt || [])'); try { await C.ev('window.__ltObs && window.__ltObs.disconnect(), 1'); } catch (e) {}
    console.log('cut phone ×4: «Готово» — долгие задачи главного потока', JSON.stringify(lt), 'мс; значок «Убираю фон…»', busyOn);
    if (!busyOn) console.log('cut: до «Готово»', JSON.stringify(stOk), 'после', await C.ev('JSON.stringify({ tool: D37Photo.E.tool, busy: D37Photo.E.cutBusy, h: D37Photo.E.histState(), toasts: [...document.querySelectorAll(".pe-toast")].map(t => t.textContent) })'), 'ошибки', JSON.stringify(C.errors.slice(-5)));
    ok(busyOn && Math.max(0, ...lt) < 250, '«Готово»: значок виден, страница не замирает (самая долгая задача < 250 мс)', { lt, busyOn });
    const done = await J(`JSON.stringify({ ms: D37Photo.E.cut.state().ms, label: D37Photo.E.histState().label, on: D37Photo.E.cut.state().on,
      px: (() => { const c = D37Photo.E.layerById(${layer}).canvas, g = c.getContext('2d'), a = (x, y) => g.getImageData(x, y, 1, 1).data[3]; return { w: c.width, tl: a(2, 2), tr: a(1917, 2), bl: a(2, 1077), br: a(1917, 1077), center: a(960, 450), shirt: a(960, 1040) }; })() })`);
    console.log('cut phone ×4: «Готово» в полный размер', done.ms.full, 'мс', JSON.stringify(done.px));
    ok(!done.on && done.label === 'Убрать фон' && done.px.w === 1920, '«Готово»: один шаг «Убрать фон», слой в полный размер', done);
    // PNG — обычным экспортом (в «Мои материалы», без скачивания), прозрачность читаем из самого файла
    const ex = await J(`D37Tools.run('photo', 'export', { to: 'assets', format: 'png', name: 'без фона' }).then(async r => {
      if (!r.ok) return JSON.stringify(r);
      const g = await D37Assets.get(r.result.asset), bmp = await createImageBitmap(g.blob), c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      const a = (px, py) => x.getImageData(px, py, 1, 1).data[3];
      return JSON.stringify({ ok: true, type: g.blob.type, bytes: g.blob.size, w: bmp.width, h: bmp.height, tl: a(1, 1), tr: a(1918, 1), bl: a(1, 1078), br: a(1918, 1078), center: a(960, 450), shirt: a(960, 1040) });
    })`);
    console.log('cut: PNG', JSON.stringify(ex));
    ok(ex.ok && ex.type === 'image/png' && ex.w === 1920 && ex.h === 1080, 'экспорт PNG 1920×1080', ex);
    ok(ex.tl === 0 && ex.tr === 0 && ex.bl === 0 && ex.br === 0, 'PNG: все четыре угла — прозрачность 0', ex);
    ok(ex.center === 255 && ex.shirt === 255, 'PNG: лицо и кофта — 255', ex);
    // «↶ / ↷» всего шага
    await J(RUN('undo'));
    const u = await C.ev(`D37Photo.E.layerById(${layer}).canvas.getContext('2d').getImageData(2, 2, 1, 1).data[3]`);
    await J(RUN('redo'));
    const rd = await C.ev(`D37Photo.E.layerById(${layer}).canvas.getContext('2d').getImageData(2, 2, 1, 1).data[3]`);
    ok(u === 255 && rd === 0, '«↶» вернул фон, «↷» снова убрал', { u, rd });
    // правка заново: «🧹 Фон» на том же слое — прежние нажатия на месте; «Отмена» ничего не портит
    await tapEl('.pe-tool[data-tool="cut"]');
    const again = await J('JSON.stringify(D37Photo.E.cut.state())');
    ok(again.on && again.steps === ms2.steps, 'открыл «Фон» снова — прежние нажатия на месте (можно поправить)', again);
    await tapEl('[data-a="cutNo"]');
    const after = await J(`JSON.stringify({ tool: D37Photo.E.tool, a: D37Photo.E.layerById(${layer}).canvas.getContext('2d').getImageData(2, 2, 1, 1).data[3], label: D37Photo.E.histState().label })`);
    ok(after.tool === 'move' && after.a === 0 && after.label === 'Убрать фон', '«Отмена» — работа как была', after);
    // команда для ИИ: cutBg по точкам — тот же путь
    await J(RUN('new', { w: 640, h: 360, bg: '#3366cc' }));
    await J(RUN('layerNew', { fill: '#ffcc00' }));
    await J(RUN('draw', { points: [[320, 180]], size: 120, color: '#ff0000' }));
    const cb = await J(RUN('cutBg', { points: [[5, 5]], tolerance: 20, edge: 0 }));
    const cbp = await J(`JSON.stringify((() => { const c = D37Photo.E.activeLayer().canvas, g = c.getContext('2d'); return { tl: g.getImageData(5, 5, 1, 1).data[3], mid: g.getImageData(320, 180, 1, 1).data[3] }; })())`);
    ok(cb.ok && cbp.tl === 0 && cbp.mid === 255 && cb.result.removed > 0.5, 'команда cutBg: жёлтое убрано до красного круга', { cb, cbp });
    // светлая тема сайта: редактор — «тёмный остров», панель читается
    await J(RUN('undo')); await tapEl('.pe-tool[data-tool="cut"]');
    await C.shot(path.join(TMP, 'shots/pe-cut-dark.jpg'));
    await C.ev(`document.documentElement.setAttribute('data-theme', 'light'); 1`); await sleep(400);
    await C.shot(path.join(TMP, 'shots/pe-cut-light.jpg'));
    const th = await J(`JSON.stringify((() => { const p = getComputedStyle(document.querySelector('.pe-panel')), t = getComputedStyle(document.querySelector('.pe-hint')), b = getComputedStyle(document.querySelector('.pe-cutm .pe-big span')); return { bg: p.backgroundColor, hint: t.color, btn: b.color }; })())`);
    const lum = s => { const m = String(s).match(/\d+(\.\d+)?/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
    ok(lum(th.bg) < 0.2 && lum(th.hint) > 0.45 && lum(th.btn) > 0.6, 'светлая тема: панель «Фона» тёмная, текст светлый (читается)', th);
    await C.ev(`document.documentElement.removeAttribute('data-theme'); 1`);
    // ушёл из редактора посреди «Фона» (нажатие сделано, «Готово» не нажато): сделанное применяется и уходит в черновик, редактор закрывается
    const lid = await C.ev('D37Photo.E.activeLayer().id');
    await J(`JSON.stringify(D37Photo.E.cut.begin() && 1)`);
    const tp = await J(`JSON.stringify(D37Photo.E.layerById(${lid}) && 1)`);
    V = await view(); const q = S(V, 5, 5);
    await C.touch('touchStart', [{ x: q.x, y: q.y, id: 1 }]); await C.touch('touchEnd', []);
    await C.until('D37Photo.E.cut.state().steps >= 1', 10000);
    await C.ev(`D37Route.go('/'); 1`);
    const closed = await C.until('!document.querySelector("#photoRoot .pe")', 60000);
    const dm = await C.ev(`D37Assets.meta(localStorage.getItem('d37_pe_draft') || '-').then(m => m ? m.type : 'none')`);
    ok(tp && closed >= 0 && dm === 'project', 'ушёл посреди «Фона» — применилось, черновик сохранён, редактор закрылся', { closed, dm });
    ok(realErrors(C.errors).length === 0, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

async function load(base){
  const C = await chrome('load'), res = [];
  try {
    await C.phone(4);
    await C.send('Network.setCacheDisabled', { cacheDisabled: true });
    await C.send('Network.setBypassServiceWorker', { bypass: true });   // без кэша sw.js — как в первый раз
    let slow = 0;
    for (let i = 0; i < 5; i++) {
      await C.load('about:blank'); await sleep(500);
      await C.load(base + '/');   // сайт открыт, человек нажал «Фоторедактор» (раздел без перезагрузки)
      // главная без кэша на ЦП ×4 (сотни файлов без сжатия с локального сервера) иногда не успевает — это не замер редактора: ещё раз
      if (await C.until('typeof D37Route !== "undefined" && document.body.dataset.route === "home"', 30000) < 0) {
        if (++slow > 3) throw new Error('главная не загрузилась 4 раза');
        console.log('load: главная не загрузилась за 30 с — ещё раз'); i--; continue;
      }
      await sleep(1500);
      C.resetBytes();
      const t0 = Date.now();
      await C.ev(`D37Route.go('/photo'); 1`);
      const t = await C.until('!!(window.D37Photo && window.D37Photo.E)', 60000);
      res.push({ ms: t >= 0 ? Date.now() - t0 : -1, kb: Math.round(C.bytes / 1024) });
    }
  } finally { await C.close(); }
  const med = k => res.map(r => r[k]).sort((a, b) => a - b)[Math.floor(res.length / 2)];
  console.log('load (телефон, ЦП ×4, без кэша): раздел готов за', med('ms'), 'мс, скачано', med('kb'), 'КБ', JSON.stringify(res));
  ok(med('ms') > 0 && med('ms') < 6000, 'раздел готов меньше чем за 6 с на профиле телефона', res);
  ok(med('kb') < 600, 'скачано меньше 600 КБ', res);
}

// Сколько ЦП ест открытый редактор, когда ничего не делаешь (профиль телефона, ЦП ×4): доля времени главного потока за 10 с
async function idle(base){
  const C = await chrome('idle');
  try {
    await C.phone(4);
    await C.send('Performance.enable', { timeDomain: 'timeTicks' });
    const busy = async label => {
      await sleep(4000);
      const m = async () => Object.fromEntries((await C.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
      const a = await m(); const t0 = Date.now(); await sleep(10000); const b = await m(); const dt = (Date.now() - t0) / 1000;
      const r = { task: Math.round((b.TaskDuration - a.TaskDuration) / dt * 1000) / 10, script: Math.round((b.ScriptDuration - a.ScriptDuration) / dt * 1000) / 10, layout: b.LayoutCount - a.LayoutCount, style: b.RecalcStyleCount - a.RecalcStyleCount };
      console.log('idle', label, JSON.stringify(r), '(task/script — % главного потока)');
      return r;
    };
    await C.load(base + '/'); await C.until('typeof D37Route !== "undefined" && document.body.dataset.route === "home"', 60000);
    const h = await busy('главная');
    await C.ev(`D37Route.go('/photo'); 1`); await C.until('!!(window.D37Photo && window.D37Photo.E)', 60000);
    const p = await busy('фоторедактор');
    await C.ev(`document.querySelector('[data-a="startClose"]')?.click(); (${MKIMG})(1600, 1200).then(b => D37Photo.E.openBlob(b, 'x')).then(() => 1)`, 60000);
    const q = await busy('фоторедактор с фото');
    ok(p.task < 15 && q.task < 15, 'открытый редактор без действий занимает меньше 15 % главного потока (телефон, ЦП ×4)', { h, p, q });
  } finally { await C.close(); }
}

async function big(base){
  const C = await chrome('big');
  try {
    await C.phone(4);
    // нулевая точка — сайт уже открыт (главная), редактор ещё нет: считаем только то, что добавил редактор
    // память «шумит» (сборка мусора, кэши видеокарты): на каждом шаге — наименьшее из 3 замеров; страница и видеокарта отдельно
    const step = async () => { await sleep(1500); let m = { total: Infinity }; for (let k = 0; k < 3; k++) { await C.gc(); const x = C.mem(true); if (x.total < m.total) m = x; await sleep(400); } return m; };
    const d = (m, m0) => ({ all: MB(m.total - m0.total), page: MB(m.renderer - m0.renderer), gpu: MB(m.gpu - m0.gpu) });
    await C.load(base + '/'); await C.until('typeof D37Route !== "undefined" && document.body.dataset.route === "home"', 30000);
    await sleep(2000); const m0 = await step();
    await C.ev(`D37Route.go('/photo'); 1`);
    if (await C.until('!!(window.D37Photo && window.D37Photo.E)', 60000) < 0) throw new Error('редактор не открылся');
    const m1 = await step();
    const t0 = Date.now();
    const o = JSON.parse(await C.ev(`(${MKIMG})(4000, 3000).then(b => D37Photo.E.openBlob(b, 'test-12mp')).then(r => JSON.stringify(r))`, 180000));
    const openMs = Date.now() - t0;
    const m2 = await step();
    const tA = Date.now();
    const a = JSON.parse(await C.ev(RUN('adjust', { brightness: 15, contrast: 20, saturation: 20, sharpen: 30 })));
    const adjMs = Date.now() - tA;
    const m3 = await step();
    const tD = Date.now();
    for (let i = 0; i < 5; i++) await C.ev(RUN('draw', { points: [[200, 300 + i * 400], [3800, 500 + i * 400]], size: 60, color: '#ff0000' }));
    const drawMs = Date.now() - tD;
    const m4 = await step();
    const tE = Date.now();
    const e = JSON.parse(await C.ev(RUN('export', { to: 'assets', format: 'jpeg', quality: 90 }), 240000));
    const expMs = Date.now() - tE;
    const m5 = await step();
    const res = { open: o, openMs, adjMs, drawMs, expMs, exportOk: e.ok, exported: e.result,
      memMB: { editor: d(m1, m0), open12mp: d(m2, m0), adjust: d(m3, m0), draw5: d(m4, m0), export: d(m5, m0) } };
    console.log('big (телефон, ЦП ×4):', JSON.stringify(res));
    ok(o.w * o.h >= 11.5e6, 'фото 12 Мп открыто без уменьшения', o);
    ok(a.ok && e.ok, 'коррекция и сохранение 12 Мп', { a, e });
    const peak = Math.max(...[m2, m3, m4, m5].map(m => (m.total - m0.total) / 1048576));
    ok(!Number.isFinite(peak) || peak < 800, 'память редактора с 12 Мп (весь Chrome сверх главной) меньше 800 МБ', res.memMB);
    // 24 Мп на телефоне — уменьшается при открытии (в потоке) с предупреждением
    const o24 = JSON.parse(await C.ev(`(${MKIMG})(6000, 4000).then(b => D37Photo.E.openBlob(b, 'test-24mp')).then(r => JSON.stringify(r))`, 240000));
    const warn = await C.ev(`[...document.querySelectorAll('.pe-toast')].some(t => /уменьшено/.test(t.textContent))`);
    console.log('24 Мп на телефоне:', JSON.stringify(o24), 'предупреждение:', warn);
    ok(o24.scaled && Math.max(o24.w, o24.h) <= 4096 && o24.w * o24.h <= 12.6e6 && warn, '24 Мп → уменьшено до 4096 по стороне, с предупреждением', o24);
    ok(C.crashes.length === 0 && realErrors(C.errors).length === 0, 'без падений и ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

async function soak(base, minutes){
  const C = await chrome('soak');
  const samples = [], acts = {};
  try {
    await C.phone(4);
    // нулевая точка — сайт открыт (главная), редактора ещё нет
    await C.load(base + '/'); await C.until('typeof D37Route !== "undefined" && document.body.dataset.route === "home"', 30000);
    await sleep(3000); await C.gc(); await sleep(800); const m0 = C.mem(true);
    await C.ev(`D37Route.go('/photo'); 1`);
    if (await C.until('!!(window.D37Photo && window.D37Photo.E)', 60000) < 0) throw new Error('редактор не открылся');
    await C.ev(`(${MKIMG})(2000, 1500).then(b => D37Photo.E.openBlob(b, 'soak')).then(() => 1)`, 120000);
    let seed = 37; const R = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
    const CMDS = [
      () => ['adjust', { brightness: Math.round(R() * 100 - 50), contrast: Math.round(R() * 60 - 30) }],
      () => ['filter', { preset: ['none', 'bw', 'sepia', 'vintage', 'polaroid'][Math.floor(R() * 5)] }],
      () => ['text', { text: 'Тест ' + Math.floor(R() * 100), size: 20 + Math.round(R() * 120), x: Math.round(R() * 1500), y: Math.round(R() * 1200) }],
      () => ['layerNew', {}],
      () => ['draw', { points: [[R() * 2000, R() * 1500], [R() * 2000, R() * 1500], [R() * 2000, R() * 1500]], size: 5 + R() * 80, color: '#' + Math.floor(R() * 0xffffff).toString(16).padStart(6, '0') }],
      () => ['draw', { points: [[R() * 2000, R() * 1500], [R() * 2000, R() * 1500]], size: 40, erase: true }],
      () => ['layer', { opacity: Math.round(R() * 100), blend: ['normal', 'multiply', 'screen', 'overlay'][Math.floor(R() * 4)] }],
      () => ['layerOrder', { to: ['up', 'down', 'top', 'bottom'][Math.floor(R() * 4)] }],
      () => ['layerDup', {}], () => ['layerDelete', {}], () => ['layerMerge', {}],
      () => ['undo', {}], () => ['undo', {}], () => ['redo', {}],
      () => ['rotate', { deg: [90, -90, 180][Math.floor(R() * 3)] }], () => ['flip', { axis: R() < 0.5 ? 'h' : 'v' }],
      () => ['crop', { aspect: ['1:1', '4:5', '16:9', '9:16'][Math.floor(R() * 4)] }],
      () => ['resize', { scale: 0.8 + R() * 0.4 }], () => ['auto', {}], () => ['flatten', {}],
      () => ['export', { to: 'assets', format: ['png', 'jpeg', 'webp'][Math.floor(R() * 3)], scale: 0.5 }],
      () => ['new', { w: 600 + Math.round(R() * 1400), h: 600 + Math.round(R() * 1400) }],
    ];
    const t0 = Date.now(); let lastS = 0, n = 0;
    while (Date.now() - t0 < minutes * 60000) {
      const r = R();
      if (r < 0.55) { const [cmd, args] = CMDS[Math.floor(R() * CMDS.length)](); const res = JSON.parse(await C.ev(RUN(cmd, args), 120000).catch(e => JSON.stringify({ ok: false, error: 'TIMEOUT ' + e.message }))); acts[cmd] = (acts[cmd] || 0) + 1; if (!res.ok && /TIMEOUT/.test(res.error)) C.errors.push('команда зависла: ' + cmd); }
      else if (r < 0.75) {   // нажатия на кнопки интерфейса
        const p = JSON.parse(await C.ev(`(() => { const b = [...document.querySelectorAll('.pe button:not([disabled])')].filter(x => { const r = x.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.top >= 0 && r.bottom <= innerHeight && !x.closest('.pe-menu') && !/full|send|menu|ai/.test(x.dataset.a || ''); }); const x = b[Math.floor(${R()} * b.length)]; if (!x) return 'null'; const r = x.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`, 30000).catch(e => { C.errors.push('страница не ответила 30 с: ' + e.message.slice(0, 60)); return 'null'; }));
        if (p) { await C.touch('touchStart', [{ x: p.x, y: p.y, id: 1 }]); await C.touch('touchEnd', []); }
        acts.ui = (acts.ui || 0) + 1;
      } else if (r < 0.9) {   // палец по холсту (рисует, двигает, рамка обрезки — смотря что выбрано)
        const x0 = 40 + R() * 330, y0 = 140 + R() * 360, x1 = 40 + R() * 330, y1 = 140 + R() * 360;
        await C.touch('touchStart', [{ x: x0, y: y0, id: 1 }]);
        for (let i = 1; i <= 6; i++) await C.touch('touchMove', [{ x: x0 + (x1 - x0) * i / 6, y: y0 + (y1 - y0) * i / 6, id: 1 }]);
        await C.touch('touchEnd', []);
        acts.drag = (acts.drag || 0) + 1;
      } else {   // щипок двумя пальцами
        const cx = 206, cy = 330, d0 = 60 + R() * 80, d1 = 120 + R() * 160, pt = d => [{ x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 }];
        await C.touch('touchStart', pt(d0)); for (let i = 1; i <= 5; i++) await C.touch('touchMove', pt(d0 + (d1 - d0) * i / 5)); await C.touch('touchEnd', []);
        acts.pinch = (acts.pinch || 0) + 1;
      }
      n++;
      await C.ev(`document.querySelector('.pe-modal') && document.querySelector('.pe-modal').remove(); window.D37AI && D37AI.close(); document.querySelector('.pe-menu') && document.dispatchEvent(new PointerEvent('pointerdown')); 1`).catch(() => {});
      if (Date.now() - lastS > 30000) {
        lastS = Date.now(); await C.gc(); const m = C.mem(true);
        const st = await C.ev(`window.D37Photo && D37Photo.E ? JSON.stringify({ layers: D37Photo.E.doc.layers.length, w: D37Photo.E.doc.w, h: D37Photo.E.doc.h, undoMB: Math.round(D37Photo.E.histState().bytes / 1048576) }) : '{}'`, 30000).then(JSON.parse).catch(() => ({}));
        samples.push(Object.assign({ s: Math.round((Date.now() - t0) / 1000), memMB: MB(m.total - m0.total), pageMB: MB(m.renderer - m0.renderer), gpuMB: MB(m.gpu - m0.gpu), err: realErrors(C.errors).length }, st));
        console.log('soak', JSON.stringify(samples[samples.length - 1]));
      }
      await sleep(80 + R() * 200);
    }
    const errs = [...new Set(realErrors(C.errors))];
    const still = await C.ev('!!(window.D37Photo && window.D37Photo.E && !window.D37Photo.E.disposed)').catch(() => false);
    // закрыть редактор — память должна вернуться (страница; видеокарта держит кэш)
    await C.ev(`D37Route.go('/'); 1`); await C.until('!document.querySelector("#photoRoot .pe")', 60000);   // закрылся совсем (черновик сохранён)
    await sleep(2000); let mc = { total: Infinity, renderer: Infinity, gpu: Infinity }; for (let k = 0; k < 3; k++) { await C.gc(); const m = C.mem(true); if (m.total < mc.total) mc = m; await sleep(500); }
    console.log('soak', minutes, 'мин:', n, 'действий', JSON.stringify(acts), 'ошибок', errs.length, 'падений', C.crashes.length,
      'наибольшая память', Math.max(...samples.map(s => s.memMB)), 'МБ (страница', Math.max(...samples.map(s => s.pageMB)), ', видеокарта', Math.max(...samples.map(s => s.gpuMB)),
      '); после закрытия редактора: всего', MB(mc.total - m0.total), 'МБ, страница', MB(mc.renderer - m0.renderer), 'МБ', errs.slice(0, 5));
    ok(errs.length === 0, `за ${minutes} мин — 0 ошибок`, errs.slice(0, 8));
    ok(C.crashes.length === 0, 'страница не падала');
    ok(still, 'редактор жив после прогона');
    ok(!Number.isFinite(mc.renderer) || (mc.renderer - m0.renderer) / 1048576 < 80, 'закрыл редактор — память страницы вернулась (< 80 МБ сверху)', MB(mc.renderer - m0.renderer));
  } finally { await C.close(); }
}

async function leak(base, n = 20){
  const C = await chrome('leak'), pts = [];
  try {
    await C.desktop();
    await C.load(base + '/'); await C.until('typeof D37Route !== "undefined"', 30000); await sleep(1500);
    for (let i = 0; i <= n; i++) {
      await C.ev(`D37Route.go('/photo'); 1`);
      await C.until('!!(window.D37Photo && window.D37Photo.E)', 60000);
      await C.ev(`(${MKIMG})(1600, 1200).then(b => D37Photo.E.openBlob(b, 'leak')).then(() => D37Tools.run('photo', 'adjust', { brightness: 10 })).then(() => 1)`, 60000);
      await C.ev(`D37Route.go('/'); 1`);
      await C.until('!document.querySelector("#photoRoot .pe")', 60000);   // черновик сохранён, редактор закрыт совсем
      if (i === 1 || i % 4 === 0 || i === n) {
        await sleep(1500); await C.gc(); await sleep(800);
        // память «шумит» (сборка мусора, кэши видеокарты): берём наименьшее из 3 замеров, страницу и видеокарту — отдельно
        let rend = Infinity, gpu = Infinity; for (let k = 0; k < 3; k++) { await C.gc(); const m = C.mem(true); rend = Math.min(rend, m.renderer); gpu = Math.min(gpu, m.gpu); await sleep(400); }
        const h = await C.send('Runtime.getHeapUsage').catch(() => ({})), dc = await C.send('Memory.getDOMCounters').catch(() => ({}));
        pts.push({ i, pageMB: MB(rend), gpuMB: MB(gpu), heapMB: MB(h.usedSize || 0), nodes: dc.nodes, listeners: dc.jsEventListeners, canvases: await C.ev('document.querySelectorAll("canvas").length') });
        console.log('leak', JSON.stringify(pts[pts.length - 1]));
      }
    }
    // наклон памяти страницы после разогрева (первые 4 раза — кэши кода и шейдеров) — МБ за одно открытие/закрытие
    const warm = pts.filter(p => p.i >= 4);
    const slopeOf = k => { const xs = warm.map(p => p.i), ys = warm.map(p => p[k]), mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
      return xs.reduce((s, x, j) => s + (x - mx) * (ys[j] - my), 0) / xs.reduce((s, x) => s + (x - mx) * (x - mx), 0); };
    const slope = slopeOf('pageMB'), slopeG = slopeOf('gpuMB');
    const growHeap = pts[pts.length - 1].heapMB - pts[0].heapMB, growNodes = pts[pts.length - 1].nodes - pts[0].nodes;
    console.log(`leak: ${n} открытий/закрытий — страница ${slope > 0 ? '+' : ''}${slope.toFixed(2)} МБ за раз, видеокарта ${slopeG > 0 ? '+' : ''}${slopeG.toFixed(2)} МБ за раз, куча JS ${growHeap > 0 ? '+' : ''}${growHeap.toFixed(1)} МБ, узлов DOM ${growNodes > 0 ? '+' : ''}${growNodes}`);
    // процесс видеокарты держит освобождённое в своём кэше; сигнал «мало памяти» (как на телефоне) — кэш отдаётся.
    // Если после него память видеокарты вернулась к началу — это кэш Chrome, а не утечка редактора
    let gpuP = NaN;
    try {
      await C.send('Memory.simulatePressureNotification', { level: 'critical' }); await sleep(3000); await C.gc();
      gpuP = Infinity; for (let k = 0; k < 3; k++) { await C.gc(); gpuP = Math.min(gpuP, C.mem(true).gpu); await sleep(400); } gpuP = MB(gpuP);
    } catch (e) {}
    console.log(`leak: после сигнала «мало памяти» видеокарта ${gpuP} МБ (в начале ${pts[0].gpuMB}, после разогрева ${(pts.find(p => p.i === 4) || pts[0]).gpuMB})`);
    ok(!Number.isFinite(slope) || slope < 2.5, `${n} открытий/закрытий — память страницы не растёт (< 2,5 МБ за раз)`, pts);
    // процесс видеокарты держит кэш освобождённых холстов (растёт первые ~10 раз и стоит) — проверяем, что он ограничен
    const g4 = (pts.find(p => p.i === 4) || pts[0]).gpuMB, gEnd = pts[pts.length - 1].gpuMB;
    ok(!Number.isFinite(gEnd) || gEnd < g4 + 400, `память видеокарты ограничена (в конце < чем после разогрева + 400 МБ)`, pts);
    ok(!Number.isFinite(gpuP) || gpuP < g4 + 100, `после сигнала «мало памяти» видеокарта вернулась к разогреву (+100 МБ) — это кэш, не утечка`, { gpuP, g4 });
    ok(growHeap < 8, `куча JS не растёт (< 8 МБ)`, pts);
    ok(!(growNodes > 200), 'узлы DOM не копятся', pts);
    ok(realErrors(C.errors).length === 0, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

async function shots(base){
  const C = await chrome('shot');
  try {
    await C.phone(1);
    await openEditor(C, base);
    await sleep(1200);
    await C.shot(path.join(TMP, 'shots/pe-phone-start.jpg'));
    await C.ev(`document.querySelector('[data-a="startClose"]')?.click(); (${MKIMG})(1600, 1200).then(b => D37Photo.E.openBlob(b, 'фото')).then(() => D37Tools.run('photo', 'text', { text: 'ПОБЕДА', color: 'yellow' })).then(() => 1)`);
    await C.ev(`document.querySelector('.pe-tool[data-tool="adjust"]').click(); 1`); await sleep(800);
    await C.shot(path.join(TMP, 'shots/pe-phone-adjust.jpg'));
    await C.ev(`document.querySelector('.pe-tool[data-tool="text"]').click(); 1`); await sleep(800);
    await C.shot(path.join(TMP, 'shots/pe-phone-text.jpg'));
    const taps = await C.ev(`(() => { const els = [...document.querySelectorAll('.pe button, .pe input, .pe select')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight; }); return { total: els.length, under40: els.filter(e => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height) < 40; }).map(e => (e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height)), overflowX: document.documentElement.scrollWidth > innerWidth + 1 }; })()`);
    console.log('phone tap targets:', JSON.stringify(taps));
    // ушёл с работой и вернулся — на старте «↩ Продолжить» (черновик)
    await C.ev(`D37Route.go('/'); 1`); await C.until('!document.querySelector("#photoRoot .pe")', 60000);
    await C.ev(`D37Route.go('/photo'); 1`); await C.until('!!document.querySelector(".pe-draft:not([hidden])")', 20000); await sleep(700);
    await C.shot(path.join(TMP, 'shots/pe-phone-draft.jpg'));
    await C.ev(`document.querySelector('.pe-draft [data-a=draft]')?.click(); 1`); await C.until('D37Photo.E.doc.layers.length >= 2', 20000);
    await C.desktop(1440, 900); await sleep(1200);
    await C.ev(`document.querySelector('.pe-tool[data-tool="layers"]').click(); 1`); await sleep(800);
    await C.shot(path.join(TMP, 'shots/pe-desktop.jpg'));
    ok(realErrors(C.errors).length === 0, 'без ошибок на снимках', realErrors(C.errors));
  } finally { await C.close(); }
}

// ✥ «Двигать» (PRO_MOVE) на профиле телефона, ЦП ×4: проект 1920×1080 из 5 слоёв — перетаскивание пальцем (кадров в секунду, цена кадра,
// рост памяти JS), привязка к центру с линией, щипок по слою (размер + поворот слоя одним шагом), щипок мимо слоя (вид), полоса
// действий над холстом, клавиши Ctrl+J и 1…0
async function moveTool(base){
  const C = await chrome('move');
  const J = async e => JSON.parse(await C.ev(e, 120000));
  try {
    await C.phone(4);
    await openEditor(C, base);
    const tapEl = async sel => { const r = await C.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) throw new Error('нет ' + sel); await C.touch('touchStart', [{ x: r.x, y: r.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(300); };
    const view = async () => JSON.parse(await C.ev(`JSON.stringify((() => { const E = D37Photo.E, v = E.cv.viewportTransform, r = E.cv.upperCanvasEl.getBoundingClientRect(); return { l: r.left, t: r.top, v: Array.from(v) }; })())`));
    const S = (V, x, y) => ({ x: V.l + V.v[0] * x + V.v[4], y: V.t + V.v[3] * y + V.v[5] });
    await tapEl('[data-a="startClose"]');
    // 5 слоёв: фото 1920×1080, две картинки, две надписи
    const ids = await J(`(async () => { const mk = ${MKIMG}; const E = D37Photo.E;
      await E.openBlob(await mk(1920, 1080), 'фон');
      const a = await E.placeBlob(await mk(800, 600), { fileName: 'кадр', x: 900, y: 500 });
      const b = await E.placeBlob(await mk(640, 480), { fileName: 'кадр2', x: 1560, y: 280 });
      await D37Tools.run('photo', 'text', { text: 'ПОБЕДА', x: 300, y: 120, size: 140 });
      await D37Tools.run('photo', 'text', { text: 'ЧАСТЬ 2', x: 1600, y: 980, size: 120 });
      await D37Tools.run('photo', 'select', { layer: a.layer });
      return JSON.stringify({ a: a.layer, b: b.layer, n: E.doc.layers.length, w: E.doc.w }); })()`);
    ok(ids.n === 5 && ids.w === 1920, 'проект 1920×1080 из 5 слоёв', ids);
    await sleep(400);
    const bar = await J(`JSON.stringify((() => { const b = document.querySelector('.pe-ctx'), r = b && b.getBoundingClientRect(), st = document.querySelector('.pe-stage').getBoundingClientRect(); return { shown: !!b && !b.hidden, n: b ? b.querySelectorAll('button').length : 0, small: b ? [...b.querySelectorAll('button')].filter(x => { const q = x.getBoundingClientRect(); return q.width < 44 || q.height < 44; }).length : -1, bottom: r ? r.bottom - st.top : 0, stageH: st.height }; })())`);
    ok(bar.shown && bar.n >= 6 && bar.small === 0 && bar.bottom < bar.stageH * 0.2, 'полоса действий слоя: у верхнего края, кнопки ≥ 44 px', bar);
    // перетаскивание пальцем: 90 шагов; кадры считает сама страница (rAF), цену кадра — по before/after:render
    await C.ev(`(() => { const E = D37Photo.E; window.__fr = { t: [], r: [], on: true }; let b = 0; E.cv.on('before:render', () => { b = performance.now(); }); E.cv.on('after:render', () => { if (window.__fr.on) window.__fr.r.push(performance.now() - b); });
      const f = t => { if (!window.__fr.on) return; window.__fr.t.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f); return 1; })()`);
    await C.gc();
    const heap0 = await C.ev('performance.memory ? performance.memory.usedJSHeapSize : 0');
    let V = await view();
    const p0 = S(V, 900, 500);
    await C.touch('touchStart', [{ x: p0.x, y: p0.y, id: 1 }]);
    const t0 = Date.now();
    for (let i = 1; i <= 90; i++) await C.touch('touchMove', [{ x: p0.x + Math.sin(i / 9) * 60, y: p0.y + i * 0.6, id: 1 }]);
    const g = await J(`JSON.stringify((() => { const t = window.__fr.t, r = window.__fr.r.slice().sort((a, b) => a - b); const iv = []; for (let i = 1; i < t.length; i++) iv.push(t[i] - t[i - 1]); iv.sort((a, b) => a - b);
      return { frames: t.length, fps: t.length > 1 ? Math.round((t.length - 1) * 1000 / (t[t.length - 1] - t[0])) : 0, p95: Math.round(iv[Math.floor(iv.length * 0.95)] || 0), renders: r.length, renderP50: +(r[r.length >> 1] || 0).toFixed(1), renderP95: +(r[Math.floor(r.length * 0.95)] || 0).toFixed(1),
        heap: performance.memory ? performance.memory.usedJSHeapSize : 0 }; })())`);
    await C.touch('touchEnd', []);
    await C.ev('window.__fr.on = false, 1');
    const dragMs = Date.now() - t0;
    console.log('move phone ×4, 5 слоёв 1920×1080: перетаскивание', dragMs, 'мс,', JSON.stringify(g), 'JS heap +', MB(g.heap - heap0), 'МБ за 90 шагов');
    ok(g.fps >= 50 && g.renderP95 < 12, 'перетаскивание: ≥ 50 кадров/с, кадр холста < 12 мс (p95)', g);
    const h1 = await J('JSON.stringify(D37Photo.E.histState())');
    ok(h1.label === 'Перемещение', 'перетаскивание — один шаг «Перемещение»', h1);
    // привязка: центр слоя рядом с центром холста → ровно в центре, видна линия
    await J(RUN('layer', { layer: ids.a, x: 900, y: 500, angle: 0 }));
    V = await view();
    const a0 = S(V, 900, 500), a1 = S(V, 958.6, 538.8);
    await C.touch('touchStart', [{ x: a0.x, y: a0.y, id: 1 }]);
    for (let i = 1; i <= 12; i++) await C.touch('touchMove', [{ x: a0.x + (a1.x - a0.x) * i / 12, y: a0.y + (a1.y - a0.y) * i / 12, id: 1 }]);
    const gd = await J('JSON.stringify(D37Photo.E._test.guides)');
    await C.touch('touchEnd', []); await sleep(200);
    const sp = await J(`JSON.stringify((() => { const o = D37Photo.E.layerById(${ids.a}).obj; return { x: o.left, y: o.top, g: D37Photo.E._test.guides }; })())`);
    ok(Math.abs(sp.x - 960) < 0.01 && Math.abs(sp.y - 540) < 0.01 && gd[0] === 960 && gd[1] === 540 && sp.g[0] == null, 'привязка: слой ровно в центре, линии видны при перетаскивании и пропадают после', { sp, gd });
    // щипок по слою: палец на слое, второй палец — размер ×~1,7 и поворот, вид не меняется, один шаг «Трансформация»
    const z0 = await C.ev('D37Photo.E.cv.getZoom()'), u0 = await C.ev('D37Photo.E.histState().undo');
    V = await view();
    const c = S(V, 960, 540);
    await C.touch('touchStart', [{ x: c.x, y: c.y, id: 1 }]);
    await C.touch('touchMove', [{ x: c.x + 1, y: c.y, id: 1 }]);
    await C.touch('touchStart', [{ x: c.x + 1, y: c.y, id: 1 }, { x: c.x + 61, y: c.y, id: 2 }]);
    for (let i = 1; i <= 10; i++) { const ang = i * 0.03, d = 60 + i * 4.2; await C.touch('touchMove', [{ x: c.x + 1, y: c.y, id: 1 }, { x: c.x + 1 + Math.cos(ang) * d, y: c.y + Math.sin(ang) * d, id: 2 }]); }
    await C.touch('touchEnd', []); await sleep(300);
    const pz = await J(`JSON.stringify((() => { const E = D37Photo.E, o = E.layerById(${ids.a}).obj; return { sx: o.scaleX, ang: o.angle, z: E.cv.getZoom(), h: E.histState() }; })())`);
    console.log('move: щипок по слою', JSON.stringify(pz));
    ok(pz.sx > 1.5 && pz.sx < 1.9 && pz.ang > 10 && pz.ang < 25 && Math.abs(pz.z - z0) < 1e-6 && pz.h.label === 'Трансформация' && pz.h.undo === u0 + 1, 'щипок по слою: размер ×1,7 и поворот ~17° одним шагом, вид не тронут', { pz, z0, u0 });
    // щипок мимо слоя (левый нижний угол фото) — приближает вид, слой не меняется
    const e0 = S(V, 150, 900), pt = d => [{ x: e0.x - d / 2, y: e0.y, id: 1 }, { x: e0.x + d / 2, y: e0.y, id: 2 }];
    await C.touch('touchStart', pt(40)); for (let i = 1; i <= 6; i++) await C.touch('touchMove', pt(40 + 20 * i)); await C.touch('touchEnd', []); await sleep(300);
    const vz = await J(`JSON.stringify({ z: D37Photo.E.cv.getZoom(), sx: D37Photo.E.layerById(${ids.a}).obj.scaleX })`);
    ok(vz.z > z0 * 1.5 && Math.abs(vz.sx - pz.sx) < 1e-9, 'щипок мимо слоя — приближает вид', { vz, z0 });
    await tapEl('.pe-zoom'); await sleep(200);
    await tapEl('[data-a="undo"]');
    const un = await J(`JSON.stringify({ sx: D37Photo.E.layerById(${ids.a}).obj.scaleX, ang: D37Photo.E.layerById(${ids.a}).obj.angle })`);
    ok(Math.abs(un.sx - 1) < 1e-6 && Math.abs(un.ang) < 1e-6, '«↶» вернул размер и поворот', un);
    // полоса: «по центру» — из x=300
    await J(RUN('layer', { layer: ids.a, x: 300 }));
    await tapEl('.pe-ctx [data-align="hcenter"]');
    const al = await C.ev(`D37Photo.E.layerById(${ids.a}).obj.left`);
    ok(Math.abs(al - 960) < 0.01, 'кнопка «⇹ по центру» над холстом', al);
    // клавиши (телефон с клавиатурой / компьютер): Ctrl+J — копия, 5 — непрозрачность 50 %
    const key = async (key, code, modifiers = 0) => { await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }); await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers }); await sleep(300); };
    const n0 = await C.ev('D37Photo.E.doc.layers.length');
    await key('j', 'KeyJ', 2);
    await key('5', 'Digit5');
    const kk = await J('JSON.stringify({ n: D37Photo.E.doc.layers.length, op: D37Photo.E.activeLayer().obj.opacity, label: D37Photo.E.histState().label })');
    ok(kk.n === n0 + 1 && Math.abs(kk.op - 0.5) < 1e-6, 'Ctrl+J — копия слоя, «5» — непрозрачность 50 %', kk);
    await C.shot(path.join(TMP, 'shots/pe-move-phone.jpg'));
    ok(realErrors(C.errors).length === 0 && !C.crashes.length, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// 🔤 Надписи для превью (PRO_TEXT) на телефоне: стили кнопками (Ютуб, Огонь — градиент), дуга, свечение, плашка; «↶»; PNG; проект
async function textFx(base){
  const C = await chrome('text');
  const J = async e => JSON.parse(await C.ev(e, 120000));
  try {
    await C.phone(4);
    await openEditor(C, base);
    const tapEl = async sel => { const r = await C.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) throw new Error('нет ' + sel); await C.touch('touchStart', [{ x: r.x, y: r.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(350); };
    await tapEl('[data-a="startClose"]');
    await J(RUN('new', { w: 1280, h: 720, bg: '#203040' }));
    await tapEl('.pe-tool[data-tool="text"]');
    await tapEl('[data-a="textNew"]');
    const chips = await J(`JSON.stringify([...document.querySelectorAll('.pe-tps .pe-tp')].map(b => { const r = b.getBoundingClientRect(); return [b.dataset.tp, Math.round(r.height)]; }))`);
    ok(chips.length === 7 && chips.every(c => c[1] >= 44), 'панель «Текст»: 7 готовых стилей, кнопки ≥ 44 px', chips);
    await tapEl('.pe-tp[data-tp="yt"]');
    const yt = await J('JSON.stringify((() => { const o = D37Photo.E.activeLayer().obj; return { font: o.fontFamily, fill: o.fill, sw: o.strokeWidth, size: o.fontSize, shadow: !!o.shadow, label: D37Photo.E.histState().label }; })())');
    ok(yt.font === 'Russo One' && yt.fill === '#ffffff' && yt.sw === Math.round(yt.size * 0.12) && yt.shadow && yt.label === 'Текст', 'стиль «Ютуб»: белый, обводка 12 %, тень — одним шагом', yt);
    await tapEl('.pe-tp[data-tp="fire"]');
    const fire = await J('JSON.stringify((() => { const L = D37Photo.E.activeLayer(), o = L.obj; return { grad: !!(o.fill && o.fill.colorStops), stops: o.fill && o.fill.colorStops && o.fill.colorStops.map(s => s.color), fx: L.fx }; })())');
    ok(fire.grad && fire.stops[0] === '#ffe14a' && fire.stops[1] === '#ff3b00', 'стиль «Огонь»: градиент жёлтый → красный', fire);
    const arc = await J(RUN('textEdit', { arc: 120, glow: '#00e5ff', box: 'none' }));
    const af = await J('JSON.stringify((() => { const L = D37Photo.E.activeLayer(), o = L.obj; return { path: !!o.path, h: o.height, glow: o.shadow && o.shadow.color, arc: L.fx.arc, info: D37Photo.E.layerInfo(L) }; })())');
    ok(arc.ok && af.path && af.arc === 120 && af.glow === '#00e5ff' && af.info.arc === 120 && af.info.fill2 === '#ff3b00', 'дуга 120° и свечение (команда, как у ИИ)', af);
    // экспорт: надпись нарисована (в центре не цвет фона)
    const ex = await J(`D37Tools.run('photo', 'export', { to: 'assets', format: 'png', name: 'надпись' }).then(async r => { if (!r.ok) return JSON.stringify(r); const g = await D37Assets.get(r.result.asset), bmp = await createImageBitmap(g.blob), c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      const d = x.getImageData(0, 0, bmp.width, bmp.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 0x20) + Math.abs(d[i + 1] - 0x30) + Math.abs(d[i + 2] - 0x40) > 60) n++; return JSON.stringify({ ok: true, n, w: bmp.width }); })`);
    ok(ex.ok && ex.n > 4000, 'PNG: надпись с дугой и градиентом нарисована', ex);
    // проект: эффекты сохраняются
    const pj = await J(`(async () => { const E = D37Photo.E, b = await E.saveProject(); await E.openProject(b, 'т'); const L = E.doc.layers.find(l => l.type === 'text'); return JSON.stringify({ fx: L.fx, path: !!L.obj.path, grad: !!(L.obj.fill && L.obj.fill.colorStops) }); })()`);
    ok(pj.fx.arc === 120 && pj.fx.fill2 === '#ff3b00' && pj.fx.glow === '#00e5ff' && pj.path && pj.grad, 'проект .d37photo: дуга, градиент, свечение на месте', pj);
    // «↶» трижды (проект, дуга, «Огонь») → «Ютуб»
    await J(RUN('undo')); await J(RUN('undo')); await J(RUN('undo'));
    const back = await J('JSON.stringify((() => { const L = D37Photo.E.doc.layers.find(l => l.type === "text"), o = L.obj; return { fill: o.fill, path: !!o.path, fx: L.fx }; })())');
    ok(back.fill === '#ffffff' && !back.path && !back.fx.fill2, '«↶» вернул стиль «Ютуб» (без градиента и дуги)', back);
    await C.shot(path.join(TMP, 'shots/pe-text-phone.jpg'));
    ok(realErrors(C.errors).length === 0 && !C.crashes.length, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// 🗂️ Слои: перетащить пальцем за «⠿» (верхний — в самый низ) и ✂️ обрезка «Превью YouTube 1280×720» одним шагом — на телефоне
async function layersCrop(base){
  const C = await chrome('layers');
  const J = async e => JSON.parse(await C.ev(e, 120000));
  try {
    await C.phone(4);
    await openEditor(C, base);
    const pos = async sel => C.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    const tapEl = async sel => { const r = await pos(sel); if (!r) throw new Error('нет ' + sel); await C.touch('touchStart', [{ x: r.x, y: r.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(350); };
    await tapEl('[data-a="startClose"]');
    await J(RUN('new', { w: 1600, h: 1200, bg: '#ffffff' }));
    for (const c of ['#ff0000', '#00ff00', '#0000ff']) await J(RUN('layerNew', { fill: c, name: c }));
    await tapEl('.pe-tool[data-tool="layers"]');
    const order = () => J('JSON.stringify(D37Photo.E.doc.layers.map(L => L.name))');
    const o0 = await order();
    const top = await pos('.pe-layers li:first-child .pe-lgrip'), bot = await pos('.pe-layers li:last-child .pe-lgrip');
    ok(top && bot && bot.y > top.y, 'в списке у слоёв есть «⠿»', { top, bot });
    await C.touch('touchStart', [{ x: top.x, y: top.y, id: 1 }]);
    for (let i = 1; i <= 10; i++) await C.touch('touchMove', [{ x: top.x, y: top.y + (bot.y - top.y + 10) * i / 10, id: 1 }]);
    await C.touch('touchEnd', []); await sleep(500);
    const o1 = await order(), h = await J('JSON.stringify(D37Photo.E.histState())');
    ok(o1[0] === '#0000ff' && o1.length === o0.length && h.label === 'Порядок слоёв', 'перетащил верхний слой пальцем в самый низ — один шаг', { o0, o1, h });
    await tapEl('[data-a="undo"]');
    const o2 = await order();
    ok(JSON.stringify(o2) === JSON.stringify(o0), '«↶» вернул порядок', { o0, o2, h: await J('JSON.stringify(D37Photo.E.histState())') });
    // обрезка: «Превью YouTube 1280×720» → документ 1280×720, одно «↶» возвращает 1600×1200
    await tapEl('.pe-tool[data-tool="crop"]');
    await tapEl('[data-cropsize="yt"]');
    await tapEl('[data-a="cropOk"]');
    await C.until('D37Photo.E.doc.w === 1280', 15000);
    const cr = await J('JSON.stringify({ w: D37Photo.E.doc.w, h: D37Photo.E.doc.h, label: D37Photo.E.histState().label })');
    ok(cr.w === 1280 && cr.h === 720 && cr.label === 'Обрезка 1280×720', 'обрезка «Превью YouTube»: 1280×720 одним шагом', cr);
    await J(RUN('undo'));
    const un = await J('JSON.stringify({ w: D37Photo.E.doc.w, h: D37Photo.E.doc.h })');
    ok(un.w === 1600 && un.h === 1200, '«↶» вернул 1600×1200', un);
    ok(realErrors(C.errors).length === 0 && !C.crashes.length, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// ⬚ Выделение на телефоне: рамка пальцем, кисть только внутри, палочка по цвету, «Стереть», Ctrl+J (в новый слой), инверсия,
// растушёвка, «Обрезать по выделению», нажатие — снять
async function selTool(base){
  const C = await chrome('sel');
  const J = async e => JSON.parse(await C.ev(e, 120000));
  try {
    await C.phone(4);
    await openEditor(C, base);
    const tapEl = async sel => { const r = await C.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) throw new Error('нет ' + sel); await C.touch('touchStart', [{ x: r.x, y: r.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(350); };
    const view = async () => JSON.parse(await C.ev(`JSON.stringify((() => { const E = D37Photo.E, v = E.cv.viewportTransform, r = E.cv.upperCanvasEl.getBoundingClientRect(); return { l: r.left, t: r.top, v: Array.from(v) }; })())`));
    const S = (V, x, y) => ({ x: V.l + V.v[0] * x + V.v[4], y: V.t + V.v[3] * y + V.v[5] });
    const drag = async (a, b, n = 10) => { await C.touch('touchStart', [{ x: a.x, y: a.y, id: 1 }]); for (let i = 1; i <= n; i++) await C.touch('touchMove', [{ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n, id: 1 }]); await C.touch('touchEnd', []); await sleep(400); };
    const px = (x, y) => C.ev(`Array.from(D37Photo.E.activeLayer().canvas.getContext('2d').getImageData(${x}, ${y}, 1, 1).data).join(',')`);
    await tapEl('[data-a="startClose"]');
    await J(RUN('new', { w: 1280, h: 720, bg: '#ffffff' }));
    await J(RUN('layerNew', { fill: '#ffcc00', name: 'жёлтый' }));
    await J(RUN('draw', { points: [[900, 360]], size: 200, color: '#ff0000', hardness: 100 }));
    await tapEl('.pe-tool[data-tool="select"]');
    const panel = await J(`JSON.stringify({ shapes: document.querySelectorAll('[data-selshape]').length, small: [...document.querySelectorAll('.pe-panel button:not([disabled])')].filter(b => { const r = b.getBoundingClientRect(); return r.width && r.height < 40; }).length })`);
    ok(panel.shapes === 4 && panel.small === 0, 'панель «Выделить»: рамка, овал, лассо, палочка; кнопки ≥ 40 px', panel);
    // рамка пальцем 100,100 → 500,400
    let V = await view();
    await drag(S(V, 100, 100), S(V, 500, 400));
    const st = await J('JSON.stringify(D37Photo.E.sel.state())');
    ok(st.on && Math.abs(st.box.x - 100) <= 2 && Math.abs(st.box.y - 100) <= 2 && Math.abs(st.box.w - 400) <= 3 && Math.abs(st.box.h - 300) <= 3, 'рамка пальцем: выделено 400×300', st);
    // кисть через границу: внутри закрашено, снаружи — нет
    await J(RUN('draw', { points: [[300, 250], [700, 250]], size: 40, color: '#0000ff', hardness: 100 }));
    const pin = await px(300, 250), pout = await px(650, 250);
    ok(pin === '0,0,255,255' && pout === '255,204,0,255', 'кисть рисует только внутри выделения', { pin, pout });
    // нажатие без движения — снять
    V = await view(); const tp = S(V, 1000, 600);
    await C.touch('touchStart', [{ x: tp.x, y: tp.y, id: 1 }]); await C.touch('touchEnd', []); await sleep(400);
    ok(!(await C.ev('D37Photo.E.sel.state().on')), 'нажатие на фото — выделение снято');
    // палочка: жёлтый фон (без красного круга) → «Стереть» → жёлтое прозрачно, красное на месте
    await tapEl('[data-selshape="wand"]');
    V = await view(); const wp = S(V, 1200, 80);
    await C.touch('touchStart', [{ x: wp.x, y: wp.y, id: 1 }]); await C.touch('touchEnd', []);
    await C.until('D37Photo.E.sel.state().on', 8000);
    await tapEl('[data-a="selClear"]');
    const w1 = await px(1200, 80), w2 = await px(900, 360), h1 = await J('JSON.stringify(D37Photo.E.histState())');
    ok(w1.endsWith(',0') && w2 === '255,0,0,255' && h1.label === 'Стереть выделенное', 'палочка по жёлтому + «Стереть»: фон прозрачный, красный круг цел — один шаг', { w1, w2, h1 });
    // инверсия (= круг) → Ctrl+J: новый слой только с кругом
    await tapEl('[data-sel="invert"]');
    const n0 = await C.ev('D37Photo.E.doc.layers.length');
    await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'j', code: 'KeyJ', modifiers: 2, windowsVirtualKeyCode: 74 }); await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'j', code: 'KeyJ', modifiers: 2 }); await sleep(500);
    // невыделенное палочкой = красный круг + синий мазок кисти (он тоже не жёлтый): оба — в новом слое на своих местах, жёлтого нет
    const cp = await J(`JSON.stringify((() => { const E = D37Photo.E, L = E.activeLayer(), c = L.canvas, g = c.getContext('2d'), ox = L.obj.left - c.width / 2, oy = L.obj.top - c.height / 2, at = (x, y) => Array.from(g.getImageData(Math.round(x - ox), Math.round(y - oy), 1, 1).data).join(',');
      return { n: E.doc.layers.length, name: L.name, w: c.width, h: c.height, red: at(900, 360), blue: at(400, 250), gap: at(650, 400) }; })())`);
    ok(cp.n === n0 + 1 && cp.name === 'Из выделения' && cp.w < 800 && cp.h < 300 && cp.red === '255,0,0,255' && cp.blue === '0,0,255,255' && cp.gap.endsWith(',0'), 'инверсия + Ctrl+J: круг и мазок — новым слоем на своих местах, без жёлтого', cp);
    // растушёвка: овал с краем 20 — на границе полупрозрачно; заливка — внутри
    await J(RUN('layerNew', { name: 'пусто' }));
    await J(RUN('selection', { shape: 'ellipse', x: 200, y: 100, w: 400, h: 400, feather: 20 }));
    await J(RUN('fill', { color: '#00ff00' }));
    const f1 = await px(400, 300), f2 = await px(400, 100), f3 = await px(100, 300);
    const a = s => +s.split(',')[3];
    ok(a(f1) === 255 && a(f2) > 10 && a(f2) < 245 && a(f3) === 0, 'растушёвка 20: центр 255, край полупрозрачный, снаружи 0', { f1, f2, f3 });
    // обрезка по выделению
    await J(RUN('selection', { shape: 'rect', x: 100, y: 50, w: 640, h: 360 }));
    await tapEl('[data-a="selCrop"]');
    const cr = await J('JSON.stringify({ w: D37Photo.E.doc.w, h: D37Photo.E.doc.h, on: D37Photo.E.sel.state().on })');
    ok(cr.w === 640 && cr.h === 360 && !cr.on, '«Обрезать» по выделению: 640×360, выделение снято', cr);
    await C.shot(path.join(TMP, 'shots/pe-sel-phone.jpg'));
    ok(realErrors(C.errors).length === 0 && !C.crashes.length, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

// Фоторедактор виден на сайте: пункт меню помещается на ПК 1200 и 1440 px (меню в одну строку), карточка на главной ведёт в /photo
async function navCheck(base){
  const C = await chrome('nav');
  try {
    for (const w of [1200, 1440, 1920]) {
      await C.desktop(w, 860);
      await C.load(base + '/');
      await C.until('!!document.querySelector("#navLinks a[data-route=photo]")', 20000);
      await sleep(1500);
      const r = JSON.parse(await C.ev(`JSON.stringify((() => { const n = document.getElementById('nav'), a = document.querySelector('#navLinks a[data-route=photo]'), b = a.getBoundingClientRect(), nb = n.getBoundingClientRect();
        const links = [...document.querySelectorAll('#navLinks > a, #navLinks > .nav-more')].filter(x => x.offsetParent), tops = new Set(links.map(x => Math.round(x.getBoundingClientRect().top)));
        const rightOf = () => Math.max(...[...n.querySelectorAll('*')].filter(x => x.offsetParent && x.getBoundingClientRect().width).map(x => x.getBoundingClientRect().right));
        const right = rightOf(); a.style.display = 'none'; const base = rightOf(); a.style.display = '';
        return { visible: !!a.offsetParent && b.width > 0, w: Math.round(b.width), navH: Math.round(nb.height), over: Math.round(right - innerWidth), overWithout: Math.round(base - innerWidth), card: !!document.querySelector('#today a.today-card[href="/photo"]') }; })())`));
      if (w < 1600) console.log(`nav ${w}px: шапка вылезает на ${r.over} px (без пункта ${r.overWithout}) — на узком ПК меню сайта не помещалось и до фоторедактора`);
      ok(r.visible && r.navH < 80 && (w < 1600 || r.over <= 0) && r.card, `ПК ${w}px: «🖼 Фоторедактор» в меню (от 1600 px шапка не вылезает), карточка на главной`, r);
      await C.shot(path.join(TMP, `shots/nav-${w}.jpg`));
    }
    await C.phone(1);
    await C.load(base + '/'); await sleep(1500);
    const m = await C.ev(`(() => { const a = document.querySelector('#navLinks a[data-route=photo]'); return !!a && a.getAttribute('href') === '/photo'; })()`);
    ok(m, 'телефон: пункт в меню ☰');
    ok(realErrors(C.errors).length === 0, 'без ошибок', realErrors(C.errors));
  } finally { await C.close(); }
}

(async () => {
  const port = await pickPort();
  const srv = startServe(port);
  try {
    if (!await waitPort(port)) throw new Error('serve.py не запустился');
    if (!await ownServer(port)) throw new Error('на порту ' + port + ' отвечает не этот сайт');
    const base = `http://localhost:${port}`;
    if (MODE === 'smoke' || MODE === 'all') await smoke(base);
    if (MODE === 'ui' || MODE === 'all') await ui(base);
    if (MODE === 'proj' || MODE === 'all') await proj(base);
    if (MODE === 'ai' || (MODE === 'all' && !process.env.D37_NO_AI)) await aiBg(base);
    if (MODE === 'cut' || MODE === 'all') await cutBg(base);
    if (MODE === 'move' || MODE === 'all') await moveTool(base);
    if (MODE === 'text' || MODE === 'all') await textFx(base);
    if (MODE === 'layers' || MODE === 'all') await layersCrop(base);
    if (MODE === 'sel' || MODE === 'all') await selTool(base);
    if (MODE === 'nav' || MODE === 'all') await navCheck(base);
    if (MODE === 'load' || MODE === 'all') await load(base);
    if (MODE === 'big' || MODE === 'all') await big(base);
    if (MODE === 'idle' || MODE === 'all') await idle(base);
    if (MODE === 'leak' || MODE === 'all') await leak(base, MODE === 'leak' && +process.argv[3] > 4 ? +process.argv[3] : 20);   // leak 40 — 40 раз
    if (MODE === 'shot' || MODE === 'all') await shots(base);
    if (MODE === 'soak' || MODE === 'all') await soak(base, MIN);
  } catch (e) { fail++; console.log('FAIL', e.stack || e.message); }
  finally { srv.kill(); }
  console.log(`photo-e2e ${MODE}: ${pass} ok, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
