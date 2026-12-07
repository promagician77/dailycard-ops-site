import { addWorkdays, nextWorking } from './calendar.mjs';
import { context } from './plan.mjs';

/** Who takes each role for a new client: the person in that role with the fewest clients now (ties: team order). */
export function pickTeam(data, services) {
  const ctx = context(data);
  const load = new Map(data.team.map((p) => [p.id, 0]));
  for (const c of data.clients) {
    load.set(c.am, load.get(c.am) + 1);
    for (const roles of Object.values(c.services)) for (const pid of new Set(Object.values(roles))) load.set(pid, load.get(pid) + 1);
  }
  const pick = (role) => data.team.filter((p) => p.role === role).sort((a, b) => load.get(a.id) - load.get(b.id) || data.team.indexOf(a) - data.team.indexOf(b))[0].id;
  const team = { am: pick('am'), services: {} };
  for (const s of services) {
    team.services[s] = {};
    for (const role of ctx.services.get(s).roles) team.services[s][role] = pick(role);
  }
  return team;
}

/**
 * Onboarding for a new client on any mix of the five services.
 * Shared steps once; each access request once, only if a chosen service needs it; then each service's steps.
 * Dates count working days in the owner's own country, and never come before the steps they wait for.
 */
export function planOnboarding(data, { name, services, start, team }) {
  const ctx = context(data);
  const order = data.services.map((s) => s.id).filter((s) => services.includes(s));
  team = team || pickTeam(data, order);
  const ob = data.onboarding;
  const steps = [];
  const byId = new Map();
  const cal = (pid) => ctx.calOf(pid);
  const add = (s) => { steps.push(s); byId.set(s.id, s); };
  const place = (owner, day, after) => {
    let date = addWorkdays(start, day, cal(owner));
    for (const a of after || []) {
      const dep = byId.get(a);
      if (dep && date <= dep.date) date = nextWorking(dep.date, cal(owner));
    }
    return date;
  };

  for (const s of ob.shared) add({ id: s.id, name: s.name, group: 'Client setup', role: s.role, owner: team.am, date: place(team.am, s.day), waitsOnClient: !!s.waitsOnClient, after: [] });
  for (const a of ob.access) {
    const forChosen = a.for.filter((x) => order.includes(x));
    if (!forChosen.length) continue;
    add({ id: a.id, name: a.name, group: 'Client setup', role: 'am', owner: team.am, date: place(team.am, ob.accessDay, ['kickoff']), waitsOnClient: true, after: ['kickoff'], neededBy: forChosen });
  }
  for (const s of order) {
    const svcName = ctx.services.get(s).name;
    let last = null;
    for (const st of ob.services[s]) {
      const owner = team.services[s][st.role];
      const after = (st.after || []).filter((a) => byId.has(a) || ob.services[s].some((x) => x.id === a));
      const step = { id: `${st.id}`, name: st.name, group: svcName, service: s, role: st.role, owner, date: place(owner, st.day, after), waitsOnClient: !!st.waitsOnClient, after };
      add(step);
      if (!last || step.date >= last.date) last = step;
    }
    add({ id: `rhythm-on-${s}`, name: ob.rhythmOn.name, group: svcName, service: s, role: 'am', owner: team.am, date: place(team.am, 0, [last.id]), after: [last.id], rhythm: true });
  }
  return { name, services: order, start, team, steps };
}

/** Everything that would make a plan wrong. Empty list = pass. */
export function checkOnboarding(data, plan) {
  const ctx = context(data);
  const problems = [];
  const ids = plan.steps.map((s) => s.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) problems.push(`duplicate steps: ${[...new Set(dup)].join(', ')}`);
  for (const s of data.onboarding.shared) if (!ids.includes(s.id)) problems.push(`missing shared step ${s.id}`);
  for (const a of data.onboarding.access) {
    const needed = a.for.some((x) => plan.services.includes(x));
    const has = ids.includes(a.id);
    if (needed && !has) problems.push(`access ${a.id} needed but missing`);
    if (!needed && has) problems.push(`access ${a.id} asked for but no chosen service needs it`);
  }
  for (const svc of data.services.map((s) => s.id)) {
    const chosen = plan.services.includes(svc);
    for (const st of data.onboarding.services[svc]) {
      const has = ids.includes(st.id);
      if (chosen && !has) problems.push(`missing ${svc} step ${st.id}`);
      if (!chosen && has) problems.push(`${svc} step ${st.id} for a service the client did not buy`);
    }
    if (chosen !== ids.includes(`rhythm-on-${svc}`)) problems.push(`rhythm switch for ${svc} ${chosen ? 'missing' : 'not wanted'}`);
  }
  const byId = new Map(plan.steps.map((s) => [s.id, s]));
  for (const s of plan.steps) {
    const person = ctx.people.get(s.owner);
    if (!person) { problems.push(`${s.id}: no owner`); continue; }
    if (s.role !== person.role) problems.push(`${s.id}: owner ${s.owner} is not a ${s.role}`);
    if (!ctx.calOf(s.owner).isWorking(s.date)) problems.push(`${s.id}: ${s.date} is a day off for ${s.owner}`);
    if (s.date < plan.start) problems.push(`${s.id}: before the start`);
    for (const a of s.after || []) {
      const dep = byId.get(a);
      if (dep && !(dep.date < s.date || (s.rhythm && dep.date <= s.date))) problems.push(`${s.id} (${s.date}) does not come after ${a} (${dep.date})`);
    }
  }
  return problems;
}

/** All 31 non-empty mixes of the five services. */
export function allMixes(data) {
  const ids = data.services.map((s) => s.id);
  const out = [];
  for (let m = 1; m < 1 << ids.length; m++) out.push(ids.filter((_, i) => m & (1 << i)));
  return out;
}
