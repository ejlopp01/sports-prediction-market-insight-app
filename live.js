// Builds game lists and scouting reports straight from public sports feeds (ESPN, Polymarket, weather.gov).
// No login, key or server. Works in any browser and in Node.
if (typeof Edge === 'undefined' && typeof require !== 'undefined') globalThis.Edge = require('./edge.js');
const Live = (() => {
  const E = 'https://site.api.espn.com/apis/site/v2/sports/', ST = 'https://site.api.espn.com/apis/v2/sports/', C = 'https://site.api.espn.com/apis/common/v3/sports/', PM = 'https://gamma-api.polymarket.com/', CLOB = 'https://clob.polymarket.com/prices', WX = 'https://api.weather.gov/';
  const PATH = { nfl: 'football/nfl', cfb: 'football/college-football', nba: 'basketball/nba', wnba: 'basketball/wnba', cbb: 'basketball/mens-college-basketball', nhl: 'hockey/nhl', mlb: 'baseball/mlb', mma: 'mma/ufc' };
  const SOCCER = { epl: ['soccer/eng.1', 'Premier League'], ucl: ['soccer/uefa.champions', 'Champions League'], liga: ['soccer/esp.1', 'La Liga'], mls: ['soccer/usa.1', 'MLS'] };
  const NAME = { nfl: 'NFL', cfb: 'College football', nba: 'NBA', wnba: 'WNBA', cbb: 'College basketball', nhl: 'NHL', mlb: 'MLB', mma: 'UFC' };
  const FOOT = ['nfl', 'cfb'], HOOP = ['nba', 'wnba', 'cbb'];
  const DAY = 864e5, num = Edge.num, clamp = Edge.clamp, list = v => Array.isArray(v) ? v : [], avg = v => v.length ? v.reduce((s, x) => s + x, 0) / v.length : null, r1 = x => x == null ? null : Math.round(x * 10) / 10;

  // ---- fetching: shared cache, at most 8 background requests at once, one retry, never hangs. Live requests skip the queue and give up sooner.
  const cache = new Map(), wait = []; let active = 0;
  const slot = () => active < 8 ? (active++, Promise.resolve()) : new Promise(r => wait.push(r));
  const free = () => { const n = wait.shift(); n ? n() : active--; };
  const once = async (url, ms, ask) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms), ...(ask && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask) }) }); if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status }); return r.json(); };
  const get = (url, ttl = 6e4, hurry = false) => {
    const hit = cache.get(url); if (hit?.p && Date.now() - hit.t < ttl) return hit.p;
    const p = (async () => { if (!hurry) await slot(); try { try { return await once(url, hurry ? 5000 : 12000); } catch (e) { if (e.status && e.status < 500 && e.status !== 429) throw e; await new Promise(r => setTimeout(r, hurry ? 250 : 500)); return await once(url, hurry ? 5000 : 12000); } } finally { if (!hurry) free(); } })();
    const now = { t: Date.now(), p, d: hit?.d, got: hit?.got }; cache.delete(url); cache.set(url, now); // d: the last copy that arrived, kept while a newer one loads
    p.then(d => { now.d = d; now.got = Date.now(); }, () => { if (cache.get(url) === now) now.d ? now.p = null : cache.delete(url); });
    if (cache.size > 300) for (const k of [...cache.keys()].slice(0, 100)) cache.delete(k);
    return p;
  };
  const soft = (url, ttl, hurry) => get(url, ttl, hurry).catch(() => null); // for extras a report can do without
  const HOUR = 36e5, SOON = 2e3;
  const moving = d => list(d?.events).some(e => { const t = e.status?.type?.state; return t === 'in' || t === 'pre' && new Date(e.date) - Date.now() < 2e5 && Date.now() - new Date(e.date) < 4 * HOUR; });
  const board = url => { // a day with a live game is always fetched. Any other day comes back at once from the last copy, and a newer one loads behind it.
    const c = cache.get(url); if (moving(c?.d)) return get(url, SOON, true); if (!c?.d || Date.now() - c.got > 6e5) return get(url, 5e4);
    get(url, 5e4).catch(() => {}); return Promise.resolve(c.d);
  };

  // ---- small helpers
    const iso = (d, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
  const where = v => { const q = v?.address || {}; return [q.city, q.state || (/^(usa|united states)$/i.test(q.country || '') ? '' : q.country)].filter(Boolean).join(', '); }; // city and state, or city and country abroad
  const hall = v => String(v?.fullName || '').replace(/\s*\([A-Z]{2}\)$/, '');
  const ymd = d => iso(d, 'America/New_York').replace(/-/g, ''); // the feeds count days in US Eastern time
  const many = (k, u) => `${k} ${u}${+k === 1 ? '' : 's'}`;
  const short = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }), long = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  const ml = x => { const n = num(x); return n == null || Math.abs(n) < 100 ? null : (n > 0 ? '+' : '') + n; };
  const line = t => { const n = /[+-]?\d+(\.\d+)?\s*$/.exec(t || ''); return n && Math.abs(+n[0]) < 100 ? t : ''; }; // hockey and baseball send the moneyline here instead of a spread
  const ord = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const pathOf = (l, comp) => l === 'soccer' ? SOCCER[comp]?.[0] : PATH[l];
  const idOf = ev => [ev.l, ev.comp, ev.id, ev.cid].filter(Boolean).join('-');
  const parseId = s => { const m = /^([a-z]+)-(?:([a-z]+)-)?(\d+)(?:-(\d+))?$/.exec(s || ''); return m && pathOf(m[1], m[2]) ? { l: m[1], comp: m[2] || '', id: m[3], cid: m[4] || '' } : null; };

  // ---- prediction-market prices. Matched by both team names, so a wrong guess at a link finds nothing.
  const ABB = { nfl: { WSH: 'was', LAR: 'la' }, nba: { GS: 'gsw', NY: 'nyk', SA: 'sas', NO: 'nop', UTAH: 'uta', WSH: 'was' }, nhl: {}, mlb: {} };
  const PRE = { nfl: 'nfl', nba: 'nba', nhl: 'nhl', mlb: 'mlb', cfb: 'cfb', cbb: 'cbb', wnba: 'wnba' };
  const slugs = g => { const p = PRE[g.ev.l]; if (!p || !g.start) return []; const x = t => (ABB[g.ev.l]?.[t.short] || t.short || '').toLowerCase(); return [...new Set([iso(g.start, 'America/New_York'), iso(g.start, 'UTC')])].map(d => `${p}-${x(g.a)}-${x(g.b)}-${d}`); };
  // Polymarket's catalogue says which market is which, but its prices can be minutes old. Its live service has the price now, for every game in one small request.
  const priced = new Map(), known = new Map(); // by game: the newest price seen, and which market it is
  const quote = (bid, ask, flip, t) => { if (!(bid > 0 && ask > 0 && ask < 1)) return null; const x = [ask, 1 - bid].map(v => Math.round(v * 1000) / 10); if (flip) x.reverse(); return { venue: 'Polymarket', aCents: x[0], bCents: x[1], asOf: 'live', t }; };
  const newer = (id, x) => { if (x && !(priced.get(id)?.t > x.t)) priced.set(id, x); };
  const readMarket = (m, g) => {
    let o = [], tok = null; try { o = JSON.parse(m.outcomes); tok = JSON.parse(m.clobTokenIds || '[]')[0]; } catch {} const has = (t, n) => t.name.toLowerCase().includes(String(n).toLowerCase()), id = idOf(g.ev); if (o.length !== 2) return;
    const flip = has(g.a, o[0]) && has(g.b, o[1]) ? false : has(g.b, o[0]) && has(g.a, o[1]) ? true : null; if (flip == null) return;
    if (tok) known.set(id, { tok, flip }); newer(id, quote(num(m.bestBid), num(m.bestAsk), flip, +new Date(m.updatedAt) || Date.now()));
  };
  // Fights: the links hold made-up fighter codes, so list the open UFC markets and match both names and the date.
  const plainName = t => String(t || '').normalize('NFKD').replace(/[^a-zA-Z ]/g, '').toLowerCase().trim(), last = t => plainName(t).split(/\s+/).pop();
  const fights = async games => {
    const soon = games.filter(g => g.state === 'pre' || g.state === 'in'), d = soon.length && await soft(`${PM}markets/keyset?closed=false&sports_market_types=moneyline&tag_id=279&limit=100`, soon.some(g => g.state === 'in') ? SOON : 5e4);
    for (const m of list(d?.markets)) {
      let o = []; try { o = JSON.parse(m.outcomes).map(last); } catch {} const t = +new Date(String(m.gameStartTime || m.endDate || '').replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')), g = soon.find(g => o.length === 2 && [last(g.a.name), last(g.b.name)].sort().join() === [...o].sort().join() && !(Math.abs(t - new Date(g.start)) > 2 * DAY));
      if (g) readMarket({ ...m, outcomes: JSON.stringify(o[0] === last(g.a.name) ? [g.a.name, g.b.name] : [g.b.name, g.a.name]) }, g);
    }
    const show = () => soon.forEach(g => { const x = priced.get(idOf(g.ev)); if (x) g.odds.market = x; }); show(); await tick(soon.map(g => idOf(g.ev))); show();
  };
  let fails = 0, rest = 0; const fast = () => Date.now() > rest; // three misses in a row and it's left alone for half a minute
  const tick = async ids => { // the price right now for games already matched to a market
    const want = ids.filter(id => known.has(id)); if (!want.length || !fast()) return false;
    try { const d = await once(CLOB, 4000, want.flatMap(id => ['BUY', 'SELL'].map(side => ({ token_id: known.get(id).tok, side })))), t = Date.now(); fails = 0; for (const id of want) { const k = known.get(id), q = d?.[k.tok]; if (q) newer(id, quote(num(q.BUY), num(q.SELL), k.flip, t)); } return true; } catch { if (++fails >= 3) { rest = Date.now() + 3e4; fails = 0; } return false; }
  };
  const markets = async games => {
    const want = games.flatMap(g => slugs(g).map(s => [s, g])), by = new Map(want), chunks = [], ttl = !fast() ? games.some(g => g.state === 'in') ? SOON : 5e4 : 3e5; for (let i = 0; i < want.length; i += 20) chunks.push(want.slice(i, i + 20));
    await Promise.all(chunks.map(async c => { for (const m of list((await soft(`${PM}markets/keyset?closed=false&${c.map(([s]) => 'slug=' + encodeURIComponent(s)).join('&')}`, ttl))?.markets)) { const g = by.get(m.slug); if (g) readMarket(m, g); } }));
    const show = () => games.forEach(g => { const x = priced.get(idOf(g.ev)); if (x) g.odds.market = x; }); show(); await tick(games.map(g => idOf(g.ev))); show();
  };

  // ---- how far along a game is
  const STAGE = { nfl: [4, 900], cfb: [4, 900], nba: [4, 720], wnba: [4, 600], cbb: [2, 1200], nhl: [3, 1200] };
  const secs = t => { const m = /(\d+):(\d+(?:\.\d+)?)/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : num(t) || 0; };
  const stage = (st, l) => { // left: share of regulation still to play
    const t = st?.type || {}, off = /postpon|cancel|suspend|abandon/i.test(t.name || ''), state = off ? 'off' : t.state || 'pre', per = st?.period || 0, half = /HALFTIME/.test(t.name || ''), G = STAGE[l], o = { state, detail: t.shortDetail || t.detail || '', per, left: state === 'post' ? 0 : state === 'in' ? null : 1 };
    if (state !== 'in') return o;
    if (l === 'soccer') { const m = num(st.displayClock) ?? (per > 1 ? 45 : 0); o.left = half ? .5 : per > 2 ? .01 : clamp((94 - m) / 94, .01, 1); }
    else if (G) o.left = per > G[0] ? secs(st.displayClock) / (G[0] * G[1]) : clamp(((G[0] - per) * G[1] + secs(st.displayClock)) / (G[0] * G[1]), 0, 1);
    return o;
  };
  const opened = new Map(); // pregame odds, kept because the lists drop them at kickoff

  // ---- game lists
  const toGame = (e, l, comp) => {
    const c = e.competitions?.[0]; if (!c || c.competitors?.length !== 2) return null;
    const S = Object.fromEntries(c.competitors.map(x => [x.homeAway, x])); if (!S.home?.team || !S.away?.team) return null;
    const [a, b] = l === 'soccer' ? [S.home, S.away] : [S.away, S.home], o = list(c.odds)[0] || {};
    const t = x => ({ name: x.team.displayName, short: x.team.abbreviation || '', id: x.team.id, color: x.team.color || '', alt: x.team.alternateColor || '', record: list(x.records).find(r => r.type === 'total' || r.name === 'overall')?.summary || '', rank: x.curatedRank?.current < 26 ? x.curatedRank.current : null });
    const price = s => ml(o.moneyline?.[s]?.close?.odds ?? o[s + 'TeamOdds']?.moneyLine), k = l === 'soccer' ? ['home', 'away'] : ['away', 'home'];
    const odds = {}; if (price('home') && price('away')) Object.assign(odds, { aML: price(k[0]), bML: price(k[1]), drawML: ml(o.moneyline?.draw?.close?.odds ?? o.drawOdds?.moneyLine) || undefined, book: o.provider?.name || 'Sportsbook', spread: line(o.details), total: o.overUnder ? String(o.overUnder) : '', asOf: 'live' });
    const at = stage(e.status || c.status, l), key = String(e.id); if (at.state === 'pre' && odds.aML) opened.set(key, odds); else if (at.state === 'in' && !odds.aML && opened.has(key)) Object.assign(odds, opened.get(key)); delete odds.market;
    const sit = c.situation || {}, lp = sit.lastPlay || {}, sideOf = id => id == null ? '' : String(id) === a.team.id ? 'a' : String(id) === b.team.id ? 'b' : '', out = d => list(d?.leaders).map(q => q.leaders?.[0]?.athlete?.displayName).filter(Boolean);
    const now = at.state === 'in' || at.state === 'post' ? { ...at, sa: num(a.score), sb: num(b.score), p: lp.probability && l !== 'soccer' ? 1 - lp.probability.homeWinPercentage : null, text: sit.downDistanceText || (at.state === 'in' ? String(lp.text || '').slice(0, 140) : ''), ball: sideOf(sit.possession), hot: !!sit.isRedZone, play: String(lp.id || '') } : null; if (now) now.ep = now.p;
    if (now && at.state === 'in' && odds.aML) { const own = Edge.inplay({ league: l, p0: Edge.noVig(odds.aML, odds.bML, odds.drawML), total: odds.total, lead: now.sa - now.sb, left: at.left }); if (own != null) { now.own = now.p == null; now.p = now.own ? own : (now.p + own) / 2; } }
    if (now?.p != null && at.state === 'in') now.p = clamp(now.p, .001, .999); // never certain until it's over
    const last = priced.get(l + (comp ? '-' + comp : '') + '-' + e.id); if (last && at.state !== 'post') odds.market = last;
    return { competition: l === 'soccer' ? SOCCER[comp][1] : NAME[l], a: t(a), b: t(b), start: e.date, state: at.state, live: now, stars: at.state === 'pre' ? { a: out(a), b: out(b) } : null, venue: hall(c.venue), city: where(c.venue), neutral: !!c.neutralSite, note: list(c.notes).find(n => n.headline)?.headline || (e.season?.type === 1 ? 'Preseason' : ''), odds, ev: { l, comp: comp || '', id: String(e.id), cid: '' }, draw: l === 'soccer' };
  };
  const slateUrls = async l => {
    const base = (p, q = '') => `${E}${p}/scoreboard${q}`, days = n => Array.from({ length: n }, (_, i) => ymd(new Date(Date.now() + i * DAY)));
    if (FOOT.includes(l)) { const d = await board(base(PATH[l])), w = d.week?.number, t = d.season?.type || d.leagues?.[0]?.season?.type?.type || 2; return [[base(PATH[l])], ...(w ? [[base(PATH[l], `?seasontype=${t}&week=${w + 1}`)]] : []), ...(t === 2 ? [[base(PATH[l], '?seasontype=3&week=1')]] : [])]; }
    if (l === 'soccer') return Object.entries(SOCCER).flatMap(([k, [p]]) => [[base(p), k], ...days(5).slice(1).map(d => [base(p, '?dates=' + d), k])]);
    return [[base(PATH[l])], ...days(l === 'wnba' ? 5 : 3).map(d => [base(PATH[l], '?dates=' + d)])];
  };
  const slate = async l => {
    if (l === 'mma') {
      const d = await board(`${E}mma/ufc/scoreboard`), order = { in: 0, pre: 1, off: 1, post: 2 }, games = list(d.events).filter(e => e.status?.type?.state !== 'post' || Date.now() - new Date(e.date) < 18 * HOUR).flatMap(e => list(e.competitions).filter(c => c.competitors?.length === 2).reverse().map(c => fightGame(e, c))).sort((x, y) => order[x.state] - order[y.state]);
      return { games, updated: Date.now(), live: games.filter(g => g.state === 'in').length, prices: fights(games) };
    }
    let lost = null; const urls = await slateUrls(l), asked = urls.map(([u]) => board(u).catch(e => { lost = e; return null; })), later = u => /dates=|week=/.test(u); // today's games first: other days get a second more, then join on the next pass
    await Promise.all(asked.filter((_, i) => !later(urls[i][0]))); let slow = false; const got = await Promise.all(asked.map(p => Promise.race([p, new Promise(r => setTimeout(r, 1000, 'late'))]).then(d => d === 'late' ? (slow = true, null) : d))); if (!got.some(Boolean)) throw lost || new Error('slow'); // one dead request shouldn't empty the list
    const seen = new Set(), games = [];
    got.forEach((d, i) => list(d?.events).forEach(e => { const g = !seen.has(e.id) && toGame(e, l, urls[i][1]); if (g) { seen.add(e.id); const ago = Date.now() - new Date(g.start); if (!/^TBD/.test(g.a.name + g.b.name) && (g.state === 'in' || g.state === 'pre' && ago < 6 * HOUR || g.state === 'post' && ago < 16 * HOUR || g.state === 'off' && Math.abs(ago) < DAY)) games.push(g); } }));
    const early = (x, y) => new Date(x.start) - new Date(y.start), ranked = g => !!(g.a.rank || g.b.rank), of = (...t) => games.filter(g => t.includes(g.state)), big = l === 'cbb' ? (x, y) => ranked(y) - ranked(x) || early(x, y) : early;
    const all = [...of('in').sort(big).slice(0, 40), ...of('pre', 'off').sort(big).slice(0, 40), ...of('post').sort((x, y) => l === 'cbb' && ranked(y) - ranked(x) || early(y, x)).slice(0, 20)];
    return { games: all, updated: Date.now(), partial: lost ? 'lost' : slow ? 'slow' : false, live: of('in').length, prices: markets(all.filter(g => g.state === 'in' || g.state === 'pre')) }; // scores first, prices when they come
  };
  const fightGame = (e, c) => { const [a, b] = [...c.competitors].sort((x, y) => (x.order || 0) - (y.order || 0)).map(x => ({ name: x.athlete?.displayName || 'TBD', short: (x.athlete?.displayName || '').split(/\s+/).pop().slice(0, 4).toUpperCase(), id: x.id, record: list(x.records)[0]?.summary || '' })); return { competition: e.name, a, b, start: c.date || e.date, state: stage(c.status, 'mma').state, live: ['in', 'post'].includes(c.status?.type?.state) ? { ...stage(c.status, 'mma'), won: (w => w < 0 ? '' : 'ab'[w])([...c.competitors].sort((x, y) => (x.order || 0) - (y.order || 0)).findIndex(x => x.winner)) } : null, venue: hall(c.venue) || hall(list(e.venues)[0]), city: where(c.venue) || where(list(e.venues)[0]), note: [c.type?.abbreviation, c.format?.regulation?.periods && c.format.regulation.periods + ' rounds'].filter(Boolean).join(', '), rounds: c.format?.regulation?.periods, odds: {}, ev: { l: 'mma', comp: '', id: String(e.id), cid: String(c.id) }, draw: false }; };
  // Star players listed as hurt, for the game list. League-wide file, so it loads after the list and is kept for a few minutes.
  const HURT = { nba: 12e4, wnba: 12e4, nhl: 12e4, nfl: 3e5, mlb: 3e5 }, hurtFor = (l, start) => l === 'nfl' && start - Date.now() < 9e6 ? 12e4 : HURT[l]; // how long to reuse it: the football file is by far the largest
  // Who a team leans on over the season. The scoreboard's own "leaders" skip anyone already ruled out, so they can't be used for this.
  // Kept on the device for a day, a few teams at a time, so it never holds up a live score.
  const KEEP = 'edgeStars', shelf = (() => { try { return JSON.parse(localStorage[KEEP]) || {}; } catch { return {}; } })();
  const leans = async (l, ids) => {
    const need = ids.filter(id => !(Date.now() - shelf[l + id]?.t < DAY)), next = async () => { for (let id; id = need.shift();) { const d = await soft(`${E}${PATH[l]}/teams/${id}/athletes/statistics`, 6e4); if (d) shelf[l + id] = { t: Date.now(), n: [...core(l, d, id), ...passers(l, d, id)].map(p => p.name) }; } };
    if (need.length) { await Promise.all([next(), next(), next()]); try { localStorage[KEEP] = JSON.stringify(shelf); } catch {} }
    return id => shelf[l + id]?.n || [];
  };
  const outs = async (l, games) => {
    const soon = games.filter(g => g.state === 'pre'); if (!HURT[l] || !soon.length || l === 'nfl' && typeof navigator !== 'undefined' && navigator.connection?.saveData) return {};
    const d = await soft(`${E}${PATH[l]}/injuries`, hurtFor(l, Math.min(...soon.map(g => +new Date(g.start))))), by = new Map(list(d?.injuries).map(t => [String(t.id), list(t.injuries).filter(i => i.athlete?.displayName && !/active|probable/i.test(i.status || '') && !/coach|rest\b/i.test(i.details?.type || ''))])), o = {};
    const near = soon.filter(g => new Date(g.start) - Date.now() < (l === 'nfl' ? 8 : 2) * DAY), name = await leans(l, [...new Set(near.flatMap(g => [g.a.id, g.b.id]))].filter(id => by.get(id)?.length && l !== 'mlb'));
    for (const g of soon) { const f = ['a', 'b'].flatMap(s => { const seen = new Set(), stars = [...name(g[s].id), ...list(g.stars?.[s])]; return (by.get(g[s].id) || []).filter(i => { const n = i.athlete.displayName; return stars.includes(n) && !seen.has(n) && seen.add(n); }).map(i => ({ side: s, player: i.athlete.displayName, status: statusOf(i.status), rank: stars.indexOf(i.athlete.displayName), note: i.shortComment || '', t: i.date })); }); if (f.length) o[idOf(g.ev)] = f.sort((x, y) => x.rank - y.rank).slice(0, 4); }
    return o;
  };
  const statusOf = t => /injured reserve|^ir\b|^out|suspen|days?-il|\bil\b/i.test(t) ? 'Out' : /day-to-day/i.test(t) ? 'Day to day' : t;
  const find = async (l, a, b) => { const k = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, '').trim(), hit = (t, q) => { const n = k(t.name), s = k(q); return !!s && (n.includes(s) || s.includes(n) || k(t.short) === s); }; return (await slate(l)).games.find(g => (hit(g.a, a) && hit(g.b, b)) || (hit(g.a, b) && hit(g.b, a))) || null; };

  // ---- team history from schedules
  const played = (d, id) => list(d?.events).map(e => { const c = e.competitions?.[0], me = c?.competitors?.find(x => x.team?.id === id), op = c?.competitors?.find(x => x !== me); if (!me || !op || !c.status?.type?.completed || num(me.score?.value) == null) return null; return { id: e.id, date: e.date, home: me.homeAway === 'home', neutral: !!c.neutralSite, opp: op.team, f: num(me.score.value), a: num(op.score?.value) || 0 }; }).filter(Boolean).sort((x, y) => new Date(y.date) - new Date(x.date));
  const CLOSE = { nfl: 8, cfb: 8, nba: 5, wnba: 5, cbb: 5, nhl: 1, mlb: 1, soccer: 1 };
  const wl = v => `${v.filter(g => g.f > g.a).length}-${v.filter(g => g.f < g.a).length}${v.some(g => g.f === g.a) ? '-' + v.filter(g => g.f === g.a).length : ''}`;
  const wdl = v => [v.filter(g => g.f > g.a), v.filter(g => g.f === g.a), v.filter(g => g.f < g.a)].map(x => x.length).join('-');
  const LOW = /against|allowed|turnover|penalt(?!y kill)|foul|giveaway|cards|offside|ERA\b/i, SKIP = /streak|last ten|team turnovers|short.?hand|goals against average|^wins|^loss|\bpenalty minutes|penalty kicks|long balls|crosses|^total goals|goals for per game|power play goals/i;
  const tidy = t => t.replace(/^points against$/i, 'Points allowed per game').split(' ').map((w, i) => /^[A-Z]{2,4}$/.test(w) ? w : i ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  const statRows = (box, a, b) => { const T = id => list(box).find(t => t.team?.id === id)?.statistics || [], B = new Map(T(b).map(s => [s.name, s])); return T(a).map(s => { const o = B.get(s.name), x = num(s.displayValue), y = num(o?.displayValue), label = s.label || s.displayName || s.name; return o && x != null && y != null && (x || y) && !SKIP.test(label) ? { label: tidy(label), a: x, b: y, better: LOW.test(label) ? 'low' : 'high' } : null; }).filter(Boolean).filter((q, i, v) => v.findIndex(z => z.label === q.label) === i).sort((p, q) => /^(points|total points)/i.test(q.label) - /^(points|total points)/i.test(p.label)); };
  const deep = (d, name) => { for (const c of list(d?.results?.stats?.categories)) { const s = list(c.stats).find(x => x.name === name && (name !== 'sacks' || c.name === 'defensive')); if (s) return num(s.displayValue); } return null; };

  const SEASON = { foot: [['yardsPerGame', 'Total yards per game'], ['netPassingYardsPerGame', 'Passing yards per game'], ['rushingYardsPerGame', 'Rushing yards per game'], ['sacks', 'Sacks, season']], hoop: [['fieldGoalPct', 'Field goal %'], ['threePointPct', 'Three point %'], ['avgRebounds', 'Rebounds per game'], ['avgAssists', 'Assists per game'], ['avgBlocks', 'Blocks per game'], ['avgSteals', 'Steals per game'], ['avgTurnovers', 'Turnovers per game', 'low']], ice: [['faceoffPercent', 'Faceoffs won %'], ['shootingPct', 'Shooting %']] };
  const seasonRows = (l, da, db) => list(SEASON[FOOT.includes(l) ? 'foot' : HOOP.includes(l) ? 'hoop' : l === 'nhl' ? 'ice' : '']).map(([n, label, low]) => { const x = deep(da, n), y = deep(db, n); return x != null && y != null && (x || y) ? { label, a: r1(x), b: r1(y), better: low || 'high' } : null; }).filter(Boolean);
  // The players a team leans on, from season totals: top three scorers, or the lead passer, rusher and receiver.
  const core = (l, d, team) => { const of = n => list(list(d?.results).find(q => q.name === n)?.leaders), row = (x, role, avg) => ({ id: x.athlete?.id, name: x.athlete?.displayName, team, role, avg }), foot = FOOT.includes(l), nth = ['Leading', 'Second-leading', 'Third-leading'];
    return (foot ? [['passing', 'Lead passer'], ['rushing', 'Lead rusher'], ['receiving', 'Lead receiver']].flatMap(([n, role]) => of(n).slice(0, 1).map(x => row(x, role))) : HOOP.includes(l) ? of('game').slice(0, 3).map((x, i) => row(x, `${nth[i]} scorer, ${x.displayValue} a game`, num(x.displayValue))) : l === 'nhl' ? [...of('team').slice(0, 3).map((x, i) => row(x, `${nth[i]} scorer on the team`)), ...of('goalkeeping').slice(0, 1).map(x => row(x, 'Main goalie'))] : []).filter(x => x.id); };

  // A quarterback with a real share of the season's starts, even if a teammate has more yards.
  const passers = (l, d, team) => l !== 'nfl' ? [] : list(list(d?.results).find(q => q.name === 'passing')?.leaders).slice(1, 3).filter(x => { const v = n => num(String(stat(x, n) ?? '').replace(/,/g, '')); return v('ATT') >= 90 && v('NYDS/G') >= 150; }).map(x => ({ id: x.athlete?.id, name: x.athlete?.displayName, team, role: `Quarterback, ${Math.round(num(stat(x, 'NYDS/G')))} yards a game` }));
  const stat = (x, abbr) => { let v = null; const walk = o => { if (v != null || !o || typeof o !== 'object') return; if (o.abbreviation === abbr && o.displayValue != null) { v = o.displayValue; return; } for (const k in o) walk(o[k]); }; walk(x.statistics); return v; };

  // ---- weather
  const ROOF = /dome\b|allegiant|sofi|ford field|bank stadium|tropicana|jma wireless/i, OPENS = /at&t stadium|state farm stadium|mercedes-benz stadium|nrg stadium|reliant stadium|lucas oil|chase field|globe life field|loandepot|american family field|daikin|minute maid|rogers centre|t-mobile park/i;
  const SPOT = { BAL: [39.278, -76.6227], BUF: [42.7738, -78.787], CAR: [35.2258, -80.8528], CHI: [41.8623, -87.6167], CIN: [39.0955, -84.5161], CLE: [41.5061, -81.6995], DEN: [39.7439, -105.0201], GB: [44.5013, -88.0622], JAX: [30.324, -81.6373], KC: [39.0489, -94.4839], MIA: [25.958, -80.2389], NE: [42.0909, -71.2643], NYG: [40.8135, -74.0745], NYJ: [40.8135, -74.0745], PHI: [39.9008, -75.1675], PIT: [40.4468, -80.0158], SEA: [47.5952, -122.3316], SF: [37.403, -121.97], TB: [27.9759, -82.5033], TEN: [36.1665, -86.7713], WSH: [38.9076, -76.8645] };
  const weather = async (l, venue, info, homeAbb, neutral, start) => {
    if (!FOOT.includes(l) && l !== 'mlb' && l !== 'soccer') return { applies: false };
    if (ROOF.test(venue)) return { applies: false }; if (OPENS.test(venue)) return { applies: false, note: 'The stadium has a roof that can close, so weather rarely matters.' };
    const w = { applies: true, tempF: num(info?.temperature), gustMph: num(info?.gust), precipPct: num(info?.precipitation), windMph: null, sky: '', asOf: info ? 'ESPN forecast' : '', src: null };
    const at = l === 'nfl' && !neutral && SPOT[homeAbb], ahead = new Date(start) - Date.now();
    if (at && ahead > -3 * HOUR && ahead < 6.5 * DAY) {
      const pt = await soft(`${WX}points/${at.join(',')}`, DAY), url = pt?.properties?.forecastHourly, f = url && await soft(url.replace(/^http:/, 'https:'), HOUR / 2);
      const h = list(f?.properties?.periods).find(p => new Date(p.endTime) > Math.max(new Date(start), Date.now())); if (h) Object.assign(w, { tempF: h.temperature, windMph: num(h.windSpeed), precipPct: h.probabilityOfPrecipitation?.value ?? w.precipPct, sky: h.shortForecast, asOf: 'National Weather Service', src: `https://forecast.weather.gov/MapClick.php?lat=${at[0]}&lon=${at[1]}` });
    }
    if (w.tempF == null && w.windMph == null) return {};
    const wind = Math.max(w.windMph || 0, (w.gustMph || 0) * .7), wet = (w.precipPct || 0) >= 50, bits = [];
    if (wind >= 18) bits.push(l === 'mlb' ? 'Wind this strong changes how fly balls carry.' : 'Wind this strong hurts deep passes and long kicks. It lowers scoring more than it picks a winner.');
    if (wet && w.tempF != null && w.tempF <= 34) bits.push('Snow or ice is likely, which slows footing and favors running.'); else if (wet) bits.push('Rain is likely, which raises the odds of dropped balls and turnovers.');
    if (w.tempF != null && w.tempF <= 20) bits.push('Bitter cold makes the ball harder to throw, catch and kick.'); if (w.tempF >= 88) bits.push('Heat wears down whichever side has less depth.');
    w.rough = wind >= 18 || wet; w.effect = bits.join(' ') || 'Nothing here that should change how either side plays.'; return w;
  };

  // ---- news: headlines about these two teams, each shown once, under the team it is mostly about
  const NOISE = /fantasy|best bets|\bprops?\b|uniform|arrivals|photos|draft order|power rank|how to watch|where to watch|odds for every|every (bowl )?game|mock draft|gift|\bpicks\b|predictions|preview:|schedule|highlights|quotes of|history:|trophy|betting|\b\d{1,3}-\d{1,3}\b|\bbeats?\b|thriller/i;
  const AUTO = /^[^.]{3,60}\(\d+-\d+(-\d+)?[,)]/; // machine-written game previews, which only repeat the records
  const KINDS = ['Lineup', 'Coaching', 'Roster', 'Team news'];
  const kindOf = t => /coach|coordinator|play-?call|fired|\bhires?\b|front office|\bGM\b/i.test(t) ? 'Coaching' : /\btrade|\bsigns?\b|waive|\breleased?\b|contract|suspen|extension|claims?\b/i.test(t) ? 'Roster' : /injur|return|ruled out|\bout\b|miss(es|ed)?\b|clears?|to start\b|starting|doubtful|questionable|surgery|sidelined|activate|\bIR\b|fracture|sprain|strain|concussion/i.test(t) ? 'Lineup' : 'Team news';
  const kind = (h, d = '') => { const k = kindOf(h); return k === 'Team news' ? kindOf(d) : k; };
  const stop = t => /[.!?…”"’']$/.test(t) ? t : t + '.', blurb = a => { const d = (a.description || '').replace(/^[\s—–-]+/, ''); return a.headline && d && d.length < 220 && !d.startsWith(a.headline.slice(0, 30)) ? stop(a.headline) + ' ' + d : a.headline; };
  const news = (da, db, a, b) => {
    const at = (t, team) => { const i = [team.nick, team.name, team.place].filter(Boolean).map(n => t.indexOf(n)).filter(i => i >= 0); return i.length ? Math.min(...i) : Infinity; }, seen = new Map();
    for (const [d, t, side] of [[da, a, 'a'], [db, b, 'b']]) for (const n of list(d?.articles)) {
      const ids = new Set(list(n.categories).filter(c => c.type === 'team').map(c => String(c.teamId ?? c.team?.id)).filter(x => x !== 'undefined'));
      if (!n.headline || !ids.has(t.id) || ids.size > 2 || NOISE.test(n.headline) || AUTO.test(n.description || '') || Date.now() - new Date(n.published) > 10 * DAY || seen.has(n.headline)) continue;
      const ia = at(n.headline, a), ib = at(n.headline, b), own = ia < ib ? 'a' : ib < ia ? 'b' : ids.has(a.id) && ids.has(b.id) ? '' : side, k = kind(n.headline, n.description);
      seen.set(n.headline, { side: own, kind: k, text: blurb(n), certainty: /\b(sources?|report(s|edly)?|rumou?r)\b/i.test(n.headline + (n.description || '')) ? 'Reported' : 'ESPN', date: short(n.published), src: (n.links?.web?.href || '').replace(/^http:/, 'https:'), t: +new Date(n.published) });
    }
    const all = [...seen.values()].sort((x, y) => KINDS.indexOf(x.kind) - KINDS.indexOf(y.kind) || y.t - x.t);
    return ['a', 'b', ''].flatMap(sd => { let plain = 0; return all.filter(n => n.side === sd && (n.kind !== 'Team news' || plain++ < 2)).slice(0, 5); }).map(({ t, ...n }) => n);
  };
  // ---- late news: fresh headlines and injury updates that could change a game, matched to the next game each team or fighter plays
  const HOURS = { nfl: 48, cfb: 72, soccer: 72, mma: 168 }, lasts = l => (HOURS[l] || 30) * HOUR; // how long a story stays late news: shorter where teams play every other day
  const IDLE = /\b(retired|hall of fame|contract|extension|grievance|lawsuit|sues?|award|all-star|pro bowl|mvp|heisman|fine[sd]\b|jersey|apolog\w*|mock|history|owners?|ownership|anniversary|fantasy|sponsor\w*|recruit\w*|signee|schedule release|team news|athletic director|GM|general manager|commissioner|year deal|new deal|deal through|since (the )?trade|decision to|calls? out|defends?|rips|fumes?|plays? down|refuses|denies|interested|in talks|linked|rumou?rs?|explor\w+|mull\w*|wants? (to|out)|doesn't want|promises|sentence\w*|charges dropped|police|shooting|parade|return as coach|return of)\b|^(which|why|how|what|who|where|when|inside|meet)\b|\?$|'\d\d\b(?!ers)/i;
  const OVER = /\b(loss|win|victory|rout|draw|defeat|triumph) (to|over|vs|against|at|of)\b|\b(in|to|after|with) ([\w'-]+ ){0,2}(win|victory|loss|rout|draw|finale)\b|\b(beats?|tops|routs?|dominates?|rall(y|ies|ied)|surging|streak|skid|spoils|hat trick|by submission|KO's|knocks? (out|off)|loses? to|game-winning)\b|\bscores? \d|\b\d{1,3}-\d{1,3}\b(?! (weeks|days|months|games))|\b(snaps|snapped) \d|^without\b/i;
  const HARD = /\b(rule[sd]? out|won't (play|dress|start|return|have|suit|be available)|will not (play|return|start|be available)|not (expected|likely) to|to miss|out (for|vs|against|indefinitely|rest|with|at least|until|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d)|(is|are|be|remains?) out|inactive|doubtful|season-ending|done for (the )?season|sits? out|sitting out|scratched|shut(s|ting)? down|withdr[ae]ws?|pulls? out|off (the )?card|opts? out|opting out)\b|\bto (IR|injured reserve)\b|\bwithout (?!a\b|an\b|any\b)/i;
  const PAIN = /\b(injur\w*|torn|tears? (acl|achilles|\w+ ligament)|ruptur\w*|fractur\w*|broken (rib|hand|foot|finger|leg|arm|wrist|ankle|jaw|nose|thumb|toe|collarbone|bone|orbital)|surgery|procedure|concussion|protocol|lacerat\w*|contusion|sprain\w*|strain\w*|sore(ness)?|tightness|illness|questionable|game-time decision|day-to-day|week-to-week|load management|sidelined|MRI|infection|hurts? (his|her|\w+,))\b|\((knee|ankle|hamstring|shoulder|back|lower back|hip|calf|groin|wrist|elbow|hand|foot|toe|quad|oblique|ribs?|arm|neck|illness|rest|upper body|lower body|concussion|personal)\)|\bmiss(es|ing)? (at least|the|his|her|practice|weight|time|rest|\d|[A-Z])/i;
  const BACK = /\b(returns?\b|returning|to return|will play|to play\b(?! again)|expected to (play|start|return)|clear(s|ed)\b|activat\w*|reinstat\w*|back in .{0,24}(lineup|squad|team|action)|(make|for) .{0,24}debut|no injury designation|off injury report|available (for|vs|against)|to start\b|will start|named (the )?starter|to practice)\b/i;
  const bears = (headline, l, now = new Date()) => { // what a headline means for the next game, or null if nothing
    const t = String(headline || '').replace(/[‘’]/g, "'"), season = now.getFullYear() - (FOOT.includes(l) && now.getMonth() < 7 ? 1 : 0), is = (kind, sev) => ({ kind, sev });
    if (!t || IDLE.test(t) || (t.match(/\b20\d\d\b/g) || []).some(y => +y > season || +y < season - 1)) return null;
    if (/\b(postpon\w*|cancel+ed|called off|(bout|fight|matchup) (is )?off|reschedul\w*|relocat\w*|new venue|moved to (a )?(neutral|new|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|start time|kickoff time|delayed)\b/i.test(t)) return is('Schedule', 2);
    if (/\b(snow(storm|y|fall)?|blizzard|(winter|ice|tropical) storm|hurricane (?=[A-Z][a-z]+ (forces|makes|nears|hits))|lightning delay|wind chill|(heavy|persistent) rain|flood(s|ing)|air quality|high winds)\b/i.test(t)) return is('Weather', 1); // never just "Lightning" or "Hurricanes": those are teams
    const over = OVER.test(t) && !/\b(exits?|leaves|injured|hurts?|season-ending|out (for|at least|\d)|to miss|(with|due to) ([\w-]+ ){0,3}(injury|sprain|strain))\b/i.test(t), back = BACK.test(t);
    if (/\b(suspend(s|ed)?|suspension|ineligible|banned|arrest(ed)?|indefinitely|leave of absence|dismissed|AWOL)\b/i.test(t) && !/\b(former|ex-|\d+-year-old|not suspended|touchline|executive)/i.test(t)) return over ? null : is('Suspension', back ? 1 : 2);
    if (/\b(fire[sd]?|sack(s|ed)?|part(s|ed|ing)? ways|step(s|ping|ped)? down|interim|resign(s|ed)?|appoint\w*|hire[sd]?|hiring|name[sd]?|split(s|ting)?)\b/i.test(t) && /\b(coach|manager|boss|coordinator|OC|DC|interim|play-?call\w*)\b/i.test(t)) return is('Coaching', /\b(OC|DC|coordinator|assistant|hire[sd]?|hiring|splits?|splitting)\b/.test(t) ? 1 : 2);
    if (over) return null; if (HARD.test(t)) return is(/doubtful|not (expected|likely) to/i.test(t) ? 'Injury' : 'Out', 2); if (back && !/\bexits?\b|procedure/i.test(t)) return is('Return', 1);
    if (PAIN.test(t)) return is('Injury', /\b(season-ending|torn|ruptur\w*|fractur\w*|broken|surgery|tears?|misses|missing)\b/i.test(t) && !/\b(despite|avoid\w*|plays? through|playing with)\b/i.test(t) ? 2 : 1);
    if (/\b(benche[sd]|benching|new starter|starting (qb|quarterback|goalie|job)|sticking with|resting (starters|stars)|rest starters|missed meeting|no-show|short[- ]notice|weigh-?ins?|weight cut|replac(es|ing|ed) .{0,40}(card|fight|lineup)|new opponent|snap count)\b/i.test(t)) return is('Lineup', 1);
    if (l === 'cfb' && /\b(transfer portal|nfl draft)\b/i.test(t)) return is('Roster', 1); // bowl rosters
    return !/\b(says?|said|admits?|hasn't|not part)\b/i.test(t) && /\b(trade[sd]? (for|to|away)|trading|acquires?|lands?|ships?|claims? (QB|RB|WR|TE|LB|CB|S|DE|DT|OL|K|[A-Z][a-z]+ [A-Z])|waives?|cuts? |release[sd]? (QB|RB|WR|TE|LB|CB|S|DE|DT|OL|K|[A-Z][a-z]+ [A-Z])|his release|signs? (with|[A-Z])|to sign with|recalls? [A-Z]|called up)/.test(t) ? is('Roster', 1) : null;
  };
  const NICKS = { sixers: '76ers', niners: '49ers', fins: 'dolphins', bolts: 'chargers lightning', habs: 'canadiens' }, PLAIN = /^(united|city|town|state|university|club|athletic|county|real|san|new|los|las|st\.?|north|south|west|east|the|of)$/i;
  const calls = n => { const w = String(n || '').split(' '), v = [n, w.at(-1), w.slice(0, -1).join(' '), w[0]].filter(x => x && x.length > 3 && !PLAIN.test(x)); return [...new Set(v)].map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); }; // the ways a headline might name a team
  const RIVAL = "(?:vs\\.?|against|ahead of|before|versus|facing|face|over|take on|takes on) (?:the |No\\. \\d+ )?";
  const meets = (t, g) => { const m = /(?:\bvs\.?|\bagainst|\btakes? on|\bahead of(?: the)?) (?:the |No\. \d+ )?([A-Z0-9][\w'’.-]+(?: [A-Z][\w'’.-]+)?)/.exec(t); if (!m || /^Week\b/.test(m[1])) return null; // does the opponent it names play in this game? null when it names none
    const names = `${g.a.name} ${g.b.name}`.toLowerCase(), all = names.split(/[^a-z0-9]+/); return m[1].toLowerCase().replace(/['’]s\b/, '').split(' ').some(w => w.length > 2 && !PLAIN.test(w) && (names.includes(w.replace(/s$/, '')) || all.some(x => x.startsWith(w.slice(0, 3))) || (NICKS[w] || '').split(' ').some(x => x && names.includes(x)))); };
  const weekday = d => new Date(d).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/New_York' });
  const wrongDay = (t, start) => { const d = [...t.matchAll(/\b((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)(?:'s|’s)? (?:[\w-]+ ){0,2}(?:game|matchup|contest|match|tilt|clash|meeting|night|afternoon)\b/g)].map(m => m[1]); return d.length > 0 && !d.includes(weekday(start)); };
  const nextFor = (games, ok) => games.filter(ok).sort((x, y) => new Date(x.start) - new Date(y.start));
  const matched = (l, articles, games) => { // { game id: its late news }
    const out = {}, open = games.filter(g => g.state !== 'post'), done = games.filter(g => g.state === 'post'), ids = new Set();
    for (const n of articles) {
      const t = +new Date(n.published), key = String(n.id || n.headline); if (n.type !== 'HeadlineNews' || !n.headline || ids.has(key) || Date.now() - t > lasts(l)) continue; ids.add(key); const k = bears(n.headline, l); if (!k) continue;
      const cats = list(n.categories), who = cats.filter(c => c.type === 'athlete').map(c => ({ id: String(c.athleteId ?? c.athlete?.id ?? ''), name: c.description || '' })), d = (n.description || '').replace(/^[\s—–-]+/, ''), head = n.headline;
      const item = { key, ...k, text: head, more: d && d.length < 260 && !d.startsWith(head.slice(0, 30)) ? stop(d) : '', src: (n.links?.web?.href || '').replace(/^http:/, 'https:'), t, until: t + lasts(l), who: who.map(w => w.name) }, add = (g, side) => { const v = out[idOf(g.ev)] ||= []; if (!v.some(x => x.key === key)) v.push({ ...item, side }); };
      if (l === 'mma') { for (const g of open) { const on = s => who.some(w => w.id && w.id === String(g[s].id)) || head.includes(g[s].name), x = on('a'), y = on('b'); if (x || y) add(g, x && y ? '' : x ? 'a' : 'b'); } continue; }
      const tags = new Map(); for (const c of cats.filter(c => c.type === 'team')) { const id = String(c.teamId ?? c.team?.id ?? ''); if (id) tags.set(id, [...(tags.get(id) || []), c.description].filter(Boolean)); } if (!tags.size) continue;
      const named = text => [...tags].filter(([, names]) => names.flatMap(calls).some(c => [...text.matchAll(new RegExp(`(${RIVAL})?\\b${c}\\b`, 'g'))].some(m => !m[1]))).map(([id]) => id); // named as the subject, not just as the opponent
      let subject = named(head); const sure = subject.length || (subject = named(d.split(/[.!?]\s/)[0])).length; if (!sure) { if (tags.size > 2) continue; subject = [...tags.keys()]; }
      for (const id of subject.slice(0, 3)) { if (done.some(g => (g.a.id === id || g.b.id === id) && +new Date(g.start) > t)) continue; // they've played since
        const mine = nextFor(open, g => g.a.id === id || g.b.id === id), g = mine.find(x => meets(head, x)) || (mine[0] && meets(head, mine[0]) == null ? mine[0] : null); if (!g || wrongDay(head, g.start)) continue;
        const both = subject.includes(g.a.id) && subject.includes(g.b.id); add(g, !sure || both ? '' : g.a.id === id ? 'a' : 'b'); }
    }
    return out;
  };
  const NOTE = /ruled out|won['’]t|will not|downgraded|upgraded|questionable|doubtful|expected|will play|return|available|out for|is out|listed|miss|sidelined|surgery|to-week|inactive|limited|practice|cleared/i;
  const noted = (l, p, g) => { // an injury update from the last day, as news
    const t = +new Date(p.t), bare = l === 'nhl' && p.status && Date.now() - t < DAY, n = bare ? `${p.player} is listed as ${p.status.toLowerCase()}.` : String(p.note || ''), ln = p.player.split(' ').slice(1).join(' '); if (!(Date.now() - t < Math.min(lasts(l), DAY * 1.5)) || !bare && n.split(' ').length < 6 || !NOTE.test(n) || /['’]s [\d-]* ?(overtime |double-overtime )?(loss|win|victory)/.test(n) || wrongDay(n, g.start) || g.a.name && g.b.name && meets(n, g) === false) return null;
    const k = HARD.test(n.replace(/[’]/g, "'")) || bare && /^out/i.test(p.status); return { key: p.player + t, kind: k && !/doubtful|not (expected|likely) to/i.test(n) ? 'Out' : 'Injury', sev: k ? 2 : 1, side: p.side, text: ln && n.startsWith(ln) ? p.player + n.slice(ln.length) : n, more: '', src: p.src || '', t, until: t + lasts(l), who: [p.player] };
  };
  const wire = async (l, games, hurt = {}, deep = true) => { // late news for every game on a list. Without `deep`, from the league's own feed alone, which is one quick request
    const feeds = l === 'soccer' ? (games.length ? [...new Set(games.map(g => g.ev.comp))] : Object.keys(SOCCER)).map(c => SOCCER[c][0]) : [PATH[l]], near = !deep || l !== 'nfl' || typeof navigator !== 'undefined' && navigator.connection?.saveData ? [] : [...new Set(games.filter(g => g.state === 'pre' && new Date(g.start) - Date.now() < 2.5 * DAY).flatMap(g => [g.a.id, g.b.id]))];
    const main = await Promise.all(feeds.map(p => get(`${E}${p}/news?limit=50`, 6e4))), more = [], next = async () => { for (let id; id = near.shift();) more.push(await soft(`${E}${PATH[l]}/news?team=${id}&limit=10`, 9e5)); }; await Promise.all([next(), next(), next()]); // the football feed is busy enough to push stories out within a day
    const out = matched(l, [...main, ...more].flatMap(d => list(d?.articles)), games);
    const first = (g, id) => nextFor(games, x => x.state !== 'post' && (x.a.id === id || x.b.id === id))[0] === g; // an injury note is about the team's next game, not the one after
    for (const g of games) for (const p of g.state === 'pre' ? list(hurt[idOf(g.ev)]) : []) { const n = first(g, g[p.side].id) && noted(l, p, g); if (n) (out[idOf(g.ev)] ||= []).push(n); }
    for (const id in out) out[id] = Edge.latest(out[id]); return out;
  };
  const lines = html => { const t = String(html || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').replace(/ ,/g, ',').replace(/\b(No|vs|St|Jr|Sr|Dr|Mr|Ms|Mt|Ft|[A-Z])\.(?=\s)/g, '$1\u2024'); return (t.match(/[^.!?]+[.!?]+["”]?/g) || []).map(s => s.trim().replace(/^[—\s]+/, '').replace(/\u2024/g, '.')).filter(s => s.split(' ').length > 7 && s.split(' ').length <= 38); };

  // ---- what a win is worth: playoff seeds, clinched and eliminated flags, league places
  const SPOTS = { nfl: 7, nba: 6, wnba: 8, nhl: 8, mlb: 6 };
  const standing = async (l, P) => { const d = await soft(ST + P + '/standings', 6e5), out = []; const walk = n => { if (n.standings?.entries) out.push({ name: n.abbreviation || n.name || '', rows: n.standings.entries.map(e => { const v = k => list(e.stats).find(q => q.name === k); return { id: e.team?.id, seed: num(v('playoffSeed')?.value ?? v('rank')?.value), w: num(v('wins')?.value) || 0, l: num(v('losses')?.value) || 0, pts: num(v('points')?.value), flag: String(v('clincher')?.displayValue || '').toLowerCase(), note: e.note?.description || '' }; }).sort((x, y) => x.seed - y.seed) }); list(n.children).forEach(walk); }; if (d) walk(d); return out; };
  const stakesFor = (l, groups, t, side, page) => {
    const g = groups.find(q => q.rows.some(x => x.id === t.id)), me = g?.rows.find(x => x.id === t.id); if (!me || !me.seed) return null;
    const ice = l === 'nhl', behind = (x, y) => ice ? x.pts - y.pts : ((x.w - y.w) + (y.l - x.l)) / 2, unit = ice ? 'point' : 'game', n = (k, u) => `${k} ${u}${k === 1 ? '' : 's'}`, done = text => ({ side, src: page, ...text });
    if (l === 'soccer') { const top = g.rows[0], drop = g.rows.find(x => /relegat/i.test(x.note)), safe = drop && me.seed < drop.seed ? me.pts - drop.pts : null, bits = [`${t.record} (won-drawn-lost), ${n(me.pts, 'point')}`]; if (me === top) bits.push('leading the table'); else if (top.pts - me.pts <= 12) bits.push(`${n(top.pts - me.pts, 'point')} off the top`); if (me.note) bits.push(/relegat/i.test(me.note) ? 'in the relegation places' : `in a place that earns ${me.note.replace(/ (qualifying|qualification)$/i, '')}`); if (safe != null && safe <= 9) bits.push(`${n(safe, 'point')} above the drop`); return done({ level: `${ord(me.seed)} of ${g.rows.length}`, text: bits.join(', ') + '.' }); }
    const cut = SPOTS[l], out = g.rows.find(x => x.seed === cut + 1), last = g.rows.find(x => x.seed === cut), conf = g.name.replace(/ Conference$/, ''), games = me.w + me.l; if (!cut || !out || games < 10) return null;
    if (me.flag === 'e') return done({ level: 'Eliminated', gone: true, text: `${t.record} and out of the playoff race.` });
    if (/^[xyzp*]/.test(me.flag)) { const top = g.rows[0], gap = behind(top, me), won = me.flag !== 'x'; return done({ level: 'Clinched', safe: true, text: `${t.record}, ${won ? (l === 'nfl' || me.flag === 'y' ? 'division already won' : 'top spot already won') : 'playoff place already secured'}. ${me === top ? `Holds the top seed in the ${conf}${l === 'nfl' ? ', which earns a first-round bye' : ''}.` : `Seeded ${ord(me.seed)} in the ${conf}, ${gap > 0 ? n(gap, unit) + ' behind' : 'level with'} the top seed${l === 'nfl' ? ', which earns a first-round bye' : ''}.`}` }); }
    const inside = me.seed <= cut, gap = inside ? behind(me, out) : behind(last, me), tight = gap <= ({ nfl: 1, nhl: 6 }[l] || 3) && games >= ({ nfl: 10, nba: 50, nhl: 52, mlb: 115, wnba: 28 }[l] || 0); // only once the season is far enough along to matter
    return done({ level: tight ? 'Playoff race' : `${ord(me.seed)} of ${g.rows.length}`, tight, text: `${t.record}, ${ord(me.seed)} in the ${conf}. ${inside ? `In the ${l === 'nba' ? 'top six, which skips the play-in' : 'playoff places'}, ${gap > 0 ? n(gap, unit) + ' clear of' : 'level with'} the first team outside.` : `${gap > 0 ? n(gap, unit) + ' behind' : 'Level with'} the last ${l === 'nba' ? 'top-six spot, which skips the play-in' : 'playoff place'}.`}` });
  };

  // ---- players against this opponent
  const WANT = { passingYards: ['passing', 'YDS', 'Passing yards'], rushingYards: ['rushing', 'YDS', 'Rushing yards'], receivingYards: ['receiving', 'YDS', 'Receiving yards'], points: ['averages', 'PTS', 'Points'], rebounds: ['averages', 'REB', 'Rebounds'], assists: ['averages', 'AST', 'Assists'], pointsPerGame: ['averages', 'PTS', 'Points'], reboundsPerGame: ['averages', 'REB', 'Rebounds'], assistsPerGame: ['averages', 'AST', 'Assists'] };
  const stars = s => list(s.leaders).flatMap(t => list(t.leaders).map(c => ({ team: t.team?.id, cat: c.name, title: c.displayName, id: c.leaders?.[0]?.athlete?.id, name: c.leaders?.[0]?.athlete?.displayName, want: WANT[c.name] }))).filter(x => x.id);
  const boxStat = (sum, p) => { const t = list(sum?.boxscore?.players).find(x => x.team?.id === p.team); for (const g of list(t?.statistics)) { if (p.want[0] !== 'averages' && g.name !== p.want[0]) continue; const i = list(g.labels || g.names).indexOf(p.want[1]), a = list(g.athletes).find(x => x.athlete?.id === p.id); if (a && i >= 0 && num(a.stats?.[i]) != null) return num(a.stats[i]); } return null; };
  const seasonStat = (d, p) => { const c = list(d?.categories).find(x => x.name === p.want[0]), row = c?.statistics?.at(-1)?.stats, L = list(c?.labels), v = num(row?.[L.indexOf(p.want[1])]), gp = num(row?.[L.indexOf('GP')]); return v == null ? null : p.want[0] === 'averages' ? v : gp ? v / gp : null; };

  // ---- injuries
  const hurtList = (s, a, start, lead, core, page, all) => { // the game page lists five a team at most, so the league-wide file wins where there is one
    const hurt = [], ours = list(s.injuries), mine = t => String(t.id) === a.id || ours.some(q => q.team?.id === String(t.id)), full = list(all?.injuries).filter(mine).map(t => ({ team: { id: String(t.id) }, injuries: t.injuries }));
    for (const t of full.length ? [...full, ...ours.filter(q => !full.some(f => f.team.id === q.team?.id))] : ours) { const side = t.team?.id === a.id ? 'a' : 'b'; for (const i of list(t.injuries)) {
      const pos = i.athlete?.position?.abbreviation || '', d = i.details || {}, st = statusOf(i.status), me = p => i.athlete?.id ? p.id === i.athlete.id : p.name === i.athlete?.displayName, who = core.find(p => p.side === side && me(p)), relief = pos === 'QB' && !who && !/coach/i.test(d.type || '') && (Date.now() - new Date(i.date)) / DAY < 10 && !/injured reserve/i.test(i.status) && list(t.injuries).some(q => /out|injured reserve/i.test(q.status) && core.some(p => (q.athlete?.id ? p.id === q.athlete.id : p.name === q.athlete?.displayName) && /passer/.test(p.role))), L = lead.filter(p => me(p) && !/tackle|sack|interception/i.test(p.title || '')).map(p => (p.title || '').toLowerCase()), age = (Date.now() - new Date(i.date)) / DAY, rested = /coach|rest\b|personal/i.test(d.type || ''), big = !/coach/i.test(d.type || '') && (L.length > 0 || !!who || relief) && !(age > 21 && /injured reserve/i.test(i.status)), more = d.detail && d.detail !== 'Not Specified' && d.detail.toLowerCase() !== (d.type || '').toLowerCase() ? d.detail.toLowerCase() : '';
      hurt.push({ side, player: i.athlete?.displayName, pos, status: st, injury: [d.side && d.side !== 'Not Specified' ? d.side : '', d.type || i.type?.description || '', more].filter(Boolean).join(' ').replace(/^coach's decision$/i, 'Coach’s decision, not listed as hurt'), importance: big ? 'high' : age < 7 && !rested ? 'medium' : 'low', lean: big ? (n => n < 0 ? 9 : n)(core.filter(p => p.side === side).indexOf(who)) : 9, effect: [who ? who.role + '.' : relief ? 'Backup quarterback, and the lead passer is hurt too.' : L.length ? `Team leader in ${[...new Set(L)].join(' and ')}.` : '', /injured reserve/i.test(i.status) ? 'On injured reserve.' : '', d.returnDate && new Date(d.returnDate) > new Date(start) ? `Possible return ${short(d.returnDate + 'T17:00Z')}.` : ''].filter(Boolean).join(' '), asOf: 'Updated ' + short(i.date), src: page, age, note: i.shortComment || '', t: i.date });
    } }
    const rank = p => ({ high: 0, medium: 1, low: 2 })[p.importance]; return hurt.filter((p, i) => p.player && !/^active$/i.test(p.status) && hurt.findIndex(q => q.side === p.side && q.player === p.player) === i).sort((x, y) => rank(x) - rank(y) || x.lean - y.lean || x.age - y.age);
  };

  // ---- the report
  const factor = (label, why, points, priced) => ({ label, why, points: Math.round(clamp(points, -6, 6) * 2) / 2, priced });
  const an = n => (/^(8|11$|18$)/.test(n) ? 'an ' : 'a ') + n;
  const finish = r => { // shared wrap-up: probabilities, headline, evidence, checks
    const books = Edge.noVig(r.odds.aML, r.odds.bML, r.odds.drawML); // season scoring and close-game records used to nudge the price. Replayed on 5,871 past games they made it slightly worse, so now they only inform.
    r.factors = r.factors.filter(f => f.points).sort((x, y) => Math.abs(y.points) - Math.abs(x.points)).slice(0, 7);
    const q = r.availability.filter(p => p.importance === 'high' && !/^out$/i.test(p.status))[0] || r.availability.find(p => p.importance === 'high'), fav = books == null ? null : books >= .5 ? r.a : r.b, fp = Math.round(Math.max(books, 1 - books) * 100);
    r.headline = [fav && (r.draw && fav === r.b ? `Sportsbooks give ${r.a.name} ${an(Math.round(books * 100))}% chance to win.` : `Sportsbooks give ${fav.name} ${an(fp)}% chance.`), q && `${/^out/i.test(q.status) ? `The biggest absence is ${q.player}` : `The biggest question is ${q.player}, listed as ${q.status.toLowerCase()}`}${q.injury ? ` (${q.injury.toLowerCase()})` : ''}.`].filter(Boolean).join(' ') || r.headline || '';
    if (!Object.keys(r.odds).some(k => k.endsWith('ML'))) r.risks.push('No sportsbook odds are posted in the feed yet. Type them in above to get a fair price.');
    r.updated = r.newsAt = Date.now(); r.live = true; return r;
  };
  const teamReport = async ev => {
    const P = pathOf(ev.l, ev.comp), sumUrl = id => `${E}${P}/summary?event=${id}`, s = await get(sumUrl(ev.id), 3e4), h = s.header?.competitions?.[0]; if (!h) throw new Error('no event');
    const S = Object.fromEntries(h.competitors.map(x => [x.homeAway, x])), soccer = ev.l === 'soccer', [ca, cb] = soccer ? [S.home, S.away] : [S.away, S.home];
    const T = x => ({ name: x.team.displayName || x.team.name, short: x.team.abbreviation || '', id: x.team.id, color: x.team.color || '', alt: x.team.alternateColor || '', nick: x.team.name || '', place: x.team.location || '', record: list(x.record).find(r => r.type === 'total')?.summary || list(x.record)[0]?.summary || '' });
    const a = T(ca), b = T(cb), yr = s.header.season?.year, start = h.date, venue = hall(s.gameInfo?.venue), years = yr ? Array.from({ length: FOOT.includes(ev.l) ? 5 : 3 }, (_, i) => yr - i) : [];
    const type = s.header.season?.type, sched = async (t, y) => { // regular season and playoffs are separate lists
      const u = `${E}${P}/teams/${t}/schedule?season=${y}`, ttl = y === yr ? 3e5 : DAY; if (soccer) return soft(u, ttl);
      const d = await Promise.all([soft(u + '&seasontype=2', ttl), y < yr || type === 3 ? soft(u + '&seasontype=3', ttl) : null]); return { events: d.flatMap(q => list(q?.events)) };
    }, pre = !h.status || stage(h.status, ev.l).state === 'pre';
    const r = { id: idOf(ev), league: ev.l, leagueName: soccer ? SOCCER[ev.comp][1] : NAME[ev.l], a, b, start, venue, city: where(s.gameInfo?.venue), neutral: !!h.neutralSite, ev, draw: soccer, odds: {}, factors: [], reasons: [], risks: [], watch: [], extras: [], stakes: [], news: [], availability: [], meetings: [], versus: [], form: [] };
    const page = `https://www.espn.com/${soccer ? 'soccer/match' : { cfb: 'college-football', cbb: 'mens-college-basketball' }[ev.l] ? `${{ cfb: 'college-football', cbb: 'mens-college-basketball' }[ev.l]}/game` : ev.l + '/game'}/_/gameId/${ev.id}`;
    const pc = list(s.pickcenter)[0] || {}, k = soccer ? ['home', 'away'] : ['away', 'home'], oa = ml(pc[k[0] + 'TeamOdds']?.moneyLine), ob = ml(pc[k[1] + 'TeamOdds']?.moneyLine);
    if (oa && ob) r.odds = { aML: oa, bML: ob, drawML: ml(pc.drawOdds?.moneyLine) || undefined, book: pc.provider?.name || 'Sportsbook', spread: line(pc.details), total: pc.overUnder ? String(pc.overUnder) : '', asOf: 'live' };
    const home = S.home.team, [A, B, old, da, dbb, na, nb, table, wx, , sa, sb, everyone] = await Promise.all([sched(a.id, yr), sched(b.id, yr), Promise.all(years.slice(1).map(y => sched(a.id, y))), soft(`${E}${P}/teams/${a.id}/statistics`, HOUR), soft(`${E}${P}/teams/${b.id}/statistics`, HOUR), soft(`${E}${P}/news?team=${a.id}&limit=30`, 12e4), soft(`${E}${P}/news?team=${b.id}&limit=30`, 12e4), standing(ev.l, P), weather(ev.l, venue, s.gameInfo?.weather, home.abbreviation, h.neutralSite, start), r.odds && Promise.race([markets([{ ...r, ev, state: stage(h.status, ev.l).state }]), new Promise(q => setTimeout(q, typeof window === 'undefined' ? 9000 : 700))]), STAGE[ev.l] ? soft(`${E}${P}/teams/${a.id}/athletes/statistics`, HOUR) : null, STAGE[ev.l] ? soft(`${E}${P}/teams/${b.id}/athletes/statistics`, HOUR) : null, HURT[ev.l] ? soft(`${E}${P}/injuries`, hurtFor(ev.l, +new Date(h.date))) : null]);
    r.weather = wx; r.state = stage(h.status, ev.l).state; const ga = played(A, a.id).filter(g => new Date(g.date) < new Date(start)), gb = played(B, b.id).filter(g => new Date(g.date) < new Date(start));

    // Season numbers
    r.stats = pre ? statRows(s.boxscore?.teams, a.id, b.id) : seasonRows(ev.l, da, dbb); if (HOOP.includes(ev.l)) r.norm = { fg: [deep(da, 'fieldGoalPct'), deep(dbb, 'fieldGoalPct')], tp: [deep(da, 'threePointPct') ?? deep(da, 'threePointFieldGoalPct'), deep(dbb, 'threePointPct') ?? deep(dbb, 'threePointFieldGoalPct')] };
    if (FOOT.includes(ev.l)) for (const [n, label, better] of [['thirdDownConvPct', 'Third-down conversion %', 'high'], ['redzoneTouchdownPct', 'Red-zone touchdown %', 'high'], ['turnOverDifferential', 'Turnover margin, season', 'high']]) { const x = deep(da, n), y = deep(dbb, n); if (x != null && y != null && (x || y)) r.stats.push({ label, a: r1(x), b: r1(y), better }); }
    const pf = g => avg(g.map(x => x.f)), pa = g => avg(g.map(x => x.a));
    if (ga.length && gb.length) { r.scoring = { aFor: pf(ga), aAgainst: pa(ga), bFor: pf(gb), bAgainst: pa(gb), aGames: ga.length, bGames: gb.length, home: h.neutralSite ? 'neutral' : soccer ? 'a' : 'b' }; const u = soccer || ev.l === 'nhl' ? 'Goals' : ev.l === 'mlb' ? 'Runs' : ''; if (u || !r.stats.length) r.stats.unshift({ label: `${u || 'Points'} per game`, a: r1(pf(ga)), b: r1(pf(gb)), better: 'high' }, { label: `${u || 'Points'} allowed per game`, a: r1(pa(ga)), b: r1(pa(gb)), better: 'low' }); }
    if (soccer) r.stats = r.stats.filter(q => q.label !== 'Goals against').map(q => /per game|%/.test(q.label) ? q : { ...q, label: q.label + ', season' });
    r.stats = r.stats.slice(0, 13); r.statSrc = [page];
    const f5 = g => g.slice(0, 5).map(x => `${x.f > x.a ? 'W' : x.f < x.a ? 'L' : 'D'} ${x.f}-${x.a} ${x.home ? '' : 'at '}${x.opp.shortDisplayName || x.opp.abbreviation}`).join(', '); if (ga.length) r.form.push({ side: 'a', text: f5(ga) }); if (gb.length) r.form.push({ side: 'b', text: f5(gb) });

    // Side-by-side facts
    const x = (label, m, n) => (m || n) && r.extras.push({ label, a: m || '', b: n || '' }), rest = g => g.length ? Math.round((new Date(iso(start, 'America/New_York')) - new Date(iso(g[0].date, 'America/New_York'))) / DAY) : null, ra = rest(ga), rb = rest(gb), days = n => n == null ? '' : n === 1 ? 'Played yesterday' : `${n} days`;
    const W = soccer ? wdl : wl, cl = CLOSE[ev.l], ka = ga.filter(g => Math.abs(g.f - g.a) <= cl), kb = gb.filter(g => Math.abs(g.f - g.a) <= cl), road = (g, isHome) => { const v = g.filter(q => !q.neutral && q.home === isHome); return v.length ? `${W(v)} ${isHome ? 'at home' : 'on the road'}` : ''; }, ten = g => g.length >= 10 ? `${W(g.slice(0, 10))}, ${r1(pf(g.slice(0, 10)))} scored, ${r1(pa(g.slice(0, 10)))} allowed` : '';
    if (ra < 30 || rb < 30) x('Days since last game', days(ra), days(rb)); x(soccer ? 'Home or road (won-drawn-lost)' : 'Home or road', road(ga, soccer), road(gb, !soccer)); x(`Games decided by ${cl} or less`, ka.length && W(ka), kb.length && W(kb)); x('Last 10', ten(ga), ten(gb));
    const pr = s.predictor; if (pr?.homeTeam?.gameProjection) x('ESPN’s own forecast', Math.round(pr[soccer ? 'homeTeam' : 'awayTeam'].gameProjection) + '%', Math.round(pr[soccer ? 'awayTeam' : 'homeTeam'].gameProjection) + '%');
    if (h.neutralSite) x('Venue', 'Neutral site', 'Neutral site');

    // Meetings, and how today’s key players did in them
    const met = [...ga, ...old.flatMap(d => played(d, a.id))].filter(g => g.opp.id === b.id).sort((p, q) => new Date(q.date) - new Date(p.date)).slice(0, 5);
    r.season = yr; r.past = { a: ga.map(g => String(g.id)), b: gb.map(g => String(g.id)) }; // finished games this season
    r.meetings = met.map(g => ({ date: long(g.date), winner: g.f > g.a ? 'a' : g.f < g.a ? 'b' : 'draw', score: `${Math.max(g.f, g.a)}-${Math.min(g.f, g.a)}`, note: g.neutral ? 'Neutral site' : `At ${g.home ? a.name : b.name}` }));
    const lead = pre ? stars(s) : [], keys = [...core(ev.l, sa, a.id), ...core(ev.l, sb, b.id)]; r.core = [...keys, ...passers(ev.l, sa, a.id), ...passers(ev.l, sb, b.id)].map(({ id, name, team, role, avg }) => ({ id, name, side: team === a.id ? 'a' : 'b', role, avg }));
    const live = pre ? [] : keys.filter(p => HOOP.includes(ev.l) || FOOT.includes(ev.l)).flatMap(p => HOOP.includes(ev.l) ? [{ ...p, cat: 'points', want: WANT.points }] : [{ ...p, cat: p.role, want: WANT[/passer/.test(p.role) ? 'passingYards' : /rusher/.test(p.role) ? 'rushingYards' : 'receivingYards'] }]);
    const key = [...lead, ...live].filter(p => p.want).filter((p, i, v) => v.findIndex(q => q.id === p.id && q.cat === p.cat) === i).slice(0, 6);
    if (key.length && met.length) {
      const [box, sea] = await Promise.all([Promise.all(met.slice(0, 3).map(g => soft(sumUrl(g.id), DAY))), Promise.all(key.map(p => soft(`${C}${P}/athletes/${p.id}/stats`, HOUR)))]);
      key.forEach((p, i) => { const v = box.map(d => boxStat(d, p)).filter(n => n != null), m = seasonStat(sea[i], p); if (v.length && m != null) r.versus.push({ side: p.team === a.id ? 'a' : 'b', player: p.name, stat: p.want[2], vs: r1(avg(v)), season: r1(m), games: v.length }); });
      r.versus.sort((p, q) => p.side.localeCompare(q.side));
    }

    // Injuries. Odds move within minutes of big news, so only fresh reports on team leaders get a nudge, and a small one.
    const every = hurtList(s, a, start, lead, r.core, page, everyone), hurt = ['a', 'b'].flatMap(q => every.filter(p => p.side === q).slice(0, 12)); r.moreHurt = Object.fromEntries(['a', 'b'].map(q => [q, Math.max(0, every.filter(p => p.side === q).length - 12)]));
    r.availability = hurt; const nudged = {}, unit = HOOP.includes(ev.l) ? 2.5 : FOOT.includes(ev.l) ? 1.5 : 1;
    const weigh = p => (p.pos === 'QB' ? 3 : unit) * (p.status === 'Out' ? 1 : /doubt/i.test(p.status) ? .8 : /prob/i.test(p.status) ? .1 : .4) * (p.age <= 1 ? .6 : p.age <= 3 ? .3 : 0);
    for (const p of hurt.filter(p => p.importance === 'high').sort((x, y) => weigh(y) - weigh(x))) { const w = weigh(p) * (nudged[p.side] ? .3 : 1); nudged[p.side] = 1; r.factors.push(factor(`${p.player} ${p.status.toLowerCase()}`, `${p.effect || 'Key player.'} ${p.asOf}.`, p.side === 'a' ? -w : w, p.age <= 1 ? 'Partly priced in' : 'Likely priced in')); }
    hurt.forEach(p => { delete p.age; delete p.lean; });

    // Rest, weather
    if (ra != null && rb != null && ra < 15 && rb < 15) { const quick = [...HOOP, 'nhl'].includes(ev.l), gap = quick ? (rb === 1) - (ra === 1) : clamp(Math.trunc((ra - rb) / 3), -1, 1); if (gap && ev.l !== 'mlb') r.factors.push(factor('Rest', quick ? `${gap > 0 ? b.name : a.name} played yesterday; ${gap > 0 ? a.name : b.name} didn’t.` : `${gap > 0 ? a.name : b.name} had ${Math.abs(ra - rb)} more days off.`, gap * (quick ? 1.5 : .5), 'Likely priced in')); }
    const p0 = Edge.noVig(r.odds.aML, r.odds.bML, r.odds.drawML); if (wx.rough && p0 != null && Math.abs(p0 - .5) > .08) r.factors.push(factor('Rough weather', 'Bad conditions add randomness, which helps the underdog a little.', p0 > .5 ? -.5 : .5, 'Partly priced in'));

    // Stakes: the playoff table where there is one, else the group in this game's feed
    const sk = [[a, 'a'], [b, 'b']].map(([t, sd]) => {
      const x = type === 3 || type === 1 ? null : stakesFor(ev.l, table, t, sd, page); if (x) return x;
      for (const g of type === 1 ? [] : list(s.standings?.groups)) { const rows = list(g.standings?.entries), i = rows.findIndex(e => e.id === t.id); if (i >= 0) return { side: sd, level: `${ord(i + 1)} of ${rows.length}`, text: `${t.record ? t.record + ' in' : 'In'} the ${String(g.header || s.standings.header || 'standings').replace(/^\d{4}(-\d\d)?\s*|\s*Standings$/g, '')}.`, src: page }; } return null;
    });
    if (sk[0] && sk[1] && !!sk[0].gone !== !!sk[1].gone) { const [up, dn, sg] = sk[0].gone ? [b, a, -1] : [a, b, 1]; if (!(sk[0].safe || sk[1].safe)) r.factors.push(factor('Only one side needs it', `${up.name} still has a playoff spot to play for; ${dn.name} doesn’t.`, sg * .5, 'Likely priced in')); }
    sk.forEach((x, i) => { if (x?.safe && ['nfl', 'nba'].includes(ev.l)) r.watch.push(`Whether ${[a, b][i].name} rest${['nfl', 'nba'].includes(ev.l) ? '' : 's'} starters, with a playoff place already secured`); });
    r.stakes = sk.filter(Boolean).map(({ gone, safe, tight, ...x }) => x);
    const note = s.header.gameNote || list(h.notes)[0]?.headline; if (note) r.stakes.unshift({ side: '', level: 'Occasion', text: stop(note), src: page });
    const story = lines(s.article?.story), said = (re, n, not) => story.filter(t => re.test(t) && !(not && not.test(t))).slice(0, n), art = (s.article?.links?.web?.href || page).replace(/^http:/, 'https:');
    if (pre) { for (const t of said(/clinch|playoff|postseason|eliminat|\bseed|first place|tiebreak|\bbye\b|relegat|title race/i, 1)) r.stakes.push({ side: '', level: 'From the preview', text: `“${t}”`, src: art }); for (const t of said(/\bcoach\b.*[“"]|[“"].*\bcoach\b|[“"].*(said|says)/i, 2)) r.news.push({ side: '', kind: 'In their words', text: t, certainty: 'Quote', date: '', src: art, t: 0 }); }
    r.news.push(...news(na, nb, a, b)); r.news.forEach(n => delete n.t);
    if (pre) { // late news about this game, as long as neither team has another one first
      const near = (d, t) => list(d?.events).map(e => { const c = e.competitions?.[0], x = list(c?.competitors).map(q => ({ id: String(q.team?.id), name: q.team?.displayName || '' })); return x.length === 2 && String(e.id) !== ev.id && !c.status?.type?.completed && Date.now() - new Date(e.date) < 4 * HOUR && new Date(e.date) < new Date(start) ? { a: x[0], b: x[1], start: e.date, state: 'pre', ev: { ...ev, id: String(e.id) } } : null; }).filter(Boolean);
      const sooner = { a: near(A), b: near(B) }, past = [[ga, a], [gb, b]].flatMap(([v, t]) => v.slice(0, 1).map(g => ({ state: 'post', start: g.date, a: t, b: {}, ev }))), me = { a, b, start, ev, state: 'pre' };
      r.late = Edge.latest([...list(matched(ev.l, [...list(na?.articles), ...list(nb?.articles)], [me, ...sooner.a, ...sooner.b, ...past])[r.id]), ...every.filter(p => p.importance === 'high' && !sooner[p.side].length).map(p => noted(ev.l, p, me)).filter(Boolean)]);
    }
    every.forEach(p => { delete p.note; delete p.t; });

    // Evidence and checks
    const net = g => pf(g) - pa(g), sgn = v => (r1(v) > 0 ? '+' : r1(v) < 0 ? '−' : '') + Math.abs(r1(v)), gap = (m, n, t) => m > n ? t(a, b, m, n) : t(b, a, n, m);
    if (ga.length && gb.length) r.reasons.push(gap(net(ga), net(gb), (p, q, m, n) => `Better scoring margin: ${p.name}, ${sgn(m)} a game against ${sgn(n)}.`));
    if (met.length > 1) { const w = met.filter(g => g.f > g.a).length, l2 = met.filter(g => g.f < g.a).length; if (w !== l2) r.reasons.push(`${w > l2 ? a.name : b.name} won ${Math.max(w, l2) === met.length ? `all of the last ${met.length}` : `${Math.max(w, l2)} of the last ${met.length}`} meetings.`); }
    if (road(ga, soccer) && road(gb, !soccer) && !h.neutralSite) r.reasons.push(`${a.name}: ${road(ga, soccer)}. ${b.name}: ${road(gb, !soccer)}.`);
    const turn = r.stats.find(t => /^turnover margin/i.test(t.label)); if (turn && Math.abs(turn.a - turn.b) >= 5) r.reasons.push(`Turnover margin: ${a.name} ${sgn(turn.a)}, ${b.name} ${sgn(turn.b)}.`);
    if (ga.length && gb.length && Math.min(ga.length, gb.length) < 5) r.risks.push('It’s early in the season, so averages can swing a lot.'); if (['cfb', 'cbb'].includes(ev.l)) r.risks.push('College averages don’t account for how hard each schedule was.'); if (ev.l === 'cfb' && s.header.season?.type === 3) r.risks.push('Bowl rosters change: players opt out or transfer, and this feed doesn’t list them.');
    if (!hurt.length) r.risks.push('The feed lists no injuries for this game. Check each team’s own report.'); r.risks.push('These notes come from fixed rules, not a person’s read of the matchup.');
    const open = hurt.filter(p => !/^(out|probable)$/i.test(p.status)).sort((p, q) => (q.importance === 'high') - (p.importance === 'high')).slice(0, 3); if (open.length) r.watch.push(`Final status of ${open.map(p => p.player).join(', ')}`);
    r.watch.push(HOOP.includes(ev.l) ? 'Starting lineups, posted about 30 minutes before tipoff' : FOOT.includes(ev.l) ? 'Inactives, posted 90 minutes before kickoff' : ev.l === 'nhl' ? 'Confirmed starting goalies' : ev.l === 'mlb' ? 'Confirmed starting pitchers and lineups' : 'Starting lineups, posted about an hour before kickoff', 'Whether the odds have moved since this was loaded'); if (wx.applies) r.watch.push('The latest wind and rain forecast');
    return finish(r);
  };

  // ---- fights: rates worked out from each fighter’s last five bouts in the feed
  const inches = t => { const m = /(\d+)'\s*(\d+)?/.exec(t || ''); return m ? m[1] * 12 + +(m[2] || 0) : num(t); };
  const cell = (d, group, label, id) => { const c = list(d?.categories).find(q => q.displayName?.toLowerCase() === group), row = list(c?.statistics).find(q => q.eventId === id); return row ? num(row.stats[list(c.labels).map(t => t.trim()).indexOf(label)]) : null; };
  const fighter = async id => {
    const [p, o, st] = await Promise.all([get(`${C}mma/athletes/${id}`, HOUR), soft(`${C}mma/athletes/${id}/overview`, HOUR), soft(`${C}mma/athletes/${id}/stats`, HOUR)]), at = p.athlete || {}, S = n => list(at.statsSummary?.statistics).find(q => q.name === n)?.displayValue || '';
    const bouts = (await Promise.all(list(o?.fightHistory).slice(0, 5).map(async key => {
      const m = /e:(\d+)~c:(\d+)/.exec(typeof key === 'string' ? key : ''); if (!m) return null; const e = await soft(`${E}mma/ufc/scoreboard/${m[1]}`, DAY), c = list(e?.competitions).find(q => String(q.id) === m[2]); if (!c) return null;
      const me = c.competitors.find(q => q.id === id), op = c.competitors.find(q => q.id !== id), per = c.status?.period || 0, clock = num(c.status?.clock) ?? 300, mins = per ? (per - 1) * 5 + clock / 60 : null, os = op && await soft(`${C}mma/athletes/${op.id}/stats`, HOUR), full = clock >= 300 && [3, 5].includes(per);
      return { date: c.date || e.date, won: !!me?.winner, even: !me?.winner && !op?.winner, opp: op?.athlete?.displayName || 'Unknown', oppId: op?.id, full, per, mins, ssl: cell(st, 'striking', 'SSL', m[1]), ssa: cell(st, 'striking', 'SSA', m[1]), kd: cell(st, 'striking', 'KD', m[1]), tdl: cell(st, 'clinch', 'TDL', m[1]), tda: cell(st, 'clinch', 'TDA', m[1]), osl: cell(os, 'striking', 'SSL', m[1]), osa: cell(os, 'striking', 'SSA', m[1]), otl: cell(os, 'clinch', 'TDL', m[1]), ota: cell(os, 'clinch', 'TDA', m[1]) };
    }))).filter(Boolean).filter(q => new Date(q.date) < Date.now()).sort((q, w) => new Date(w.date) - new Date(q.date));
    const sum = (k, v = bouts) => v.reduce((s, q) => s + (q[k] || 0), 0), own = bouts.filter(q => q.ssl != null && q.mins), both = own.filter(q => q.osl != null), rate = (k, v, per) => v.length ? sum(k, v) / sum('mins', v) * per : null, share = (k, n, v) => sum(n, v) ? sum(k, v) / sum(n, v) * 100 : null;
    return { at, S, bouts, n: own.length, land: rate('ssl', own, 1), absorb: rate('osl', both, 1), acc: share('ssl', 'ssa', own), def: both.length && sum('osa', both) ? 100 - share('osl', 'osa', both) : null, td: rate('tdl', own, 15), tdDef: both.length && sum('ota', both) ? 100 - share('otl', 'ota', both) : null, kd: rate('kd', own, 15) };
  };
  const fightReport = async ev => {
    const e = await get(`${E}mma/ufc/scoreboard/${ev.id}`, 6e4), c = list(e.competitions).find(q => String(q.id) === ev.cid); if (!c) throw new Error('no fight');
    const g = fightGame(e, c), [A, B] = await Promise.all([fighter(g.a.id), fighter(g.b.id), Promise.race([fights([g]), new Promise(q => setTimeout(q, typeof window === 'undefined' ? 9000 : 700))])]), page = `https://www.espn.com/mma/fightcenter/_/id/${ev.id}/league/ufc`;
    const r = { id: idOf(ev), league: 'mma', leagueName: g.competition, a: { ...g.a, record: A.S('wins-losses-draws') || g.a.record }, b: { ...g.b, record: B.S('wins-losses-draws') || g.b.record }, start: g.start, venue: g.venue, city: g.city, ev, odds: g.odds, factors: [], reasons: [], risks: [], watch: [], extras: [], stakes: [], news: [], availability: [], meetings: [], versus: [], form: [], scoring: {}, weather: { applies: false }, statSrc: [page] };
    const st = (label, k, better = 'high') => { const x = r1(A[k]), y = r1(B[k]); if (x != null && y != null) (r.stats ||= []).push({ label, a: x, b: y, better }); }; r.stats = [];
    st('Significant strikes landed per minute', 'land'); st('Significant strikes absorbed per minute', 'absorb', 'low'); st('Striking accuracy %', 'acc'); st('Strikes avoided %', 'def'); st('Takedowns per 15 minutes', 'td'); st('Takedowns stopped %', 'tdDef'); st('Knockdowns per 15 minutes', 'kd'); r.statNote = `From each fighter’s last ${Math.min(A.n, B.n) === Math.max(A.n, B.n) ? A.n : `${A.n} and ${B.n}`} UFC fights in the feed, not whole careers.`;
    const x = (label, m, n) => (m || n) && r.extras.push({ label, a: String(m || ''), b: String(n || '') }), off = f => f.bouts[0] ? Math.round((new Date(g.start) - new Date(f.bouts[0].date)) / DAY / 30.4) : null, fin = f => { const [w, l] = f.S('tkos-tkoLosses').split('-'), [sw, sl] = f.S('submissions-submissionLosses').split('-'); return { w, l, sw, sl }; }, fa = fin(A), fb = fin(B), last = q => `${q.won ? 'Beat' : q.even ? 'No winner against' : 'Lost to'} ${q.opp}, ${q.full ? 'went the distance' : `finished in round ${q.per}`}, ${long(q.date).replace(/ \d+,/, '')}`;
    x('Age', A.at.age, B.at.age); x('Height', A.at.displayHeight, B.at.displayHeight); x('Reach', A.at.displayReach, B.at.displayReach); x('Stance', A.at.stance?.text, B.at.stance?.text); x('Style', A.at.displayFightingStyle, B.at.displayFightingStyle); x('Camp', A.at.association?.name, B.at.association?.name); x('Time since last fight', off(A) != null && off(A) + ' months', off(B) != null && off(B) + ' months'); x('Wins by knockout', fa.w, fb.w); x('Wins by submission', fa.sw, fb.sw); x('Times knocked out', fa.l, fb.l); x('Times submitted', fa.sl, fb.sl); if (g.rounds) x('Scheduled', g.rounds + ' rounds', g.rounds + ' rounds');
    if (A.bouts.length) r.form.push({ side: 'a', text: A.bouts.map(last).join('; ') }); if (B.bouts.length) r.form.push({ side: 'b', text: B.bouts.map(last).join('; ') });
    r.meetings = A.bouts.filter(q => q.oppId === g.b.id).map(q => ({ date: long(q.date), winner: q.won ? 'a' : q.even ? 'draw' : 'b', score: q.full ? 'by decision' : `in round ${q.per}`, note: '' }));
    for (const q of A.bouts) { const w = B.bouts.find(z => z.oppId === q.oppId); if (w && q.oppId !== g.b.id) for (const [s, z, n] of [['a', q, g.a], ['b', w, g.b]]) r.versus.push({ side: s, player: n.name, stat: `Against ${z.opp}`, vs: z.won ? 'Won' : z.even ? 'Draw' : 'Lost', season: z.full ? 'Distance' : `Round ${z.per}`, games: long(z.date).replace(/ \d+,/, '') }); }
    r.stakes.push({ side: '', level: 'Occasion', text: `${g.note || 'Bout'}${list(e.competitions).at(-1) === c ? ', the main event' : ''}.`, src: page });
    const nw = list((await soft(`${E}mma/ufc/news?limit=50`, 3e5))?.articles); for (const [f, s] of [[g.a, 'a'], [g.b, 'b']]) { const ln = f.name.split(' ').pop(); for (const n of nw.filter(q => `${q.headline} ${q.description || ''}`.includes(f.name) || (q.headline || '').includes(ln) && (q.headline || '').includes(f.name.split(' ')[0])).slice(0, 4)) r.news.push({ side: s, kind: kind(n.headline).replace('Lineup', 'Camp'), text: blurb(n), certainty: 'ESPN', date: short(n.published), src: (n.links?.web?.href || '').replace(/^http:/, 'https:') }); }
    r.late = Edge.latest(list(matched('mma', nw, [g])[r.id]));
    // Rules of thumb for fights
    const push = (l, w, p, z) => p && r.factors.push(factor(l, w, p, z)), won = f => f.bouts.filter(q => q.won).length; r.scoring = { ageA: num(A.at.age), ageB: num(B.at.age), reachA: inches(A.at.displayReach), reachB: inches(B.at.displayReach), winsA: won(A), boutsA: A.bouts.length, winsB: won(B), boutsB: B.bouts.length };
    const lay = (f, n, s) => off(f) >= 14 && push('Long layoff', `${n.name} hasn’t fought in ${off(f)} months.`, s * -1.5, 'Partly priced in'), ko = (f, n, s) => { const q = f.bouts[0]; if (q && !q.won && !q.even && !q.full && off(f) <= 9) push('Finished last time out', `${n.name} was stopped in round ${q.per} of a fight ${off(f)} months earlier.`, s * -1, 'Partly priced in'); }; lay(A, g.a, 1); lay(B, g.b, -1); ko(A, g.a, 1); ko(B, g.b, -1);
    if (A.absorb != null && B.absorb != null) { const d = (A.land - A.absorb) - (B.land - B.absorb); push('Striking balance', `${d > 0 ? g.a.name : g.b.name} has outlanded opponents by more in recent fights.`, clamp(d * .5, -1.5, 1.5), 'Partly priced in'); r.reasons.push(`Strikes landed minus absorbed per minute: ${g.a.name} ${r1(A.land - A.absorb)}, ${g.b.name} ${r1(B.land - B.absorb)}.`); }
    if (A.tdDef != null && B.td != null) r.reasons.push(`${g.b.name} averages ${r1(B.td)} takedowns per 15 minutes; ${g.a.name} stops ${Math.round(A.tdDef)}%.`); if (B.tdDef != null && A.td != null) r.reasons.push(`${g.a.name} averages ${r1(A.td)} takedowns per 15 minutes; ${g.b.name} stops ${Math.round(B.tdDef)}%.`);
    if (Math.min(A.n, B.n) < 3) r.risks.push('One fighter has under three UFC bouts in the feed, so the averages are thin.'); r.risks.push('One punch ends fights. Even strong favorites lose often.', 'The feed has no camp, injury or weight-cut reports, so check for those yourself.'); r.watch.push('The weigh-in, usually the morning before', 'Any late opponent change'); if (off(A) >= 14 || off(B) >= 14) r.watch.push('What the returning fighter says about the time off');
    r.headline = `${g.a.name} (${r.a.record}) meets ${g.b.name} (${r.b.record})${g.rounds ? ` over ${g.rounds} rounds` : ''}.`; return finish(r);
  };
  // ---- a game in progress: score, clock, win chance, today's stats, and what just happened
  const GAME = {
    hoop: [['fieldGoalPct', 'Field goal %'], ['threePointFieldGoalPct', 'Three-point %'], ['totalRebounds', 'Rebounds'], ['offensiveRebounds', 'Offensive rebounds'], ['assists', 'Assists'], ['totalTurnovers', 'Turnovers', 'low'], ['pointsInPaint', 'Points in the paint'], ['fastBreakPoints', 'Fast-break points'], ['fouls', 'Fouls', 'low']],
    foot: [['totalYards', 'Total yards'], ['yardsPerPlay', 'Yards per play'], ['netPassingYards', 'Passing yards'], ['rushingYards', 'Rushing yards'], ['firstDowns', 'First downs'], ['thirdDownEff', 'Third downs converted %'], ['turnovers', 'Turnovers', 'low'], ['totalPenaltiesYards', 'Penalty yards', 'low'], ['possessionTime', 'Minutes with the ball']],
    ice: [['shotsTotal', 'Shots on goal'], ['faceoffPercent', 'Faceoffs won %'], ['powerPlayGoals', 'Power-play goals'], ['powerPlayOpportunities', 'Power plays'], ['hits', 'Hits'], ['blockedShots', 'Blocked shots'], ['takeaways', 'Takeaways'], ['giveaways', 'Giveaways', 'low']],
    soccer: [['possessionPct', 'Possession %'], ['totalShots', 'Shots'], ['shotsOnTarget', 'Shots on target'], ['wonCorners', 'Corners'], ['saves', 'Saves'], ['foulsCommitted', 'Fouls', 'low'], ['yellowCards', 'Yellow cards', 'low'], ['redCards', 'Red cards', 'low']],
  };
  const today = (n, v) => { const t = String(v ?? ''), m = /^(\d+)[-/](\d+)$/.exec(t); if (n === 'thirdDownEff') return m && +m[2] ? r1(m[1] / m[2] * 100) : null; if (n === 'totalPenaltiesYards') return m ? +m[2] : null; if (n === 'possessionTime') return t.includes(':') ? r1(secs(t) / 60) : null; return num(t); };
  const CODE = { ARZ: 'ARI', BLT: 'BAL', CLV: 'CLE', HST: 'HOU', LA: 'LAR', SL: 'LAR', JAC: 'JAX', WAS: 'WSH' }; // the league's play-by-play uses its own team codes
  const DOWN = /\b([A-Z]{2,3})-([A-Z][^\s]*\.[^\s]+(?: (?:Jr|Sr|II|III|IV)\b\.?)?)\.? (was injured|has returned|is out|is questionable|is doubtful|will not return)/g;
  const track = async (ev, r = {}) => {
    if (ev.l === 'mma') { const e = await get(`${E}mma/ufc/scoreboard/${ev.id}`, SOON, true), c = list(e.competitions).find(q => String(q.id) === ev.cid); if (!c) throw new Error('no fight'); const g = fightGame(e, c), won = g.live?.won || ''; return { ...stage(c.status, 'mma'), at: Date.now(), a: {}, b: {}, fight: true, won, p: g.state === 'post' ? (won ? +(won === 'a') : null) : null, alerts: [], plays: [], stats: [], players: [], curve: [], marks: [], start: g.start }; }
    const s = await get(`${E}${pathOf(ev.l, ev.comp)}/summary?event=${ev.id}`, SOON, true), h = s.header?.competitions?.[0]; if (!h) throw new Error('no event');
    const l = ev.l, soccer = l === 'soccer', foot = FOOT.includes(l), hoop = HOOP.includes(l), ice = l === 'nhl', S = Object.fromEntries(h.competitors.map(x => [x.homeAway, x])), [ca, cb] = soccer ? [S.home, S.away] : [S.away, S.home];
    const T = x => ({ id: String(x.team.id), name: x.team.displayName || x.team.name, nick: x.team.shortDisplayName || x.team.name || x.team.displayName, short: x.team.abbreviation || '', score: num(x.score), line: list(x.linescores).map(q => q.displayValue ?? q.value ?? '') }), a = T(ca), b = T(cb), side = id => id == null ? '' : String(id) === a.id ? 'a' : String(id) === b.id ? 'b' : '', team = { a, b }, st = stage(h.status, l), G = STAGE[l];
    const o = { ...st, at: Date.now(), a, b, start: h.date, alerts: [], plays: [], stats: [], players: [], curve: [], marks: [], p: null }; if (st.state === 'pre' || st.state === 'off') return o;
    const pc = list(s.pickcenter)[0] || {}, k = soccer ? ['home', 'away'] : ['away', 'home'], p0 = Edge.noVig(ml(pc[k[0] + 'TeamOdds']?.moneyLine) ?? r.odds?.aML, ml(pc[k[1] + 'TeamOdds']?.moneyLine) ?? r.odds?.bML, ml(pc.drawOdds?.moneyLine) ?? r.odds?.drawML), total = num(pc.overUnder) ?? num(r.odds?.total);
    const want = { ...r, a: { ...a }, b: { ...b }, start: h.date, state: st.state, odds: {}, ev }, coming = st.state === 'in' ? markets([want]).then(() => want.odds.market || null) : null; o.p0 = p0; o.total = total;

    // Every play in order, each with how much of the game had gone, the score, and the side it belongs to
    const dr = s.drives || {}, raw = foot ? [...list(dr.previous), ...(dr.current ? [dr.current] : [])].flatMap(d => list(d.plays).map(p => ({ ...p, team: p.start?.team || d.team }))) : soccer ? list(s.keyEvents) : list(s.plays), seen = new Set(); let ga = 0, gb = 0;
    const plays = raw.filter(p => !p.id || !seen.has(p.id) && seen.add(p.id)).map(p => {
      const per = p.period?.number || 1, c = secs(p.clock?.displayValue); let x;
      if (soccer) { x = Math.min((num(p.clock?.value) || 0) / 5640, 1); if (p.scoringPlay && !p.shootout) side(p.team?.id) === 'a' ? ga++ : gb++; } else x = G ? clamp(((per - 1) * G[1] + (ice ? c : Math.max(0, (per > G[0] ? 300 : G[1]) - c))) / (G[0] * G[1]), 0, 1.4) : 0;
      return { id: p.id, x, per, clock: p.clock?.displayValue || '', text: String(p.text || p.type?.text || '').replace(/^\(\d+:\d+\)\s*/, ''), type: p.type?.text || '', side: side(p.team?.id), sa: soccer ? ga : num(p.awayScore) ?? 0, sb: soccer ? gb : num(p.homeScore) ?? 0, score: !!p.scoringPlay, pts: num(p.scoreValue) || 0, strength: p.strength?.text || '', end: p.end, wall: p.wallclock };
    }), last = plays.at(-1), x = 1 - (st.left ?? 0), lead = a.score - b.score, when = p => soccer ? p.clock : `${p.clock} ${ice ? 'into the' : 'left in the'} ${G && p.per > G[0] ? 'overtime' : ord(p.per)}`;
    o.wall = last?.wall ? +new Date(last.wall) : null;

    // Win chance: ESPN's own where it has one, else worked out from the score, the time left and the pregame odds
    const off = q => soccer ? num(list(list(s.boxscore?.teams).find(t => side(t.team?.id) === q)?.statistics).find(z => z.name === 'redCards')?.displayValue) || 0 : 0, menA = o.menA = off('a'), menB = o.menB = off('b'), wp = new Map(list(s.winprobability).map(w => [w.playId, 1 - w.homeWinPercentage]));
    const est = (ld, left) => Edge.inplay({ league: l, p0, total, lead: ld, left }), own = st.state === 'in' ? Edge.inplay({ league: l, p0, total, lead, left: st.left, menA, menB }) : null, theirs = wp.size && !soccer ? list(s.winprobability).at(-1) : null, ep = theirs ? 1 - theirs.homeWinPercentage : null;
    if (st.state === 'post') o.p = lead > 0 ? 1 : lead < 0 || soccer ? 0 : .5; else if (ep != null) { o.p = own == null ? ep : (ep + own) / 2; o.gap = own == null ? 0 : Math.abs(ep - own); } else { o.p = own; o.own = true; } if (st.state !== 'post' && o.p != null) o.p = clamp(o.p, .001, .999);
    let pts = o.own || !wp.size ? [] : plays.filter(p => wp.has(p.id)).map(p => ({ x: p.x, p: (v => v == null ? wp.get(p.id) : (wp.get(p.id) + v) / 2)(p0 == null ? null : est(p.sa - p.sb, 1 - p.x)), sa: p.sa, sb: p.sb, at: when(p) })).sort((m, n) => m.x - n.x);
    if (!pts.length && (G || soccer)) { const at = x => plays.filter(p => p.x <= x).at(-1), end = st.state === 'post' ? 1 : x, xs = [...Array.from({ length: Math.ceil(end * 48) + 1 }, (_, i) => Math.min(i / 48, end)), ...plays.filter(p => p.score && p.x <= end).map(p => p.x)].sort((m, n) => m - n); pts = xs.map(x => { const q = at(x), v = est(q ? q.sa - q.sb : 0, 1 - x); return v == null ? null : { x, p: v, sa: q?.sa || 0, sb: q?.sb || 0, at: soccer ? `${Math.round(x * 94)}'` : `${ord(Math.min(G[0], Math.floor(x * G[0] + 1e-9) + 1))} period` }; }).filter(Boolean); }
    if (p0 != null && pts.length) pts.unshift({ x: 0, p: p0, sa: 0, sb: 0, at: 'Before the game' }); if (o.p != null && pts.length) pts.push({ x: st.state === 'post' ? Math.max(1, pts.at(-1).x) : Math.max(x, pts.at(-1).x), p: o.p, sa: a.score, sb: b.score, at: st.state === 'post' ? 'Final' : 'Now' });
    const step = Math.ceil(pts.length / 140); o.curve = pts.filter((_, i) => i % step === 0 || i === pts.length - 1); o.cuts = G ? Array.from({ length: G[0] - 1 }, (_, i) => (i + 1) / G[0]) : soccer ? [.5] : [];
    if (!hoop) o.marks = plays.filter(p => p.score).map(p => ({ x: p.x, side: p.side, text: p.text }));

    // Today's box score beside the season's
    const box = q => list(list(s.boxscore?.teams).find(t => side(t.team?.id) === q)?.statistics), [xa, xb] = [box('a'), box('b')], got = (v, n) => today(n, v.find(q => q.name === n)?.displayValue), norm = { fieldGoalPct: r.norm?.fg, threePointFieldGoalPct: r.norm?.tp };
    o.stats = list(GAME[foot ? 'foot' : hoop ? 'hoop' : ice ? 'ice' : soccer ? 'soccer' : '']).map(([n, label, low]) => { const m = got(xa, n), q = got(xb, n), z = norm[n]; return m == null || q == null || !(m || q) ? null : { label, a: m, b: q, better: low || 'high', season: z && z[0] != null && z[1] != null ? z : null }; }).filter(Boolean);
    const men = list(s.boxscore?.players).flatMap(t => { const q = side(t.team?.id); return list(t.statistics).flatMap(g => list(g.athletes).map(p => { const v = n => p.stats?.[list(g.labels).indexOf(n)]; return { side: q, group: g.name || '', id: p.athlete?.id, name: p.athlete?.displayName || '', starter: !!p.starter, out: !!p.ejected, v }; })); }), stars = list(r.core), star = id => stars.find(q => q.id === id), put = (p, line, flag) => o.players.push({ side: p.side, name: p.name, line, season: star(p.id)?.role || '', flag: flag || '' });
    const foulCap = l === 'nba' || l === 'wnba' ? 6 : 5, trouble = p => { const f = num(p.v('PF')) || 0; return f >= foulCap ? 3 : f === foulCap - 1 || f >= 3 && x <= .5 || f >= foulCap - 2 && x <= .75 ? 2 : 0; };
    for (const q of ['a', 'b']) { const M = men.filter(p => p.side === q), top = (g, n, m) => M.filter(p => !g || p.group === g).filter(p => num(p.v(n)) > 0).sort((y, z) => num(z.v(n)) - num(y.v(n))).slice(0, m);
      if (hoop) { const best = top('', 'PTS', 3); [...best, ...M.filter(p => star(p.id) && !best.includes(p) && num(p.v('MIN')) > 0)].slice(0, 5).forEach(p => put(p, `${many(p.v('PTS'), 'point')}, ${many(p.v('REB'), 'rebound')}, ${many(p.v('AST'), 'assist')} in ${many(p.v('MIN'), 'minute')}`, trouble(p) ? `${p.v('PF')} fouls` : '')); }
      if (foot) { top('passing', 'YDS', 1).forEach(p => put(p, `${p.v('C/ATT')}, ${p.v('YDS')} yards, ${p.v('TD')} TD, ${p.v('INT')} INT`, num(p.v('INT')) >= 2 ? `${p.v('INT')} interceptions` : '')); top('rushing', 'YDS', 1).forEach(p => put(p, `${p.v('CAR')} ${p.v('CAR') === '1' ? 'carry' : 'carries'}, ${many(p.v('YDS'), 'yard')}, ${p.v('TD')} TD`)); top('receiving', 'YDS', 2).forEach(p => put(p, `${p.v('REC')} ${p.v('REC') === '1' ? 'catch' : 'catches'}, ${many(p.v('YDS'), 'yard')}, ${p.v('TD')} TD`)); }
      if (ice) { M.filter(p => p.group !== 'goalies' && (num(p.v('G')) || 0) + (num(p.v('A')) || 0) > 0).sort((y, z) => num(z.v('G')) * 2 + num(z.v('A')) - num(y.v('G')) * 2 - num(y.v('A'))).slice(0, 3).forEach(p => put(p, `${many(p.v('G'), 'goal')}, ${many(p.v('A'), 'assist')}, ${p.v('TOI')} on the ice`)); top('goalies', 'SA', 2).forEach(p => put(p, `Goalie: ${p.v('SV')} saves on ${p.v('SA')} shots`, num(p.v('SA')) >= 10 && num(p.v('SV')) / num(p.v('SA')) < .85 ? 'Leaky today' : '')); }
    }
    if (soccer) for (const p of plays.filter(p => p.score)) o.players.push({ side: p.side, name: (/\d\. ([^(]+) \(/.exec(p.text) || [])[1] || 'Goal', line: `Scored in minute ${p.clock.replace(/'/g, '')}`, season: '', flag: '' });

    // The situation right now
    const cur = dr.current, spot = foot && list(cur?.plays).at(-1)?.end, ball = foot ? side(spot?.team?.id ?? cur?.team?.id) : '';
    if (st.state === 'in') {
      if (ball && spot?.downDistanceText) { o.ball = ball; o.hot = num(spot.yardsToEndzone) != null && spot.yardsToEndzone < 20; o.sit = `${team[ball].short} ball, ${spot.downDistanceText}`; }
      if (ice && last?.side && /power play|shorthanded/i.test(last.strength)) { o.ball = /power/i.test(last.strength) ? last.side : last.side === 'a' ? 'b' : 'a'; o.sit = `${team[o.ball].short} power play`; }
      if (soccer && menA !== menB) { o.sit = `${team[menA > menB ? 'a' : 'b'].short} down to ${11 - Math.max(menA, menB)} players`; }
    }

    // What deserves attention, most serious first. 2 is serious, 1 is worth watching.
    const add = (sev, key, text, q = '') => o.alerts.push({ sev, key, text, side: q }), on = st.state === 'in';
    if (foot) { const hurt = new Map(), short = { [a.short]: 'a', [b.short]: 'b' }; for (const p of plays) for (const [, c, n, what] of p.text.matchAll(DOWN)) { const q = short[c] || short[CODE[c]]; if (q) hurt.set(q + n, { q, n: n.replace(/\.$/, ''), what, p }); }
      let minor = 0; for (const { q, n, what, p } of [...hurt.values()].reverse()) { const cut = n.lastIndexOf('.', n.replace(/\.$/, '').length - 1) < 0 ? n.indexOf('.') : /^[A-Z][a-z]?\./.exec(n)?.[0].length - 1, first = n.slice(0, cut), end = n.slice(cut + 1), who = men.find(m => m.side === q && m.name.startsWith(first) && m.name.endsWith(end)), qb = who?.group === 'passing', big = qb || !!(who && star(who.id)) || stars.some(z => z.side === q && z.name.startsWith(first) && z.name.endsWith(end)), name = who?.name || n;
        if (/returned/.test(what)) { if (big && x - p.x < .12) add(1, 'back' + q + n, `${name} (${team[q].nick}) is back after an injury.`, q); } else if (on && (big || x - p.x < .2 && minor++ < 2)) add(big ? 2 : 1, 'inj' + q + n, `${qb ? 'Quarterback ' : ''}${name} (${team[q].nick}) ${/injured/.test(what) ? `was hurt with ${when(p)}, and no return has been reported` : what}.`, q); } }
    if (hoop && on) for (const p of men) { const f = trouble(p), k = star(p.id) || p.starter; if (p.out) add(2, 'ej' + p.id, `${p.name} (${team[p.side].nick}) was ejected.`, p.side); else if (f === 3 && k) add(star(p.id) ? 2 : 1, 'fo' + p.id, `${p.name} (${team[p.side].nick}) fouled out.`, p.side); else if (f === 2 && k) add(1, 'ft' + p.id, `${p.name} (${team[p.side].nick}) is in foul trouble with ${p.v('PF')}.`, p.side); }
    if (soccer) for (const p of plays) { if (/red card/i.test(p.type)) add(2, 'red' + p.id, `Red card, ${p.clock}: ${p.text}`, p.side); else if (on && /because of an injury/i.test(p.text) && /^substitution/i.test(p.type)) add(1, 'sub' + p.id, p.text.replace(/^Substitution, /, `${p.clock} `), p.side); }
    if (on && ice && /empty net/i.test(last?.strength)) add(2, 'net', 'A goalie has been pulled for an extra skater. The next goal could come at either end.');
    if (on && o.hot) add(1, 'rz', (z => `${team[ball].nick} are inside the 20. ${z?.trips >= 15 ? `This season they score a touchdown on ${Math.round(z.td / z.trips * 100)}% of these trips and a field goal on ${Math.round(z.fg / z.trips * 100)}%.` : 'A score is likely, and the price will jump either way.'}`)(r.rz?.[ball]?.off), ball);
    if (on && x > .25 && p0 != null && o.p != null) { const fa = Math.max(p0, 1 - p0), q = p0 >= .5 ? 'a' : 'b', nw = q === 'a' ? o.p : 1 - o.p; if (fa >= .62 && nw < .5 && !(soccer && q === 'b')) add(nw < .3 ? 2 : 1, 'upset', `Upset watch: ${team[q].nick} started at ${Math.round(fa * 100)}% and are now at ${Math.round(nw * 100)}%.`, q); }
    if (on && o.curve.length > 4) { const then = o.curve.filter(c => c.x <= x - .09).at(-1), d = then && o.p - then.p; if (then && Math.abs(d) >= .15) { const q = d > 0 ? 'a' : 'b'; add(Math.abs(d) >= .25 ? 2 : 1, 'swing' + q, `The win chance has moved ${Math.round(Math.abs(d) * 100)} points toward ${team[q].nick} since ${then.sa}–${then.sb}.`, q); } }
    if (on && hoop) { const past = plays.filter(p => p.x <= x - .085).at(-1); if (past) { const da = a.score - past.sa, d2 = b.score - past.sb, q = da > d2 ? 'a' : 'b'; if (Math.abs(da - d2) >= 10) add(1, 'run' + q, `${team[q].nick} have outscored ${team[q === 'a' ? 'b' : 'a'].nick} ${Math.max(da, d2)}–${Math.min(da, d2)} over the last ${Math.round(.085 * G[0] * G[1] / 60)} minutes.`, q); }
      const three = q => num(String((q === 'a' ? xa : xb).find(z => /^threePointFieldGoalsMade-/.test(z.name))?.displayValue || '').split('-')[1]); o.stats.filter(z => /Three/.test(z.label) && z.season).forEach(z => { for (const [q, i] of [['a', 0], ['b', 1]]) { const d = z[q] - z.season[i]; if (Math.abs(d) >= 12 && three(q) >= 12) add(1, 'cold' + q, `${team[q].nick} are hitting ${z[q]}% of threes, against ${z.season[i]}% this season. ${d > 0 ? 'Hot' : 'Cold'} shooting usually evens out.`, q); } }); }
    const close = { nfl: [8, .1], cfb: [8, .1], nba: [6, .1], wnba: [6, .1], cbb: [6, .1], nhl: [1, .12], soccer: [1, .13] }[l]; if (on && close && Math.abs(lead) <= close[0] && st.left <= close[1]) add(1, 'close', lead ? `It’s a ${hoop ? Math.abs(lead) + '-point' : foot ? 'one-score' : 'one-goal'} game late on. Prices can swing in seconds.` : 'It’s level late on. Prices can swing in seconds.');
    if (on && foot) { const t = o.stats.find(z => z.label === 'Turnovers'), d = t && t.a - t.b; if (t && Math.abs(d) >= 2) add(1, 'to', `${team[d > 0 ? 'a' : 'b'].nick} have ${Math.max(t.a, t.b)} turnovers. ${team[d > 0 ? 'b' : 'a'].nick} have ${Math.min(t.a, t.b)}.`, d > 0 ? 'a' : 'b'); }
    o.alerts.sort((m, n) => n.sev - m.sev);
    o.plays = plays.filter(p => p.text && !/^(stoppage|tv timeout|start delay|end delay|official timeout)$/i.test(p.type) && !/^substitution$/i.test(hoop ? p.type : '')).slice(-12).reverse().map(p => ({ when: soccer ? p.clock : `${p.clock} ${G && p.per > G[0] ? 'OT' : ord(p.per)}`, text: p.text.trim().replace(/\s+/g, ' ').slice(0, 260), side: p.side, score: p.score ? `${p.sa}–${p.sb}` : '' }));
    if (foot) o.red = redGame(s, a.id, b.id); o.market = priced.get(idOf(ev)) || null; o.prices = coming; return o;
  };
  // The quick look between full updates: one game's score, clock and ball, in a few kilobytes. Null if it is no newer than what's shown.
  const pulse = async (ev, L) => {
    if (!STAGE[ev.l] && ev.l !== 'soccer') return null;
    const e = await get(`${E}${pathOf(ev.l, ev.comp)}/scoreboard/${ev.id}`, SOON, true), g = toGame(e, ev.l, ev.comp), n = g?.live; if (!n || n.sa == null || n.sb == null) return null;
    if (n.state === 'in' && (n.per < L.per || n.per === L.per && n.left != null && L.left != null && n.left > L.left + 1e-6)) return null;
    const news = n.state !== L.state || n.sa !== L.a.score || n.sb !== L.b.score || n.per !== L.per || (n.play || '') !== (L.play || ''), x = { ...L, at: Date.now(), state: n.state, detail: n.detail, per: n.per, left: n.left, a: { ...L.a, score: n.sa }, b: { ...L.b, score: n.sb }, play: n.play };
    if (n.state === 'in') {
      const own = Edge.inplay({ league: ev.l, p0: L.p0, total: L.total, lead: n.sa - n.sb, left: n.left, menA: L.menA, menB: L.menB }), ep = n.ep;
      if (ep != null || L.own && own != null) { x.p = clamp(ep == null ? own : own == null ? ep : (ep + own) / 2, .001, .999); x.gap = ep == null || own == null ? 0 : Math.abs(ep - own); x.own = ep == null; }
      if (FOOT.includes(ev.l)) { x.ball = n.ball; x.hot = n.hot; x.sit = n.ball && n.text ? `${x[n.ball].short} ball, ${n.text}` : ''; }
    }
    return { L: x, news };
  };

  // ---- red zone: every drive with a snap inside the 20, counted from play-by-play. Matches the official box score on 98% of trips and 99.6% of touchdowns.
  const RZ = ['trips', 'td', 'fg', 'miss', 'to', 'downs', 'none', 'pass', 'run', 'ptd', 'rtd', 'give'];
  const redGame = (s, ...ids) => {
    const out = Object.fromEntries(ids.map(id => [id, Object.fromEntries(RZ.map(k => [k, 0]))])), d = s.drives || {}, all = [...list(d.previous)]; if (d.current && !all.some(q => q.id === d.current.id)) all.push(d.current);
    for (const t of list(s.boxscore?.teams)) if (out[t.team?.id]) out[t.team.id].give = num(list(t.statistics).find(q => q.name === 'turnovers')?.displayValue) || 0;
    for (const v of all) {
      const id = String(v.team?.id), o = out[id]; if (!o) continue; let deep20 = false; const seen = new Set();
      for (const p of list(v.plays)) {
        if (p.id && (seen.has(p.id) || !seen.add(p.id))) continue; const y = p.start?.yardsToEndzone, k = p.type?.text || '', x = p.text || ''; if (!(y >= 1 && y <= 19) || p.start.team?.id && String(p.start.team.id) !== id) continue;
        if (/field goal/i.test(k) || /kneel/i.test(x) || /spiked/i.test(x) && /incompletion/i.test(k)) { deep20 = true; continue; }
        const kind = /^(pass|sack|interception)/i.test(k) ? 'pass' : /^rush/i.test(k) ? 'run' : /^fumble/i.test(k) ? (/\bpass\b|sacked/i.test(x) ? 'pass' : 'run') : ''; if (!kind) continue;
        deep20 = true; o[kind]++; if (/^passing touchdown/i.test(k)) o.ptd++; if (/^rushing touchdown/i.test(k)) o.rtd++;
      }
      if (!deep20) continue; const r = String(v.result || '').toUpperCase(); if (v === d.current && !r) { o.now = 1; continue; } // still going
      o.trips++; o[r === 'TD' || r === 'FUMBLE TD' ? 'td' : /^(INT|FUMBLE)/.test(r) ? 'to' : r === 'FG' ? 'fg' : /MISSED FG|BLOCKED FG/.test(r) ? 'miss' : /DOWNS/.test(r) ? 'downs' : 'none']++;
    }
    return out;
  };
  // Finished games never change, so each is counted once. A season's worth ships with the page, and newer ones are kept on the device.
  const OWN = 'edgeRed', shipped = typeof PLAYED !== 'undefined' ? PLAYED : {}, own = (() => { try { return JSON.parse(localStorage[OWN]) || {}; } catch { return {}; } })();
  const counted = id => shipped[id] || own[id], pack = (g, l, y) => ({ l, y, ...Object.fromEntries(Object.entries(g).map(([id, o]) => [id, RZ.map(k => o[k])])) }), teams = c => Object.keys(c).filter(k => k !== 'l' && k !== 'y');
  const learn = async (l, ids) => { const todo = ids.filter(id => !counted(id)), n = todo.length, next = async () => { for (let id; id = todo.shift();) { const s = await soft(`${E}${PATH[l]}/summary?event=${id}`, 1e3), h = s?.header?.competitions?.[0]; cache.delete(`${E}${PATH[l]}/summary?event=${id}`); if (h?.status?.type?.completed && s.drives) own[id] = pack(redGame(s, ...h.competitors.map(x => String(x.team.id))), l, s.header.season?.year); } }; if (n) { await Promise.all([next(), next(), next(), next()]); try { const k = Object.keys(own); if (k.length > 400) k.slice(0, k.length - 400).forEach(x => delete own[x]); localStorage[OWN] = JSON.stringify(own); } catch {} } return n; };
  const total = (ids, team, other) => { const o = Object.fromEntries(RZ.map(k => [k, 0])); let g = 0; for (const id of ids) { const c = counted(id); if (!c?.[team]) continue; const v = other ? c[teams(c).find(t => t !== team)] : c[team]; if (!v) continue; g++; RZ.forEach((k, i) => { o[k] += v[i]; }); } return { ...o, games: g }; };
  const redzone = async r => {
    if (!FOOT.includes(r.league) || !r.past) return null; await learn(r.league, [...new Set([...r.past.a, ...r.past.b])]);
    const z = { a: { off: total(r.past.a, r.a.id), def: total(r.past.a, r.a.id, true) }, b: { off: total(r.past.b, r.b.id), def: total(r.past.b, r.b.id, true) }, of: 0 }; if (!z.a.off.trips || !z.b.off.trips) return null;
    if (r.league === 'nfl') { // where each side ranks, from every game counted this season
      const by = {}; for (const [id, g] of Object.entries({ ...own, ...shipped })) if (g.l === 'nfl' && g.y === r.season) teams(g).forEach(t => (by[t] ||= []).push(id));
      const T = Object.keys(by).filter(t => by[t].length >= 4); if (T.length >= 30) { const off = {}, def = {}; T.forEach(t => { const o = total(by[t], t), d = total(by[t], t, true); off[t] = o.td / o.trips; def[t] = d.td / d.trips; }); const place = (m, t, up) => T.includes(t) ? 1 + T.filter(q => up ? m[q] > m[t] : m[q] < m[t]).length : null; z.of = T.length; for (const s of ['a', 'b']) { z[s].offRank = place(off, r[s].id, true); z[s].defRank = place(def, r[s].id, false); }
        const all = T.map(t => total(by[t], t)), sum = k => all.reduce((n, o) => n + o[k], 0); z.lg = { td: sum('td') / sum('trips'), fg: sum('fg') / sum('trips'), to: sum('to') / sum('trips'), pass: sum('pass') / (sum('pass') + sum('run')) }; }
    }
    return z;
  };

  const report = ev => ev.l === 'mma' ? fightReport(ev) : teamReport(ev);
  // Who won, from side A’s point of view. Null until it’s final.
  const result = async ev => {
    if (ev.l === 'mma') { const e = await get(`${E}mma/ufc/scoreboard/${ev.id}`), c = list(e.competitions).find(q => String(q.id) === ev.cid); if (!c?.status?.type?.completed) return null; const [a, b] = [...c.competitors].sort((x, y) => (x.order || 0) - (y.order || 0)); return a.winner ? 'a' : b.winner ? 'b' : 'void'; }
    const s = await get(`${E}${pathOf(ev.l, ev.comp)}/summary?event=${ev.id}`), h = s.header?.competitions?.[0]; if (!h?.status?.type?.completed || /postpon|cancel/i.test(h.status.type.name)) return null; const S = Object.fromEntries(h.competitors.map(x => [x.homeAway, x])), [a, b] = ev.l === 'soccer' ? [S.home, S.away] : [S.away, S.home], x = num(a.score), y = num(b.score); return x == null || y == null ? null : x > y ? 'a' : x < y || ev.l === 'soccer' ? 'b' : 'void';
  };
  return { slate, report, result, track, pulse, price: async id => await tick([id]) ? priced.get(id) || null : null, outs, wire, _bears: bears, _matched: matched, _noted: noted, _where: where, redzone, learn, _own: own, _redGame: redGame, _stage: stage, _core: core, find, idOf, parseId, LEAGUES: ['nfl', 'cfb', 'nba', 'cbb', 'mma', 'nhl', 'mlb', 'wnba', 'soccer'], _cache: cache };
})();
if (typeof module !== 'undefined') module.exports = Live;
