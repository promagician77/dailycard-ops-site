// Plain calendar dates as 'YYYY-MM-DD' strings, computed in UTC so Node and every browser agree.
const DAY = 86400000;
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const toTime = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const fromTime = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromTime(toTime(iso) + n * DAY);
export const diffDays = (a, b) => Math.round((toTime(b) - toTime(a)) / DAY);
/** ISO weekday: Monday 1 ... Sunday 7 */
export const weekday = (iso) => { const d = new Date(toTime(iso)).getUTCDay(); return d === 0 ? 7 : d; };
export const isWeekend = (iso) => weekday(iso) > 5;
export const mondayOf = (iso) => addDays(iso, 1 - weekday(iso));
export function range(start, end) { const out = []; for (let d = start; d <= end; d = addDays(d, 1)) out.push(d); return out; }
export function weeks(start, end) { const out = []; for (let m = mondayOf(start); m <= end; m = addDays(m, 7)) out.push(m); return out; }
export function label(iso, opts = {}) {
  const d = new Date(toTime(iso));
  const s = `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
  return opts.year ? `${s} ${d.getUTCFullYear()}` : s;
}
export const dayName = (iso) => WD_LONG[new Date(toTime(iso)).getUTCDay()];
export const weekdayName = (n) => WD_LONG[n % 7];

/** minutes after midnight from 'HH:MM' ('24:00' allowed) */
export const minutes = (hhmm) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
export const hhmm = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
