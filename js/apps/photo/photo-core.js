// ═══════════════════════════════════════
//  🖼 ФОТОРЕДАКТОР — движок (D37PhotoCore): документ, слои, история, кисть и ластик, коррекции, экспорт, команды «d37 v1»
// ═══════════════════════════════════════
// Основа — fabric.js 7.4.0 (MIT, jsDelivr; та же основа, что у TOAST UI Image Editor): объекты-слои, рамки с ручками
// (двигать, масштабировать, вращать — и пальцем), надписи, фильтры на видеокарте (WebGL), рисование кадра. Своё: документ
// и слои, история «Отменить» с бюджетом памяти, растровая кисть/ластик (отмена — кусками 256×256, копией на видеокарте, без
// чтения пикселей), обрезка, размер, поворот, экспорт в полный размер, жесты (щипок, два пальца), команды для кнопок и ИИ.
// Тяжёлое (открыть и уменьшить фото, PNG/JPEG/WebP, статистика) — photo-worker.js; нет потока — то же в странице.
// E = D37PhotoCore.create(hostEl, { onEvent }) → редактор; E.exec(cmd, args) — команда (D37Tools.run('photo', …)); E.dispose().
(function (root) {
  'use strict';
  const PC = root.D37PhotoCmds;
  const TILE = 256;
  const ACCENT = '#7c5cff';
  const isPhone = () => { try { return matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent); } catch (e) { return false; } };
  const userErr = m => Object.assign(new Error(m), { user: true });
  const clamp = PC.clamp;
  let glMax = 0;
  function maxTexture(){
    if (glMax) return glMax;
    try { const c = document.createElement('canvas'), gl = c.getContext('webgl'); glMax = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 4096; const ext = gl && gl.getExtension('WEBGL_lose_context'); ext && ext.loseContext(); }
    catch (e) { glMax = 4096; }
    return glMax || 4096;
  }

  // ═══ Поток (photo-worker.js) с запасным путём в странице ═══
  function makeWorker(url, fabricUrl){
    let w = null, seq = 0, broken = false; const wait = new Map();
    const can = typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined' && !!url;
    // поток создаётся при первой работе; recycle() — закрыть после тяжёлой работы (на телефоне память отдаётся сразу)
    function spawnW(){
      if (w || broken || !can) return w;
      try {
        w = new Worker(url);
        w.onmessage = e => { const p = wait.get(e.data.id); if (!p) return; wait.delete(e.data.id); e.data.ok ? p.res(e.data.out) : p.rej(new Error(e.data.error)); };
        w.onerror = () => { for (const p of wait.values()) p.rej(new Error('Поток фоторедактора упал')); wait.clear(); try { w.terminate(); } catch (er) {} w = null; };
      } catch (e) { w = null; broken = true; }
      return w;
    }
    const local = {   // то же самое в странице (старый iPhone, ошибка потока)
      async decode(d){
        const bmp = await createImageBitmap(d.blob, { imageOrientation: 'from-image' });
        const f = PC.fitSize(bmp.width, bmp.height, d.maxSide, d.maxPixels);
        if (!f.scaled) return { bitmap: bmp, w0: bmp.width, h0: bmp.height, w: bmp.width, h: bmp.height, scaled: false };
        const s = await createImageBitmap(bmp, { resizeWidth: f.w, resizeHeight: f.h, resizeQuality: 'high' });
        const r = { bitmap: s, w0: bmp.width, h0: bmp.height, w: f.w, h: f.h, scaled: true }; bmp.close(); return r;
      },
      async resample(d){ const b = await createImageBitmap(d.bitmap, { resizeWidth: d.w, resizeHeight: d.h, resizeQuality: 'high' }); d.bitmap.close(); return { bitmap: b }; },
      async encode(d){
        const c = document.createElement('canvas'); c.width = d.bitmap.width; c.height = d.bitmap.height;
        const g = c.getContext('2d'); if (d.bg) { g.fillStyle = d.bg; g.fillRect(0, 0, c.width, c.height); } g.drawImage(d.bitmap, 0, 0); d.bitmap.close();
        const blob = await new Promise(res => c.toBlob(res, d.type, d.quality)); c.width = c.height = 0;
        if (!blob) throw userErr('Не получилось сохранить картинку'); return { blob };
      },
      async filter(d){
        const F = root.fabric, c = document.createElement('canvas'); c.width = d.bitmap.width; c.height = d.bitmap.height;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(d.bitmap, 0, 0); d.bitmap.close();
        const st = { imageData: g.getImageData(0, 0, c.width, c.height), ctx: g, canvasEl: c, sourceWidth: c.width, sourceHeight: c.height };
        st.originalImageData = st.imageData;
        for (const [cls, o] of d.specs || []) new F.filters[cls](o).applyTo(st);
        g.putImageData(st.imageData, 0, 0);
        const bitmap = await createImageBitmap(c); c.width = c.height = 0;
        return { bitmap };
      },
      // «🧹 Фон» → полный размер в странице (нет потока): кадр со значком «Убираю фон…» успевает показаться
      async cutApply(d){
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
        const P = root.D37PhotoCut, W = d.bitmap.width, H = d.bitmap.height, c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(d.bitmap, 0, 0); d.bitmap.close();
        const img = g.getImageData(0, 0, W, H), n = d.sw * d.sh;
        const removed = P.applyFull({ w: d.sw, h: d.sh, n, lab: d.lab, seeds: d.seeds, fg: new Uint8Array(n), tmp: new Uint8Array(n) }, img.data, W, H, d.ops, d.edge);
        g.putImageData(img, 0, 0);
        const bitmap = await createImageBitmap(c); c.width = c.height = 0;
        return { bitmap, removed };
      },
      async stats(d){
        const c = document.createElement('canvas'); c.width = d.bitmap.width; c.height = d.bitmap.height;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(d.bitmap, 0, 0); d.bitmap.close();
        const px = g.getImageData(0, 0, c.width, c.height).data, hist = new Array(256).fill(0); let n = 0, sr = 0, sg = 0, sb = 0, mid = 0, sat = 0;
        for (let i = 0; i < px.length; i += 4) { if (px[i + 3] < 128) continue; const r = px[i], gg = px[i + 1], b = px[i + 2], y = (r * 54 + gg * 183 + b * 19) >> 8; hist[y]++; n++; const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); sat += mx ? (mx - mn) / mx : 0; if (y > 40 && y < 215) { sr += r; sg += gg; sb += b; mid++; } }
        return { hist, n, avg: mid ? [sr / mid, sg / mid, sb / mid] : [128, 128, 128], sat: n ? sat / n : 0 };
      },
    };
    return {
      get threaded(){ return can && !broken; },
      run(job, data, transfer){
        if (job === 'filter') data.fabricUrl = fabricUrl;
        if (job === 'cutApply' && !data.cutUrl) return local[job](data);
        if (!spawnW() || (job === 'filter' && !fabricUrl)) return local[job](data);
        return new Promise((res, rej) => {
          const id = ++seq; wait.set(id, { res, rej });
          try { w.postMessage({ id, job, data }, transfer || []); } catch (e) { wait.delete(id); local[job](data).then(res, rej); }
        });
      },
      local: (job, data) => local[job](data),   // запасной путь: поток упал или не загрузил fabric (нет сети)
      recycle(){ if (w && !wait.size) { try { w.terminate(); } catch (e) {} w = null; } },
      close(){ try { w && w.terminate(); } catch (e) {} w = null; broken = true; for (const p of wait.values()) p.rej(new Error('closed')); wait.clear(); },
    };
  }

  // ═══ Редактор ═══
  function create(host, opts = {}){
    const F = root.fabric;
    if (!F || !F.Canvas) throw userErr('Не загрузилась основа редактора (fabric.js)');
    const phone = isPhone();
    const B = PC.budget({ phone, devMem: navigator.deviceMemory || 0, maxTex: maxTexture() });
    // сторона копии слоя для экрана (коррекции на видеокарте): телефон — 1536 (экран ~1080 пикселей шириной; память фильтров
    // ~4× меньше, чем у 3072), компьютер — 4096 (12 Мп показываются почти в полный размер)
    const PREV = Math.min(maxTexture(), phone ? 1536 : 4096);
    try { F.config.configure({ textureSize: PREV }); } catch (e) {}
    const W = makeWorker(opts.workerUrl, opts.fabricUrl);
    // photo-cut.js для потока («🧹 Фон» → полный размер не в странице): адрес — полный (importScripts считает от адреса потока)
    const CUT_URL = (() => { try { return opts.workerUrl ? new URL(String(opts.workerUrl).replace('photo-worker.js', 'photo-cut.js'), location.href).href : ''; } catch (e) { return ''; } })();
    const subs = new Set(opts.onEvent ? [opts.onEvent] : []);
    const emit = (type, d) => subs.forEach(f => { try { f(type, d); } catch (e) { console.error(e); } });
    const toast = (msg, kind) => emit('toast', { msg, kind: kind || 'info' });

    // ── холст fabric ──
    const el = document.createElement('canvas');
    host.appendChild(el);
    const cv = new F.Canvas(el, {
      width: Math.max(50, host.clientWidth), height: Math.max(50, host.clientHeight),
      preserveObjectStacking: true, selection: false, stopContextMenu: true, fireRightClick: false,
      renderOnAddRemove: false, skipOffscreen: true, uniformScaling: true, targetFindTolerance: phone ? 12 : 6,
      enableRetinaScaling: true, backgroundColor: '',
    });
    const CTRL = Object.assign({ cornerSize: 12, touchCornerSize: 38, transparentCorners: false, cornerStyle: 'circle', cornerColor: '#ffffff',
      cornerStrokeColor: ACCENT, borderColor: ACCENT, borderScaleFactor: 1.6, padding: 0 }, PC.PRO_MOVE ? { snapAngle: 45, snapThreshold: 4, touchCornerSize: 44 } : {});

    // ── документ ──
    const doc = { w: 1280, h: 720, bg: '#ffffff', name: 'Без названия', layers: [], active: null, seq: 0 };
    let tool = 'move', dirty = false, disposed = false, paused = false, queue = Promise.resolve(), busyN = 0;
    const brush = { size: 24, color: '#ff3b5c', opacity: 100, hardness: 80 };
    // 🧹 «Убрать фон» без ИИ: сеанс (null — не идёт), настройки (помнятся между сеансами), замеры (проверки, отчёт)
    const PCut = PC.CUT_BG ? root.D37PhotoCut : null, CUT_MAX = phone ? 1024 : 1600, CUT_FREE = new Set(['info', 'undo', 'redo']);
    let cut = null, cutT = 0;
    const cutOpts = { mode: 'pick', tol: 30, edge: 2, size: 0 }, cutMs = { prep: 0, tap: 0, taps: 0, full: 0 };
    const layerById = id => doc.layers.find(L => L.id === id) || null;
    const activeLayer = () => layerById(doc.active);
    function resolveLayer(ref, need){
      const L = ref === undefined || ref === null || ref === 'active' ? activeLayer() : layerById(typeof ref === 'string' ? parseInt(ref, 10) : ref);
      if (!L) throw userErr(doc.layers.length ? 'Нет такого слоя (номера — в info)' : 'Сначала открой или создай картинку');
      if (need && L.type !== need) throw userErr(need === 'raster' ? 'Это надпись, а нужен слой-картинка' : 'Это не надпись');
      return L;
    }
    const rasterPixels = () => doc.layers.reduce((s, L) => s + (L.type === 'raster' ? L.canvas.width * L.canvas.height : 0), 0);
    function canHold(px){ if (rasterPixels() + px > B.totalPixels) throw userErr('Мало памяти этого устройства для ещё одного большого слоя — объедини или удали слои, или уменьши картинку (Размер)'); }
    const setDirty = () => { dirty = true; emit('dirty', true); };
    function busy(on, text){ busyN = Math.max(0, busyN + (on ? 1 : -1)); emit('busy', { on: busyN > 0, text: text || '' }); }

    // ── слои ──
    function canvasOf(w, h){ const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; }
    function styleObj(o){ o.set(CTRL); o.setControlsVisibility && o.setControlsVisibility({ mtr: true }); return o; }
    function mkRaster(canvas, o = {}){
      // o.id — тот же номер, что у слоя, который этот заменяет (размер, объединить): ссылки ИИ на номера не ломаются
      const L = { id: o.id || ++doc.seq, type: 'raster', name: o.name || 'Слой ' + (doc.seq), canvas, adj: {}, preset: 'none', rev: 0, pxRev: 0, proxy: null, proxyRev: -1, filt: null, fkey: '' };
      // без кэша fabric: картинка и так рисуется видеокартой из своего холста, а кэш — до 8 МБ лишней памяти на каждый слой
      L.obj = styleObj(new F.FabricImage(canvas, { left: o.x != null ? o.x : doc.w / 2, top: o.y != null ? o.y : doc.h / 2, originX: 'center', originY: 'center',
        scaleX: o.scale || 1, scaleY: o.scale || 1, objectCaching: false }));
      L.obj.d37id = L.id;
      return L;
    }
    // Нетронутое фото слоя — его исходный файл (JPEG/PNG/WebP): проект хранит его, а не PNG (в разы меньше, без пересжатия)
    const SRC_MIME = ['image/jpeg', 'image/png', 'image/webp'];
    function keepSrc(L, blob){ if (blob && SRC_MIME.includes(blob.type) && blob.size > 0 && blob.size < L.canvas.width * L.canvas.height * 4) L.src = { blob, rev: L.pxRev, mime: blob.type }; }
    function textProps(a, base){
      const p = {};
      if (a.text != null) p.text = String(a.text).slice(0, 500);
      if (a.size != null) p.fontSize = clamp(+a.size, 6, 1000);
      if (a.color != null) { const c = PC.color(a.color); if (!c) throw userErr('Не понял цвет: ' + a.color); p.fill = c; }
      if (a.font != null) p.fontFamily = a.font;
      if (a.bold != null) p.fontWeight = a.bold ? 'bold' : 'normal';
      if (a.italic != null) p.fontStyle = a.italic ? 'italic' : 'normal';
      if (a.stroke != null) { const c = PC.color(a.stroke); if (!c) throw userErr('Не понял цвет обводки: ' + a.stroke); p.stroke = c; }
      if (a.strokeWidth != null) p.strokeWidth = clamp(+a.strokeWidth, 0, 60);
      if (a.align != null) p.textAlign = a.align;
      if (a.angle != null) p.angle = +a.angle;
      if (a.shadow != null) { const fs = p.fontSize || (base && base.fontSize) || 64; p.shadow = a.shadow ? new F.Shadow({ color: 'rgba(0,0,0,0.55)', blur: Math.round(fs * 0.12), offsetX: Math.round(fs * 0.05), offsetY: Math.round(fs * 0.05) }) : null; }
      return p;
    }
    function mkText(a){
      const L = { id: a.id || ++doc.seq, type: 'text', name: a.name || 'Надпись', rev: 0 };
      const size = a.size != null ? +a.size : Math.max(16, Math.round(Math.min(doc.w, doc.h) / 9));
      const p = Object.assign({ fontFamily: 'Montserrat', fontSize: size, fill: '#ffffff', stroke: '#000000', strokeWidth: Math.max(1, Math.round(size / 14)),
        fontWeight: 'bold', textAlign: 'center', paintFirst: 'stroke', strokeLineJoin: 'round' }, textProps(Object.assign({ size }, a)));
      L.obj = styleObj(new F.IText(p.text || 'Текст', Object.assign({ left: a.x != null ? a.x : doc.w / 2, top: a.y != null ? a.y : doc.h / 2,
        originX: 'center', originY: 'center', editable: !phone, objectCaching: true }, p)));
      L.obj.d37id = L.id;
      L.fx = { c: L.obj.fill, fill2: '', arc: 0, glow: '', box: '' };
      if (a.name == null) L.name = 'Т: ' + String(L.obj.text).slice(0, 18);
      fxArgs(L, a); applyFx(L);
      fontReady(L);
      return L;
    }
    // 🔤 Эффекты надписи (PRO_TEXT) — L.fx { c (верхний цвет), fill2 (градиент вниз), arc (дуга, °), glow (свечение), box (плашка) }:
    // хранятся у слоя (история, проект), fabric-свойства (градиент, путь, тень, фон) строит applyFx — после любой правки размера/текста
    function fxArgs(L, a){
      if (!PC.PRO_TEXT || L.type !== 'text') return;
      const fx = L.fx, off = v => String(v).trim().toLowerCase() === 'none';
      const col = (v, what) => { if (off(v)) return ''; const c = PC.color(v); if (!c) throw userErr('Не понял цвет ' + what + ': ' + v); return c; };
      if (a.fill2 != null) fx.fill2 = col(a.fill2, 'градиента');
      if (a.glow != null) { fx.glow = col(a.glow, 'свечения'); if (!fx.glow && a.shadow == null) L.obj.set('shadow', null); }
      if (a.box != null) fx.box = col(a.box, 'плашки');
      if (a.arc != null) fx.arc = clamp(Math.round(+a.arc || 0), -340, 340);
    }
    function applyFx(L){
      if (!PC.PRO_TEXT || L.type !== 'text' || !L.fx) return;
      const o = L.obj, fx = L.fx;
      if (typeof o.fill === 'string') fx.c = o.fill;
      o.set('fill', fx.fill2 ? new F.Gradient({ type: 'linear', gradientUnits: 'percentage', coords: { x1: 0, y1: 0, x2: 0, y2: 1 },
        colorStops: [{ offset: 0.15, color: fx.c || '#ffffff' }, { offset: 0.9, color: fx.fill2 }] }) : (fx.c || '#ffffff'));
      if (fx.glow) o.set('shadow', new F.Shadow({ color: fx.glow, blur: Math.max(4, Math.round(o.fontSize * 0.35)), offsetX: 0, offsetY: 0 }));
      o.set('backgroundColor', fx.box || '');
      const had = !!o.path;
      if (had) o.set('path', null);
      o.initDimensions && o.initDimensions();
      const d = fx.arc ? PC.arcPath(o.width, fx.arc) : '';
      if (d) { o.set({ path: new F.Path(d, { fill: '', stroke: '', strokeWidth: 0, visible: false }), pathAlign: 'center', pathSide: 'left' }); o.initDimensions && o.initDimensions(); }
      o.setCoords(); o.dirty = true;
    }
    // Шрифт Google Fonts: подключить CSS один раз, дождаться загрузки и перерисовать надпись
    const fontsAsked = new Set();
    function fontReady(L){
      const fam = L.obj.fontFamily;
      if (!PC.isGoogleFont(fam) || !document.fonts) return;
      if (!fontsAsked.has(fam)) {
        fontsAsked.add(fam);
        const l = document.createElement('link'); l.rel = 'stylesheet';
        l.href = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(fam).replace(/%20/g, '+') + (PC.hasBold(fam) ? ':wght@400;700' : '') + '&display=swap';
        document.head.appendChild(l);
      }
      Promise.all([document.fonts.load(`400 40px "${fam}"`, 'АаZz'), document.fonts.load(`700 40px "${fam}"`, 'АаZz')]).then(() => {
        if (disposed) return;
        try { F.cache && F.cache.clearFontCache && F.cache.clearFontCache(fam); } catch (e) {}
        for (const T of doc.layers) if (T.type === 'text' && T.obj.fontFamily === fam) { T.obj.initDimensions && T.obj.initDimensions(); applyFx(T); T.obj.setCoords(); T.obj.dirty = true; }
        cv.requestRenderAll(); emit('layers');
      }, () => {});
    }
    function attach(L, index){
      const i = index == null ? doc.layers.length : clamp(index, 0, doc.layers.length);
      doc.layers.splice(i, 0, L);
      cv.insertAt(i, L.obj);
      L.dead = false;
      if (L.type === 'raster' && !L.filt && hasAdj(L)) applyFilters(L, true);   // вернулся из истории — коррекции заново
    }
    // Слой ушёл из документа (в историю): копия для экрана и фильтры не нужны — память сразу назад
    function detach(L){
      const i = doc.layers.indexOf(L); if (i < 0) return -1;
      doc.layers.splice(i, 1); cv.remove(L.obj);
      if (L.type === 'raster' && L.filt) { dropFilt(L); L.obj._element = L.canvas; L.obj._filterScalingX = L.obj._filterScalingY = 1; }
      if (doc.active === L.id) doc.active = (doc.layers[Math.min(i, doc.layers.length - 1)] || {}).id || null;
      return i;
    }
    // Освободить память слоя, которого больше нет ни в документе, ни в истории
    function release(L){
      if (!L || L.dead || doc.layers.includes(L)) return;
      L.dead = true; L.src = null; L.cut = null;
      if (L.type === 'raster') dropFilt(L);
      try { L.obj.dispose && L.obj.dispose(); } catch (e) {}
      if (L.canvas) { L.canvas.width = L.canvas.height = 0; L.canvas = null; }
    }
    // холст стоит ~2× своих пикселей (страница + видеокарта; замер 22.10: 200 кусков по 256² — +107 МБ на 50 МБ пикселей)
    const rasterBytes = list => list.reduce((s, L) => s + (L.type === 'raster' && L.canvas ? L.canvas.width * L.canvas.height * 8 : 1024), 0);

    // ── история ──
    const hist = { done: [], undone: [], bytes: 0, seq: 0 };   // seq — сколько шагов записано всего (для ctx.steps у D37Tools)
    let baseSeq = 0;   // seq, когда работу открыли / создали / сохранили: больше — есть несохранённая работа (черновик при уходе)
    function dropRedo(){
      for (const e of hist.undone) { hist.bytes -= e.bytes || 0; try { e.free && e.free('redo'); } catch (er) {} }
      hist.undone = [];
    }
    function push(entry){
      dropRedo();
      entry.bytes = entry.bytes || 256;
      if (entry.bytes > B.undoBytes) {   // один шаг больше всего бюджета: не храним (и честно говорим)
        try { entry.free && entry.free('drop'); } catch (er) {}
        toast('Этот шаг нельзя будет отменить: мало памяти устройства', 'warn');
      } else {
        hist.done.push(entry); hist.bytes += entry.bytes; hist.seq++;
        while ((hist.bytes > B.undoBytes || hist.done.length > 80) && hist.done.length > 1) {
          const old = hist.done.shift(); hist.bytes -= old.bytes || 0; try { old.free && old.free('drop'); } catch (er) {}
        }
      }
      setDirty(); emit('history', histState());
    }
    // идёт «Убрать фон» — «↶ / ↷» сначала по его шагам (нажатия и кисти); шагов нет — обычная история (сеанс закрывается)
    const histState = () => (cut && (cut.ops.length || cut.redo.length)
      ? { undo: cut.ops.length, redo: cut.redo.length, label: cut.ops.length ? 'Фон: ' + (cut.ops[cut.ops.length - 1].t === 'f' ? 'нажатие' : 'кисть') : '', bytes: hist.bytes }
      : { undo: hist.done.length, redo: hist.undone.length, label: hist.done.length ? hist.done[hist.done.length - 1].label : '', bytes: hist.bytes });
    async function undo(){
      if (cut) { if (cut.ops.length) return cutUndo(); if (cut.redo.length) return false; cutEnd(); }
      const e = hist.done.pop(); if (!e) return false; hist.bytes -= e.bytes || 0; await e.undo(); hist.undone.push(e); hist.bytes += e.bytes || 0; afterChange(); emit('history', histState()); return true; }
    async function redo(){
      if (cut) { if (cut.redo.length) return cutRedo(); if (cut.ops.length) return false; cutEnd(); }
      const e = hist.undone.pop(); if (!e) return false; await e.redo(); hist.done.push(e); afterChange(); emit('history', histState()); return true; }
    // последние n шагов — одним (обрезка + размер под превью): «↶» отменяет всё сразу
    function mergeHist(n, label){
      if (n < 2 || hist.done.length < n) return;
      const list = hist.done.splice(hist.done.length - n, n);
      hist.done.push({ label, bytes: list.reduce((s, e) => s + (e.bytes || 0), 0),
        async undo(){ for (let i = list.length - 1; i >= 0; i--) await list[i].undo(); },
        async redo(){ for (const e of list) await e.redo(); },
        free(kind){ for (const e of list) { try { e.free && e.free(kind); } catch (er) {} } } });
      hist.seq -= n - 1;
      emit('history', histState());
    }
    function afterChange(){ setDirty(); syncTool(); cv.requestRenderAll(); emit('layers'); emit('doc', docInfo()); }

    // Снимки свойств слоя (для отмены перемещения, прозрачности, коррекций…)
    const PROPS = ['left', 'top', 'angle', 'scaleX', 'scaleY', 'flipX', 'flipY', 'opacity', 'visible', 'globalCompositeOperation', 'skewX', 'skewY'];
    const TPROPS = ['text', 'fontFamily', 'fontSize', 'fill', 'stroke', 'strokeWidth', 'fontWeight', 'fontStyle', 'textAlign', 'shadow'];
    function snapL(L){
      const s = { name: L.name, locked: !!L.locked, p: {} };
      for (const k of PROPS) s.p[k] = L.obj[k];
      if (L.type === 'raster') { s.adj = Object.assign({}, L.adj); s.preset = L.preset; }
      else {
        for (const k of TPROPS) s.p[k] = k === 'shadow' && L.obj.shadow ? L.obj.shadow.toObject() : L.obj[k];
        if (typeof s.p.fill !== 'string') s.p.fill = (L.fx && L.fx.c) || '#ffffff';   // градиент — из L.fx
        if (L.fx) s.fx = Object.assign({}, L.fx);
      }
      return s;
    }
    function applySnap(L, s){
      L.name = s.name; L.locked = !!s.locked;
      const p = Object.assign({}, s.p);
      if (L.type === 'text') { p.shadow = p.shadow ? new F.Shadow(p.shadow) : null; }
      L.obj.set(p); L.obj.setCoords(); L.obj.dirty = true;
      if (L.type === 'raster' && (JSON.stringify(s.adj) !== JSON.stringify(L.adj) || s.preset !== L.preset)) { L.adj = Object.assign({}, s.adj); L.preset = s.preset; applyFilters(L); }
      if (L.type === 'text') { if (s.fx) L.fx = Object.assign({ c: '', fill2: '', arc: 0, glow: '', box: '' }, s.fx, { c: s.p.fill || s.fx.c }); L.obj.initDimensions && L.obj.initDimensions(); applyFx(L); fontReady(L); }
    }
    // Изменить слой(и) одним шагом: fn() меняет; до/после — снимки
    function change(label, layers, fn){
      const before = layers.map(snapL);
      fn();
      const after = layers.map(snapL);
      if (JSON.stringify(before) === JSON.stringify(after)) return false;
      push({ label, bytes: 512 * layers.length,
        undo(){ layers.forEach((L, i) => applySnap(L, before[i])); }, redo(){ layers.forEach((L, i) => applySnap(L, after[i])); } });
      layers.forEach(L => L.rev++);
      afterChange();
      return true;
    }
    // Снимок всего документа (открыть, новый, свести, размер…)
    const snapDoc = () => ({ w: doc.w, h: doc.h, bg: doc.bg, name: doc.name, active: doc.active, layers: doc.layers.slice() });
    function setDoc(s, keepView){
      if (sel && (s.w !== doc.w || s.h !== doc.h)) selFree();
      wandS = null;
      for (const L of doc.layers.slice()) detach(L);
      doc.w = s.w; doc.h = s.h; doc.bg = s.bg; doc.name = s.name;
      s.layers.forEach((L, i) => attach(L, i));
      doc.active = s.active != null && layerById(s.active) ? s.active : (doc.layers[doc.layers.length - 1] || {}).id || null;
      if (!keepView) fit();
    }
    function replaceDoc(label, mutate, keepView){
      const before = snapDoc();
      mutate();
      const after = snapDoc();
      const gone = before.layers.filter(L => !after.layers.includes(L));
      push({ label, bytes: rasterBytes(gone) + 4096,
        undo(){ setDoc(before, keepView); }, redo(){ setDoc(after, keepView); },
        free(kind){ (kind === 'drop' ? gone : after.layers.filter(L => !before.layers.includes(L))).forEach(release); } });
      afterChange();
    }

    // ── коррекции: на экране — копия слоя ≤ PREV пикселей по стороне, фильтры fabric на видеокарте (мало памяти: на 12 Мп
    //    ~130 МБ вместо ~700 МБ у фильтров в полный размер); при сохранении — те же фильтры fabric в полный размер в потоке ──
    let filtT = 0; const filtWant = new Set();
    const backend = () => { try { return F.getFilterBackend && F.getFilterBackend(); } catch (e) { return null; } };
    function proxyOf(L){
      const c = L.canvas, k = Math.min(1, PREV / Math.max(c.width, c.height));
      if (k >= 1) { if (L.proxy) { L.proxy.width = L.proxy.height = 0; L.proxy = null; } return c; }
      const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
      if (!L.proxy || L.proxy.width !== w || L.proxy.height !== h) { if (L.proxy) L.proxy.width = L.proxy.height = 0; L.proxy = canvasOf(w, h); L.proxyRev = -1; }
      if (L.proxyRev !== L.pxRev) {
        const g = L.proxy.getContext('2d'); g.imageSmoothingQuality = 'high'; g.clearRect(0, 0, w, h); g.drawImage(c, 0, 0, w, h);
        L.proxyRev = L.pxRev;
      }
      return L.proxy;
    }
    function dropFilt(L){
      const be = backend(); if (be && be.evictCachesForKey && L.fkey) be.evictCachesForKey(L.fkey);
      L.fkey = '';
      if (L.filt) { L.filt.width = L.filt.height = 0; L.filt = null; }
      if (L.proxy) { L.proxy.width = L.proxy.height = 0; L.proxy = null; }
    }
    function applyFilters(L, now){
      if (!L || L.type !== 'raster' || L.dead || !L.canvas) return;
      const o = L.obj, specs = PC.filterSpecs(L.adj, L.preset);
      if (!specs.length) {
        dropFilt(L);
        o._element = L.canvas; o._filteredEl = undefined; o._filterScalingX = o._filterScalingY = 1;
      } else {
        try {
          const src = proxyOf(L), be = backend();
          if (!be) throw new Error('нет фильтров');
          const key = 'd37f' + L.id + '_' + L.pxRev;
          if (L.fkey && L.fkey !== key && be.evictCachesForKey) be.evictCachesForKey(L.fkey);   // пиксели поменялись (кисть)
          L.fkey = key;
          if (!L.filt || L.filt.width !== src.width || L.filt.height !== src.height) { if (L.filt) L.filt.width = L.filt.height = 0; L.filt = canvasOf(src.width, src.height); }
          L.filt.getContext('2d').clearRect(0, 0, src.width, src.height);
          be.applyFilters(specs.map(([cls, op]) => new F.filters[cls](op)), src, src.width, src.height, L.filt, key);
          o._element = L.filt; o._filteredEl = undefined;
          o._filterScalingX = L.filt.width / L.canvas.width; o._filterScalingY = L.filt.height / L.canvas.height;
        } catch (e) {
          console.warn('photo: filters', e); dropFilt(L);
          o._element = L.canvas; o._filterScalingX = o._filterScalingY = 1;
          toast('Видеокарта не справилась с коррекцией — показано без неё (при сохранении она будет)', 'warn');
        }
      }
      o.dirty = true;
      if (!now) cv.requestRenderAll();
    }
    // Ползунок тянут: не чаще раза в кадр
    function previewFilters(L){
      filtWant.add(L);
      if (filtT) return;
      filtT = requestAnimationFrame(() => { filtT = 0; for (const X of filtWant) applyFilters(X); filtWant.clear(); });
    }
    const hasAdj = L => L.type === 'raster' && PC.filterSpecs(L.adj, L.preset).length > 0;
    // Пиксели слоя поменялись (кисть, заливка, отмена): копия для экрана и коррекции — заново
    function pixelsChanged(L, r){
      L.pxRev++;
      if (L.proxy && r && L.proxyRev === L.pxRev - 1) {   // копия была свежей — перерисовать только кусок
        const k = L.proxy.width / L.canvas.width, g = L.proxy.getContext('2d');
        const x0 = Math.floor(r.x * k), y0 = Math.floor(r.y * k), x1 = Math.ceil((r.x + r.w) * k), y1 = Math.ceil((r.y + r.h) * k);
        g.save(); g.imageSmoothingQuality = 'high'; g.clearRect(x0, y0, x1 - x0, y1 - y0);
        g.drawImage(L.canvas, x0 / k, y0 / k, (x1 - x0) / k, (y1 - y0) / k, x0, y0, x1 - x0, y1 - y0); g.restore();
        L.proxyRev = L.pxRev;
      }
      if (hasAdj(L)) applyFilters(L); else { L.obj.dirty = true; cv.requestRenderAll(); }
    }
    // Слой в полный размер с коррекциями — в потоке теми же фильтрами fabric (их 2D-вариант повторяет шейдер) → ImageBitmap
    async function fullFiltered(L){
      const specs = PC.filterSpecs(L.adj, L.preset);
      try { const bmp = await createImageBitmap(L.canvas); return (await W.run('filter', { bitmap: bmp, specs }, [bmp])).bitmap; }
      catch (e) { console.warn('photo: filter worker', e); const bmp = await createImageBitmap(L.canvas); return (await W.local('filter', { bitmap: bmp, specs })).bitmap; }
    }

    // ═══ Вид: масштаб, сдвиг, вписать ═══
    let fitted = true;   // вид «вписан»: окно поменялось (поворот телефона, панель) — вписываем заново
    function fit(){
      const W = cv.getWidth(), H = cv.getHeight(), pad = phone ? 12 : 32;
      const z = Math.max(0.01, Math.min((W - pad * 2) / doc.w, (H - pad * 2) / doc.h, 8));
      cv.setViewportTransform([z, 0, 0, z, (W - doc.w * z) / 2, (H - doc.h * z) / 2]);
      fitted = true;
      emit('zoom', z); cv.requestRenderAll();
    }
    function zoomAt(z, x, y){
      const cur = cv.getZoom(), fitZ = Math.min(cv.getWidth() / doc.w, cv.getHeight() / doc.h);
      z = clamp(z, Math.max(0.01, fitZ * 0.2), 32);
      if (x == null) { x = cv.getWidth() / 2; y = cv.getHeight() / 2; }
      cv.zoomToPoint(new F.Point(x, y), z);
      fitted = false;
      if (z !== cur) { emit('zoom', z); cv.requestRenderAll(); }
    }
    function panBy(dx, dy){ const v = cv.viewportTransform.slice(); v[4] += dx; v[5] += dy; cv.setViewportTransform(v); fitted = false; cv.requestRenderAll(); }
    function resize(){
      if (disposed) return;
      const w = Math.max(50, host.clientWidth), h = Math.max(50, host.clientHeight);
      if (w === cv.getWidth() && h === cv.getHeight()) return;
      const v = cv.viewportTransform.slice(), cx = (cv.getWidth() / 2 - v[4]) / v[0], cy = (cv.getHeight() / 2 - v[5]) / v[3];
      cv.setDimensions({ width: w, height: h });
      if (fitted) { fit(); return; }
      v[4] = w / 2 - cx * v[0]; v[5] = h / 2 - cy * v[3]; cv.setViewportTransform(v);
      cv.requestRenderAll();
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
    ro && ro.observe(host);

    // ═══ Рисование рабочего поля: подложка, шахматка прозрачности, затемнение вокруг, рамка обрезки, курсор кисти ═══
    let checker = null;
    function checkerPattern(ctx){
      if (checker) return checker;
      const c = canvasOf(16, 16), g = c.getContext('2d');
      g.fillStyle = '#d9d9de'; g.fillRect(0, 0, 16, 16); g.fillStyle = '#b9b9c2'; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
      return (checker = ctx.createPattern(c, 'repeat'));
    }
    const docRectScreen = () => { const v = cv.viewportTransform; return { x: v[4], y: v[5], w: doc.w * v[0], h: doc.h * v[3] }; };
    let hover = null, cropObj = null, cropAspect = '';
    // ═══ ✥ Привязка при перетаскивании (PRO_MOVE): края и центр холста, края и центры других видимых слоёв. Цели считаются один раз
    //     в начале перетаскивания (типизированные массивы, без мусора в каждом кадре), рамка слоя — сдвигом от начальной ═══
    const EMPTY_DASH = [], SNAP_MAX = 96, snapXs = new Float64Array(SNAP_MAX), snapYs = new Float64Array(SNAP_MAX);
    let snapOn = true, snapT = null, snapNX = 0, snapNY = 0, snapB = null, snapL0 = 0, snapT0 = 0, guideX = NaN, guideY = NaN;
    try { snapOn = localStorage.getItem('d37_pe_snap') !== '0'; } catch (e) {}
    function snapPrep(o, tr){
      snapT = tr; snapNX = snapNY = 0;
      const ax = v => { if (snapNX < SNAP_MAX) snapXs[snapNX++] = v; }, ay = v => { if (snapNY < SNAP_MAX) snapYs[snapNY++] = v; };
      ax(0); ax(doc.w / 2); ax(doc.w); ay(0); ay(doc.h / 2); ay(doc.h);
      for (const L of doc.layers) {
        if (L.obj === o || !L.obj.visible) continue;
        const b = L.obj.getBoundingRect(); ax(b.left); ax(b.left + b.width / 2); ax(b.left + b.width); ay(b.top); ay(b.top + b.height / 2); ay(b.top + b.height);
      }
      // рамка слоя (aCoords) — с начала перетаскивания (fabric не пересчитывает её в каждом кадре), поэтому и отсчёт — от начального места
      const og = tr && tr.original;
      snapB = o.getBoundingRect(); snapL0 = og && og.left != null ? og.left : o.left; snapT0 = og && og.top != null ? og.top : o.top;
    }
    function snapBest(list, n, a, w, thr){   // ближайшая цель для левого края / середины / правого → сдвиг (NaN — нет)
      let best = NaN, bd = thr, at = NaN;
      for (let i = 0; i < n; i++) {
        const t = list[i];
        let d = t - a; if (d < 0 ? -d < bd : d < bd) { bd = d < 0 ? -d : d; best = d; at = t; }
        d = t - (a + w / 2); if (d < 0 ? -d < bd : d < bd) { bd = d < 0 ? -d : d; best = d; at = t; }
        d = t - (a + w); if (d < 0 ? -d < bd : d < bd) { bd = d < 0 ? -d : d; best = d; at = t; }
      }
      snapAt = at; return best;
    }
    let snapAt = NaN;
    function onSnapMove(e){
      const o = e.target; if (!o || !o.d37id || !e.transform) return;
      if (!PC.PRO_MOVE || !snapOn || (e.e && e.e.altKey)) { if (guideX === guideX || guideY === guideY) { guideX = guideY = NaN; } return; }
      if (snapT !== e.transform) snapPrep(o, e.transform);
      const thr = (phone ? 10 : 7) / (cv.getZoom() || 1);
      const bx = snapB.left + (o.left - snapL0), by = snapB.top + (o.top - snapT0);
      const dx = snapBest(snapXs, snapNX, bx, snapB.width, thr); guideX = snapAt;
      const dy = snapBest(snapYs, snapNY, by, snapB.height, thr); guideY = snapAt;
      if (dx === dx) o.left += dx;
      if (dy === dy) o.top += dy;
    }
    function snapEnd(){ snapT = null; snapB = null; if (guideX === guideX || guideY === guideY) { guideX = guideY = NaN; cv.requestRenderAll(); } }
    cv.on('object:moving', onSnapMove);
    cv.on('mouse:up', snapEnd);
    cv.on('before:render', ({ ctx }) => {
      ctx.save();
      ctx.fillStyle = '#15151c'; ctx.fillRect(0, 0, cv.getWidth(), cv.getHeight());
      const r = docRectScreen();
      if (doc.bg && doc.bg !== '#00000000') { ctx.fillStyle = doc.bg; ctx.fillRect(r.x, r.y, r.w, r.h); }
      else { ctx.fillStyle = checkerPattern(ctx); ctx.fillRect(r.x, r.y, r.w, r.h); }
      ctx.restore();
    });
    const DASH = [6, 5];
    function selOutline(ctx, a, live){
      const v = cv.viewportTransform, X = x => x * v[0] + v[4], Y = y => y * v[3] + v[5];
      ctx.beginPath();
      if (a.shape === 'rect') ctx.rect(X(a.x), Y(a.y), a.w * v[0], a.h * v[3]);
      else if (a.shape === 'ellipse') ctx.ellipse(X(a.x + a.w / 2), Y(a.y + a.h / 2), Math.max(0.5, a.w / 2 * v[0]), Math.max(0.5, a.h / 2 * v[3]), 0, 0, Math.PI * 2);
      else if (a.points) a.points.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      else if (a.pts) { const p = a.pts; for (let i = 0; i < p.length; i += 2) (i ? ctx.lineTo(X(p[i]), Y(p[i + 1])) : ctx.moveTo(X(p[i]), Y(p[i + 1]))); }
      if (a.shape === 'lasso' && !live) ctx.closePath();
      ctx.lineWidth = 1.5; ctx.setLineDash(EMPTY_DASH); ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.stroke();
      ctx.setLineDash(DASH); ctx.strokeStyle = '#ffffff'; ctx.stroke(); ctx.setLineDash(EMPTY_DASH);
    }
    cv.on('after:render', ({ ctx }) => {
      const r = docRectScreen(), W = cv.getWidth(), H = cv.getHeight();
      ctx.save();
      ctx.fillStyle = 'rgba(21,21,28,0.78)';
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(r.x, r.y, r.w, r.h); ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1; ctx.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1);
      if (sel) {   // ⬚ вне выделения — темнее; фигура — пунктиром
        ctx.drawImage(sel.tint, r.x, r.y, r.w, r.h);
        if (sel.shape) selOutline(ctx, sel.shape, false);
      }
      if (selDraw) selOutline(ctx, selDraw.t === 'lasso' ? { shape: 'lasso', points: null, pts: selDraw.pts } : { shape: selDraw.t, x: Math.min(selDraw.x0, selDraw.x1), y: Math.min(selDraw.y0, selDraw.y1), w: Math.abs(selDraw.x1 - selDraw.x0), h: Math.abs(selDraw.y1 - selDraw.y0) }, true);
      if (cropObj) {   // обрезка: всё вне рамки темнее
        const b = cropObj.getBoundingRect(), v = cv.viewportTransform;
        const x = b.left * v[0] + v[4], y = b.top * v[3] + v[5], w = b.width * v[0], h = b.height * v[3];
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.rect(x, y, w, h); ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath();
        for (let i = 1; i < 3; i++) { ctx.moveTo(x + w * i / 3, y); ctx.lineTo(x + w * i / 3, y + h); ctx.moveTo(x, y + h * i / 3); ctx.lineTo(x + w, y + h * i / 3); }
        ctx.stroke();
      }
      if (guideX === guideX || guideY === guideY) {   // линии привязки (NaN — нет)
        const v = cv.viewportTransform;
        ctx.strokeStyle = '#ff3bd4'; ctx.lineWidth = 1; ctx.setLineDash([6, 4]); ctx.beginPath();
        if (guideX === guideX) { const x = Math.round(guideX * v[0] + v[4]) + 0.5; ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); }
        if (guideY === guideY) { const y = Math.round(guideY * v[3] + v[5]) + 0.5; ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); }
        ctx.stroke(); ctx.setLineDash(EMPTY_DASH);
      }
      if (hover && (tool === 'brush' || tool === 'eraser' || (tool === 'cut' && cutOpts.mode !== 'pick'))) {
        const z = cv.getZoom(), rr = Math.max(2, (tool === 'cut' ? cutOpts.size : brush.size) * z / 2);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(hover.x, hover.y, rr, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(hover.x, hover.y, rr + 1.5, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    });

    // ═══ Инструменты ═══
    function syncTool(){
      const move = tool === 'move', text = tool === 'text';
      if (tool !== 'select') { selDraw = null; selPress = null; }
      cv.skipTargetFind = !(move || text);
      for (const L of doc.layers) {
        L.obj.selectable = move && !L.locked;
        L.obj.evented = move || (text && L.type === 'text');
        L.obj.hoverCursor = move ? 'move' : 'text';
      }
      if (cropObj) { cropObj.selectable = cropObj.evented = true; }
      const A = activeLayer();
      if (move && A && A.obj.visible && !A.locked) { if (cv.getActiveObject() !== A.obj) cv.setActiveObject(A.obj); }
      else if (!cropObj) cv.discardActiveObject();
      cv.defaultCursor = { brush: 'crosshair', eraser: 'crosshair', cut: 'crosshair', select: 'crosshair', hand: 'grab', text: 'text' }[tool] || 'default';
      cv.requestRenderAll();
    }
    function setTool(t){
      if (!['move', 'brush', 'eraser', 'crop', 'text', 'hand', 'cut'].concat(PC.PRO_SEL ? ['select'] : []).includes(t)) return;
      if (t === 'cut' && !PCut) { toast('«Убрать фон» не загрузился — обнови страницу', 'warn'); return; }
      if (tool === 'crop' && t !== 'crop') cropCancel();
      if (tool === 'cut' && t !== 'cut') cutCommit();   // ушли из «Фона» — сделанное применяется (одно «↶» вернёт)
      tool = t; hover = null;
      if (t === 'crop') cropStart(cropAspect);
      if (t === 'cut') { try { cutBegin(cutLayer()); } catch (e) { toast(e.message, 'warn'); } }
      syncTool(); emit('tool', t);
    }
    // Выровнять слой по холсту (по его рамке на холсте, с учётом поворота): left/hcenter/right/top/vcenter/bottom → аргументы команды layer
    function alignArgs(L, how){
      const o = L.obj, b = o.getBoundingRect(), a = { layer: L.id };
      if (how === 'left') a.x = o.left - b.left; else if (how === 'right') a.x = o.left + (doc.w - b.left - b.width); else if (how === 'hcenter') a.x = o.left + (doc.w / 2 - b.left - b.width / 2);
      else if (how === 'top') a.y = o.top - b.top; else if (how === 'bottom') a.y = o.top + (doc.h - b.top - b.height); else if (how === 'vcenter') a.y = o.top + (doc.h / 2 - b.top - b.height / 2);
      if (a.x != null) a.x = Math.round(a.x * 100) / 100; if (a.y != null) a.y = Math.round(a.y * 100) / 100;
      return a;
    }
    function select(id){
      const L = layerById(id); if (!L) return false;
      doc.active = L.id; syncTool(); emit('active', L.id); emit('layers'); return true;
    }
    cv.on('selection:created', e => onSel(e)); cv.on('selection:updated', e => onSel(e));
    function onSel(e){ const o = (e.selected || [])[0]; if (o && o.d37id && o.d37id !== doc.active) { doc.active = o.d37id; emit('active', o.d37id); emit('layers'); } }
    // Перетащили / повернули / растянули рукой — один шаг истории
    cv.on('object:modified', e => {
      snapEnd();
      const o = e.target, L = o && o.d37id && layerById(o.d37id);
      if (!L || !e.transform || !e.transform.original) return;
      const orig = e.transform.original, before = snapL(L);
      for (const k of ['left', 'top', 'angle', 'scaleX', 'scaleY', 'flipX', 'flipY', 'skewX', 'skewY']) if (orig[k] !== undefined) before.p[k] = orig[k];
      const after = snapL(L);
      push({ label: 'Перемещение', bytes: 512, undo(){ applySnap(L, before); }, redo(){ applySnap(L, after); } });
      L.rev++; emit('layers');
    });
    cv.on('text:changed', e => { const L = e.target && layerById(e.target.d37id); if (L) { L.name = 'Т: ' + String(L.obj.text).slice(0, 18); emit('layers'); } });
    // Правка надписи прямо на холсте (компьютер): весь ввод — один шаг
    let textBefore = null;
    cv.on('text:editing:entered', e => { const L = layerById(e.target.d37id); textBefore = L ? snapL(L) : null; });
    cv.on('text:editing:exited', e => {
      const L = layerById(e.target.d37id); if (!L || !textBefore) return;
      const before = textBefore, after = snapL(L); textBefore = null;
      if (JSON.stringify(before) !== JSON.stringify(after)) push({ label: 'Текст', bytes: 512, undo(){ applySnap(L, before); }, redo(){ applySnap(L, after); } });
    });

    // ── обрезка рамкой ──
    function cropStart(aspect){
      cropCancel();
      cropAspect = aspect || '';
      const r = (cropAspect && PC.aspectRect(doc.w, doc.h, cropAspect)) || { x: 0, y: 0, w: doc.w, h: doc.h };
      cropObj = new F.Rect({ left: r.x + r.w / 2, top: r.y + r.h / 2, width: r.w, height: r.h, originX: 'center', originY: 'center',
        fill: 'rgba(0,0,0,0)', stroke: '#ffffff', strokeWidth: 2, strokeUniform: true, strokeDashArray: [8, 6], objectCaching: false,
        lockRotation: true, lockScalingFlip: true, hasBorders: false });
      styleObj(cropObj); cropObj.setControlsVisibility({ mtr: false });
      cropObj.d37ui = true;
      cv.add(cropObj); cv.setActiveObject(cropObj); cv.requestRenderAll();
      emit('crop', cropRect());
    }
    function cropCancel(){ if (!cropObj) return; cv.remove(cropObj); cropObj = null; cv.requestRenderAll(); emit('crop', null); }
    function cropRect(){
      if (!cropObj) return null;
      const w = cropObj.width * cropObj.scaleX, h = cropObj.height * cropObj.scaleY;
      return { x: Math.round(cropObj.left - w / 2), y: Math.round(cropObj.top - h / 2), w: Math.round(w), h: Math.round(h) };
    }
    cv.on('object:scaling', e => {
      const o = e.target; if (o !== cropObj) return;
      let w = Math.max(8, o.width * o.scaleX), h = Math.max(8, o.height * o.scaleY);
      const m = /^(\d+):(\d+)$/.exec(cropAspect);
      if (m) { const r = (+m[1]) / (+m[2]); if (Math.abs(w / h - r) > 0.001) h = w / r; }
      o.set({ width: w, height: h, scaleX: 1, scaleY: 1 }); o.setCoords();
      emit('crop', cropRect());
    });
    cv.on('object:moving', e => { if (e.target === cropObj) emit('crop', cropRect()); });
    function setCropAspect(a){ cropAspect = a || ''; if (tool === 'crop') cropStart(cropAspect); }


    // ═══ ⬚ Выделение (PRO_SEL): маска документа (≤ 2048 px на телефоне, 4096 на ПК) — белое с прозрачностью; на экране всё вне
    //     выделения затемнено (sel.tint, одна картинка — рисуется видеокартой) + пунктир фигуры. Кисть, ластик, заливка, «Стереть»,
    //     «В новый слой» берут маску в пикселях слоя (с его сдвигом, масштабом и поворотом). В историю не пишется (как пиксели — да). ═══
    const SEL_MAX = phone ? 2048 : 4096;
    let sel = null, selDraw = null, selPress = null, wandS = null;
    const selOpts = { shape: 'rect', mode: 'new', feather: 0, tol: 32 };
    function selCanvas(){
      const k = Math.min(1, SEL_MAX / Math.max(doc.w, doc.h)), w = Math.max(1, Math.round(doc.w * k)), h = Math.max(1, Math.round(doc.h * k));
      if (!sel || sel.c.width !== w || sel.c.height !== h) { selFree(true); sel = { c: canvasOf(w, h), tint: canvasOf(w, h), k: w / doc.w, box: null, shape: null, n: 0 }; }
      return sel;
    }
    function selFree(quiet){ if (!sel) return; const s = sel; sel = null; s.c.width = s.c.height = 0; s.tint.width = s.tint.height = 0; if (!quiet) { cv.requestRenderAll(); emit('sel', null); } }
    // фигура → временная маска (размер маски); растушёвка — размытием (ctx.filter; нет его — уменьшить и растянуть)
    function shapeMask(a){
      const S = selCanvas(), t = canvasOf(S.c.width, S.c.height), g = t.getContext('2d');
      g.fillStyle = '#fff'; g.setTransform(S.k, 0, 0, S.k, 0, 0);
      if (a.shape === 'rect') g.fillRect(a.x, a.y, a.w, a.h);
      else if (a.shape === 'ellipse') { g.beginPath(); g.ellipse(a.x + a.w / 2, a.y + a.h / 2, Math.max(0.5, a.w / 2), Math.max(0.5, a.h / 2), 0, 0, Math.PI * 2); g.fill(); }
      else if (a.shape === 'lasso') { g.beginPath(); a.points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); }
      else if (a.shape === 'all') g.fillRect(0, 0, doc.w, doc.h);
      else if (a.shape === 'wand') { g.setTransform(1, 0, 0, 1, 0, 0); if (!wandMask(a, g, S)) { t.width = t.height = 0; return null; } }
      const f = (a.feather || 0) * S.k;
      if (f >= 0.5) {
        const t2 = canvasOf(t.width, t.height), g2 = t2.getContext('2d');
        if ('filter' in g2) { g2.filter = `blur(${Math.min(100, f / 2).toFixed(1)}px)`; g2.drawImage(t, 0, 0); g2.filter = 'none'; }
        else { const q = Math.max(1, Math.round(f)), sm = canvasOf(Math.max(1, t.width / q | 0), Math.max(1, t.height / q | 0)); sm.getContext('2d').drawImage(t, 0, 0, sm.width, sm.height); g2.imageSmoothingQuality = 'high'; g2.drawImage(sm, 0, 0, t2.width, t2.height); sm.width = sm.height = 0; }
        t.width = t.height = 0; return t2;
      }
      return t;
    }
    // 🪄 палочка: соседние пиксели того же цвета от точки (D37PhotoCut.fill — с остановкой на краях предмета) на копии слоя ≤ 1024 px
    function wandMask(a, g, S){
      const L = activeLayer() && activeLayer().type === 'raster' ? activeLayer() : cutLayer();
      if (!PCut) throw userErr('Палочка не загрузилась — обнови страницу');
      if (!wandS || wandS.L !== L || wandS.rev !== L.pxRev || L.dead) {
        const k = Math.min(1, CUT_MAX / Math.max(L.canvas.width, L.canvas.height)), w = Math.max(1, Math.round(L.canvas.width * k)), h = Math.max(1, Math.round(L.canvas.height * k));
        const c = canvasOf(w, h), cg = c.getContext('2d', { willReadFrequently: true }); cg.imageSmoothingQuality = 'high'; cg.drawImage(L.canvas, 0, 0, w, h);
        wandS = { L, rev: L.pxRev, k: w / L.canvas.width, S: PCut.create(new Uint8Array(cg.getImageData(0, 0, w, h).data.buffer), w, h) };
        c.width = c.height = 0;
      }
      const W = wandS, m = L.obj.calcTransformMatrix(), p = toLayerPx(L, a.x, a.y, F.util.invertTransform(m));
      if (p.x < 0 || p.y < 0 || p.x >= L.canvas.width || p.y >= L.canvas.height) return false;
      PCut.reset(W.S);
      const r = PCut.fill(W.S, p.x * W.k, p.y * W.k, a.tolerance || selOpts.tol, 1); if (!r.n) return false;
      const sw = W.S.w, sh = W.S.h, img = new ImageData(sw, sh), d = img.data, lab = W.S.lab;
      for (let i = 0, j = 3; i < lab.length; i++, j += 4) if (lab[i]) { d[j - 3] = d[j - 2] = d[j - 1] = 255; d[j] = 255; }
      // +1 пиксель по краям — копия крайних (иначе сглаживание при растяжении даёт полупрозрачную кайму по краю слоя)
      const mc = canvasOf(sw + 2, sh + 2), mg = mc.getContext('2d'); mg.putImageData(img, 1, 1);
      mg.drawImage(mc, 1, 1, sw, 1, 1, 0, sw, 1); mg.drawImage(mc, 1, sh, sw, 1, 1, sh + 1, sw, 1); mg.drawImage(mc, 1, 0, 1, sh + 2, 0, 0, 1, sh + 2); mg.drawImage(mc, sw, 0, 1, sh + 2, sw + 1, 0, 1, sh + 2);
      // пиксели копии → пиксели слоя → документ → маска
      const T = F.util.multiplyTransformMatrices([S.k, 0, 0, S.k, 0, 0], F.util.multiplyTransformMatrices(m, [1 / W.k, 0, 0, 1 / W.k, -L.canvas.width / 2 - 1 / W.k, -L.canvas.height / 2 - 1 / W.k]));
      g.save(); g.setTransform(T[0], T[1], T[2], T[3], T[4], T[5]); g.imageSmoothingEnabled = true; g.drawImage(mc, 0, 0); g.restore();
      mc.width = mc.height = 0;
      return true;
    }
    // маска поменялась: рамка выделения (точно, по пикселям маски) и затемнение вокруг; пусто — выделения нет
    function selRefresh(){
      const S = sel, w = S.c.width, h = S.c.height;
      const d = S.c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0, j = 3; y < h; y++) { let any = false; for (let x = 0; x < w; x++, j += 4) if (d[j] > 8) { any = true; if (x < x0) x0 = x; if (x > x1) x1 = x; } if (any) { if (y < y0) y0 = y; y1 = y; } }
      if (x1 < 0) { selFree(); return null; }
      S.box = { x: Math.max(0, Math.floor(x0 / S.k)), y: Math.max(0, Math.floor(y0 / S.k)), w: 0, h: 0 };
      S.box.w = Math.min(doc.w, Math.ceil((x1 + 1) / S.k)) - S.box.x; S.box.h = Math.min(doc.h, Math.ceil((y1 + 1) / S.k)) - S.box.y;
      const tg = S.tint.getContext('2d'); tg.globalCompositeOperation = 'source-over'; tg.clearRect(0, 0, w, h);
      tg.fillStyle = 'rgba(6,6,14,0.52)'; tg.fillRect(0, 0, w, h); tg.globalCompositeOperation = 'destination-out'; tg.drawImage(S.c, 0, 0); tg.globalCompositeOperation = 'source-over';
      S.n++; cv.requestRenderAll(); emit('sel', selState());
      return S.box;
    }
    function selectionCmd(a){
      const mode = a.mode || 'new';
      if (a.shape === 'none') { selFree(); return { on: false }; }
      if (a.shape === 'invert') {
        const S = selCanvas(), t = canvasOf(S.c.width, S.c.height), g = t.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, t.width, t.height); g.globalCompositeOperation = 'destination-out'; g.drawImage(S.c, 0, 0);
        const sg = S.c.getContext('2d'); sg.clearRect(0, 0, t.width, t.height); sg.drawImage(t, 0, 0); t.width = t.height = 0; S.shape = null;
        const b = selRefresh(); return b ? { on: true, box: b } : { on: false };
      }
      if ((a.shape === 'rect' || a.shape === 'ellipse') && (Math.abs(a.w) < 1 || Math.abs(a.h) < 1)) throw userErr('Пустая рамка выделения');
      if ((a.shape === 'rect' || a.shape === 'ellipse') && (a.w < 0 || a.h < 0)) a = Object.assign({}, a, { x: Math.min(a.x, a.x + a.w), y: Math.min(a.y, a.y + a.h), w: Math.abs(a.w), h: Math.abs(a.h) });
      const had = !!sel, t = shapeMask(a);
      if (!t) { if (!had) selFree(true); throw userErr('Палочка: тут нечего выделить (точка вне слоя-картинки)'); }
      const S = sel, g = S.c.getContext('2d');
      if (mode === 'new' || !had) g.clearRect(0, 0, S.c.width, S.c.height);
      g.globalCompositeOperation = mode === 'subtract' ? 'destination-out' : 'source-over'; g.drawImage(t, 0, 0); g.globalCompositeOperation = 'source-over';
      t.width = t.height = 0;
      S.shape = (mode === 'new' || !had) && a.shape !== 'wand' && a.shape !== 'all' && !(a.feather > 0) ? a : null;
      const b = selRefresh();
      return b ? { on: true, box: b } : { on: false };
    }
    const selState = () => ({ on: !!sel, box: sel && sel.box, shape: selOpts.shape, mode: selOpts.mode, feather: selOpts.feather, tol: selOpts.tol });
    // маска в пикселях слоя для рамки R слоя (с его сдвигом/масштабом/поворотом) → холст R.w×R.h
    function selLayerT(L){   // пиксели маски → пиксели слоя
      const D = F.util.multiplyTransformMatrices(L.obj.calcTransformMatrix(), [1, 0, 0, 1, -L.canvas.width / 2, -L.canvas.height / 2]);
      return F.util.multiplyTransformMatrices(F.util.invertTransform(D), [1 / sel.k, 0, 0, 1 / sel.k, 0, 0]);
    }
    function selInLayer(L, R){
      const c = canvasOf(R.w, R.h), g = c.getContext('2d'), Q = selLayerT(L);
      g.setTransform(Q[0], Q[1], Q[2], Q[3], Q[4] - R.x, Q[5] - R.y); g.imageSmoothingEnabled = true; g.drawImage(sel.c, 0, 0);
      return c;
    }
    function selLayerRect(L){   // рамка выделения → рамка в пикселях слоя (в пределах слоя) или null
      const b = sel.box, Di = F.util.invertTransform(F.util.multiplyTransformMatrices(L.obj.calcTransformMatrix(), [1, 0, 0, 1, -L.canvas.width / 2, -L.canvas.height / 2]));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) { const p = F.util.transformPoint(new F.Point(x, y), Di); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      x0 = Math.max(0, Math.floor(x0) - 1); y0 = Math.max(0, Math.floor(y0) - 1); x1 = Math.min(L.canvas.width, Math.ceil(x1) + 1); y1 = Math.min(L.canvas.height, Math.ceil(y1) + 1);
      return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
    }
    const needSel = () => { if (!sel) throw userErr('Сначала выдели область (⬚ Выделить)'); };
    // выделенное на слое: 'clear' — стереть, цвет — залить; один шаг истории (куски 256×256, как у кисти)
    function selPaint(L, color, label){
      needSel();
      const R = selLayerRect(L); if (!R) throw userErr('Выделение не попадает на этот слой');
      const st = strokeBegin(L, { size: 1, hardness: 100, opacity: 100, color: color || '#000' });
      saveTiles(st, R.x, R.y, R.x + R.w, R.y + R.h);
      const m = selInLayer(L, R), g = L.canvas.getContext('2d');
      if (!color) { g.save(); g.globalCompositeOperation = 'destination-out'; g.drawImage(m, R.x, R.y); g.restore(); }
      else { const mg = m.getContext('2d'); mg.globalCompositeOperation = 'source-in'; mg.fillStyle = color; mg.fillRect(0, 0, R.w, R.h); g.drawImage(m, R.x, R.y); }
      m.width = m.height = 0;
      st.any = true; st.box = { x0: R.x, y0: R.y, x1: R.x + R.w, y1: R.y + R.h };
      strokeEnd(st, label);
      return { layer: L.id };
    }
    function selCopy(L){
      needSel();
      if (L.type !== 'raster') throw userErr('Выделенное копируется со слоя-картинки — выбери фото');
      const R = selLayerRect(L); if (!R) throw userErr('Выделение не попадает на этот слой');
      canHold(R.w * R.h);
      const c = canvasOf(R.w, R.h), g = c.getContext('2d'), m = selInLayer(L, R);
      g.drawImage(L.canvas, R.x, R.y, R.w, R.h, 0, 0, R.w, R.h); g.globalCompositeOperation = 'destination-in'; g.drawImage(m, 0, 0); m.width = m.height = 0;
      const o = L.obj, ctr = F.util.transformPoint(new F.Point(R.x + R.w / 2 - L.canvas.width / 2, R.y + R.h / 2 - L.canvas.height / 2), o.calcTransformMatrix());
      const N = mkRaster(c, { name: 'Из выделения', x: ctr.x, y: ctr.y });
      N.obj.set({ angle: o.angle, scaleX: o.scaleX, scaleY: o.scaleY, flipX: o.flipX, flipY: o.flipY }); N.obj.setCoords();
      addLayer(N, 'Слой из выделения', doc.layers.indexOf(L) + 1);
      return { layer: N.id };
    }
    function selCrop(){
      needSel();
      const b = sel.box, r = crop({ x: b.x, y: b.y, w: b.w, h: b.h });
      selFree(); return r;
    }

    // ═══ Кисть и ластик (растр, отмена кусками 256×256 — копия на видеокарте) ═══
    let stroke = null;
    const stampCache = { key: '', c: null };
    function stampOf(d, hardness, color){
      const key = d + '|' + hardness + '|' + color;
      if (stampCache.key === key) return stampCache.c;
      const s = Math.max(1, Math.ceil(d)) + 2, c = canvasOf(s, s), g = c.getContext('2d'), r = d / 2, m = s / 2;
      const h = clamp(hardness / 100, 0, 1);
      if (h >= 0.99 || d < 3) { g.fillStyle = color; g.beginPath(); g.arc(m, m, Math.max(0.5, r), 0, Math.PI * 2); g.fill(); }
      else {
        const grd = g.createRadialGradient(m, m, r * h, m, m, r), c0 = color.slice(0, 7);
        grd.addColorStop(0, c0); grd.addColorStop(1, c0 + '00');
        g.fillStyle = grd; g.beginPath(); g.arc(m, m, r, 0, Math.PI * 2); g.fill();
      }
      stampCache.key = key; stampCache.c = c;
      return c;
    }
    // Точка документа → пиксель слоя (у слоя свой сдвиг, масштаб, поворот, отражение)
    function toLayerPx(L, x, y, inv){
      const p = F.util.transformPoint(new F.Point(x, y), inv);
      return { x: p.x + L.canvas.width / 2, y: p.y + L.canvas.height / 2 };
    }
    function strokeBegin(L, o){
      if (L.type !== 'raster') throw userErr('Кисть рисует на слое-картинке. Выбери слой-картинку или создай новый слой');
      if (!L.obj.visible) throw userErr('Слой скрыт — включи его, чтобы рисовать');
      const m = L.obj.calcTransformMatrix(), inv = F.util.invertTransform(m);
      const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;   // масштаб слоя
      const size = Math.max(1, o.size / k), hard = o.hardness, op = clamp(o.opacity / 100, 0.01, 1);
      const step = Math.max(0.5, size * 0.12), n = Math.max(1, size / step);
      const flow = 1 - Math.pow(1 - op, 1 / n);
      const color = o.erase ? '#000000' : (PC.color(o.color) || '#000000').slice(0, 7);
      // слой с коррекциями: на экране — уменьшенная копия с фильтрами; пока ведём кистью, рисуем и на ней (сразу видно)
      const filtered = L.filt && L.obj._element === L.filt ? L.filt : null;
      return { L, inv, size, step, flow, erase: !!o.erase, stamp: stampOf(size, hard, color), ctx: L.canvas.getContext('2d'), clip: sel ? selLayerT(L) : null,
        fctx: filtered ? filtered.getContext('2d') : null, fk: filtered ? filtered.width / L.canvas.width : 1,
        tiles: new Map(), last: null, dist: 0, any: false, box: null };
    }
    function saveTiles(st, x0, y0, x1, y1){
      const cw = st.L.canvas.width, ch = st.L.canvas.height;
      const tx0 = Math.max(0, Math.floor(x0 / TILE)), ty0 = Math.max(0, Math.floor(y0 / TILE));
      const tx1 = Math.min(Math.ceil(cw / TILE) - 1, Math.floor(x1 / TILE)), ty1 = Math.min(Math.ceil(ch / TILE) - 1, Math.floor(y1 / TILE));
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
        const key = ty * 4096 + tx; if (st.tiles.has(key)) continue;
        const x = tx * TILE, y = ty * TILE, w = Math.min(TILE, cw - x), h = Math.min(TILE, ch - y);
        const t = canvasOf(w, h); t.getContext('2d').drawImage(st.L.canvas, x, y, w, h, 0, 0, w, h);
        st.tiles.set(key, { x, y, w, h, c: t });
      }
    }
    let clipC = null;
    function dab(st, x, y){
      let s = st.stamp; const hw = s.width / 2;
      saveTiles(st, x - hw, y - hw, x + hw, y + hw);
      if (st.clip && sel) {   // выделение: отпечаток кисти — только внутри маски (без новых холстов в каждом отпечатке)
        if (!clipC || clipC.width < s.width || clipC.height < s.height) { if (clipC) clipC.width = clipC.height = 0; clipC = canvasOf(s.width, s.height); }
        const cg = clipC.getContext('2d'), Q = st.clip;
        cg.setTransform(1, 0, 0, 1, 0, 0); cg.globalCompositeOperation = 'copy'; cg.drawImage(s, 0, 0);
        if (clipC.width > s.width || clipC.height > s.height) { cg.globalCompositeOperation = 'source-over'; cg.clearRect(s.width, 0, clipC.width, clipC.height); cg.clearRect(0, s.height, clipC.width, clipC.height); }
        cg.globalCompositeOperation = 'destination-in'; cg.setTransform(Q[0], Q[1], Q[2], Q[3], Q[4] - (x - hw), Q[5] - (y - hw)); cg.drawImage(sel.c, 0, 0);
        cg.setTransform(1, 0, 0, 1, 0, 0); cg.globalCompositeOperation = 'source-over';
        s = clipC;
      }
      const g = st.ctx;
      g.save(); g.globalAlpha = st.flow; g.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over'; g.drawImage(s, x - hw, y - hw); g.restore();
      if (st.fctx) { const f = st.fctx, k = st.fk; f.save(); f.globalAlpha = st.flow; f.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over'; f.drawImage(s, (x - hw) * k, (y - hw) * k, s.width * k, s.height * k); f.restore(); }
      const b = st.box;
      if (!b) st.box = { x0: x - hw, y0: y - hw, x1: x + hw, y1: y + hw };
      else { if (x - hw < b.x0) b.x0 = x - hw; if (y - hw < b.y0) b.y0 = y - hw; if (x + hw > b.x1) b.x1 = x + hw; if (y + hw > b.y1) b.y1 = y + hw; }
      st.any = true;
    }
    const boxRect = b => b ? { x: Math.floor(b.x0), y: Math.floor(b.y0), w: Math.ceil(b.x1 - b.x0) + 1, h: Math.ceil(b.y1 - b.y0) + 1 } : null;
    function tilesRect(tiles){
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const t of tiles.values()) { x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x + t.w); y1 = Math.max(y1, t.y + t.h); }
      return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
    }
    function strokeTo(st, dx, dy){   // dx, dy — точка документа
      const p = toLayerPx(st.L, dx, dy, st.inv);
      if (!st.last) { dab(st, p.x, p.y); st.last = p; return; }
      const ddx = p.x - st.last.x, ddy = p.y - st.last.y, d = Math.hypot(ddx, ddy);
      if (d < st.step) return;
      const n = Math.floor(d / st.step);
      for (let i = 1; i <= n; i++) dab(st, st.last.x + ddx * i / n, st.last.y + ddy * i / n);
      st.last = p;
    }
    function strokeShow(st){ st.L.obj.dirty = true; cv.requestRenderAll(); }
    function swapTiles(L, tiles){
      const g = L.canvas.getContext('2d');
      for (const t of tiles.values()) {
        const cur = canvasOf(t.w, t.h); cur.getContext('2d').drawImage(L.canvas, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h);
        g.clearRect(t.x, t.y, t.w, t.h); g.drawImage(t.c, t.x, t.y);
        t.c.width = t.c.height = 0; t.c = cur;
      }
      pixelsChanged(L, tilesRect(tiles));
    }
    function strokeEnd(st, label){
      if (!st || !st.any) return false;
      const L = st.L, tiles = st.tiles;
      let bytes = 0; for (const t of tiles.values()) bytes += t.w * t.h * 8;   // ×2: холст куска — и страница, и видеокарта
      push({ label: label || (st.erase ? 'Ластик' : 'Кисть'), bytes, undo(){ swapTiles(L, tiles); }, redo(){ swapTiles(L, tiles); },
        free(){ for (const t of tiles.values()) { t.c.width = t.c.height = 0; } } });
      L.rev++;
      pixelsChanged(L, boxRect(st.box) || tilesRect(tiles));
      emit('layers');
      return true;
    }
    function strokeCancel(st){ if (!st) return; if (st.any) { swapTiles(st.L, st.tiles); for (const t of st.tiles.values()) t.c.width = t.c.height = 0; } }

    // ═══ Ввод: инструменты, щипок двумя пальцами, колесо, рука ═══
    const pts = new Map(); let gest = null, pan = null, spaceDown = false, cutPress = null;
    // ✥ щипок по слою (PRO_MOVE, телефон): первый палец взял слой, второй — размер и поворот этого слоя, а не вида; lgTail — после
    // щипка оставшийся палец ничего не делает, пока не отпустят все
    let lg = null, lgTail = false;
    const local = e => { const r = cv.upperCanvasEl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const scene = p => { const v = cv.viewportTransform; return { x: (p.x - v[4]) / v[0], y: (p.y - v[5]) / v[3] }; };
    let downSnap = null;
    function onDown(e){
      if (disposed || paused) return;
      pts.set(e.pointerId, local(e));
      if (pts.size === 2) {   // второй палец — щипок/сдвиг; начатое одним пальцем отменяем
        if (stroke) { strokeCancel(stroke); stroke = null; }
        cutPress = null; if (cut && cut.stroke) cutStrokeCancel();
        if (selDraw || selPress) { selDraw = null; selPress = null; cv.requestRenderAll(); }
        const [a, b] = [...pts.values()];
        const T = cv._currentTransform;
        if (PC.PRO_MOVE && tool === 'move' && downSnap && downSnap.L && !downSnap.L.locked && T && T.target === downSnap.L.obj) {
          const o = downSnap.L.obj;
          cv._currentTransform = null; snapEnd();
          lg = { L: downSnap.L, s: downSnap.s, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, a: Math.atan2(b.y - a.y, b.x - a.x), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2,
            sx: o.scaleX, sy: o.scaleY, ang: o.angle || 0, left: o.left, top: o.top };
          downSnap = null; gest = null;
          e.stopImmediatePropagation(); e.preventDefault();
          return;
        }
        if (downSnap && downSnap.L && cv._currentTransform) { applySnap(downSnap.L, downSnap.s); cv._currentTransform = null; }
        downSnap = null;
        gest = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z: cv.getZoom(), v: cv.viewportTransform.slice() };
        e.stopImmediatePropagation(); e.preventDefault();
        return;
      }
      if (pts.size > 2) { e.stopImmediatePropagation(); return; }
      const p = local(e);
      if (e.button === 1 || tool === 'hand' || spaceDown) {   // средняя кнопка, «рука», пробел — сдвиг
        pan = { x: p.x, y: p.y }; e.stopImmediatePropagation(); e.preventDefault(); return;
      }
      if (e.button && e.button !== 0) return;
      if (tool === 'brush' || tool === 'eraser') {
        e.stopImmediatePropagation(); e.preventDefault();
        const L = activeLayer();
        try { stroke = strokeBegin(L ? L : resolveLayer('active'), { size: brush.size, hardness: brush.hardness, opacity: brush.opacity, color: brush.color, erase: tool === 'eraser' }); }
        catch (er) { stroke = null; toast(er.message, 'warn'); return; }
        const s = scene(p); strokeTo(stroke, s.x, s.y); strokeShow(stroke);
        return;
      }
      if (tool === 'cut') {   // «Фон»: нажатие — убрать фон отсюда (повёл пальцем — сдвиг вида); кисти — стереть / вернуть
        e.stopImmediatePropagation(); e.preventDefault();
        if (!cut) { try { cutBegin(cutLayer()); } catch (er) { toast(er.message, 'warn'); return; } }
        if (cutOpts.mode === 'pick') cutPress = { x: p.x, y: p.y };
        else { const s = scene(p); cutStrokeBegin(s.x, s.y); }
        return;
      }
      if (tool === 'select') {   // ⬚ рамка / овал / лассо — ведёшь пальцем; палочка — нажатие (повёл дальше 10 px — сдвиг вида)
        e.stopImmediatePropagation(); e.preventDefault();
        const s = scene(p);
        selMods = e.shiftKey ? 'add' : e.altKey ? 'subtract' : '';
        if (selOpts.shape === 'wand') selPress = { x: p.x, y: p.y };
        else selDraw = { t: selOpts.shape, x0: s.x, y0: s.y, x1: s.x, y1: s.y, pts: [s.x, s.y], sx: p.x, sy: p.y };
        return;
      }
      if (tool === 'text') {
        const t = cv.findTarget(e);
        if (t && t.d37id) { select(t.d37id); emit('textEdit', t.d37id); e.stopImmediatePropagation(); return; }
        const s = scene(p);
        e.stopImmediatePropagation(); e.preventDefault();
        exec('text', { text: 'Текст', x: Math.round(s.x), y: Math.round(s.y) }).then(r => { if (r.ok) emit('textEdit', r.result.layer); });
        return;
      }
      if (tool === 'move') { const A = activeLayer(); downSnap = A ? { L: A, s: snapL(A) } : null; }
    }
    function onMove(e){
      if (disposed || paused) return;
      if (pts.has(e.pointerId)) pts.set(e.pointerId, local(e));
      if (lg && pts.size >= 2) { lgMove(); e.stopImmediatePropagation(); e.preventDefault(); return; }
      if (lgTail && pts.has(e.pointerId)) { e.stopImmediatePropagation(); e.preventDefault(); return; }
      if (gest && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const fitZ = Math.min(cv.getWidth() / doc.w, cv.getHeight() / doc.h);
        const z = clamp(gest.z * d / gest.d, Math.max(0.01, fitZ * 0.2), 32), k = z / gest.z;
        const v = gest.v.slice(); v[0] = v[3] = z;
        v[4] = c.x - (gest.c.x - gest.v[4]) * k; v[5] = c.y - (gest.c.y - gest.v[5]) * k;
        cv.setViewportTransform(v); fitted = false; cv.requestRenderAll(); emit('zoom', z);
        e.stopImmediatePropagation(); e.preventDefault(); return;
      }
      if (selPress && pts.has(e.pointerId)) { const p = local(e); if (Math.hypot(p.x - selPress.x, p.y - selPress.y) > 10) { pan = { x: selPress.x, y: selPress.y }; selPress = null; } else { e.stopImmediatePropagation(); return; } }
      if (selDraw && pts.has(e.pointerId)) {
        const s = scene(local(e)); selDraw.x1 = s.x; selDraw.y1 = s.y;
        if (selDraw.t === 'lasso') { const P = selDraw.pts, n = P.length, z = cv.getZoom() || 1; if (n < 4000 && Math.hypot(s.x - P[n - 2], s.y - P[n - 1]) * z > 3) P.push(s.x, s.y); }
        cv.requestRenderAll(); e.stopImmediatePropagation(); return;
      }
      if (cutPress && pts.has(e.pointerId)) {   // палец поехал дальше 10 px — это сдвиг вида, а не нажатие
        const p = local(e);
        if (Math.hypot(p.x - cutPress.x, p.y - cutPress.y) > 10) { pan = { x: cutPress.x, y: cutPress.y }; cutPress = null; }
        else { e.stopImmediatePropagation(); return; }
      }
      if (pan && pts.has(e.pointerId)) { const p = local(e); panBy(p.x - pan.x, p.y - pan.y); pan = p; e.stopImmediatePropagation(); return; }
      if (cut && cut.stroke && pts.has(e.pointerId)) {
        const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
        if (evs && evs.length) for (let i = 0; i < evs.length; i++) { const s = scene(local(evs[i])); cutStrokeTo(s.x, s.y); }
        else { const s = scene(local(e)); cutStrokeTo(s.x, s.y); }
        e.stopImmediatePropagation(); return;
      }
      if (stroke && pts.has(e.pointerId)) {
        const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
        for (const ce of (evs && evs.length ? evs : [e])) { const s = scene(local(ce)); strokeTo(stroke, s.x, s.y); }
        strokeShow(stroke);
        e.stopImmediatePropagation(); return;
      }
      if ((tool === 'brush' || tool === 'eraser' || (tool === 'cut' && cutOpts.mode !== 'pick')) && e.pointerType === 'mouse') { hover = local(e); cv.requestRenderAll(); }
    }
    // Отпускание всегда доходит до fabric (иначе он «думает», что палец ещё на экране)
    // ⬚ отпустил палец: маленькое движение — снять выделение (как щелчок в Фотошопе); иначе фигура — командой selection
    let selMods = '';
    function selFinish(d, p){
      const mode = selMods || selOpts.mode, f = selOpts.feather, r2 = v => Math.round(v * 10) / 10;
      cv.requestRenderAll();
      if (Math.hypot(p.x - d.sx, p.y - d.sy) < 6) { if (mode === 'new' && sel) exec('selection', { shape: 'none' }); return; }
      let a;
      if (d.t === 'lasso') {
        const P = d.pts, pts = []; const step = Math.max(1, Math.ceil(P.length / 2 / 2000));
        for (let i = 0; i < P.length; i += 2 * step) pts.push([r2(P[i]), r2(P[i + 1])]);
        if (pts.length < 3) return;
        a = { shape: 'lasso', points: pts };
      } else a = { shape: d.t, x: r2(Math.min(d.x0, d.x1)), y: r2(Math.min(d.y0, d.y1)), w: r2(Math.abs(d.x1 - d.x0)), h: r2(Math.abs(d.y1 - d.y0)) };
      exec('selection', Object.assign(a, { mode }, f ? { feather: f } : {})).then(r => { if (!r.ok) toast(r.error, 'info'); });
    }
    // слой за двумя пальцами: размер — от расстояния, поворот — от угла (липнет к 0/90/180/270 в пределах 4°), сдвиг — за серединой
    function lgMove(){
      const it = pts.values(), a = it.next().value, b = it.next().value, o = lg.L.obj, z = cv.getZoom() || 1;
      const k = Math.max(0.02, (Math.hypot(a.x - b.x, a.y - b.y) || 1) / lg.d);
      let ang = lg.ang + (Math.atan2(b.y - a.y, b.x - a.x) - lg.a) * 180 / Math.PI;
      const n = Math.round(ang / 90) * 90; if (Math.abs(ang - n) < 4) ang = n;
      o.set({ scaleX: lg.sx * k, scaleY: lg.sy * k, angle: ang, left: lg.left + ((a.x + b.x) / 2 - lg.cx) / z, top: lg.top + ((a.y + b.y) / 2 - lg.cy) / z });
      o.setCoords(); cv.requestRenderAll();
    }
    function lgEnd(){
      const g = lg; lg = null; lgTail = pts.size > 0;
      const after = snapL(g.L);
      if (JSON.stringify(after) !== JSON.stringify(g.s)) { push({ label: 'Трансформация', bytes: 512, undo(){ applySnap(g.L, g.s); }, redo(){ applySnap(g.L, after); } }); g.L.rev++; emit('layers'); }
    }
    function onUp(e){
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (lg) { if (pts.size < 2) lgEnd(); return; }   // отпускание — до fabric (перетаскивания у него уже нет)
      if (lgTail) { if (!pts.size) lgTail = false; return; }
      if (gest) { if (pts.size < 2) gest = null; return; }
      if (pan) { pan = null; return; }
      if (cutPress) { const s = scene(cutPress); cutPress = null; if (cut) cutTap(s.x, s.y); return; }
      if (selPress) { const s = scene(selPress); selPress = null; exec('selection', { shape: 'wand', x: Math.round(s.x), y: Math.round(s.y), mode: selMods || selOpts.mode, tolerance: selOpts.tol, feather: selOpts.feather }).then(r => { if (!r.ok) toast(r.error, 'info'); }); return; }
      if (selDraw) { const d = selDraw; selDraw = null; selFinish(d, local(e)); return; }
      if (cut && cut.stroke) { cutStrokeEnd(); return; }
      if (stroke) { const st = stroke; stroke = null; strokeEnd(st); }
      downSnap = null;
    }
    const upper = cv.upperCanvasEl;
    upper.style.touchAction = 'none';
    host.addEventListener('pointerdown', onDown, true);
    root.addEventListener('pointermove', onMove, true);
    root.addEventListener('pointerup', onUp, true);
    root.addEventListener('pointercancel', onUp, true);
    const onLeave = () => { hover = null; cv.requestRenderAll(); };
    upper.addEventListener('pointerleave', onLeave);
    cv.on('mouse:wheel', opt => {
      const e = opt.e; e.preventDefault(); e.stopPropagation();
      const p = local(e);
      if (e.ctrlKey || e.metaKey || !e.shiftKey) zoomAt(cv.getZoom() * Math.pow(0.999, e.deltaY), p.x, p.y);
      else panBy(-e.deltaY, 0);
    });

    // ═══ Команды: открыть, создать, обрезать, размер, поворот… (то, что делают и кнопки, и ИИ) ═══
    async function decode(blob, maxPixels){
      if (!blob || !/^image\//.test(blob.type || 'image/')) throw userErr('Это не картинка');
      const job = { blob, maxSide: B.maxSide, maxPixels: Math.max(1, Math.min(B.maxPixels, maxPixels || B.maxPixels)) };
      let r;
      try { r = await W.run('decode', job); }
      catch (e) {
        try { r = await W.local('decode', job); }
        catch (er) { throw userErr('Не получилось открыть картинку (формат не поддерживается или файл повреждён)'); }
      }
      const c = canvasOf(r.w, r.h); c.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close && r.bitmap.close();
      return { canvas: c, w0: r.w0, h0: r.h0, scaled: r.scaled };
    }
    function scaledNote(r){ if (r.scaled) toast(`Фото уменьшено до ${r.canvas.width}×${r.canvas.height} (было ${r.w0}×${r.h0}), чтобы на этом устройстве не тормозило и не вылетало`, 'warn'); }
    async function openBlob(blob, name){
      busy(true, 'Открываю фото…');
      try {
        const r = await decode(blob);
        scaledNote(r);
        const L = mkRaster(r.canvas, { name: 'Фон', x: r.canvas.width / 2, y: r.canvas.height / 2 }); L.locked = true;
        keepSrc(L, blob);
        replaceDoc('Открыть', () => { setDoc({ w: r.canvas.width, h: r.canvas.height, bg: null, name: cleanName(name), active: L.id, layers: [L] }); });
        fit(); baseSeq = hist.seq;   // только что открытое — ещё не «работа» (черновик не нужен)
        return { layer: L.id, w: doc.w, h: doc.h, scaled: r.scaled };
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }
    async function placeBlob(blob, a = {}){
      busy(true, 'Добавляю картинку…');
      try {
        const r = await decode(blob);
        canHold(r.canvas.width * r.canvas.height);
        scaledNote(r);
        let k = a.scale || Math.min(1, doc.w / r.canvas.width, doc.h / r.canvas.height);
        const L = mkRaster(r.canvas, { name: a.name || cleanName(a.fileName || 'Картинка'), x: a.x != null ? a.x : doc.w / 2, y: a.y != null ? a.y : doc.h / 2, scale: k });
        keepSrc(L, blob);
        addLayer(L, 'Добавить картинку');
        return { layer: L.id };
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }
    const cleanName = n => String(n || 'Без названия').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 60) || 'Без названия';
    function addLayer(L, label, index){
      const i = index == null ? doc.layers.length : index;
      attach(L, i); doc.active = L.id;
      push({ label, bytes: 1024, adds: L, undo(){ detach(L); }, redo(){ attach(L, i); doc.active = L.id; }, free(kind){ if (kind === 'redo') release(L); } });
      afterChange(); emit('active', L.id);
      return L;
    }
    function removeLayer(L, label){
      const i = detach(L);
      push({ label, bytes: rasterBytes([L]), undo(){ attach(L, i); doc.active = L.id; }, redo(){ detach(L); }, free(kind){ if (kind === 'drop') release(L); } });
      afterChange();
    }
    function newDoc(a){
      const w = clamp(a.w | 0, 16, B.maxSide), h = clamp(a.h | 0, 16, B.maxSide);
      const bg = a.bg === 'transparent' ? null : (PC.color(a.bg || '#ffffff') || '#ffffff');
      const c = canvasOf(w, h);
      if (bg) { const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h); }
      const L = mkRaster(c, { name: 'Фон', x: w / 2, y: h / 2 }); L.locked = true;
      replaceDoc('Новый документ', () => setDoc({ w, h, bg: null, name: cleanName(a.name || 'Без названия'), active: L.id, layers: [L] }));
      fit(); baseSeq = hist.seq;
      return { w, h, layer: L.id };
    }
    // Обрезка: документ = рамка, слои сдвигаются (пиксели не режутся — можно вернуть)
    function crop(a){
      let r = a.aspect ? PC.aspectRect(doc.w, doc.h, a.aspect) : { x: a.x || 0, y: a.y || 0, w: a.w, h: a.h };
      if (!r || r.w < 1 || r.h < 1) throw userErr('Пустая рамка обрезки');
      if (r.w > B.maxSide || r.h > B.maxSide) throw userErr(`Больше ${B.maxSide} пикселей по стороне этому устройству не по силам`);
      const before = { w: doc.w, h: doc.h }, after = { w: r.w, h: r.h }, dx = -r.x, dy = -r.y;
      const shift = (s, mx, my) => { doc.w = s.w; doc.h = s.h; for (const L of doc.layers) { L.obj.set({ left: L.obj.left + mx, top: L.obj.top + my }); L.obj.setCoords(); } };
      if (!dx && !dy && before.w === after.w && before.h === after.h) return { w: doc.w, h: doc.h };
      const layers = doc.layers.slice();
      shift(after, dx, dy);
      push({ label: 'Обрезка', bytes: 1024,
        undo(){ doc.w = before.w; doc.h = before.h; for (const L of layers) { L.obj.set({ left: L.obj.left - dx, top: L.obj.top - dy }); L.obj.setCoords(); } fit(); },
        redo(){ doc.w = after.w; doc.h = after.h; for (const L of layers) { L.obj.set({ left: L.obj.left + dx, top: L.obj.top + dy }); L.obj.setCoords(); } fit(); } });
      cropCancel(); if (tool === 'crop') { tool = 'move'; emit('tool', tool); }
      selFree();
      fit(); afterChange();
      return { w: doc.w, h: doc.h };
    }
    // Поворот всего изображения на 90/180/270 (без потерь: слои поворачиваются вокруг центра)
    function rotateImage(deg){
      deg = ((deg % 360) + 360) % 360; if (!deg) return { w: doc.w, h: doc.h };
      selFree();
      const op = d => {
        const W0 = doc.w, H0 = doc.h, swap = d === 90 || d === 270;
        for (const L of doc.layers) {
          const x = L.obj.left - W0 / 2, y = L.obj.top - H0 / 2;
          const [nx, ny] = d === 90 ? [-y, x] : d === 180 ? [-x, -y] : [y, -x];
          const W1 = swap ? H0 : W0, H1 = swap ? W0 : H0;
          L.obj.set({ left: nx + W1 / 2, top: ny + H1 / 2, angle: ((L.obj.angle || 0) + d) % 360 }); L.obj.setCoords();
        }
        if (swap) { doc.w = H0; doc.h = W0; }
      };
      op(deg);
      push({ label: 'Поворот', bytes: 1024, undo(){ op((360 - deg) % 360); fit(); }, redo(){ op(deg); fit(); } });
      fit(); afterChange();
      return { w: doc.w, h: doc.h };
    }
    function flipImage(axis){
      selFree();
      const op = () => {
        for (const L of doc.layers) {
          if (axis === 'h') L.obj.set({ left: doc.w - L.obj.left, flipX: !L.obj.flipX, angle: -(L.obj.angle || 0) });
          else L.obj.set({ top: doc.h - L.obj.top, flipY: !L.obj.flipY, angle: -(L.obj.angle || 0) });
          L.obj.setCoords();
        }
      };
      op();
      push({ label: 'Отражение', bytes: 512, undo: op, redo: op });
      afterChange();
      return {};
    }
    // Размер изображения: пиксели пересчитываются качественно (в потоке), надписи — размером шрифта
    async function resizeImage(a){
      let k;
      if (a.scale) k = a.scale;
      else if (a.w && a.h) k = null;
      else k = a.w ? a.w / doc.w : a.h / doc.h;
      const nw = Math.max(1, Math.round(k ? doc.w * k : a.w)), nh = Math.max(1, Math.round(k ? doc.h * k : a.h));
      if (nw > B.maxSide || nh > B.maxSide) throw userErr(`Больше ${B.maxSide} пикселей по стороне этому устройству не по силам`);
      const kx = nw / doc.w, ky = nh / doc.h;
      busy(true, 'Меняю размер…');
      try {
        const news = new Map();
        let px = 0;
        for (const L of doc.layers) if (L.type === 'raster') { const w = Math.max(1, Math.round(L.canvas.width * kx)), h = Math.max(1, Math.round(L.canvas.height * ky)); px += w * h; news.set(L, { w, h }); }
        if (px > B.totalPixels) throw userErr('Столько пикселей этому устройству не по силам — выбери размер меньше');
        for (const [L, s] of news) {
          let r;
          try { const bmp = await createImageBitmap(L.canvas); r = await W.run('resample', { bitmap: bmp, w: s.w, h: s.h }, [bmp]); }
          catch (e) { r = await W.local('resample', { bitmap: await createImageBitmap(L.canvas), w: s.w, h: s.h }); }
          const c = canvasOf(s.w, s.h); c.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close && r.bitmap.close();
          s.c = c;
        }
        const nextLayers = doc.layers.map(L => {
          if (L.type === 'raster') {
            const N = mkRaster(news.get(L).c, { id: L.id, name: L.name, x: L.obj.left * kx, y: L.obj.top * ky });
            N.obj.set({ angle: L.obj.angle, scaleX: L.obj.scaleX, scaleY: L.obj.scaleY, flipX: L.obj.flipX, flipY: L.obj.flipY, opacity: L.obj.opacity,
              visible: L.obj.visible, globalCompositeOperation: L.obj.globalCompositeOperation });
            N.adj = Object.assign({}, L.adj); N.preset = L.preset; N.locked = !!L.locked;
            if (PC.filterSpecs(N.adj, N.preset).length) applyFilters(N, true);
            return N;
          }
          const s = snapL(L), T = mkText({ id: L.id, text: L.obj.text, name: L.name });
          applySnap(T, s);
          const km = Math.sqrt(kx * ky);
          T.obj.set({ left: L.obj.left * kx, top: L.obj.top * ky, fontSize: L.obj.fontSize * km, strokeWidth: (L.obj.strokeWidth || 0) * km });
          if (T.obj.shadow) T.obj.shadow = new F.Shadow(Object.assign(T.obj.shadow.toObject(), { blur: T.obj.shadow.blur * km, offsetX: T.obj.shadow.offsetX * km, offsetY: T.obj.shadow.offsetY * km }));
          T.obj.initDimensions && T.obj.initDimensions(); applyFx(T); T.obj.setCoords();
          return T;
        });
        const act = doc.layers.findIndex(L => L.id === doc.active);
        replaceDoc('Размер', () => setDoc({ w: nw, h: nh, bg: doc.bg, name: doc.name, active: act >= 0 ? nextLayers[act].id : null, layers: nextLayers }));
        return { w: nw, h: nh };
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }

    // Нарисовать слои в холст размера документа: полный размер, без кэша fabric. full — слои с коррекциями берутся в полном
    // размере из потока (сохранить, свести, объединить); без full — как на экране (превью в «Материалах»)
    async function renderLayers(list, scale, bg, full){
      const prep = new Map();
      if (full) for (const L of list) if (L.obj.visible && L.obj.opacity && hasAdj(L)) prep.set(L, await fullFiltered(L));
      return drawLayers(list, scale, bg, prep);
    }
    function drawLayers(list, scale, bg, prep){
      const w = Math.max(1, Math.round(doc.w * scale)), h = Math.max(1, Math.round(doc.h * scale));
      const c = canvasOf(w, h), g = c.getContext('2d');
      if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.imageSmoothingQuality = 'high';
      const skip = cv.skipOffscreen; cv.skipOffscreen = false;
      try {
        for (const L of list) {
          if (!L.obj.visible || !L.obj.opacity) continue;
          const o = L.obj, oc = o.objectCaching, el = o._element, sx = o._filterScalingX, sy = o._filterScalingY, b = prep && prep.get(L);
          if (b) { o._element = b; o._filterScalingX = o._filterScalingY = 1; }
          o.objectCaching = false;
          try { o.render(g); } finally { o.objectCaching = oc; o._element = el; o._filterScalingX = sx; o._filterScalingY = sy; o.dirty = true; }
        }
      } finally { cv.skipOffscreen = skip; if (prep) for (const b of prep.values()) b.close && b.close(); }
      return c;
    }
    async function mergeDown(L){
      const i = doc.layers.indexOf(L);
      if (i <= 0) throw userErr('Ниже нет слоя');
      const below = doc.layers[i - 1];
      canHold(doc.w * doc.h);
      busy(true, 'Объединяю…');
      try {
        const c = await renderLayers([below, L], 1, null, true);
        const N = mkRaster(c, { id: below.id, name: below.name, x: doc.w / 2, y: doc.h / 2 }); N.locked = !!below.locked;
        replaceDoc('Объединить', () => { detach(L); const j = detach(below); attach(N, j); doc.active = N.id; }, true);
        return { layer: N.id };
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }
    async function flatten(){
      if (!doc.layers.length) throw userErr('Нет слоёв');
      busy(true, 'Свожу слои…');
      try {
        const c = await renderLayers(doc.layers, 1, null, true);
        const N = mkRaster(c, { name: 'Сведено', x: doc.w / 2, y: doc.h / 2 }); N.locked = true;
        replaceDoc('Свести', () => setDoc({ w: doc.w, h: doc.h, bg: doc.bg, name: doc.name, active: N.id, layers: [N] }, true), true);
        return { layer: N.id };
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }
    function dupLayer(L){
      let N;
      if (L.type === 'raster') {
        canHold(L.canvas.width * L.canvas.height);
        const c = canvasOf(L.canvas.width, L.canvas.height); c.getContext('2d').drawImage(L.canvas, 0, 0);
        N = mkRaster(c, { name: L.name + ' копия' });
        applySnap(N, Object.assign(snapL(L), { name: L.name + ' копия', locked: false }));   // и коррекции (фильтры пересчитает сам)
      } else { N = mkText({ text: L.obj.text }); applySnap(N, Object.assign(snapL(L), { name: L.name + ' копия', locked: false })); }
      N.obj.set({ left: N.obj.left + 12, top: N.obj.top + 12 }); N.obj.setCoords();
      addLayer(N, 'Копия слоя', doc.layers.indexOf(L) + 1);
      return { layer: N.id };
    }
    function orderLayer(L, to, index){
      const i = doc.layers.indexOf(L), n = doc.layers.length;
      const j = clamp(index != null ? index : to === 'up' ? i + 1 : to === 'down' ? i - 1 : to === 'top' ? n - 1 : 0, 0, n - 1);
      if (i === j) return { index: i };
      const mv = (a, b) => { doc.layers.splice(a, 1); doc.layers.splice(b, 0, L); cv.moveObjectTo(L.obj, b); };
      mv(i, j);
      push({ label: 'Порядок слоёв', bytes: 256, undo(){ mv(j, i); }, redo(){ mv(i, j); } });
      afterChange();
      return { index: j };
    }
    function fillLayer(L, color){
      const c = PC.color(color); if (!c) throw userErr('Не понял цвет: ' + color);
      if (sel) return selPaint(L, c, 'Заливка выделения');
      const st = strokeBegin(L, { size: 1, hardness: 100, opacity: 100, color: c });
      saveTiles(st, 0, 0, L.canvas.width, L.canvas.height);
      const g = L.canvas.getContext('2d'); g.save(); g.globalCompositeOperation = 'source-over'; g.fillStyle = c; g.fillRect(0, 0, L.canvas.width, L.canvas.height); g.restore();
      st.any = true;
      strokeEnd(st, 'Заливка');
      return {};
    }
    function draw(L, a){
      const st = strokeBegin(L, { size: a.size || brush.size, hardness: a.hardness != null ? a.hardness : brush.hardness, opacity: a.opacity || 100,
        color: a.color || brush.color, erase: !!a.erase });
      for (const [x, y] of a.points) strokeTo(st, x, y);
      if (a.points.length === 1) { const p = a.points[0]; st.last = null; strokeTo(st, p[0], p[1]); }
      strokeEnd(st, a.erase ? 'Ластик' : 'Кисть');
      return {};
    }
    async function autoEnhance(L){
      busy(true, 'Улучшаю…');
      try {
        const s = Math.min(1, 512 / Math.max(L.canvas.width, L.canvas.height));
        const small = () => createImageBitmap(L.canvas, { resizeWidth: Math.max(1, Math.round(L.canvas.width * s)), resizeHeight: Math.max(1, Math.round(L.canvas.height * s)), resizeQuality: 'medium' });
        let st;
        try { const bmp = await small(); st = await W.run('stats', { bitmap: bmp }, [bmp]); }
        catch (e) { st = await W.local('stats', { bitmap: await small() }); }
        const p = PC.autoParams(st);
        change('Автоулучшение', [L], () => { Object.assign(L.adj, p); applyFilters(L); });
        return p;
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }

    // ── 🪄 Убрать фон: ИИ в браузере (U²-Netp, Apache-2.0; ONNX Runtime Web, MIT) — маска в потоке, к слою — «оставить по маске» ──
    async function removeBg(L){
      const ai = opts.ai || {};
      if (!ai.modelUrl || !ai.ortUrl) throw userErr('ИИ для фона не настроен');
      if (!W.threaded) throw userErr('Нужен браузер поновее (Chrome, Яндекс Браузер, Safari 16.4+)');
      busy(true, 'ИИ ищет фон… (первый раз скачивает ~8 МБ)');
      try {
        const s = Math.min(1, 640 / Math.max(L.canvas.width, L.canvas.height));
        const bmp = await createImageBitmap(L.canvas, { resizeWidth: Math.max(1, Math.round(L.canvas.width * s)), resizeHeight: Math.max(1, Math.round(L.canvas.height * s)), resizeQuality: 'high' });
        let r;
        try { r = await W.run('removeBg', { bitmap: bmp, ortUrl: ai.ortUrl, ortBase: ai.ortBase, modelUrl: ai.modelUrl }, [bmp]); }
        catch (e) { console.warn('photo: removeBg', e); throw userErr('ИИ не загрузился — проверь интернет и попробуй ещё раз'); }
        if (disposed || L.dead) { r.bitmap.close && r.bitmap.close(); return {}; }
        const st = strokeBegin(L, { size: 1, hardness: 100, opacity: 100, color: '#000' });
        saveTiles(st, 0, 0, L.canvas.width, L.canvas.height);
        const g = L.canvas.getContext('2d');
        g.save(); g.globalCompositeOperation = 'destination-in'; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
        g.drawImage(r.bitmap, 0, 0, L.canvas.width, L.canvas.height); g.restore();
        r.bitmap.close && r.bitmap.close();
        st.any = true; strokeEnd(st, 'Убрать фон');
        return { layer: L.id };
      } finally { busy(false); if (phone) W.recycle(); }
    }

    // ═══ 🧹 Убрать фон без ИИ (D37PhotoCut, photo-cut.js): сеанс на уменьшенной копии слоя (телефон ≤ 1024 px) — нажатие
    //     убирает фон от точки, кисти «Стереть» / «Вернуть» — своя маска поверх; на экране — копия с прозрачностью (пиксели слоя
    //     не тронуты). «Готово» (или другой инструмент / команда / сохранение) — то же в полный размер одним шагом «Убрать фон».
    //     Исходник слоя хранится, пока этот шаг в истории: открыл «Фон» снова — прежние нажатия на месте, можно поправить. ═══
    function cutLayer(){
      const A = activeLayer();
      if (A && A.type === 'raster') return A;
      for (let i = doc.layers.length - 1; i >= 0; i--) if (doc.layers[i].type === 'raster' && doc.layers[i].obj.visible) { select(doc.layers[i].id); return doc.layers[i]; }
      throw userErr('Нет слоя-картинки — сначала открой фото');
    }
    function cutBegin(L){
      if (!PCut) throw userErr('«Убрать фон» не загрузился — обнови страницу');
      if (!L || L.type !== 'raster') throw userErr('Фон убирается у слоя-картинки — выбери фото');
      if (!L.obj.visible) throw userErr('Слой скрыт — включи его, чтобы убрать фон');
      if (cut && cut.L === L) return cut;
      if (cutJob) throw userErr('Секунду — применяю прошлый «Фон»');
      if (cut) cutCommit();
      const t0 = performance.now();
      const again = !!(L.cut && L.cut.out === L.canvas && L.cut.rev === L.pxRev && L.cut.src && L.cut.src.width);
      const src = again ? L.cut.src : L.canvas, W = src.width, H = src.height;
      const k = Math.min(1, CUT_MAX / Math.max(W, H)), sw = Math.max(1, Math.round(W * k)), sh = Math.max(1, Math.round(H * k));
      const c = canvasOf(sw, sh), g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, sw, sh);
      const img = g.getImageData(0, 0, sw, sh);
      const m = L.obj.calcTransformMatrix();
      cut = { L, src, W, H, k: sw / W, S: PCut.create(new Uint8Array(img.data.buffer.slice(0)), sw, sh), prev: c, pctx: g, img,
        inv: F.util.invertTransform(m), scale: Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1,
        ops: again ? L.cut.ops.map(o => Object.assign({}, o)) : [], redo: [], seq: again ? L.cut.seq : 0, stroke: null, dirty: null };
      if (again) cutOpts.edge = L.cut.edge;
      if (!cutOpts.size) cutOpts.size = Math.max(8, Math.round(Math.min(doc.w, doc.h) / 18));
      PCut.replay(cut.S, cut.ops, cut.k);
      PCut.update(cut.S, cutOpts.edge * cut.k, null);
      cutShow(null);
      const o = L.obj; o._element = c; o._filterScalingX = sw / W; o._filterScalingY = sh / H; o.dirty = true;
      cutMs.prep = Math.round(performance.now() - t0);
      cv.requestRenderAll(); emit('history', histState()); emit('cut', cutState());
      return cut;
    }
    // копия на экране: прозрачность из маски (режим «Вернуть» — убранное видно бледно: понятно, что можно вернуть)
    function cutShow(r){
      const c = cut, S = c.S, a = S.alpha, px = S.px, d = c.img.data, w = S.w;
      const x0 = r ? Math.max(0, r.x0) : 0, y0 = r ? Math.max(0, r.y0) : 0, x1 = r ? Math.min(w - 1, r.x1) : w - 1, y1 = r ? Math.min(S.h - 1, r.y1) : S.h - 1;
      if (x1 < x0 || y1 < y0) return;
      const ghost = cutOpts.mode === 'restore' ? 70 : 0;
      for (let y = y0; y <= y1; y++) for (let i = y * w + x0, e = y * w + x1, p = i * 4 + 3; i <= e; i++, p += 4) { const v = a[i] > ghost ? a[i] : ghost; d[p] = (px[p] * v + 127) / 255 | 0; }
      c.pctx.putImageData(c.img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      c.L.obj.dirty = true; cv.requestRenderAll();
    }
    // рамка изменения + запас мягкого края (в пикселях копии)
    function cutGrow(b){ const R = PCut.edgeRadii(cutOpts.edge * cut.k), m = R.er + 2 * R.br + 2; return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }; }
    const cutPx = (x, y) => toLayerPx(cut.L, x, y, cut.inv);   // точка документа → пиксель слоя
    function cutChanged(){ emit('history', histState()); emit('cut', cutState()); }
    // нажатие (x, y — документ): убрать фон от этой точки
    function cutTap(x, y, quiet){
      const c = cut; if (!c) return 0;
      const p = cutPx(x, y);
      if (p.x < 0 || p.y < 0 || p.x >= c.W || p.y >= c.H) { if (!quiet) toast('Нажми на само фото', 'info'); return 0; }
      const t0 = performance.now(), id = (c.seq % PCut.MAX_ID) + 1;
      const r = PCut.fill(c.S, p.x * c.k, p.y * c.k, cutOpts.tol, id);
      if (!r.n) { if (!quiet) toast('Здесь уже убрано — нажми на оставшийся фон (или прибавь «Допуск»)', 'info'); return 0; }
      c.seq++;
      c.ops.push({ t: 'f', x: p.x, y: p.y, tol: cutOpts.tol, id }); c.redo = [];
      const g = cutGrow(r.box);
      PCut.update(c.S, cutOpts.edge * c.k, g); cutShow(g);
      cutMs.tap = Math.round((performance.now() - t0) * 10) / 10; cutMs.taps++;
      cutChanged();
      return r.n;
    }
    // кисти «Стереть» / «Вернуть»: точки — в пикселях слоя; на копии рисуется сразу, экран — раз в кадр
    function cutStrokeBegin(x, y){
      const c = cut; if (!c) return;
      c.stroke = { t: 's', v: cutOpts.mode === 'erase' ? 1 : 2, r: Math.max(0.5, cutOpts.size / c.scale / 2), pts: [] };
      cutStrokeTo(x, y);
    }
    function cutStrokeTo(x, y){
      const c = cut, st = c && c.stroke; if (!st) return;
      const p = cutPx(x, y), n = st.pts.length;
      if (n && Math.hypot(p.x - st.pts[n - 2], p.y - st.pts[n - 1]) < st.r * 0.25) return;
      const lx = n ? st.pts[n - 2] : p.x, ly = n ? st.pts[n - 1] : p.y;
      st.pts.push(p.x, p.y);
      const b = PCut.stroke(c.S.brush, c.S.w, c.S.h, lx * c.k, ly * c.k, p.x * c.k, p.y * c.k, st.r * c.k, st.v);
      c.dirty = PCut.unionBox(c.dirty, b);
      if (!cutT) cutT = requestAnimationFrame(cutFlush);
    }
    function cutFlush(){
      cutT = 0; const c = cut; if (!c || !c.dirty) return;
      const g = cutGrow(c.dirty); c.dirty = null;
      PCut.update(c.S, cutOpts.edge * c.k, g); cutShow(g);
    }
    function cutStrokeEnd(){
      const c = cut, st = c && c.stroke; if (!st) return;
      c.stroke = null;
      if (cutT) { cancelAnimationFrame(cutT); cutT = 0; }
      cutFlush();
      if (st.pts.length) { c.ops.push(st); c.redo = []; cutChanged(); }
    }
    function cutStrokeCancel(){ const c = cut; if (!c || !c.stroke) return; c.stroke = null; cutRebuild(); }
    // заново все шаги (отмена шага, другой допуск у последнего нажатия)
    function cutRebuild(){
      const c = cut; if (!c) return;
      if (cutT) { cancelAnimationFrame(cutT); cutT = 0; }
      c.dirty = null;
      PCut.replay(c.S, c.ops, c.k); PCut.update(c.S, cutOpts.edge * c.k, null); cutShow(null);
    }
    function cutUndo(){ const c = cut, o = c.ops.pop(); if (!o) return false; c.redo.push(o); cutRebuild(); cutChanged(); return true; }
    function cutRedo(){ const c = cut, o = c.redo.pop(); if (!o) return false; c.ops.push(o); cutRebuild(); cutChanged(); return true; }
    function cutReset(){ const c = cut; if (!c || !c.ops.length) return; c.redo = c.ops.reverse(); c.ops = []; cutRebuild(); cutChanged(); }   // «↷» вернёт по шагу
    // ползунки (live — тянут: экран не чаще раза в кадр)
    let cutLive = 0;
    function cutLater(fn){ cutLive = fn; if (!cutT) cutT = requestAnimationFrame(() => { cutT = 0; const f = cutLive; cutLive = 0; f && f(); }); }
    function cutMode(m){ if (!['pick', 'erase', 'restore'].includes(m)) return; const was = cutOpts.mode; cutOpts.mode = m; hover = null; if (cut && (was === 'restore') !== (m === 'restore')) cutShow(null); emit('cut', cutState()); }
    function cutTol(v){
      cutOpts.tol = clamp(Math.round(v), 1, 100);
      const c = cut, last = c && c.ops[c.ops.length - 1];
      if (last && last.t === 'f' && last.tol !== cutOpts.tol) { last.tol = cutOpts.tol; cutLater(cutRebuild); }
    }
    function cutEdge(v){ cutOpts.edge = clamp(+v || 0, 0, 20); if (cut) cutLater(() => { if (!cut) return; PCut.update(cut.S, cutOpts.edge * cut.k, null); cutShow(null); }); }
    function cutSize(v){ cutOpts.size = clamp(Math.round(v), 2, 2000); cv.requestRenderAll(); }
    function cutState(){ return { on: !!cut, layer: cut ? cut.L.id : null, mode: cutOpts.mode, tol: cutOpts.tol, edge: cutOpts.edge, size: cutOpts.size, steps: cut ? cut.ops.length : 0, ms: Object.assign({}, cutMs) }; }
    // закрыть сеанс без изменений: на экране снова сам слой
    // keep — копия сеанса остаётся на экране (пока полный размер считается в потоке), её холст отпустит cutCommit
    function cutEnd(keep){
      const c = cut; if (!c) return;
      cut = null; cutPress = null;
      if (cutT) { cancelAnimationFrame(cutT); cutT = 0; }
      const L = c.L, o = L.obj;
      if (keep) { c.S = null; c.img = null; emit('history', histState()); emit('cut', null); return; }
      if (!L.dead && L.canvas) {
        if (hasAdj(L)) applyFilters(L, true); else { o._element = L.canvas; o._filterScalingX = o._filterScalingY = 1; }
        o.dirty = true;
      }
      c.prev.width = c.prev.height = 0; c.S = null; c.img = null;
      cv.requestRenderAll(); emit('history', histState()); emit('cut', null);
    }
    // слою — другой холст (шаг «Убрать фон» и его отмена): копия для экрана и коррекции — заново
    function swapCanvas(L, c){
      const o = L.obj;
      L.canvas = c; o._element = c; o._originalElement = c; o._filterScalingX = o._filterScalingY = 1;
      L.pxRev++; L.rev++;
      if (hasAdj(L)) applyFilters(L, true);
      o.dirty = true; cv.requestRenderAll();
    }
    const zeroC = c => { if (c) c.width = c.height = 0; };
    // «Готово»: полный размер (края — по настоящим пикселям) — в потоке, страница не замирает (нет потока — в странице, но сначала
    // кадр со значком «Убираю фон…»); один шаг истории; исходник — для правки и «↶». Пока считается, на экране — копия сеанса,
    // холст закрыт значком (рисовать по старым пикселям нельзя), команды и «↶» ждут (cutSettle). → Promise
    let cutJob = null;
    function cutCommit(){
      const c = cut; if (!c) return cutJob || Promise.resolve(null);
      if (c.stroke) cutStrokeEnd();
      if (!c.ops.length) { cutEnd(); return Promise.resolve(null); }
      const t0 = performance.now(), L = c.L, CW = c.W, CH = c.H,   /* не W: W — поток */ before = L.canvas, ops = c.ops.slice(), edge = cutOpts.edge, srcC = c.src, seq = c.seq, prev = c.prev;
      const job = { sw: c.S.w, sh: c.S.h, lab: c.S.lab.slice(), seeds: c.S.seeds.slice(), ops, edge };
      cutEnd(true);
      busy(true, 'Убираю фон…');
      const p = (async () => {
        let r = null;
        try {
          try { const bmp = await createImageBitmap(srcC); r = await W.run('cutApply', Object.assign({ bitmap: bmp, cutUrl: CUT_URL }, job, { lab: job.lab.slice() }), [bmp]); }
          catch (e) { console.warn('photo: cut worker', e); r = await W.local('cutApply', Object.assign({ bitmap: await createImageBitmap(srcC) }, job)); }
        } finally { busy(false); if (phone) W.recycle(); }
        if (disposed || L.dead) { r && r.bitmap && r.bitmap.close && r.bitmap.close(); zeroC(prev); return null; }
        const out = canvasOf(CW, CH); out.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close && r.bitmap.close();
        swapCanvas(L, out); zeroC(prev);
        L.cut = { src: srcC, out, ops, edge, seq, rev: L.pxRev };
        push({ label: 'Убрать фон', bytes: CW * CH * 8,
          undo(){ swapCanvas(L, before); },
          redo(){ swapCanvas(L, out); if (L.cut && L.cut.out === out) L.cut.rev = L.pxRev; },
          // шаг ушёл из истории: исходник больше не нужен (и правка «Фона» начнётся с нынешней картинки); отменённый шаг затёрт новым
          free(kind){
            if (kind === 'drop') { if (L.cut && L.cut.src === before) L.cut = null; if (before !== L.canvas) zeroC(before); }
            else { if (L.cut && L.cut.out === out) L.cut = null; if (out !== L.canvas) zeroC(out); }
          } });
        afterChange();
        cutMs.full = Math.round(performance.now() - t0);
        return { layer: L.id, removed: Math.round((r.removed || 0) * 1000) / 1000, w: CW, h: CH };
      })();
      cutJob = p;
      const done = () => { if (cutJob === p) cutJob = null; };
      p.then(done, e => { done(); console.error(e); zeroC(prev); if (!disposed && !L.dead) { const o = L.obj; o._element = L.canvas; o._filterScalingX = o._filterScalingY = 1; o.dirty = true; cv.requestRenderAll(); } toast('Не получилось убрать фон: ' + (e.message || e), 'err'); });
      return p;
    }
    // всё, что идёт после «Фона» (команды, «↶», сохранение), сначала дожидается его применения
    async function cutSettle(){ if (cut) cutCommit(); while (cutJob) { try { await cutJob; } catch (e) {} } }
    // команда cutBg (ИИ, кнопки): нажатия по точкам документа → сразу «Готово»
    async function cutBgCmd(a){
      const L = resolveLayer(a.layer, 'raster');
      if (a.tolerance != null) cutOpts.tol = a.tolerance;
      if (a.edge != null) cutOpts.edge = a.edge;
      await cutSettle();
      cutBegin(L);
      let n = 0;
      for (const [x, y] of a.points) n += cutTap(x, y, true) ? 1 : 0;
      if (!n) { cutEnd(); throw userErr('В этих точках фон не нашёлся (точки вне фото или уже убрано)'); }
      const r = await cutCommit();
      if (tool === 'cut') { tool = 'move'; syncTool(); emit('tool', tool); }
      return r;
    }

    // ── экспорт ──
    async function exportBlob(a = {}){
      await cutSettle();
      const type = a.format === 'jpeg' ? 'image/jpeg' : a.format === 'webp' ? 'image/webp' : 'image/png';
      let scale = a.scale || 1;
      if (a.maxSide) scale = Math.min(scale, a.maxSide / Math.max(doc.w, doc.h));
      scale = Math.min(scale, B.exportMax / Math.max(doc.w, doc.h));
      busy(true, 'Сохраняю…');
      try {
        const bg = type === 'image/jpeg' ? (doc.bg || '#ffffff') : (doc.bg || null);
        const c = await renderLayers(doc.layers, scale, bg, true);
        const w = c.width, h = c.height, q = a.quality != null ? a.quality / 100 : (type === 'image/png' ? undefined : 0.92);
        let blob;
        try { const bmp = await createImageBitmap(c); blob = (await W.run('encode', { bitmap: bmp, type, quality: q, bg: type === 'image/jpeg' ? '#ffffff' : null }, [bmp])).blob; }
        catch (e) { console.warn('photo: encode worker', e); const bmp = await createImageBitmap(c); blob = (await W.local('encode', { bitmap: bmp, type, quality: q, bg: type === 'image/jpeg' ? '#ffffff' : null })).blob; }
        finally { c.width = c.height = 0; }
        if (!blob || !blob.size) throw userErr('Не получилось сохранить картинку');
        return { blob, w, h, type, ext: type === 'image/jpeg' ? 'jpg' : type.split('/')[1] };
      } finally { busy(false); if (phone) W.recycle(); }   // телефон: поток с картинками закрыть — память сразу назад
    }
    // Маленькая картинка (превью в «Материалах», ≤ 160 px, JPEG data URL)
    function thumbDataURL(max = 160){
      const s = Math.min(1, max / Math.max(doc.w, doc.h));
      const c = drawLayers(doc.layers, s, doc.bg || '#ffffff', null);
      let url = ''; try { url = c.toDataURL('image/jpeg', 0.7); } catch (e) {}
      c.width = c.height = 0;
      return url.length < 24000 ? url : '';
    }
    // Значок слоя для панели
    function layerThumb(L, size = 44){
      const c = canvasOf(size, size), g = c.getContext('2d');
      if (L.type === 'raster' && L.canvas) {
        const src = L.obj.getElement ? L.obj.getElement() : L.canvas, k = Math.min(size / src.width, size / src.height);
        const w = src.width * k, h = src.height * k; g.drawImage(src, (size - w) / 2, (size - h) / 2, w, h);
      } else if (L.type === 'text') {
        g.fillStyle = (typeof L.obj.fill === 'string' ? L.obj.fill : L.fx && L.fx.c) || '#fff'; g.font = `bold ${size * 0.62}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.strokeStyle = L.obj.stroke || 'transparent'; g.lineWidth = 2; if (L.obj.stroke) g.strokeText('T', size / 2, size / 2 + 1); g.fillText('T', size / 2, size / 2 + 1);
      }
      return c;
    }

    // ═══ Проект «.d37photo»: слои как есть (картинки — PNG без потерь или исходный файл нетронутого фото, надписи — текстом,
    //     коррекции и фильтры — числами). Формат и проверка чужого файла — D37PhotoCmds.packProject / readProject ═══
    async function encodePng(c){
      try { const bmp = await createImageBitmap(c); return (await W.run('encode', { bitmap: bmp, type: 'image/png' }, [bmp])).blob; }
      catch (e) { const bmp = await createImageBitmap(c); return (await W.local('encode', { bitmap: bmp, type: 'image/png' })).blob; }
    }
    async function saveProject(label){
      await cutSettle();
      busy(true, label || 'Сохраняю проект…');
      try {
        const layers = [], parts = [];
        for (const L of doc.layers.slice()) {
          const s = snapL(L), o = { t: L.type, name: L.name, locked: !!L.locked, p: s.p };
          if (L.type === 'text' && s.fx) o.fx = s.fx;
          if (L.type === 'raster') {
            let b = L.src && L.src.rev === L.pxRev ? L.src.blob : null;
            const mime = b ? L.src.mime : 'image/png';
            if (!b) b = await encodePng(L.canvas);
            if (!b || !b.size) throw userErr('Не получилось сохранить слой №' + (layers.length + 1));   // без имени слоя: в нём может быть текст игрока
            Object.assign(o, { adj: s.adj, preset: s.preset, cw: L.canvas.width, ch: L.canvas.height, mime, part: parts.length });
            parts.push(b);
          }
          layers.push(o);
        }
        return PC.packProject({ w: doc.w, h: doc.h, name: doc.name, active: doc.layers.findIndex(L => L.id === doc.active), layers }, parts);
      } finally { busy(false); if (phone) W.recycle(); }
    }
    async function openProject(blob, name){
      busy(true, 'Открываю проект…');
      const made = [];
      try {
        const P = await PC.readProject(blob), m = P.meta;
        // проект больше, чем умеет это устройство (с компьютера на телефон): документ и слои меньше, на холсте всё там же
        const g = Math.min(1, B.maxSide / Math.max(m.w, m.h));
        const want = m.layers.reduce((s, l) => s + (l.t === 'raster' ? l.cw * l.ch : 0), 0) * g * g;
        const k = want > B.totalPixels * 0.9 ? Math.sqrt(B.totalPixels * 0.9 / want) : 1;
        let scaled = g < 1 || k < 1;
        for (const l of m.layers) {
          const p = Object.assign({}, l.p);
          if (p.left != null) p.left *= g;
          if (p.top != null) p.top *= g;
          let L;
          if (l.t === 'raster') {
            const part = P.part(l), r = await decode(part, Math.floor(l.cw * l.ch * g * g * k * k));
            if (r.canvas.width < l.cw * g * 0.999) scaled = true;
            L = mkRaster(r.canvas, { name: l.name });
            const f = l.cw / r.canvas.width;   // слой стал меньше в f раз — во столько же больше его масштаб
            p.scaleX = (p.scaleX != null ? p.scaleX : 1) * f * g; p.scaleY = (p.scaleY != null ? p.scaleY : 1) * f * g;
            L.adj = Object.assign({}, l.adj); L.preset = l.preset;   // фильтры наложит attach()
            keepSrc(L, part);
            applySnap(L, { name: l.name, locked: l.locked, p, adj: L.adj, preset: L.preset });
          } else {
            p.scaleX = (p.scaleX != null ? p.scaleX : 1) * g; p.scaleY = (p.scaleY != null ? p.scaleY : 1) * g;
            L = mkText({ text: p.text || 'Текст' });
            applySnap(L, { name: l.name, locked: l.locked, p, fx: l.fx });
          }
          made.push(L);
        }
        const act = made[m.active] || made[made.length - 1];
        replaceDoc('Открыть проект', () => setDoc({ w: Math.max(16, Math.round(m.w * g)), h: Math.max(16, Math.round(m.h * g)), bg: null,
          name: cleanName(m.name || name), active: act.id, layers: made }));
        fit(); baseSeq = hist.seq;
        if (scaled) toast('Проект уменьшен под память этого устройства (на холсте всё на своих местах)', 'warn');
        return { layers: made.length, w: doc.w, h: doc.h, scaled };
      } catch (e) {
        for (const L of made) release(L);
        throw e;
      } finally { busy(false); if (phone) W.recycle(); }
    }
    // ── Черновик: ушли из редактора с несохранённой работой — проект молча в «Мои материалы» (один, последний) ──
    const DRAFT_KEY = 'd37_pe_draft';
    const draftId = () => { try { return localStorage.getItem(DRAFT_KEY) || ''; } catch (e) { return ''; } };
    async function saveDraft(){
      await cutSettle();
      if (hist.seq <= baseSeq || !doc.layers.length) return null;
      const A = assets(), seq = hist.seq;
      const blob = await saveProject('Сохраняю черновик…');
      // закреплён: чистка места («давно не открывали») черновик не тронет — он один (каждый новый заменяет прежний)
      const meta = { type: 'project', name: 'Черновик: ' + doc.name, tool: 'photo', w: doc.w, h: doc.h, thumb: thumbDataURL(), extra: { draft: 1 }, pinned: true };
      let rec = null; const id = draftId();
      if (id) { try { const old = await A.meta(id); if (old && old.type === 'project') rec = await A.replace(id, blob, meta); } catch (e) { rec = null; } }
      if (!rec) rec = await A.put(blob, meta);
      try { localStorage.setItem(DRAFT_KEY, rec.id); } catch (e) {}
      baseSeq = seq;
      emit('draft', rec);
      return rec;
    }
    async function findDraft(){
      const id = draftId(); if (!id || !root.D37Assets) return null;
      try { const m = await root.D37Assets.meta(id); return m && m.type === 'project' ? m : null; } catch (e) { return null; }
    }
    async function dropDraft(){
      const id = draftId(); if (!id) return;
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
      try { root.D37Assets && await root.D37Assets.remove(id); } catch (e) {}
    }

    // ═══ Отправить в «Студию 3D»: картинка → плоскость (OBJ + MTL + PNG) → «🧩 Модели» студии (js/engine/model.js) ═══
    async function toStudio3d(blob, w, h, name){
      if (!root.D37E || !root.D37E.models) {
        if (typeof root.gamesLoadScript === 'function') await root.gamesLoadScript('js/engine/model.js');
        else await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'js/engine/model.js'; s.onload = res; s.onerror = () => rej(userErr('Не загрузилась «Студия 3D»')); document.head.appendChild(s); });
      }
      const M = root.D37E && root.D37E.models; if (!M) throw userErr('«Студия 3D» недоступна');
      const a = h / w, Hm = (2 * a).toFixed(4);
      const obj = ['mtllib pic.mtl', 'v -1 0 0', 'v 1 0 0', `v 1 ${Hm} 0`, `v -1 ${Hm} 0`, 'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1', 'vn 0 0 1', 'vn 0 0 -1',
        'usemtl pic', 'f 1/1/1 2/2/1 3/3/1 4/4/1', 'f 2/2/2 1/1/2 4/4/2 3/3/2'].join('\n');
      const mtl = ['newmtl pic', 'Kd 1 1 1', 'map_Kd pic.png'].join('\n');
      const model = await M.compile([{ name: 'pic.obj', data: obj }, { name: 'pic.mtl', data: mtl }, { name: 'pic.png', data: await blob.arrayBuffer() }], { name: String(name || 'Картинка').slice(0, 40) });
      await M.save(model);
      return { model: model.id };
    }

    // ═══ Состояние для кнопок и ИИ ═══
    function layerInfo(L){
      const o = L.obj, i = { id: L.id, type: L.type, name: L.name, visible: !!o.visible, opacity: Math.round((o.opacity == null ? 1 : o.opacity) * 100),
        blend: Object.keys(PC.BLENDS).find(k => PC.BLENDS[k] === o.globalCompositeOperation) || 'normal',
        x: Math.round(o.left), y: Math.round(o.top), w: Math.round(o.getScaledWidth()), h: Math.round(o.getScaledHeight()), angle: Math.round(o.angle || 0), locked: !!L.locked };
      if (L.type === 'raster') { const adj = {}; for (const k of PC.ADJ_KEYS) if (L.adj[k]) adj[k] = L.adj[k]; i.adj = adj; i.preset = L.preset; i.px = [L.canvas.width, L.canvas.height]; }
      else Object.assign(i, L.fx ? { fill2: L.fx.fill2 || null, arc: L.fx.arc || 0, glow: L.fx.glow || null, box: L.fx.box || null } : {}, { text: o.text, size: Math.round(o.fontSize), color: typeof o.fill === 'string' ? o.fill : (L.fx && L.fx.c), font: o.fontFamily, bold: o.fontWeight === 'bold', italic: o.fontStyle === 'italic', stroke: o.stroke || null, strokeWidth: o.strokeWidth || 0 });
      return i;
    }
    const docInfo = () => ({ w: doc.w, h: doc.h, bg: doc.bg || 'transparent', name: doc.name });
    function info(){
      return Object.assign(docInfo(), { active: doc.active, tool, zoom: Math.round(cv.getZoom() * 1000) / 1000,
        layers: doc.layers.map(layerInfo), undo: hist.done.length, redo: hist.undone.length,
        limits: { maxSide: B.maxSide, maxPixels: B.maxPixels } });
    }

    // ═══ Команды «d37 v1» (D37Tools) ═══
    const assets = () => { if (!root.D37Assets) throw userErr('Хранилище материалов не загружено'); return root.D37Assets; };
    const RUN = {
      info: () => info(),
      new: a => newDoc(a),
      open: async a => {
        const g = await assets().get(a.asset);
        if (g && g.meta.type === 'project') return openProject(g.blob, String(g.meta.name || '').replace(/^Черновик: /, ''));
        if (!g || g.meta.type !== 'image') throw userErr('Нет такой картинки в «Моих материалах»');
        return openBlob(g.blob, g.meta.name);
      },
      place: async a => { const g = await assets().get(a.asset); if (!g || g.meta.type !== 'image') throw userErr('Нет такой картинки в «Моих материалах»'); return placeBlob(g.blob, Object.assign({ fileName: g.meta.name }, a)); },
      crop: async a => {
        const n0 = hist.done.length, r = crop(a);
        if (a.outW && (doc.w !== a.outW || doc.h !== a.outH)) { await resizeImage({ w: a.outW, h: a.outH }); mergeHist(hist.done.length - n0, 'Обрезка ' + a.outW + '×' + a.outH); return { w: doc.w, h: doc.h }; }
        return r;
      },
      resize: a => resizeImage(a),
      rotate: a => rotateImage(a.deg),
      flip: a => { if (a.layer === undefined) return flipImage(a.axis); const L = resolveLayer(a.layer); change('Отражение слоя', [L], () => L.obj.set(a.axis === 'h' ? { flipX: !L.obj.flipX } : { flipY: !L.obj.flipY })); return { layer: L.id }; },
      adjust: a => {
        const L = resolveLayer(a.layer, 'raster');
        change('Коррекция', [L], () => {
          if (a.reset) L.adj = {};
          for (const k of PC.ADJ_KEYS) if (a[k] !== undefined) L.adj[k] = a[k];
          applyFilters(L);
        });
        return { layer: L.id, adj: Object.assign({}, L.adj) };
      },
      filter: a => { const L = resolveLayer(a.layer, 'raster'); change('Фильтр', [L], () => { L.preset = a.preset; applyFilters(L); }); return { layer: L.id }; },
      auto: a => autoEnhance(resolveLayer(a.layer, 'raster')),
      removeBg: a => removeBg(resolveLayer(a.layer, 'raster')),
      cutBg: a => cutBgCmd(a),
      text: a => { if (a.preset) a = PC.presetArgs(a.preset, a.size != null ? a.size : Math.max(16, Math.round(Math.min(doc.w, doc.h) / 9)), a); const L = mkText(a); addLayer(L, 'Надпись'); return { layer: L.id }; },
      textEdit: a => {
        const L = resolveLayer(a.layer, 'text');
        if (a.preset) a = PC.presetArgs(a.preset, a.size != null ? a.size : L.obj.fontSize, a);
        const p = textProps(a, L.obj); if (a.x != null) p.left = a.x; if (a.y != null) p.top = a.y;
        const set = () => { L.obj.set(p); fxArgs(L, a); applyFx(L); L.obj.initDimensions && L.obj.initDimensions(); L.obj.setCoords(); if (a.name) L.name = a.name; else if (a.text) L.name = 'Т: ' + String(a.text).slice(0, 18); fontReady(L); };
        // только что созданная надпись: набранный текст — тем же шагом «Надпись» (одно «Отменить» убирает её целиком, как в Фотошопе)
        const top = hist.done[hist.done.length - 1];
        if (top && top.adds === L && Object.keys(a).every(k => k === 'layer' || k === 'text')) {
          dropRedo(); set(); L.rev++; afterChange(); emit('history', histState());
          return { layer: L.id };
        }
        change('Текст', [L], set);
        return { layer: L.id };
      },
      layerNew: a => {
        canHold(doc.w * doc.h);
        const c = canvasOf(doc.w, doc.h);
        if (a.fill) { const col = PC.color(a.fill); if (!col) throw userErr('Не понял цвет: ' + a.fill); const g = c.getContext('2d'); g.fillStyle = col; g.fillRect(0, 0, doc.w, doc.h); }
        const L = mkRaster(c, { name: a.name || 'Слой ' + (doc.layers.length + 1) });
        const A = activeLayer(); addLayer(L, 'Новый слой', A ? doc.layers.indexOf(A) + 1 : doc.layers.length);
        return { layer: L.id };
      },
      layer: a => {
        const L = resolveLayer(a.layer);
        change('Слой', [L], () => {
          const p = {};
          if (a.visible != null) p.visible = a.visible;
          if (a.opacity != null) p.opacity = a.opacity / 100;
          if (a.blend != null) p.globalCompositeOperation = PC.BLENDS[a.blend];
          if (a.x != null) p.left = a.x; if (a.y != null) p.top = a.y;
          if (a.scale != null) { const sx = Math.sign(L.obj.scaleX) || 1; p.scaleX = a.scale * sx; p.scaleY = a.scale; }
          if (a.angle != null) p.angle = a.angle;
          L.obj.set(p); L.obj.setCoords(); L.obj.dirty = true;
          if (a.name != null) L.name = a.name;
          if (a.locked != null) L.locked = a.locked;
        });
        return layerInfo(L);
      },
      layerOrder: a => orderLayer(resolveLayer(a.layer), a.to, a.index),
      layerDup: a => dupLayer(resolveLayer(a.layer)),
      layerDelete: a => { const L = resolveLayer(a.layer); removeLayer(L, 'Удалить слой'); return { layers: doc.layers.length }; },
      layerMerge: a => mergeDown(resolveLayer(a.layer)),
      flatten: () => flatten(),
      select: a => { const L = resolveLayer(a.layer); select(L.id); return { layer: L.id }; },
      fill: a => fillLayer(resolveLayer(a.layer, 'raster'), a.color),
      selection: a => selectionCmd(a),
      selectionClear: a => selPaint(resolveLayer(a.layer, 'raster'), null, 'Стереть выделенное'),
      selectionCopy: a => selCopy(resolveLayer(a.layer)),
      selectionCrop: () => selCrop(),
      draw: a => draw(resolveLayer(a.layer, 'raster'), a),
      export: async a => {
        const r = await exportBlob(a);
        const name = String(a.name || doc.name || 'Картинка').slice(0, 60);
        const out = { w: r.w, h: r.h, bytes: r.blob.size, format: r.ext };
        if (a.to === 'download') { download(r.blob, name + '.' + r.ext); return out; }
        if (a.to === 'studio3d') { Object.assign(out, await toStudio3d(r.blob, r.w, r.h, name)); return out; }
        const meta = await assets().put(r.blob, { type: 'image', name, tool: 'photo', w: r.w, h: r.h, thumb: thumbDataURL() });
        out.asset = meta.id;
        return out;
      },
      undo: async () => ({ done: await undo() }),
      redo: async () => ({ done: await redo() }),
    };
    function download(blob, name){
      const u = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = u; a.download = name; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30000);
    }
    // Команды по очереди: пока одна идёт (открыть фото, экспорт), следующая ждёт
    const serial = fn => (...args) => { const p = queue.then(() => fn(...args)); queue = p.catch(() => {}); return p; };
    const commands = {};
    for (const [name, sch] of Object.entries(PC.SCHEMAS)) commands[name] = Object.assign({}, sch, { run: serial(async (a, ctx) => {
      if (disposed) throw userErr('Редактор закрыт');
      if (cut && !CUT_FREE.has(name)) cutCommit();   // «Фон» открыт, а пришла другая команда — сначала применить
      while (cutJob) { try { await cutJob; } catch (e) {} }   // и дождаться, пока применится (в потоке)
      const n0 = hist.seq;
      try { return await RUN[name](a); } finally { if (ctx) ctx.steps = hist.seq - n0; }   // ничего не поменялось — 0 шагов
    }) });
    let unreg = null;
    if (root.D37Tools) unreg = root.D37Tools.register('photo', { title: 'Фоторедактор', version: 1, describe: () => PC.DESCRIBE, state: info, undo: () => undo(), commands });
    function exec(cmd, args){ return root.D37Tools ? root.D37Tools.run('photo', cmd, args || {}, { via: 'ui' }) : Promise.resolve({ ok: false, error: 'D37Tools не загружен' }); }

    // ═══ Клавиши (компьютер) ═══
    function onKey(e){
      if (disposed || paused || e.defaultPrevented) return;   // paused — редактор скрыт (ушли в другой раздел, сохраняется черновик)
      const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (e.type === 'keyup') { if (e.code === 'Space') { spaceDown = false; cv.defaultCursor = tool === 'hand' ? 'grab' : cv.defaultCursor; } return; }
      if (typing) return;
      const A = activeLayer(), io = cv.getActiveObject();
      if (io && io.isEditing) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      let h = true;
      if (mod && k === 'z') exec(e.shiftKey ? 'redo' : 'undo');
      else if (mod && k === 'y') exec('redo');
      else if (mod && (k === '0' || k === 'о')) fit();
      else if (mod && k === '1') zoomAt(1);
      // как в Фотошопе: Ctrl+T — свободная трансформация (рамка с ручками), Ctrl+J — копия слоя, Ctrl+E — объединить с нижним,
      // Ctrl+[ / ] — слой ниже / выше (с Shift — в самый низ / верх), Ctrl+Shift+N — новый слой, Ctrl+S — проект в «Мои материалы»
      else if (mod && e.code === 'KeyT') { if (tool !== 'move') setTool('move'); if (A && A.locked) toast('🔒 Слой закреплён — открепи его в «Слоях»', 'info'); else if (A) { syncTool(); toast('Тяни уголки — размер, кружок — поворот, середину — сдвиг', 'info'); } }
      else if (mod && e.code === 'KeyJ' && A) exec(sel && A.type === 'raster' ? 'selectionCopy' : 'layerDup', { layer: A.id });
      else if (PC.PRO_SEL && mod && e.code === 'KeyA') exec('selection', { shape: 'all' });
      else if (PC.PRO_SEL && mod && e.code === 'KeyD') exec('selection', { shape: 'none' });
      else if (PC.PRO_SEL && mod && e.shiftKey && e.code === 'KeyI') exec('selection', { shape: 'invert' });
      else if (mod && e.code === 'KeyE' && A) exec('layerMerge', { layer: A.id });
      else if (mod && e.shiftKey && e.code === 'KeyN') exec('layerNew', {});
      else if (mod && (e.code === 'BracketLeft' || e.code === 'BracketRight') && A) exec('layerOrder', { layer: A.id, to: e.code === 'BracketLeft' ? (e.shiftKey ? 'bottom' : 'down') : (e.shiftKey ? 'top' : 'up') });
      else if (mod && e.code === 'KeyS') emit('hotkey', 'save');
      else if (mod) h = false;
      else if (/^Digit\d$/.test(e.code) && A && tool === 'move' && !e.shiftKey && !e.altKey) { const d = +e.code.slice(5); exec('layer', { layer: A.id, opacity: d ? d * 10 : 100 }); }
      else if (e.code === 'Space') { spaceDown = true; }
      else if (k === 'v' || k === 'м') setTool('move');
      else if (PC.PRO_SEL && e.code === 'KeyM') { if (tool === 'select' && (selOpts.shape === 'rect' || selOpts.shape === 'ellipse')) selOpts.shape = selOpts.shape === 'rect' ? 'ellipse' : 'rect'; else selOpts.shape = 'rect'; setTool('select'); emit('sel', selState()); }
      else if (PC.PRO_SEL && e.code === 'KeyL') { selOpts.shape = 'lasso'; setTool('select'); emit('sel', selState()); }
      else if (PC.PRO_SEL && e.code === 'KeyW') { selOpts.shape = 'wand'; setTool('select'); emit('sel', selState()); }
      else if (PC.PRO_SEL && sel && (k === 'delete' || k === 'backspace') && A && A.type === 'raster') exec('selectionClear', { layer: A.id });
      else if (PC.PRO_SEL && sel && k === 'escape') exec('selection', { shape: 'none' });
      else if (k === 'b' || k === 'и') setTool('brush');
      else if (k === 'e' || k === 'у') setTool('eraser');
      else if (k === 't' || k === 'е') setTool('text');
      else if (k === 'c' || k === 'с') setTool('crop');
      else if (k === 'h' || k === 'р') setTool('hand');
      else if (k === '[' || k === 'х') { brush.size = clamp(Math.round(brush.size / 1.2), 1, 1000); emit('brush', brush); cv.requestRenderAll(); }
      else if (k === ']' || k === 'ъ') { brush.size = clamp(Math.round(brush.size * 1.2) + 1, 1, 1000); emit('brush', brush); cv.requestRenderAll(); }
      else if (k === '+' || k === '=') zoomAt(cv.getZoom() * 1.25);
      else if (k === '-') zoomAt(cv.getZoom() / 1.25);
      else if ((k === 'delete' || k === 'backspace') && A && tool === 'move') exec('layerDelete', { layer: A.id });
      else if (k === 'enter' && tool === 'crop' && cropObj) exec('crop', cropRect());
      else if (k === 'escape' && tool === 'crop') setTool('move');
      else if (k.startsWith('arrow') && A && tool === 'move') {
        const d = e.shiftKey ? 10 : 1, dx = k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, dy = k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0;
        exec('layer', { layer: A.id, x: A.obj.left + dx, y: A.obj.top + dy });
      } else h = false;
      if (h) { e.preventDefault(); e.stopPropagation(); }
    }
    root.addEventListener('keydown', onKey, true);
    root.addEventListener('keyup', onKey, true);

    // ═══ Закрыть: всё отпустить (холсты, поток, слушатели) ═══
    function dispose(){
      if (disposed) return;
      disposed = true;
      try { unreg && unreg(); } catch (e) {}
      ro && ro.disconnect();
      host.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('pointermove', onMove, true);
      root.removeEventListener('pointerup', onUp, true);
      root.removeEventListener('pointercancel', onUp, true);
      root.removeEventListener('keydown', onKey, true);
      root.removeEventListener('keyup', onKey, true);
      upper.removeEventListener('pointerleave', onLeave);
      if (filtT) cancelAnimationFrame(filtT);
      if (cutT) cancelAnimationFrame(cutT);
      if (cut) { cut.prev.width = cut.prev.height = 0; cut = null; }
      const all = new Set(doc.layers);
      for (const e of hist.done.concat(hist.undone)) { try { e.free && e.free('drop'); e.free && e.free('redo'); } catch (er) {} }
      hist.done = []; hist.undone = [];
      for (const L of all) { detach(L); release(L); }
      for (const L of all) release(L);
      // холсты fabric: после dispose — нулевой размер (память видеокарты отдаётся сразу, а не при сборке мусора)
      const lo = cv.lowerCanvasEl, up = cv.upperCanvasEl;
      try { Promise.resolve(cv.dispose()).then(() => { for (const c of [lo, up]) if (c) c.width = c.height = 0; }, () => {}); } catch (e) {}
      // фильтры fabric на видеокарте — одни на страницу (свой WebGL): закрыли редактор — отдать память видеокарты сразу
      try {
        const be = F.getFilterBackend && F.getFilterBackend(false);
        if (be) { const gl = be.gl; be.dispose && be.dispose(); try { gl && gl.getExtension('WEBGL_lose_context') && gl.getExtension('WEBGL_lose_context').loseContext(); } catch (e) {} F.setFilterBackend && F.setFilterBackend(undefined); }
      } catch (e) {}
      W.close();
      subs.clear();
      el.remove && el.remove();
      checker = null; stampCache.c = null; selFree(true); wandS = null; if (clipC) { clipC.width = clipC.height = 0; clipC = null; }
    }

    // стартовый документ — пустой белый холст
    newDoc({ w: phone ? 1080 : 1280, h: phone ? 1350 : 720, bg: '#ffffff' });
    hist.done = []; hist.undone = []; hist.bytes = 0; dirty = false;
    syncTool();

    return {
      cv, doc, brush, B, info, exec, undo, redo, fit, zoomAt, panBy, setTool, get tool(){ return tool; }, select, layerById, activeLayer,
      layerInfo, layerThumb, thumbDataURL, alignArgs, applyFx, previewFilters, applyFilters, cropRect, setCropAspect, get cropAspect(){ return cropAspect; },
      // файл с устройства (кнопки, перетащить, вставить) — в той же очереди, что и команды: не пересекаются с ними
      openBlob: serial(openBlob), placeBlob: serial(placeBlob), exportBlob: serial(exportBlob), toStudio3d, download, histState, get dirty(){ return dirty; }, set dirty(v){ dirty = !!v; },
      // проект и черновик: edited — есть работа после открытия/создания/сохранения; markSaved — сохранили (проектом)
      saveProject: serial(() => saveProject()), openProject: serial(openProject), saveDraft: serial(saveDraft), findDraft, dropDraft,
      get edited(){ return hist.seq > baseSeq || !!cutJob; }, get cutBusy(){ return !!cutJob; }, markSaved(){ baseSeq = hist.seq; dirty = false; emit('dirty', false); },
      sel: { state: selState, opts(o){ for (const k of ['shape', 'mode', 'feather', 'tol']) if (o[k] != null) selOpts[k] = o[k]; emit('sel', selState()); return selState(); } },
      get snap(){ return snapOn; }, set snap(v){ snapOn = !!v; try { localStorage.setItem('d37_pe_snap', snapOn ? '1' : '0'); } catch (e) {} },
      pause(on){ paused = !!on; if (paused) { if (lg) { lgEnd(); } lgTail = false; pts.clear(); gest = pan = null; cutPress = null; if (stroke) { const st = stroke; stroke = null; strokeEnd(st); } if (cut) { if (cut.stroke) cutStrokeEnd(); cutCommit(); } } }, get paused(){ return paused; },
      cut: { state: cutState, begin: () => cutBegin(cutLayer()), mode: cutMode, tol: cutTol, edge: cutEdge, size: cutSize, reset: cutReset, cancel: () => cutEnd(), commit: () => cutCommit(), settle: cutSettle },
      get threaded(){ return W.threaded; }, on(f){ subs.add(f); return () => subs.delete(f); }, emit, toast, dispose, get disposed(){ return disposed; },
      _test: { hist, rasterPixels, renderLayers, strokeBegin, strokeTo, strokeEnd, get cutMs(){ return cutMs; }, get guides(){ return [guideX, guideY]; } },
    };
  }

  root.D37PhotoCore = { create, maxTexture };
})(typeof window !== 'undefined' ? window : globalThis);
