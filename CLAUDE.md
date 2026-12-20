# Nicole Organizada

App web personal (una usuaria): tareas por categorías, calendario sincronizado con Google Calendar e iCloud
en los dos sentidos, y apartado Ahorro. Node.js + Express + `node:sqlite`, interfaz en JS sin framework
(FullCalendar para el calendario). Ver README.md.

## Normas

- **Backups:** después de cada cambio en la app, haz commit y `git push` a `origin` (GitHub) sin preguntar.
  Mensajes de commit en español, cortos y descriptivos.
- Nunca subas `data/`, `data-dev/` (base de datos con datos personales y accesos a calendarios), `node_modules/`, `.env`
  ni `.claude/launch.json`.
- Textos de la interfaz en español de España.
- Importes siempre en céntimos (enteros). Fechas de calendario como texto `YYYY-MM-DD` en la zona `TZ`.
- `npm test` debe pasar antes de cada commit.
