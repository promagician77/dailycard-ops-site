import { buildPlan, statusAt } from '../engine/plan.mjs';
import { planOnboarding, checkOnboarding } from '../engine/onboarding.mjs';
import { clientGlance } from '../engine/glance.mjs';
import { label, dayName, mondayOf, addDays, range, weeks, weekday } from '../engine/dates.mjs';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = (t) => { const l = $('#live'); l.textContent = ''; setTimeout(() => { l.textContent = t; }, 30); };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS_CLASS = { 'To do': 's-todo', Doing: 's-doing', 'Waiting on client': 's-waiting', Done: 's-done', Skipped: 's-skipped' };

/* ---------- tabs ---------- */
function tabs() {
  const list = $('#tablist');
  const all = [...list.querySelectorAll('[role=tab]')];
  const show = (tab, focus) => {
    for (const t of all) {
      const on = t === tab;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) tab.focus();
    history.replaceState(null, '', `#${tab.id.slice(2)}`);
  };
  list.addEventListener('click', (e) => { const t = e.target.closest('[role=tab]'); if (t) show(t); });
  list.addEventListener('keydown', (e) => {
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    const go = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (go === undefined) return;
    e.preventDefault();
    show(all[(go + all.length) % all.length], true);
  });
  const fromHash = all.find((t) => `#${t.id.slice(2)}` === location.hash);
  if (fromHash) show(fromHash);
}

/* ---------- shared bits ---------- */
let D, P, people, clients, svcName;
const person = (id) => people.get(id);
const city = (id) => D.locations[person(id).loc].label;
const svcChip = (s) => `<span class="svc svc-${s || 'account'}">${esc(s ? svcName.get(s) : 'Account')}</span>`;
const pill = (st) => `<span class="pill ${STATUS_CLASS[st]}">${esc(st)}</span>`;
const longDate = (iso) => `${dayName(iso)} ${+iso.slice(8)} ${MONTHS[+iso.slice(5, 7) - 1]}`;
const movedNote = (m) => (m ? `<span class="moved">Moved from ${esc(label(m.from))} (${esc(m.holiday)})</span>` : '');
function download(name, rows) {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name; document.body.append(a); a.click(); a.remove();
}

