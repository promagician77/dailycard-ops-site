import { addDays, isWeekend } from './dates.mjs';

/** Working-day calendars, one per location: weekends plus that country's public holidays. */
export function makeCalendars(data) {
  const cals = {};
  for (const [id, c] of Object.entries(data.calendars)) {
    const names = new Map(c.days.map((d) => [d.date, d.name]));
    cals[id] = {
      id, name: c.name, names,
      isHoliday: (iso) => names.has(iso) && !isWeekend(iso),
      holidayName: (iso) => names.get(iso) || null,
      isWorking: (iso) => !isWeekend(iso) && !names.has(iso),
    };
  }
  return cals;
}

export const nextWorking = (iso, cal) => { let d = addDays(iso, 1); while (!cal.isWorking(d)) d = addDays(d, 1); return d; };
export const prevWorking = (iso, cal) => { let d = addDays(iso, -1); while (!cal.isWorking(d)) d = addDays(d, -1); return d; };
/** n working days after iso (n = 0: iso itself if working, else the next working day) */
export function addWorkdays(iso, n, cal) {
  let d = cal.isWorking(iso) ? iso : nextWorking(iso, cal);
  for (let i = 0; i < n; i++) d = nextWorking(d, cal);
  return d;
}
