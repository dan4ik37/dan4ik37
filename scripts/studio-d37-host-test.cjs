// «Студия 3D» на нашем движке, сторона страницы (lane S, js/games/studio3d-d37.js HOST_SIDE) — в node, без браузера и без
// движка: настоящие js/engine/modes.js и js/games/studio3d-play.js считают режим через прослойку, вместо движка — список
// команд, которые ему ушли (game studio host …), и события, которые он прислал бы (state, touch, died, near, use).
// Проверяет: «Обби» — отсчёт (замри), старт (появись у точки, повёрнут), финиш забирает режим; «Сбор монет» — монетка
// убирается в мире движка и возвращается как была, документ редактора не тронут; смерть — правило режима (через сколько и
// куда); Game.* из скриптов доходит до режима; [E] и клик — событиями в скрипты; чужой текст — только textContent.
// Запуск из корня сайта: node scripts/studio-d37-host-test.cjs
const fs = require('fs'), path = require('path'), vm = require('vm');
const SITE = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 600)); } };
// ── крошечная страница: элементы с детьми, классами и поиском по одному классу ──
function el(tag = 'div'){
  const e = { tagName: tag.toUpperCase(), children: [], parent: null, hidden: false, dataset: {}, style: {}, _cls: new Set(), _html: '', textContent: '', _ev: {},
    classList: { add: (...c) => c.forEach(x => e._cls.add(x)), remove: (...c) => c.forEach(x => e._cls.delete(x)), toggle: (c, on) => { if (on === undefined ? !e._cls.has(c) : on) e._cls.add(c); else e._cls.delete(c); }, contains: c => e._cls.has(c) },
    get className(){ return [...e._cls].join(' '); }, set className(v){ e._cls = new Set(String(v).split(/\s+/).filter(Boolean)); },
    get innerHTML(){ return e._html; }, set innerHTML(v){ e._html = String(v); e.htmlSets = (e.htmlSets || 0) + 1; },
    appendChild(c){ c.parent = e; c.parentElement = e; e.children.push(c); return c; }, remove(){ if (e.parent) e.parent.children = e.parent.children.filter(x => x !== e); e.parent = null; },
    addEventListener(k, f){ (e._ev[k] = e._ev[k] || []).push(f); }, removeEventListener(){}, setAttribute(){}, insertAdjacentHTML(){}, get offsetWidth(){ return 1; }, get isConnected(){ return true; },
    closest(){ return null; },
    querySelector(sel){ return e.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel){ const want = sel.split(',').map(s => s.trim().split(/\s+/).pop().replace(/^\./, '')), out = []; const walk = n => { for (const c of n.children) { if (want.some(w => c._cls.has(w))) out.push(c); walk(c); } }; walk(e); return out; } };
  return e;
}
globalThis.window = globalThis;
globalThis.document = { createElement: el, getElementById: () => ({}), head: el(), visibilityState: 'visible' };
globalThis.matchMedia = () => ({ matches: false });
let CLOCK = 100000; Object.defineProperty(globalThis, 'performance', { value: { now: () => CLOCK }, configurable: true });   // часы страницы — свои (табло рисуется не чаще раза в 110 мс)
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
globalThis.STUDIO_D37 = true;
globalThis.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
for (const f of ['js/engine/core.js', 'js/engine/modes.js', 'js/engine/views.js', 'js/games/studio3d-play.js', 'js/games/studio3d-d37.js'])
  vm.runInThisContext(fs.readFileSync(path.join(SITE, f), 'utf8'), { filename: f });
const E = globalThis.D37E, T = E.studioD37._test;
ok(!!T && (E.studioPlay || []).some(x => x.id === 'play'), 'модуль игры и прослойка загружены');

