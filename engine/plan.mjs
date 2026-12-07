import { addDays, range, weeks, weekday, isWeekend, diffDays } from './dates.mjs';
import { makeCalendars, nextWorking, prevWorking } from './calendar.mjs';

/** A daily card over this many lines is a backlog, not a day. */
export const CARD_CAP = 14;

/** Index the data once: people, clients, services and who does what for each client. */
export function context(data) {
  const cals = makeCalendars(data);
  const people = new Map(data.team.map((p) => [p.id, p]));
  const services = new Map(data.services.map((s) => [s.id, s]));
  const clients = new Map(data.clients.map((c) => [c.id, c]));
  const calOf = (personId) => cals[data.locations[people.get(personId).loc].calendar];
  /** person doing `role` for client (scope client: the AM; else the service's named person) */
  const ownerOf = (client, role, service) => {
    if (role === 'am') return client.am;
    const s = client.services[service];
    return s ? s[role] || null : null;
  };
  return { data, cals, people, services, clients, calOf, ownerOf };
}

/** Clients an item applies to, with the service it belongs to. */
function targets(ctx, item) {
  const out = [];
  for (const c of ctx.data.clients) {
    if (item.scope === 'client') out.push({ client: c, service: null });
    else if (c.services[item.service]) out.push({ client: c, service: item.service });
  }
  return out;
}

/**
 * The 8-week plan: every recurring deliverable (a task in the client's folder) and every routine line
 * (on its owner's daily card), with holiday moves; one daily card per person per working day.
 */
