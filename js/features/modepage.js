// ═══════════════════════════════════════
//  📄 СТРАНИЦА РЕЖИМА / ИГРЫ, как в Roblox (T-171, владелец 19.11: «страница-комната каждого режима: описание, картинки и видео,
//  кнопка „Играть“, автор, сколько играют, рекорды…»)
// ═══════════════════════════════════════
// Адрес: /hub/mode/<id> (раздел /hub уже открывается оболочкой сайта — новых правил адресов не нужно).
//   <id> — игра сайта (id из GAMES, js/features/games.js): chess, kletochki, world…
//          e-play / e-creative / e-klet — режимы нового движка (плитки /hub)
//          ugc-<id> / unity-<id> — игра игрока (каталоги ugc_games / unity_games, только опубликованные)
// На странице: картинка и описание, метка возраста, «▶ Играть», кто играет сейчас (общее «кто онлайн» — только те, кто сам показывает,
// чем занят; ник открывает общую мини-карточку — «Присоединиться» там по тем же правилам возраста), комнаты (T-174 — список лобби
// движка прямо на странице и ссылка «Все комнаты»), рекорды (game_top — у игр с таблицей рекордов), для игр игроков — автор и
// «🔔 Следить» (T-170). Видео — когда оно есть в MEDIA (пока пусто: роликов по режимам нет).
// Куда ведут ссылки сюда: «ⓘ» на карточке игры в каталоге и на плитках /hub (.md-dot[data-md]), «Игры игроков».
// Чужой текст (ники, названия и описания игр игроков) — только textContent. Откат — MODE_PAGE = false (js/core/config.js).
// HUB_V2 (R-LATE-1203-09, владелец 03.12: «у режима должна быть подкладка — не сразу играть, а как в РБ зайти»): карточки меню /hub ведут
// сюда; страница плотнее (класс md2), под названием — «сейчас играют», у главного мира — «Где появиться», «Твой путь», сохранение,
// графика и «Как играть» (то, что было в большой плитке «Играть»), комнаты стоят первыми. Откат — HUB_V2 = false: страница как раньше.
(() => {
  'use strict';
  const ON = () => { try { return typeof MODE_PAGE === 'undefined' || !!MODE_PAGE; } catch (e) { return true; } };
  if (window.D37Mode) return;
  const M = window.D37Mode = {};
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sb = () => (typeof sbClient !== 'undefined' && sbClient) || null;
  const go = href => { if (window.D37Route?.go) D37Route.go(href); else location.href = href; };
  const ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/i;
  const V2 = () => { try { return !!(window.D37Hub && D37Hub.v2 && D37Hub.v2() && window.D37Hub2); } catch (e) { return false; } };
  // адрес кнопки — только свой раздел сайта («/…» или «#/…»), без пробелов, кавычек и схем
  const safeHref = h => (/^(\/|#\/)[A-Za-z0-9/_.%?=&#-]*$/.test(String(h || '')) && !String(h).startsWith('//') ? String(h) : '/play');
  // ролики и дополнительные картинки по режимам: { '<id>': { video: '<id ролика YouTube>', shots: ['img/…'] } } — заполняется по мере появления
  const MEDIA = {};
  const ENGINE = {
    'e-play': { tile: 'play', join: '', rules: '', img2: 'img/news/ep7-camp.webp' },   // img2 — картинка страницы при HUB_V2 (настоящий кадр игры)
    'e-creative': { tile: 'creative', join: '', rules: '', img2: 'img/news/ep9-meteor.webp' },
    'e-klet': { tile: 'klet', join: 'klet2', rules: '/games/kletochki', img2: 'img/games/kletochki.png' },
    'e-hole2': { tile: 'hole2', join: 'hole2', rules: '/games/hole', img: 'img/games/hole.png' },   // T-176 S3: «Чёрная дыра 2» движка, комнаты — как у klet2
  };
  M.href = id => '/hub/mode/' + encodeURIComponent(id);
  const ageMax = () => { let g = 'unknown'; try { g = window.D37Age ? window.D37Age.group() : 'unknown'; } catch (e) {} return g === 'teen16' || g === 'adult' ? 16 : 12; };

  // ═══ Что за режим ═══
  async function resolve(id){
    id = String(id || '');
    if (!ID_RE.test(id)) return null;
    if (ENGINE[id]) {
      const t = (window.D37Hub?.TILES || []).find(x => x.id === ENGINE[id].tile); if (!t) return null;
      const v2 = V2(), t2 = v2 && window.D37Hub2.ENGINE[id] || null;
      return { id, kind: 'engine', title: t2 ? t2.title : t.title, icon: t.icon, desc: t.sub, play: t.href, join: ENGINE[id].join, rules: ENGINE[id].rules, age: t.age || '', img: ENGINE[id].img || (v2 && ENGINE[id].img2) || '', lead: 'Режим нового движка D37' };
    }
    const ug = /^(ugc|unity)-(.{1,36})$/.exec(id);
    if (ug) {
      if (!sb()) return null;
      const table = ug[1] === 'ugc' ? 'ugc_games' : 'unity_games', gid = ug[2];
      try {
        const cols = 'id,title,icon,descr,author,plays,likes,updated_at,status' + (table === 'ugc_games' ? ',kind' : '');
        // метка возраста игры игрока — то же правило, что в каталоге «Игры игроков» (hub-catalog.js): до 16 лет и без возраста — до 12+
        let res = await sb().from(table).select(cols + ',age_rating').eq('id', gid).eq('status', 'public').limit(1);
        if (res.error) res = await sb().from(table).select(cols).eq('id', gid).eq('status', 'public').limit(1);   // старая база без колонки метки
        const g = res.data && res.data[0]; if (!g) return null;
        const rate = g.age_rating == null ? null : +g.age_rating;
        if (rate != null && rate > ageMax()) return { id, kind: 'age', age: rate + '+' };   // не по возрасту: ни названия, ни описания
        let nick = 'игрок';
        try { if (typeof sbProfiles === 'function') { const r = await (await sbProfiles()).select('nick').eq('id', g.author).limit(1); nick = (r.data && r.data[0] && r.data[0].nick) || nick; } } catch (e) {}
        const play = table === 'unity_games' ? '#/games/unity/play/' + encodeURIComponent(g.id) : (g.kind === 'place' ? '#/games/studio3d/play/' : g.kind === 'arena' ? '#/games/studio/arena/play/' : '#/games/studio/play/') + encodeURIComponent(g.id);
        return { id, kind: 'player', title: String(g.title || 'Игра').slice(0, 60), icon: String(g.icon || '🎮').slice(0, 16), desc: String(g.descr || '').slice(0, 300), play, join: '', rules: '',
          age: rate != null && rate >= 0 ? rate + '+' : '', img: '', lead: g.kind === 'arena' ? '⚡ Арена игрока · не проверено модератором' : 'Игра игрока', author: g.author, nick: String(nick).slice(0, 40), plays: +g.plays || 0, likes: +g.likes || 0, at: g.updated_at };
      } catch (e) { return null; }
    }
    const g = typeof GAMES !== 'undefined' ? GAMES.find(x => x.id === id) : null;
    if (!g) return null;
    return { id, kind: 'site', title: g.title, icon: g.icon, desc: g.desc, play: g.href ? (window.D37Route?.href ? D37Route.href(g.href) : g.href) : '/play/' + g.id, join: '', rules: g.href ? '' : '/games/' + g.id,
      age: g.age || '', ageWhy: g.ageWhy || '', img: 'img/games/' + g.id + '.png', color: g.color || '', top: g.top || '', topLabel: g.topLabel || '', actG: g.id, lead: 'Игра сайта' };
  }
  M._resolve = resolve;

  // ═══ Кто играет сейчас: общее «кто онлайн» (профиль «видят все» и человек сам показывает, чем занят) ═══
  function playing(m){
    const P = window.D37Phone, on = window.D37Chat?.online?.() || { users: [] };
    if (!P?.actParse) return [];
    const out = [], seen = new Set();
    for (const u of on.users || []) {
      if (!u || !u.id || seen.has(u.id)) continue;
      const a = P.actParse(u.a);
      const hit = m.join ? !!(a.d && a.d.g === m.join) : m.actG ? a.g === m.actG : m.kind === 'player' ? (typeof a.j === 'string' && a.j.endsWith('/' + m.id.replace(/^(ugc|unity)-/, ''))) : false;
      if (hit) { seen.add(u.id); out.push({ id: u.id, nick: String(u.nick || 'игрок').slice(0, 24) }); }
    }
    return out;
  }
  M._playing = playing;
  const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? b : c);

  // ═══ Страница ═══
  let seq = 0;
  M.page = async (host, id) => {
    if (!host) return;
    const my = ++seq;
    host.textContent = '';
    const v2 = V2();
    const wrap = el('div', 'hub wrap md' + (v2 ? ' md2' : ''));
    const back = el('a', 'hub-chip hub-chip-x md-back', v2 ? '← Игры' : '← Все игры'); back.href = '/hub';
    wrap.append(back);
    host.appendChild(wrap);
    if (!ON()) { wrap.append(el('p', 'hub-soon', 'Страницы игр появятся позже. А пока — раздел «Игры».')); return; }
    const load = el('p', 'md-dim', 'Загружаем…'); wrap.append(load);
    const m = await resolve(id);
    if (my !== seq || !wrap.isConnected) return;
    load.remove();
    if (!m) {
      wrap.append(el('h1', 'hub-h1', 'Такой игры нет'), el('p', 'hub-lead', 'Возможно, её убрали или ссылка с ошибкой.'));
      const a = el('a', 'md-play', '🎮 Все игры'); a.href = '/play'; wrap.append(a);
      return;
    }
    if (m.kind === 'age') {   // игра игрока с меткой старше, чем можно этому человеку: без названия и описания
      wrap.append(el('h1', 'hub-h1', 'Эта игра — для тех, кто старше'), el('p', 'hub-lead', `У игры метка ${m.age}. Тебе доступны игры с меткой помладше — их много в каталоге.`));
      const a = el('a', 'md-play', '🎮 Все игры'); a.href = '/play'; wrap.append(a);
      return;
    }
    try { document.title = m.title + ' — играть онлайн | Dan4ik37'; } catch (e) {}
    if (v2) { try { window.D37Hub2.seen(m.id); } catch (e) {} }   // «Продолжить» в меню: недавние
    // ── верх: картинка + название, возраст, описание, «Играть» ──
    const hero = el('section', 'md-hero');
    // картинка — та же ссылка, что и «▶ Играть» (на картинке игры сайта кнопка «Играть» нарисована — нажатие по ней должно работать)
    const pic = el('a', 'md-pic'); pic.href = safeHref(m.play); pic.dataset.nomini = '1'; pic.setAttribute('aria-label', 'Играть: ' + m.title);
    if (m.color) pic.style.setProperty('--gc', m.color);
    const big = el('span', 'md-pic-ic', m.icon); pic.append(big);
    if (m.img) { const im = new Image(); im.alt = 'Картинка игры «' + m.title + '»'; im.decoding = 'async'; im.loading = 'eager'; im.onload = () => { pic.classList.add('has'); }; im.onerror = () => im.remove(); if (v2 && /^img\/games\//.test(m.img)) im.className = 'md-art';   /* открытка для соцсетей: на странице — только рисунок (без нарисованной кнопки и названия) */ im.src = m.img; pic.append(im); }
    const info = el('div', 'md-info');
    const kick = el('div', 'md-kick', m.lead);
    const h1 = el('h1', 'md-h1'); h1.append(el('span', 'md-ic', m.icon), document.createTextNode(' ' + m.title));
    if (m.age) { const b = el('i', 'md-age', m.age); if (m.ageWhy) b.title = m.ageWhy; h1.append(' ', b); }
    const desc = el('p', 'md-desc', m.desc || 'Описания пока нет.');
    const acts = el('div', 'md-acts');
    const play = el('a', 'md-play', '▶ Играть'); play.href = safeHref(m.play); play.dataset.nomini = '1';
    // HUB_V2 (владелец 04.12: «при заходе преимущественно кидало в мультиплеер или был выбор сразу; игрок создаёт сервер… с ботами»):
    // у режима с комнатами главная кнопка — «Играть с людьми» (комната, где есть люди; никого — свой сервер с ботами, он сразу в списке),
    // рядом «Создать сервер» и «Один, с ботами». Нет моста движка или комнат — кнопки сами возвращаются к простому «Играть».
    const JN = v2 && m.join && window.D37Join && D37Join.ON() && D37Join.quickPlay ? window.D37Join : null;
    if (JN) {
      const mp = el('button', 'md-play md-play-mp', '👥 Играть с людьми'); mp.type = 'button'; mp.hidden = true;
      mp.title = 'Зайдёшь на сервер, где есть люди и место. Никого нет — создастся твой сервер, боты поиграют с тобой';
      const mk = el('button', 'md-btn md-mk', '＋ Создать сервер'); mk.type = 'button'; mk.hidden = true;
      const quick = ev => { if (mp.hidden) return; ev.preventDefault(); JN.quickPlay(m.join, mp); };
      mp.addEventListener('click', quick);
      mk.addEventListener('click', () => JN.createSheet(m.join));
      pic.addEventListener('click', quick);   // картинка — то же, что главная кнопка
      acts.append(mp, mk);
      play.className = 'md-btn md-solo';
      JN.bridge().then(ok => { if (!acts.isConnected) return; if (ok && JN.avail()) { mp.hidden = false; mk.hidden = false; play.textContent = '🤖 Один, с ботами'; } else play.className = 'md-play'; });
    }
    acts.append(play);
    if (m.join && window.D37Join && !JN) { const r = el('a', 'md-btn', '👥 Комнаты'); r.href = '/hub/lobby/' + m.join; acts.append(r); }
    if (m.rules) { const r = el('a', 'md-btn', '📖 Правила и советы'); r.href = safeHref(m.rules); acts.append(r); }
    const share = el('button', 'md-btn', '🔗 Поделиться'); share.type = 'button';
    share.onclick = async () => { const url = (window.D37Ref?.wrap || (u => u))(location.origin + M.href(m.id)); let okc = false; try { await navigator.clipboard.writeText(url); okc = true; } catch (e) {} share.textContent = okc ? '✅ Ссылка скопирована' : '⚠️ Не скопировалось'; setTimeout(() => { share.textContent = '🔗 Поделиться'; }, 1800); };
    acts.append(share);
    // HUB_V2: строка под названием — сколько играют сейчас (обновляется), у игр игроков — запуски и лайки, у игр сайта — сколько раз играл сам
    const stats = el('div', 'md-stats'), statNow = el('span', 'md-stat md-stat-now', '');
    if (v2) {
      stats.appendChild(statNow);
      // сколько человек: режим с комнатами — «до N игроков»; игра на одного — так и пишем (владелец 04.12: «где один — писать, что режим для одного игрока»)
      const maxN = m.join && window.D37Join && D37Join.GAMES[m.join] ? D37Join.GAMES[m.join].max : 0;
      if (maxN) stats.appendChild(el('span', 'md-stat md-stat-mp', '👥 До ' + maxN + ' игроков · с ботами'));
      else if (m.id === 'e-play') stats.appendChild(el('span', 'md-stat md-stat-mp', '👥 Один или с друзьями (до 4)'));
      else if (solo(m)) stats.appendChild(el('span', 'md-stat md-stat-solo', '👤 Для одного игрока'));
      if (m.kind === 'player') stats.append(el('span', 'md-stat', '▶ ' + m.plays), el('span', 'md-stat', '👍 ' + m.likes));
      if (m.kind === 'site') { let n = 0; try { n = +(typeof gameLocalStats === 'function' && gameLocalStats(m.id).plays) || 0; } catch (e) {} if (n) stats.appendChild(el('span', 'md-stat', 'Ты играл: ' + n + ' ' + plural(n, 'раз', 'раза', 'раз'))); }
      info.append(kick, h1, stats, desc, acts);
    } else info.append(kick, h1, desc, acts);
    if (m.ageWhy) info.append(el('p', 'md-why', m.age + ': ' + m.ageWhy));
    hero.append(pic, info);
    wrap.append(hero);
    if (v2 && (m.id === 'e-play' || m.id === 'e-creative')) worldOpts(wrap, m, play, pic, acts);

    if (m.join) {
      const choices = el('section', 'md-card md-variants');
      choices.append(el('h2', 'md-h2', 'Режимы игры'));
      const row = el('div', 'md-acts');
      choices.append(row);
      wrap.append(choices);
      window.D37Hub.resolveGame(m.join).then(game => {
        if (!row.isConnected) return;
        for (const variant of game.variants) {
          const link = el('a', 'md-btn', variant.title);
          link.href = safeHref(m.play + '/v-' + variant.id);
          row.append(link);
        }
        if (m.join === 'klet2') {
          const old = el('a', 'md-btn', 'Старая версия «Клеточек»');
          old.href = '/hub/play/klet';
          row.append(old);
        }
        const editor = el('a', 'md-btn', 'Свои арены в студии');
        editor.href = '/play/studio';
        row.append(editor);
      }).catch(() => { if (row.isConnected) choices.remove(); });
    }

    const grid = el('div', 'md-grid');
    wrap.append(grid);
    // ── кто играет сейчас ──
    const now = el('section', 'md-card md-now');
    const nowH = el('h2', 'md-h2', '🟢 Сейчас играют'), nowB = el('div', 'md-people');
    now.append(nowH, nowB);
    grid.append(now);
    const paintNow = () => {
      if (!now.isConnected) { window.removeEventListener('d37:online', paintNow); return; }
      const L = playing(m);
      nowH.textContent = L.length ? `🟢 Сейчас играют: ${L.length}` : '🟢 Сейчас играют';
      statNow.textContent = L.length ? '🟢 Сейчас играют: ' + L.length : '⚪ Сейчас никого не видно';
      nowB.textContent = '';
      if (!L.length) { nowB.append(el('p', 'md-dim', 'Прямо сейчас никого не видно — зайди первым. Здесь видно только тех, кто сам показывает, чем занят.')); return; }
      for (const u of L.slice(0, 24)) {
        const a = el('button', 'md-user', u.nick); a.type = 'button'; a.dataset.miniUid = u.id; a.dataset.miniNick = u.nick; a.title = 'Открыть карточку игрока';
        nowB.append(a);
      }
      if (L.length > 24) nowB.append(el('span', 'md-dim', `и ещё ${L.length - 24}`));
      // «Присоединиться» прямо в этом списке не ставим: рядом с ником нет проверки возраста. Ник открывает карточку — там кнопка есть
      // только тем, кому можно (правило: адресное «Присоединиться» между детьми и взрослыми скрыто).
    };
    window.addEventListener('d37:online', paintNow);
    paintNow();
    // ── комнаты (T-174): список лобби движка прямо здесь; у игр сайта комнаты создаются внутри игры ──
    if (m.join && window.D37Join?.lobby) {
      const rooms = el('section', 'md-card md-rooms');
      rooms.append(el('h2', 'md-h2', v2 ? '🖥 Серверы' : '👥 Комнаты'));
      const box = el('div', 'md-lobby'); rooms.append(box);
      try { window.D37Join.lobby(box, { game: m.join, srv: v2 }); } catch (e) {}
      const all = el('a', 'md-link', v2 ? 'Все серверы и «Идём вместе» →' : 'Все комнаты →'); all.href = '/hub/lobby/' + m.join; rooms.append(all);
      grid.append(rooms);
    } else if (m.kind === 'site' && !(v2 && solo(m))) {
      const rooms = el('section', 'md-card md-rooms');
      rooms.append(el('h2', 'md-h2', '👥 Играть с людьми'), el('p', 'md-dim', 'Комната создаётся в самой игре: нажми «▶ Играть», потом «Позвать» — и скинь ссылку другу. Комнаты игр нового движка — в общем списке.'));
      const all = el('a', 'md-link', 'Список комнат →'); all.href = '/hub/lobby'; rooms.append(all);
      grid.append(rooms);
    }
    // ── друзья: кто во что играет, «Присоединиться» (HUB_V2, владелец 04.12) ──
    if (v2 && window.D37Hub2.friendsPanel) {
      const fr = el('section', 'md-card md-friends');
      fr.append(el('h2', 'md-h2', '👥 Друзья'));
      const fb = el('div', 'hv-frs'); fr.append(fb);
      grid.append(fr);
      const frTick = () => { if (!fb.isConnected) { clearInterval(frT); return; } if (!document.hidden) window.D37Hub2.friendsPanel(fb, { game: m.join || '', actG: m.actG || '', full: true }).catch(() => {}); };
      const frT = setInterval(frTick, 20000); frTick();
    }
    // ── автор (игры игроков): ник, «Следить», сколько сыграли ──
    if (m.kind === 'player') {
      const au = el('section', 'md-card md-author');
      au.append(el('h2', 'md-h2', '👤 Автор'));
      const row = el('div', 'md-acts');
      const nick = el('a', 'md-btn', m.nick); nick.href = '#/profile/' + m.author;
      row.append(nick);
      const F = window.D37Follow;
      if (F && typeof currentUser !== 'undefined' && currentUser && currentUser.id !== m.author) {
        const fb = el('button', 'md-btn', '🔔 Следить'); fb.type = 'button'; fb.hidden = true; row.append(fb);
        let st = null;
        const paint = () => { fb.hidden = !st || (!!st.why && !st.on); fb.textContent = st && st.on ? '✓ Слежу за автором' : '🔔 Следить за автором'; fb.setAttribute('aria-pressed', String(!!(st && st.on))); };
        F.info(m.author).then(v => { st = v; if (fb.isConnected) paint(); });
        fb.onclick = async () => { if (!st) return; fb.disabled = true; const r = await F.set(m.author, !st.on); fb.disabled = false; if (r.ok) { st.on = r.on; paint(); } else if (!r.intent && typeof xpToast === 'function') xpToast('⚠️ ' + r.msg); };
      }
      au.append(row, el('p', 'md-dim', `▶ ${m.plays} ${plural(m.plays, 'раз сыграли', 'раза сыграли', 'раз сыграли')} · 👍 ${m.likes}`));
      grid.append(au);
    }
    // ── рекорды (у игр с таблицей рекордов) ──
    if (m.top && sb()) {
      const rec = el('section', 'md-card md-top');
      rec.append(el('h2', 'md-h2', '🏆 Рекорды'));
      const ol = el('ol', 'md-toplist'); ol.append(el('li', 'md-dim', 'Загружаем…')); rec.append(ol);
      grid.append(rec);
      (async () => {
        let data = null;
        try { const r = await sb().rpc('game_top', { p_game: m.top, lim: 10 }); data = r.error ? null : r.data; } catch (e) {}
        if (!ol.isConnected) return;
        ol.textContent = '';
        if (!Array.isArray(data)) { rec.remove(); return; }
        if (!data.length) { ol.append(el('li', 'md-dim', 'Пока никто не сыграл — стань первым!')); return; }
        data.slice(0, 10).forEach((r, i) => {
          const li = el('li', 'md-topi');
          const a = el('a', 'md-topn', String(r.nick || 'игрок').slice(0, 40)); a.href = '#/profile/' + r.user_id;
          let label = String(r.best_score);
          try { if (typeof gameBestLabel === 'function') label = gameBestLabel(m.id, r.best_score); } catch (e) {}
          li.append(el('span', 'md-topp', ['🥇', '🥈', '🥉'][i] || String(i + 1)), a, el('span', 'md-tops', label));
          ol.append(li);
        });
        if (m.topLabel) rec.append(el('p', 'md-dim', m.topLabel));
      })();
    }
    // ── картинки и видео ──
    const media = MEDIA[m.id];
    if (media && (media.video || (media.shots && media.shots.length))) {
      const sec = el('section', 'md-card md-media');
      sec.append(el('h2', 'md-h2', '🎬 Картинки и видео'));
      const row = el('div', 'md-shots');
      if (media.video && /^[A-Za-z0-9_-]{11}$/.test(media.video)) {   // ролик грузится только по нажатию (до этого — картинка-обложка)
        const v = el('button', 'md-video', '▶ Смотреть ролик'); v.type = 'button';
        v.style.backgroundImage = `url("https://i.ytimg.com/vi/${media.video}/hqdefault.jpg")`;
        v.onclick = () => { const f = document.createElement('iframe'); f.src = 'https://www.youtube-nocookie.com/embed/' + media.video + '?autoplay=1'; f.allow = 'autoplay; encrypted-media; picture-in-picture'; f.allowFullscreen = true; f.title = 'Ролик об игре'; f.className = 'md-frame'; v.replaceWith(f); };
        row.append(v);
      }
      for (const s of (media.shots || []).slice(0, 8)) { if (!/^img\/[a-z0-9/_.-]+$/i.test(s)) continue; const im = new Image(); im.loading = 'lazy'; im.alt = 'Снимок игры'; im.src = s; im.className = 'md-shot'; row.append(im); }
      sec.append(row);
      wrap.append(sec);
    }
  };

  // ═══ HUB_V2: настройки главного мира на его странице — то, что было в большой плитке «Играть» меню: «Где появиться» (и другие
  // планеты), «Твой путь», сохранение; плюс графика, «Как играть», снимки, «Позвать друга». Творческий мир — своё сохранение и те же кнопки.
  // игра на одного: мини-игры с рекордом (GAMES[].unit — js/games/arcade), инструменты (свой адрес href) и творческий мир движка
  function solo(m){
    if (m.id === 'e-creative') return true;
    if (m.kind !== 'site') return false;
    const g = typeof GAMES !== 'undefined' ? GAMES.find(x => x.id === m.id) : null;
    return !!(g && (g.unit || g.href));
  }
  async function worldOpts(wrap, m, play, pic, acts){
    const h = window.D37Hub, U = h && h._ui; if (!U) return;
    const main = m.id === 'e-play';
    const sec = el('section', 'md-card md-opts');
    wrap.append(sec);
    let rec = null;
    try { rec = await h._idb.get(main ? U.WORLD : 'creative'); } catch (e) {}
    if (!sec.isConnected) return;
    const has = !!(rec && rec.bytes && rec.bytes.length);
    if (main && !has) { play.href = '/hub/play/new'; pic.href = '/hub/play/new'; play.textContent = '▶ Новый мир'; }
    else if (has) play.textContent = '▶ Продолжить';
    const saved = el('p', 'md-saved', has ? '💾 ' + h.fmtMin(rec.gt) + ' в игре · ' + (rec.cloud && rec.cloud.on && !rec.cloud.dirty ? 'сохранён в облаке ☁️' : 'сохранён в этом браузере')
      : main ? 'Новый мир начнётся клеткой в приливной луже. Всё сохраняется само.' : 'Мир ещё не начат. Всё сохраняется само — отдельно от главного мира.');
    sec.append(saved);
    if (main) {
      const sp = el('div', 'hub-spawn'); U.fillSpawn(sp, has ? rec : null);
      sec.append(sp, U.pathPanel(h.pathStep(has ? rec : null)));
    }
    if (main) {   // общий мир (lane N: /hub/play?join=<КОД> — хозяин тот, кто открыл первым; до 4 человек, вход по ссылке или коду)
      const co = el('div', 'md-coop');
      co.append(el('b', 'md-coop-h', '👥 Играть вместе'));
      const mk = el('button', 'md-util md-coop-mk', '＋ Создать сервер для друзей'); mk.type = 'button';
      mk.addEventListener('click', () => {   // код сервера: показать, дать скопировать ссылку, потом запустить
        const code = h.newJoinCode(), url = location.origin + '/hub/play?join=' + code;
        const made = el('div', 'md-coop-made');
        const cp = el('button', 'md-util', '🔗 Скопировать ссылку'); cp.type = 'button';
        cp.addEventListener('click', async () => { let okc = false; try { await navigator.clipboard.writeText(url); okc = true; } catch (e) {} cp.textContent = okc ? '✅ Скопировано' : '⚠️ Не скопировалось'; setTimeout(() => { cp.textContent = '🔗 Скопировать ссылку'; }, 1800); });
        const start = el('a', 'md-util md-coop-go', '▶ Запустить сервер'); start.href = '/hub/play?join=' + code; start.dataset.nomini = '1';
        made.append(el('span', 'md-coop-code', code), cp, start);
        mk.replaceWith(made);
      });
      const form = el('form', 'md-coop-f');
      const inp = el('input', 'md-coop-i'); inp.type = 'text'; inp.maxLength = 6; inp.placeholder = 'Код друга'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'Код сервера друга, 6 знаков'); inp.setAttribute('autocapitalize', 'characters');
      const ib = el('button', 'md-util', 'Войти'); ib.type = 'submit';
      inp.addEventListener('input', () => { const v = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); if (v !== inp.value) inp.value = v; });
      form.addEventListener('submit', e => { e.preventDefault(); const v = inp.value.trim().toUpperCase(); if (!/^[A-HJKMNP-Z2-9]{6}$/.test(v)) { U.toast('Код — 6 знаков: буквы и цифры (без O, I, L, 0, 1)'); inp.focus(); return; } go('/hub/play?join=' + v); });
      form.append(inp, ib);
      co.append(mk, form, el('small', 'md-coop-n', 'Общий мир до 4 человек. Дай другу код или ссылку и запусти сервер — друг войдёт к тебе. В общем списке серверов его пока нет.'));
      sec.append(co);
    }
    const row = el('div', 'md-utils');
    const b = (id, text, fn) => { const x = el('button', 'md-util', text); x.type = 'button'; x.dataset.tile = id; x.addEventListener('click', fn); row.appendChild(x); return x; };
    if (main) b('save', '💾 Сохранение', U.saveSheet);
    const g = b('gfx', '✨ Графика: ', () => U.gfxPick(g)); g.appendChild(el('span', 'hub-ts', U.gfxNow().label));
    b('howto', '🎓 Как играть', U.howto);
    b('shots', '📸 Снимки', () => U.shotsSheet());
    if (main) b('invite', '📍 Позвать друга', e => h.invite(e));
    sec.append(row);
  }

  // ═══ Ссылки «ⓘ» на карточках игр и плитках (внутри ссылки на игру — поэтому не <a>, а .md-dot[data-md] + обработчик; имя data-md своё: data-mode уже есть у чата) ═══
  M.dot = id => { const s = el('span', 'md-dot', 'ⓘ'); s.dataset.md = id; s.setAttribute('role', 'link'); s.tabIndex = 0; s.title = 'Страница игры: описание, кто играет, рекорды'; s.setAttribute('aria-label', 'Страница игры'); return s; };
  M.dotHtml = id => (ON() && ID_RE.test(String(id)) ? `<span class="md-dot" data-md="${String(id)}" role="link" tabindex="0" title="Страница игры: описание, кто играет, рекорды" aria-label="Страница игры">ⓘ</span>` : '');
  M.on = ON;
  const onDot = ev => {
    const d = ev.target?.closest?.('.md-dot[data-md]'); if (!d || !ON()) return;
    if (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ') return;
    const id = d.dataset.md; if (!ID_RE.test(id)) return;
    ev.preventDefault(); ev.stopPropagation();
    go(M.href(id));
  };
  document.addEventListener('click', onDot, true);
  document.addEventListener('keydown', onDot, true);
})();
