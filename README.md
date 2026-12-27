# AccountAI — Expedientes fiscales

Web app for accountants to keep client files: company data, portal credentials (DGII, TSS, SISALRIL, SIRLA, IDOPPRIL, ERP, Libro de Ventas, DGII code card), and contract/storefront/proposal images.

Stack: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, SQLite (`node:sqlite`, Node 24+), Vitest, Playwright, Docker.

## Run locally

```bash
cp .env.example .env.local   # edit values
npm install
npm run dev                  # http://localhost:3000
```

`.env.local` for development:

| Variable                                                           | Purpose                                                                                                    |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `APP_USER`, `APP_PASSWORD`, `APP_USER_NAME`                        | First administrator, created only when the users table is empty (password ≥ 10 chars recommended)          |
| `DATA_ENCRYPTION_KEY`                                              | 32+ character secret. Encrypts credentials and uploaded files. **Losing it makes the data unrecoverable.** |
| `COOKIE_SECURE`                                                    | `true` when served over HTTPS                                                                              |
| `TRUSTED_PROXY_HOPS`                                               | Reverse proxies in front of the app (default `1`). The client IP for login throttling is read that many entries from the end of `X-Forwarded-For`; `0` ignores the header |
| `SEED_DEMO_DATA`                                                   | `true` loads the COMERCIAL LAS PALMAS, S.R.L. sample client; use `false` in production                              |
| `ACCOUNTAI_DATA_DIR`                                                 | Data folder (default `./data`)                                                                             |
| `CARD_EXTRACTION_API_KEY`, `CARD_EXTRACTION_BASE_URL`, `CARD_EXTRACTION_ENABLED`, `CARD_EXTRACTION_MODEL`, `CARD_EXTRACTION_FALLBACK_*` | Card reader (on in Render; see Optional card reader)                                          |

## Scripts

| Command                                                 | What it does                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------------- |
| `npm test`                                              | Unit and API tests (Vitest)                                                |
| `npm run test:e2e`                                      | Browser tests (Playwright; run `npm run build` first)                      |
| `npm run lint` / `npm run typecheck` / `npm run format` | ESLint, `tsc`, Prettier                                                    |
| `npm run backup`                                        | Consistent copy of the database and uploads into `data/backups` (keeps 14) |

## Docker

```bash
cp .env.example .env         # edit values
docker compose up -d --build # http://localhost:3000 (bound to 127.0.0.1 by default)
```

HTTPS with automatic certificates (set `DOMAIN` in `.env`, ports 80/443 open, `WEB_BIND=127.0.0.1`):

```bash
docker compose --profile https up -d --build
```

Backup and restore:

```bash
docker compose exec web node scripts/backup.mjs
docker compose cp web:/app/data/backups ./backups        # copy off the host
# restore: stop the stack, replace accountai.db and uploads/ inside the volume, start again
```

Back up `DATA_ENCRYPTION_KEY` separately; the backups are useless without it.

## Digital certificate file

Each client can hold one PKCS#12 certificate (`.p12` or `.pfx`, up to 1 MB) in the Certificado Digital card of the Accesos tab. The server checks the extension, type, size and the PKCS#12 signature but never opens or tests the certificate. The file is encrypted at rest, is never previewed and is served only as a download. Only users with the "view credentials" permission can see or download it, uploading or replacing it also needs "manage files", and deleting it needs "delete files". Uploads, downloads and deletions are written to the audit log. Real certificates must never be committed: `*.p12` and `*.pfx` are in `.gitignore`.

## Monthly compliance

The Cumplimiento page (`/compliance`) and the CUMPLIMIENTO tab of each client track three monthly obligations: DGII (one "declarado" item), TSS and INFOTEP. A period is the month being reported (`YYYY-MM`) and its due dates fall in the following month, so the board opens on the previous month. A cell is pending, sent (with date, who marked it, optional reference and note) or not applicable; overdue is derived from the due date and never stored. Every active client starts pending in every period, and accountants mark "no aplica" by hand.

