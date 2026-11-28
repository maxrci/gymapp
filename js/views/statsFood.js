// Statistik → Ernährung: Kalorien und Makros pro Tag, Ziel-Treffer, Energiebilanz, Mahlzeiten, häufigste Lebensmittel.
// Rein lokal (Tagebuch aus IndexedDB) – nichts davon geht in Gruppen.

import { state } from '../store.js';
import { allDays, foodLoaded, loadFood, totals, entryNutrients, MEALS, dayId, dayStart } from '../food.js';
import { foodTargets } from './food.js';
import { barChart, stackedBars, lineChart, hbars, SERIES } from '../charts.js';
import { kpi, emptyState } from '../components.js';
import { chips } from '../ui.js';
import { esc, num, sum, DAY, fmtDate } from '../utils.js';
import { bwLog } from '../body.js';

const RANGES = [['7', '7 Tage'], ['30', '30 Tage'], ['90', '90 Tage']];
const ui = { range: '30' };
const MACROS = [
  { key: 'protein', label: 'Eiweiß', color: SERIES[0], f: 4 },
  { key: 'carbs', label: 'Kohlenhydrate', color: SERIES[1], f: 4 },
  { key: 'fat', label: 'Fett', color: SERIES[2], f: 9 },
];
const KCAL_PER_KG = 7700; // grobe Faustregel für Körperfett

