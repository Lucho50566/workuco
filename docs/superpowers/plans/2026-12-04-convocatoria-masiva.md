# Convocatoria masiva · plan de trabajo

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** que una empresa con plan activo elija personas de su equipo y les mande el mismo mensaje con un clic (campanita + celular a quien tiene cuenta; botón WhatsApp con texto armado para el resto) y vea Voy / No puedo.

**Architecture:** lógica pura en `lib/convoca.js` (CSV, celulares, textos, límites); tablas y consultas en `lib/store.js`; rutas en `server.js` siguiendo el patrón del Pack Cosecha (pago único de 30 días por Mercado Pago o pedido + activación del admin); pestaña nueva en `public/panel.*`; página pública `/convocatoria/<token>`.

**Tech Stack:** Node 24, `node:sqlite`, JS sin dependencias. Tests: scripts `tools/test-*.js` con `check()`.

**Spec:** `docs/superpowers/specs/2026-12-04-convocatoria-masiva-design.md`

## Global Constraints
- **Sin mail**: nunca usar `tryNotify`/`sendMail` para avisarle a quien recibe; sólo `store.notify('candidate', …)` + `pushTo`.
- Planes: `equipo` $ 15.000 / 200 personas; `cuadrilla` $ 30.000 / 500 personas; 30 días. Precios editables (`price_convoca_equipo`, `price_convoca_cuadrilla`), venta con `sell_convoca === '1'`.
- Topes: 1 convocatoria cada 10 min y 3 por día (hora argentina) por empresa; título ≤ 80, mensaje ≤ 1.000 caracteres, texto plano.
- Cada mensaje: "{Empresa} te convoca a través de WorkUco" + link propio + baja.
- La baja es por empresa y por mail/celular normalizado; a quien se dio de baja no se le manda nada ni se le muestra WhatsApp, y no se puede volver a sumar.
- Importar CSV exige `consent: true`.
- Texto con voseo, sólo verdad. Marca: noche `#0b1612`, lima `#c8f560`, crema `#f5f1e6`, malbec `#7a1f4d`, verde `#0a8263`.
- Sin commit, push ni deploy hasta que el dueño lo pida.

## Review Focus
1. CSV de Excel en español (`;`, BOM, Windows-1252, celulares con `0` y `15`, filas vacías, repetidos) → importa lo válido y dice qué filas saltó.
2. Persona que se dio de baja y la empresa la reimporta o la suma desde postulantes → queda afuera.
3. Plan vencido → la lista se ve, pero no se puede importar ni enviar.
4. Token ajeno o vencido, fecha límite pasada → "Convocatoria cerrada", sin datos de otros.
5. Empresa A intentando ver o marcar recipientes de la empresa B por id → 404.

---

### Task 1: `lib/convoca.js` (lógica pura)
**Files:** Create `lib/convoca.js`, `tools/test-convoca-lib.js`; add the test to `package.json` `test`.

**Produces:**
- `PLANS = { equipo: { id, name: 'Convocatoria Equipo', price: 15000, maxMembers: 200 }, cuadrilla: { …, 'Convocatoria Cuadrilla', 30000, 500 } }`, `DAYS = 30`, `GAP_MS = 600000`, `MAX_PER_DAY = 3`, `MAX_TITLE = 80`, `MAX_MSG = 1000`.
- `normPhone(raw) -> string` → `'549' + 10 dígitos` o `''`.
- `normEmail(raw) -> string` (minúsculas, `''` si no es válido).
- `optKeys({ email, phone }) -> string[]` (`'e:'+mail`, `'p:'+celular`).
- `parseCsv(text) -> { rows: [{ name, email, phone, group }], errors: [{ line, reason }] }`.
- `checkSend(sentAtList, now) -> { ok: true } | { ok: false, error }`.
- `cleanText(s, max) -> string` (texto plano, sin caracteres de control, recortado).
- `waText({ company, title, message, link }) -> string`; `waUrl(phone, text) -> string` (`https://wa.me/<phone>?text=…`).

- [ ] **Step 1: tests** en `tools/test-convoca-lib.js`:
  - `normPhone('0261 15-555-1234') === '5492615551234'`, `normPhone('+54 9 261 555 1234') === '5492615551234'`, `normPhone('261 555 1234') === '5492615551234'`, `normPhone('02622 15 123456') === '5492622123456'`, `normPhone('123') === ''`.
  - `parseCsv('﻿Nombre;Celular;Grupo\nJuan Pérez;0261 15 555 1234;Poda\n;;\nAna;;Poda\nJuan P;261 555 1234;\n')`: 1 fila (Juan), errores en líneas 4 (sin celular ni mail) y 5 (repetido); acepta encabezados `nombre|name`, `mail|email|correo`, `celular|telefono|teléfono|tel|whatsapp|phone`, `grupo|group|cuadrilla`; también `,` y comillas.
  - `checkSend([], t).ok`; con uno hace 5 min → error que menciona "10 minutos"; con 3 hoy (hora AR) → error "3 por día"; con 3 de ayer → ok.
  - `waText` contiene el nombre de la empresa, "a través de WorkUco", el link y "crear tu cuenta".
