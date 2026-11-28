---
description: Freigegebene Tickets aus tickets/PLAN.md einzeln umsetzen
argument-hint: "[Ticket-ID] – ohne Angabe: alle mit Freigabe [x]"
---
Setze freigegebene Tickets aus `tickets/PLAN.md` um – **eines nach dem anderen**.

Welche Tickets: $ARGUMENTS (eine ID gilt als Freigabe für genau dieses Ticket; ohne Angabe alle Einträge mit `Freigabe: [x]` und `Status: geplant`).
Setze niemals ein Ticket um, das weder per Argument genannt noch mit [x] freigegeben ist.

Für jedes Ticket:
1. `bash deploy/cli.sh ticket <id>` lesen und den Plan aus `tickets/PLAN.md` prüfen. Hat sich die Lage geändert oder sind Fragen offen: nachfragen statt raten.
2. `bash deploy/cli.sh ticket-status <id> progress`
3. Umsetzen nach Plan und im Stil des bestehenden Codes (keine Fremdbibliotheken, deutsche Texte). Version an den üblichen Stellen erhöhen wie in den letzten Commits (`git log -5`), inkl. `sw.js`, damit die App neu lädt.
4. Prüfen: `node --check` für geänderte JS-Dateien, ggf. Logik kurz mit node testen.
5. Ein Commit pro Ticket (Nachricht im Stil von `git log`, mit Ticket-Titel). **Nicht pushen.**
6. In `tickets/PLAN.md`: `Status: umgesetzt (<Commit-Hash>)`.
7. `bash deploy/cli.sh ticket-status <id> done` und `bash deploy/cli.sh ticket-comment <id> "<1–2 Sätze, was geändert wurde, ab Version X>"`.

Zum Schluss: Zusammenfassung pro Ticket. Wenn Dateien unter `server/` geändert wurden, darauf hinweisen, dass
`sudo systemctl restart gym` nötig ist (nicht selbst ausführen). Frontend-Änderungen sind sofort live, da der Dienst aus diesem Ordner läuft.
