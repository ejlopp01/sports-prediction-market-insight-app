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
  // Fights: age, reach and the last five UFC results, fitted on 1,697 UFC fights since 2024. On the later third it leaned the right way 62% of the time.
  const fight = s => {
    const [xa, xb, ra, rb] = ['ageA', 'ageB', 'reachA', 'reachB'].map(k => num(s[k])); if (xa === null || xb === null) return null;
    const form = (w, n) => ((num(w) || 0) + 1) / ((num(n) || 0) + 2), x = .073 * clamp(xb - xa, -14, 14) + (ra && rb ? .032 * clamp(ra - rb, -8, 8) : 0) + 1.23 * (form(s.winsA, s.boutsA) - form(s.winsB, s.boutsB));
    return { p: 1 / (1 + Math.exp(-x)), margin: null };
  };
  const statsModel = (league, s) => {
    if (league === 'mma') return s ? fight(s) : null;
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
  // What the season's numbers alone say about each side: [A wins, B wins]. In soccer, from goals for and against (checked on 3,535 matches).
  const rating = (league, s) => {
    if (league !== 'soccer') { const m = statsModel(league, s); return m ? [m.p, 1 - m.p] : null; }
    const v = ['aFor', 'aAgainst', 'bFor', 'bAgainst'].map(k => num(s?.[k])), [na, nb] = [num(s?.aGames), num(s?.bGames)]; if (v.includes(null) || !(na >= 4 && nb >= 4)) return null;
    const t = (x, n) => (x * n + 1.38 * 8) / (n + 8), h = s.home === 'a' ? 1.1 : s.home === 'b' ? 1 / 1.1 : 1, g = goals(t(v[0], na) * t(v[3], nb) / 1.38 * h, t(v[2], nb) * t(v[1], na) / 1.38 / h, 0);
    return [g.win, Math.max(0, 1 - g.win - g.draw)];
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
    let m = 0.03; if (books != null && stats != null) m += Math.abs(books - stats) * 0.25; if (used !== 'books') m += used === 'stats' ? 0.05 : 0.03;
    return { p, margin: Math.min(m, 0.1), used };
  };
  const side = (p, price, kind, margin) => { const c = cost(price, kind), edge = p - c; return { cost: c, edge, clear: edge > margin, kelly: c < 1 ? Math.max(0, edge / (1 - c)) : 0 }; };
  const buyBelow = (p, margin, kind) => { for (let c = 99; c > 0; c--) if (p - cost(c / 100, kind) > margin) return c; return null; };
  const stake = kelly => Math.min(kelly / 4, 0.03);
  // Every angle in a report, turned into one line each: which side it helps, and how much (1 a little, 2 clearly, 3 a lot).
  // These explain a pick and break ties. They don't move the fair price: replayed over thousands of games, the odds already had them in.
  const HOOPS = ['nba', 'cbb', 'wnba'], FOOTBALL = ['nfl', 'cfb'], list = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
  const step = (x, ...at) => Math.sign(x) * at.filter(t => Math.abs(x) >= t).length;
  const games = t => [...String(t || '').matchAll(/\b([WLD]) (\d+)-(\d+)/g)].map(m => ({ won: m[1], by: m[1] === 'D' ? 0 : (m[1] === 'W' ? 1 : -1) * Math.abs(m[2] - m[3]) }));
  const wins = t => { const m = /(\d+)-(\d+)(?:-(\d+))?/.exec(t || ''); return m ? m.slice(1).map(x => +(x || 0)) : null; };
  const sum = (v, f) => v.reduce((t, x) => t + f(x), 0), mean = v => v.length ? sum(v, x => x) / v.length : 0, one = x => Math.round(x * 10) / 10, pc = p => Math.round(p * 100) + '%';
  const load = p => (/probable/i.test(p.status) ? 0 : /^out/i.test(p.status) ? 1 : /doubt/i.test(p.status) ? .8 : .4) * ({ high: 2.5, medium: .7 }[p.importance] || 0) * (p.pos === 'QB' && p.importance === 'high' ? 2 : 1);
  const checks = r => {
    const out = [], N = { a: r.a.nick || r.a.name, b: r.b.nick || r.b.name }, L = r.league, mma = L === 'mma', soccer = L === 'soccer', row = re => list(r.extras).find(x => re.test(x.label)), stat = re => list(r.stats).find(x => re.test(x.label));
    const add = (label, v, text) => { v = clamp(Math.round(v), -3, 3); out.push({ label, side: v > 0 ? 'a' : v < 0 ? 'b' : '', size: Math.abs(v), text }); }, lead = (v, f) => f(...(v >= 0 ? ['a', 'b'] : ['b', 'a']));
    const o = r.odds || {}, books = noVig(o.aML, o.bML, o.drawML), other = r.draw && books != null ? noVig(o.bML, o.aML, o.drawML) : books == null ? null : 1 - books;
    if (books != null) add('Sportsbook odds', step(books - other, .05, .25, .5), Math.abs(books - other) < .05 ? `A near coin flip: ${pc(books)} ${N.a}, ${pc(other)} ${N.b}.` : lead(books - other, (x, y) => `${pc(x === 'a' ? books : other)} for ${N[x]}, ${pc(y === 'a' ? books : other)} for ${N[y]}.`));
    const q = r.scoring || {}, st = statsModel(L, q);
    if (st && mma) add('Age, reach and record', step(st.p - .5, .03, .1, .2), `Fights with a gap like this one go to ${lead(st.p - .5, x => N[x])} about ${pc(Math.max(st.p, 1 - st.p))} of the time.`);
    else if (num(q.aFor) != null && num(q.bFor) != null) { const m = [q.aFor - q.aAgainst, q.bFor - q.bAgainst], own = rating(L, q), v = own ? step(own[0] - own[1], .08, .3, .54) : 0, sg = x => (one(x) > 0 ? '+' : one(x) < 0 ? '−' : '') + Math.abs(one(x)); add('Season scoring', v, `Scoring margin per game: ${N.a} ${sg(m[0])}, ${N.b} ${sg(m[1])}.`); }
    const f = row(/forecast/i); if (f) { const x = (num(f.a) - num(f.b)) / 100; add('ESPN’s forecast', step(x, .06, .3, .6), `${num(f.a)}% ${N.a}, ${num(f.b)}% ${N.b}.`); }
    const past = s => list(r.form).filter(x => x.side === s).map(x => x.text).join(', ');
    if (mma) { const w = s => { const t = past(s).split('; ').filter(Boolean); return [t.filter(x => /^Beat/.test(x)).length, t.length]; }, [x, y] = [w('a'), w('b')]; if (x[1] && y[1]) add('Recent fights', step(x[0] / x[1] - y[0] / y[1], .2, .5), `${N.a} won ${x[0]} of the last ${x[1]}, ${N.b} ${y[0]} of ${y[1]}.`); }
    else { const [x, y] = [games(past('a')), games(past('b'))]; if (x.length >= 3 && y.length >= 3) { const sd = LEAGUE[L]?.sd || 1.7, w = v => v.filter(g => g.won === 'W').length, by = v => { const m = one(mean(v.map(g => g.by))); return m > 0 ? `+${m}` : m < 0 ? `−${-m}` : 'level'; }; add('Recent form', step((mean(x.map(g => g.by)) - mean(y.map(g => g.by))) / sd, .2, .7), `Last ${x.length}: ${N.a} won ${w(x)} (${by(x)} a game). Last ${y.length}: ${N.b} won ${w(y)} (${by(y)}).`); } }
    const met = list(r.meetings), mw = s => met.filter(m => m.winner === s).length; if (met.length) { const d = mw('a') - mw('b'); add('Head to head', met.length > 1 || mma ? step(d, 1, 3) : 0, d ? lead(d, x => met.length === 1 ? `${N[x]} won the only recent meeting. One game says little.` : `${N[x]} won ${mw(x)} of the last ${met.length} meetings.`) : `Even over the last ${met.length} meeting${met.length === 1 ? '' : 's'}.`); }
    const vs = list(r.versus); if (mma) { const w = s => vs.filter(x => x.side === s && x.vs === 'Won').length, d = w('a') - w('b'); if (vs.length) add('Shared opponents', step(d, 1, 2), `Against opponents both have faced, ${N.a} won ${w('a')} and ${N.b} won ${w('b')}.`); }
    else { const u = vs.filter(x => x.games >= 2 && num(x.season) > 0 && num(x.vs) != null).map(x => ({ ...x, d: (/interception|turnover/i.test(x.stat) ? -1 : 1) * (x.vs - x.season) / x.season })); if (u.length) { const g = s => mean(u.filter(x => x.side === s).map(x => clamp(x.d, -.6, .6))), top = [...u].sort((x, y) => Math.abs(y.d) - Math.abs(x.d))[0]; add('Key players against this team', step(g('a') - g('b'), .15, .4), `${top.player}: ${top.vs} ${top.stat.toLowerCase()} a game against ${N[top.side === 'a' ? 'b' : 'a']}, ${top.season} this season.`); } }
    const av = list(r.availability), hurt = s => sum(av.filter(p => p.side === s), load); if (av.length) { const d = hurt('b') - hurt('a'), who = s => { const v = av.filter(p => p.side === s && load(p) > .5).sort((x, y) => load(y) - load(x)), k = v.filter(p => p.importance === 'high').slice(0, 2); return v.length ? `${N[s]}: ${k.length ? k.map(p => `${p.player} ${String(p.status).toLowerCase()}`).join(', ') + (v.length > k.length ? ` and ${v.length - k.length} more` : '') : `${v.length} regular${v.length === 1 ? '' : 's'} out`}.` : `${N[s]}: nobody important.`; }; add('Injuries', step(d, .8, 2.4, 4.5), `${who('a')} ${who('b')}`); }
    const rows = list(r.stats).filter(x => !/^(points|goals|runs)\b.*per game|season scoring/i.test(x.label) && num(x.a) != null && num(x.b) != null && num(x.a) !== num(x.b)), up = s => rows.filter(x => (num(x.a) > num(x.b)) === (x.better !== 'low') === (s === 'a')); if (rows.length >= 4) { const d = up('a').length / rows.length - .5; add(mma ? 'Striking and grappling' : 'Team stats', step(d, .12, .3), Math.abs(d) < .05 ? `Split evenly across ${rows.length} stats.` : lead(d, x => `${N[x]} ${mma ? 'is' : 'are'} better in ${up(x).length} of ${rows.length}, including ${up(x).slice(0, 2).map(z => z.label.toLowerCase().replace(/, season$/, '')).join(' and ')}.`)); }
    const z = r.rz, rate = d => d && d.trips >= 8 ? d.td / d.trips : null; if (z) { const [ao, bd, bo, ad] = [rate(z.a?.off), rate(z.b?.def), rate(z.b?.off), rate(z.a?.def)]; if (![ao, bd, bo, ad].includes(null)) { const d = (ao + bd - bo - ad) / 2; add('Red zone matchup', step(d, .05, .13), `Touchdowns per trip inside the 20: ${N.a} ${pc(ao)} against a defense allowing ${pc(bd)}. ${N.b} ${pc(bo)} against ${pc(ad)}.`); } }
    const hr = row(/^home or road/i), ha = wins(hr?.a), hb = wins(hr?.b); if (ha && hb && !/neutral/i.test(row(/^venue/i)?.a || '')) { const n = v => v[0] + v[1] + v[2], w = v => soccer ? v[0] / n(v) : (v[0] + v[2] / 2) / n(v); if (n(ha) >= 3 && n(hb) >= 3) add('Home and road', step(w(ha) - w(hb), .15, .4), `${N.a} ${hr.a}, ${N.b} ${hr.b}.`); }
    const days = t => /yesterday/i.test(t || '') ? 1 : num(t), rs = row(/^days since/i), da = days(rs?.a), db = days(rs?.b); if (da != null && db != null && da < 30 && db < 30) add('Rest', FOOTBALL.includes(L) || soccer ? step(da - db, 3, 7) : (db === 1) - (da === 1), da === db ? `The same for both: ${da === 1 ? 'each played yesterday' : da + ' days'}.` : `${N.a} ${da === 1 ? 'played yesterday' : da + ' days'}, ${N.b} ${db === 1 ? 'played yesterday' : db + ' days'}.`);
    const lay = row(/^time since last fight/i), la = num(lay?.a), lb = num(lay?.b); if (la != null && lb != null) add('Time off', (lb >= 14) - (la >= 14), `${N.a} last fought ${la} months ago, ${N.b} ${lb}.`);
    const w = r.weather || {}, wind = Math.max(num(w.windMph) || 0, (num(w.gustMph) || 0) * .65), wet = num(w.precipPct) || 0;
    if (w.applies) { const bits = [num(w.tempF) != null && `${num(w.tempF)}°F`, num(w.windMph) != null ? `${num(w.windMph)} mph wind` : num(w.gustMph) != null && `gusts to ${num(w.gustMph)} mph`, wet >= 20 && `${wet}% chance of rain or snow`].filter(Boolean).join(', '), bad = wind >= 15 || wet >= 50, ru = stat(/yards rushing|rushing yards/i), pa = stat(/yards passing|passing yards/i), run = s => num(ru?.[s]) / (num(ru?.[s]) + num(pa?.[s])), d = bad && ru && pa ? run('a') - run('b') : 0, dog = bad && books != null && Math.abs(books - other) > .16 ? (books > other ? -1 : 1) : 0, v = Math.abs(d) >= .05 ? Math.sign(d) : dog;
      add('Weather', v, `${bits || 'Forecast not posted yet'}. ${!bad ? 'Not enough to change the game.' : Math.abs(d) >= .05 ? lead(d, x => `That hurts passing, and ${N[x]} run more.`) : dog ? 'Rough conditions add luck, which helps the underdog a little.' : 'Rough for both sides alike.'}`); }
    else if (w.applies === false && !mma && !HOOPS.includes(L) && L !== 'nhl') add('Weather', 0, w.note || 'Indoors, so it doesn’t matter.');
    const need = list(r.factors).find(x => /only one side needs/i.test(x.label)), sit = [].concat(r.watch || []).find(t => /rests? starters/i.test(t)), sits = sit && (sit.includes(r.a.name) ? 'a' : sit.includes(r.b.name) ? 'b' : ''), sk = s => list(r.stakes).find(x => x.side === s); if (need) add('What’s at stake', Math.sign(num(need.points) || 0), need.why); else if (sits) add('What’s at stake', sits === 'a' ? -1 : 1, `${N[sits]} already have a playoff place, so they may rest starters.`); else if (sk('a') && sk('b')) add('What’s at stake', 0, `${N.a}: ${String(sk('a').level).toLowerCase()}. ${N.b}: ${String(sk('b').level).toLowerCase()}.`);
    return out;
  };
  // How much of the evidence, by weight, is on one side: 0 to 1, with .5 as an even split. The odds aren't counted, because they are the starting point.
  const backing = (c, s) => { const v = c.filter(x => x.label !== 'Sportsbook odds'), on = sum(v.filter(x => x.side === s), x => x.size), all = sum(v, x => x.size); return (on + 2) / (all + 4); };
  const track = picks => {
    const done = picks.filter(x => x.result === 'won' || x.result === 'lost'); const n = done.length; if (!n) return { n };
    const y = x => x.result === 'won' ? 1 : 0, avg = f => done.reduce((s, x) => s + f(x), 0) / n;
    let staked = 0, profit = 0;
    for (const x of done) { const st = num(x.stake) || 0, c = cost(x.price / 100, x.fee); staked += st; profit += y(x) ? st / c - st : -st; }
    const cl = done.filter(x => num(x.close) !== null);
    const buckets = [0, 1, 2, 3, 4].map(i => { const g = done.filter(x => Math.min(4, Math.floor(x.p * 5)) === i); return { lo: i * 20, n: g.length, won: g.filter(y).length, said: g.length ? g.reduce((s, x) => s + x.p, 0) / g.length : 0 }; });
    return { n, won: done.filter(y).length, hit: avg(y), paid: avg(x => cost(x.price / 100, x.fee)), mine: avg(x => (x.p - y(x)) ** 2), market: avg(x => (x.price / 100 - y(x)) ** 2), staked, profit, roi: staked ? profit / staked : null, clv: cl.length ? cl.reduce((s, x) => s + num(x.close) - x.price, 0) / cl.length : null, clvN: cl.length, buckets };
  };
  // Late news, newest first. An older story drops out once newer ones cover everyone in it.
  const latest = (items, now = Date.now()) => {
    const fit = k => /^(Out|Injury|Return)$/.test(k) ? 'fit' : k, told = new Set(), keys = new Set(), out = [];
    for (const n of (Array.isArray(items) ? items : []).filter(n => n && n.text && num(n.t) && n.until > now).sort((x, y) => y.t - x.t)) {
      const who = (Array.isArray(n.who) ? n.who : []).map(w => fit(n.kind) + w); if (keys.has(n.key) || keys.has(n.text) || who.length && who.every(w => told.has(w))) continue;
      keys.add(n.key); keys.add(n.text); who.forEach(w => told.add(w)); out.push(n);
    }
    return out.slice(0, 8);
  };

  return { latest, checks, backing, load, rating, LEAGUE, clamp, num, implied, noVig, phi, statsModel, inplay, fee, cost, fair, side, buyBelow, stake, track };
})();
if (typeof module !== 'undefined') module.exports = Edge;