- [ ] **Step 2:** `node tools/test-convoca-lib.js` → falla (no existe el módulo).
- [ ] **Step 3:** implementar. `normPhone`: dejar dígitos; sacar `00`, `54`, `9`, `0` del principio; si quedan 12 y hay `15` justo después de un código de área de 2, 3 o 4 dígitos, sacarlo; válido sólo con 10 dígitos.
- [ ] **Step 4:** el test pasa.

### Task 2: base de datos (`lib/store.js`)
**Files:** Modify `lib/store.js` (esquema + métodos); Create `tools/test-convoca.js` (parte "Base").

**Produces (métodos de `Store`):**
- columnas `companies.convoca_plan`, `convoca_until`, `convoca_req_at`, `convoca_req_plan`.
- tablas `team_members(id, company_id, name, email, phone, grp, candidate_id, source, created_at)`, `callouts(id, company_id, title, message, deadline, created_at)`, `callout_recipients(id, callout_id, member_id, name, phone, candidate_id, token UNIQUE, notified INTEGER, response, note, responded_at, manual)`, `callout_optouts(company_id, okey, created_at, PRIMARY KEY(company_id, okey))`.
- `convocaState(companyId) -> { plan, until, active, reqPlan }`; `activateConvoca(companyId, plan, days)` (mismo plan suma días; otro plan arranca ahora + days; limpia pedido); `endConvoca(companyId)`; `setConvocaRequest(companyId, plan|null)`.
- `teamMembers(companyId)`, `addTeamMembers(companyId, rows, source) -> { added, skipped: { optout, dup, full } }` (respeta tope del plan y bajas), `deleteTeamMember(companyId, id)`, `clearTeam(companyId)`.
- `insertCallout({ companyId, title, message, deadline, members }) -> { callout, recipients }` (un token `crypto.randomBytes(24).toString('base64url')` por persona; excluye bajas; **vincula la cuenta al enviar**, por mail o por celular normalizado, así quien creó la cuenta después de la invitación ya recibe la campanita), `callouts(companyId)` con totales, `callout(companyId, id)`, `calloutRecipients(calloutId)`, `recipientByToken(token)` (con empresa y convocatoria), `answerRecipient(id, response, note, manual)`, `calloutSentTimes(companyId)`, `addOptout(companyId, keys)`, `isOptedOut(companyId, keys)`.

- [ ] **Step 1: tests "Base"**: activar `equipo` → activo 30 días; volver a activar `equipo` suma (≈60 días); activar `cuadrilla` → 30 días desde ahora; vencido → `active === false`. `addTeamMembers` con 205 filas en `equipo` → `added 200, full 5`. Persona dada de baja (por celular) reimportada → `optout 1`. `insertCallout` excluye bajas y genera tokens únicos de ≥ 32 caracteres. `answerRecipient` guarda respuesta y nota. Persona importada sin cuenta que después crea una con el mismo celular → en la convocatoria siguiente tiene `candidate_id`.
- [ ] **Step 2:** falla. **Step 3:** implementar. **Step 4:** pasa.

### Task 3: API de empresa, pago y admin (`server.js`)
**Files:** Modify `server.js`, `lib/demo.js` (empresa demo con plan `cuadrilla`, 12 personas, 1 convocatoria con respuestas), `tools/test-convoca.js` (parte "API", servidor de demo + Mercado Pago simulado como en `test-cosecha.js`, puertos 4672/4673).

**Rutas (todas exigen sesión de empresa y actúan sólo sobre `me.company.id`):**
- `GET /api/company/convoca` → `{ plan, until, active, reqPlan, plans: [{ id, name, price, maxMembers }], payEnabled, members, maxMembers }`.
- `POST|DELETE /api/company/convoca/request` `{ plan }` (si `payEnabled`, 400 "se paga con Mercado Pago").
- `POST /api/company/convoca/checkout` `{ plan }` → `{ url }`; pago `kind: 'convoca_equipo'|'convoca_cuadrilla'`, `days: 30`; en `settlePayment` activa y avisa a la empresa con `tryNotify` (a la empresa sí, como hoy).
- `GET /api/company/convoca/team`; `POST …/team/import` `{ csv, consent }` → `{ added, skipped, errors }`; `POST …/team/from-applicants` `{ jobId?, stage? }`; `DELETE …/team/:id`; `DELETE …/team`.
- `GET /api/company/convoca/callouts`; `POST …/callouts` `{ title, message, deadline?, group? | memberIds? }` → valida con `checkSend`, crea, avisa con `store.notify('candidate', id, { kind: 'convocatoria', title: '<Empresa> te convoca', body: title, link: '/convocatoria/<token>' })` + `pushTo`, marca `notified`; devuelve el detalle.
- `GET …/callouts/:id` → recipientes con `waUrl` (sólo a quien no fue avisado por WorkUco y no se dio de baja) y totales; `POST …/callouts/:id/recipients/:rid` `{ response: 'voy'|'no'|null }` (marca a mano).
- Sin plan activo: GET de equipo y convocatorias andan; import, from-applicants y crear devuelven 402 "Activá un plan de Convocatoria".
- Admin (API **y** UI en `panel.js`, igual que el Pack Cosecha): `convocaEquipoPrice`, `convocaCuadrillaPrice`, `sellConvoca` en los ajustes de Pagos; `PATCH /api/admin/companies/:id` `{ convocaPlan: 'equipo'|'cuadrilla'|null }` activa 30 días o termina; la tabla de empresas muestra el plan vigente o el pedido con botones Activar Equipo / Activar Cuadrilla / Quitar.
- Si la lista tiene más personas que el plan vigente (bajó de Cuadrilla a Equipo), al enviar se rechaza con un mensaje claro.

