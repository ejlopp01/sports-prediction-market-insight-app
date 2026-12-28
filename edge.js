// Pure probability maths. No page access, so it can be tested on its own.
const Edge = (() => {
  // Rules of thumb per league: spread of final margins (sd), home edge in points, games of shrinkage (k).
  const LEAGUE = {
    nfl: { sd: 13.5, home: 1.8, k: 5 }, cfb: { sd: 16, home: 2.5, k: 5 },
    nba: { sd: 12.5, home: 2.3, k: 12 }, wnba: { sd: 12, home: 2, k: 10 }, cbb: { sd: 11, home: 3, k: 8 },
    nhl: { sd: 2.4, home: 0.2, k: 20 }, mlb: { sd: 4.4, home: 0.2, k: 30 },
  };
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const num = x => { if (x === null || x === undefined || x === '') return null; const n = typeof x === 'number' ? x : parseFloat(String(x).replace(/[\u2212\u2013\u2014]/g, '-').replace(/[^0-9.+-]/g, '')); return Number.isFinite(n) ? n : null; };
  const implied = ml => { const m = /^\s*(ev|even|pk)\b/i.test(ml) ? 100 : num(ml); if (m === null || Math.abs(m) < 100) return null; return m < 0 ? -m / (-m + 100) : 100 / (m + 100); };
  // Sportsbook chance that A wins, with the bookmaker's margin taken out. Sports with draws also need the draw price.
  const noVig = (mlA, mlB, mlDraw) => { const a = implied(mlA), b = implied(mlB); return a === null || b === null ? null : a / (a + b + (implied(mlDraw) || 0)); };
  const phi = z => { // normal CDF, Abramowitz-Stegun 26.2.17
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
    const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z >= 0 ? 1 - p : p;
  };
  // Season scoring margin, pulled toward average early in the season, plus home edge.
  const statsModel = (league, s) => {
    const L = LEAGUE[league]; if (!L || !s) return null;
    const v = ['aFor', 'aAgainst', 'bFor', 'bAgainst'].map(k => num(s[k])); if (v.includes(null)) return null;
    const w = g => { const n = num(g) ?? 10; return n / (n + L.k); };
    const home = s.home === 'a' ? L.home : s.home === 'b' ? -L.home : 0;
    const margin = (v[0] - v[1]) * w(s.aGames) - (v[2] - v[3]) * w(s.bGames) + home;
    return { p: phi(margin / L.sd), margin };
  };
  // In-game chance that A wins, for feeds that don't publish one. Points sports: today's lead plus what the pregame odds still
  // expect, against how much a lead can move in the time left. Goal sports: goals arrive at a rate that fits the pregame odds.
  const seek = (f, y, lo, hi) => { for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; f(m) < y ? lo = m : hi = m; } return (lo + hi) / 2; };
  const goals = (la, lb, lead) => { // win and draw chances from here
    const P = m => { const v = [Math.exp(-m)]; for (let i = 1; i < 13; i++) v.push(v[i - 1] * m / i); return v; }, A = P(la), B = P(lb); let win = 0, draw = 0;
    A.forEach((x, i) => B.forEach((y, j) => { const d = lead + i - j; if (d > 0) win += x * y; else if (!d) draw += x * y; })); return { win, draw };
  };
  const inplay = ({ league, p0, total, lead, left, menA = 0, menB = 0 }) => { // left: share of the game still to play. men: players sent off.
    const L = LEAGUE[league], soccer = league === 'soccer'; if (lead == null || left == null || !(L || soccer) || league === 'mlb') return null;
    const p = p0 == null ? (soccer ? .37 : .5) : clamp(p0, .02, .98); left = clamp(left, 0, 1);
    if (left < .0005 && lead) return lead > 0 ? .995 : .005;
    if (!soccer && league !== 'nhl') { const mu = L.sd * seek(phi, p, -4, 4), t = Math.max(left, .001); return clamp(phi((lead + mu * t) / (L.sd * Math.sqrt(t))), .005, .995); }
    const T = clamp(num(total) || (soccer ? 2.7 : 6.2), 1.5, 9), ot = soccer ? 0 : .5 + (p - .5) * .5, at = (s, w, ld, ka = 1, kb = 1) => { const g = goals((T + s) / 2 * w * ka, (T - s) / 2 * w * kb, ld); return g.win + g.draw * ot; };
    const s = seek(x => at(x, 1, 0), p, -T + .1, T - .1), short = n => Math.pow(.7, n), up = n => Math.pow(1.25, n);
    return clamp(at(s, left, lead, short(menA) * up(menB), short(menB) * up(menA)), .005, .995);
  };
  const fee = (price, kind) => kind === 'none' ? 0 : 0.07 * price * (1 - price); // dollars per $1 contract
  const cost = (price, kind) => price + fee(price, kind);
  // Fair chance = anchor + adjustments, with a rule-of-thumb margin for how wrong it may be.
  // Once a game is under way the live chance replaces the pregame odds, and news nudges fade with the time left.
  const fair = ({ books, stats, market, anchor, points, live }) => {
    if (live) { const mk = anchor === 'market' && market != null, base = mk ? market : live.p; if (base == null) return market == null ? null : { p: market, margin: .08, used: 'market' }; return { p: clamp(base + points.reduce((s, x) => s + (num(x) || 0), 0) * live.left / 100, .005, .995), margin: mk ? .08 : Math.min(.15, .08 + (live.gap || 0) / 2), used: mk ? 'market' : 'live' }; }
    const pick = { books, stats, market }[anchor] ?? books ?? market ?? stats; if (pick == null) return null;
    const used = { books, stats, market }[anchor] != null ? anchor : books != null ? 'books' : market != null ? 'market' : 'stats';
    const p = clamp(pick + points.reduce((s, x) => s + (num(x) || 0), 0) / 100, 0.01, 0.99);
    let m = 0.03; if (books != null && stats != null) m += Math.abs(books - stats) * 0.25; if (used !== 'books') m += 0.03;
    return { p, margin: Math.min(m, 0.1), used };
  };
  const side = (p, price, kind, margin) => { const c = cost(price, kind), edge = p - c; return { cost: c, edge, clear: edge > margin, kelly: c < 1 ? Math.max(0, edge / (1 - c)) : 0 }; };
  const buyBelow = (p, margin, kind) => { for (let c = 99; c > 0; c--) if (p - cost(c / 100, kind) > margin) return c; return null; };
  const stake = kelly => Math.min(kelly / 4, 0.03);
  const track = picks => {
    const done = picks.filter(x => x.result === 'won' || x.result === 'lost'); const n = done.length; if (!n) return { n };
    const y = x => x.result === 'won' ? 1 : 0, avg = f => done.reduce((s, x) => s + f(x), 0) / n;
    let staked = 0, profit = 0;
    for (const x of done) { const st = num(x.stake) || 0, c = cost(x.price / 100, x.fee); staked += st; profit += y(x) ? st / c - st : -st; }
    const cl = done.filter(x => num(x.close) !== null);
    const buckets = [0, 1, 2, 3, 4].map(i => { const g = done.filter(x => Math.min(4, Math.floor(x.p * 5)) === i); return { lo: i * 20, n: g.length, won: g.filter(y).length, said: g.length ? g.reduce((s, x) => s + x.p, 0) / g.length : 0 }; });
    return { n, won: done.filter(y).length, hit: avg(y), paid: avg(x => cost(x.price / 100, x.fee)), mine: avg(x => (x.p - y(x)) ** 2), market: avg(x => (x.price / 100 - y(x)) ** 2), staked, profit, roi: staked ? profit / staked : null, clv: cl.length ? cl.reduce((s, x) => s + num(x.close) - x.price, 0) / cl.length : null, clvN: cl.length, buckets };
  };
  return { LEAGUE, clamp, num, implied, noVig, phi, statsModel, inplay, fee, cost, fair, side, buyBelow, stake, track };
})();
if (typeof module !== 'undefined') module.exports = Edge;
