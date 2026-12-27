# 001 — Exportación de la ficha del cliente a PDF generada en el servidor

Status: Implemented
Branch: feature/server-pdf-export

## Problem
El botón "Exportar PDF Ficha" de `src/components/tabs/CompanyTab.tsx` llama a `window.print()`. El resultado depende del navegador, imprime el texto plano de `buildPlainText` (que incluye todas las claves, matriz y códigos de la tarjeta) en un bloque oculto de `ClientWorkspace.tsx`, y en móvil casi no funciona. El README lista "Server-side PDF generation" en "Not covered". Afecta a contadores que entregan o archivan la ficha de un cliente y al riesgo de que, sin quererlo, un PDF lleve credenciales.

## Goals
- Descargar una ficha PDF A4 consistente en cualquier dispositivo, generada en el servidor.
- Que el PDF por defecto no contenga ninguna credencial.
- Permitir, de forma explícita y auditada, una sección de accesos solo a quien tiene el permiso de ver credenciales.
- Respetar el acceso por cliente existente.

## Non-goals
- Exportar adjuntos, imágenes, cumplimiento mensual ni matriz de la tarjeta.
- Incluir en ningún caso los códigos numerados de la tarjeta, su serie, la matriz, ni el contenido o nombre del archivo del certificado.
- Cifrar o proteger con contraseña el PDF (la librería elegida no lo soporta de forma fiable; ver Amenazas).
- Exportación masiva de varios clientes, envío por correo, plantillas por firma o logotipo del cliente.
- Embeber Inter o JetBrains Mono (ver Decisiones por defecto).
- Eliminar el bloque `print:block` de `ClientWorkspace.tsx` ni `buildPlainText` (siguen usándose por "Copiar ficha").

