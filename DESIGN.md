# AccountAI — Design System

Source of truth: this file. The palette and type scale below are the starting point inherited from the original product; the AccountAI identity can replace them.

## Colors (Alegra ERP Light Scheme)

| Token | Hex | Use |
| --- | --- | --- |
| `canvas` | `#F8FAFC` | App background (Slate-50) |
| `card` | `#FFFFFF` | Header, panels, dialogs (Crisp White) |
| `surface` | `#F1F5F9` | Inputs, rows, secondary badges (Slate-100) |
| `panel` | `#F8FAFC` | TSS questions box, matrix box |
| `line` | `#E2E8F0` | Dividers and crisp borders (Slate-200) |
| `ink` | `#0F172A` | Primary text (Deep Navy / Slate-900) |
| `ink-soft` | `#334155` | Values inside fields and table cells (Slate-700), so data reads softer than headings |
| `muted` | `#64748B` | Secondary text (Slate-500) |
| `brand` | `#00B39E` | Buttons, active tab, accent bars (Alegra Teal) |
| `brand-light` | `#0D9488` | Tags, links, coordinate labels (Teal-600) |
| `brand-deep` | `#008B7A` | Hover states, "PRINCIPAL" badge |
| `ok` / `okbg` | `#059669` / `#ECFDF5` | Active / loaded badges (Mint soft tint) |
| `warn` | `#D97706` | Pending DGII (Amber-600) |
| `bad` | `#EF4444` | Errors, destructive actions (Red-500) |
| `info` | `#0284C7` | Links and portal hostnames (Sky-600) |

Primary action card background: `#ECFDF5` (Soft Alegra mint tint with `#00B39E` border).

## Typography

Inter for everything, JetBrains Mono for folio numbers, codes and credentials. Inter distinguishes capital I from lowercase l everywhere, and fields and the folio use tabular figures with a slashed zero, so RNC numbers and passwords can be read without guessing. Scale from the pen: 10 (captions, tags), 11 (labels, badges), 12 (field values, buttons), 13 (body, tabs), 14 (card titles), 16 (action titles), 18 (brand), 20 (login title), 22 (client title), 24 (metrics, login brand).

## Spacing and shape

- Base-8 rhythm with the pen's exact values: page padding 32 (16 on mobile), column gap 24, card gap 16, card padding 16×20, field padding 8×12.
- Radius: 4 (badges), 6 (fields, small buttons), 8 (primary buttons, tiles), 10 (cards), 16 (login card).
- Accent bar before every section title: 4×16, radius 2, `brand`.

## Layout

- Desktop (≥1024px) follows the pen: top bar 72px; Accesos columns 820/530; Datos columns 840/510; gallery four columns.
- Below 1024px columns stack, the search moves to its own row, and buttons and inputs keep 44px touch targets.
- Verified at 375px, 768px and 1440px by `e2e/responsive.spec.ts`.

## Weight and surfaces

Hierarchy comes from weight, not from boxes. Titles are 700, tabs and buttons 600, values inside fields 500 in `ink-soft`, labels 500 in `muted`. Panels keep the 1px `line` border with a two layer shadow that is barely visible. Primary buttons carry a one pixel inner highlight, secondary buttons are `card` white so they stand out from `surface` fields.

## Focus, disabled and motion

- Every interactive element shows a 2px `brand` outline with a 2px offset on keyboard focus (`:focus-visible`); fields keep their own ring.
- Disabled buttons and fields drop to 45% opacity with a `not-allowed` cursor.
- Transitions are 150ms and are switched off under `prefers-reduced-motion`.

## Folio

The RNC in the client header is the folio of the file: JetBrains Mono, tabular figures, `surface` fill and a 3px `brand` edge on the left, radius 4. The label "RNC" stays in `muted` before the number.

## Icons and logo

Lucide icons only. The logo mark is a bold `brand` "A" on a dark `ink` tile (42px header, 56px login), rendered as text. The browser tab icon is the same mark as `src/app/icon.svg` (`ink` rounded square, `brand` "N").

## Storage warning banner