/* ---------- My day ---------- */
const ticks = new Set();
function dayTab() {
  const pSel = $('#day-person');
  const dSel = $('#day-date');
  const groups = { uk: [], ph: [] };
  for (const p of D.team) groups[p.loc].push(p);
  pSel.innerHTML = Object.entries(groups).map(([loc, list]) => `<optgroup label="${esc(D.locations[loc].label)}">${list.map((p) => `<option value="${p.id}">${esc(p.name)}, ${esc(D.roles[p.role])}</option>`).join('')}</optgroup>`).join('');
  pSel.value = 'joy';
  const fillDates = () => {
    const cal = P.ctx.calOf(pSel.value);
    const keep = dSel.value || D.agency.now.slice(0, 10);
    dSel.innerHTML = P.workdays.map((d) => `<option value="${d}">${esc(label(d, { year: false }))}${cal.isWorking(d) ? '' : `: day off (${esc(cal.holidayName(d))})`}</option>`).join('');
    dSel.value = P.workdays.includes(keep) ? keep : P.workdays[0];
  };
  const step = (n) => { const i = P.workdays.indexOf(dSel.value) + n; if (i >= 0 && i < P.workdays.length) { dSel.value = P.workdays[i]; render(); } };
  const render = () => {
    const pid = pSel.value, d = dSel.value;
    const p = person(pid);
    const cal = P.ctx.calOf(pid);
    const card = P.cards.find((c) => c.person === pid && c.date === d);
    const el = $('#day-card');
    el.classList.toggle('off', !card);
    const head = `<div class="sheet-date"><span class="sheet-num" aria-hidden="true">${+d.slice(8)}</span><span class="sheet-wd" id="day-card-title">${esc(dayName(d))}</span><span class="sheet-month">${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}</span></div>
      <div class="sheet-who"><strong>${esc(p.name)}</strong><span>${esc(D.roles[p.role])}, ${esc(city(pid))}</span></div>`;
    if (!card) {
      el.innerHTML = `${head}<div class="offday"><p><strong class="moved">Day off: ${esc(cal.holidayName(d))}.</strong></p><p>ClickUp still makes this daily card, because recurring tasks can repeat on non-working days. It is on the holiday sheet: set it to Skipped. The work for this day has moved; see the week on the right.</p></div>`;
    } else {
      const lineGroups = card.groups.map((g) => ({ ...g, items: g.items.filter((x) => x.kind === 'routine') })).filter((g) => g.items.length);
      const dels = card.groups.flatMap((g) => g.items.filter((x) => x.kind === 'deliverable'));
      el.innerHTML = `${head}<div class="sheet-body">
        <h3><span>Daily card</span><span class="count">${card.lineCount} line${card.lineCount === 1 ? '' : 's'}, ${lineGroups.length} client${lineGroups.length === 1 ? '' : 's'}</span></h3>
        ${lineGroups.length ? lineGroups.map((g) => `<div class="grp"><div class="grp-name">${esc(clients.get(g.client).name)}</div>${g.items.map((x) => { const id = `tick-${x.id.replace(/[^a-z0-9]/gi, '-')}`; const on = ticks.has(x.id); return `<div class="line${on ? ' ticked' : ''}"><input type="checkbox" id="${id}" data-id="${esc(x.id)}"${on ? ' checked' : ''}><label for="${id}">${esc(x.name)}</label><span class="meta">${svcChip(x.service)} ${movedNote(x.moved)}</span></div>`; }).join('')}</div>`).join('') : '<p class="empty">No routine lines today.</p>'}
        <h3><span>Deliverables due from you</span><span class="count">${dels.length}</span></h3>
        ${dels.length ? dels.map((x) => `<div class="deliv"><span>${esc(x.name)}</span>${pill(statusAt(x, D.agency.now))}<span class="meta">${esc(clients.get(x.client).name)} ${svcChip(x.service)} ${movedNote(x.moved)}</span></div>`).join('') : '<p class="empty">Nothing due from you today.</p>'}
      </div>`;
    }
    // side: the week, and how ClickUp makes this
    const mon = mondayOf(d);
    const wk = range(mon, addDays(mon, 4));
    const moves = [...P.deliverables, ...P.lines].filter((x) => x.owner === pid && x.moved && x.date >= mon && x.date <= addDays(mon, 4));
    const wdShort = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'][weekday(d)];
    $('#day-side').innerHTML = `
      <div class="box"><h3>${esc(p.name)}'s week</h3><div class="week" role="group" aria-label="Days this week">${wk.map((x) => {
        const c = P.cards.find((k) => k.person === pid && k.date === x);
        const inWin = P.workdays.includes(x);
        return `<button type="button" data-day="${x}"${x === d ? ' aria-current="date"' : ''}${inWin ? '' : ' disabled'} class="${c || !inWin ? '' : 'off'}"><span class="n">${+x.slice(8)}</span><span class="s">${esc(label(x).slice(0, 3))}${c ? `, ${c.lineCount + c.deliverableCount} items` : inWin ? ', day off' : ''}</span></button>`;
      }).join('')}</div>
      ${moves.length ? `<p class="note">${moves.length} item${moves.length === 1 ? '' : 's'} this week moved for a public holiday, by the holiday sheet.</p>` : ''}</div>
      <div class="box"><h3>How ClickUp makes this</h3><dl class="kv">
        <dt>The card</dt><dd>From the weekly task "Daily card: ${esc(p.name)} (${wdShort})". Repeats On schedule, Create new task, checklist copied unticked.</dd>
        <dt>The view</dt><dd>My day: Everything level, Me Mode on, due today or overdue.</dd>
        <dt>Deliverables</dt><dd>Live in each client's folder, in the list for their service. Here only because they are due from ${esc(p.name)} today.</dd>
        ${card ? `<dt>Clients today</dt><dd>${card.clientsToday.map((c) => esc(clients.get(c).name)).join(', ') || 'none'}</dd>` : ''}
      </dl></div>`;
    say(card ? `${p.name}, ${longDate(d)}: ${card.lineCount} lines and ${card.deliverableCount} deliverables.` : `${p.name}, ${longDate(d)}: day off.`);
  };
  pSel.addEventListener('change', () => { fillDates(); render(); });
  dSel.addEventListener('change', render);
  $('#day-prev').addEventListener('click', () => step(-1));
  $('#day-next').addEventListener('click', () => step(1));
  $('#day-card').addEventListener('change', (e) => {
    const id = e.target.dataset.id; if (!id) return;
    if (e.target.checked) ticks.add(id); else ticks.delete(id);
    e.target.closest('.line').classList.toggle('ticked', e.target.checked);
  });
  $('#day-side').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) { dSel.value = b.dataset.day; render(); $(`[data-day="${b.dataset.day}"]`)?.focus(); } });
  fillDates(); render();
}

