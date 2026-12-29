// Saves today's games and reports into data/, for people who open the Claude version without signing in.
// Run: node snapshot.js   (behind a proxy: NODE_USE_ENV_PROXY=1 node snapshot.js)
const fs = require('fs'), path = require('path'), counted = path.join(__dirname, 'played.json');
globalThis.PLAYED = fs.existsSync(counted) ? JSON.parse(fs.readFileSync(counted)) : {}; // red zone counts, one row per finished game
const Live = require('./live.js');
const dir = path.join(__dirname, 'data'), seeds = path.join(__dirname, 'seed'), soon = { mma: 45 };
const asOf = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const stamp = o => { if (o?.asOf === 'live') o.asOf = asOf; if (o?.market?.asOf === 'live') o.market.asOf = asOf; return o; };
const full = v => Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.values(v).some(x => x != null && x !== '') : !!v;
const hand = fs.existsSync(seeds) ? fs.readdirSync(seeds).filter(f => f.startsWith('report-')).map(f => JSON.parse(fs.readFileSync(path.join(seeds, f)))) : [];
// A hand-researched report on the same game keeps its reading of the news; fresh numbers and odds come from the feed.
const blend = r => {
  const h = hand.find(x => x.a.name === r.a.name && x.b.name === r.b.name && Math.abs(new Date(x.start) - new Date(r.start)) < 1296e5); if (!h) return r;
  const out = { ...r }; for (const k of ['headline', 'reasons', 'risks', 'watch', 'factors', 'availability', 'news', 'stakes', 'versus', 'weather']) if (full(h[k]) && !(k === 'availability' && full(r[k]))) out[k] = h[k]; // the feed's injury list is newer
  if (h.stats?.length > r.stats.length) { out.stats = h.stats; out.statNote = ''; out.statSrc = h.statSrc; } if (!r.odds.aML) out.odds = h.odds; out.live = false; return out;
};
const keep = new Set();
(async () => {
  { // every NFL game finished this season, so league ranks are complete
    const E = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard', now = await (await fetch(E)).json(), ids = [], w = now.week?.number || 1, type = now.season?.type || 2;
    await Promise.all([...Array(type === 2 ? w : 18)].map((_, i) => [2, i + 1]).concat(type === 3 ? [1, 2, 3, 5].map(n => [3, n]) : []).map(async ([t, n]) => { const d = await (await fetch(`${E}?seasontype=${t}&week=${n}`)).json().catch(() => ({})); (d.events || []).filter(e => e.status?.type?.completed).forEach(e => ids.push(String(e.id))); }));
    console.log('nfl games counted', ids.length, 'new', await Live.learn('nfl', ids));
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const l of Live.LEAGUES) {
    const s = await Live.slate(l), games = s.games.filter(g => g.state === 'pre' && new Date(g.start) - Date.now() < (soon[l] || 14) * 864e5), reports = {};
    let missed = 0; await Promise.all(games.map(async g => { try { const raw = await Live.report(g.ev), r = blend(raw); r.rz = await Live.redzone(raw).catch(() => null); if (raw.past) (raw.league === 'cfb' ? raw.past.a.concat(raw.past.b) : []).forEach(id => keep.add(id)); stamp(r.odds); r.snap = true; reports[r.id] = r; } catch { missed++; } stamp(g.odds); }));
    const text = JSON.stringify({ updated: Date.now(), games: games.filter(g => reports[Live.idOf(g.ev)]), reports }); fs.writeFileSync(path.join(dir, l + '.json'), text);
    if (l === 'cfb' && missed) Object.keys(PLAYED).filter(id => PLAYED[id].l === 'cfb').forEach(id => keep.add(id)); // some reports failed, so don't drop the counts they use
    console.log(l, games.length, 'games', missed, 'missed', Math.round(text.length / 1024) + ' KB');
  }
  const all = { ...PLAYED, ...Live._own }, y = Math.max(...Object.values(all).filter(g => g.l === 'nfl').map(g => g.y)); // this season's NFL games, and the college games behind the matchups listed now
  const out = Object.fromEntries(Object.entries(all).filter(([id, g]) => g.y === y && (g.l === 'nfl' || keep.has(id)))); fs.writeFileSync(counted, JSON.stringify(out)); console.log('counted games kept', Object.keys(out).length, Math.round(JSON.stringify(out).length / 1024) + ' KB');
})();