Shown at the top of `/admin` only when the server requires a persistent disk and the data directory is not one. Same shape as the page error alert: `role="alert"`, radius 8, `bad` border at 40%, `bad` at 10% tint, 12px text, a `TriangleAlert` icon next to a bold title so the meaning never rests on color alone. It is not dismissible: it disappears once the disk is attached.

## Components

Shared CSS classes live in `src/app/globals.css`: `btn-primary`, `btn-secondary`, `field`, `icon-btn`, `section-bar`, `tag`, `panel`, `label`. `SecretField` renders every credential: masked by default, reveal, copy with a "¡Copiado!" toast, and optional link to the official portal.

## Compliance cells

Each monthly obligation (DGII, TSS, INFOTEP) is one button. State is never carried by color alone: every state has its own Lucide icon and a text label.

| State | Surface | Text and border | Icon | Label |
| --- | --- | --- | --- | --- |
| Enviado | `okbg` | `ok` | `Check` | "Enviado" + sent date `dd/mm` |
| Pendiente | `warn` at 10% tint | `warn` | `Clock` | "Pendiente" + "vence dd/mm" |
| Vencido | `bad` at 10% tint | `bad` | `TriangleAlert` | "Vencido" + "venció dd/mm" |
| No aplica | `surface` | `muted` | `Minus` | "No aplica" |

- Cells are at least 44px tall, radius 8, with an `aria-label` such as `DGII, Acme, pendiente, vence 20/10`.
- Overdue is derived from the due date and never stored. Dates are rendered from the server's `YYYY-MM-DD` strings.
- Summary chips above the board reuse the same three tints: pendientes (`warn`), vencidas (`bad`), completadas (`ok`).

### Board layouts

- 375px: a vertical list of client cards. Name and RNC on top, the three cells stacked full width, then "Enviar resumen" at the bottom.
- 768px: a table with a sticky first column (client), one column per obligation, and an actions column.
- 1440px: the same table inside `max-w-[1440px]` with 32px page padding.
- Dialogs are full width with 16px margin at 375px and `max-w-sm` from 768px.
- The page never scrolls horizontally at 375px, 768px or 1440px.

### Segmented control

The status dialog chooses Pendiente, Enviado or No aplica with a three option control instead of a select. It is a `radiogroup` named "Estado" over native radio inputs, so arrow keys and Space work without custom code.

- Each option keeps the icon of its compliance state (`Clock`, `Check`, `Minus`) next to a text label, so state is never carried by color alone.
- The selected option has a `brand` border, a `surface` fill, `brand` text and bold weight. Unselected options use a `line` border and `ink` text.
- Options are at least 44px tall below `lg`, radius 6, equal width, with a visible `brand` focus ring.
- Choosing an option saves at once and closes the dialog. While a save runs the control is disabled and a "Guardando..." status line shows under it.
- Moving a cell that holds a reference or note to a state that clears it opens an inline confirmation in a `warn` tint box with "Borrar y cambiar" and "Cancelar", both 44px tall.
- Users who cannot edit see the same control with `aria-disabled="true"` and the line "Solo lectura: su usuario no puede editar clientes."

## Portal link chip

The host chip in the header of each access card (`dgii.gov.do`, `suir.gob.do`) is the link that opens the portal. It keeps the `tag` look (`brand-light` text, `okbg` surface) and adds a Lucide `ExternalLink` icon after the host.

- It is a real `<a>` that opens in a new tab with `rel="noopener noreferrer"` and an `aria-label` such as `Abrir DGII (dgii.gov.do)`.
- Below `lg` the chip grows to a 44px touch target; from `lg` it keeps its compact size. Hover and focus use `brand-deep`, with a visible focus ring.
- It stays right-aligned in the header from 768px and wraps under the title at 375px when it does not fit.
- Cards without a portal (ERP, Libro de Ventas, Certificado, Tarjeta, Documentos) keep a plain, non-link tag.

## Card codes panel

The Tarjeta de Códigos DGII card shows the photo of the card next to the serial and the 40 numbered codes, so an accountant can check a code against the photo and copy it.