export function foodStats() {
  if (!foodLoaded()) {
    return { html: '<div class="chart-empty">Lade…</div>', mount: () => loadFood().then(() => window.dispatchEvent(new HashChangeEvent('hashchange'))) };
  }
  const n = Number(ui.range);
  const today = dayStart(dayId());
  const ids = Array.from({ length: n }, (_, i) => dayId(today - (n - 1 - i) * DAY + 3600e3));
  const byId = new Map(allDays().map((d) => [d.day, d]));
  const days = ids.map((id) => {
    const d = byId.get(id);
    const es = d?.entries || [];
    const t = totals(es);
    const T = es.length ? foodTargets(dayStart(id) + 12 * 3600e3, id === dayId() ? undefined : null) : {};
    return { id, start: dayStart(id), es, t, goal: T.goal || null, burned: T.burned || null };
  });
  const logged = days.filter((d) => d.es.length);
  const range = `<div class="filter-row stats-range" role="group" aria-label="Zeitraum">${chips(RANGES, ui.range, 'data-frange')}</div>`;
  const clicks = { frange: (el, rr) => { ui.range = el.dataset.frange; rr(); } };
  if (!logged.length) {
    return { html: range + emptyState('heart', allDays().length ? 'Keine Einträge im Zeitraum' : 'Noch nichts erfasst', allDays().length ? 'Wähle oben einen längeren Zeitraum.' : 'Trag unter Ernährung ein, was du isst – dann siehst du hier Kalorien, Makros und deine Bilanz.', '<a class="btn primary" href="#/food">Zur Ernährung</a>'), clicks };
  }

  const avg = (f) => sum(logged, f) / logged.length;
  const kcal = avg((d) => d.t.kcal);
  const protein = avg((d) => d.t.protein);
  const kg = Number(state.settings.bodyweight) || null;
  const withGoal = logged.filter((d) => d.goal);
  const hit = withGoal.filter((d) => Math.abs(d.t.kcal - d.goal) <= d.goal * 0.1).length;
  const withBurn = logged.filter((d) => d.burned);
  const bal = withBurn.length ? sum(withBurn, (d) => d.t.kcal - d.burned) / withBurn.length : null;

  // Mahlzeiten: Anteil an den Kalorien
  const mealK = MEALS.map(([k, l]) => ({ label: l, value: sum(logged, (d) => totals(d.es.filter((e) => e.meal === k)).kcal) / logged.length })).filter((m) => m.value > 0);
  const mealSum = sum(mealK, (m) => m.value) || 1;
  // häufigste Lebensmittel (nach Anzahl Einträge) und größte Kalorienquellen
  const foods = new Map();
  for (const d of logged) for (const e of d.es) {
    const key = e.ref || e.name;
    const f = foods.get(key) || { label: e.name, n: 0, kcal: 0 };
    f.n++; f.kcal += entryNutrients(e).kcal;
    foods.set(key, f);
  }
  const top = (k) => [...foods.values()].sort((a, b) => b[k] - a[k]).slice(0, 8);
  const bw = bwLog().filter((e) => e.t >= days[0].start && e.t > 0);

  const html = `
    ${range}
    <div class="kpis four">
      ${kpi('Ø Kalorien', `${num(kcal, 0)} kcal`, null, 'flame')}
      ${kpi('Ø Eiweiß', `${num(protein, 0)} g${kg ? ` · ${num(protein / kg, 1)} g/kg` : ''}`, null, 'dumbbell')}
      ${kpi('Erfasste Tage', `${logged.length} / ${n}`, null, 'calendar')}
      ${withGoal.length ? kpi('Im Zielbereich', `${hit} / ${withGoal.length} Tage`, null, 'target') : kpi('Ø Kohlenhydrate', `${num(avg((d) => d.t.carbs), 0)} g`, null, 'target')}
    </div>
    <p class="footnote">Durchschnitt über die Tage mit Einträgen. Zielbereich: ±10 % um dein Kalorienziel.</p>
    <section class="card"><div class="card-title">Kalorien pro Tag${withGoal.length ? ' <small>Linie = Ø Ziel</small>' : ''}</div><div data-chart="fkcal"></div></section>
    <section class="card"><div class="card-title">Makros pro Tag <small>in kcal</small></div><div data-chart="fmacro"></div>
      <p class="footnote">Ø ${MACROS.map((m) => `${m.label} ${num(avg((d) => d.t[m.key]), 0)} g`).join(' · ')}</p></section>
    ${bal != null ? `<section class="card"><div class="card-title">Energiebilanz <small>gegessen − verbraucht</small></div>
      <div class="kpis">${kpi('Ø pro Tag', `${bal > 0 ? '+' : ''}${num(bal, 0)} kcal`, null, bal > 0 ? 'up' : 'down')}${kpi('≈ pro Woche', `${bal > 0 ? '+' : ''}${num((bal * 7) / KCAL_PER_KG, 2)} kg`, null, 'weight')}</div>
      <p class="footnote">Aus ${withBurn.length} Tagen mit bekanntem Verbrauch (Körperdaten, Training, Schritte). Grobe Schätzung mit 7.700 kcal pro kg.</p>
      ${bw.length >= 2 ? '<div class="card-title" style="margin-top:8px">Körpergewicht</div><div data-chart="fbw"></div>' : ''}</section>` : ''}
    <section class="card"><div class="card-title">Mahlzeiten <small>Ø kcal pro Tag</small></div>${hbars(mealK, { fmt: (v) => `${num(v, 0)} kcal`, sub: (m) => ` · ${Math.round((m.value / mealSum) * 100)} %` })}</section>
    <section class="card"><div class="card-title">Am häufigsten gegessen</div>${hbars(top('n').map((f) => ({ label: f.label, value: f.n })), { fmt: (v) => `${v}×`, color: SERIES[1] })}</section>
    <section class="card"><div class="card-title">Größte Kalorienquellen</div>${hbars(top('kcal').map((f) => ({ label: f.label, value: f.kcal })), { fmt: (v) => `${num(v, 0)} kcal`, color: SERIES[2] })}</section>
    <p class="footnote">Richtwerte – keine Ernährungsberatung. Dein Tagebuch siehst nur du.</p>`;

  const label = (d) => (n <= 7 ? fmtDate(d.start, { weekday: 'short' }) : fmtDate(d.start, { day: 'numeric', month: 'numeric' }));
  const head = (d) => fmtDate(d.start, { weekday: 'long', day: 'numeric', month: 'short' });
  const mount = (root) => {
    const goalAvg = withGoal.length ? sum(withGoal, (d) => d.goal) / withGoal.length : 0;
    barChart(root.querySelector('[data-chart="fkcal"]'), {
      maxLabels: 7, yFmt: (v) => num(v, 0), refLine: goalAvg ? { value: goalAvg, label: 'Ziel' } : null,
      data: days.map((d) => ({
        label: label(d), value: d.t.kcal,
        color: d.goal && d.t.kcal > d.goal * 1.1 ? SERIES[3] : SERIES[0],
        tip: `<div class="tt-h">${esc(head(d))}</div><div class="tt-r"><b>${num(d.t.kcal, 0)} kcal</b>${d.goal ? ` von ${num(d.goal, 0)}` : ''}</div>${d.burned ? `<div class="tt-r muted">verbraucht: ${num(d.burned, 0)} kcal</div>` : ''}`,
      })),
    });
    stackedBars(root.querySelector('[data-chart="fmacro"]'), {
      keys: MACROS, yFmt: (v) => num(v, 0), valFmt: (v) => `${num(v, 0)} kcal`,
      data: days.map((d) => ({ label: label(d), head: head(d), values: Object.fromEntries(MACROS.map((m) => [m.key, d.t[m.key] * m.f])) })),
    });
    const bh = root.querySelector('[data-chart="fbw"]');
    if (bh) lineChart(bh, { series: [{ name: 'Körpergewicht', color: SERIES[4], points: bw.map((e) => ({ x: e.t, y: e.kg })) }], yFmt: (v) => `${num(v, 1)}`, height: 150 });
  };
  return { html, mount, clicks };
}
