const MONTHS = Object.fromEntries('JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').map((x, i) => [x, i + 1]));
const DAYS = Object.fromEntries('SUN MON TUE WED THU FRI SAT'.split(' ').map((x, i) => [x, i + 1]));
const minute = 60000;

function field(text, name, min, max, names = {}) {
  const fail = () => { throw new Error(`Invalid ${name} field: ${text}`); };
  const value = s => {
    const n = names[s] ?? (/^\d+$/.test(s) ? Number(s) : NaN);
    if (!Number.isInteger(n) || n < min || n > max) fail();
    return n;
  };
  const set = new Set();
  for (const part of text.split(',')) {
    const pieces = part.split('/');
    if (pieces.length > 2 || !pieces[0]) fail();
    const step = pieces.length === 2 && /^\d+$/.test(pieces[1]) ? Number(pieces[1]) : pieces.length === 1 ? 1 : 0;
    if (!step || step > max - min + 1) fail();
    const range = pieces[0].split('-');
    if (range.length > 2 || range.some(x => !x)) fail();
    let a, b;
    if (range[0] === '*') { if (range.length !== 1) fail(); a = min; b = max; }
    else { a = value(range[0]); b = range.length === 2 ? value(range[1]) : pieces.length === 2 ? max : a; }
    if (a > b) fail();
    for (let i = a; i <= b; i += step) set.add(i);
  }
  return [...set].sort((a, b) => a - b);
}
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 1;