- Due days live only in `src/lib/complianceConfig.ts` (DGII 20, TSS 3, INFOTEP 3). The INFOTEP day is a placeholder equal to TSS and has not been confirmed. Due dates are literal: weekends and holidays are not adjusted.
- "Today" is the date in `America/Santo_Domingo`, so a cell turns overdue at local midnight, not at UTC midnight.
- Anyone who can see a client can read its compliance; marking a cell or logging a send needs the existing "edit clients" permission. Inactive clients leave the board and cannot be edited, but their history stays readable.
- "Enviar resumen" builds a status message on the server from status data only (never credentials, RNC, references or notes) and offers `wa.me` and `mailto:` links from the client's phones and emails. Nothing is sent by the server: the accountant presses send. `compliance.send` in the audit log records that the accountant opened a link, not that the client received the message.
- Updates are written to the audit log as `compliance.update` with the period, obligation and status change, never the note or reference.

## Portals

All portal links live in `src/lib/portals.ts` (name, https URL, group). The Portales page, the dashboard card and the open-portal links read from that list, so a link is changed in one place. Links must be https and must not contain one-time login parameters.

## RNC lookup (DGII padron)

Typing or pasting an RNC or cédula in a new client fills the razón social and the activity from the public DGII taxpayer file. The id is cleaned (dashes, spaces and letters are removed) and must then have exactly 9 digits (company) or 11 (cédula). No check digit rule is applied: the real file contains taxpayers that fail the modulo 11 rule, such as the Procuraduría General de la República.

- Source: `https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip`, a daily zip of about 23 MB with one pipe separated, latin1 text file of about 794,000 rows. The URL and all limits live in `src/lib/padron/padronConfig.ts`. DGII is only called from the server and the browser never contacts it.
- Storage: a private SQLite file per import in `<data dir>/padron/`, outside `accountai.db` and `uploads/`, so backups do not carry it. With the persistent disk it survives restarts; without it the file is imported again after each start.
- Refresh: the first lookup after a start returns "not available yet" and starts the import in the background; lookups never wait for it. A copy is fresh for 24 hours, then the next lookup revalidates it with the saved ETag and only downloads when DGII changed the file. A failed attempt waits 15 minutes and the previous copy keeps serving. A new copy replaces the old one atomically after it passes the checks (at least 100,000 rows and fewer than 5% skipped lines).
- Measured on the real file (Windows development machine): 793,985 rows kept and 45 lines skipped, about 55 seconds, about 39 MB of extra resident memory, a 69 MB database, a longest event loop pause of 179 ms and about 0.04 ms per lookup. The import runs in batches of 2,000 rows and yields between them. On the 0.5 CPU Starter instance expect it to take longer, still in the background.
- Disk: the 5 GB disk in `render.yaml` holds the database, the uploads and two padron copies during a swap (about 70 MB each) with plenty of room.
- Access: any signed in user may look up an exact id, limited to 30 lookups per minute per user. Only the id, name, activity and estado leave the server, and lookups are written to the audit log with a masked id.
- Zip reading uses `yauzl` 3.4.0 (MIT, pinned exact). `npm audit` reports advisories for `next`, `eslint-config-next` and their dependencies that were there before; none come from `yauzl`.

## Admin access types

Administrators manage the access types shown as cards in Accesos y portales at `/admin/access-types` (link in `/admin`). Create a type with a name, optional https portal URL and a list of fields (mark a field as secret to mask it). Custom values are stored in the encrypted credentials. Built-in types (including UAF) can be edited, but each change asks for confirmation first; the server issues a short-lived token after showing the old and new values, and only catalog definitions can be changed, never the typed storage of built-ins.

## DGII card codes

The Códigos numerados panel in Accesos y portales shows the card photo next to the serial and the 40 numbered codes. Saved codes are copied with one click each. They live only in the encrypted credentials, never in the plain data, the audit log or any log. Users without the "view credentials" permission cannot see or download the card photo.

