import { addDays, mondayOf } from './dates.mjs';
import { statusAt } from './plan.mjs';

/** One client's week on one screen: every service, every deliverable, who is on it, who touched it each day. */
export function clientGlance(plan, clientId, dateIso, nowIso) {
  const { ctx } = plan;
  const c = ctx.clients.get(clientId);
  const mon = mondayOf(dateIso);
  const sun = addDays(mon, 6);
  const inWeek = (x) => x.client === clientId && x.date >= mon && x.date <= sun;
  const dels = plan.deliverables.filter(inWeek).map((x) => ({ ...x, status: statusAt(x, nowIso) }));
  const sections = [
    { id: 'account', name: 'Account', team: [{ role: 'am', person: c.am }], deliverables: dels.filter((x) => !x.service) },
    ...ctx.data.services.filter((s) => c.services[s.id]).map((s) => ({
      id: s.id, name: s.name,
      team: Object.entries(c.services[s.id]).map(([role, person]) => ({ role, person })),
      deliverables: dels.filter((x) => x.service === s.id),
    })),
  ];
  const touched = plan.cards.filter((k) => k.date >= mon && k.date <= sun && k.clientsToday.includes(clientId)).map((k) => ({ person: k.person, date: k.date }));
  const counts = { total: dels.length, done: dels.filter((x) => x.status === 'Done').length, waiting: dels.filter((x) => x.status === 'Waiting on client').length, moved: dels.filter((x) => x.moved).length };
  return { client: c, week: { mon, sun }, sections, touched, counts };
}