/* ---------- Client at a glance ---------- */
function clientTab() {
  const cSel = $('#client-pick');
  const wSel = $('#client-week');
  cSel.innerHTML = D.clients.map((c) => `<option value="${c.id}">${esc(c.name)} (${Object.keys(c.services).length} service${Object.keys(c.services).length === 1 ? '' : 's'})</option>`).join('');
  cSel.value = 'fernhollow';
  wSel.innerHTML = weeks(P.window.start, P.window.end).map((m) => `<option value="${m}">Week of ${esc(label(m))}</option>`).join('');
  wSel.value = mondayOf(D.agency.now.slice(0, 10));
  const render = () => {
    const g = clientGlance(P, cSel.value, wSel.value, D.agency.now);
    const c = g.client;
    const days = range(g.week.mon, addDays(g.week.mon, 4));
    const who = [...new Set(g.touched.map((t) => t.person))];
    $('#client-view').innerHTML = `
      <div class="client-top"><div><h3>${esc(c.name)}</h3><p>${esc(c.type)} brand. Account manager: ${esc(person(c.am).name)}.</p><div class="svcs">${Object.keys(c.services).map(svcChip).join('')}</div></div>
      <div class="tally"><span><b>${g.counts.total}</b>deliverables this week</span><span><b>${g.counts.done}</b>done</span><span><b>${g.counts.waiting}</b>waiting on client</span><span><b>${g.counts.moved}</b>moved for a holiday</span></div></div>
      <div class="sections">${g.sections.map((s) => `<section class="section svc-${s.id}" aria-label="${esc(s.name)}"><h4>${esc(s.name)}</h4><p class="team">${s.team.map((t) => `${esc(person(t.person).name)} (${esc(D.roles[t.role])}, ${esc(city(t.person))})`).join('; ')}</p>
        ${s.deliverables.length ? s.deliverables.map((x) => `<div class="deliv"><span>${esc(x.name)}</span>${pill(x.status)}<span class="meta">${esc(label(x.date))}, ${esc(person(x.owner).name)} ${movedNote(x.moved)}</span></div>`).join('') : '<p class="empty">Nothing due this week.</p>'}</section>`).join('')}</div>
      <div class="touch"><h3>Daily cards that worked on ${esc(c.name)} this week</h3><p class="note">From the "Clients today" field on each card.</p>
      <div class="grid-scroll" tabindex="0" role="region" aria-label="Daily cards by person and day"><table><thead><tr><th scope="col">Person</th>${days.map((d) => `<th scope="col">${esc(label(d))}</th>`).join('')}</tr></thead><tbody>
      ${who.map((pid) => `<tr><th scope="row">${esc(person(pid).name)}, ${esc(D.roles[person(pid).role])}</th>${days.map((d) => { const on = g.touched.some((t) => t.person === pid && t.date === d); return `<td>${on ? '<span class="dot"></span><span class="visually-hidden">worked on it</span>' : '<span class="dot no"></span><span class="visually-hidden">no</span>'}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div></div>`;
    say(`${c.name}, week of ${label(g.week.mon)}: ${g.counts.total} deliverables across ${g.sections.length - 1} services.`);
  };
  cSel.addEventListener('change', render); wSel.addEventListener('change', render);
  render();
}

/* ---------- New client ---------- */
function newTab() {
  const box = $('#new-services');
  box.innerHTML = D.services.map((s) => `<label><input type="checkbox" value="${s.id}"${['tts', 'meta', 'email'].includes(s.id) ? ' checked' : ''}> ${esc(s.name)}</label>`).join('');
  const sSel = $('#new-start');
  const starts = range(P.window.start, P.window.end).filter((d) => P.ctx.cals.sct.isWorking(d));
  sSel.innerHTML = starts.map((d) => `<option value="${d}">${esc(label(d))}</option>`).join('');
  sSel.value = '2026-12-21';
  let last = null;
  const render = () => {
    const services = [...box.querySelectorAll('input:checked')].map((i) => i.value);
    const name = $('#new-name').value.trim() || 'New client';
    if (!services.length) { $('#new-out').innerHTML = '<p class="empty">Pick at least one service.</p>'; last = null; say('Pick at least one service.'); return; }
    const plan = planOnboarding(D, { name, services, start: sSel.value });
    const problems = checkOnboarding(D, plan);
    last = plan;
    const access = plan.steps.filter((s) => s.id.startsWith('acc-'));
    const ifEach = access.reduce((n, a) => n + a.neededBy.length, 0);
    const end = plan.steps.reduce((m, s) => (s.date > m ? s.date : m), '');
    const groups = [...new Set(plan.steps.map((s) => s.group))];
    $('#new-out').innerHTML = `
      <div class="verdict">${problems.length ? `<span class="bad">${problems.length} problem${problems.length === 1 ? '' : 's'}: ${esc(problems.join('; '))}</span>` : '<span class="ok">Every check passes</span>'}
        <span>${plan.steps.length} steps; last one ${esc(label(end))}</span><span>${access.length} access request${access.length === 1 ? '' : 's'} (${ifEach} if each service asked for its own)</span>
        <button type="button" id="new-dl">Download this plan (CSV)</button></div>
      <p class="note">Account manager: ${esc(person(plan.team.am).name)}, the one with the fewest clients. The same rule picks each service's people.</p>
      ${groups.map((g) => `<div class="ob-group"><h3>${esc(g)}</h3><div class="grid-scroll" tabindex="0" role="region" aria-label="${esc(g)} steps"><table><thead><tr><th scope="col">Step</th><th scope="col">Owner</th><th scope="col">Date</th><th scope="col">Notes</th></tr></thead><tbody>
        ${plan.steps.filter((s) => s.group === g).map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(person(s.owner).name)}, ${esc(city(s.owner))}</td><td>${esc(label(s.date))}</td><td>${[s.waitsOnClient ? 'Waiting on client' : '', s.neededBy ? `For ${s.neededBy.map((x) => svcName.get(x)).join(', ')}` : '', s.rhythm ? 'Turns on the weekly deliverables' : ''].filter(Boolean).map(esc).join('. ')}</td></tr>`).join('')}
      </tbody></table></div></div>`).join('')}`;
    say(`${name}: ${plan.steps.length} steps, ${problems.length ? 'with problems' : 'every check passes'}.`);
  };
  $('#new-form').addEventListener('change', render);
  $('#new-form').addEventListener('input', (e) => { if (e.target.id === 'new-name') render(); });
  $('#new-form').addEventListener('submit', (e) => e.preventDefault());
  $('#new-out').addEventListener('click', (e) => {
    if (e.target.id !== 'new-dl' || !last) return;
    download('onboarding-plan.csv', [['Group', 'Step', 'Owner', 'Role', 'Date', 'Waiting on client', 'Needed by'], ...last.steps.map((s) => [s.group, s.name, person(s.owner).name, D.roles[s.role], s.date, s.waitsOnClient ? 'yes' : '', (s.neededBy || []).map((x) => svcName.get(x)).join('; ')])]);
  });
  render();
}

/* ---------- Holidays ---------- */
function holidaysTab() {
  const cals = P.ctx.cals;
  const month = (y, m) => {
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const days = []; for (let d = first; d.slice(5, 7) === first.slice(5, 7); d = addDays(d, 1)) days.push(d);
    const pad = weekday(first) - 1;
    const cells = [...Array(pad).fill(null), ...days];
    const rows = []; for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    const cell = (d) => {
      if (!d) return '<td></td>';
      const uk = cals.sct.isHoliday(d), ph = cals.ph.isHoliday(d);
      const we = weekday(d) > 5;
      if (uk || ph) { const who = uk && ph ? 'Both' : uk ? 'UK' : 'PH'; const names = [uk && `UK: ${cals.sct.holidayName(d)}`, ph && `Philippines: ${cals.ph.holidayName(d)}`].filter(Boolean).join('; '); return `<td class="h" title="${esc(names)}">${+d.slice(8)}<small>${who}</small><span class="visually-hidden"> ${esc(names)}</span></td>`; }
      return `<td class="${we ? 'we' : ''}">${+d.slice(8)}</td>`;
    };
    return `<div class="month"><h3>${MONTHS[m - 1]} ${y}</h3><table><caption class="visually-hidden">${MONTHS[m - 1]} ${y}, weekday public holidays marked</caption><thead><tr>${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map(cell).join('')}${'<td></td>'.repeat(7 - r.length)}</tr>`).join('')}</tbody></table>
      <p class="legend">Marked: weekday holidays. UK is Scotland's bank holidays; PH is the Philippines' regular holidays and special non-working days.</p></div>`;
  };
  $('#hol-cal').innerHTML = month(2026, 12) + month(2027, 1);
  const sel = $('#hol-person');
  sel.innerHTML += D.team.map((p) => `<option value="${p.id}">${esc(p.name)}, ${esc(city(p.id))}</option>`).join('');
  const what = (s) => s.type === 'skip-card' ? 'Set the daily card to Skipped' : s.type === 'move-deliverable' ? `Move "${s.name}" (${clients.get(s.client).name}) to ${label(s.to)}` : `Move the line "${s.name}" (${clients.get(s.client).name}) to ${label(s.to)}`;
  const render = () => {
    const rows = P.holidaySheet.filter((s) => !sel.value || s.owner === sel.value);
    $('#hol-sheet').innerHTML = `<p class="note">${rows.length} entries${sel.value ? ` for ${esc(person(sel.value).name)}` : ''}: ${rows.filter((r) => r.type === 'move-deliverable').length} deliverables to move, ${rows.filter((r) => r.type === 'move-line').length} card lines to move, ${rows.filter((r) => r.type === 'skip-card').length} cards to set to Skipped. Other routine lines on a day off are simply skipped that week.</p>
      <div class="grid-scroll" tabindex="0" role="region" aria-label="Holiday sheet"><table><thead><tr><th scope="col">Date</th><th scope="col">Holiday</th><th scope="col">Who</th><th scope="col">What to do</th></tr></thead><tbody>
      ${rows.map((s) => `<tr><td>${esc(label(s.date))}</td><td>${esc(s.holiday)}</td><td>${esc(person(s.owner).name)}</td><td>${esc(what(s))}</td></tr>`).join('')}</tbody></table></div>`;
    say(`${rows.length} holiday sheet entries shown.`);
  };
  sel.addEventListener('change', render);
  render();
}

/* ---------- start ---------- */
async function start() {
  tabs();
  D = await (await fetch('data/agency.json')).json();
  P = buildPlan(D);
  people = new Map(D.team.map((p) => [p.id, p]));
  clients = new Map(D.clients.map((c) => [c.id, c]));
  svcName = new Map(D.services.map((s) => [s.id, s.name]));
  dayTab(); clientTab(); newTab(); holidaysTab();
  document.documentElement.dataset.ready = '1';
}
start();
