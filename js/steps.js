// Schritte aus Apple Health (über einen iOS-Kurzbefehl) bzw. von Android-Automatisierungen.
// Der Kurzbefehl meldet die Schritte mit einem eigenen Schlüssel an den Server; die App holt sie von dort.

import { overlay, icon, toast, confirmDialog } from './ui.js';
import { esc, num } from './utils.js';
import { api, loggedIn } from './sync.js';

const LS = 'gymlog-steps';
let cache = (() => { try { return JSON.parse(localStorage.getItem(LS) || 'null') || { connected: false, days: [] }; } catch { return { connected: false, days: [] }; } })();
const dayId = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export const stepsConnected = () => !!cache.connected;
export const stepsOn = (day = dayId()) => cache.days.find((d) => d.day === day)?.steps ?? null;
// wann der Kurzbefehl für diesen Tag zuletzt gemeldet hat (ms, 0 = unbekannt)
export const stepsUpdated = (day = dayId()) => Number(cache.days.find((d) => d.day === day)?.updated) || 0;
// Schritte für das Kalorienziel eines Tages: vergangene Tage echt; heute mindestens der 7-Tage-Schnitt,
// weil der Kurzbefehl tagsüber nur Zwischenstände (oder noch gar nichts) liefert
export function stepsForGoal(day = dayId()) {
  const actual = stepsOn(day);
  if (day !== dayId()) return { steps: actual, estimated: false };
  const avg = stepsAvg();
  if (avg == null) return { steps: actual, estimated: false };
  return actual != null && actual >= avg ? { steps: actual, estimated: false } : { steps: avg, estimated: true, actual };
}
// Kurzbefehl „Gym Schritte“ jetzt ausführen (öffnet kurz die Kurzbefehle-App); beim Zurückkehren neu laden
export const SHORTCUT_NAME = 'Gym Schritte';
let awaitShortcut = 0;
export function runStepsShortcut() {
  awaitShortcut = Date.now();
  location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}`;
}
// beim Zurückkehren in die App: nach dem Kurzbefehl sofort, sonst höchstens alle 10 Minuten
export function initStepsRefresh(onChange) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const forced = awaitShortcut && Date.now() - awaitShortcut < 10 * 60000;
    if (forced) awaitShortcut = 0;
    // der Kurzbefehl braucht nach der Rückkehr manchmal noch einen Moment
    setTimeout(() => refreshSteps(forced).then(() => onChange?.()), forced ? 1500 : 0);
  });
}
// alle bekannten Tage (für die Statistik), sortiert
export const stepsDays = () => cache.days.filter((d) => d && typeof d.day === 'string' && d.steps > 0);
export function stepsAvg(n = 7) {
  const list = cache.days.filter((d) => d.day < dayId()).slice(-n);
  return list.length ? Math.round(list.reduce((a, d) => a + d.steps, 0) / list.length) : null;
}
// Verbrauch durch Schritte (grob: 0,0005 kcal pro Schritt und kg Körpergewicht)
export const stepsKcal = (steps, kg) => (steps && kg ? Math.round(steps * 0.0005 * kg) : 0);

let last = 0;
export async function refreshSteps(force = false) {
  if (!loggedIn() || (!force && Date.now() - last < 10 * 60000)) return cache;
  last = Date.now();
  try {
    const from = dayId(Date.now() - 400 * 864e5); // gut ein Jahr für die Statistik
    const r = await api('GET', `/api/steps?from=${from}`);
    cache = { connected: !!r.connected, days: Array.isArray(r.days) ? r.days : [] };
    localStorage.setItem(LS, JSON.stringify(cache));
  } catch { /* offline */ }
  return cache;
}

export function openSteps() {
  if (!loggedIn()) return toast('Schritte brauchen die Gruppen-Anmeldung.');
  const o = overlay('', 'steps-view');
  let creds = null;
  const copyBtn = (v, l) => `<button class="btn ghost sm" data-copy="${esc(v)}">${l}</button>`;
  const draw = () => {
    const today = stepsOn();
    o.innerHTML = `<div class="panel-head"><button class="icon-btn" data-close>${icon('x')}</button><div class="panel-title">Schritte (Apple Health)</div><span style="width:40px"></span></div>
      <div class="panel-body">
        ${cache.connected ? `<section class="card st-card ok"><div class="st-ic">${icon('check')}</div><b>${today != null ? `${num(today, 0)} Schritte heute` : 'Verbunden – noch keine Schritte von heute'}</b>
          <p>${today != null && stepsUpdated() ? `Stand ${new Date(stepsUpdated()).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ` : ''}${stepsAvg() ? `Ø ${num(stepsAvg(), 0)} pro Tag (letzte 7 Tage)` : 'Sobald der Kurzbefehl läuft, erscheinen hier deine Schritte.'}</p>
          <button class="btn primary block" data-run>${icon('sync', 'xs')} Jetzt aktualisieren</button></section>` : ''}
        <section class="card">
          <div class="card-title">So richtest du es ein (einmalig, ca. 3 Minuten)</div>
          <ol class="st-steps">
            <li>${creds ? 'Schlüssel erzeugt – unten kopieren.' : `<button class="btn primary sm" data-key>${cache.connected ? 'Neuen Schlüssel erzeugen' : 'Schlüssel erzeugen'}</button>`}</li>
            ${creds ? `<li>Adresse:<div class="st-copy"><code>${esc(creds.url)}</code>${copyBtn(creds.url, 'Kopieren')}</div></li>
            <li>Schlüssel:<div class="st-copy"><code>Bearer ${esc(creds.key)}</code>${copyBtn(`Bearer ${creds.key}`, 'Kopieren')}</div><small class="muted">Der Schlüssel kann nur Schritte melden und wird nur jetzt angezeigt.</small></li>` : ''}
            <li>Öffne die App <b>Kurzbefehle</b>, unten den Tab <b>Kurzbefehle</b> (nicht Automation) → <b>+</b>. Oben auf den Namen tippen → <b>Umbenennen</b> → genau <b>„${SHORTCUT_NAME}“</b>. Automationen haben keinen Namen – deshalb braucht es diesen eigenen Kurzbefehl.</li>
            <li>Aktion <b>„Health-Samples suchen“</b>: Typ <b>Schritte</b>, Startdatum <b>ist heute</b>, darunter <b>Gruppieren nach: Tag</b>. Das ist wichtig, wenn du iPhone und Apple Watch hast: sonst werden die Schritte beider Geräte addiert.</li>
            <li>Aktion <b>„Statistiken berechnen“</b> → <b>Summe</b>.</li>
            <li>Aktion <b>„Inhalte von URL abrufen“</b>: Adresse von oben einfügen, Methode <b>POST</b>, Header <b>Authorization</b> = Schlüssel von oben, Hauptteil <b>JSON</b> mit Feld <b>steps</b> = <i>Statistiken</i>.</li>
            <li><b>Automatisch über den Tag:</b> Tab <b>Automation</b> → <b>+</b> → <b>Tageszeit</b> → <b>Sofort ausführen</b> → einzige Aktion <b>„Kurzbefehl ausführen“ → ${SHORTCUT_NAME}</b>. Das für mehrere Uhrzeiten anlegen, z. B. <b>10, 13, 16, 19, 22 Uhr und 23:55</b>. Jede Meldung ersetzt die vorherige des Tages – es wird nichts doppelt gezählt.</li>
            <li><b>Schon eine Automation mit den Aktionen?</b> Lege den Kurzbefehl wie oben an, öffne dann die Automation, lösche dort die drei Aktionen und füge stattdessen „Kurzbefehl ausführen“ → ${SHORTCUT_NAME} ein.</li>
            <li>Fertig. Zum Testen den Kurzbefehl einmal antippen – hier erscheinen dann die Schritte. Vergleiche die Zahl mit der Health-App: ist sie deutlich höher, fehlt „Gruppieren nach: Tag“.</li>
          </ol>
        </section>
        <p class="footnote">Schritte fließen in deinen Kalorienverbrauch ein. Sie sind privat und werden nicht mit deiner Gruppe geteilt. Auf Android geht dasselbe mit einer Automatisierungs-App, die eine Web-Anfrage senden kann.</p>
        ${cache.connected ? '<button class="btn ghost block danger" data-off>Verbindung trennen</button>' : ''}
      </div>`;
  };
  draw();
  refreshSteps(true).then(() => { if (o.isConnected) draw(); });
  o.addEventListener('click', async (e) => {
    const b = (s) => e.target.closest(s);
    if (b('[data-close]')) return o.close();
    if (b('[data-run]')) { o.close(); return runStepsShortcut(); }
    if (b('[data-copy]')) { try { await navigator.clipboard.writeText(b('[data-copy]').dataset.copy); toast('Kopiert'); } catch { toast(b('[data-copy]').dataset.copy, 6000); } return; }
    if (b('[data-key]')) {
      if (cache.connected && !(await confirmDialog('Neuen Schlüssel erzeugen? Der alte Kurzbefehl funktioniert danach nicht mehr.', 'Erzeugen'))) return;
      try { creds = await api('POST', '/api/steps/key'); cache.connected = true; draw(); } catch (x) { toast(x.message); }
      return;
    }
    if (b('[data-off]')) {
      if (!(await confirmDialog('Schritte-Verbindung trennen? Der Kurzbefehl kann danach nichts mehr melden.', 'Trennen', true))) return;
      try { await api('DELETE', '/api/steps/key'); cache.connected = false; localStorage.setItem(LS, JSON.stringify(cache)); draw(); } catch (x) { toast(x.message); }
    }
  });
}