- Enter codes by typing (the cursor moves on after 5 digits and Enter moves between fields) or by pasting text into "Pegar texto". The parser accepts `1.08940`, `1. 08940`, `1:08940`, `1) 08940`, `1-08940` and `1=08940`, one per line or all on one line, in any column order, plus an optional `Serial No. 0000001191458`. It keeps leading zeros, never turns letters into digits, and 40 bare numbers fill 1 to 40 in order.
- A code that is not 5 digits is flagged and needs an explicit "Es correcto" before saving. Only digits, 3 to 8 per code, are accepted.
- The photo of the card is read automatically only if the optional reader below is enabled.

## Optional card reader (any OpenAI-compatible vision API)

The Códigos numerados panel can read the card photo with a vision model and fill the grid with a draft. It is on in the Render blueprint (and off in `.env.example`); the accountant always reviews the draft against the photo before saving; typing and pasting the codes always work without it.

- Settings, only through the environment: `CARD_EXTRACTION_ENABLED` (must be exactly `true`), `CARD_EXTRACTION_API_KEY` (`GROQ_API_KEY` still works as a fallback), `CARD_EXTRACTION_BASE_URL` (an https URL of any OpenAI-compatible `/chat/completions` API, or http on localhost; default `https://api.groq.com/openai/v1`) and `CARD_EXTRACTION_MODEL` (default `qwen/qwen3.8-27b`). No vendor SDK is used, only `fetch`. Backup provider: `CARD_EXTRACTION_FALLBACK_API_KEY`, `CARD_EXTRACTION_FALLBACK_BASE_URL` and `CARD_EXTRACTION_FALLBACK_MODEL` (all three required, or the backup is ignored). If the main provider fails for any reason, the same photo is sent once to the backup; if both fail the main error is shown. It does not enable the reader by itself. Main provider in production: OpenRouter, `https://openrouter.ai/api/v1`, `google/gemini-2.5-flash` (37 of 37 checked codes in 3 s on the sample photo, 2026-11-05). Example for NVIDIA: base URL `https://integrate.api.nvidia.com/v1`, model `meta/llama-3.2-90b-vision-instruct`. In Render the blueprint turns the reader on (`CARD_EXTRACTION_ENABLED=true`, OpenRouter `google/gemini-2.5-flash` as main, NVIDIA `meta/llama-3.2-90b-vision-instruct` as backup); only the two keys are pasted in the Render dashboard (`CARD_EXTRACTION_API_KEY`, `CARD_EXTRACTION_FALLBACK_API_KEY`). Until the main key is set the button is simply hidden. Never commit a key: a test scans the repository for one.
- Privacy: each reading sends the photo of the client's credential card to the configured provider and receives the codes back. Nothing about the image, the reply or the codes is logged or stored beyond the codes the accountant saves. Make sure the firm accepts the provider's data terms before turning it on.
- It reads once. After codes are saved the button changes to "Volver a leer tarjeta", which asks for confirmation and still only produces a draft.
- Limits: 5 readings per user per hour, one at a time per client, images up to 4 MB, 60 second timeout.
- On a cropped, stained sample photo `meta/llama-3.2-90b-vision-instruct` (NVIDIA) read 35 of 37 checked codes exactly in about 34 s (2026-11-05); not a substitute for the gate below. On the single sample photo `qwen/qwen3.8-27b` read all 40 codes exactly and missed one zero of the 13 digit serial, so the serial is always marked to verify. Tesseract reached 9 of 40 on the same photo and was not used.

Accuracy gate before turning it on in production: collect at least 20 real card photos with their correct codes in a JSON file (`{ "photo.png": { "serial": "...", "codes": { "1": "...", "40": "..." } } }`) with the key set in your shell environment and run

```
npx tsx scripts/measure-card-extraction.ts --photos ./fotos --truth ./verdad.json
```

The script prints, per photo, only how many codes were exact and the indexes of the misses (never values). Turn the flag on only if at least 90% of at least 20 photos reach 38 of 40 exact codes. If the bar is not reached it stays off. Record the date, the number of photos and the result here when you run it. Rotate any key that was ever pasted into a chat or a ticket.

## Backup and restore

