# WorkPass 2: core service

Keeps the data and answers the screens. TypeScript that Node 22.18 or newer runs directly: no build step and no packages to
install (SQLite is part of Node).

| File | Job |
| --- | --- |
| `src/db.ts` | Tables and their upgrades |
| `src/cameras.ts` | Recorders, cameras, In/Out doors, counting and check lines |
| `src/staff.ts`, `src/faces.ts` | Staff photos, "Seen by the cameras", self-learning |
| `src/passes.ts` | Everybody who came in or went out: confirm, correct, search, delete |
| `src/reports.ts` | Visits and sums. Pure rules, same results as the first WorkPass |
| `src/settings.ts`, `src/vault.ts` | Settings, PIN, sealed camera passwords |
| `src/import-old.ts` | Copies the data of the first WorkPass; the old data is only read |
| `src/server.ts` | HTTP on this PC only, with a token; changes are pushed through `/api/events` |

Different from before: an entry points to the staff member, not to a name, so renaming someone also renames their past
entries. Every corrected name or direction is kept in a history.

Not imported: the sitting / standing / eating samples and their daily sums. They stay in the old app.

Not built yet: NVR test and "find channels", still pictures, PDF and CSV, backup and restore, camera health, the link to the
vision service, and the Windows app around it. Only that app will be able to open the old saved camera passwords.

```
npm test          # 26 tests, about 2 s
npm run check     # types; needs typescript and @types/node
```
