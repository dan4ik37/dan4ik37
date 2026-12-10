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
  if (typeof window === 'undefined') return;
  let forced = false;
  try { forced = localStorage.getItem('d37_warm_force') === '1'; } catch (e) { /* storage off */ }
  if ((typeof SITE_WARMUP === 'undefined' || !SITE_WARMUP) && !forced) return;
  const BASE = () => { try { return typeof HUB_ENGINE === 'string' && /^\/[a-z0-9/_-]*\/$/i.test(HUB_ENGINE) ? HUB_ENGINE : '/d37/'; } catch (e) { return '/d37/'; } };
  const KEY = 'd37_warm_build';
  const st = window.D37Warm = { state: 'idle', report: null, why: '' };
  let job = null;
  // any game open: the engine's (/hub/play, the wardrobe, its canvas) or the site's own (body.game-on, /play/…, /games/…)
  const inGame = () => /^\/(hub\/play|hub\/wardrobe|play|games|d37)(\/|$)|^\/d37-/.test(location.pathname) || !!document.querySelector('.d37h-canvas')
    || !!(document.body && document.body.classList.contains('game-on'));
  const why = async () => {
    const c = navigator.connection || {};
    try { if (localStorage.getItem('d37_warm_off') === '1') return 'off'; } catch (e) { /* storage off */ }
    if (c.saveData) return 'save-data';
    if (/^(slow-2g|2g|3g)$/.test(c.effectiveType || '')) return 'slow network';
    if (navigator.deviceMemory && navigator.deviceMemory < 4) return 'low memory';
    // no network / battery / memory info (Safari, Firefox): a touch device may be a phone on mobile data — skip it
    if (!navigator.connection && (navigator.maxTouchPoints > 0 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent))) return 'phone without network info';
    if (document.visibilityState === 'hidden') return 'hidden';
    if (inGame()) return 'game open';
    try { if (navigator.getBattery) { const b = await navigator.getBattery(); if (!b.charging && b.level < 0.3) return 'battery'; } } catch (e) { /* no battery API */ }
    return '';
  };
  const stop = (reason) => { if (job) { job.stop(); job = null; st.state = 'stopped'; st.why = reason; } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stop('hidden'); });
  // the hub opens a game inside the page: stop at once (the game itself takes over the device)
  const watch = setInterval(() => { if (job && inGame()) stop('game open'); }, 500);
  const end = (state, reason) => { st.state = state; st.why = reason || ''; clearInterval(watch); };
  // a build that failed (or ran out of time) twice is not tried again (no full GPU work on every visit)
  const tries = (build) => { try { const v = (localStorage.getItem(KEY) || '').split(':'); return v[0] === build ? (v[1] === 'ok' ? 99 : +v[2] || 0) : 0; } catch (e) { return 0; } };
  const remember = (build, ok, n) => { try { localStorage.setItem(KEY, build + (ok ? ':ok' : ':fail:' + n)); } catch (e) { /* storage off */ } };
  async function go() {
    try { await run(); } catch (e) { end('error', String(e && e.message || e).slice(0, 80)); }
  }
  async function run() {
    const w = await why();
    if (w) { end('skipped', w); return; }
    let build = '';
    try { const r = await fetch(BASE() + 'build.json', { cache: 'no-cache' }); if (r.ok) build = String((await r.json()).id || ''); } catch (e) { /* offline */ }
    if (!/^[0-9a-f]{6,16}$/.test(build)) { end('skipped', 'no build'); return; }
    const n = tries(build);
    if (n >= 99) { end('done-before'); return; }
    if (n >= 2) { end('skipped', 'failed twice'); return; }
    let host;
    // the same address the hub imports (js/features/hub.js): the same module — a game opened later reuses its compiled wasm
    try { host = await import(BASE() + 'engine-host.js?v=' + build + '&k=3'); } catch (e) { end('error', 'import'); return; }
    if (typeof host.warm !== 'function') { end('skipped', 'engine has no warm()'); return; }
    const w2 = await why();
    if (w2) { end('skipped', w2); return; }
    let gl = false;
    try { gl = localStorage.getItem('d37_hub_gfx') === 'gl' || !navigator.gpu; } catch (e) { gl = !navigator.gpu; }
    st.state = 'running';
    job = host.warm({ gl, maxMs: 240000 });
    const report = await job.done;
    clearInterval(watch);
    if (!job) return;   // stopped meanwhile (the game opened, the tab hid): tried again on the next visit
    job = null;
    st.report = report;
    const r = report && report.report;
    // done = every pipeline compiled (a run that hit its time limit is not done)
    const complete = report && report.type === 'done' && r && r.ready === r.all && !r.failed;
    st.state = complete ? 'done' : (report && report.stopped ? 'stopped' : 'error');
    if (!report || !report.stopped) remember(build, complete, n + 1);
  }
  const later = () => { if (typeof requestIdleCallback === 'function') requestIdleCallback(() => go(), { timeout: 20000 }); else setTimeout(go, 2000); };
  const start = () => setTimeout(later, 12000);
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start, { once: true });
})();