## Requirements
- R1. Debe existir `GET /api/clients/[id]/pdf` que, con sesión válida, responde `200` con `Content-Type: application/pdf` y `Content-Disposition: attachment`.
- R2. La ruta debe exigir sesión (`requireUser`): sin sesión `401`; con cambio de contraseña pendiente `403`.
- R3. La ruta debe aplicar `assertVisible`: un cliente inexistente o no asignado al usuario responde `404` "Cliente no encontrado", idéntico en ambos casos.
- R4. Por defecto el PDF debe contener solo: razón social, RNC, estado, actividad, administración local, dirección, sucursales, teléfonos, correos, web, cédula del representante y socios (nombre, cargo, cédula, teléfono). No debe contener ningún valor de `credentials`.
- R5. La sección "Accesos" solo debe incluirse si la consulta trae `accesos=1` y el usuario tiene `viewCredentials`. Si trae `accesos=1` sin el permiso, la ruta debe responder `403` y no generar nada. Cualquier otro valor de `accesos` que no sea `1` o ausente debe responder `400`.
- R6. La sección "Accesos" debe incluir los accesos de texto (DGII, TSS con sus preguntas, SISALRIL, SIRLA, IDOPPRIL, MIPyME, ERP, Libro de Ventas, Certificado digital solo la clave, Facturador, usuario y clave de la tarjeta DGII y accesos personalizados) y nunca `card.matrix`, `card.codes`, `card.serial`, el nombre del `.p12` ni su contenido.
- R7. Cada exportación exitosa debe escribir en el audit log `client.export_pdf`, entidad `client`, id del cliente, detalle `accesos=si` o `accesos=no`, sin ningún valor de datos. Una exportación fallida (401, 403, 404, 400, 500) no escribe esa acción.
- R8. El PDF debe ser A4 vertical, con encabezado de marca AccountAI (marca "A" sobre mosaico `ink`), razón social y RNC, la fecha y hora de generación en `America/Santo_Domingo`, y un pie "Página X de Y" en todas las páginas.
- R9. El texto debe renderizar correctamente tildes, eñ, ü y signos (`áéíóúñÁÉÍÓÚÑü¿¡€&`). Los caracteres que la fuente no soporta (emoji, CJK, controles) deben sustituirse por `?` sin lanzar error.
- R10. El generador debe paginar: nunca cortar una fila de socio entre páginas, repetir el pie y numeración correcta, y ajustar líneas largas (nombres, direcciones, palabras sin espacios) sin salirse del margen.
- R11. Los campos vacíos deben mostrarse como "—" y las secciones sin elementos (socios, sucursales) como "Sin registros", nunca omitir en silencio la etiqueta.
- R12. Las respuestas deben llevar `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, y nombre de archivo `ficha-<slug-rnc-nombre>-AAAAMMDD.pdf` con `AAAAMMDD` en hora de Santo Domingo, ASCII seguro más `filename*` UTF-8. Si el PDF incluye accesos el nombre debe terminar en `-con-accesos`.
- R13. Los datos corruptos o ilegibles del cliente (JSON dañado, credenciales no descifrables) deben producir `500` con "Error interno del servidor" y sin filtrar detalles; solo la exportación con accesos depende del descifrado de credenciales (la exportación por defecto no debe leerlas ni fallar por ellas).
- R14. La UI del botón debe descargar el PDF por navegación a la URL (descarga nativa, sin cargar el archivo en memoria del cliente) y mostrar un estado de error en español si el servidor responde con error.
- R15. Si el usuario tiene `viewCredentials` y el cliente está guardado, la UI debe mostrar la casilla "Incluir accesos" desmarcada por defecto, con un aviso visible, junto a la casilla y antes de descargar, de que el archivo contendrá claves. Sin el permiso, la casilla no debe renderizarse.
- R16. En un cliente nuevo (sin `clientId`) el botón debe estar deshabilitado y explicar el motivo ("Guarde el cliente para exportar la ficha") en texto visible, no solo en `title`.
- R17. Si hay cambios sin guardar en el borrador, la UI debe avisar "El PDF refleja los datos guardados" y exportar lo guardado.
- R18. Los objetivos táctiles de botón y casilla deben medir al menos 44 px en 375 px y 768 px; el texto de la UI debe estar en español; sin emoji como íconos (Lucide).
- R19. La dependencia nueva debe ser pura JS, sin binarios nativos, licencia permisiva, versión exacta en `package.json` (sin `^`) y entrar en la imagen Docker `standalone` sin cambios al `Dockerfile`.
- R20. El README debe actualizarse: quitar "Server-side PDF generation" de "Not covered" y documentar la exportación, qué incluye y qué nunca incluye. El CHANGELOG debe llevar la entrada.

## Acceptance criteria
- AC1 (R1, R12). Given un administrador y el cliente demo, when GET `/api/clients/c-palmas/pdf`, then `200`, `Content-Type` `application/pdf`, el cuerpo empieza con `%PDF-` y termina con `%%EOF`, y `Content-Disposition` empieza con `attachment` y trae `filename=` ASCII con patrón `ficha-.*-\d{8}\.pdf`.
- AC2 (R2). Given sin cookie, when GET, then `401`; given un usuario con `mustChangePassword`, then `403`.
- AC3 (R3). Given un contador asignado solo al cliente A, when pide el PDF del cliente B existente o de un id inexistente, then ambos `404` con el mismo cuerpo `{"error":"Cliente no encontrado"}` y no se escribe auditoría.
- AC4 (R4). Given el cliente de `sampleClient` con clave DGII `SuperSecretDgii1`, when se exporta sin `accesos`, then el texto extraído del PDF contiene razón social y RNC y no contiene `SuperSecretDgii1`, la clave del certificado, ni ningún valor de credenciales.
- AC5 (R5). Given un usuario sin `viewCredentials`, when GET con `?accesos=1`, then `403` y sin auditoría; given `?accesos=2` o `?accesos=true`, then `400`; given un usuario con el permiso y `?accesos=1`, then `200` y el PDF contiene la clave DGII.
- AC6 (R6). Given un cliente con matriz `{A1:"45"}`, códigos `{"1":"11111"}`, serie `0000001191458` y `.p12` llamado `CERT_PRUEBA.p12`, when se exporta con `accesos=1`, then el texto del PDF no contiene `45` como valor de matriz etiquetado, `11111`, `0000001191458` ni `CERT_PRUEBA`, pero sí la clave del certificado y las de los demás accesos.
- AC7 (R7). Given una exportación con y otra sin accesos, when se lee `/api/audit`, then existen dos filas `client.export_pdf` con detalle `accesos=si` y `accesos=no`, ninguna con valores de datos, y la fila lleva el correo del usuario; given una respuesta 403, then no hay fila nueva.
- AC8 (R8). Given cualquier exportación, when se parsea el PDF, then el número de páginas es N, cada página tiene el texto `Página i de N`, el tamaño es 595.28 x 841.89 pt y la primera página contiene "AccountAI" y una fecha con formato `dd/mm/aaaa` calculada en `America/Santo_Domingo` (probada con un reloj fijo a 2026-12-28T02:30:00Z que da `27/12/2026`).
- AC9 (R9). Given nombre `Peña Muñoz & Hijos, S.R.L. ¿Ñandú?` y un campo con emoji y CJK, when se genera, then no lanza, el PDF contiene el nombre acentuado correcto y los caracteres no soportados salen como `?`.
- AC10 (R10). Given 60 socios y una dirección de 600 caracteres, y un nombre de 120 caracteres sin espacios, when se genera, then hay más de una página, ninguna página repite o pierde socios (los 60 nombres aparecen exactamente una vez), el pie de cada página es correcto y ninguna línea excede el ancho útil (verificado por la medición de ancho del generador).
- AC11 (R11). Given un cliente recién creado con `emptyClientInput()` (más nombre y RNC), when se exporta, then el texto contiene "—" para campos vacíos y "Sin registros" para socios y sucursales.
- AC12 (R4, R11). Given un cliente `INACTIVO`, when se exporta, then el PDF muestra el estado "Inactivo" y responde `200`.
- AC13 (R13). Given el JSON de `data` del cliente alterado a texto inválido, when se exporta, then `500` con `{"error":"Error interno del servidor"}` sin la traza; given credenciales no descifrables y export por defecto, then `200`; given credenciales no descifrables con `accesos=1`, then `500`.
- AC14 (R14, R16). Given la pestaña Datos de un cliente nuevo, when se abre, then el botón "Exportar PDF Ficha" está deshabilitado y el texto "Guarde el cliente para exportar la ficha" es visible; given un cliente guardado, when se pulsa, then el navegador inicia una descarga con nombre `ficha-*.pdf`.
- AC15 (R15). Given un usuario con `viewCredentials`, when abre la pestaña, then la casilla "Incluir accesos" existe y está desmarcada, y al marcarla aparece el aviso de que el archivo contendrá claves y la descarga solicita `?accesos=1`; given un usuario sin permiso, then no existe la casilla.
- AC16 (R14). Given que el servidor responde `500` o `403`, when se pulsa el botón, then aparece un mensaje de error en español en un elemento `role="alert"` y la página no se rompe.
- AC17 (R17). Given un borrador modificado sin guardar, when se mira la sección, then aparece "El PDF refleja los datos guardados".
- AC18 (R18). Given viewports 375, 768 y 1440, when se mide el botón y la casilla, then cada uno mide al menos 44 px de alto en 375 y 768 y no hay desbordamiento horizontal.
- AC19 (R19). Given `package.json`, when se revisa, then la dependencia figura sin `^` ni `~`, `npm ls` no muestra paquetes con `binding.gyp` o `.node`, y `docker build` termina sin cambios en `Dockerfile` y la imagen sirve el PDF.
- AC20 (R20). Given README y CHANGELOG, when se revisan, then "Server-side PDF generation" ya no está en "Not covered", y existe la sección de exportación y la entrada en `[Unreleased]`.

## Design

### Biblioteca elegida: `pdf-lib` 1.17.1 (MIT), versión exacta
Comparación (datos de npm al 2026-12-27):

| | pdf-lib 1.17.1 | pdfkit 0.21.0 |
| --- | --- | --- |
| Licencia | MIT | MIT |
| Binarios nativos | no | no |
| Dependencias directas | 4 (`pako`, `tslib`, `@pdf-lib/standard-fonts`, `@pdf-lib/upng`) | 6 (`fontkit`, `fflate`, `png-js`, `linebreak`, `@noble/*`) |
| Tamaño publicado (unpacked) | 19.5 MB (la mayoría mapas y builds duplicados; el código usado en runtime es ~1-2 MB) | 4.8 MB |
| Fuentes estándar | AFM incrustadas en JS (sin lectura de archivos) | Archivos `.afm` leídos con `fs` en runtime |
| Compatibilidad con `output: "standalone"` | sin ajustes: el trazado de Next incluye solo el JS usado | riesgo conocido: los `.afm` no se trazan y falla con ENOENT; exige `outputFileTracingIncludes` en `next.config.mjs` o `serverExternalPackages` |
| Mantenimiento | sin lanzamientos desde 2021 (estable, API congelada) | activo |
| Layout automático | no (cálculo manual) | sí, parcial |

Decisión: `pdf-lib`. Razón: cero acceso a archivos en runtime, por lo que funciona en la imagen standalone sin tocar `next.config.mjs` ni el `Dockerfile` (R19), y menos dependencias. Costo aceptado: paginación manual y falta de mantenimiento activo (el uso es solo de escritura de PDFs simples; se fija la versión exacta y se documenta). La tarea T1 debe medir y registrar en el spec el tamaño real que `pdf-lib` añade a `.next/standalone/node_modules` (`du -sh`) y confirmar que no crece de forma desproporcionada; si la medición supera 5 MB, volver a este spec antes de seguir.

Fuente: Helvetica y Helvetica-Bold estándar del PDF (codificación WinAnsi, cubre `áéíóúñü¿¡€` y signos) y Courier para RNC y valores de acceso (aproxima JetBrains Mono, distingue `0`/`O` y `I`/`l` mejor que Helvetica). No se embebe fuente. `pdf-lib` lanza al codificar un carácter fuera de WinAnsi, por eso R9 exige un saneador previo (`toWinAnsi`) que reemplaza lo no soportado por `?` y descarta controles (`\u0000-\u001F` salvo salto de línea que se convierte en espacio).

### Documento (DESIGN.md)
- A4 595.28 x 841.89 pt, márgenes 48 pt (horizontal) y 56 pt (vertical).
- Colores: `ink` `#0F172A` títulos, `ink-soft` `#334155` valores, `muted` `#64748B` etiquetas, `brand` `#00B39E` barra de acento 4x16 radio no disponible (rectángulo recto) antes de cada título de sección, `brand-deep` `#008B7A` para texto de acento sobre blanco (contraste), `line` `#E2E8F0` divisores, `surface` `#F1F5F9` fondo del folio RNC con borde izquierdo `brand` de 3 pt.
- Encabezado primera página: mosaico `ink` 28x28 con "A" Helvetica-Bold `brand`, "AccountAI" y "Ficha de cliente" a su lado; derecha: "Generado: dd/mm/aaaa hh:mm (hora de Santo Domingo)". Páginas siguientes: encabezado compacto con razón social y RNC.
- Escala tipográfica del DESIGN.md adaptada: 22 razón social, 14 títulos de sección, 10 etiquetas (`muted`, Helvetica-Bold), 11 valores (`ink-soft`).
- Etiqueta arriba, valor debajo, dos columnas para campos cortos (RNC, estado, administración local, cédula) y una columna para largos (dirección, actividad).
- Estado con texto, no solo color: "Activo", "Pendiente DGII", "Inactivo".
- Si incluye accesos: la primera línea de la sección es una banda `warn` `#D97706` con texto "CONFIDENCIAL: contiene claves. No lo reenvíe ni lo deje en descargas compartidas." y esa banda se repite en el pie de cada página que contenga datos de accesos.
- Pie: línea `line`, "AccountAI · Ficha de {razón social truncada con …}" a la izquierda y "Página X de Y" a la derecha. La numeración se escribe en una segunda pasada cuando se conoce el total.

### Módulos
- `src/lib/clientPdf.ts` (nuevo): `buildClientPdf(input: ClientPdfInput): Promise<Uint8Array>` y funciones puras exportadas `toWinAnsi`, `wrapText`, `formatSantoDomingo(date: Date)`, `pdfFileName(name, rnc, date, withAccess)`. Sin acceso a BD ni a `Request`.
- Tipo `ClientPdfInput = { client: Pick<ClientRecord, "name"|"rnc"|"status"|"company">; access: PdfAccess | null; now: Date }` y `PdfAccess` es una lista ya aplanada `{ title: string; rows: { label: string; value: string }[] }[]`, construida en el servicio. El generador nunca recibe `card.matrix`, `card.codes`, `card.serial` ni `certificateFile` por construcción de tipos.
- `src/lib/clientPdfData.ts` (nuevo): `buildAccessSections(credentials: Credentials, accessTypes: AccessType[]): PdfAccess`; reutiliza los nombres de etiquetas de `exportText.ts` y los tipos de acceso personalizados (`accessTypeService`). Omite filas vacías; con todas vacías la sección muestra "Sin accesos registrados".
- `src/lib/clientService.ts`: añadir `getClientForPdf(user, id, includeAccess)`: `assertVisible`, si `includeAccess` entonces `assertCan(user, "viewCredentials")` (403), y devuelve el cliente sin tocar `lastOpenedAt`. La lectura por defecto no debe descifrar credenciales (si `toRecord` ya las descifra siempre, la implementación debe usar una lectura que descifre solo bajo `includeAccess`; si eso exige cambiar `toRecord`, la tarea T4 debe hacerlo sin cambiar el comportamiento de los demás llamadores y con prueba).
- `src/app/api/clients/[id]/pdf/route.ts` (nuevo): orquesta `requireUser`, valida `accesos`, llama al servicio, genera, escribe auditoría y responde. `handleError` para errores. La auditoría se escribe después de generar con éxito y antes de responder.
- `src/lib/apiClient.ts`: añadir `clientPdfUrl(id: string, includeAccess: boolean): string` (helper de URL; la descarga es navegación nativa).
- `src/components/tabs/CompanyTab.tsx`: reemplazar el botón (líneas ~303-306) por un componente `PdfExport`.
- `src/components/PdfExport.tsx` (nuevo): estado, casilla, aviso, error.
- `src/components/ClientWorkspace.tsx`: pasar `canViewCredentials` y `dirty` a `CompanyTab`.
- `src/lib/certificate.ts`: reutilizar `contentDispositionFor` no es posible tal cual (trunca/normaliza como nombre de certificado); crear en `clientPdf.ts` `pdfContentDisposition(fileName)` con el mismo esquema ASCII más `filename*`.

### API
`GET /api/clients/{id}/pdf?accesos=1`
- 200 `application/pdf`, cabeceras de R12.
- 400 `accesos` distinto de `1` o ausente. 401 sin sesión. 403 permisos insuficientes (incluye `accesos=1` sin `viewCredentials`) o cambio de contraseña pendiente. 404 cliente inexistente o ajeno. 500 error interno.
- Es un GET que escribe auditoría: aceptable, igual que `certificate.download`. Sin cuerpo de petición.
- Con `Origin` distinto no se valida (GET), igual que las demás descargas; la protección es la cookie `SameSite=lax`.

### UI
- Ubicación: tarjeta "Acciones de Expediente" de `CompanyTab`.
- Móvil 375: botón a ancho completo, `min-h-11`, casilla en fila de `min-h-11` con etiqueta clicable que abarca todo el ancho; aviso (`TriangleAlert` + texto, `warn`, no solo color) debajo de la casilla; errores en `role="alert"` al final. 768 y 1440: botones en fila existente `flex-wrap`, aviso a ancho de la tarjeta.
- Estados: cliente nuevo (deshabilitado con motivo visible), cliente guardado (habilitado), borrador sucio (nota), descargando (el botón muestra "Preparando..." y se deshabilita hasta terminar o fallar), error.
- Descarga: se hace `fetch` con `credentials: "same-origin"` para poder leer el error JSON, se convierte a `Blob` y se descarga con un `<a download>` temporal con `URL.createObjectURL`, liberado con `revokeObjectURL`. Razón: la navegación directa no permite mostrar el error en español (R14). El tamaño del PDF es de pocos cientos de KB, así que la memoria no es un problema. El nombre de archivo se toma de `Content-Disposition`.
- La casilla se reinicia a desmarcada cada vez que se cambia de cliente (el estado vive en el componente por cliente y no se persiste).
- Íconos: `FileText` (botón) y `TriangleAlert` (aviso), ya usados.

## Edge cases and failure modes
- Campos vacíos: "—"; listas vacías: "Sin registros" (AC11).
- Nombres, direcciones y correos muy largos y palabras sin espacios: `wrapText` parte por palabra y, si una palabra excede el ancho, la parte por carácter (AC10). Razón social en el pie se trunca con `…`.
- 60+ socios: salto de página con "keep together" por fila; el título de sección no se queda huérfano al final de una página.
- Caracteres especiales: `& < > " ' \ ( )` y paréntesis se escriben por pdf-lib sin inyección de operadores PDF; emoji, CJK y controles pasan por `toWinAnsi`. Saltos de línea dentro de un campo se aplanan.
- Nombre de archivo: razón social con tildes, barras o `..` se normaliza (NFD sin marcas, solo `[a-z0-9-]`, máximo 40 caracteres, `cliente` si queda vacío), sin saltos de línea (cabecera segura).
- Cliente inactivo: se exporta sin restricción (AC12).
- Sin permiso: `accesos=1` es `403`; usuarios sin permiso pueden exportar la versión por defecto de un cliente visible, porque no contiene nada que no vean ya en pantalla.
- Cliente ajeno o inexistente: `404` idéntico, sin auditoría (AC3).
- Datos corruptos: `500` genérico y `console.error` con contexto; no se guarda auditoría (AC13).
- Doble clic o ráfaga de descargas: el botón se deshabilita mientras se prepara; el servidor es idempotente y registra cada descarga. No hay límite de frecuencia nuevo; si se abusa, el costo es CPU baja y cada exportación queda auditada.
- Fallo de la auditoría (BD): como la auditoría se escribe antes de enviar el PDF, un fallo produce `500` y no se entrega el archivo con accesos sin registro.
- Reloj en el cambio de día UTC: la fecha se calcula con `Intl.DateTimeFormat("es-DO", { timeZone: "America/Santo_Domingo" })` (AC8).
- Navegadores móviles que ignoran `download` en blob: se usa un `<a>` con `download`; si el navegador abre el PDF en una pestaña, el contenido es el mismo y la cabecera `no-store` evita la caché compartida.

## Security
- Authn: `requireUser`. Authz: `assertVisible` (404 uniforme) y `assertCan(viewCredentials)` para accesos. Toda la validación (parámetro, permiso, visibilidad) vive en el servidor; la casilla de la UI es solo comodidad.
- Minimización de datos: el tipo `ClientPdfInput` no admite matriz, códigos, serie ni archivo del certificado; la exportación por defecto no descifra credenciales.
- Auditoría: `client.export_pdf` con `accesos=si|no`, usuario y cliente, sin valores. El nombre del archivo no se guarda.
- Cabeceras: `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`; el framing sigue denegado por la configuración global (`DENY` fuera de `/api/files`).
- Metadatos del PDF: `Title` "Ficha de cliente", `Producer` y `Creator` "AccountAI", sin usuario ni fecha de nacimiento ni correo del exportador (pdf-lib por defecto escribe "pdf-lib" y la fecha; se sobrescriben con `setProducer`, `setCreator`, y se fija fecha con `now`).
- Modelo de amenazas del PDF descargado:
  - Un PDF con accesos es un archivo plano, sin cifrar y fuera del control de la aplicación: queda en descargas, copias de seguridad del equipo, nube del dispositivo y chats. Mitigaciones: valor por defecto sin accesos, casilla explícita con aviso, banda "CONFIDENCIAL" en el documento, nombre de archivo que termina en `-con-accesos`, auditoría, `no-store`. No se puede revocar tras la descarga; es un riesgo residual aceptado y documentado en el README.
  - Un administrador puede ver en el audit log quién exportó accesos y cuándo, no el contenido.
  - Contra inyección: los valores son texto del propio usuario que se dibujan con `drawText`, no se interpretan como PDF ni como HTML; no hay enlaces activos ni JavaScript embebido.
  - Los códigos de la tarjeta y el certificado quedan fuera por diseño porque, por sí solos, permiten firmar o acceder sin la clave.
  - Una sesión robada puede descargar PDFs con accesos: igual que ya podría leer las credenciales por `/api/clients/[id]`; no se agrava la exposición, pero queda auditada.
- Sin secretos nuevos ni variables de entorno.

## Test plan
- Unit (`src/lib/clientPdf.test.ts`, Vitest): AC8 reloj fijo y `formatSantoDomingo`, AC9 `toWinAnsi`, AC10 `wrapText` y paginación con 60 socios, AC11 vacíos, AC12 estado, nombre de archivo (tildes, `../`, `\r\n`, vacío, muy largo) y `pdfContentDisposition`. Para leer el texto del PDF en pruebas se carga el PDF generado con `pdf-lib` (conteo de páginas y tamaño) y se extrae el texto del contenido de las páginas decodificando los streams con `pako`/`zlib` (las fuentes estándar con WinAnsi mantienen el texto como cadenas literales); si la extracción se vuelve frágil, usar `buildClientPdf` con una opción interna `onText` solo en pruebas no es aceptable: preferir la extracción directa. Sin dependencia nueva de pruebas.
- Unit (`src/lib/clientPdfData.test.ts`): AC6 excluye matriz, códigos, serie y certificado; AC4 con credenciales vacías; accesos personalizados.
- Integración/API (`src/lib/clientPdfApi.test.ts`, mismo patrón que `attachmentsApi.test.ts` con `makeRequest`, `loginCookie`, `createUser`): AC1, AC2, AC3, AC4, AC5, AC6, AC7, AC13 (se altera la fila con `getDb()` y se verifica `500`), AC12; la cabecera `Content-Disposition` sin saltos de línea.
- E2E (`e2e/pdf-export.spec.ts`, Playwright): AC14 (cliente nuevo deshabilitado, cliente demo descarga `ficha-*.pdf` con `page.waitForEvent("download")`, y el archivo empieza con `%PDF-`), AC15 (casilla y aviso; la descarga con la casilla marcada llega a `?accesos=1` con `page.waitForRequest`), AC16 (se simula `500` con `page.route`), AC17, AC18 en 375, 768 y 1440 (añadir un caso al patrón de `e2e/responsive.spec.ts` o medir en el propio archivo con `page.setViewportSize`). Un usuario sin permiso se crea por API de usuarios con `viewCredentials: false`.
- Verificación de build: AC19 y AC20 con `npm run build`, revisión manual de `package.json`, y `docker build .` más `docker run` consultando el PDF con `curl` (tarea manual de la T10, resultado anotado en el PR).

## Tasks
- [x] T1 (R19) Elegir y fijar la dependencia: `npm install --save-exact pdf-lib@1.17.1`; registrar en este spec el tamaño en `.next/standalone/node_modules` tras `npm run build` y confirmar que `npm ls` no muestra binarios. Archivos: `package.json`, `package-lock.json`, este spec. Verificación: `npm run build`, `npm audit --omit=dev` sin avisos nuevos.
- [x] T2 (R8, R9, R10, R11, R12; AC8-AC12) Escribir primero las pruebas del generador y luego `src/lib/clientPdf.ts` con `toWinAnsi`, `wrapText`, `formatSantoDomingo`, `pdfFileName`, `pdfContentDisposition` y `buildClientPdf` (encabezado, secciones, paginación, pie con "Página X de Y", metadatos). Archivos: `src/lib/clientPdf.ts`, `src/lib/clientPdf.test.ts`. Verificación: `npm test -- clientPdf`, `npm run typecheck`, `npm run lint`.
- [x] T3 (R6; AC4, AC6) Pruebas y `src/lib/clientPdfData.ts` con `buildAccessSections` (excluye matriz, códigos, serie y certificado; incluye personalizados y la banda de confidencialidad). Archivos: `src/lib/clientPdfData.ts`, `src/lib/clientPdfData.test.ts`. Verificación: `npm test -- clientPdfData`, `npm run typecheck`.
- [x] T4 (R3, R5, R13; AC3, AC5, AC13) Pruebas y `getClientForPdf` en el servicio, sin descifrar credenciales por defecto, sin tocar `lastOpenedAt`. Archivos: `src/lib/clientService.ts`, `src/lib/clientPdfApi.test.ts` (parte de servicio). Verificación: `npm test`, `npm run typecheck`.
- [x] T5 (R1, R2, R5, R7, R12; AC1, AC2, AC5, AC7) Pruebas de API y la ruta `GET /api/clients/[id]/pdf`. Archivos: `src/app/api/clients/[id]/pdf/route.ts`, `src/lib/clientPdfApi.test.ts`. Verificación: `npm test`, `npm run typecheck`, `npm run lint`.
- [x] T6 (R14) Helper `clientPdfUrl` y función de descarga en `ApiClient` que lee el error JSON y entrega un `Blob` más el nombre. Archivos: `src/lib/apiClient.ts`, `src/lib/api.test.ts` (caso del helper). Verificación: `npm test`, `npm run typecheck`.
- [x] T7 (R14, R15, R16, R17, R18) Componente `PdfExport` con casilla, aviso, estado de carga, error y motivo de deshabilitado; usarlo en `CompanyTab` y pasar `canViewCredentials` y `dirty` desde `ClientWorkspace`. Archivos: `src/components/PdfExport.tsx`, `src/components/tabs/CompanyTab.tsx`, `src/components/ClientWorkspace.tsx`. Verificación: `npm run typecheck`, `npm run lint`, `npm run build`.
- [x] T8 (R14-R18; AC14-AC18) Prueba e2e `e2e/pdf-export.spec.ts` con los tres viewports. Verificación: `npm run build` y luego `npm run test:e2e -- pdf-export`.
- [x] T9 (R20; AC20) Actualizar `README.md` (quitar el pendiente, sección "Exportación PDF" con qué incluye y qué nunca incluye, riesgo residual) y `CHANGELOG.md`. Verificación: revisión manual y `npm run lint`.
- [x] T10 (R19; AC19) Verificar la imagen: `docker build .`, arrancar con datos demo, `curl` autenticado al PDF y comprobar `%PDF-`; anotar el tamaño de imagen antes y después. Verificación: comandos Docker anteriores más `npm run typecheck && npm run lint && npm test && npm run build` completos en verde.

## Measurements (T1, T10)
- `pdf-lib` 1.17.1 con `npm ci`: `node_modules/pdf-lib` 22 MB en disco (mapas y builds duplicados), `pako` 845 KB, `@pdf-lib` 1.6 MB; ningún `.node` ni `binding.gyp`; `npm audit --omit=dev` en cero.
- Next empaqueta `pdf-lib` dentro de un solo chunk del servidor (`.next/standalone/.next/server/chunks/`, 440 KB). `.next/standalone/node_modules` no contiene `pdf-lib` ni `pako`; `.next/standalone` completo pesa 26 MB. La adición real al artefacto es de unos 0,44 MB, muy por debajo del límite de 5 MB.
- `docker build .` sin cambios al `Dockerfile`: imagen de 304 MB; el contenedor sirvió `GET /api/clients/c-palmas/pdf` con `200 application/pdf` y cuerpo `%PDF-1.7`. No se midió la imagen de la rama base.

## Open questions
- Ninguna que bloquee: las decisiones abiertas están en la sección siguiente con su valor por defecto.

## Decisiones tomadas por defecto
Para que el dueño las revise:
1. Biblioteca `pdf-lib` 1.17.1 sobre `pdfkit`, por no leer archivos en runtime (compatible con `standalone` sin tocar `next.config.mjs`) y menos dependencias, aun sin mantenimiento activo. Si se prefiere `pdfkit`, hay que añadir `outputFileTracingIncludes` para los `.afm`.
2. Fuentes: Helvetica y Courier estándar en vez de Inter y JetBrains Mono embebidas, para no sumar archivos de fuente; los caracteres fuera de WinAnsi salen como `?`. Cambiar a Inter embebida exigiría `@pdf-lib/fontkit` y un `.ttf` con licencia OFL.
3. `accesos=1` sin permiso devuelve `403` en lugar de omitir la sección en silencio, para que nadie crea que el PDF lleva claves cuando no las lleva.
4. Usuarios sin `viewCredentials` sí pueden exportar la versión por defecto de clientes visibles.
5. El PDF refleja lo guardado, no el borrador; la UI avisa si hay cambios sin guardar en lugar de bloquear el botón.
6. Ruta `/api/clients/[id]/pdf` con `GET` que audita, aunque un GET con efectos secundarios no es lo ideal; se sigue el patrón de `certificate.download`.
7. El PDF con accesos lleva banda "CONFIDENCIAL" y nombre `-con-accesos`; sin contraseña ni cifrado del archivo.
8. Auditoría se escribe antes de entregar; si falla, no se entrega el PDF.
9. Se mantiene el bloque oculto `print:block` de `ClientWorkspace.tsx` y `buildPlainText` (que sigue alimentando "Copiar ficha"); la limpieza queda fuera de esta spec.
10. Descarga por `fetch` y `Blob` para poder mostrar errores en español, en vez de navegación directa.
11. Fecha en formato `dd/mm/aaaa hh:mm` de 24 horas en `America/Santo_Domingo`, reutilizando `COMPLIANCE_TIME_ZONE`.

## Changelog entry
- Added: "Exportar PDF Ficha" ahora genera un PDF A4 en el servidor con los datos de la empresa y los socios; sin claves por defecto. Quienes pueden ver credenciales pueden marcar "Incluir accesos" (con aviso y registro en auditoría).
