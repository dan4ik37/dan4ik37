// /api/live — эфиры для героя главной (js/features/hero-live.js): идёт ли сейчас стрим на YouTube или Twitch и ближайший
// запланированный эфир YouTube. Владелец 02.12: «Сайт не показывает текущий стрим, запланированный в ютубе, и твич».
// YouTube: 15 последних элементов плейлиста загрузок (1 ед. квоты) + videos.list snippet,liveStreamingDetails по ним (1 ед.) —
// запланированные и идущие эфиры канала лежат в загрузках. search.list (100 ед.) не берём. Twitch: decapi.me (как twitch.js и
// live-badge.js), только на сервере. Память инстанса — TTL_S, столько же держит CDN: расход не зависит от числа посетителей
// (≤ 2 ед. квоты раз в 3 мин). Любая ошибка — поле null, главная показывает «Новое видео» как раньше.
// Формат: { at, yt: { live: {id,title,thumb,started,viewers}|null, next: {id,title,thumb,start}|null } | null,
//           tw: { live: true|false, title } | null }
import { api, getChannel, hiddenVideo } from '../yt.js';

const TWITCH = 'dan4ik37';
const TTL_S = 180;

const str = (s, n) => String(s ?? '').slice(0, n);

async function ytLive() {
  const { uploads } = await getChannel();
  const pl = await api(`playlistItems?part=contentDetails&maxResults=15&playlistId=${uploads}`);
  const ids = (pl.items || []).map(it => it.contentDetails?.videoId).filter(id => /^[A-Za-z0-9_-]{11}$/.test(id || ''));
  if (!ids.length) return { live: null, next: null };
  const d = await api(`videos?part=snippet,liveStreamingDetails&id=${ids.join(',')}`);
  const now = Date.now();
  let live = null, next = null;
  for (const v of d.items || []) {
    const sn = v.snippet || {}, ls = v.liveStreamingDetails || {};
    if (hiddenVideo(v.id, sn.title)) continue;
    const base = { id: v.id, title: str(sn.title, 200), thumb: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` };
    if (sn.liveBroadcastContent === 'live' && !ls.actualEndTime) {
      if (!live) live = { ...base, started: str(ls.actualStartTime, 40), viewers: +ls.concurrentViewers || 0 };
    } else if (sn.liveBroadcastContent === 'upcoming' && ls.scheduledStartTime) {
      const t = Date.parse(ls.scheduledStartTime);
      // Просроченный больше чем на 6 ч «запланированный» эфир (забыли удалить) не показываем
      if (!(t > now - 6 * 3600e3)) continue;
      if (!next || t < Date.parse(next.start)) next = { ...base, start: new Date(t).toISOString() };
    }
  }
  return { live, next };
}

async function twLive() {
  const r = await fetch(`https://decapi.me/twitch/uptime/${TWITCH}`, { headers: { 'User-Agent': 'dan4ik37-site' } });
  if (!r.ok) throw new Error('decapi ' + r.status);
  const t = (await r.text()).trim();
  if (/offline/i.test(t)) return { live: false, title: '' };
  if (!t || /error|not found|could not|invalid/i.test(t)) throw new Error('decapi: ' + t.slice(0, 60));
  let title = '';
  try { const q = await fetch(`https://decapi.me/twitch/title/${TWITCH}`); if (q.ok) title = (await q.text()).trim(); } catch (e) {}
  if (/error|not found|could not|invalid/i.test(title)) title = '';
  return { live: true, title: str(title, 200) };
}

let mem = null;   // { t, p } — одно обещание на всех, кто пришёл за TTL
function snapshot() {
  if (mem && Date.now() - mem.t < TTL_S * 1000) return mem.p;
  const p = Promise.all([ytLive().catch(() => null), twLive().catch(() => null)])
    .then(([yt, tw]) => ({ at: new Date().toISOString(), yt, tw }));
  mem = { t: Date.now(), p };
  return p;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const out = await snapshot();
  // Обе стороны упали — держим в кэше недолго, чтобы скоро попробовать снова
  const ok = out.yt || out.tw;
  if (!ok) mem = null;
  res.setHeader('Cache-Control', ok ? `public, s-maxage=${TTL_S}, stale-while-revalidate=600` : 'public, s-maxage=30');
  res.status(200).send(JSON.stringify(out));
}
