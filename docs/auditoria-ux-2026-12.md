# Auditoría de estética y usabilidad — diciembre 2026

Recorrido completo del sitio público y de los paneles en celular (375 px) y escritorio (1280 px), con datos de demostración. Páginas: home (visitante y con sesión), `/buscar`, `/oferta/:id`, `/flyers` (Wik Works), `/changas`, `/cosecha`, `/vecinos`, `/guia`, ficha de la guía con turnos, `/cv-pro`, `/acceder` (entrar y registro), `/mi-perfil`, `/panel`, `/publicar`, `/empresas` y la 404.

Línea de base: `npm test` pasa entero (60 ok, 0 fail en el último bloque) y ninguna página tiene scroll horizontal ni errores de JavaScript. Los problemas son de jerarquía, de carga visual y de recorrido, no de cosas rotas.

## Resumen

El sistema visual es bueno y propio: noche, lima, crema, malbec y Bricolage, con la cordillera en capas. El problema principal es **la cantidad**. La home en celular mide **11.766 px** (13.066 px con sesión), unas 14 pantallas, y dice varias cosas dos o tres veces. Lo principal del sitio, ver ofertas y postularse, queda enterrado debajo de bloques secundarios. En las páginas internas se repite el mismo patrón en chico: etiquetas de más, filtros que ocupan media pantalla y botones de acción lejos de donde se necesitan.

## Prioridad 1 — impacto alto

1. **Home: las ofertas aparecen recién a ~4.000 px en el celular.** Orden actual: hero → cinta de rubros → banda CV con IA → bento "Mucho más que avisos" → recién ahí "Búsquedas abiertas". La banda de CV y el bento compiten con la búsqueda de empleo, que es lo principal. *Arreglo:* hero → ofertas → changas → CV con IA → bento.
2. **Home: contenido repetido.**
   - El bento ya tiene Changas, Guía, Vecinos y "¿Tenés que contratar?", y abajo hay una banda de changas, una franja de vecinos y una banda de la guía.
   - Wik Works aparece tres veces: el botón flotante, la tarjeta del bento y el botón al lado de "Ver todas".
   - "Lo que no te pasa en otros portales" y "Tu perfil hace el trabajo por vos" son dos bloques de explicación seguidos que dicen casi lo mismo que la banda final.
   - *Arreglo:* que el bento absorba vecinos y contratar, sacar la franja de vecinos, compactar la guía y unir las dos explicaciones en una. La tarjeta "¿Tenés que contratar?" queda en modo "Busco trabajo", porque es el camino de las empresas que no tocan el interruptor, y se oculta en "Quiero contratar", donde repite el hero.
3. **Cinta de rubros con movimiento reducido.** Con `prefers-reduced-motion` la cinta se apila y muestra **la lista dos veces**: es la copia oculta para el bucle, que queda visible. Resultado: un bloque lima de ~450 px con todos los rubros repetidos. Pasa a toda persona que tenga activada la reducción de movimiento en el celular. *Arreglo:* en ese modo, una sola fila deslizable con la copia oculta.
4. **Detalle del aviso en celular: "Postularme" está después de toda la descripción.** Aparece recién a ~1.700 px. Además, el botón flotante de Wik Works tapa el texto. *Arreglo:* barra fija abajo con sueldo y "Postularme", y sacar el botón flotante en el detalle.
5. **Pie de página de ~1.000 px en el celular, en todas las páginas.** Son tres columnas de enlaces apiladas, más los datos legales. *Arreglo:* enlaces en dos columnas y la leyenda de la Ley 25.326 más compacta. La leyenda es obligatoria y queda visible.

## Prioridad 2 — impacto medio