Only administrators can back up and restore, from the Respaldo section of the admin screen. Both actions ask for the administrator's own password again, and a restore also asks to type RESTAURAR.

What an archive holds: one `accountai-backup-YYYYMMDD-HHMMSS.zip` (or `.aibk` when a passphrase is used) with `accountai.db` (a consistent snapshot, sessions removed), every file of `uploads/` exactly as stored on disk, and `manifest.json` with the sizes, sha256 of each entry, row counts and a key check. It never holds the padron cache, sessions, `.env` values, `DATA_ENCRYPTION_KEY` or the Groq key.

What protects it: client credentials, card codes and uploaded files are encrypted with `DATA_ENCRYPTION_KEY`, so an archive is useless to the server it is restored on unless that server has the same key. Names, RNC, emails, phones and user emails are readable inside the database file, so tick the passphrase option (on by default) when the archive leaves the server. The passphrase seals the whole file with scrypt and AES-256-GCM in 1 MiB chunks. A lost passphrase cannot be recovered. Because an archive carries a key check, someone holding it can try to guess the key offline, so use a long random `DATA_ENCRYPTION_KEY` (at least 32 characters, for example `openssl rand -base64 48`).

How a restore works: it replaces ALL current data and is all or nothing. The file is uploaded in 4 MiB chunks, validated on the server (structure, every hash, the database objects and integrity, the same encryption key, every client readable, at least one active administrator) and only then applied. The current database and uploads are moved, with renames, to `<data dir>/safety/pre-import-<UTC time>/` (the two newest are kept), the new data is put in place and checked, and while this runs every request that needs the database answers 503. If anything fails, the previous state is put back. A marker file lets the next start finish a rollback after a crash. Every session is revoked, so everyone signs in again against the restored users. If the importing administrator is not an active admin in the archive, the screen says so and asks for an explicit confirmation.

Moving to a new server:

1. Create the new service with the SAME `DATA_ENCRYPTION_KEY`, `SEED_DEMO_DATA=false` and `APP_USER`/`APP_PASSWORD` for a first administrator.
2. Sign in, open Respaldo, choose the archive (and type its passphrase if it has one) and validate.
3. Check the summary, type RESTAURAR and your password, and restore.
4. Sign in again with one of the accounts that came in the archive. `APP_PASSWORD` is not part of the backup and is not needed afterwards.

Carry only these secrets between servers: `DATA_ENCRYPTION_KEY` and the passphrase, if used.

Going back by hand: the previous state of the last two restores is in `<data dir>/safety/`. Stop the service, move `accountai.db` (and any `-wal`/`-shm`) and `uploads/` from that folder over the live ones, and start it again.

Limits and disk: archives up to 1 GiB. An export needs about 1.1 times the data size plus 16 MiB free and an import about 2.2 times the archive size; the app checks first and says how many MB are missing. The archive is built in a temporary file and streamed in both directions, so memory does not grow with its size (a test writes 120 MB of uploads with under 100 MB of growth).

`npm run backup` is unchanged: it is a shell tool that writes a directory under `<data dir>/backups/`, its output cannot be imported through the screen, and its pruning only manages that folder.

Checked locally: a 9 MB archive sent in several 4 MiB chunks through `next start` with the proxy file in place arrives intact and validates (Next buffers a request body behind a proxy up to 10 MB, so chunks stay below that). Still to check on the paid Render service before relying on it: request and response size and time limits for a 4 MiB upload and a download of several hundred MB, one instance during a deploy with the disk, the time `VACUUM INTO` and the integrity check block the event loop on a real database against the 5 second health check, and a download of about 500 MB in Chrome, Firefox and a phone browser.

## PDF export

"Exportar PDF Ficha" in the **Datos de la empresa** tab downloads an A4 sheet of the saved client, generated on the server with `pdf-lib` (pure JavaScript, no native binaries, standard Helvetica and Courier fonts, so characters outside WinAnsi print as `?`).

