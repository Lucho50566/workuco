/**
 * Pruebas de lib/convoca.js (Convocatoria masiva): CSV, celulares, textos y límites.
 *
 *   node tools/test-convoca-lib.js
 */
'use strict';
const c = require('../lib/convoca');

let ok = 0; let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { ok++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} ${extra}`); }
}

console.log('— Planes —');
check('plan Equipo: $ 15.000 y 200 personas', c.PLANS.equipo.price === 15000 && c.PLANS.equipo.maxMembers === 200 && c.PLANS.equipo.name === 'Convocatoria Equipo');
check('plan Cuadrilla: $ 30.000 y 500 personas', c.PLANS.cuadrilla.price === 30000 && c.PLANS.cuadrilla.maxMembers === 500);
check('30 días', c.DAYS === 30);

console.log('— Celulares —');
const P = '5492615551234';
for (const raw of ['0261 15-555-1234', '+54 9 261 555 1234', '261 555 1234', '(0261) 155551234', '54 261 555-1234', '0054 9 261 5551234']) {
  check(`normPhone("${raw}")`, c.normPhone(raw) === P, c.normPhone(raw));
}
check('código de área de 4 dígitos con 15', c.normPhone('02622 15 123456') === '5492622123456', c.normPhone('02622 15 123456'));
check('número de Buenos Aires', c.normPhone('011 15 4444 5555') === '5491144445555', c.normPhone('011 15 4444 5555'));
check('muy corto: vacío', c.normPhone('123') === '');
check('vacío: vacío', c.normPhone('') === '' && c.normPhone(null) === '');

console.log('— Mails y claves de baja —');
check('normEmail en minúsculas', c.normEmail('  Juan@Mail.COM ') === 'juan@mail.com');
check('normEmail inválido: vacío', c.normEmail('juan@') === '' && c.normEmail('nada') === '');
check('optKeys con mail y celular', JSON.stringify(c.optKeys({ email: 'A@b.com', phone: '261 555 1234' })) === JSON.stringify(['e:a@b.com', `p:${P}`]));
check('optKeys sin datos: vacío', c.optKeys({}).length === 0);

console.log('— CSV —');
let r = c.parseCsv('﻿Nombre;Celular;Grupo\nJuan Pérez;0261 15 555 1234;Poda\n;;\nAna;;Poda\nJuan P;261 555 1234;\n');
check('una fila válida', r.rows.length === 1 && r.rows[0].name === 'Juan Pérez' && r.rows[0].phone === P && r.rows[0].group === 'Poda', JSON.stringify(r.rows));
check('Ana sin celular ni mail: error en la línea 4', r.errors.some((e) => e.line === 4), JSON.stringify(r.errors));
check('repetido: error en la línea 5', r.errors.some((e) => e.line === 5 && /repetid/i.test(e.reason)), JSON.stringify(r.errors));
check('la línea vacía no cuenta como error', !r.errors.some((e) => e.line === 3));
r = c.parseCsv('name,email,phone,group\n"Gómez, Ana",ANA@mail.com,,Cosecha\nLuis,,2622 123456,\n');
check('coma, comillas y encabezados en inglés', r.rows.length === 2 && r.rows[0].name === 'Gómez, Ana' && r.rows[0].email === 'ana@mail.com' && r.rows[1].phone === '5492622123456', JSON.stringify(r));
r = c.parseCsv('Apellido y nombre\tWhatsApp\tCuadrilla\r\nRosa Díaz\t2615551111\tA\r\n');
check('tabulaciones, CRLF y otros nombres de columna', r.rows.length === 1 && r.rows[0].phone === '5492615551111' && r.rows[0].group === 'A', JSON.stringify(r));
r = c.parseCsv('Rosa;2615551111\nLuis;2615552222\n');
check('sin encabezado: nombre y celular', r.rows.length === 2 && r.rows[1].name === 'Luis', JSON.stringify(r));
r = c.parseCsv('Nombre;Celular\nX;12\n');
check('celular inválido: error', r.rows.length === 0 && r.errors.length === 1, JSON.stringify(r));
check('CSV vacío', c.parseCsv('').rows.length === 0);
check('nombre larguísimo se recorta', c.parseCsv(`Nombre;Celular\n${'a'.repeat(300)};2615551111`).rows[0].name.length <= 80);

console.log('— Límites de envío —');
const now = Date.parse('2026-12-04T15:00:00Z'); // 12:00 en Argentina
check('sin envíos: se puede', c.checkSend([], now).ok === true);
const r5 = c.checkSend([now - 5 * 60000], now);
check('hace 5 minutos: no, con "10 minutos"', !r5.ok && /10 minutos/.test(r5.error), JSON.stringify(r5));
check('hace 11 minutos: se puede', c.checkSend([now - 11 * 60000], now).ok);
const hoy = [now - 3 * 3600e3, now - 2 * 3600e3, now - 3600e3]; // 9, 10 y 11 hs de hoy en Argentina
const r3 = c.checkSend(hoy, now);
check('3 hoy: no, con "3 por día"', !r3.ok && /3 por día/.test(r3.error), JSON.stringify(r3));
check('3 de ayer: se puede', c.checkSend(hoy.map((t) => t - 86400000), now).ok);
const late = Date.parse('2026-12-05T02:30:00Z'); // 23:30 del 4/12 en Argentina
check('el día es el de Argentina', !c.checkSend([late - 3 * 3600e3, late - 2 * 3600e3, late - 3600e3], late).ok);

console.log('— Textos —');
check('cleanText recorta y saca caracteres de control', c.cleanText('  ho\u0000la\u0007 ', 10) === 'hola');
check('cleanText conserva los saltos de línea', c.cleanText('a\r\nb', 10) === 'a\nb');
check('cleanText respeta el máximo', c.cleanText('x'.repeat(2000), c.MAX_MSG).length === 1000);
const t = c.waText({ company: 'Finca El Algarrobo', title: 'Poda lunes 7 hs', message: 'Nos juntamos en la entrada.', link: 'https://workuco.com.ar/convocatoria/abc' });
check('WhatsApp: empresa y "a través de WorkUco"', t.includes('Finca El Algarrobo') && t.includes('a través de WorkUco'));
check('WhatsApp: título, mensaje y link', t.includes('Poda lunes 7 hs') && t.includes('Nos juntamos') && t.includes('https://workuco.com.ar/convocatoria/abc'));
check('WhatsApp: invita a crear la cuenta', /crear tu cuenta/i.test(t));
check('WhatsApp: dice cómo darse de baja', /no querés recibir más/i.test(t));
const u = c.waUrl(P, 'hola mundo & más');
check('waUrl', u === `https://wa.me/${P}?text=${encodeURIComponent('hola mundo & más')}`, u);
check('waUrl sin celular: vacío', c.waUrl('', 'x') === '');

console.log(`\n${ok} ok, ${fail} fallas`);
process.exit(fail ? 1 : 0);