- [ ] **Step 1: tests API**: sin plan → 402 al importar; pedir `equipo` → admin lo ve y lo activa; importar CSV sin `consent` → 400; con consent → `added`; crear convocatoria → los que tienen cuenta reciben notificación (fila en `notifications`) y en `push-outbox.jsonl`, **y `outbox.jsonl` (mail) no cambia durante el envío**; segunda convocatoria enseguida → 429 "10 minutos"; empresa demo B pidiendo `callouts/:id` de A → 404; checkout con Mercado Pago simulado + webhook → plan activo.
- [ ] **Step 2:** falla. **Step 3:** implementar (correr `npm test` entero apenas se toca `lib/demo.js`). **Step 4:** pasa y `npm test` entero en verde.

### Task 4: página pública de respuesta
**Files:** Modify `server.js` (HTML `/convocatoria/:token` con el mismo layout del sitio; `POST /api/convocatoria/:token` `{ response, note }`; `POST /api/convocatoria/:token/baja`), `lib/legal.js` (párrafo en privacidad), `tools/test-convoca.js`.

- Muestra empresa, título, mensaje, fecha límite y su respuesta actual; botones Voy / No puedo (≥ 44 px), nota ≤ 140 caracteres; "No quiero recibir más mensajes de <Empresa>".
- Cerrada si pasó `deadline` o 30 días desde que se creó: muestra "Convocatoria cerrada" y el POST devuelve 410. Token inexistente → 404 sin datos. `noindex`.
- Baja: `addOptout` con las claves de esa persona; desde ahí queda excluida.

- [ ] **Step 1: tests**: GET con token válido contiene el nombre de la empresa y "a través de WorkUco", y no el celular de otra persona; responder `voy` con nota → la empresa lo ve; deadline pasado → 410; baja → la próxima convocatoria no la incluye y reimportarla da `optout`.
- [ ] **Step 2–4:** falla → implementar → pasa.

### Task 5: pestaña "Convocatorias" en el panel
**Files:** Modify `public/panel.html` (botón de nav `data-tab="callouts"` + sección), `public/panel.js` (render), `public/styles.css` (estilos), `tools/test-convoca.js` (que `/panel` incluya la pestaña).

- Sin plan: tarjeta de venta con los dos planes (precio, personas, "cómo llega": campanita y celular a quien tiene cuenta; WhatsApp armado para el resto) y botón Pagar o Pedir; si ya pidió, "Te contactamos para activarlo".
- Con plan: (1) **Mi equipo**: contador `n / máx`, subir CSV con casilla de consentimiento, "Sumar postulantes" (aviso + etapa), lista con grupo, cuenta sí/no, borrar. (2) **Nueva convocatoria**: título, mensaje con contador, fecha límite opcional, destinatarios (todos o grupo), resumen "Le llega por WorkUco a X · Por WhatsApp a Y", Enviar. (3) **Enviadas**: tarjetas con ✅ Voy / ❌ No puedo / ⏳ Sin respuesta, filtros, botón "Abrir WhatsApp" por persona y marcar a mano.
- El CSV se lee como ArrayBuffer: `TextDecoder('utf-8', { fatal: true })` y si falla `windows-1252` (Excel en español).
- `sw.js` no debe cachear `/convocatoria/*`.
- Visual audaz dentro de la marca (skill `impeccable`).

- [ ] **Step 1:** test de que `/panel` sirve la pestaña. **Step 2–4:** implementar → pasa.

### Task 6: revisión y pruebas finales
- [ ] `npm test` en verde.
- [ ] Revisión de Codex (`codex-review`, sólo lectura); decidir y aplicar.
- [ ] Servidor local con `WORKUCO_DEMO=1 WORKUCO_MAIL_FAKE=1 WORKUCO_PUSH_FAKE=1 WORKUCO_DATA=<temporal>`; recorrer el flujo y sacar capturas (panel sin plan, equipo, nueva convocatoria, enviadas, página de respuesta en celular).