- Below `lg` the image is on top at full width, 160px high at most, with click to enlarge. The codes sit below it.
- From `lg` the image is on the left at about 40% width and stays in view while the grid scrolls. The codes are on the right.
- The read and edit grids mirror the printed DGII card: 4 columns × 10 rows, filled column-major (1-10, 11-20, 21-30, 31-40) at every viewport, 375px included. Tab and Enter follow numeric order, which is column order.
- In read mode each cell shows the number in `muted` and the code in JetBrains Mono on one line, as a copy button at least 44px tall below `lg`. The serial has its own copy button.
- In edit mode the number sits above the input below `md` and to its left from `md`. Inputs use `font-mono` and keep the 44px target below `lg`.
- A code that is not 5 digits, or that has an unreadable digit, gets a `warn` border (`bad` for an invalid format) linked by `aria-describedby` to its note. The note itself goes in a "Revisar" list below the grid, with a `TriangleAlert` icon and text, never color alone. Length flags keep an "Es correcto" checkbox in that list. Saving needs an explicit acknowledgement of flagged codes.
- Read mode shows the saved values. Edit mode uses inputs that move to the next cell after 5 digits and a paste box that fills the grid by number.
- An optional "Leer tarjeta" button fills a draft that the accountant reviews against the photo. A notice next to the button says the photo is sent to an outside service. Flagged cells and the serial are highlighted until they are checked.

## Backup and restore

The Respaldo section of the admin screen lets an administrator download everything and restore it later. It reuses existing tokens and components only; the destructive step uses `bad`, notices use `warn`, success uses `ok`.

### Flow at 375px

One column, in this order: Export card, Import card, list of previous safety copies. Every control is at least 44px tall and nothing scrolls sideways. From `lg` the Export and Import cards sit side by side and the safety list spans the full width below them.

### Export card

- Fields: the admin's current password and a checkbox "Proteger con frase de contraseña (recomendado)", ticked by default. When ticked, a passphrase and a confirmation appear (at least 12 characters, must match) with the warning "Si pierde la frase, el respaldo no se puede abrir" in a `warn` box.
- A plain list says what is included (clientes, credenciales cifradas, tarjetas, usuarios con sus contraseñas protegidas, registro de auditoría, documentos) and what is not (sesiones, padrón DGII, la clave de cifrado, las contraseñas de configuración). Without a passphrase a `warn` note says that names, RNC, correos y teléfonos se pueden leer dentro del archivo.
- One primary button, "Descargar respaldo". While the archive is built a `<progress>` bar and a phase line ("Preparando la base de datos", "Agregando documentos") appear in a `role="status"` region and the button is disabled. When ready the browser starts the download by itself and the card says "La descarga empezó en su navegador". Errors appear in a `role="alert"` box with the reason and what to do; the card never says only "Error".
- When another backup operation is running the button is disabled and the reason is shown under it.

### Import card

1. Choose a file (`.zip` or `.aibk`) with a file button; from `md` also a drop zone with a dashed `line` border. Fields: the admin's password, and the passphrase only when the file is protected. The button is "Validar archivo".
2. Upload: a progress bar with a percentage, a "Cancelar" button, and a status line. A failed chunk retries by itself and says so.
3. Validation summary in a `surface` panel: creation date, app version, whether the archive is older ("se actualizará"), and a two-line comparison "Ahora: 42 clientes, 5 usuarios" and "Respaldo: 40 clientes, 4 usuarios". The administrator accounts found in the archive are listed. A `warn` box and a required checkbox appear when the signed-in account is not an active administrator in the archive. A `warn` line reports documents the archive refers to but does not contain.
4. Destructive confirmation: a block with a `bad` tint, a `ShieldAlert` icon and the text "Esto reemplaza TODOS los datos actuales. Se guardará una copia automática de los datos actuales en el servidor". Inputs for the word RESTAURAR and the password. The button "Restaurar y reemplazar" is `bad`, 44px and disabled until the word, the password and any required checkbox are valid. A note asks the team not to save changes for a few seconds.
5. Result: an `ok` box "Restauración completa" with the counts and the name of the safety copy, and a button "Iniciar sesión" that goes to the login. There is no automatic redirect so the message is read. The page warns before closing while an upload or restore is running.

