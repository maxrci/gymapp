// Verwaltung über die Kommandozeile
//   node server/cli.js admin "Name" [benutzer] [passwort]   Admin anlegen
//   node server/cli.js add "Name" [benutzer] [passwort]     Mitglied anlegen
//   node server/cli.js passwd <benutzer> [passwort]         Passwort neu setzen
//   node server/cli.js users                                alle Nutzer anzeigen
//   node server/cli.js backup [Datei]                       Datenbank-Sicherung schreiben
//   node server/cli.js garmin <benutzer> on|off              Garmin für ein Konto freischalten
//   node server/cli.js umzug                                 wer nutzt noch die alte App (GitHub Pages)?
//   node server/cli.js tickets [status|all] [--json]        Tickets anzeigen (Standard: offen + in Arbeit)
//   node server/cli.js ticket <id>                          ein Ticket mit Kommentaren
//   node server/cli.js ticket-status <id> <status>          open | progress | done | rejected
//   node server/cli.js ticket-comment <id> "Text"           Kommentar als Admin schreiben
// Ohne Passwort wird ein gut lesbares Zufallspasswort erzeugt (z. B. „kraft-tiger-4827“).

import { config } from './server.js';
import { defaultGroupId, adminAddMember } from './groups.js';
import { openDb } from './db.js';
import { newId, normUser, hashPassword, newPassword, createInvite, INVITE_DAYS } from './auth.js';

const cfg = config();
const D = openDb(cfg.dataDir);
const [cmd, ...args] = process.argv.slice(2);
const server = (cfg.publicUrl || 'https://DEINE-SERVER-ADRESSE').replace(/\/$/, '');
const app = (cfg.appUrl || server).replace(/\/$/, '');

function printAccess(user, username, password) {
  const link = cfg.privateApp ? `${server}/login?${new URLSearchParams({ user: username })}` : `${app}/#/login?${new URLSearchParams({ ...(app !== server ? { server } : {}), user: username })}`;
  console.log(`\nName:          ${user.name}${user.role === 'admin' ? ' (Admin)' : ''}`);
  console.log(`Benutzername:  ${username}`);
  console.log(`Passwort:      ${password}`);
  console.log(`Server:        ${server}`);
  console.log(`App-Link:      ${link}\n`);
  if (!cfg.publicUrl) console.log('Tipp: PUBLIC_URL in /etc/gym.env setzen, dann stimmt der Link.\n');
  warnUrl();
}
// Häufiger Fehler: Freischalt-Link von Tailscale statt der eigentlichen .ts.net-Adresse
function warnUrl() {
  if (/login\.tailscale\.com/i.test(cfg.publicUrl)) {
    console.log('ACHTUNG: PUBLIC_URL ist der Tailscale-Link zum Freischalten von Funnel, nicht die Server-Adresse.');
    console.log('  1. Den Link im Browser öffnen und Funnel erlauben');
    console.log('  2. sudo tailscale funnel --bg 8080   und dann   tailscale funnel status');
    console.log('  3. Die https://…ts.net-Adresse in /etc/gym.env als PUBLIC_URL eintragen, sudo systemctl restart gym\n');
  }
}
const die = (m) => { console.error(m); D.close(); process.exit(1); };
const findUser = (u) => D.get('SELECT * FROM users WHERE username = ?', normUser(u)) || D.get('SELECT * FROM users WHERE lower(name) = lower(?)', u) || die(`Kein Nutzer „${u}“ gefunden.`);
// Ticket per ID oder eindeutigem ID-Anfang finden
const findTicket = (id) => {
  if (!id) die('Ticket-ID fehlt (siehe: tickets).');
  const t = D.get('SELECT * FROM tickets WHERE id = ?', id);
  if (t) return t;
  const m = D.all('SELECT * FROM tickets WHERE id LIKE ?', `${id.replace(/[%_]/g, '')}%`);
  if (m.length === 1) return m[0];
  return die(m.length ? `ID „${id}“ ist nicht eindeutig.` : `Kein Ticket „${id}“ gefunden.`);
};