export function parseSchedule(expression, timezone = 'UTC', options = {}) {
  if (typeof expression !== 'string') throw new Error('Invalid schedule expression');
  let fmt;
  try { fmt = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); }
  catch { throw new Error(`Invalid timezone: ${timezone}`); }
  const local = ms => {
    const p = Object.fromEntries(fmt.formatToParts(ms).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)]));
    return [p.year, p.month, p.day, p.hour, p.minute, p.second];
  };
  const wall = a => Date.UTC(a[0], a[1] - 1, a[2], a[3], a[4], a[5] || 0);
  // The offsets bracketing a local day cover both sides of ordinary transitions.
  const offsetCache = new Map();
  function offsets(y, m, d) {
    const key = `${y}-${m}-${d}`;
    if (!offsetCache.has(key)) {
      const base = Date.UTC(y, m - 1, d, 12);
      const result = new Set();
      for (const h of [-36, -12, 0, 12, 36]) { const t = base + h * 3600000; result.add(wall(local(t)) - t); }
      offsetCache.set(key, [...result]);
    }
    return offsetCache.get(key);
  }
  function resolve(y, m, d, h, min, sec = 0) {
    const target = Date.UTC(y, m - 1, d, h, min, sec);
    const candidates = offsets(y, m, d).map(o => target - o);
    const exact = candidates.filter(t => wall(local(t)) === target);
    if (exact.length) return Math.min(...exact);
    // In a gap, locate the transition itself: the first valid local minute.
    const sorted = candidates.sort((a, b) => a - b);
    if (sorted.length < 2) return null;
    let lo = Math.floor(sorted[0] / minute), hi = Math.ceil(sorted.at(-1) / minute);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (wall(local(mid * minute)) >= target) hi = mid; else lo = mid + 1;
    }
    const t = lo * minute, p = local(t);
    return p[0] === y && p[1] === m && p[2] === d && wall(p) >= target ? t : null;
  }
  const validAfter = after => { if (typeof after !== 'number' || !Number.isFinite(after)) throw new Error('Invalid after'); };
  let match = /^rate\((\d+) (minute|minutes|hour|hours|day|days)\)$/.exec(expression);
  if (match) {
    const n = Number(match[1]), unit = match[2];
    if (!Number.isSafeInteger(n) || n < 1 || (n === 1) !== !unit.endsWith('s')) throw new Error('Invalid rate');
    const period = n * (unit.startsWith('minute') ? minute : unit.startsWith('hour') ? 3600000 : 86400000);
    const start = options.start;
    if (!Number.isFinite(start) || !Number.isSafeInteger(period)) throw new Error('Invalid rate start or interval');
    return { next(after) { validAfter(after); return start + Math.max(0, Math.floor((after - start) / period) + 1) * period; } };
  }
  match = /^at\((\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)\)$/.exec(expression);
  if (match) {
    const [y,m,d,h,mi,s] = match.slice(1).map(Number);
    if (y < 1970 || y > 2199 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y,m) || h > 23 || mi > 59 || s > 59) throw new Error('Invalid at date');
    const time = resolve(y,m,d,h,mi,s);
    return { next(after) { validAfter(after); return time !== null && time > after ? time : null; } };
  }
  match = /^cron\(([^()]*)\)$/.exec(expression);
  if (!match) throw new Error('Invalid schedule expression');
  const parts = match[1].toUpperCase().trim().split(/\s+/);
  if (parts.length !== 6) throw new Error('Invalid cron fields');
  const [mi, hr, dom, mon, , yr] = parts, dow = parts[4] === 'L' ? 'SAT' : parts[4]; // L alone: the last day of the week
  const minutes = field(mi, 'minutes', 0, 59), hours = field(hr, 'hours', 0, 23);
  const months = field(mon, 'month', 1, 12, MONTHS), years = field(yr, 'year', 1970, 2199);
  if ((dom === '?') === (dow === '?')) throw new Error('Invalid day-of-month and day-of-week fields: exactly one must be ?');
  let dayMatches;
  if (dow === '?') {
    if (dom === 'L') dayMatches = (y,m,d) => d === daysInMonth(y,m);
    else if (/^\d+W$/.test(dom)) {
      const n = Number(dom.slice(0,-1)); if (n < 1 || n > 31) throw new Error('Invalid day-of-month field');
      dayMatches = (y,m,d) => {
        if (n > daysInMonth(y,m)) return false;
        const w = weekday(y,m,n);
        return d === (w === 7 ? (n === 1 ? 3 : n - 1) : w === 1 ? (n === daysInMonth(y,m) ? n - 2 : n + 1) : n);
      };
    } else { const ds = field(dom, 'day-of-month', 1, 31); dayMatches = (y,m,d) => ds.includes(d); }
  } else {
    const nth = /^([A-Z]+|\d+)#(\d+)$/.exec(dow), last = /^([A-Z]+|\d+)L$/.exec(dow);
    if (nth || last) {
      const v = field((nth || last)[1], 'day-of-week', 1, 7, DAYS)[0];
      if (nth && (+nth[2] < 1 || +nth[2] > 5)) throw new Error('Invalid day-of-week field');
      dayMatches = (y,m,d) => weekday(y,m,d) === v && (nth ? Math.ceil(d / 7) === +nth[2] : d + 7 > daysInMonth(y,m));
    } else { const ds = field(dow, 'day-of-week', 1, 7, DAYS); dayMatches = (y,m,d) => ds.includes(weekday(y,m,d)); }
  }
  let cachedAfter, cachedResult;
  return { next(after) {
    validAfter(after);
    if (cachedAfter !== undefined && after >= cachedAfter && (cachedResult === null || after < cachedResult)) return cachedResult;
    const start = local(after - 86400000); // Include a repeated local hour and large offset changes.
    for (const y of years) {
      if (y < start[0]) continue;
      for (const m of months) {
        if (y === start[0] && m < start[1]) continue;
        for (let d = y === start[0] && m === start[1] ? start[2] : 1; d <= daysInMonth(y,m); d++) {
          if (!dayMatches(y,m,d)) continue;
          let best = Infinity;
          search: for (const h of hours) for (const min of minutes) {
            if (Date.UTC(y, m - 1, d, h, min) - Math.min(...offsets(y, m, d)) <= after) continue; // over with either offset of this day
            const t = resolve(y,m,d,h,min);
            if (t !== null && t > after) { best = t; break search; } // later wall times of a day never come earlier
          }
          if (best < Infinity) { cachedAfter = after; return cachedResult = best; }
        }
      }
    }
    cachedAfter = after; return cachedResult = null;
  } };
}
