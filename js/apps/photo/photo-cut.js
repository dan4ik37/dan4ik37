// ═══════════════════════════════════════
//  🖼 ФОТОРЕДАКТОР — «Убрать фон» без ИИ (D37PhotoCut): нажал на фон — он стал прозрачным
// ═══════════════════════════════════════
// Чистые функции на типизированных массивах (без холстов и DOM — проверяются в node: scripts/photo-test.cjs). Движок
// (photo-core.js) держит «сеанс»: уменьшенная копия слоя (≤ 1024 px на телефоне) — нажатия и кисти считаются на ней сразу;
// «Готово» — то же в полный размер (applyFull): края пересчитываются по настоящим пикселям, потом мягкий край.
//  • fill — заливка от точки: соседние пиксели того же цвета (допуск по цвету) и без резкого перепада (граница предмета
//    останавливает заливку, даже если цвет похож) — так фон не «протекает» в лицо;
//  • stroke — кисти «Стереть» / «Вернуть» — отдельная маска поверх заливок (её значение главнее);
//  • compose — итоговая прозрачность: маска → сжать на пол-края (убирает ореол фона) → размыть (мягкий край у волос);
//  • applyFull — полный размер: внутри областей — как на копии, полоса у границы — заново по цвету и перепаду.
// Ничего не создаётся на каждый кадр: буферы — в сеансе, очередь заливки — одна на сеанс.
(function (root) {
  'use strict';
  const MAX_ID = 255;

  // допуск 1…100 → порог разницы цвета (взвешенный RGB: зелёный глазу заметнее) и порог перепада (граница)
  function thresholds(tol){
    const t = 6 + Math.max(1, Math.min(100, tol)) * 1.2;
    return { t2: t * t, g: 3 + tol * 0.3 };
  }

  // Перепад (Собель по каждому каналу, берём больший) → 0…255
  function gradient(px, w, h, out){
    for (let y = 0; y < h; y++) {
      const ya = (y > 0 ? y - 1 : 0) * w, yb = y * w, yc = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const xa = x > 0 ? x - 1 : 0, xc = x < w - 1 ? x + 1 : x;
        let m = 0;
        for (let c = 0; c < 3; c++) {
          const a = px[(ya + xa) * 4 + c], b = px[(ya + x) * 4 + c], cc = px[(ya + xc) * 4 + c];
          const d = px[(yb + xa) * 4 + c], f = px[(yb + xc) * 4 + c];
          const g = px[(yc + xa) * 4 + c], hh = px[(yc + x) * 4 + c], i = px[(yc + xc) * 4 + c];
          const gx = cc + 2 * f + i - a - 2 * d - g, gy = g + 2 * hh + i - a - 2 * b - cc;
          const s = (gx < 0 ? -gx : gx) + (gy < 0 ? -gy : gy);
          if (s > m) m = s;
        }
        out[yb + x] = m >> 3;
      }
    }
    return out;
  }
  // перепад одного пикселя (полный размер: считается только в полосе у границы)
  function gradAt(px, w, h, x, y){
    const ya = (y > 0 ? y - 1 : 0) * w, yb = y * w, yc = (y < h - 1 ? y + 1 : y) * w;
    const xa = x > 0 ? x - 1 : 0, xc = x < w - 1 ? x + 1 : x;
    let m = 0;
    for (let c = 0; c < 3; c++) {
      const a = px[(ya + xa) * 4 + c], b = px[(ya + x) * 4 + c], cc = px[(ya + xc) * 4 + c];
      const d = px[(yb + xa) * 4 + c], f = px[(yb + xc) * 4 + c];
      const g = px[(yc + xa) * 4 + c], hh = px[(yc + x) * 4 + c], i = px[(yc + xc) * 4 + c];
      const gx = cc + 2 * f + i - a - 2 * d - g, gy = g + 2 * hh + i - a - 2 * b - cc;
      const s = (gx < 0 ? -gx : gx) + (gy < 0 ? -gy : gy);
      if (s > m) m = s;
    }
    return m >> 3;
  }

  // Сеанс на уменьшенной копии: px — RGBA (Uint8ClampedArray / Uint8Array) w×h
  function create(px, w, h){
    const n = w * h;
    const S = { w, h, n, px, grad: new Uint8Array(n), lab: new Uint8Array(n), brush: new Uint8Array(n), fg: new Uint8Array(n), tmp: new Uint8Array(n), bin: new Uint8Array(n),
      alpha: new Uint8Array(n), q: new Int32Array(n), seeds: new Array(MAX_ID + 1).fill(null) };
    gradient(px, w, h, S.grad);
    S.alpha.fill(255);
    return S;
  }
  function reset(S){ S.lab.fill(0); S.brush.fill(0); S.seeds.fill(null); }

  // Заливка от точки (x, y — пиксели копии). id 1…255 — номер области (цвет её точки нужен в полном размере).
  // Возвращает { n, box } — сколько пикселей ушло и где (для частичной перерисовки); n = 0 — точка уже убрана.
  function fill(S, x, y, tol, id){
    const w = S.w, h = S.h, px = S.px, lab = S.lab, grad = S.grad, br = S.brush, q = S.q;
    x = Math.max(0, Math.min(w - 1, Math.round(x))); y = Math.max(0, Math.min(h - 1, Math.round(y)));
    const i0 = y * w + x;
    if (lab[i0] || br[i0] === 2) return { n: 0, box: null };
    // цвет точки — среднее 3×3 (шум камеры)
    let sr = 0, sg = 0, sb = 0, k = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
      const j = (yy * w + xx) * 4; sr += px[j]; sg += px[j + 1]; sb += px[j + 2]; k++;
    }
    sr /= k; sg /= k; sb /= k;
    const T = thresholds(tol), t2 = T.t2 * 9, gmax = T.g;
    id = Math.max(1, Math.min(MAX_ID, id | 0));
    S.seeds[id] = { r: sr, g: sg, b: sb, t2: T.t2, gmax };
    // пиксель j — «такой же фон»: не помечен, не «Вернуть», без резкого перепада, цвет близок (уже прозрачное — всегда фон)
    const ok = j => {
      if (lab[j] || br[j] === 2) return false;
      const p = j * 4;
      if (px[p + 3] < 16) return true;
      if (grad[j] > gmax) return false;
      const dr = px[p] - sr, dg = px[p + 1] - sg, db = px[p + 2] - sb;
      return 2 * dr * dr + 4 * dg * dg + 3 * db * db <= t2;
    };
    // заливка строками: точка из стека → отрезок влево-вправо → в строках сверху и снизу по одной точке на каждый новый кусок
    // (точку помечаем сразу, когда кладём: каждый пиксель попадает в стек не больше раза — стек размером с картинку хватает)
    let sp = 0, n = 0, x0 = x, y0 = y, x1 = x, y1 = y;
    lab[i0] = id; q[sp++] = i0;
    while (sp > 0) {
      const i = q[--sp], cy = (i / w) | 0, row = cy * w;
      let l = i - row, r = l;
      while (l > 0 && ok(row + l - 1)) l--;
      while (r < w - 1 && ok(row + r + 1)) r++;
      for (let k = row + l; k <= row + r; k++) lab[k] = id;
      n += r - l + 1;
      if (l < x0) x0 = l; if (r > x1) x1 = r; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      for (let s = -1; s <= 1; s += 2) {
        const ny = cy + s; if (ny < 0 || ny >= h) continue;
        const nr = ny * w; let run = false;
        for (let k = nr + l, e = nr + r; k <= e; k++) {
          if (ok(k)) { if (!run) { lab[k] = id; q[sp++] = k; run = true; } }
          else run = false;
        }
      }
    }
    return { n, box: { x0, y0, x1, y1 } };
  }

  // Кисть «Стереть» (v = 1) / «Вернуть» (v = 2): отрезок кругами радиуса r; возвращает рамку
  function disc(buf, w, h, cx, cy, r, v){
    const r2 = r * r, ya = Math.max(0, Math.floor(cy - r)), yb = Math.min(h - 1, Math.ceil(cy + r));
    for (let y = ya; y <= yb; y++) {
      const dy = y + 0.5 - cy, q = r2 - dy * dy; if (q < 0) continue;
      const dx = Math.sqrt(q), xa = Math.max(0, Math.ceil(cx - dx - 0.5)), xb = Math.min(w - 1, Math.floor(cx + dx - 0.5));
      if (xb >= xa) buf.fill(v, y * w + xa, y * w + xb + 1);
    }
  }
  function stroke(buf, w, h, x0, y0, x1, y1, r, v){
    r = Math.max(0.5, r);
    const d = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(d / Math.max(0.5, r * 0.35)));
    for (let k = 0; k <= n; k++) disc(buf, w, h, x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n, r, v);
    return { x0: Math.floor(Math.min(x0, x1) - r - 1), y0: Math.floor(Math.min(y0, y1) - r - 1), x1: Math.ceil(Math.max(x0, x1) + r + 1), y1: Math.ceil(Math.max(y0, y1) + r + 1) };
  }
  // Линия точек (плоский массив [x0, y0, x1, y1, …], пиксели слоя) в масштабе k
  function strokePts(buf, w, h, pts, r, v, k){
    if (pts.length < 2) return null;
    if (pts.length === 2) return stroke(buf, w, h, pts[0] * k, pts[1] * k, pts[0] * k, pts[1] * k, r * k, v);
    let box = null;
    for (let i = 2; i + 1 < pts.length; i += 2) box = unionBox(box, stroke(buf, w, h, pts[i - 2] * k, pts[i - 1] * k, pts[i] * k, pts[i + 1] * k, r * k, v));
    return box;
  }
  function unionBox(a, b){ if (!a) return b; if (!b) return a; return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }; }

  // Мягкий край e (пиксели этого размера) → радиусы: сжать на пол-края, размыть дважды (почти гаусс)
  function edgeRadii(e){ if (!(e > 0)) return { er: 0, br: 0 }; return { er: Math.round(e * 0.5), br: Math.max(1, Math.round(e * 0.5)) }; }

  // Маска 0/255 в рамке: «Стереть» → 0, «Вернуть» → 255, иначе область заливки → 0, остальное → 255
  function binarize(lab, brush, bin, w, x0, y0, x1, y1){
    for (let y = y0; y <= y1; y++) for (let i = y * w + x0, e1 = y * w + x1; i <= e1; i++) { const b = brush[i]; bin[i] = b === 1 ? 0 : b === 2 ? 255 : (lab[i] ? 0 : 255); }
  }
  // Итоговая прозрачность в рамке rect: маска bin (0/255) → сжать на er → размыть br дважды → out (только в rect;
  // считается в рамке с запасом, черновики fg и tmp). bin не меняется.
  function compose(w, h, bin, fg, tmp, out, e, rect){
    const { er, br } = edgeRadii(e);
    let X0 = 0, Y0 = 0, X1 = w - 1, Y1 = h - 1;
    if (rect) { X0 = Math.max(0, rect.x0 | 0); Y0 = Math.max(0, rect.y0 | 0); X1 = Math.min(w - 1, rect.x1 | 0); Y1 = Math.min(h - 1, rect.y1 | 0); }
    if (X1 < X0 || Y1 < Y0) return;
    if (!er && !br) { for (let y = Y0; y <= Y1; y++) out.set(bin.subarray(y * w + X0, y * w + X1 + 1), y * w + X0); return; }
    const M = er + 2 * br + 1;
    const ex0 = Math.max(0, X0 - M), ey0 = Math.max(0, Y0 - M), ex1 = Math.min(w - 1, X1 + M), ey1 = Math.min(h - 1, Y1 + M);
    for (let y = ey0; y <= ey1; y++) fg.set(bin.subarray(y * w + ex0, y * w + ex1 + 1), y * w + ex0);
    if (er > 0) {   // сжать: пиксель остаётся, только если ближайший «фон» дальше er (расстояния двумя проходами — без окна)
      for (let y = ey0; y <= ey1; y++) {
        const r0 = y * w; let d = 255;
        for (let i = r0 + ex0, e1 = r0 + ex1; i <= e1; i++) { d = fg[i] ? (d < 255 ? d + 1 : 255) : 0; tmp[i] = d; }
        d = 255;
        for (let i = r0 + ex1, e0 = r0 + ex0; i >= e0; i--) { d = fg[i] ? (d < 255 ? d + 1 : 255) : 0; tmp[i] = (d < tmp[i] ? d : tmp[i]) <= er ? 0 : 255; }
      }
      const col = cols(w);
      col.fill(255, ex0, ex1 + 1);
      for (let y = ey0; y <= ey1; y++) for (let x = ex0, i = y * w + ex0; x <= ex1; x++, i++) { const d = tmp[i] ? (col[x] < 255 ? col[x] + 1 : 255) : 0; col[x] = d; fg[i] = d; }
      col.fill(255, ex0, ex1 + 1);
      for (let y = ey1; y >= ey0; y--) for (let x = ex0, i = y * w + ex0; x <= ex1; x++, i++) { const d = tmp[i] ? (col[x] < 255 ? col[x] + 1 : 255) : 0; col[x] = d; fg[i] = (d < fg[i] ? d : fg[i]) <= er ? 0 : 255; }
    }
    if (br > 0) {
      boxH(fg, tmp, w, ex0, ey0, ex1, ey1, br); boxV(tmp, fg, w, ex0, ey0, ex1, ey1, br, ey0, ey1, ex0, ex1);
      boxH(fg, tmp, w, ex0, ey0, ex1, ey1, br); boxV(tmp, out, w, ex0, ey0, ex1, ey1, br, Y0, Y1, X0, X1);
    } else {
      for (let y = Y0; y <= Y1; y++) for (let i = y * w + X0, e1 = y * w + X1; i <= e1; i++) out[i] = fg[i];
    }
  }
  // один общий черновик сумм по столбцам (растёт до самой широкой картинки; не создаётся на каждое нажатие)
  let colS = new Int32Array(0);
  const cols = w => (colS.length >= w ? colS : (colS = new Int32Array(w)));
  // размытие окном 2r+1 (скользящая сумма, у краёв рамки — среднее по тому, что есть)
  function boxH(src, dst, w, x0, y0, x1, y1, r){
    for (let y = y0; y <= y1; y++) {
      const o = y * w; let s = 0, c = 0;
      for (let k = x0; k <= Math.min(x1, x0 + r); k++) { s += src[o + k]; c++; }
      for (let x = x0; x <= x1; x++) {
        dst[o + x] = (s + (c >> 1)) / c | 0;
        const ad = x + r + 1, rm = x - r;
        if (ad <= x1) { s += src[o + ad]; c++; }
        if (rm >= x0) { s -= src[o + rm]; c--; }
      }
    }
  }
  // по столбцам — строка за строкой (суммы столбцов в черновике): память читается подряд; пишет только строки wy0…wy1, столбцы wx0…wx1
  function boxV(src, dst, w, x0, y0, x1, y1, r, wy0, wy1, wx0, wx1){
    const col = cols(w);
    col.fill(0, wx0, wx1 + 1);
    let c = 0;
    for (let k = y0; k <= Math.min(y1, y0 + r); k++) { for (let x = wx0, i = k * w + wx0; x <= wx1; x++, i++) col[x] += src[i]; c++; }
    for (let y = y0; y <= y1; y++) {
      if (y >= wy0 && y <= wy1) { const h2 = c >> 1; for (let x = wx0, i = y * w + wx0; x <= wx1; x++, i++) dst[i] = (col[x] + h2) / c | 0; }
      const ad = y + r + 1, rm = y - r;
      if (ad <= y1) { for (let x = wx0, i = ad * w + wx0; x <= wx1; x++, i++) col[x] += src[i]; c++; }
      if (rm >= y0) { for (let x = wx0, i = rm * w + wx0; x <= wx1; x++, i++) col[x] -= src[i]; c--; }
    }
  }

  // То же, но плитками 64×64: фильтры только там, где рядом граница (плитка смешанная или сосед другого цвета) — остальное
  // копируется как есть (у сплошного фона и сплошного предмета сжатие и размытие ничего не меняют). Запас фильтра ≤ 64.
  const TS = 64;
  let tileB = new Uint8Array(0);
  function composeTiled(w, h, bin, fg, tmp, out, e, rect){
    const { er, br } = edgeRadii(e);
    let X0 = 0, Y0 = 0, X1 = w - 1, Y1 = h - 1;
    if (rect) { X0 = Math.max(0, rect.x0 | 0); Y0 = Math.max(0, rect.y0 | 0); X1 = Math.min(w - 1, rect.x1 | 0); Y1 = Math.min(h - 1, rect.y1 | 0); }
    if (X1 < X0 || Y1 < Y0) return;
    if ((!er && !br) || er + 2 * br + 1 > TS) { compose(w, h, bin, fg, tmp, out, e, { x0: X0, y0: Y0, x1: X1, y1: Y1 }); return; }
    const tx0 = Math.max(0, (X0 / TS | 0) - 1), ty0 = Math.max(0, (Y0 / TS | 0) - 1), tx1 = Math.min((w - 1) / TS | 0, (X1 / TS | 0) + 1), ty1 = Math.min((h - 1) / TS | 0, (Y1 / TS | 0) + 1);
    const tw = tx1 - tx0 + 1, th = ty1 - ty0 + 1;
    if (tileB.length < tw * th) tileB = new Uint8Array(tw * th);
    // вид плитки: 1 — вся 0, 2 — вся 255, 3 — смешанная
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      let any0 = false, any1 = false;
      const ya = ty * TS, yb = Math.min(h, ya + TS), xa = tx * TS, xb = Math.min(w, xa + TS);
      for (let y = ya; y < yb && !(any0 && any1); y++) for (let i = y * w + xa, e1 = y * w + xb; i < e1; i++) { if (bin[i]) any1 = true; else any0 = true; if (any0 && any1) break; }
      tileB[(ty - ty0) * tw + tx - tx0] = any0 && any1 ? 3 : any0 ? 1 : 2;
    }
    for (let ty = Math.max(ty0, Y0 / TS | 0); ty <= Math.min(ty1, Y1 / TS | 0); ty++) for (let tx = Math.max(tx0, X0 / TS | 0); tx <= Math.min(tx1, X1 / TS | 0); tx++) {
      const v = tileB[(ty - ty0) * tw + tx - tx0];
      let need = v === 3;
      for (let dy = -1; dy <= 1 && !need; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = ty + dy, xx = tx + dx; if (yy < ty0 || yy > ty1 || xx < tx0 || xx > tx1) continue;
        if (tileB[(yy - ty0) * tw + xx - tx0] !== v) { need = true; break; }
      }
      const r = { x0: Math.max(X0, tx * TS), y0: Math.max(Y0, ty * TS), x1: Math.min(X1, tx * TS + TS - 1), y1: Math.min(Y1, ty * TS + TS - 1) };
      if (need) compose(w, h, bin, fg, tmp, out, e, r);
      else for (let y = r.y0; y <= r.y1; y++) out.fill(v === 1 ? 0 : 255, y * w + r.x0, y * w + r.x1 + 1);
    }
  }

  // Сеанс: пересчитать прозрачность копии в рамке (null — всё) после заливки / кисти / другого края; маска — с запасом в плитку
  function update(S, e, rect){
    const w = S.w, h = S.h;
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
    if (rect) { x0 = Math.max(0, rect.x0 | 0); y0 = Math.max(0, rect.y0 | 0); x1 = Math.min(w - 1, rect.x1 | 0); y1 = Math.min(h - 1, rect.y1 | 0); }
    if (x1 < x0 || y1 < y0) return null;
    const bx0 = Math.max(0, ((x0 / TS | 0) - 1) * TS), by0 = Math.max(0, ((y0 / TS | 0) - 1) * TS);
    const bx1 = Math.min(w - 1, ((x1 / TS | 0) + 2) * TS - 1), by1 = Math.min(h - 1, ((y1 / TS | 0) + 2) * TS - 1);
    binarize(S.lab, S.brush, S.bin, w, bx0, by0, bx1, by1);
    composeTiled(w, h, S.bin, S.fg, S.tmp, S.alpha, e, { x0, y0, x1, y1 });
    return { x0, y0, x1, y1 };
  }

  // Повторить все шаги сеанса на копии (отмена шага, другой допуск): ops — [{ t: 'f', x, y, tol, id } | { t: 's', v, r, pts }]
  // в пикселях слоя (полный размер); k — масштаб копии
  function replay(S, ops, k){
    reset(S);
    for (const o of ops) if (o.t === 's') strokePts(S.brush, S.w, S.h, o.pts, o.r, o.v, k);
    for (const o of ops) if (o.t === 'f') fill(S, o.x * k, o.y * k, o.tol, o.id);
  }

  // ═══ Полный размер: px — RGBA слоя W×H (меняется прозрачность на месте). Сначала кисти, потом области: где копия уверена —
  //     как на копии; полоса у границы (клетки копии, где фон и предмет рядом, + 1 клетка) — заново, заливкой от уверенного
  //     фона по настоящим пикселям. Возвращает долю убранного (0…1). ═══
  function applyFull(S, px, W, H, ops, e){
    const N = W * H, sw = S.w, sh = S.h, k = sw / W;
    const brushF = new Uint8Array(N);
    for (const o of ops) if (o.t === 's') strokePts(brushF, W, H, o.pts, o.r, o.v, 1);
    // клетки копии у границы фона (и соседние) — в S.tmp (S.fg — черновик)
    const lab = S.lab, edge = S.fg, band = S.tmp;
    edge.fill(0);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const i = y * sw + x, a = lab[i] !== 0;
      if (x < sw - 1 && (lab[i + 1] !== 0) !== a) { edge[i] = 1; edge[i + 1] = 1; }
      if (y < sh - 1 && (lab[i + sw] !== 0) !== a) { edge[i] = 1; edge[i + sw] = 1; }
    }
    band.fill(0);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      if (!edge[y * sw + x]) continue;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(sh - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(sw - 1, x + 1); xx++) band[yy * sw + xx] = 1;
    }
    const xm = new Int32Array(W), ym = new Int32Array(H);
    for (let x = 0; x < W; x++) xm[x] = Math.min(sw - 1, ((x + 0.5) * k) | 0);
    for (let y = 0; y < H; y++) ym[y] = Math.min(sh - 1, ((y + 0.5) * sh / H) | 0) * sw;
    const labF = new Uint8Array(N), unk = new Uint8Array(N);
    let nu = 0;
    for (let y = 0; y < H; y++) {
      const ry = ym[y], o = y * W;
      for (let x = 0; x < W; x++) { const c = ry + xm[x]; if (band[c]) { unk[o + x] = 1; nu++; } else labF[o + x] = lab[c]; }
    }
    if (nu) {
      const gc = new Uint8Array(N), q = new Int32Array(nu), seeds = S.seeds;
      const pass = (j, id) => {
        if (brushF[j] === 2) return false;
        const p = j * 4; if (px[p + 3] < 16) return true;
        const s = seeds[id]; if (!s) return false;
        let g = gc[j];
        if (!g) { const y = (j / W) | 0; g = Math.min(255, gradAt(px, W, H, j - y * W, y) + 1); gc[j] = g; }
        if (g - 1 > s.gmax) return false;
        const dr = px[p] - s.r, dg = px[p + 1] - s.g, db = px[p + 2] - s.b;
        return 2 * dr * dr + 4 * dg * dg + 3 * db * db <= s.t2 * 9;
      };
      let head = 0, tail = 0;
      for (let j = 0; j < N; j++) {
        if (!unk[j]) continue;
        const y = (j / W) | 0, x = j - y * W;
        let id = 0;
        if (x > 0 && !unk[j - 1] && labF[j - 1]) id = labF[j - 1];
        else if (x < W - 1 && !unk[j + 1] && labF[j + 1]) id = labF[j + 1];
        else if (y > 0 && !unk[j - W] && labF[j - W]) id = labF[j - W];
        else if (y < H - 1 && !unk[j + W] && labF[j + W]) id = labF[j + W];
        if (id && pass(j, id)) { labF[j] = id; unk[j] = 0; q[tail++] = j; }
      }
      while (head < tail) {
        const i = q[head++], id = labF[i], y = (i / W) | 0, x = i - y * W;
        if (x > 0 && unk[i - 1] && pass(i - 1, id)) { labF[i - 1] = id; unk[i - 1] = 0; q[tail++] = i - 1; }
        if (x < W - 1 && unk[i + 1] && pass(i + 1, id)) { labF[i + 1] = id; unk[i + 1] = 0; q[tail++] = i + 1; }
        if (y > 0 && unk[i - W] && pass(i - W, id)) { labF[i - W] = id; unk[i - W] = 0; q[tail++] = i - W; }
        if (y < H - 1 && unk[i + W] && pass(i + W, id)) { labF[i + W] = id; unk[i + W] = 0; q[tail++] = i + W; }
      }
      // что не дошло — предмет (unk не нужен дальше: labF там 0)
    }
    // итог: маска — прямо в brushF (кисти больше не нужны), черновики — unk и новый tmp, прозрачность — в labF
    binarize(labF, brushF, brushF, W, 0, 0, W - 1, H - 1);
    const fg = unk, tmp = new Uint8Array(N);
    composeTiled(W, H, brushF, fg, tmp, labF, e, null);
    let removed = 0;
    for (let i = 0, p = 3; i < N; i++, p += 4) { const a = labF[i]; if (a !== 255) { px[p] = (px[p] * a + 127) / 255 | 0; if (a < 128) removed++; } }
    return removed / N;
  }

  const api = { create, reset, fill, stroke, strokePts, binarize, compose, composeTiled, update, replay, applyFull, gradient, thresholds, edgeRadii, unionBox, MAX_ID };
  root.D37PhotoCut = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