- Route: `GET /api/clients/<id>/pdf`, with `?accesos=1` to include the access section. Any other value of `accesos` is a `400`.
- Requires a session. A client that is missing or not assigned to the user answers the same `404`.
- The default PDF contains the company name, RNC, status, activity, local administration, address, branches, phones, emails, website, the representative's cedula and the partners. It never reads or prints credentials.
- The access section needs the `viewCredentials` permission (otherwise `403`). It lists the text accesses: DGII, TSS with its secret questions, SISALRIL, SIRLA, IDOPPRIL, MIPyME, ERP, Libro de Ventas, the certificate password, Facturador, the DGII card user and password, and custom access types. The page footer repeats a "CONFIDENCIAL" band and the file name ends in `-con-accesos`.
- It never includes the card matrix, the numbered card codes, the card serial, or the name or content of the `.p12` certificate file.
- Every successful export writes a `client.export_pdf` audit entry with the user and `accesos=si` or `accesos=no`, never the data. The entry is written before the file is delivered, so a failed audit write means no file.
- The responses carry `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. The PDF reflects the saved data, not unsaved edits in the form.
- Residual risk: a PDF with access is a plain, unencrypted file outside the app's control (downloads folder, device backups, chats). It cannot be revoked once downloaded, so keep "Incluir accesos" for cases that need it.

## Security model

- Credentials and attachments are encrypted at rest with AES-256-GCM (key derived from `DATA_ENCRYPTION_KEY`).
- The client list never contains credentials; they are loaded per client, on demand, and each read is written to the audit log.
- Per-user accounts (scrypt password hashes), random session tokens stored hashed, expiring sessions (12 h, or 30 days with "Recordar sesión"), logout revokes the session.
- Login throttling: 5 failures per user+IP and 20 per IP lock for 15 minutes (in memory, resets on restart).
- State-changing requests are rejected when the `Origin` header does not match the host.
- Uploads accept JPG, PNG and PDF up to 25 MB and check the file signature.
- Admins manage staff in `/admin`: create, edit, deactivate (ends sessions at once), reset passwords (temporary password, change forced on next login), log a user out everywhere, and read the audit log.
- Access is chosen per user by the admin: all clients or an assigned list, and toggles for create, edit, delete, view credentials, manage files (upload, replace, rename) and delete files (remove attachments and the certificate, off by default; existing accountants lose it until an admin enables it). Users without access get "not found" for other clients, and without the credentials permission they never receive credentials or matrices.
- The last active administrator cannot be removed, and an admin cannot deactivate or demote themselves.
- Behind a proxy, make sure it sets `X-Forwarded-For`; the bundled Caddy config does.

## Not covered

- Password reset by email (admins recreate users; users can change their own password from the menu).
- Multi-instance deployments: SQLite and in-memory throttling assume one container.

## Deploy on Render

1. Push this repo to GitHub and in Render choose **New > Blueprint**, pointing at the repo (`render.yaml`).
2. Fill the secret variables Render asks for: `APP_USER`, `APP_PASSWORD`, `APP_USER_NAME`, `DATA_ENCRYPTION_KEY` (48+ random characters).
3. The blueprint uses a paid plan with a 5 GB persistent disk at `/app/data` (upgrade the plan in the Render dashboard first). Without the disk, data is lost on every deploy. Keep a single instance: a service with a disk cannot be scaled out and deploys are not zero downtime. The image starts as root only to make sure the app user can write to the mounted disk, then drops privileges.
4. `SEED_DEMO_DATA` is `false`; set it to `true` only for a throwaway demo, never with real data.
5. `ACCOUNTAI_REQUIRE_PERSISTENT_DISK=true` makes the app check that `/app/data` is a mounted disk. If it is not (Free plan, or a service not created from the Blueprint), the server logs an error at startup and `/admin` shows a red banner: everything entered is erased on the next restart, spin-down or deploy. Attach the disk in **Service > Disks** with mount path `/app/data`.

The reader settings `CARD_EXTRACTION_API_KEY`, `CARD_EXTRACTION_BASE_URL`, `CARD_EXTRACTION_ENABLED` and `CARD_EXTRACTION_MODEL` are optional; the accuracy gate below is recommended and still pending.
