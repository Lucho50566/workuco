# Convocatoria masiva · diseño

## Por qué
Idea de una persona de RR. HH.: cuando una empresa ya tiene su equipo (por ejemplo, 200 personas de una cuadrilla o de
la temporada) y surge un trabajo, hoy le escribe a cada una por separado. Con la convocatoria masiva elige a quiénes
convocar y les manda el mismo mensaje con un clic desde WorkUco, y ve quién respondió "Voy" o "No puedo".
Se vende como **mensualidad**: una herramienta más, simple de explicar, porque hoy hay pocas empresas que publican
directamente.

## Decisiones del dueño (04/12/2026)
1. **Quiénes reciben:** los postulantes de la empresa (por aviso o etapa, incluidos los cargados a mano) **y una lista
   propia** que la empresa sube en un archivo CSV (planilla): nombre, mail, celular y un grupo opcional.
2. **Por dónde llega (cambio del 04/12: sin mail, para no tener costos):** sólo por la página.
   - Quien tiene **cuenta en WorkUco** recibe la convocatoria en la campanita y, si activó los avisos, en el celular
     (gratis). Con un clic les llega a todas esas personas.
   - Para el resto, botón **"Abrir WhatsApp"** con el mensaje ya escrito (con su link de respuesta); la empresa lo
     manda a mano, persona por persona, desde su propio WhatsApp. El mensaje invita a crear la cuenta en WorkUco para
     recibir las próximas convocatorias al toque, así con el tiempo más gente queda "a un clic".
   - **No** hay mail, ni WhatsApp automático (riesgo de bloqueo del número), ni API oficial de Meta (cobra por
     mensaje). Se puede sumar más adelante.
3. **Dos planes, de 30 días, pagados por Mercado Pago:**
   | Plan | Precio | Personas en la lista |
   |---|---|---|
   | Convocatoria Equipo | $ 15.000 | 200 |
   | Convocatoria Cuadrilla | $ 30.000 | 500 |
   En los dos: convocatorias sin tope de cantidad, pero **una cada 10 minutos y 3 por día** como máximo.
   El admin cambia los precios en "Pagos". **Se cobra desde el día uno** (no entra en el "modo lanzamiento" gratis).
4. **Respuesta:** cada persona tiene un **link propio**, sin cuenta ni contraseña, con quién la convoca, el mensaje,
   botones grandes **Voy / No puedo**, nota opcional corta y **"No quiero recibir más mensajes de esta empresa"**.
   El link va en la notificación y dentro del texto de WhatsApp. La empresa ve los totales, filtra
   (Todos / Voy / No puedo / Sin respuesta), puede **marcar a mano** a quien contestó por teléfono y puede poner una
   **fecha límite**: pasada esa fecha, el link muestra "Convocatoria cerrada".

## Objetivos
- Una pestaña nueva **"Convocatorias"** en el panel de empresa, con tres partes: Mi equipo, Nueva convocatoria y
  Convocatorias enviadas.
- Se cobra igual que el Pack Cosecha: pago único por Mercado Pago que deja el plan activo 30 días (se suma si ya estaba
  activo). Pasarse al plan grande con días vigentes: el plan grande empieza ahora y dura 30 días (no se prorratea).
  Sin Mercado Pago listo, la empresa **pide** el plan y el admin lo activa a mano desde el admin (igual que el Pack
  Cosecha).

## No objetivos
- Mail, WhatsApp automático o por API, SMS.
- Débito automático (suscripción de Mercado Pago).
- Chat ida y vuelta: la respuesta es Voy / No puedo + una nota.
- Seguimiento de "leído" (píxeles de apertura).

## Anti-objetivos (sería un fracaso aunque ande)
- Que se pueda usar para mandar publicidad o spam a gente que no es del equipo.
- Que le llegue algo a quien se dio de baja.
- Que una persona vea datos de otras (la página del link sólo muestra lo suyo).
- Textos que prometan alcance o volumen que no existe.

## Cumplimiento (Ley 25.326 y anti-abuso)
- Al subir un CSV la empresa marca: *"Declaro que estas personas forman parte de mi equipo y aceptaron que las contacte
  por este medio"*. Sin esa marca no se importa. WorkUco guarda esa lista sólo para que la empresa convoque (actúa
  como encargado del tratamiento); la empresa puede borrar personas o la lista entera.
- Cada mensaje dice **quién lo manda** ("{Empresa} te convoca a través de WorkUco") y tiene **cómo darse de baja**.
- La baja es **por empresa** y queda registrada por mail y por celular normalizados, para que no vuelva a entrar
  aunque la empresa la importe de nuevo. A esa persona no le llega nada por ningún canal y en la lista figura como
  "Se dio de baja" (sin botón de WhatsApp).
- Topes: personas por plan, 1 cada 10 min, 3 por día. Mensaje de hasta 1.000 caracteres y título
  de hasta 80. Sin links ni HTML del lado de la empresa (texto plano; los links se muestran como texto).
- El link de respuesta usa un token largo al azar; deja de aceptar respuestas tras la fecha límite o a los 30 días.
- Política de privacidad: un párrafo nuevo que explica esta función.

## Partes (propuesta de construcción, decisiones de Claude)
- **Datos (`lib/store.js`):**
  - `team_members` (empresa, nombre, mail (sólo para reconocer su cuenta), celular, grupo, persona con cuenta si coincide, origen `csv|postulante`, alta).
  - `callouts` (empresa, título, mensaje, fecha límite, creada).
  - `callout_recipients` (convocatoria, miembro, token, canales usados, respuesta, nota, respondida, marcada a mano).
  - `callout_optouts` (empresa, clave = mail o celular normalizado, fecha).
  - En `companies`: `convoca_plan`, `convoca_until`, `convoca_req_at`.
- **Lógica pura (`lib/convoca.js`, con tests):** leer el CSV (separador `,` o `;`, encabezados flexibles, deduplicar
  por mail o celular, avisar filas inválidas), normalizar celulares argentinos para `wa.me`, armar el texto del mensaje
  y de WhatsApp, calcular límites y si se puede enviar.
- **API (`server.js`):** estado del plan, pedir o pagar el plan, equipo (listar, importar CSV, sumar postulantes,
  borrar), crear o enviar convocatoria, ver respuestas, marcar a mano; página pública `/convocatoria/<token>` con
  POST de respuesta y baja. Los pagos `convoca_equipo` y `convoca_cuadrilla` entran por el webhook existente.
- **Panel:** pestaña nueva; si no hay plan, una tarjeta de venta con los dos planes (sólo verdad: qué incluye, sin
  promesas de alcance).
- **Admin:** precios de los dos planes y "vender sí/no" en Pagos; activar o terminar el plan de una empresa.
- **Demo (`WORKUCO_DEMO=1`):** la empresa demo con el plan activo, un equipo de ejemplo y una convocatoria con respuestas.

## Queda para quien construye
Textos finales, diseño visual dentro de la marca (noche, lima, crema, malbec, verde; Bricolage Grotesque), orden de
los pasos en la pantalla y los mensajes de error.
