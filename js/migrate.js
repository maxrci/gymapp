// Umzug von der alten Adresse (GitHub Pages) auf den eigenen Server – so einfach wie möglich:
// beim Öffnen sichert die alte App alles, zeigt einen Umzugs-Code zum Kopieren und den Link zur neuen App.
// Der Code meldet die neue App ohne Passwort an (1 Tag gültig, bis zu 3 Geräte – auf dem iPhone braucht
// man ihn in Safari und noch einmal in der App vom Home-Bildschirm, weil beide eigenen Speicher haben).

import { overlay, toast, icon } from './ui.js';
import { esc } from './utils.js';
import { loggedIn, syncNow, moveCode, pendingChanges } from './sync.js';
import { state, saveSettings } from './store.js';
import { exportBackup } from './actions.js';

const OLD_HOST = /\.github\.io$/i.test(location.hostname);
const LATER = 'gymlog-move-later'; // nur für diese Sitzung – beim nächsten Öffnen kommt der Umzug wieder

const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* unten */ }
  try { // Fallback für ältere Safari-Versionen
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch { return false; }
};

export function maybeShowMigration() {
  if (!OLD_HOST) return;
  try { if (sessionStorage.getItem(LATER)) return; } catch { /* egal */ }
  const o = overlay(`<div class="panel-body move-panel">
    <div class="move-ic">${icon('home')}</div>
    <h2>Gym zieht um</h2>
    <p>Die App läuft jetzt auf dem eigenen Server eurer Gruppe. <b>Diese alte App wird bald abgeschaltet</b> – zieh bitte jetzt um, das dauert eine Minute. Alle deine Daten kommen mit.</p>
    <div class="move-body"></div>
    <button class="btn ghost block" data-later>Später (beim nächsten Öffnen wieder)</button>
  </div>`, 'move-view');
  const body = o.querySelector('.move-body');
  let mc = null, err = '', busy = false;

  const draw = () => {
    if (!loggedIn()) {
      body.innerHTML = `
        <div class="card move-card"><p>Du bist hier noch nicht beim Gruppen-Server angemeldet – deine Daten liegen nur auf diesem Gerät.</p>
        <ol class="st-steps">
          <li>Hol dir beim Admin deiner Gruppe <b>Benutzername und Passwort</b>.</li>
          <li>Melde dich <b>hier in der alten App</b> an – dann werden deine Daten hochgeladen.</li>
          <li>Danach erscheint hier dein Umzugs-Code.</li>
        </ol>
        <button class="btn primary block lg" data-login>Anmelden</button>
        <button class="btn ghost block" data-backup>${icon('download', 'xs')} Sicherheitshalber Backup-Datei speichern</button></div>`;
      return;
    }
    if (!mc) {
      body.innerHTML = err
        ? `<div class="card err-card"><b>Das hat nicht geklappt</b><p>${esc(err)}</p><button class="btn primary block" data-retry>Nochmal versuchen</button></div>`
        : `<div class="card move-card"><div class="chart-empty">${icon('sync', 'xs')} Sichere deine Daten…</div></div>`;
      return;
    }
    body.innerHTML = `
      <div class="card move-card">
        <div class="move-step"><b>1</b><div><span>Dein Umzugs-Code</span>
          <code class="move-code" data-code>${esc(mc.code)}</code>
          <button class="btn ghost block" data-copy-code>${icon('copy', 'xs')} Code kopieren</button></div></div>
        <div class="move-step"><b>2</b><div><span>Neue App öffnen</span>
          <button class="btn primary block lg" data-open>Neue App öffnen</button>
          <small>Kopiert den Code und öffnet <a href="${esc(mc.login)}" target="_blank" rel="noopener" data-open>${esc(mc.login.replace(/^https?:\/\//, ''))}</a> – du bist dort direkt angemeldet.</small>
          <button class="link-btn sm" data-copy-link>${icon('copy', 'xs')} Link kopieren</button></div></div>
        <div class="move-step"><b>3</b><div><span>Zum Home-Bildschirm</span>
          <small>In Safari unten auf <b>Teilen</b> → <b>„Zum Home-Bildschirm“</b>. Öffne dann „Gym“ vom Home-Bildschirm. Fragt die App nach der Anmeldung, tippe auf <b>„Einfügen“</b> – der Code ist schon kopiert.</small></div></div>
        <div class="move-step"><b>4</b><div><span>Alte App löschen</span>
          <small>Wenn deine Workouts in der neuen App da sind, diese alte App vom Home-Bildschirm löschen.</small></div></div>
      </div>
      <p class="footnote">Der Code gilt 24 Stunden und für bis zu 3 Geräte. Er ersetzt dein Passwort – gib ihn nicht weiter. Bei jedem Öffnen der alten App gibt es einen neuen.</p>`;
  };

  const prepare = async () => {
    if (!loggedIn() || busy) return;
    busy = true; err = ''; mc = null; draw();
    try {
      // erst alles hochladen, bis nichts mehr offen ist – sonst fehlen in der neuen App Daten
      for (let i = 0; i < 5 && (i === 0 || pendingChanges() > 0); i++) await syncNow();
      if (pendingChanges() > 0) throw new Error('Noch nicht alles gesichert – bitte mit Internet nochmal versuchen.');
      mc = await moveCode();
    } catch (e) {
      err = e.message === 'Failed to fetch' ? 'Keine Verbindung zum Server – bitte mit Internet nochmal versuchen.' : e.message;
    }
    busy = false; draw();
  };

  draw();
  prepare();
  o.addEventListener('click', async (e) => {
    const t = (s) => e.target.closest(s);
    if (t('[data-later]')) { try { sessionStorage.setItem(LATER, '1'); } catch { /* egal */ } return o.close(); }
    if (t('[data-login]')) { o.close(); location.hash = '#/login'; return; }
    if (t('[data-backup]')) return exportBackup();
    if (t('[data-retry]')) return prepare();
    if (!mc) return;
    if (t('[data-copy-code]') || t('[data-code]')) { toast(await copy(mc.code) ? 'Code kopiert' : 'Kopieren ging nicht – Code bitte markieren und kopieren'); return; }
    if (t('[data-copy-link]')) { toast(await copy(mc.login) ? 'Link kopiert – in Safari einfügen' : 'Kopieren ging nicht'); return; }
    if (t('[data-open]')) {
      e.preventDefault();
      await copy(mc.code); // für Schritt 3: die App vom Home-Bildschirm fragt nach dem Code
      const w = window.open(mc.link, '_blank');
      if (!w) location.href = mc.link;
    }
  });
}

// Neue App direkt nach dem Umzug: kein Onboarding, kurze Bestätigung sobald die Daten da sind
export function justMoved() {
  try { return sessionStorage.getItem('gymlog-moved') === '1'; } catch { return false; }
}
export function welcomeMoved() {
  if (!justMoved()) return;
  try { sessionStorage.removeItem('gymlog-moved'); } catch { /* egal */ }
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  syncNow().then(async () => { if (!state.settings.onboarded) await saveSettings({ onboarded: 1 }); })
    .then(() => toast(standalone ? 'Umzug geschafft – deine Daten sind da. Die alte App kannst du jetzt löschen.' : 'Umzug geschafft! Jetzt Teilen → „Zum Home-Bildschirm“ und Gym von dort öffnen.', 7000)).catch(() => {});
}