6. **`/buscar`: el orden de los controles está al revés.** Primero vienen el botón de Wik Works y el selector de orden, y después el buscador. En celular son cinco controles antes del primer resultado. *Arreglo:* primero el buscador, y orden y Wik Works en una fila chica debajo.
7. **`/buscar`: tarjetas con fondo desenfocado "barroso".** La portada desenfocada de fondo, con un velo poco opaco, da grises, rosas y verdes turbios y baja el contraste del texto chico ("por mes", "Hace 2 días"). *Arreglo:* un velo más firme que deje sólo un tinte del aviso.
8. **Etiquetas en mayúsculas encima de los titulares.** Rompen la regla de DESIGN.md ("el titular display alcanza") y suman ruido. Están en "CV PRO · CON IA QUE TE GUÍA" (`/cv-pro`), "GUÍA DEL VALLE" (`/guia`) y "CHANGAS DE VECINOS" (`/vecinos`). *Arreglo:* sacarlas; el título ya lo dice.
9. **`/vecinos`: los filtros ocupan media pantalla.** Son 11 pastillas en cuatro renglones (zona y rubro) antes de la lista, aunque la lista esté vacía. *Arreglo:* cada grupo en una fila deslizable.
10. **`/publicar`, paso 1, larguísimo en el celular.** Las 10 categorías van una por renglón (~450 px). *Arreglo:* grilla de dos columnas.
11. **Banda de CV con IA en el celular.** Mide ~900 px entre los tres pasos y la maqueta. *Arreglo:* maqueta más chica y pasos en renglones compactos.
12. **Empresas en la home.** En el celular son 7 renglones de alto completo. *Arreglo:* mostrar 4 y el enlace "Ver empresas".

## Prioridad 3 — detalles

13. Ofertas destacadas en la home: en el celular son 6 tarjetas altas (~1.700 px). Alcanzan 4 y "Ver todas".
14. El botón flotante de Wik Works sigue sobre el contenido en páginas donde estorba (detalle del aviso, guía). Conviene dejarlo sólo en home, buscar y changas.
15. Hay espacios desparejos entre bandas de la home: secciones con `padding-top:0` puesto a mano.
16. Accesibilidad: los objetivos táctiles y el contraste están bien en general. En `/buscar`, el texto gris chico sobre el fondo desenfocado no llega a AA (ver punto 7).

## Lo que funciona y se mantiene

- El hero de noche con la cordillera y los pueblos con su conteo real, y el interruptor de rol.
- Las tarjetas de changas en malbec, con pago, inicio y duración claros.
- El paso a paso de `/publicar`, el estado vacío de la guía con invitación a sumarse y el aviso de "no pagues por adelantado" en vecinos.
- Las cifras reales, sin inventar volumen.

## Fuera de alcance (anotado)

- El panel de empresa tiene una fila de pestañas sólo con íconos en el celular. Se entiende con el uso, pero conviene revisarla aparte, porque toca la lógica del panel.

## Estado (18/12/2026)

Medidas con datos de demostración:
- Home en celular: de 11.766 a 8.394 px (con sesión, de 13.066 a 9.361). En escritorio, de 7.646 a 6.162 px.
- "Búsquedas abiertas" empieza a 906 px y la primera oferta a 1.087 px, justo después del hero. Antes estaba a ~3.700 px.
- `/buscar`: el texto gris chico sobre el fondo de la tarjeta pasa de ~2,9:1 a ~5,2:1 de contraste en el peor caso (portada oscura). Ya llega a AA.

Resueltos: 1, 3, 4, 5, 6, 7, 8 (también la etiqueta "Turnos online" de la ficha), 9, 10, 12, 13 y 16.

A medias:
- 2: Wik Works queda dos veces en la home (botón flotante y tarjeta del bento); se sacó el botón del encabezado de ofertas. El botón flotante ya no aparece en avisos, guía, vecinos ni empresas (14).
- 11: la maqueta de la banda de CV es más baja en el celular; los tres pasos quedan como estaban.

Pendientes:
- 15: siguen dos `padding-top:0` en línea en la home.
- El panel de empresa (pestañas sólo con íconos) queda para otra vuelta.

Verificado: `npm test` en verde; sin scroll horizontal ni errores de consola en 375 y 1280 px. Se probó buscar, postularse de punta a punta (como visitante y con sesión), publicar, pedir turno, CV con IA y los filtros de vecinos.
