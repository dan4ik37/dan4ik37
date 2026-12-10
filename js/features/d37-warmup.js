// ═══════════════════════════════════════
//  ПРОГРЕВ ИГРЫ НА САЙТЕ (startup2 шаг 6, SITE_WARMUP в js/core/config.js; владелец 10.12: «при заходе на сайте немного
//  подгружать всё чтобы не грузить в игре в будущем»)
// ═══════════════════════════════════════
// Пока игрок на сайте (главная, чат, хаб — любая страница, кроме самой игры), через 12 с после загрузки и только в простое
// (requestIdleCallback) берём движок из той же папки, что игра (HUB_ENGINE), и зовём его warm() (engine-host.js): файлы движка —
// в кэш браузера с низким приоритетом, wasm компилируется один раз, скрытый Worker один раз собирает шейдеры игры (кэш шейдеров
// браузера потом отдаёт их игре; WebGL2 без кэша — минуты, с кэшем — секунды). Один раз на сборку движка (localStorage).
// Не начинаем и сразу останавливаем: экономия трафика (Save-Data), сеть 2G/3G, батарея < 30 % без зарядки, памяти < 4 ГБ,
// вкладка скрыта, открыта игра (/hub/play…, студия). Ничего не уходит на сервер. Трафик: wasm ≈ 9,4 МБ (gzip) + скрипты.
(function () {
  if (typeof SITE_WARMUP === 'undefined' || !SITE_WARMUP || typeof window === 'undefined') return;
  const BASE = () => { try { return typeof HUB_ENGINE === 'string' && /^\/[a-z0-9/_-]*\/$/i.test(HUB_ENGINE) ? HUB_ENGINE : '/d37/'; } catch (e) { return '/d37/'; } };
  const KEY = 'd37_warm_build';
  const st = window.D37Warm = { state: 'idle', report: null, why: '' };
  let job = null;
  const inGame = () => /^\/(hub\/play|hub\/wardrobe|studio)(\/|$)|^\/d37/.test(location.pathname) || !!document.querySelector('.d37h-canvas');
  const why = async () => {
    const c = navigator.connection || {};
    try { if (localStorage.getItem('d37_warm_off') === '1') return 'off'; } catch (e) { /* storage off */ }
    if (c.saveData) return 'save-data';
    if (/^(slow-2g|2g|3g)$/.test(c.effectiveType || '')) return 'slow network';
    if (navigator.deviceMemory && navigator.deviceMemory < 4) return 'low memory';
    if (document.visibilityState === 'hidden') return 'hidden';
    if (inGame()) return 'game open';
    try { if (navigator.getBattery) { const b = await navigator.getBattery(); if (!b.charging && b.level < 0.3) return 'battery'; } } catch (e) { /* no battery API */ }
    return '';
  };
  const stop = (reason) => { if (job) { job.stop(); job = null; st.state = 'stopped'; st.why = reason; } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stop('hidden'); });
  // the hub opens a game inside the page: stop at once (the game itself takes over the device)
  const watch = setInterval(() => { if (job && inGame()) stop('game open'); }, 500);
  async function go() {
    const w = await why();
    if (w) { st.state = 'skipped'; st.why = w; clearInterval(watch); return; }
    let build = '';
    try { const r = await fetch(BASE() + 'build.json', { cache: 'no-cache' }); if (r.ok) build = String((await r.json()).id || ''); } catch (e) { /* offline */ }
    if (!/^[0-9a-f]{6,16}$/.test(build)) { st.state = 'skipped'; st.why = 'no build'; return; }
    try { if (localStorage.getItem(KEY) === build) { st.state = 'done-before'; return; } } catch (e) { /* storage off */ }
    let host;
    // the same address the hub imports (js/features/hub.js): the same module — a game opened later reuses its compiled wasm
    try { host = await import(BASE() + 'engine-host.js?v=' + build + '&k=3'); } catch (e) { st.state = 'error'; st.why = 'import'; return; }
    if (typeof host.warm !== 'function') { st.state = 'skipped'; st.why = 'engine has no warm()'; return; }
    if (await why()) { st.state = 'skipped'; st.why = await why(); return; }
    let gl = false;
    try { gl = localStorage.getItem('d37_hub_gfx') === 'gl' || !navigator.gpu; } catch (e) { gl = !navigator.gpu; }
    st.state = 'running';
    job = host.warm({ gl, maxMs: 240000 });
    const report = await job.done;
    clearInterval(watch);
    if (!job) return;   // stopped meanwhile
    job = null;
    st.report = report;
    st.state = report && report.type === 'done' ? 'done' : (report && report.stopped ? 'stopped' : 'error');
    if (st.state === 'done') { try { localStorage.setItem(KEY, build); } catch (e) { /* storage off */ } }
  }
  const later = () => { if (typeof requestIdleCallback === 'function') requestIdleCallback(() => go(), { timeout: 20000 }); else setTimeout(go, 2000); };
  const start = () => setTimeout(later, 12000);
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start, { once: true });
})();
