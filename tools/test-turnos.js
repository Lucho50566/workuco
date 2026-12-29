/**
 * Pruebas de punta a punta de los turnos de la Guía: configuración del negocio, pedido del cliente,
 * dos reservas a la vez, límites, privacidad del celular, agenda, carga a mano, reprogramar y borrar.
 *   node tools/test-turnos.js
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const T = require('../lib/turnos');

const ROOT = path.join(__dirname, '..');
const PORT = 4766;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = path.join(os.tmpdir(), `workuco-turnos-${Date.now()}`);
const ADMIN = { email: 'admin@workuco.com.ar', pass: 'workuco2026' };

let ok = 0; let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { ok++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} ${extra}`); }
}
function client(ip = '') {
  let cookie = '';
  async function req(p, { method = 'GET', body } = {}) {
    const h = {};
    if (cookie) h.Cookie = cookie;
    if (ip) h['X-Forwarded-For'] = ip;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('wk_sess=')) cookie = kv; }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}
    return { status: res.status, data: data || {}, text, headers: res.headers };
  }
  return {
    get: (p) => req(p), post: (p, b = {}) => req(p, { method: 'POST', body: b }),
    put: (p, b) => req(p, { method: 'PUT', body: b }), patch: (p, b) => req(p, { method: 'PATCH', body: b }), del: (p) => req(p, { method: 'DELETE' }),
  };
}
async function waitServer() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/api/meta`); if (r.ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('El servidor no arrancó');
}
const ficha = (o = {}) => ({
  name: 'Peluquería Ana', section: 'servicios', category: 'Peluquería y barbería', localities: ['Tunuyán'],
  description: 'Cortes, color y peinados para toda la familia, con turno.', whatsapp: '2622 555123', address: 'San Martín 100', ...o,
});
const ALL_WEEK = Object.fromEntries(['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'].map((d) => [d, [['09:00', '13:00'], ['16:00', '20:00']]]));
const config = (o = {}) => ({
  enabled: true, services: [{ name: 'Corte', minutes: 30, price: 8000 }, { name: 'Color', minutes: 90 }],
  week: ALL_WEEK, closed: [], step: 30, minNotice: 0, daysAhead: 14, ...o,
});

async function main() {
  fs.rmSync(DATA, { recursive: true, force: true });
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(PORT), WORKUCO_DATA: DATA, WORKUCO_DEMO: '1', WORKUCO_MAIL_FAKE: '1',
      PUBLIC_URL: 'https://workuco.com.ar', WORKUCO_ADMIN_EMAIL: ADMIN.email, WORKUCO_ADMIN_PASS: ADMIN.pass },
  });
  try {
    await waitServer();
    const admin = client();
    await admin.post('/api/admin/login', { email: ADMIN.email, password: ADMIN.pass });
    const ana = client();
    await ana.post('/api/auth/register', { role: 'candidate', name: 'Ana Pelu', email: 'ana@test.workuco', phone: '2622 401401', password: 'clave12345', acceptTerms: true });
    const c1 = await ana.post('/api/my/places', ficha());
    const id = c1.data.place.id; const slug = c1.data.place.slug;
    await admin.patch(`/api/admin/places/${id}`, { status: 'approved' });
    const pub = client('10.0.0.1');

    console.log('— Sin turnos, la ficha sigue igual —');
    check('sin configurar no toma turnos', (await pub.get(`/api/places/${slug}/turnos`)).status === 404);
    const d0 = (await pub.get(`/api/places/${slug}`)).data.place;
    check('resumen sin turnos', d0.booking === false && d0.services.length === 0);
    check('el WhatsApp trae el mensaje de WorkUco', /WorkUco/.test(decodeURIComponent(d0.waUrl)));

    console.log('— El negocio configura —');
    const g0 = await ana.get(`/api/my/places/${id}/turnos`);
    check('configuración inicial apagada', g0.status === 200 && g0.data.settings.enabled === false && g0.data.active === false);
    check('otro no ve la agenda', (await client().get(`/api/my/places/${id}/turnos`)).status === 401);
    const otro = client();
    await otro.post('/api/auth/register', { role: 'candidate', name: 'Otro', email: 'otro@test.workuco', phone: '2622 401402', password: 'clave12345', acceptTerms: true });
    check('otra cuenta: 404', (await otro.get(`/api/my/places/${id}/turnos`)).status === 404);
    check('activar sin servicios: 400', (await ana.put(`/api/my/places/${id}/turnos`, config({ services: [] }))).status === 400);
    const sv = await ana.put(`/api/my/places/${id}/turnos`, config());
    check('activa los turnos', sv.status === 200 && sv.data.active === true, JSON.stringify(sv.data).slice(0, 200));
    const corte = sv.data.settings.services[0].id;
    const color = sv.data.settings.services[1].id;
    const d1 = (await pub.get(`/api/places/${slug}`)).data.place;
    check('la ficha muestra los servicios', d1.booking === true && d1.services.length === 2 && d1.services[0].price === 8000);
    check('el WhatsApp ahora pide turno', /turno/.test(decodeURIComponent(d1.waUrl)));
    check('la lista marca "turnos online"', (await pub.get('/api/places')).data.places.find((p) => p.id === id).booking === true);
    check('el público no ve la configuración interna', d1.bookingSettings === undefined);

    console.log('— El cliente pide turno —');
    const day = T.addDays(T.todayAR(), 2);
    const sl = await pub.get(`/api/places/${slug}/turnos?service=${corte}`);
    const dd = sl.data.days.find((x) => x.day === day);
    check('trae los días con horarios libres', sl.status === 200 && sl.data.days.length === 14 && dd && dd.slots.includes('09:00') && !dd.slots.includes('13:00'));
    const pedido = { service: corte, day, time: '09:00', name: 'Sofía Gómez', phone: '2622 15 777888', note: 'Corte corto' };
    const [r1, r2] = await Promise.all([pub.post(`/api/places/${slug}/turnos`, pedido), client('10.0.0.2').post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 777999', name: 'Otra Persona' })]);
    const wins = [r1, r2].filter((r) => r.status === 201);
    check('dos reservas a la vez: entra una sola', wins.length === 1 && [r1, r2].some((r) => r.status === 409), `${r1.status} ${r2.status}`);
    const okR = wins[0];
    check('devuelve link, código y calendario', okR && /^https:\/\/workuco\.com\.ar\/turno\/[a-f0-9]{48}$/.test(okR.data.url) && /calendar\.google\.com/.test(okR.data.calendar.google));
    check('la respuesta no trae el celular', okR && !okR.text.includes('777888') && !okR.text.includes('777999'));
    const token = okR.data.token;
    check('el horario ya no aparece libre', !(await pub.get(`/api/places/${slug}/turnos?service=${corte}`)).data.days.find((x) => x.day === day).slots.includes('09:00'));
    check('un servicio de 90 min no entra pisando el turno', !(await pub.get(`/api/places/${slug}/turnos?service=${color}`)).data.days.find((x) => x.day === day).slots.includes('08:30'));
    check('fuera de horario: 409', (await client('10.0.0.3').post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 700001', time: '14:00' })).data.code === 'outside');
    check('fuera de la grilla: 409', (await client('10.0.0.3').post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 700001', time: '09:10' })).status === 409);
    check('día pasado: 409', (await client('10.0.0.3').post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 700001', day: T.addDays(T.todayAR(), -1) })).status === 409);
    check('celular inválido: 400', (await client('10.0.0.3').post(`/api/places/${slug}/turnos`, { ...pedido, phone: '123', time: '10:00' })).status === 400);
    check('trampa para robots: 400', (await client('10.0.0.3').post(`/api/places/${slug}/turnos`, { ...pedido, time: '10:00', website: 'http://spam' })).status === 400);
    const notif = JSON.stringify((await ana.get('/api/notifications')).data);
    check('al negocio le llega el aviso', /turno nuevo/i.test(notif));
    check('el aviso no lleva el nombre ni el celular del cliente', !/Sofía|Otra Persona|777888|777999/.test(notif));
    check('los turnos no aparecen en el detalle público', !(await pub.get(`/api/places/${slug}`)).text.match(/777888|777999/));

    console.log('— Límites contra reservas falsas —');
    const mismo = client('10.0.0.9');
    const p2 = await mismo.post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 600600', time: '10:00' });
    const p3 = await mismo.post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 600600', time: '10:30' });
    const p4 = await mismo.post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 600600', time: '11:00' });
    check(`un mismo celular: hasta 2 turnos activos`, p2.status === 201 && p3.status === 201 && p4.status === 409, `${p2.status} ${p3.status} ${p4.status}`);
    const ipR = client('10.0.0.10');
    const st = [];
    for (let i = 0; i < 6; i++) st.push((await ipR.post(`/api/places/${slug}/turnos`, { ...pedido, phone: `2622 61000${i}`, time: `${16 + Math.floor(i / 2)}:${i % 2 ? '30' : '00'}` })).status);
    check('una misma conexión: corta a los 5 por hora', st.slice(0, 5).every((s) => s === 201) && st[5] === 429, st.join(','));

    console.log('— Link del cliente —');
    const t1 = await pub.get(`/api/turnos/${token}`);
    check('ve su turno sin el celular', t1.status === 200 && t1.data.booking.time === '09:00' && t1.data.canCancel === true && !t1.text.includes('777'));
    const ics = await pub.get(`/api/turnos/${token}/ics`);
    check('descarga el calendario', ics.status === 200 && /text\/calendar/.test(ics.headers.get('content-type')) && /BEGIN:VEVENT/.test(ics.text));
    check('código inventado: 404', (await pub.get(`/api/turnos/${'a'.repeat(48)}`)).status === 404);
    check('la página del turno existe y no se indexa', /noindex/.test((await pub.get(`/turno/${token}`)).text));

    console.log('— Agenda del negocio —');
    const ag = await ana.get(`/api/my/places/${id}/turnos?from=${day}&days=1`);
    const sof = ag.data.bookings.find((b) => b.time === '09:00');
    check('la agenda trae los turnos del día con celular', ag.status === 200 && sof && sof.phone.length === 10 && sof.status === 'nuevo');
    check('con WhatsApp de confirmación listo', sof && /^https:\/\/wa\.me\/549\d{10}\?text=/.test(sof.wa.confirm) && /Te confirmo tu turno/.test(decodeURIComponent(sof.wa.confirm)));
    check('cuenta los turnos para confirmar', ag.data.pending >= 1);
    check('la ficha del dueño muestra los pendientes', (await ana.get('/api/my/places')).data.places[0].turnosPending >= 1);
    const cf = await ana.patch(`/api/my/places/${id}/turnos/${sof.id}`, { status: 'confirmado' });
    check('confirma', cf.status === 200 && cf.data.booking.status === 'confirmado');
    check('el cliente lo ve confirmado', (await pub.get(`/api/turnos/${token}`)).data.booking.status === 'confirmado');
    check('estado inválido: 400', (await ana.patch(`/api/my/places/${id}/turnos/${sof.id}`, { status: 'x' })).status === 400);

    console.log('— Carga a mano y reprogramar —');
    const man = await ana.post(`/api/my/places/${id}/turnos`, { service: corte, day, time: '09:15', name: 'Juan por teléfono' });
    check('a mano tampoco pisa otro turno', man.status === 409 && man.data.code === 'overlap');
    const man2 = await ana.post(`/api/my/places/${id}/turnos`, { service: '', minutes: 45, day, time: '12:00', name: 'Juan por teléfono', phone: '2622 444555' });
    check('carga un turno a mano (confirmado)', man2.status === 201 && man2.data.booking.status === 'confirmado' && man2.data.booking.source === 'manual' && man2.data.booking.end === '12:45');
    check('a mano se puede fuera del horario online', (await ana.post(`/api/my/places/${id}/turnos`, { service: corte, day, time: '21:00', name: 'Fuera de hora' })).status === 201);
    const mv = await ana.patch(`/api/my/places/${id}/turnos/${man2.data.booking.id}`, { day, time: '09:00' });
    check('reprogramar encima de otro: 409', mv.status === 409);
    const mv2 = await ana.patch(`/api/my/places/${id}/turnos/${man2.data.booking.id}`, { day, time: '12:15' });
    check('reprogramar a un hueco (y sobre sí mismo)', mv2.status === 200 && mv2.data.booking.time === '12:15' && /quedó para/.test(decodeURIComponent(mv2.data.booking.wa.moved)));
    const nv = await ana.patch(`/api/my/places/${id}/turnos/${man2.data.booking.id}`, { status: 'no_vino' });
    check('marca "no vino"', nv.data.booking.status === 'no_vino');

    console.log('— Cancelar —');
    check('el cliente cancela con su link', (await pub.post(`/api/turnos/${token}/cancel`)).status === 200);
    check('el horario se libera', (await pub.get(`/api/places/${slug}/turnos?service=${corte}`)).data.days.find((x) => x.day === day).slots.includes('09:00'));
    check('no se cancela dos veces', (await pub.post(`/api/turnos/${token}/cancel`)).status === 409);
    check('al negocio le avisa', /Se canceló un turno/.test(JSON.stringify((await ana.get('/api/notifications')).data)));
    const nuevo = await client('10.0.0.20').post(`/api/places/${slug}/turnos`, { ...pedido, phone: '2622 620620' });
    check('otro toma el horario liberado', nuevo.status === 201);
    check('reactivar el cancelado encima del nuevo: 409', (await ana.patch(`/api/my/places/${id}/turnos/${sof.id}`, { status: 'confirmado' })).status === 409);

    console.log('— Duración libre (40 min) y margen —');
    const m40 = await ana.put(`/api/my/places/${id}/turnos`, config({ services: [{ name: 'Uñas', minutes: 40 }], step: 0, buffer: 10, week: { ...ALL_WEEK } }));
    check('guarda 40 min, "uno detrás de otro" y margen', m40.status === 200 && m40.data.settings.services[0].minutes === 40 && m40.data.settings.step === 0 && m40.data.settings.buffer === 10);
    const unas = m40.data.settings.services[0].id;
    const d40 = T.addDays(T.todayAR(), 5);
    const sl40 = (await pub.get(`/api/places/${slug}/turnos?service=${unas}`)).data.days.find((x) => x.day === d40).slots;
    check('ofrece 09:00, 09:50, 10:40…', sl40.slice(0, 3).join() === '09:00,09:50,10:40', sl40.join());
    check('reserva a las 09:50 (40 min)', (await client('10.0.0.40').post(`/api/places/${slug}/turnos`, { ...pedido, service: unas, day: d40, time: '09:50', phone: '2622 640640' })).status === 201);
    check('un horario que no está en la lista se rechaza (09:30)', (await client('10.0.0.41').post(`/api/places/${slug}/turnos`, { ...pedido, service: unas, day: d40, time: '09:30', phone: '2622 641641' })).status === 409);
    const sl40b = (await pub.get(`/api/places/${slug}/turnos?service=${unas}`)).data.days.find((x) => x.day === d40).slots;
    check('el turno de antes sigue (09:00 + 40 + 10 de margen = 09:50) y el siguiente es 10:40', !sl40b.includes('09:50') && sl40b.includes('09:00') && sl40b.includes('10:40'), sl40b.join());
    await ana.put(`/api/my/places/${id}/turnos`, config());

    console.log('— Negocio con cuenta de empresa —');
    const emp = client();
    await emp.post('/api/auth/login', { email: 'cafe@demo.workuco', password: 'demo12345' });
    const ce = await emp.post('/api/my/places', ficha({ name: 'Barbería Centro', whatsapp: '2622 888777' }));
    const eid = ce.data.place && ce.data.place.id;
    await admin.patch(`/api/admin/places/${eid}`, { status: 'approved' });
    check('la empresa activa turnos', (await emp.put(`/api/my/places/${eid}/turnos`, config())).data.active === true);
    const esvc = (await emp.get(`/api/my/places/${eid}/turnos`)).data.settings.services[0].id;
    check('reciben un turno', (await client('10.0.0.30').post(`/api/places/${ce.data.place.slug}/turnos`, { ...pedido, service: esvc, phone: '2622 630630' })).status === 201);
    const en = (await emp.get('/api/notifications')).data;
    check('el aviso lleva a la agenda del panel', JSON.stringify(en).includes(`/panel?turnos=${eid}#guia`), JSON.stringify(en).slice(0, 300));
    check('la empresa ve su agenda', (await emp.get(`/api/my/places/${eid}/turnos?from=${day}&days=1`)).data.bookings.length === 1);
    check('la persona dueña de otra ficha no la ve', (await ana.get(`/api/my/places/${eid}/turnos`)).status === 404);

    console.log('— Fichas sin dueño y borrado —');
    const imp = await admin.post('/api/admin/places', { ...ficha({ name: 'Barbería Sin Dueño', whatsapp: '2622 123123' }), consent: false });
    check('ficha cargada por el admin: sin turnos', (await pub.get(`/api/places/${imp.data.place.slug}/turnos`)).status === 404 && (await pub.get(`/api/places/${imp.data.place.slug}`)).data.place.booking === false);
    await ana.put(`/api/my/places/${id}/turnos`, config({ enabled: false }));
    check('apagar los turnos los saca de la ficha', (await pub.get(`/api/places/${slug}/turnos`)).status === 404 && (await pub.get(`/api/places/${slug}`)).data.place.booking === false);
    check('pero la agenda sigue con los turnos', (await ana.get(`/api/my/places/${id}/turnos?from=${day}&days=1`)).data.bookings.length >= 3);
    await ana.del(`/api/my/places/${id}`);
    check('borrar la ficha borra sus turnos', (await pub.get(`/api/turnos/${token}`)).status === 404);
  } catch (e) {
    fail++; console.error('ERROR en las pruebas:', e);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(DATA, { recursive: true, force: true });
  }
  console.log(`\n${ok} ok · ${fail} fail`);
  process.exit(fail ? 1 : 0);
}

main();
