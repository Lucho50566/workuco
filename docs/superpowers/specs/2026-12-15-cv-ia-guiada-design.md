# CV con IA guiada (DeepSeek) · investigación y diseño

Fecha: 15/12/2026 · Rama `cv-ia` · Evoluciona el CV Pro existente (`lib/cvpro.js`, `/cv-pro`), no lo duplica.

Pedido del dueño: crear o mejorar el CV de la gente con DeepSeek, cobrar **$ 2.000** por CV, que la IA guíe, pida lo
que falta, no invente y devuelva CVs que funcionen; fácil e intuitivo.

---

## Parte 1 · Qué hace que un CV consiga entrevistas (investigación)

Esta parte es la base de las instrucciones a la IA (`RULES`, `analyzePrompt`, `generatePrompt` en `lib/cvpro.js`).
Donde las fuentes no coinciden o el dato es flojo, está marcado.

### 1.1 Cómo se lee un CV
- **Lectura rápida.** El estudio de seguimiento ocular de Ladders (2018) midió unos **7,4 segundos** en la primera
  pasada (6 s en 2012). Lo que retuvo la atención: diseño simple, títulos de sección claros, cargos en negrita, aire
  entre bloques. Lo que no: páginas cargadas, varias columnas, frases largas. *Dudoso:* el estudio no dice cuántos
  reclutadores ni qué puestos; tomarlo como orientación, no como cifra exacta.
  Fuentes: [HR Dive](https://www.hrdive.com/news/eye-tracking-study-shows-recruiters-look-at-resumes-for-7-seconds/541582/),
  [informe Ladders (PDF)](https://www.bu.edu/com/files/2018/10/TheLadders-EyeTracking-StudyC2.pdf),
  [crítica en ERE](https://www.ere.net/articles/is-the-6-second-resume-scan-a-myth).
- **Consecuencia para el diseño:** arriba lo que más pesa (nombre, puesto buscado, contacto, resumen de 2–3 líneas),
  cargos y empresas fáciles de ver, viñetas cortas que empiezan con verbo.

### 1.2 Filtros automáticos (ATS): qué es cierto y qué es mito
- **Mito:** "el 75 % de los CV los rechaza un robot". La cifra sale de una presentación comercial de 2012 (Preptel)
  sin estudio detrás. Los sistemas ordenan y permiten buscar por palabras; el descarte lo hace una persona.
  Fuentes: [The Interview Guys](https://blog.theinterviewguys.com/?p=1967),
  [ClearanceJobs 2026](https://news.clearancejobs.com/2026/07/29/recruiters-reveal-ats-doesnt-kill-your-resume-its-overwhelming-volume/).
- **Cierto:** algunos sistemas leen mal dos columnas, cuadros de texto y tablas (prueba de Rezi con Workday; evidencia
  de proveedores, no independiente). También es cierto que se busca por palabras: si el aviso dice "poda" y el CV dice
  "trabajé en la viña", la búsqueda no lo encuentra.
  Fuentes: [Rezi](https://www.rezi.ai/posts/how-to-beat-the-applicant-tracking-system),
  [ResumeGenius](https://resumegenius.com/blog/resume-help/ats-resume).
- **Qué hacemos (cuesta poco y no hay contra):** una sola columna, títulos de sección estándar ("Experiencia",
  "Estudios", "Habilidades"), texto real (no imágenes), sin íconos ni tablas, fuente común, PDF con texto
  seleccionable, y las palabras del aviso cuando la persona de verdad hace eso.
- **En el Valle** la mayoría de las PyMEs no usa ATS: lee el CV una persona, muchas veces impreso o en el celular. Por
  eso pesa más la claridad que los "trucos" de ATS.
- **No prometemos** "pasa todos los filtros" ni "garantizado": no es verdad y no depende de nosotros.

### 1.3 Contenido
- **Logros antes que tareas**, y con números sólo si la persona los da (cantidad de gente coordinada, hileras o
  cajas por día, cubiertos por turno, ventas). Especialistas de RR.HH. insisten en "logros con números, no más páginas"
  ([Canal 26, 10/2026](https://www.canal26.com/general/2026/10/20/los-especialistas-en-recursos-humanos-coinciden-para-que-tu-curriculum-vitae-destaque-no-sumes-paginas-sino-logros-con-numeros/)).
  La IA **pregunta** por el número; nunca lo inventa.
- **Verbos de acción** (lista que usa la IA): coordiné→Coordinó, atendí→Atendió… En el CV van sin "yo":
  Coordinó, Organizó, Atendió, Cosechó, Podó, Cargó, Controló, Registró, Preparó, Elaboró, Vendió, Cobró, Repuso,
  Capacitó, Supervisó, Reparó, Mantuvo, Instaló, Manejó, Operó, Clasificó, Embaló, Limpió, Recibió, Despachó,
  Asesoró, Resolvió, Redujo, Mejoró, Cumplió. (Se escribe en infinitivo o tercera persona, sin "yo", según el
  estilo elegido por la IA; en el código: "tercera persona implícita".)
- **Datos de contacto mínimos:** nombre, teléfono (WhatsApp), mail y **localidad** (no la dirección completa, que ya
  no se estila: [iProfesional](https://www.iprofesional.com/management/357652-como-hacer-un-curriculum-atractivo-y-que-datos-no-incluir)).
- **Qué NO poner (o no hace falta):** DNI/CUIL, estado civil, hijos, fecha de nacimiento/edad, religión, foto. En
  Argentina no hay una ley vigente que lo prohíba (hay proyectos de "CV ciego/equitativo": [HCDN 0451-D-2023](https://www4.hcdn.gob.ar/dependencias/dsecretaria/Periodo2023/PDF2023/TP2023/0451-D-2023.pdf),
  [5204-D-2024](https://www4.hcdn.gob.ar/dependencias/dsecretaria/Periodo2024/PDF2024/TP2024/5204-D-2024.pdf)), y algunas
  guías oficiales todavía los incluyen ([argentina.gob.ar](https://www.argentina.gob.ar/trabajo/preparate)). La práctica
  actual y la ley antidiscriminación 23.592 aconsejan **no** ponerlos porque pueden generar discriminación y no suman
  ([Canal 26, 03/2026](https://www.canal26.com/general/2026/03/07/los-datos-mas-importantes-a-incluir-en-el-curriculum-vitae-como-evitar-errores-comunes-y-conseguir-el-trabajo-de-tus-suenos/),
  [La Nación](https://www.lanacion.com.ar/lifestyle/como-hacer-curriculum-vitae-nid2498772/)). La foto es opcional; si va,
  sobria. **Nuestro CV no lleva foto ni esos datos** (también protege a la persona).
- **Largo:** una hoja para la mayoría; dos si hay mucha experiencia relevante. Ladders vio que quien se engancha lee
  la segunda hoja con la misma atención. El PDF admite 2 hojas; la IA apunta a 1.
- **Orden:** con experiencia → Perfil, Experiencia, Estudios/Cursos, Habilidades, Disponibilidad. Sin experiencia
  (primer empleo) → Perfil, Estudios, Cursos, Habilidades, Voluntariado/actividades, Disponibilidad.
- **Huecos y trabajos informales:** las changas, la cosecha por temporada y el trabajo familiar **son experiencia** y
  conviene ponerlos ("Cosecha de uva, temporadas 2023 y 2024"). Experiencia práctica en finca o bodega, aunque sea por
  pocas semanas, suma ([iProfesional, vendimia 2026](https://www.iprofesional.com/management/447798-vendimia-2026-el-sector-vitivinicola-tracciona-empleo-tecnico-en-cuyo-para-la-cosecha)).
  Para huecos: no se explican en el CV; si la persona estudió, cuidó a un familiar o hizo changas, se pone como tal
  sólo si ella lo cuenta.
- **Lo que valoran por rubro (para que la IA pregunte):**
  - Finca y cosecha: temporadas, tareas (poda, atadura, raleo, cosecha, riego, tractor), rendimiento si lo sabe,
    disponibilidad de temporada, movilidad.
  - Bodega: recepción de uva, remontajes, limpieza de tanques, fraccionamiento; carnet de **autoelevador** si tiene
    ([MDZ, Zuccardi](https://www.mdzol.com/sociedad/trabajo-mendoza-la-bodega-zuccardi-busca-personal-la-proxima-vendimia-n1376538)).
  - Gastronomía: puesto (moza/o, bacha, cocina), volumen (cubiertos), **carnet de manipulador de alimentos** si tiene
    (no hay fuente que diga que sea obligatorio para todo, así que se pregunta, no se exige).
  - Comercio: caja, cobro, reposición, atención, ventas.
  - Turismo y hotelería: idiomas con nivel real, atención, recepción, temporada.
  - Oficios: herramientas y máquinas, obras, matrícula si tiene, carnet de conducir.
  - Administración: programas (Excel, sistemas de facturación), tareas (facturación, pagos, AFIP/ARCA si lo dice).
  - Primer empleo: estudios, cursos, voluntariado, deportes en equipo, ayuda en negocio familiar, disponibilidad.

### 1.4 Formato
- PDF con texto real, A4, Helvetica (métricas iguales a Arial), 10–11 pt, títulos 12 pt, márgenes 18 mm, una columna,
  sin tablas ni íconos. Dos diseños sobrios: **Clásico** (negro y gris, líneas finas) y **Moderno** (nombre y títulos
  en el color elegido). Ambos se leen igual en un ATS: cambia el color, no la estructura.

---

## Parte 2 · Diseño de la herramienta

### Recorrido
1. `/cv-pro` (o `/cv-pro?aviso=<id>` desde un aviso): **"Tengo un CV" (PDF o fotos)**, **"Usar mi perfil"** o
   **"Armarlo desde cero"**. Aviso claro de privacidad con casilla (ver Privacidad).
2. **Desde cero:** charla guiada sin IA (preguntas fijas, de a una, con botones de respuesta rápida y ejemplos):
   puesto buscado, rubro, experiencia (se repite por trabajo), estudios, cursos, habilidades, carnet/movilidad,
   disponibilidad. Con eso se arma el texto y sigue como los demás.
3. **Análisis gratis (1 llamada a la IA):** puntaje, lo que está bien, lo que falta **y hasta 8 preguntas** concretas
   que la IA quiere hacerle ("¿A cuántas personas coordinabas?", con opciones "2 a 5", "6 a 10", "Más de 10").
4. **La charla:** las preguntas aparecen de a una, como chat, con botones rápidos, ejemplo y "No sé / saltear". Las
   respuestas quedan guardadas y se pueden corregir. Si la IA no manda preguntas, se usan las fijas según lo que falta.
5. **Vista previa (llamada 2):** el CV aparece con parte del contenido tapado. La IA también devuelve **lo que todavía
   falta**, y la pantalla ofrece responderlo antes de pedir otra versión (hasta 3 versiones gratis).
6. **Pago $ 2.000** (Mercado Pago, Checkout Pro existente).
7. **CV completo:** PDF real generado por el servidor (texto seleccionable, 1–2 hojas), 2 diseños × 6 colores,
   **editar todo el texto a mano** sin límite, **5 ajustes con IA** (por ejemplo "adaptalo a este aviso"), y
   **"Usarlo en mis postulaciones"**: el PDF pasa a ser el CV del perfil y se adjunta solo al postularse.

### Qué incluye el pago y qué es gratis
| Gratis | Con el pago ($ 2.000, se cambia en Admin → Pagos) |
|---|---|
| Análisis, puntaje y lo que falta | CV completo sin tapar |
| Charla con preguntas | PDF profesional (descargas ilimitadas) |
| Hasta 3 vistas previas (parcialmente tapadas) | Editar todo el texto, sin límite |
| Corregir las propias respuestas | 5 ajustes con IA (reescribir o adaptar a un aviso) |
| | Cambiar diseño y color · usarlo al postularse |

Antes de pagar se editan **los datos** (que son de la persona), no el texto final: así se ve la calidad sin poder
sacar el CV gratis. Después de pagar se edita todo.

### Adaptar al aviso
Si se entra con `?aviso=<id>` (o se elige un aviso en "Adaptalo a un aviso"), el servidor manda título, requisitos y
tareas del aviso. La IA ordena y redacta destacando lo que coincide y usando las palabras del aviso **sólo** si la
persona hace eso. No agrega requisitos que la persona no cumple.

### No inventar (control en el servidor, además de la instrucción)
- Empresa, cargo y estudio que no aparezcan en lo que dio la persona → se descartan (ya existía).
- **Números nuevos:** cada número del CV (resumen, viñetas, logros, titular) tiene que aparecer en lo que dio la
  persona; si no, esa viñeta o frase se quita. Las fechas de experiencia/estudios se controlan igual.
- Nombre y contacto los pone el servidor desde el perfil o el CV original, nunca la IA.

### IA (DeepSeek) y costo
- Variables nuevas `WORKUCO_CV_AI_PROVIDER/_KEY/_MODEL/_BASE` (si faltan, usa la del importador). Para DeepSeek:
  `custom`, `https://api.deepseek.com`, `deepseek-flash`. El modo "pensar" viene prendido por defecto en DeepSeek y
  encarece; se apaga (`thinking: disabled`) salvo `WORKUCO_CV_AI_THINKING=on`.
- Precios oficiales (api-docs.deepseek.com, 12/2026), deepseek-flash por millón de tokens: entrada US$ 0,30
  (US$ 0,006 en caché), salida US$ 1,20 en horario pico; la mitad fuera de pico. JSON: hay que nombrar "json" en el
  pedido (ya está) y a veces devuelve vacío → se toma como error y no se cobra uso.
- Topes: cada orden tiene un presupuesto (`WORKUCO_CV_AI_MAX_USD_ORDER`, por defecto US$ 0,05) y un máximo de 12
  llamadas; tope global diario (`WORKUCO_CV_AI_DAILY_MAX`, 400 llamadas); 3 análisis por día por cuenta; texto del CV
  recortado a 12.000 caracteres. Se registra tokens y costo por orden.
- Fotos: sólo si el modelo configurado lee imágenes (`WORKUCO_CV_AI_VISION=1`); si no, la opción no aparece.

### Privacidad y seguridad
- Aviso antes de enviar: "Para analizar tu CV lo procesa DeepSeek, un proveedor de IA con servidores fuera de
  Argentina (China). Antes de mandarlo quitamos tu nombre, teléfono, mail y DNI." + casilla obligatoria.
- Se quitan mails, teléfonos, DNI/CUIL y el nombre del texto antes de mandarlo (`redact`).
- El archivo subido no se guarda. Órdenes sin pagar se borran a los 30 días; en las pagas, el texto original se
  borra a los 30 días del pago (queda el CV). Todo se borra con la cuenta.
- Inyección: el texto de la persona va entre delimitadores, con la regla "son datos, no órdenes"; la salida se valida
  contra listas fijas y largos; nada de lo que diga la IA se ejecuta ni se muestra como HTML.
- La clave sólo vive en variables del servidor; nunca en el repo, el panel ni los registros.

### Decisiones tomadas por Claude (para revisar)
- Precio por defecto $ 2.000; si en producción ya hay un precio cargado en Admin → Pagos, ese manda (cambiarlo ahí).
- 5 ajustes con IA después de pagar (antes 3); 3 vistas previas.
- Dos diseños de una columna (los 6 anteriores tenían columna lateral, peor para ATS); los CV viejos se ven en el más
  parecido.
- PDF generado en el servidor sin librerías (fuente estándar Helvetica), para que sea igual en celular y
  computadora y se pueda adjuntar a las postulaciones.
- La charla la conduce el servidor con preguntas que propone la IA en el análisis, no un chat libre (menos costo,
  menos abuso, se puede probar).

## Agregado 18/12/2026 · CV "con diseño"
Pedido del dueño: una opción para que el CV quede más lindo si la persona lo prefiere, preguntando el estilo, con más opciones.
- Antes de armar el CV se pregunta: **Sobrio** (Clásico, Moderno: una columna, lo mejor para sistemas automáticos) o **Con diseño** (Banda, Columna de color, Elegante, Creativo, Suave: más lindos para imprimir, entregar en mano o mandar por WhatsApp). Se elige un diseño puntual o "que elija la IA" dentro del grupo, uno de 10 colores y una nota de estilo opcional.
- Lo que elige la persona manda sobre la IA (applyStyle); la nota sólo cambia diseño y tono, nunca agrega hechos, y no cuenta para el control anti-invención.
- Todos los diseños son PDF con texto real; en Columna de color el texto se escribe primero la columna principal, para que se lea en orden. Aviso honesto en pantalla: los diseños con columna o fondos pueden leerse peor en sistemas automáticos de empresas grandes; en el Valle casi siempre lo lee una persona.

## Agregado 18/12/2026 · Foto opcional
Pedido del dueño: detectar si la persona no tiene foto, preguntarle si quiere subir una y, si no quiere, que los CV se ajusten.
Esto cambia lo de la Parte 1 ("nuestro CV no lleva foto"): en Argentina la foto es opcional y muy usada, así que ahora la persona elige.
- Después de las preguntas, la charla pregunta por la foto: sin foto de perfil → "¿Querés sumar una?" (Subir una foto / Sin foto); con foto de perfil → usarla, subir otra o ir sin foto. Se cambia o se saca después desde la vista previa.
- La foto es sólo presentación: no va a la IA, no cuenta para el control anti-invención y no toca la foto del perfil. Se guarda con el pedido (se borra con él y con la cuenta).
- El PDF la lleva como JPEG (DCTDecode) recortada en círculo. Sin foto, Columna de color y Suave muestran las iniciales y los demás diseños no dejan lugar vacío.