switch (cmd) {
  case 'admin':
  case 'add': {
    const [name, uname, pw] = args;
    if (!name) die('Name fehlt, z. B.: node server/cli.js admin "Max" max');
    const username = normUser(uname || name);
    if (username.length < 2) die('Benutzername zu kurz.');
    if (D.get('SELECT 1 FROM users WHERE username = ?', username)) die(`Benutzername „${username}“ ist schon vergeben.`);
    const password = pw || newPassword();
    if (password.length < 6) die('Passwort zu kurz (mind. 6 Zeichen).');
    const user = { id: newId(), name, role: cmd === 'admin' ? 'admin' : 'member' };
    D.run('INSERT INTO users (id, name, role, created, username, pw_hash) VALUES (?, ?, ?, ?, ?, ?)', user.id, user.name, user.role, Date.now(), username, hashPassword(password));
    // in die erste Gruppe des Servers aufnehmen (gibt es noch keine, entsteht sie beim nächsten Serverstart)
    const gid = defaultGroupId(D);
    if (gid) adminAddMember(D, gid, user.id);
    printAccess(user, username, password);
    break;
  }
  case 'passwd': {
    const [uname, pw] = args;
    if (!uname) die('Benutzername fehlt, z. B.: node server/cli.js passwd lisa');
    const u = findUser(uname);
    const username = u.username || normUser(u.name);
    const password = pw || newPassword();
    if (password.length < 6) die('Passwort zu kurz (mind. 6 Zeichen).');
    D.run('UPDATE users SET pw_hash = ?, username = ? WHERE id = ?', hashPassword(password), username, u.id);
    printAccess(u, username, password);
    break;
  }
  case 'key': { // alter Weg: Einmal-Schlüssel (funktioniert weiterhin)
    const u = findUser(args.join(' '));
    const inv = createInvite(D, u.id);
    console.log(`\nSchlüssel für ${u.name}: ${inv.code} (einmal gültig, ${INVITE_DAYS} Tage)\n${server}/#/join/${inv.code}\n`);
    break;
  }
  case 'countfrom': { // EP zählen erst ab Datum (ältere Workouts nur privat), z. B. countfrom max 2026-11-19
    const [uname, day] = args;
    if (!uname || !day) die('Aufruf: node server/cli.js countfrom BENUTZERNAME JJJJ-MM-TT   (0 = alles)');
    const u = findUser(uname);
    const t = day === '0' ? 0 : new Date(`${day}T00:00:00`).getTime();
    if (day !== '0' && !Number.isFinite(t)) die('Datum bitte als JJJJ-MM-TT angeben.');
    D.run('UPDATE users SET count_from = ? WHERE id = ?', t, u.id);
    console.log(t ? `EP für ${u.name} zählen ab ${new Date(t).toLocaleDateString('de-DE')}. Ältere Workouts bleiben privat sichtbar.` : `EP für ${u.name}: alle in der App getrackten Workouts zählen.`);
    break;
  }
  case 'users': {
    const rows = D.all(`SELECT u.name, u.username, u.role, u.disabled, u.pw_hash IS NOT NULL AS pw, (SELECT COUNT(*) FROM devices d WHERE d.user_id = u.id) AS devices,
      (SELECT COUNT(*) FROM items i WHERE i.user_id = u.id AND i.kind = 'workout' AND i.deleted = 0) AS workouts FROM users u ORDER BY u.created`);
    if (!rows.length) console.log('Noch keine Nutzer.');
    for (const r of rows) console.log(`${r.name.padEnd(20)} ${(r.username || '–').padEnd(16)} ${r.role.padEnd(7)} ${String(r.devices).padStart(2)} Geräte  ${String(r.workouts).padStart(5)} Workouts${r.pw ? '' : '  (kein Passwort)'}${r.disabled ? '  (gesperrt)' : ''}`);
    break;
  }
  case 'backup': {
    const file = args[0] || `gymlog-backup-${new Date().toISOString().slice(0, 10)}.db`;
    D.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    console.log(`Sicherung geschrieben: ${file}`);
    break;
  }
  case 'garmin': { // Garmin für ein Konto freischalten: garmin luca on|off
    const [uname, onoff] = args;
    if (!uname || !['on', 'off'].includes(onoff)) die('Aufruf: node server/cli.js garmin BENUTZERNAME on|off');
    const u = findUser(uname);
    D.run('UPDATE users SET garmin = ? WHERE id = ?', onoff === 'on' ? 1 : 0, u.id);
    if (onoff === 'off') D.run('DELETE FROM garmin WHERE user_id = ?', u.id);
    console.log(`Garmin für ${u.name}: ${onoff === 'on' ? 'freigeschaltet' : 'aus'}`);
    break;
  }
  case 'umzug': { // wer nutzt noch die alte App (GitHub Pages)?
    const rows = D.all(`SELECT u.name, u.username, d.name AS dev, d.old_app, d.last_seen FROM devices d JOIN users u ON u.id = d.user_id
      WHERE u.disabled = 0 ORDER BY u.name, d.last_seen DESC`);
    const by = new Map();
    for (const r of rows) { const l = by.get(r.name) || []; l.push(r); by.set(r.name, l); }
    const month = Date.now() - 30 * 864e5;
    let n = 0;
    for (const [name, l] of by) {
      const old = l.filter((r) => r.old_app && r.last_seen > month);
      if (!old.length) continue;
      n++;
      const neu = l.some((r) => !r.old_app && r.last_seen > Math.max(...old.map((o) => o.last_seen)) - 7 * 864e5);
      console.log(`${name.padEnd(20)} alte App zuletzt ${new Date(Math.max(...old.map((o) => o.last_seen))).toLocaleDateString('de-DE')}${neu ? '  (neue App auch aktiv)' : '  ← noch nicht umgezogen'}`);
    }
    console.log(n ? `\n${n} Konto/Konten mit alter App in den letzten 30 Tagen.` : 'Niemand nutzt mehr die alte App (letzte 30 Tage).');
    console.log('Hinweis: Erfasst wird das erst seit v3.19 – Geräte, die seitdem nichts abgeglichen haben, fehlen hier.');
    break;
  }
  case 'tickets': { // Tickets lesen, z. B. für Claude: tickets --json  /  tickets all
    const json = args.includes('--json');
    const st = args.find((a) => !a.startsWith('--')) || 'active';
    const where = st === 'all' ? '' : st === 'active' ? "WHERE status IN ('open', 'progress')" : 'WHERE status = ?';
    const rows = D.all(`SELECT t.*, (SELECT COUNT(*) FROM ticket_votes v WHERE v.ticket_id = t.id) AS votes FROM tickets t ${where} ORDER BY votes DESC, created`, ...(where.includes('?') ? [st] : []));
    if (json) {
      const comments = D.all('SELECT ticket_id, author, body, created FROM ticket_comments ORDER BY created');
      console.log(JSON.stringify(rows.map((t) => ({ id: t.id, type: t.type, status: t.status, title: t.title, body: t.body, author: t.author, device: t.device, votes: t.votes,
        created: new Date(t.created).toISOString(), updated: new Date(t.updated).toISOString(),
        comments: comments.filter((c) => c.ticket_id === t.id).map((c) => ({ author: c.author, body: c.body, created: new Date(c.created).toISOString() })) })), null, 2));
      break;
    }
    if (!rows.length) console.log('Keine Tickets.');
    for (const t of rows) console.log(`${t.id}  ${t.type.padEnd(4)}  ${t.status.padEnd(8)}  ${String(t.votes).padStart(2)}▲  ${t.title}  (${t.author}, ${new Date(t.created).toLocaleDateString('de-DE')})`);
    break;
  }
  case 'ticket': {
    const t = findTicket(args[0]);
    console.log(`\n${t.title}\n${'-'.repeat(Math.min(60, t.title.length))}\nID: ${t.id}   Typ: ${t.type}   Status: ${t.status}   von ${t.author}, ${new Date(t.created).toLocaleString('de-DE')}${t.device ? `\nGerät: ${t.device}` : ''}\n\n${t.body || '(kein Text)'}\n`);
    for (const c of D.all('SELECT author, body, created FROM ticket_comments WHERE ticket_id = ? ORDER BY created', t.id)) console.log(`> ${c.author} (${new Date(c.created).toLocaleString('de-DE')}): ${c.body}`);
    break;
  }
  case 'ticket-status': {
    const [id, st] = args;
    if (!['open', 'progress', 'done', 'rejected'].includes(st)) die('Aufruf: ticket-status <id> open|progress|done|rejected');
    const t = findTicket(id);
    D.run('UPDATE tickets SET status = ?, updated = ? WHERE id = ?', st, Date.now(), t.id);
    console.log(`„${t.title}“: ${t.status} → ${st}`);
    break;
  }
  case 'ticket-comment': {
    const [id, ...rest] = args;
    const text = rest.join(' ').trim().slice(0, 2000);
    if (!text) die('Aufruf: ticket-comment <id> "Text"');
    const t = findTicket(id);
    const admin = D.get("SELECT id, name FROM users WHERE role = 'admin' ORDER BY created LIMIT 1") || die('Kein Admin-Konto vorhanden.');
    const now = Date.now();
    D.run('INSERT INTO ticket_comments (id, ticket_id, user_id, author, body, created) VALUES (?, ?, ?, ?, ?, ?)', newId(), t.id, admin.id, admin.name, text, now);
    D.run('UPDATE tickets SET updated = ? WHERE id = ?', now, t.id);
    console.log(`Kommentar zu „${t.title}“ gespeichert (als ${admin.name}).`);
    break;
  }
  default:
    console.log('Befehle:\n  admin "Name" [benutzer] [passwort]\n  add "Name" [benutzer] [passwort]\n  passwd <benutzer> [passwort]\n  users\n  backup [Datei]\n  garmin <benutzer> on|off\n  umzug\n  tickets [open|progress|done|rejected|all] [--json]\n  ticket <id>\n  ticket-status <id> <status>\n  ticket-comment <id> "Text"');
}
D.close();