// ── документ редактора (как scene.js: all / get / children / descendants / serialize / box) ──
function scene(objs, settings){
  const list = objs.map(o => ({ parent: null, ...o }));
  const SC = { settings, all: () => list.slice(), get: id => list.find(o => o.id === id) || null, children: o => list.filter(c => c.parent === o.id), descendants: o => list.filter(c => c.parent === o.id),
    serialize: l => l.map(o => JSON.parse(JSON.stringify(o))),
    box: o => ({ min: { x: o.pos[0] - o.size[0] / 2, y: o.pos[1] - o.size[1] / 2, z: o.pos[2] - o.size[2] / 2 }, max: { x: o.pos[0] + o.size[0] / 2, y: o.pos[1] + o.size[1] / 2, z: o.pos[2] + o.size[2] / 2 } }) };
  return SC;
}
function game(objs, settings){
  const SC = scene(objs, settings), stage = el(), hud = el(); hud.className = 's3-hud s3d-hud'; stage.appendChild(hud);
  for (const c of ['s3-tags', 's3-stats', 's3-health', 's3-labels']) { const x = el(); x.className = c; hud.appendChild(x); if (c === 's3-health') { const i = el('i'); i.className = 'i'; x.appendChild(i); x.querySelector = () => i; } }
  const use = el('button'); use.className = 's3d-use'; use.hidden = true; stage.appendChild(use);
  const toastEl = el(); toastEl.className = 's3d-toast'; stage.appendChild(toastEl);
  const sent = [], prints = [], evs = [];
  const H = { studio: { host: l => sent.push(...JSON.parse(JSON.stringify(l))), cmd: l => sent.push(...l.map(c => ({ script: c }))), use: () => sent.push({ t: 'USE' }), click: () => sent.push({ t: 'CLICK' }) } };
  const api = { ed: { SC, box: el(), q: () => null, R: { T: null } }, print: (t, k) => prints.push(String(t)), msg(){}, setBottom(){} };
  const pl = T.boot(api, stage, H);
  pl.SH = { want: { touched: new Set(), touchEnded: new Set(), clicked: new Set() }, event: (ev, d) => evs.push([ev, d]), tick(){}, sync(){}, stop(){} };
  const sp = objs.find(o => o.cls === 'Spawn'); pl.me = sp ? [sp.pos[0], sp.pos[1] + .25, sp.pos[2]] : [0, 0, 0];
  T.startMode(pl);
  const frames = (sec, dt = 1 / 30) => { let t = pl.last || 1000; for (let i = 0; i < Math.round(sec / dt); i++) { t += dt * 1000; CLOCK += dt * 1000; T.frame(t); } };
  const take = () => sent.splice(0);
  return { SC, pl, stage, hud, use, sent, prints, evs, frames, take, M: () => E.s3play._test.state().M, before: JSON.stringify(objs) };
}
const BASE = [{ id: 'g', cls: 'Part', pos: [0, -.5, 0], size: [80, 1, 80] }, { id: 'sp', cls: 'Spawn', pos: [4, .2, 6], rot: [0, 90, 0], size: [6, .4, 6] }];

// ═══ «Обби»: отсчёт → старт → финиш ═══
{
  const G = game([...BASE, { id: 'fin', cls: 'Part', pos: [0, .3, -20], size: [6, .6, 6], touch: 'finish' }], { game: { mode: 'obby', count: 3, time: 0 } });
  ok(G.pl.mod && G.M()?.cfg.mode === 'obby' && G.M().phase === 'count', 'обби: режим запущен, идёт отсчёт', G.M()?.phase);
  G.frames(.1);
  let h = G.take();
  const spw = h.find(c => c.t === 'spawn');
  ok(h.some(c => c.t === 'freeze' && c.on === true), 'обби: на отсчёте движку — «замри»', h);
  ok(spw && Math.abs(spw.at[0] - 4) < 1e-6 && Math.abs(spw.at[1] - .45) < 1e-6 && Math.abs(spw.at[2] - 6) < 1e-6 && Math.abs(spw.yaw - Math.PI / 2) < 1e-6, 'обби: появиться на точке появления, лицом куда она повёрнута', spw);
  ok(h.some(c => c.t === 'take' && c.list.join() === 'finish'), 'обби: финиш считает режим (движку — «не трогай»)', h);
  ok(G.hud.querySelector('.s3x-mhud') && /Обби/.test(G.hud.querySelector('.s3x-mhud').innerHTML) && G.hud.querySelector('.s3x-count'), 'обби: табло и отсчёт нарисованы в окне нашего движка');
  G.frames(3.2);
  h = G.take();
  ok(G.M().phase === 'play' && h.some(c => c.t === 'freeze' && c.on === false), 'обби: старт — «отомри»', [G.M().phase, h]);
  ok(G.evs.some(e => e[0] === 'roundStart') && G.evs.some(e => e[0] === 'game' && e[1].s.mode === 'obby' && e[1].s.phase === 'play'), 'обби: скриптам — RoundStart и состояние Game.*');
  G.frames(2);
  T.studioEv({ ev: 'touch', on: ['fin'], off: [] });
  G.frames(.2);
  ok(G.M().player('me')?.fin > 0 && G.M().player('me').score === 10, 'обби: касание финиша от движка — финиш у режима, 10 очков', G.M().player('me'));
  ok(G.M().phase === 'end' || G.M().phase === 'over', 'обби: один игрок добежал — раунд окончен', G.M().phase);
  ok(G.stage.querySelector('.s3x-win'), 'обби: окно итогов — в окне нашего движка');
  T.end();
  ok(JSON.stringify(G.SC.all().map(o => ({ ...o, parent: undefined }))).length > 0 && G.SC.all().length === 3, 'обби: документ редактора тот же');
}

