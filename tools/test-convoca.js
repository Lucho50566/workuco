/**
 * Pruebas de la Convocatoria masiva: base, API de empresa, cobro, admin y página de respuesta.
 *
 *   node tools/test-convoca.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../lib/store');

const DAY = 86400000;
let ok = 0; let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { ok++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} ${extra}`); }
}
const near = (a, b, tol = 60000) => Math.abs(a - b) < tol;

function testBase() {
  console.log('— Base —');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-convoca-'));
  const s = new Store(path.join(dir, 'db.sqlite'));
  try {
    s.insertCompany({ id: 'cfin', name: 'Finca Prueba', email: 'f@test.com', password: 'x' });
    s.insertCompany({ id: 'cotra', name: 'Otra', email: 'o@test.com', password: 'x' });
    check('sin plan: inactivo', s.convocaState('cfin').active === false);

    s.setConvocaRequest('cfin', 'cuadrilla');
    check('pedido guardado', s.convocaState('cfin').reqPlan === 'cuadrilla');
    const t0 = Date.now();
    s.activateConvoca('cfin', 'equipo', 30);
    let st = s.convocaState('cfin');
    check('activar Equipo: 30 días', st.active && st.plan === 'equipo' && near(st.until, t0 + 30 * DAY), JSON.stringify(st));
    check('activar limpia el pedido', st.reqPlan === null);
    s.activateConvoca('cfin', 'equipo', 30);
    check('el mismo plan suma días', near(s.convocaState('cfin').until, t0 + 60 * DAY));
    s.activateConvoca('cfin', 'cuadrilla', 30);
    st = s.convocaState('cfin');
    check('otro plan arranca ahora', st.plan === 'cuadrilla' && near(st.until, Date.now() + 30 * DAY));
    s.activateConvoca('cfin', 'equipo', 30);

    const rows = Array.from({ length: 205 }, (_, i) => ({ name: `Persona ${i}`, phone: `549261${String(1000000 + i)}`, email: '', group: i < 10 ? 'Poda' : '' }));
    let r = s.addTeamMembers('cfin', rows, 'csv');
    check('205 filas en Equipo: entran 200 y 5 no', r.added === 200 && r.skipped.full === 5, JSON.stringify(r));
    r = s.addTeamMembers('cfin', rows.slice(0, 3), 'csv');
    check('repetidos no se duplican', r.added === 0 && r.skipped.dup === 3, JSON.stringify(r));
    check('la lista es de la empresa', s.teamMembers('cfin').length === 200 && s.teamMembers('cotra').length === 0);

    const m0 = s.teamMembers('cfin').find((m) => m.name === 'Persona 0');
    check('otra empresa no puede borrar', s.deleteTeamMember('cotra', m0.id) === false);
    check('la empresa borra a una persona', s.deleteTeamMember('cfin', m0.id) === true && s.teamMembers('cfin').length === 199);

    s.addOptout('cfin', ['p:5492611000001']);
    check('baja registrada', s.isOptedOut('cfin', ['e:x@y.com', 'p:5492611000001']) && !s.isOptedOut('cotra', ['p:5492611000001']));
    s.clearTeam('cfin');
    r = s.addTeamMembers('cfin', rows.slice(0, 5), 'csv');
    check('al reimportar, quien se dio de baja queda afuera', r.added === 4 && r.skipped.optout === 1, JSON.stringify(r));

    /* persona importada sin cuenta que después se crea una con el mismo celular */
    s.insertCandidate({ id: 'cand1', name: 'Persona 2', email: 'p2@test.com', phone: '0261 15 100-0002', password: 'x' });
    const members = s.teamMembers('cfin');
    const { callout, recipients } = s.insertCallout({ companyId: 'cfin', title: 'Poda', message: 'Lunes 7 hs', deadline: null, members });
    check('convocatoria creada', callout && callout.companyId === 'cfin' && recipients.length === 4, JSON.stringify(recipients.length));
    check('tokens únicos y largos', new Set(recipients.map((x) => x.token)).size === 4 && recipients.every((x) => x.token.length >= 32));
    const p2 = recipients.find((x) => x.name === 'Persona 2');
    check('al enviar se reconoce la cuenta por el celular', p2.candidateId === 'cand1', JSON.stringify(p2));
    check('los demás, sin cuenta', recipients.filter((x) => !x.candidateId).length === 3);

    s.addOptout('cfin', ['p:5492611000003']);
    const second = s.insertCallout({ companyId: 'cfin', title: 'Otra', message: 'x', deadline: null, members: s.teamMembers('cfin') });
    check('a quien se dio de baja no le llega la siguiente', second.recipients.length === 3 && !second.recipients.some((x) => x.phone === '5492611000003'));

    s.answerRecipient(p2.id, 'voy', 'llego 7:30', false);
    const byTok = s.recipientByToken(p2.token);
    check('respuesta y nota guardadas', byTok.response === 'voy' && byTok.note === 'llego 7:30' && byTok.respondedAt > 0 && byTok.manual === false);
    check('el token trae empresa y convocatoria', byTok.companyName === 'Finca Prueba' && byTok.title === 'Poda' && byTok.message === 'Lunes 7 hs');
    check('token inexistente: null', s.recipientByToken('nada') === null);

    const list = s.callouts('cfin');
    check('lista de convocatorias con totales', list.length === 2 && list.find((c) => c.id === callout.id).counts.voy === 1 && list.find((c) => c.id === callout.id).counts.pending === 3, JSON.stringify(list[0]));
    check('otra empresa no ve la convocatoria', s.callout('cotra', callout.id) === null && s.callout('cfin', callout.id).id === callout.id);
    check('horarios de envío', s.calloutSentTimes('cfin').length === 2);

    s.run('UPDATE companies SET convoca_until=? WHERE id=?', Date.now() - 1000, 'cfin');
    check('plan vencido: inactivo', s.convocaState('cfin').active === false);
    s.activateConvoca('cfin', 'equipo', 30);
    s.endConvoca('cfin');
    check('terminar el plan', s.convocaState('cfin').active === false);
  } finally {
    s.db.close && s.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ---------------- API (servidor de demo + Mercado Pago simulado) ---------------- */
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const ROOT = path.join(__dirname, '..');
const PORT = 4672;
const MP_PORT = 4673;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'secreto-convoca';
const ADMIN = { email: 'admin@workuco.com.ar', pass: 'workuco2026' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function client() {
  let cookie = '';
  async function req(p, { method = 'GET', body, headers = {} } = {}) {
    const h = { ...headers };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('wk_sess=')) cookie = kv; }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}
    return { status: res.status, data: data || {}, text };
  }
  return {
    get: (p) => req(p), post: (p, b = {}) => req(p, { method: 'POST', body: b }), put: (p, b) => req(p, { method: 'PUT', body: b }),
    patch: (p, b) => req(p, { method: 'PATCH', body: b }), del: (p) => req(p, { method: 'DELETE' }),
    hook: (dataId) => {
      const ts = String(Date.now()); const rid = `req-${Math.random().toString(36).slice(2)}`;
      const v1 = require('crypto').createHmac('sha256', SECRET).update(`id:${dataId};request-id:${rid};ts:${ts};`).digest('hex');
      return req(`/api/mp/webhook?type=payment&data.id=${dataId}`, { method: 'POST', body: { type: 'payment', data: { id: dataId } }, headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid } });
    },
  };
}
const mp = { prefs: [], payments: new Map() };
const mpServer = require('http').createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const json = (st, o) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'POST' && req.url === '/checkout/preferences') {
      const id = `pref-${mp.prefs.length + 1}`; mp.prefs.push({ id, body: JSON.parse(raw || '{}') });
      return json(201, { id, init_point: `https://mp.test/checkout?pref=${id}` });
    }
    const m = req.url.match(/^\/v1\/payments\/(\w+)$/);
    if (req.method === 'GET' && m) { const p = mp.payments.get(m[1]); return p ? json(200, p) : json(404, {}); }
    json(404, {});
  });
});

