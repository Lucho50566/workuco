/**
 * Pruebas de lib/turnos.js (horarios libres, configuración, textos) y del WhatsApp con mensaje de la guía.
 *   node tools/test-turnos-lib.js
 */
'use strict';
const T = require('../lib/turnos');
const P = require('../lib/places');

let ok = 0; let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { ok++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} ${extra}`); }
}
/* instante (ms) de una hora de Mendoza */
const ar = (day, hhmm) => T.instant(day, T.toMin(hhmm));

console.log('Fechas en hora de Mendoza');
check('hoy en Mendoza a las 23:30 (02:30 UTC del día siguiente)', T.todayAR(Date.UTC(2026, 11, 17, 2, 30)) === '2026-12-16');
check('hoy en Mendoza a las 00:10', T.todayAR(Date.UTC(2026, 11, 17, 3, 10)) === '2026-12-17');
check('día válido', T.validDay('2026-12-31') && !T.validDay('2026-02-30') && !T.validDay('mañana'));
check('sumar días cruza el año', T.addDays('2026-12-31', 1) === '2027-01-01');
check('día de la semana', T.weekday('2026-12-16') === 3);
check('etiqueta de fecha', T.dateLabel('2026-12-16') === 'miércoles 16/12', T.dateLabel('2026-12-16'));

console.log('Configuración');
const FUT = T.addDays(T.todayAR(), 10);
const raw = {
  enabled: true,
  services: [{ name: 'Corte', minutes: 30, price: 8000 }, { name: 'Color', minutes: 90, price: '15.000' }, { name: '', minutes: 20 }, { name: 'Raro', minutes: 2 }],
  week: { lun: [['09:00', '13:00'], ['16:00', '20:00']], mie: [['09:00', '13:00'], ['16:00', '20:00']], sab: [['09:00', '12:00']], dom: [['10:00', '09:00']] },
  closed: [FUT, 'cualquiera', '2020-01-01'], step: 30, minNotice: 60, daysAhead: 14,
};
const v = T.normalizeSettings(raw);
check('servicio con duración inválida avisa', !v.ok && /Raro/.test(v.errors.services || ''));
const good = T.normalizeSettings({ ...raw, services: raw.services.slice(0, 3) });
check('configuración válida', good.ok, JSON.stringify(good.errors));
const S = good.data;
check('servicios sin nombre se descartan y reciben id', S.services.length === 2 && S.services[0].id === 's1' && S.services[1].id === 's2');
check('precio con puntos se entiende', S.services[1].price === 15000);
check('tramo que no cierra después de abrir se descarta', S.week.dom.length === 0);
check('fechas cerradas: sólo válidas y no viejas', S.closed.includes(FUT) && !S.closed.includes('2020-01-01') && S.closed.length === 1);
check('sin servicios no se puede activar', !T.normalizeSettings({ ...raw, services: [] }).ok);
check('sin días no se puede activar', !T.normalizeSettings({ ...raw, week: {} }).ok);
check('apagado se guarda aunque esté incompleto', T.normalizeSettings({ enabled: false }).ok);
check('paso y anticipación fuera de lista vuelven al valor por defecto', T.normalizeSettings({ step: 7, minNotice: 5 }).data.step === 30 && T.normalizeSettings({ minNotice: 5 }).data.minNotice === 60);
const def = T.defaultSettings({ mode: 'horario', days: { lun: [['08:00', '12:00']] } });
check('la configuración inicial copia el horario de la ficha', def.week.lun[0][0] === '08:00' && def.week.mar.length === 0 && !def.enabled);
check('sin horario arranca de lunes a sábado', T.defaultSettings(null).week.vie.length === 2 && T.defaultSettings(null).week.dom.length === 0);

console.log('Horarios libres');
const now = ar('2026-12-14', '08:00'); /* lunes 8:00 */
const lun = T.freeSlots(S, '2026-12-14', 30, [], now);
check('lunes: mañana y tarde, con el descanso', lun[0] === '09:00' && lun.includes('12:30') && !lun.includes('13:00') && lun.includes('16:00') && lun[lun.length - 1] === '19:30', lun.join(','));
check('servicio largo no se pasa del cierre', !T.freeSlots(S, '2026-12-14', 90, [], now).includes('12:00') && T.freeSlots(S, '2026-12-14', 90, [], now).includes('11:30'));
const busy = [[T.toMin('10:00'), T.toMin('10:30')]];
const withBusy = T.freeSlots(S, '2026-12-14', 60, busy, now);
check('no pisa un turno tomado', !withBusy.includes('09:30') && !withBusy.includes('10:00') && withBusy.includes('09:00') && withBusy.includes('10:30'), withBusy.join(','));
check('anticipación mínima: a las 9:40 el primer turno es 11:00', T.freeSlots(S, '2026-12-14', 30, [], ar('2026-12-14', '09:40'))[0] === '11:00');
check('día que no atiende: nada', T.freeSlots(S, '2026-12-15', 30, [], now).length === 0);
check('día cerrado: nada', T.freeSlots({ ...S, closed: ['2026-12-16'] }, '2026-12-16', 30, [], now).length === 0);
check('día pasado: nada', T.freeSlots(S, '2026-12-12', 30, [], now).length === 0);
check('más allá de los días permitidos: nada', T.freeSlots(S, '2026-12-28', 30, [], now).length === 0 && T.freeSlots(S, '2026-12-26', 30, [], now).length > 0);
check('cerca de la medianoche: "hoy" es el día de Mendoza', T.freeSlots(S, '2026-12-14', 30, [], Date.UTC(2026, 11, 15, 2, 0)).length === 0);
check('apagado: nada', T.freeSlots({ ...S, enabled: false }, '2026-12-14', 30, [], now).length === 0);
check('turno permitido', T.slotAllowed(S, '2026-12-14', '09:30', 30, [], now));
check('turno en el descanso no permitido', !T.slotAllowed(S, '2026-12-14', '14:00', 30, [], now));
check('turno fuera de la grilla no permitido', !T.slotAllowed(S, '2026-12-14', '09:10', 30, [], now));
check('superposición', T.overlaps(600, 630, busy) && !T.overlaps(630, 660, busy) && !T.overlaps(570, 600, busy));

console.log('Datos del cliente y textos');
check('cliente válido', T.validateClient({ name: 'Sofía Gómez', phone: '2622 15 555123' }).ok);
check('cliente sin celular', !T.validateClient({ name: 'Sofía', phone: '123' }).ok);
check('nombre sin etiquetas', T.validateClient({ name: '<b>Ana</b>', phone: '2622555123' }).data.name.indexOf('<') === -1);
const b = { id: 't1', name: 'Sofía Gómez', serviceName: 'Corte', day: '2026-12-16', startMin: 600, endMin: 630 };
check('confirmación por WhatsApp', /Hola Sofía/.test(T.confirmText('Pelu Ana', b)) && /miércoles 16\/12 a las 10:00/.test(T.confirmText('Pelu Ana', b)));
check('recordatorio dice "mañana"', /mañana a las 10:00/.test(T.reminderText('Pelu Ana', b, ar('2026-12-15', '18:00'))));
check('link de WhatsApp al cliente', T.waUrl('2622555123', 'hola') === 'https://wa.me/5492622555123?text=hola' && T.waUrl('', 'x') === '');
const cal = T.calendarLinks(b, { name: 'Pelu Ana', address: 'San Martín 1', localities: ['Tunuyán'] }, 'https://x/turno/1');
check('Google Calendar en hora UTC correcta (10:00 Mendoza = 13:00 UTC)', /dates=20261216T130000Z\/20261216T133000Z/.test(cal.google));
check('archivo de calendario', /BEGIN:VEVENT/.test(cal.ics) && /DTSTART:20261216T130000Z/.test(cal.ics) && /LOCATION:San Martín 1\\, Tunuyán\\, Mendoza/.test(cal.ics));

console.log('WhatsApp con mensaje de la guía');
const dec = (u) => decodeURIComponent((u.split('?text=')[1]) || '');
check('waLink sin texto sigue igual', P.waLink('2622 555123') === 'https://wa.me/5492622555123');
const wa = P.waLink('2622 555123', P.waText({ name: 'Pizzería Sol', section: 'comida', category: 'Pizzería' }));
check('comida pide el menú y dice WorkUco', /WorkUco \(workuco\.com\.ar\)/.test(dec(wa)) && /menú/.test(dec(wa)));
check('oficio nombra el rubro', /servicio de gasista/.test(P.waText({ name: 'X', section: 'oficios', category: 'Gasista' })));
check('servicio dice el nombre', /lo que ofrecen en Lavadero Sur/.test(P.waText({ name: 'Lavadero Sur', section: 'servicios', category: 'Lavadero' })));
check('con turnos pide turno', /turno/.test(P.waText({ name: 'Pelu', section: 'servicios' }, { booking: true })));
check('"atiende con turno" también pide turno', /turno/.test(P.waText({ name: 'Pelu', section: 'servicios', hours: { mode: 'turno' } })));

console.log(`\n${ok} ok, ${fail} fallas`);
process.exit(fail ? 1 : 0);