### Safety copies

A list titled "Copias de seguridad previas a una restauración" with name, date and size per row, newest first, and the empty state "Aún no hay copias previas." A note says restoring one is a manual step described in the README.

### States and accessibility

Progress uses native `<progress>` with a text equivalent. Destructive and success states carry an icon and text, never color alone. Focus moves to the summary after validation and to the result after a restore. Buttons are disabled with a visible reason instead of hidden.

### No inner scroll

The codes panel is never collapsible, and the grid never scrolls on its own: all 40 codes are visible at every width, and only the page scrolls.

- The grid has no `max-height`, no `overflow` and no scroll-region role, so there is no extra focus stop. At 375px the grid never overflows sideways.
- Cells stay at least 44px tall below `lg`; from `lg` they return to the compact size.
- The serial and its copy button sit above the grid.

## Header search

The search in the app header is a WAI-ARIA combobox over the client list (`HeaderSearch.tsx`, pure logic in `src/lib/searchSuggestions.ts`).

- On focus with an empty query the list opens with "Recientes" (up to 6 clients opened most recently in this browser), or "Clientes" (the first 6 by name) when there are none. Once the user types, it shows up to 8 matches under "Resultados", or "Sin resultados".
- The input has `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`; options are `role="option"` with `aria-selected`.
- ↑ and ↓ move the highlight and wrap at both ends; Home and End jump to the first and last option; Enter opens the highlighted client (or the first result when none is highlighted, and not while an IME composition is active).
- Escape closes the list; a second Escape clears the query. Tab closes the list and moves on.
- `/` (outside text fields) and Ctrl/⌘+K focus the search from every page with the header. Ctrl/⌘+K calls `preventDefault`.
- From `lg` a "/" hint chip sits inside the input. It is hidden below `lg`, and the placeholder stays the same.
- Hover highlights an option and click opens it. Recents live in `localStorage` under `accountai.recentClients`; every storage access degrades to the "Clientes" list.
- The same search also appears in the client file top bar (`ClientWorkspace.tsx`, same placement rules). Choosing another client there asks for confirmation before leaving with unsaved changes; choosing the open client only closes the list.

## Custom access card

`CustomAccessCard` renders one admin-defined access type. It reuses the access card shell: header with title and portal chip (when the type has a URL), then one `SecretField` per defined field. Fields marked secret are masked with reveal and copy; the rest show plain text with copy. Empty values show "Sin dato". Edit mode uses inputs of at least 44px below `lg`. The Acceso UAF card sits where the old DGII card used to be and uses the same component; the DGII card no longer exists.

## Access type field builder

The admin screen (`/admin/access-types`) lists access types and edits them in a form.

- Each field is a row: label input, key (read only once saved), a "Secreto" checkbox and a remove icon button. Rows stack at 375px with every control at least 44px tall, and sit on one line from `lg`.
- "Agregar campo" is a `btn-secondary` below the rows. Keys must be unique and are validated on the server; errors show under the row, outside the `<label>`, with a `TriangleAlert` icon and text.
- Built-in types are marked with a tag and keep their fixed storage; only catalog definitions (name, URL, fields shown) can be edited.
- Every row, built-in or custom, has an "Activar" or "Desactivar" text button (`btn-secondary`, 44px tall below `lg`) with a matching `aria-label`. Deactivating asks for confirmation; activating does not. Focus returns to the row's button after the list reloads.
- Built-in types can be switched off too. An inactive built-in card is hidden in the client Accesos tab, and its saved values are kept and sent back unchanged on save.

## Built-in edit confirmation dialog

Saving a change to a built-in access type opens `ConfirmBuiltinEditDialog` before anything is applied.

- It lists each change as old value to new value, with a `warn` tint and a `TriangleAlert` icon, and two buttons: "Confirmar cambio" and "Cancelar", both at least 44px tall (`!min-h-11`).
- It is a modal dialog: focus moves inside and is trapped, Escape cancels, and focus returns to the trigger on close. Full width with 16px margin at 375px and `max-w-sm` from 768px.
- If the server confirmation expires, the dialog reloads the diff instead of failing silently.