async function testApi() {
  const DATA = path.join(os.tmpdir(), `workuco-convoca-${Date.now()}`);
  fs.rmSync(DATA, { recursive: true, force: true });
  await new Promise((r) => mpServer.listen(MP_PORT, '127.0.0.1', r));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(PORT), WORKUCO_DATA: DATA, WORKUCO_DEMO: '1', WORKUCO_MAIL_FAKE: '1', WORKUCO_PUSH_FAKE: '1',
      PUBLIC_URL: 'https://workuco.com.ar', WORKUCO_ADMIN_EMAIL: ADMIN.email, WORKUCO_ADMIN_PASS: ADMIN.pass,
      WORKUCO_MP_TOKEN: 'APP_USR-prueba', WORKUCO_MP_API: `http://127.0.0.1:${MP_PORT}`, WORKUCO_MP_WEBHOOK_SECRET: SECRET },
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const sql = (fn) => { const db = new DatabaseSync(path.join(DATA, 'workuco.sqlite')); try { return fn(db); } finally { db.close(); } };
  const outbox = () => { try { return fs.readFileSync(path.join(DATA, 'outbox.jsonl'), 'utf8'); } catch (_) { return ''; } };
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/meta`)).ok) break; } catch (_) {} await sleep(150); }
    const pub = client();
    const admin = client(); await admin.post('/api/admin/login', { email: ADMIN.email, password: ADMIN.pass });
    const emp = client(); await emp.post('/api/auth/login', { email: 'bodega@demo.workuco', password: 'demo12345' });
    const otra = client(); await otra.post('/api/auth/login', { email: 'cafe@demo.workuco', password: 'demo12345' });
    const empId = (await emp.get('/api/me')).data.user.company.id;

    console.log('— API: plan —');
    check('sin sesión: 401', (await pub.get('/api/company/convoca')).status === 401);
    let st = (await emp.get('/api/company/convoca')).data;
    check('sin plan: inactivo, dos planes con precio', st.active === false && st.plans.length === 2 && st.plans[0].price === 15000 && st.plans[1].price === 30000, JSON.stringify(st));
    check('sin plan no se importa: 402', (await emp.post('/api/company/convoca/team/import', { csv: 'Nombre;Celular\nA;2615551111', consent: true })).status === 402);
    check('sin plan no se envía: 402', (await emp.post('/api/company/convoca/callouts', { title: 'x', message: 'y' })).status === 402);
    check('con la venta apagada no se puede pagar', (await emp.post('/api/company/convoca/checkout', { plan: 'equipo' })).status === 400);
    check('plan inválido: 400', (await emp.post('/api/company/convoca/request', { plan: 'oro' })).status === 400);
    check('pedir Equipo', (await emp.post('/api/company/convoca/request', { plan: 'equipo' })).data.reqPlan === 'equipo');
    let adm = (await admin.get('/api/admin/companies')).data.companies.find((c) => c.id === empId);
    check('el admin ve el pedido', adm && adm.convocaRequest === 'equipo', JSON.stringify(adm || {}).slice(0, 300));
    check('una empresa no puede activarse sola', (await emp.patch(`/api/admin/companies/${empId}`, { convocaPlan: 'equipo' })).status === 401);
    check('plan inválido en el admin: 400', (await admin.patch(`/api/admin/companies/${empId}`, { convocaPlan: 'oro' })).status === 400);
    check('el admin lo activa', (await admin.patch(`/api/admin/companies/${empId}`, { convocaPlan: 'equipo' })).status === 200);
    st = (await emp.get('/api/company/convoca')).data;
    check('activo 30 días, sin pedido', st.active && st.plan === 'equipo' && st.reqPlan === null && st.maxMembers === 200 && near(st.until, Date.now() + 30 * DAY), JSON.stringify(st));
    adm = (await admin.get('/api/admin/companies')).data.companies.find((c) => c.id === empId);
    check('el admin ve el plan vigente', adm.convocaPlan === 'equipo' && adm.convocaUntil > Date.now());

    console.log('— API: equipo —');
    check('sin consentimiento: 400', (await emp.post('/api/company/convoca/team/import', { csv: 'Nombre;Celular\nA;2615551111' })).status === 400);
    const csv = '\ufeffNombre;Celular;Grupo\nMartina S;2622 512345;Poda\nJuan Pérez;0261 15 555 1234;Poda\nAna Gómez;261 555 2222;\nSin dato;;\n';
    let r = await emp.post('/api/company/convoca/team/import', { csv, consent: true });
    check('importa 3 y avisa la fila mala', r.status === 200 && r.data.added === 3 && r.data.errors.length === 1 && r.data.errors[0].line === 5, JSON.stringify(r.data));
    r = await emp.get('/api/company/convoca/team');
    check('la lista tiene 3 y dice quién tiene cuenta', r.data.members.length === 3 && r.data.members.find((m) => m.name === 'Martina S').hasAccount === true && r.data.members.find((m) => m.name === 'Ana Gómez').hasAccount === false, JSON.stringify(r.data.members));
    check('la lista no la ve otra empresa', (await otra.get('/api/company/convoca/team')).data.members.length === 0);
    r = await emp.post('/api/company/convoca/team/from-applicants', {});
    check('suma postulantes', r.status === 200 && r.data.added >= 1, JSON.stringify(r.data));
    const team = (await emp.get('/api/company/convoca/team')).data.members;
    check('los postulantes quedan como origen "postulante"', team.some((m) => m.source === 'postulante'));
    const victim = team.find((m) => m.source === 'postulante');
    check('otra empresa no puede borrar', (await otra.del(`/api/company/convoca/team/${victim.id}`)).status === 404);
    check('la empresa borra', (await emp.del(`/api/company/convoca/team/${victim.id}`)).status === 200);

    console.log('— API: convocatoria —');
    check('sin título: 400', (await emp.post('/api/company/convoca/callouts', { title: '', message: 'y' })).status === 400);
    check('fecha límite en el pasado: 400', (await emp.post('/api/company/convoca/callouts', { title: 'x', message: 'y', deadline: Date.now() - 1000 })).status === 400);
    const mailsBefore = outbox();
    r = await emp.post('/api/company/convoca/callouts', { title: 'Poda lunes 7 hs', message: 'Nos juntamos en la entrada de la finca.', group: 'Poda', deadline: Date.now() + 2 * DAY });
    check('envía al grupo Poda', r.status === 200 && r.data.callout.counts.total === 2, JSON.stringify(r.data).slice(0, 300));
    const cid = r.data.callout.id;
    check('a quien tiene cuenta le llega por WorkUco', r.data.callout.counts.notified === 1);
    const notif = sql((db) => db.prepare("SELECT * FROM notifications WHERE recipient_type='candidate' AND recipient_id='udemo01' AND kind='convocatoria' AND title LIKE 'Bodega Alto Uco%'").all());
    check('notificación en la campanita de Martina', notif.length === 1 && /te convoca/.test(notif[0].title) && /^\/convocatoria\//.test(notif[0].link), JSON.stringify(notif));
    check('no se mandó ningún mail', outbox() === mailsBefore);
    const det = (await emp.get(`/api/company/convoca/callouts/${cid}`)).data;
    const juan = det.recipients.find((x) => x.name === 'Juan Pérez');
    const mar = det.recipients.find((x) => x.name === 'Martina S');
    check('a quien no tiene cuenta, botón de WhatsApp con su link', juan.waUrl.startsWith('https://wa.me/5492615551234?text=') && decodeURIComponent(juan.waUrl).includes('/convocatoria/'), juan.waUrl);
    check('a quien le llegó por WorkUco igual le queda el WhatsApp de respaldo', mar.notified === true && mar.waUrl.startsWith('https://wa.me/5492622512345'));
    check('otra empresa no ve la convocatoria: 404', (await otra.get(`/api/company/convoca/callouts/${cid}`)).status === 404);
    check('ni puede marcar respuestas: 404', (await otra.post(`/api/company/convoca/callouts/${cid}/recipients/${juan.id}`, { response: 'voy' })).status === 404);
    r = await emp.post('/api/company/convoca/callouts', { title: 'Otra', message: 'y' });
    check('otra enseguida: 429 con "10 minutos"', r.status === 429 && /10 minutos/.test(r.data.error), JSON.stringify(r.data));
    r = await emp.post(`/api/company/convoca/callouts/${cid}/recipients/${juan.id}`, { response: 'voy' });
    check('marcar a mano', r.status === 200 && r.data.recipient.response === 'voy' && r.data.recipient.manual === true, JSON.stringify(r.data));
    check('la lista de convocatorias trae totales', (await emp.get('/api/company/convoca/callouts')).data.callouts[0].counts.voy === 1);

    console.log('— Página de respuesta —');
    const tokJ = sql((db) => db.prepare('SELECT token FROM callout_recipients WHERE id=?').get(juan.id).token);
    const tokM = sql((db) => db.prepare('SELECT token FROM callout_recipients WHERE id=?').get(mar.id).token);
    let page = await pub.get(`/convocatoria/${tokM}`);
    check('la página muestra empresa y "a través de WorkUco"', page.status === 200 && page.text.includes('Bodega Alto Uco') && page.text.includes('a través de WorkUco') && page.text.includes('Poda lunes 7 hs'));
    check('no muestra datos de otras personas', !page.text.includes('Juan Pérez') && !page.text.includes('5551234'));
    check('no se indexa', /noindex/.test(page.text));
    check('token inexistente: 404', (await pub.get('/convocatoria/nada-que-ver-aca-0000000000000000')).status === 404);
    r = await pub.post(`/api/convocatoria/${tokM}`, { response: 'voy', note: 'llego 7:30' });
    check('responder Voy con nota', r.status === 200 && r.data.response === 'voy');
    const det2 = (await emp.get(`/api/company/convoca/callouts/${cid}`)).data;
    check('la empresa ve la respuesta y la nota', det2.recipients.find((x) => x.id === mar.id).note === 'llego 7:30' && det2.callout.counts.voy === 2);
    check('respuesta inválida: 400', (await pub.post(`/api/convocatoria/${tokM}`, { response: 'tal vez' })).status === 400);
    r = await pub.post(`/api/convocatoria/${tokJ}/baja`, {});
    check('darse de baja', r.status === 200);
    page = await pub.get(`/convocatoria/${tokJ}`);
    check('después de la baja la página lo dice', /no vas a recibir más/i.test(page.text));
    r = await emp.post('/api/company/convoca/team/import', { csv: 'Nombre;Celular\nJuan otra vez;2615551234', consent: true });
    check('reimportar a quien se dio de baja: queda afuera', r.data.added === 0 && r.data.skipped.optout === 1, JSON.stringify(r.data));
    check('ya no aparece en la lista', !(await emp.get('/api/company/convoca/team')).data.members.some((m) => m.phone === '5492615551234'));
    sql((db) => db.prepare('UPDATE callouts SET deadline=? WHERE id=?').run(Date.now() - 1000, cid));
    page = await pub.get(`/convocatoria/${tokM}`);
    check('pasada la fecha límite: "Convocatoria cerrada"', /Convocatoria cerrada/.test(page.text));
    check('y no acepta respuestas: 410', (await pub.post(`/api/convocatoria/${tokM}`, { response: 'no' })).status === 410);

    console.log('— Cobro con Mercado Pago —');
    check('el admin pone precios y prende la venta', (await admin.put('/api/admin/payments/settings', { convocaEquipoPrice: 16000, convocaCuadrillaPrice: 32000, sellConvoca: true })).status === 200);
    check('precio inválido: 400', (await admin.put('/api/admin/payments/settings', { convocaEquipoPrice: 5 })).status === 400);
    st = (await otra.get('/api/company/convoca')).data;
    check('la empresa ve los precios nuevos y puede pagar', st.payEnabled === true && st.plans[0].price === 16000 && st.plans[1].price === 32000, JSON.stringify(st));
    check('con el pago activo no se pide a mano', (await otra.post('/api/company/convoca/request', { plan: 'equipo' })).status === 400);
    r = await otra.post('/api/company/convoca/checkout', { plan: 'cuadrilla' });
    check('abre Mercado Pago', r.status === 200 && /mp\.test/.test(r.data.url), JSON.stringify(r.data));
    const pref = mp.prefs[mp.prefs.length - 1];
    check('preferencia con el monto del plan', pref.body.items[0].unit_price === 32000, JSON.stringify(pref.body.items));
    mp.payments.set('9001', { id: 9001, status: 'approved', currency_id: 'ARS', transaction_amount: 32000, external_reference: r.data.reference });
    check('webhook aceptado', (await pub.hook('9001')).status === 200);
    await sleep(300);
    st = (await otra.get('/api/company/convoca')).data;
    check('plan Cuadrilla activo después del pago', st.active && st.plan === 'cuadrilla' && st.maxMembers === 500, JSON.stringify(st));
    await pub.hook('9001'); await sleep(200);
    check('el mismo pago no suma dos veces', near((await otra.get('/api/company/convoca')).data.until, Date.now() + 30 * DAY));

    console.log('— Plan vencido —');
    sql((db) => db.prepare('UPDATE companies SET convoca_until=? WHERE id=?').run(Date.now() - 1000, empId));
    check('la lista se sigue viendo', (await emp.get('/api/company/convoca/team')).data.members.length >= 2);
    check('pero no se puede enviar: 402', (await emp.post('/api/company/convoca/callouts', { title: 'x', message: 'y' })).status === 402);

    console.log('— Panel —');
    const panel = await emp.get('/panel');
    check('el panel tiene la pestaña Convocatorias', /data-tab="callouts"/.test(panel.text));
  } finally {
    child.kill();
    mpServer.close();
    if (fail) console.log(log.split('\n').slice(-30).join('\n'));
    await sleep(300);
    fs.rmSync(DATA, { recursive: true, force: true });
  }
}

async function main() {
  testBase();
  if (typeof testApi === 'function') await testApi(); // eslint-disable-line no-undef
  console.log(`\n${ok} ok, ${fail} fallas`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
