/**
 * Pruebas de "Todo el Valle de Uco": un aviso para los tres departamentos aparece al filtrar por cualquiera,
 * avisa a las alertas de cualquiera, y un aviso importado sin email se puede editar desde el admin.
 *
 *   node tools/test-valle.js
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { matchScore } = require('../lib/match');

const ROOT = path.join(__dirname, '..');
const PORT = 4693;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: 'admin@workuco.com.ar', pass: 'workuco2026' };
const ALL = 'Todo el Valle de Uco';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0; let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { ok++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} ${extra}`); }
}

function client() {
  let cookie = '';
  async function req(p, { method = 'GET', body } = {}) {
    const h = { Origin: BASE };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('wk_sess=')) cookie = kv; }
    let data = {}; try { data = await res.json(); } catch (_) {}
    return { status: res.status, data };
  }
  return { get: (p) => req(p), post: (p, b = {}) => req(p, { method: 'POST', body: b }), patch: (p, b) => req(p, { method: 'PATCH', body: b }) };
}
function startServer(DATA, env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(PORT), WORKUCO_DATA: DATA, WORKUCO_DEMO: '1', WORKUCO_MAIL_FAKE: '1', PUBLIC_URL: '',
      WORKUCO_ADMIN_EMAIL: ADMIN.email, WORKUCO_ADMIN_PASS: ADMIN.pass, WORKUCO_IMPORT_AI_PROVIDER: '', WORKUCO_IMPORT_AI_KEY: '', ...env },
  });
}
async function up() { for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/meta`)).ok) return; } catch (_) {} await sleep(150); } }


(async () => {
  const m = matchScore({ skills: ['Ventas'], locality: 'Tupungato' }, { title: 'x', skills: ['Ventas'], locality: ALL });
  check('compatibilidad: suma la zona a quien vive en el Valle', m.reasons.includes('Es para todo el Valle de Uco'), JSON.stringify(m));
  const DATA = path.join(os.tmpdir(), `workuco-valle-${Date.now()}`);
  const child = startServer(DATA, {});
  try {
    await up();
    const anon = client();
    const meta = (await anon.get('/api/meta')).data;
    check('la opción está en avisos y no en la de personas', meta.jobLocalities.includes(ALL) && !meta.localities.includes(ALL));
    const ana = client();
    const reg = await ana.post('/api/auth/register', { role: 'candidate', name: 'Ana Prueba', email: 'ana@prueba.test', password: 'clave12345', phone: '2622 555000', locality: 'Tupungato', acceptTerms: true });
    const al = await ana.post('/api/candidate/alerts', { locality: 'Tupungato' });
    check('se crea la persona con su alerta', al.status < 300, JSON.stringify([reg.data, al.data]).slice(0, 300));
    const admin = client(); await admin.post('/api/admin/login', { email: ADMIN.email, password: ADMIN.pass });
    const pub = await admin.post('/api/admin/import/publish', { draft: { title: 'Vendedores de terreno', locality: 'Tunuyán', category: 'Comercio', type: 'Tiempo completo', modality: 'Presencial',
      description: 'Búsqueda laboral para el Valle de Uco. Se ofrece básico más comisión y movilidad propia.', companyName: 'Prueba Médica', contactPhone: '2622 502002' }, sourceName: 'Canal' });
    check('se publica sin email', pub.status === 201, JSON.stringify(pub.data).slice(0, 200));
    const job = (await anon.get('/api/jobs?limit=50&q=terreno')).data.jobs[0];
    const ed = await admin.patch(`/api/admin/jobs/${job.id}`, { title: job.title, locality: ALL, contactEmail: '' });
    check('el admin le cambia la localidad aunque no tenga email', ed.status === 200, JSON.stringify(ed.data).slice(0, 200));
    const raw = (await admin.get('/api/admin/jobs')).data.jobs.find((j) => j.id === job.id);
    check('…sin inventarle un email y sin perder el teléfono', raw.contactEmail === '' && raw.contactPhone === '2622 502002' && raw.locality === ALL, JSON.stringify(raw).slice(0, 300));
    for (const l of ['San Carlos', 'Tunuyán', 'Tupungato']) {
      const r = (await anon.get(`/api/jobs?limit=50&locality=${encodeURIComponent(l)}`)).data.jobs;
      check(`aparece al filtrar por ${l}`, r.some((j) => j.id === job.id) && r.every((j) => j.locality === l || j.locality === ALL));
    }
    const ld = JSON.parse(require('../lib/seo').jobPostingLd(raw, BASE).replace(/<\/?script[^>]*>/g, ''));
    check('Google recibe las tres localidades', Array.isArray(ld.jobLocation) && ld.jobLocation.length === 3, JSON.stringify(ld.jobLocation));
    await admin.post('/api/admin/import/publish', { draft: { title: 'Promotores para todo el Valle', locality: ALL, category: 'Comercio', type: 'Temporal', modality: 'Presencial',
      description: 'Buscamos promotores para recorrer los tres departamentos durante el verano entero.', companyName: 'Otra Prueba', contactPhone: '2622 502003' }, sourceName: 'Canal' });
    const n = (await ana.get('/api/notifications')).data;
    check('la alerta de Tupungato recibe el aviso de todo el Valle', JSON.stringify(n).includes('Promotores para todo el Valle'), JSON.stringify(n).slice(0, 300));
  } catch (e) { fail++; console.error('ERROR:', e); } finally { child.kill(); await sleep(300); fs.rmSync(DATA, { recursive: true, force: true }); }
  console.log(`\n${ok} ok · ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
