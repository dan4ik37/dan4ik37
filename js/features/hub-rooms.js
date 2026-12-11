// ═══════════════════════════════════════
//  🖥 СПИСОК СЕРВЕРОВ ИГР САЙТА (R-LATE-1204-01, владелец 04.12: «игрок создаёт сервер, на который можно присоединиться… чтобы сразу
//  как сервер делалось, что можно играть, и было видно в списке серверов»)
// ═══════════════════════════════════════
// У игр сайта на двоих и столов на 2–4 («Шахматы», «Дурак», «Одна!», «Шашки»… — GAMES[].players.via 'room' / 'table') комната уже есть:
// её открывает адрес #/games/<игра>/<код> (js/games/room.js, table.js) — кто вошёл первым, тот хозяин. Не было только СПИСКА: войти
// можно было лишь по ссылке. Здесь — общий список без базы и без SQL: присутствие в канале Realtime 'site-rooms-1' (как список комнат
// движка 'p2plobby' в join-p2p.js). Запись ставит вкладка хозяина: { g: игра, c: код, n: сколько внутри, u: номер аккаунта }.
//  • В списке только те серверы, куда МОЖНО войти: сама комната (room.js / table.js, событие d37:room) говорит, сколько человек
//    внутри; полная комната или начатая партия (экран ожидания пропал) — запись снимается, место освободилось — возвращается.
//  • Ушёл со страницы комнаты или закрыл вкладку — запись пропадает. Перезагрузил страницу комнаты — запись ставится снова
//    (свой сервер помнит sessionStorage).
// ВСЁ ИЗ КАНАЛА — ЧУЖОЕ И НЕ ПРОВЕРЕНО СЕРВЕРОМ (писать в канал может любой). Поэтому:
//  • время из записи не используется вообще: порядок — «где больше людей», дальше — кого эта страница увидела раньше; один ключ
//    присутствия — одна запись; тот же код от другого ключа не заменяет увиденный раньше;
//  • ник в записи не едет: показывается ник аккаунта, найденный по номеру u в профилях сайта, иначе — «гость»;
//  • игра сверяется с таблицей GAMES, код — шаблоном, числа обрезаются по правилам игры; текст рисуется только через textContent.
// Страницу игры рисует js/features/modepage.js (HUB_V2). Откат — HUB_V2 = false (этот файл тогда никто не зовёт).
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  if (root.D37SiteRooms) return;
  const CH = 'site-rooms-1', CODE_RE = /^[a-z0-9]{4,12}$/, UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, ABC = 'abcdefghjkmnpqrstuvwxyz23456789', KEEP = 'd37_srooms_mine';
  const client = () => { try { return (root.D37RT && D37RT.client && D37RT.client()) || (typeof sbClient !== 'undefined' && sbClient) || null; } catch (e) { return null; } };
  const gameOf = id => { try { const g = typeof GAMES !== 'undefined' && typeof id === 'string' ? GAMES.find(x => x.id === id) : null; return g && g.players && (g.players.via === 'room' || g.players.via === 'table') ? g : null; } catch (e) { return null; } };
  const newCode = () => { const b = new Uint8Array(6); try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 6; i++) b[i] = Math.random() * 256 | 0; } return Array.from(b, x => ABC[x % ABC.length]).join(''); };
  const tab = (() => { let k = ''; try { k = sessionStorage.getItem('d37_srooms_tab') || ''; } catch (e) {} if (!/^t[a-z0-9]{8}$/.test(k)) { k = 't' + Math.random().toString(36).slice(2, 10).padEnd(8, '0'); try { sessionStorage.setItem('d37_srooms_tab', k); } catch (e) {} } return k; })();
  const myUid = () => { try { return typeof currentUser !== 'undefined' && currentUser && UID_RE.test(String(currentUser.id)) ? String(currentUser.id) : ''; } catch (e) { return ''; } };
  const hash = (g, c) => '#/games/' + g + '/' + c;
  const go = h => { if (root.D37Route && D37Route.go) D37Route.go(h); else location.hash = h; };

  let ch = null, ok = false, rows = [], closeT = 0;
  let mine = null;          // свой сервер: { g, c, n (сколько внутри), m (мест), started, sawLobby }
  let listed = false;       // запись сейчас стоит в канале
  const subs = new Set(), firstSeen = new Map();   // ключ присутствия + код → когда эта страница увидела запись
  function entry(key, m){
    if (!m || typeof m !== 'object') return null;
    const g = gameOf(m.g), c = String(m.c || '');
    if (!g || !CODE_RE.test(c)) return null;
    const max = g.players.max || 2, n = Math.max(1, Math.min(max - 1, +m.n | 0));   // в списке — только серверы со свободным местом
    const sk = key + '/' + c; if (!firstSeen.has(sk)) firstSeen.set(sk, Date.now());
    return { game: g.id, code: c, uid: UID_RE.test(String(m.u || '')) ? String(m.u) : '', n, max, seen: firstSeen.get(sk), mine: key === tab };
  }
  function sync(){
    const out = new Map();
    let st = {}; try { st = (ch && ch.presenceState()) || {}; } catch (e) {}
    const live = new Set();
    for (const [key, metas] of Object.entries(st)) {
      const e = entry(key, (metas || []).slice(-1)[0]); if (!e) continue;   // один ключ присутствия — одна запись (последняя)
      live.add(key + '/' + e.code);
      const k = e.game + '/' + e.code, old = out.get(k);
      if (!old || e.seen < old.seen) out.set(k, e);   // тот же код от другого ключа не заменяет увиденный раньше
    }
    for (const k of [...firstSeen.keys()]) if (!live.has(k)) firstSeen.delete(k);
    rows = [...out.values()].sort((a, b) => b.n - a.n || a.seen - b.seen).slice(0, 200);
    for (const f of [...subs]) { try { f(); } catch (e) {} }
  }
  // запись ставится, только пока на сервер можно войти: хозяин на странице комнаты, есть место, партия не начата
  const here = () => { if (!mine) return false; const h = hash(mine.g, mine.c); try { return location.hash === h || (root.D37Route && D37Route.toPath && location.pathname === D37Route.toPath(h)); } catch (e) { return false; } };
  const open4 = () => !!mine && here() && mine.n < mine.m && !mine.started;
  let sent = '';
  function track(){
    if (!ch || !ok) return;
    const want = open4() ? JSON.stringify({ g: mine.g, c: mine.c, n: mine.n, u: myUid() }) : '';
    if (want === sent) return;
    sent = want; listed = !!want;
    try { const r = want ? ch.track(JSON.parse(want)) : ch.untrack(); r && r.catch && r.catch(() => {}); } catch (e) {}
  }
  function open(){
    clearTimeout(closeT);
    if (ch) return true;
    const c = client(); if (!c) return false;
    try {
      sent = '';
      ch = c.channel(CH, { config: { presence: { key: tab } } });
      ch.on('presence', { event: 'sync' }, sync);
      ch.subscribe(s => { if (s === 'SUBSCRIBED') { ok = true; sent = ''; track(); sync(); } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') ok = false; });
    } catch (e) { ch = null; return false; }
    return true;
  }
  function idle(){   // никто не смотрит и сервера нет — канал не держим
    clearTimeout(closeT);
    if (mine || subs.size) return;
    closeT = setTimeout(() => { if (mine || subs.size || !ch) return; const c = client(); try { c && c.removeChannel && c.removeChannel(ch); } catch (e) {} ch = null; ok = false; rows = []; sent = ''; listed = false; firstSeen.clear(); }, 8000);
  }
  const keep = v => { try { if (v) sessionStorage.setItem(KEEP, JSON.stringify(v)); else sessionStorage.removeItem(KEEP); } catch (e) {} };
  function host(game, code){
    const g = gameOf(game); if (!g || !CODE_RE.test(code)) return false;
    mine = { g: game, c: code, n: 1, m: g.players.max || 2, started: false, sawLobby: false };
    keep({ g: game, c: code });
    if (open()) track();
    watchStart();
    return true;
  }
  let startT = 0;
  function unhost(){ if (!mine) return; mine = null; keep(null); clearInterval(startT); startT = 0; track(); idle(); }
  // комната сама говорит, сколько в ней человек (room.js / table.js)
  root.addEventListener && root.addEventListener('d37:room', ev => {
    const d = ev && ev.detail; if (!mine || !d || d.game !== mine.g || d.code !== mine.c) return;
    if (d.closed) { if (!here()) unhost(); else { mine.n = mine.m; track(); } return; }   // комната закрылась (занято, ушёл) — запись снять
    mine.n = Math.max(1, Math.min(mine.m, +d.n | 0));
    track();
  });
  // партия началась — экран ожидания комнаты (.tb-lobby стола, .ct-lobby комнаты на двоих) пропал; вернулся — сервер снова ждёт игроков
  function watchStart(){
    clearInterval(startT);
    startT = setInterval(() => {
      if (!mine) { clearInterval(startT); startT = 0; return; }
      const lobby = !!document.querySelector('.tb-lobby, .ct-lobby, .kr-lobby:not([hidden])');   // .kr-lobby — «Крокодил» (прячет экран ожидания атрибутом hidden)
      if (lobby) mine.sawLobby = true;
      const started = mine.sawLobby && !lobby;
      if (started !== mine.started) { mine.started = started; track(); }
    }, 1500);
  }
  // ушёл со страницы комнаты — запись снять; перезагрузил страницу комнаты — поставить снова
  function restore(){
    if (mine) { if (!here()) unhost(); else track(); return; }
    let k = null; try { k = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); } catch (e) {}
    if (!k || !gameOf(k.g) || !CODE_RE.test(String(k.c || ''))) return;
    mine = { g: k.g, c: k.c, n: 1, m: gameOf(k.g).players.max || 2, started: false, sawLobby: false };
    if (!here()) { mine = null; keep(null); return; }
    if (open()) track();
    watchStart();
  }
  if (root.addEventListener) {
    root.addEventListener('d37:route', () => setTimeout(restore, 600));
    root.addEventListener('load', () => setTimeout(restore, 1500));
  }

  // ники хозяев — только из профилей сайта по номеру аккаунта (запись канала ник не несёт); нет аккаунта — «гость»
  const nicks = new Map(); let asking = false;
  async function askNicks(){
    const need = [...new Set(rows.map(r => r.uid).filter(u => u && !nicks.has(u)))].slice(0, 50);
    if (!need.length || asking || typeof sbProfiles !== 'function') return;
    asking = true;
    try {
      const r = await (await sbProfiles()).select('id,nick').in('id', need);
      for (const u of need) nicks.set(u, '');
      for (const p of (r && r.data) || []) nicks.set(String(p.id), String(p.nick || '').slice(0, 24));
    } catch (e) { for (const u of need) nicks.set(u, ''); }
    asking = false;
    for (const f of [...subs]) { try { f(); } catch (e) {} }
  }
  const nickOf = r => (r.uid && nicks.get(r.uid)) || '';

  // смотреть список: fn() зовётся при каждом изменении; возвращает «перестать»
  function watch(fn){ subs.add(fn); open(); return () => { subs.delete(fn); idle(); }; }
  const list = game => { const l = rows.filter(r => !game || r.game === game); askNicks(); return l; };
  const avail = () => !!client();
  function create(game, pub){
    if (!gameOf(game)) return '';
    const code = newCode();
    if (pub) host(game, code); else if (mine) unhost();
    go(hash(game, code));
    return code;
  }
  function join(game, code){ code = String(code || '').toLowerCase(); if (!gameOf(game) || !CODE_RE.test(code)) return false; go(hash(game, code)); return true; }
  // «Играть с людьми»: есть чужой сервер со свободным местом — туда, где людей больше; нет — свой, он сразу виден в списке
  function quick(game){
    const r = list(game).find(x => !x.mine);
    if (r) { join(game, r.code); return { code: r.code, fresh: false }; }
    return { code: create(game, true), fresh: true };
  }

  root.D37SiteRooms = { gameOf, avail, watch, list, host, unhost, create, join, quick, newCode, nickOf, CODE_RE, get mine(){ return mine; }, get listed(){ return listed; }, _entry: entry };
})();