export function buildPlan(data) {
  const ctx = context(data);
  const { start, end } = data.agency.window;
  const deliverables = [];
  const lines = [];
  const skippedLines = [];
  const clickupDefault = { deliverablesOnDayOff: [], cardsOnDayOff: [] };

  // pass 1: every occurrence at its weekly date; pass 2: holiday moves, to the nearest day whose card has room
  const pending = [];
  const load = new Map();
  const bump = (owner, date) => load.set(`${owner}|${date}`, (load.get(`${owner}|${date}`) || 0) + 1);
  for (const wk of weeks(start, end)) {
    for (const item of data.rhythm) {
      for (const { client, service } of targets(ctx, item)) {
        const owner = ctx.ownerOf(client, item.role, service);
        if (!owner) continue;
        const cal = ctx.calOf(owner);
        const days = item.kind === 'deliverable' ? [item.day] : item.days;
        for (const d of days) {
          const scheduled = addDays(wk, d - 1);
          if (scheduled < start || scheduled > end) continue;
          const base = { item: item.id, kind: item.kind, name: item.name, client: client.id, service: service || null, owner, scheduled, waitsOnClient: !!item.waitsOnClient, id: `${item.id}:${client.id}:${scheduled}` };
          if (item.kind === 'deliverable' && !cal.isWorking(scheduled)) clickupDefault.deliverablesOnDayOff.push({ ...base, holiday: cal.holidayName(scheduled) });
          if (cal.isWorking(scheduled)) {
            (item.kind === 'deliverable' ? deliverables : lines).push({ ...base, date: scheduled, moved: null });
            bump(owner, scheduled);
          } else {
            const bounds = item.kind === 'deliverable' ? { prev: addDays(scheduled, -7), next: addDays(scheduled, 7) } : { prev: addDays(wk, -1), next: addDays(wk, 7) };
            pending.push({ base, rule: item.holiday, cal, bounds });
          }
        }
      }
    }
  }
  pending.sort((a, b) => (a.base.kind === b.base.kind ? 0 : a.base.kind === 'deliverable' ? -1 : 1) || a.base.scheduled.localeCompare(b.base.scheduled) || ctx.clients.get(a.base.client).name.localeCompare(ctx.clients.get(b.base.client).name) || a.base.item.localeCompare(b.base.item));
  for (const { base, rule, cal, bounds } of pending) {
    const holiday = cal.holidayName(base.scheduled);
    const candidates = [];
    if (rule !== 'skip') {
      let d = base.scheduled;
      for (;;) { d = rule === 'earlier' ? prevWorking(d, cal) : nextWorking(d, cal); if (d <= bounds.prev || d >= bounds.next) break; candidates.push(d); }
    }
    if (!candidates.length) { skippedLines.push({ ...base, holiday, reason: rule === 'skip' ? 'skip' : 'no working day before the next one' }); continue; }
    const to = candidates.find((d) => (load.get(`${base.owner}|${d}`) || 0) < CARD_CAP) || candidates[0];
    bump(base.owner, to);
    (base.kind === 'deliverable' ? deliverables : lines).push({ ...base, date: to, moved: { from: base.scheduled, holiday } });
  }
  deliverables.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  lines.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  // one card per person per working day; ClickUp still creates one on a public holiday (it recurs on non-working days)
  const cards = [];
  const holidayCards = [];
  const days = range(start, end).filter((d) => !isWeekend(d));
  for (const p of data.team) {
    const cal = ctx.calOf(p.id);
    for (const d of days) {
      if (!cal.isWorking(d)) { holidayCards.push({ person: p.id, date: d, holiday: cal.holidayName(d) }); clickupDefault.cardsOnDayOff.push({ person: p.id, date: d, holiday: cal.holidayName(d) }); continue; }
      const mine = lines.filter((l) => l.owner === p.id && l.date === d);
      const due = deliverables.filter((x) => x.owner === p.id && x.date === d);
      const byClient = new Map();
      for (const x of [...due, ...mine]) {
        if (!byClient.has(x.client)) byClient.set(x.client, []);
        byClient.get(x.client).push(x);
      }
      const groups = [...byClient.entries()]
        .map(([client, items]) => ({ client, items: items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'deliverable' ? -1 : 1)) }))
        .sort((a, b) => ctx.clients.get(a.client).name.localeCompare(ctx.clients.get(b.client).name));
      cards.push({ id: `card:${p.id}:${d}`, person: p.id, date: d, groups, lineCount: mine.length, deliverableCount: due.length, clientsToday: groups.map((g) => g.client) });
    }
  }

  const holidaySheet = [
    ...deliverables.filter((x) => x.moved).map((x) => ({ type: 'move-deliverable', date: x.moved.from, to: x.date, owner: x.owner, client: x.client, name: x.name, holiday: x.moved.holiday })),
    ...lines.filter((x) => x.moved).map((x) => ({ type: 'move-line', date: x.moved.from, to: x.date, owner: x.owner, client: x.client, name: x.name, holiday: x.moved.holiday })),
    ...holidayCards.map((c) => ({ type: 'skip-card', date: c.date, owner: c.person, holiday: c.holiday })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type) || a.owner.localeCompare(b.owner) || (a.client || '').localeCompare(b.client || ''));

  return { ctx, window: { start, end }, workdays: days, deliverables, lines, skippedLines, cards, holidayCards, holidaySheet, clickupDefault };
}

/** Holidays on weekdays in [from, to] for each calendar, and the union across calendars. */
export function weekdayHolidays(data, from, to) {
  const cals = makeCalendars(data);
  const per = {};
  const union = new Set();
  for (const [id, cal] of Object.entries(cals)) {
    per[id] = range(from, to).filter((d) => cal.isHoliday(d)).map((d) => ({ date: d, name: cal.holidayName(d) }));
    per[id].forEach((h) => union.add(h.date));
  }
  return { per, union: [...union].sort() };
}

/** Deterministic simulated status of a deliverable at time `now` (for the demo's "today"). */
export function statusAt(x, nowIso) {
  const today = nowIso.slice(0, 10);
  if (x.date > today) return 'To do';
  if (x.date === today) return x.waitsOnClient ? 'Waiting on client' : 'Doing';
  // a few client approvals from earlier in the week are still waiting: decided by a stable hash, not chance
  let h = 0; for (const ch of x.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  if (x.waitsOnClient && diffDays(x.date, today) <= 2 && h % 3 === 0) return 'Waiting on client';
  return 'Done';
}

export const weekOf = (plan, monday) => {
  const sunday = addDays(monday, 6);
  return { deliverables: plan.deliverables.filter((x) => x.date >= monday && x.date <= sunday), cards: plan.cards.filter((c) => c.date >= monday && c.date <= sunday) };
};
export { weekday };