// ═══ «Сбор монет»: монетку считает режим, в мире движка она исчезает и возвращается ═══
{
  const coin = { id: 'c1', cls: 'Part', shape: 'cyl', pos: [2, 1, 0], size: [.3, 1.2, 1.2], touch: 'coin', collide: false, color: '#f5cd30' };
  const G = game([...BASE, coin], { game: { mode: 'coins', count: 0, coinBack: 5, goal: 0, time: 0 } });
  G.frames(.2);
  ok(G.take().some(c => c.t === 'take' && c.list.join() === 'coin') && G.M().phase === 'play', 'монеты: монетку считает режим', G.M().phase);
  T.studioEv({ ev: 'touch', on: ['c1'], off: [] });
  G.frames(.1);
  let h = G.take();
  ok(G.M().player('me').score === 1 && h.some(c => c.t === 'destroy' && c.id === 'c1'), 'монеты: +1 и «убери монетку» движку', h);
  ok(G.pl.SCF.get('c1') === null && G.SC.get('c1'), 'монеты: в игре монетки нет, в документе редактора — на месте');
  T.studioEv({ ev: 'touch', on: ['c1'], off: [] });
  ok(G.M().player('me').score === 1, 'монеты: убранную монетку второй раз не взять');
  G.frames(5.3);
  h = G.take();
  const back = h.find(c => c.t === 'add');
  ok(back && back.obj.id === 'c1' && back.obj.cls === 'Part' && back.obj.touch === 'coin' && back.obj.shape === 'cyl' && back.obj.collide === false, 'монеты: через 5 с — «верни как была»', back);
  ok(G.pl.SCF.get('c1'), 'монеты: в игре монетка снова есть');
  T.end();
}

// ═══ Смерть: правило режима — через сколько и куда; жизни кончились — до конца раунда ═══
{
  const G = game([...BASE, { id: 'k1', cls: 'Part', pos: [0, 1, -10], size: [4, 1, 4], touch: 'check', order: 1 }, { id: 'fin', cls: 'Part', pos: [0, .3, -20], size: [6, .6, 6], touch: 'finish' }], { game: { mode: 'race', count: 0, respawn: 4, laps: 1 } });
  G.frames(.2); G.take();
  T.studioEv({ ev: 'touch', on: ['k1'], off: [] });
  ok(G.M().player('me').cp === 1, 'гонка: чекпоинт от движка засчитан', G.M().player('me'));
  T.studioEv({ ev: 'died' });
  let h = G.take();
  const df = h.find(c => c.t === 'deadfor'), ss = h.find(c => c.t === 'setspawn');
  ok(df && df.s === 4, 'гонка: вернёшься через 4 с — как задано в режиме', h);
  ok(ss && Math.abs(ss.at[0]) < 1e-6 && Math.abs(ss.at[1] - 1.55) < 1e-6 && Math.abs(ss.at[2] + 10) < 1e-6, 'гонка: вернёшься к последнему чекпоинту', ss);
  ok(G.evs.some(e => e[0] === 'died'), 'скриптам — событие смерти');
  T.studioEv({ ev: 'respawned' });
  ok(G.pl.dead === 0, 'после возвращения — жив');
  T.end();
}

// ═══ Game.* из скриптов, [E], клик, чужой текст ═══
{
  const G = game([...BASE, { id: 'door', cls: 'Part', pos: [2, 2, 0], size: [1, 4, 3] }], { game: { mode: 'coins', count: 0 } });
  G.frames(.2); G.take();
  T.cmd(G.pl, { t: 'mode', cmd: 'score', pid: 'me', n: 5 });
  ok(G.M().player('me').score === 5, 'Game.AddScore из скрипта — в режим');
  T.cmd(G.pl, { t: 'prompt', id: 'door', text: 'Открыть', hold: 0 });
  T.cmd(G.pl, { t: 'want', ev: 'clicked', id: 'door', on: true });
  T.cmd(G.pl, { t: 'want', ev: 'heartbeat', on: true });
  G.frames(.1);
  const h = G.take();
  ok(h.filter(c => c.script).map(c => c.script.t + ':' + (c.script.ev || '')).join() === 'prompt:,want:clicked' && G.pl.clicks.has('door'), '[E] и клик: Prompt и Clicked уходят движку (heartbeat — нет)', h);
  const evil = '<img src=x onerror=alert(1)>';
  T.studioEv({ ev: 'near', id: 'door', text: evil, hold: 0 });
  ok(!G.use.hidden && G.use.textContent.includes(evil.slice(0, 20)) && !G.use.htmlSets, '[E]: подсказка показана, чужой текст — только textContent', [G.use.textContent, G.use.htmlSets]);
  T.studioEv({ ev: 'use', id: 'door', prompt: true, click: true });
  ok(G.evs.some(e => e[0] === 'prompt' && e[1].id === 'door' && e[1].player === 'me') && G.evs.some(e => e[0] === 'clicked' && e[1].id === 'door'), '[E]: движок сказал «использовал» — скрипту prompt и clicked');
  T.studioEv({ ev: 'near', id: '' });
  ok(G.use.hidden, '[E]: отошёл — подсказки нет');
  T.studioEv({ ev: 'state', p: [1, 2, 3], hp: 80, max: 100, yaw: 1.25, npcs: [['z1', 5, 0, 5], ['bad', 'x', 0, 0], 7] });
  ok(G.pl.yaw === 1.25 && G.pl.npcs.length === 1 && G.pl.me[2] === 3, 'состояние движка: место, взгляд, NPC (мусор отброшен)', G.pl.npcs);
  T.end();
}
console.log(`\nstudio-d37-host-test: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
