// ═══════════════════════════════════════
//  🖥 СПИСОК СЕРВЕРОВ ИГР САЙТА (R-LATE-1204-01, владелец 04.12: «игрок создаёт сервер, на который можно присоединиться… чтобы сразу
//  как сервер делалось, что можно играть, и было видно в списке серверов»)
// ═══════════════════════════════════════
// У игр сайта на двоих и столов на 2–4 («Шахматы», «Дурак», «Одна!», «Шашки»… — GAMES[].players.via 'room' / 'table') комната уже есть:
// её открывает адрес #/games/<игра>/<код> (js/games/room.js, table.js) — кто вошёл первым, тот хозяин. Не было только СПИСКА: войти
// можно было лишь по ссылке. Здесь — общий список без базы и без SQL: присутствие в канале Realtime 'site-rooms-1' (как список комнат
// движка 'p2plobby' в join-p2p.js). Запись ставит вкладка хозяина, пока он в своей комнате: { g: игра, c: код, n: ник, t: когда }.
// Ушёл из комнаты или закрыл вкладку — запись пропадает сама. Сколько человек внутри, список не знает (это знает только сама игра):
// полная комната скажет «занято» при входе.
// Всё из канала — чужое: игра сверяется с таблицей GAMES, код — шаблоном, ник режется и рисуется только через textContent.
// Страницу игры рисует js/features/modepage.js (HUB_V2). Откат — HUB_V2 = false (этот файл тогда никто не зовёт).
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  if (root.D37SiteRooms) return;
  const CH = 'site-rooms-1', CODE_RE = /^[a-z0-9]{4,12}$/, ABC = 'abcdefghjkmnpqrstuvwxyz23456789', STALE = 3 * 3600e3;
  const client = () => { try { return (root.D37RT && D37RT.client && D37RT.client()) || (typeof sbClient !== 'undefined' && sbClient) || null; } catch (e) { return null; } };
  const gameOf = id => { try { const g = typeof GAMES !== 'undefined' && typeof id === 'string' ? GAMES.find(x => x.id === id) : null; return g && g.players && (g.players.via === 'room' || g.players.via === 'table') ? g : null; } catch (e) { return null; } };
  const newCode = () => { const b = new Uint8Array(6); try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 6; i++) b[i] = Math.random() * 256 | 0; } return Array.from(b, x => ABC[x % ABC.length]).join(''); };
  const tab = (() => { let k = ''; try { k = sessionStorage.getItem('d37_srooms_tab') || ''; } catch (e) {} if (!/^t[a-z0-9]{8}$/.test(k)) { k = 't' + Math.random().toString(36).slice(2, 10).padEnd(8, '0'); try { sessionStorage.setItem('d37_srooms_tab', k); } catch (e) {} } return k; })();
  const myNick = () => { try { if (typeof currentProfile !== 'undefined' && currentProfile && currentProfile.nick) return String(currentProfile.nick).slice(0, 24); } catch (e) {} return 'Гость'; };
  const hash = (g, c) => '#/games/' + g + '/' + c;
  const go = h => { if (root.D37Route && D37Route.go) D37Route.go(h); else location.hash = h; };

  let ch = null, ok = false, mine = null, rows = [], closeT = 0;
  const subs = new Set();
  function entry(key, m){
    if (!m || typeof m !== 'object') return null;
    const g = gameOf(m.g), c = String(m.c || ''), t = +m.t || 0;
    if (!g || !CODE_RE.test(c) || !(t > 0) || Date.now() - t > STALE) return null;
    let n = String(m.n || 'Игрок').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 24) || 'Игрок';
    try { if (root.D37Phone && D37Phone.clean) n = String(D37Phone.clean(n)).slice(0, 24); } catch (e) {}
    return { game: g.id, code: c, nick: n, at: t, max: g.players.max || 2, mine: key === tab };
  }
  function sync(){
    const out = new Map();
    let st = {}; try { st = (ch && ch.presenceState()) || {}; } catch (e) {}
    for (const [key, metas] of Object.entries(st)) {
      const e = entry(key, (metas || []).slice(-1)[0]); if (!e) continue;
      const k = e.game + '/' + e.code, old = out.get(k);
      if (!old || e.at < old.at) out.set(k, e);   // один код — одна строка (первый, кто его занял)
    }
    rows = [...out.values()].sort((a, b) => a.at - b.at).slice(0, 200);
    for (const f of [...subs]) { try { f(); } catch (e) {} }
  }
  function track(){ if (!ch || !ok) return; try { const r = mine ? ch.track(mine) : ch.untrack(); r && r.catch && r.catch(() => {}); } catch (e) {} }
  function open(){
    clearTimeout(closeT);
    if (ch) return true;
    const c = client(); if (!c) return false;
    try {
      ch = c.channel(CH, { config: { presence: { key: tab } } });
      ch.on('presence', { event: 'sync' }, sync);
      ch.subscribe(s => { if (s === 'SUBSCRIBED') { ok = true; track(); sync(); } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') ok = false; });
    } catch (e) { ch = null; return false; }
    return true;
  }
  function idle(){   // никто не смотрит и сервера нет — канал не держим
    clearTimeout(closeT);
    if (mine || subs.size) return;
    closeT = setTimeout(() => { if (mine || subs.size || !ch) return; const c = client(); try { c && c.removeChannel && c.removeChannel(ch); } catch (e) {} ch = null; ok = false; rows = []; }, 8000);
  }
  // свой сервер в списке — пока хозяин на странице своей комнаты
  const here = () => { if (!mine) return false; const h = hash(mine.g, mine.c); try { return location.hash === h || (root.D37Route && D37Route.toPath && location.pathname === D37Route.toPath(h)); } catch (e) { return false; } };
  function host(game, code){
    if (!gameOf(game) || !CODE_RE.test(code)) return false;
    mine = { g: game, c: code, n: myNick(), t: Date.now() };
    if (open()) track();
    return true;
  }
  function unhost(){ if (!mine) return; mine = null; track(); idle(); }
  root.addEventListener && root.addEventListener('d37:route', () => setTimeout(() => { if (mine && !here()) unhost(); }, 600));

  // смотреть список: fn() зовётся при каждом изменении; возвращает «перестать»
  function watch(fn){ subs.add(fn); open(); return () => { subs.delete(fn); idle(); }; }
  const list = game => rows.filter(r => !game || r.game === game);
  const avail = () => !!client();
  function create(game, pub){
    if (!gameOf(game)) return '';
    const code = newCode();
    if (pub) host(game, code);
    go(hash(game, code));
    return code;
  }
  function join(game, code){ code = String(code || '').toLowerCase(); if (!gameOf(game) || !CODE_RE.test(code)) return false; go(hash(game, code)); return true; }
  // «Играть с людьми»: есть чужой открытый сервер — на самый давний (там дольше всех ждут); нет — свой, он сразу виден в списке
  function quick(game){
    const r = list(game).find(x => !x.mine);
    if (r) { join(game, r.code); return { code: r.code, fresh: false }; }
    return { code: create(game, true), fresh: true };
  }

  root.D37SiteRooms = { gameOf, avail, watch, list, host, unhost, create, join, quick, newCode, CODE_RE, get mine(){ return mine; }, _entry: entry };
})();
