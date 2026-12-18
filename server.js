/**
 * WorkUco — Portal de empleo del Valle de Uco
 * Servidor HTTP sin dependencias: API JSON + SQLite + frontend estático.
 *
 *   node server.js            -> http://localhost:4250
 *   PORT=8080 node server.js
 *   WORKUCO_DATA=/ruta/data node server.js
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  Store, uid, now, jparse, IMPORT_REASONS,
  LOCALITIES, ALL_VALLE, JOB_LOCALITIES, CATEGORIES, TYPES, MODALITIES, BENEFITS, STAGES, STAGE_LABEL, SALARY_PERIODS, MONTH_FACTOR,
} = require('./lib/store');
const { matchScore, norm } = require('./lib/match');
const { TEMPLATES } = require('./lib/templates');
const { normPhone, normName, buildImportPrompt, normalizeDrafts, crossCheck, groundDrafts, defaultClaimMessage, buildClaimMessagePrompt, normalizeClaimMessage, OPPORTUNITY_MIN } = require('./lib/importer');
const demo = require('./lib/demo');
const ai = require('./lib/ai');
const prospectsLib = require('./lib/prospects');
const vecinosLib = require('./lib/vecinos');
const certLib = require('./lib/certificates');
const imagesLib = require('./lib/images');
const { extractCv } = require('./lib/cvtext');
const legal = require('./lib/legal');
const seo = require('./lib/seo');
const placesLib = require('./lib/places');
const turnosLib = require('./lib/turnos');
const servicesLib = require('./lib/services');
const mp = require('./lib/mp');
const cvpro = require('./lib/cvpro');
const { cvPdf, jpegInfo } = require('./lib/cvpdf');
const { createMailer, emailHtml, emailText } = require('./lib/mail');
const pushLib = require('./lib/push');
const bills = require('./lib/bills');
const convoca = require('./lib/convoca');
const DEMO = process.env.WORKUCO_DEMO === '1';

const ROOT = __dirname;
const WEB = path.join(ROOT, 'public');
const DATA = process.env.WORKUCO_DATA ? path.resolve(process.env.WORKUCO_DATA) : path.join(ROOT, 'data');
const CV_DIR = path.join(DATA, 'cv');
const UP_DIR = path.join(DATA, 'uploads');
const DB_FILE = path.join(DATA, 'workuco.sqlite');
const PORT = Number(process.env.PORT || 4250);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const ADMIN_EMAIL = (process.env.WORKUCO_ADMIN_EMAIL || 'admin@workuco.com.ar').toLowerCase();
const ADMIN_PASS = process.env.WORKUCO_ADMIN_PASS || 'workuco2026';
const INVITE_LIMIT = Number(process.env.WORKUCO_INVITE_LIMIT) || 20; // invitaciones por empresa por día
const MAX_ALERTS = 10;
const MAX_FLYERS = 5;
const IMPORT_FAKE = process.env.WORKUCO_IMPORT_AI_FAKE === '1'; // sólo para pruebas: IA simulada
const CONTACT_WA = process.env.WORKUCO_CONTACT_WA || '2622 560059';
const CONTACT_IG = (process.env.WORKUCO_INSTAGRAM || 'workuco').replace(/^@/, '').replace(/[^\w.]/g, '');
/* lanzamiento: mientras valga 1 (por defecto), destacar avisos es gratis y el panel lo dice */
const LAUNCH_FREE = process.env.WORKUCO_LAUNCH_FREE !== '0';
const FEATURED_DAYS = [7, 15, 30];
const IMPORT_FAKE_REPLY = { avisos: [
  { title: 'Mozo para restaurante', companyName: 'Resto El Álamo', locality: 'Tunuyán', category: 'Gastronomía', type: 'Medio tiempo', modality: 'Presencial',
    description: 'Resto El Álamo busca mozo o moza para el turno noche en el centro de Tunuyán. Se valora experiencia en salón y buena atención.', contactPhone: '2622 15-555123' },
  { title: 'Cosechadores de manzana', companyName: 'Finca Las Pircas', locality: 'Tunuyán', category: 'Agricultura', type: 'Temporal', modality: 'Presencial', gig: true,
    salaryMin: 30000, salaryPeriod: 'día', duration: '3 semanas',
    description: 'Finca Las Pircas busca cosechadores de manzana para la temporada. Pago por jornada y traslado desde la plaza de Tunuyán.', contactPhone: '+54 9 2622 444777' },
] };
/* Fecha AR + n días (AAAA-MM-DD) */
const addDaysAR = (n) => new Date(Date.now() - 3 * 3600e3 + n * 86400000).toISOString().slice(0, 10);

fs.mkdirSync(CV_DIR, { recursive: true });
fs.mkdirSync(UP_DIR, { recursive: true });
const store = new Store(DB_FILE);
store.cleanSessions();

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
const send = (res, code, obj, headers = {}) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
};
const clean = (s, n = 500) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const cleanMultiline = (s, n = 5000) => String(s == null ? '' : s).replace(/\r/g, '').trim().slice(0, n);
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim());
const phoneOk = (s) => String(s || '').replace(/\D/g, '').length >= 6;
const arrOf = (v, max = 20, len = 40) => (Array.isArray(v) ? v : [])
  .map((x) => clean(x, len)).filter(Boolean).slice(0, max);

function readBody(req, limit = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('El archivo o formulario es demasiado grande'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      const k = part.slice(0, i).trim();
      const raw = part.slice(i + 1).trim();
      try { out[k] = decodeURIComponent(raw); } catch (_) { out[k] = raw; }
    }
  }
  return out;
}

/* Fecha local de Argentina (UTC-3), independiente del TZ del servidor. */
const todayAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

/* Solo URLs http(s) en el sitio web de la empresa. */
const cleanUrl = (s) => {
  const v = clean(s, 200);
  return /^https?:\/\//i.test(v) ? v : '';
};

function hashPassword(pass) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pass), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
function verifyPassword(pass, stored) {
  try {
    const [alg, salt, hash] = String(stored).split('$');
    if (alg !== 'scrypt' || !salt || !hash) return false;
    const test = crypto.scryptSync(String(pass), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return test.length === expected.length && crypto.timingSafeEqual(test, expected);
  } catch (_) { return false; }
}

const SESSION_TTL = 30 * 24 * 3600e3;
function setSession(res, role, req, ids = {}) {
  const token = crypto.randomBytes(24).toString('hex');
  store.createSession(token, role, ids.companyId || null, SESSION_TTL, ids.candidateId || null);
  const secure = /https/i.test(req.headers['x-forwarded-proto'] || '') || /^https:/.test(PUBLIC_URL) ? ' Secure;' : '';
  res.setHeader('Set-Cookie', `wk_sess=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL / 1000)};${secure}`);
  return token;
}
function clearSession(req, res) {
  const token = parseCookies(req).wk_sess;
  if (token) store.deleteSession(token);
  res.setHeader('Set-Cookie', 'wk_sess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

/* Imágenes: se guardan como archivo, nunca como base64 en la base. */
const IMG_TYPES = [
  { ext: 'jpg', mime: 'image/jpeg', magic: (b) => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF },
  { ext: 'png', mime: 'image/png', magic: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 },
  { ext: 'webp', mime: 'image/webp', magic: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];
function parseDataUrl(v) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(v || ''));
  if (!m) return null;
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!buf.length) return null;
  const type = IMG_TYPES.find((t) => t.magic(buf));
  if (!type) return null;
  return { buf, ext: type.ext, mime: type.mime };
}
function saveImage(dataUrl, prefix = 'img') {
  const img = parseDataUrl(dataUrl);
  if (!img) { const e = new Error('La imagen no es válida (usá JPG, PNG o WebP)'); e.status = 400; throw e; }
  if (img.buf.length > 5 * 1024 * 1024) { const e = new Error('La imagen supera los 5 MB'); e.status = 413; throw e; }
  const name = `${prefix}-${uid('')}.${img.ext}`;
  fs.writeFileSync(path.join(UP_DIR, name), img.buf);
  if (prefix !== 'perfil') queueThumb(name); /* las fotos de perfil ya son chicas (600 px) */
  return name;
}
const mediaUrl = (f) => (f ? (/^https?:|^\//.test(f) ? f : `/media/${f}`) : null);

/* ---------- miniaturas WebP para las listas (carga rápida con señal débil) ---------- */
const thumbs = new Set();        /* miniaturas que ya existen en uploads/ */
const thumbQueue = [];
let thumbBusy = false;
function queueThumb(name) {
  if (!name || imagesLib.isThumb(name) || thumbs.has(imagesLib.thumbName(name)) || thumbQueue.includes(name)) return;
  thumbQueue.push(name);
  if (!thumbBusy) runThumbs();
}
async function runThumbs() {
  thumbBusy = true;
  try {
    while (thumbQueue.length) {
      const name = thumbQueue.shift();
      const src = path.join(UP_DIR, name);
      const out = imagesLib.thumbName(name);
      if (!fs.existsSync(src)) continue;
      if (await imagesLib.makeThumb(src, path.join(UP_DIR, out))) thumbs.add(out);
    }
  } catch (e) { console.warn('Miniaturas:', e.message); }
  thumbBusy = false;
}
/* /media/flyer-x.jpg → /media/flyer-x-t.webp si ya está la miniatura (si no, la original) */
function thumbOf(url) {
  const m = /^\/media\/([^/?#]+)$/.exec(String(url || ''));
  if (!m) return url || null;
  const t = imagesLib.thumbName(m[1]);
  return thumbs.has(t) ? `/media/${t}` : url;
}
/* al arrancar: anota las miniaturas que hay y arma las que falten (imágenes subidas antes de esta versión) */
function backfillThumbs() {
  let files = [];
  try { files = fs.readdirSync(UP_DIR); } catch (_) { return; }
  for (const f of files) if (imagesLib.isThumb(f)) thumbs.add(f);
  imagesLib.tool().then((t) => {
    if (!t) { console.log('Miniaturas: sin cwebp ni ffmpeg (instalá el paquete "webp" para activarlas)'); return; }
    const pending = files.filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && !imagesLib.isThumb(f) && !/^perfil-/.test(f) && !thumbs.has(imagesLib.thumbName(f)));
    if (pending.length) console.log(`Miniaturas: armando ${pending.length} con ${t}`);
    pending.forEach(queueThumb);
  });
}
const galleryUrls = (list) => jparse(list, []).map(mediaUrl).filter(Boolean);
/* Foto de perfil: la dirección lleva la versión (el nombre del archivo, que cambia en cada subida).
   Si fuera siempre la misma, el navegador seguía mostrando la foto vieja guardada después de cambiarla. */
const candPhoto = (c, base = `/api/photo/c/${c.id}`) => (c.photo_file ? `${base}?v=${encodeURIComponent(path.parse(c.photo_file).name)}` : null);

function publicCompany(c, { privateView = false } = {}) {
  if (!c) return null;
  const out = {
    id: c.id, name: c.name, email: privateView ? c.email : undefined,
    phone: c.phone || '', website: c.website || '', description: c.description || '',
    locality: c.locality || '', verified: !!c.verified, plan: c.plan, claimed: c.claimed !== 0,
    logo: mediaUrl(c.logo_file), gallery: galleryUrls(c.gallery),
    createdAt: c.created_at,
  };
  if (privateView) {
    out.employees = c.employees || '';
    out.serviceInterest = servicesLib.interestOf(c);
    out.mailNotices = !c.mail_opt_out;
    out.prefs = prefsOf('company', c);
    const cfg = ai.configOf(c);
    out.ai = {
      provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl,
      enabled: cfg.enabled, auto: cfg.auto, hasKey: !!cfg.apiKey,
      keyMask: cfg.apiKey ? `${cfg.apiKey.slice(0, 3)}••••${cfg.apiKey.slice(-4)}` : '',
    };
  }
  return out;
}

function publicCandidate(c, { privateView = false } = {}) {
  if (!c) return null;
  const out = {
    id: c.id, name: c.name, phone: privateView ? c.phone : '',
    locality: c.locality || '', headline: c.headline || '', about: c.about || '',
    skills: jparse(c.skills, []), experience: c.experience || '', education: c.education || '',
    availability: c.availability || '', linkedin: c.linkedin || '',
    photo: candPhoto(c),
    hasCv: !!c.cv_file, cvName: c.cv_name || '',
    openToWork: !!c.open_to_work, categories: jparse(c.categories, []),
    createdAt: c.created_at,
  };
  if (privateView) {
    out.email = c.email; out.cvUrl = c.cv_file ? `/api/cv/c/${c.id}` : null;
    out.salaryMin = c.salary_min || 0; out.isPublic = !!c.is_public; out.publicSlug = c.public_slug || '';
    out.mailNotices = !c.mail_opt_out;
    out.prefs = prefsOf('candidate', c);
  }
  return out;
}

function current(req) {
  const token = parseCookies(req).wk_sess;
  if (!token) return null;
  const s = store.session(token);
  if (!s) return null;
  if (s.role === 'admin') return { role: 'admin', email: ADMIN_EMAIL };
  if (s.role === 'company') {
    const c = store.company(s.company_id);
    if (!c) return null;
    return { role: 'company', company: publicCompany(c, { privateView: true }) };
  }
  if (s.role === 'candidate') {
    const c = store.candidate(s.candidate_id);
    if (!c) return null;
    return { role: 'candidate', candidate: publicCandidate(c, { privateView: true }) };
  }
  return null;
}

/* Anti fuerza bruta en logins */
const fails = new Map();
const throttleKey = (req) => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local').toString().split(',')[0];
function throttled(req) {
  const f = fails.get(throttleKey(req));
  return f && f.until > now() ? Math.ceil((f.until - now()) / 1000) : 0;
}
function loginFailed(req) {
  const k = throttleKey(req);
  const f = fails.get(k) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= 8) { f.until = now() + 10 * 60000; f.n = 0; }
  fails.set(k, f);
}

/* CSRF básico: si el navegador manda Origin, debe coincidir con el host. */
function originOk(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === (req.headers['x-forwarded-host'] || req.headers.host); }
  catch (_) { return false; }
}

/* Validación de una oferta */
function validateJob(b, { hasFlyer = false } = {}) {
  const errors = {};
  const title = clean(b.title, 120);
  const description = cleanMultiline(b.description, 8000);
  const locality = JOB_LOCALITIES.includes(b.locality) ? b.locality : '';
  const category = CATEGORIES.includes(b.category) ? b.category : '';
  const type = TYPES.includes(b.type) ? b.type : '';
  const modality = MODALITIES.includes(b.modality) ? b.modality : '';
  if (title.length < 5) errors.title = 'El puesto debe tener al menos 5 caracteres';
  const minDesc = hasFlyer ? 20 : 60;
  if (description.length < minDesc) errors.description = `Describí el puesto con al menos ${minDesc} caracteres`;
  if (!locality) errors.locality = 'Elegí una localidad';
  if (!category) errors.category = 'Elegí una categoría';
  if (!type) errors.type = 'Elegí el tipo de empleo';
  if (!modality) errors.modality = 'Elegí la modalidad';
  const contactEmail = clean(b.contactEmail, 160).toLowerCase();
  if (!isEmail(contactEmail)) errors.contactEmail = 'Email de contacto inválido';
  const closesAt = clean(b.closesAt, 10);
  if (closesAt && !/^\d{4}-\d{2}-\d{2}$/.test(closesAt)) errors.closesAt = 'Fecha de cierre inválida';
  const amount = (v) => Math.min(99999999, Math.max(0, Math.round(Number(v) || 0)));
  let salaryMin = amount(b.salaryMin);
  const salaryMax = amount(b.salaryMax);
  if (!salaryMin && salaryMax) salaryMin = salaryMax;
  if (salaryMax && salaryMax < salaryMin) errors.salaryMax = 'El máximo no puede ser menor que el mínimo';
  const startDate = clean(b.startDate, 10);
  if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) errors.startDate = 'Fecha de inicio inválida';
  return {
    ok: Object.keys(errors).length === 0, errors,
    data: {
      title, description, locality, category, type, modality,
      responsibilities: cleanMultiline(b.responsibilities, 4000),
      requirements: cleanMultiline(b.requirements, 4000),
      experience: clean(b.experience, 160),
      schedule: clean(b.schedule, 160),
      salary: clean(b.salary, 120),
      contactEmail,
      contactPhone: clean(b.contactPhone, 60),
      closesAt,
      benefits: arrOf(b.benefits, 12, 40),
      positions: Math.min(99, Math.max(1, Number(b.positions) || 1)),
      salaryMin, salaryMax,
      salaryPeriod: SALARY_PERIODS.includes(b.salaryPeriod) ? b.salaryPeriod : 'mes',
      skills: arrOf(b.skills, 8, 30),
      gig: b.gig === true || b.gig === 1 || b.gig === '1',
      startDate, duration: clean(b.duration, 60),
    },
  };
}

/* Resumen público de una oferta (listados, recomendadas, invitaciones). */
function jobSummary(j) {
  return {
    id: j.id, title: j.title, companyId: j.companyId, companyName: j.companyName, companyVerified: j.companyVerified,
    companyLogo: j.companyLogo, companyGallery: j.companyGallery,
    locality: j.locality, category: j.category, type: j.type, modality: j.modality,
    salary: j.salary, salaryMin: j.salaryMin, salaryMax: j.salaryMax, salaryPeriod: j.salaryPeriod, salaryLabel: j.salaryLabel,
    skills: j.skills, gig: j.gig, startDate: j.startDate, duration: j.duration, positions: j.positions,
    sourceKind: j.sourceKind, sourceName: j.sourceName, flyer: j.flyer, flyerThumb: thumbOf(j.flyer), flyers: j.flyers,
    featured: j.featured, featuredUntil: j.featured ? j.featuredUntil : null, createdAt: j.createdAt, publishedAt: j.publishedAt, closesAt: j.closesAt,
    cosecha: !!j.cosecha,
  };
}

/* Compatibilidad entre una persona (fila de la base) y una oferta. null si el perfil está vacío. */
function matchFor(c, j, audience = 'candidate') {
  if (!c || !j) return null;
  const f = MONTH_FACTOR[j.salaryPeriod] || 1;
  const m = matchScore({
    skills: jparse(c.skills, []), locality: c.locality, localities: jparse(c.pref_localities, []), headline: c.headline, experience: c.experience,
    availability: c.availability, categories: jparse(c.categories, []), salaryMin: c.salary_min || 0,
  }, { ...j, salaryMin: j.salaryMin * f, salaryMax: j.salaryMax * f }, { audience });
  return m.score == null ? null : m;
}
const byMatchDesc = (a, b) => ((b.match ? b.match.score : -1) - (a.match ? a.match.score : -1));

/* Suma la compatibilidad a cada postulación que vino de un perfil. */
function withMatch(applications) {
  const jobs = new Map();
  const jobOf = (id) => { if (!jobs.has(id)) jobs.set(id, store.job(id)); return jobs.get(id); };
  return applications.map((a) => (a.candidateId
    ? { ...a, match: matchFor(store.candidate(a.candidateId), jobOf(a.jobId), 'company') } : a));
}

/* Las notificaciones nunca pueden hacer fallar la acción que las origina. */
/* ---------- mails (Resend) ---------- */
const MAILER = createMailer({
  apiKey: process.env.RESEND_API_KEY || '',
  from: process.env.WORKUCO_MAIL_FROM || 'WorkUco <onboarding@resend.dev>',
  replyTo: legal.legalInfo().email,
  fakeFile: process.env.WORKUCO_MAIL_FAKE === '1' ? path.join(DATA, 'outbox.jsonl') : '',
});
/* ---------- notificaciones en el celular (Web Push) ---------- */
const PUSHER = pushLib.createPusher({
  vapid: pushLib.loadVapid({ file: path.join(DATA, 'vapid.json'), publicKey: process.env.WORKUCO_VAPID_PUBLIC, privateKey: process.env.WORKUCO_VAPID_PRIVATE }),
  subject: `mailto:${(process.env.WORKUCO_GMAIL_FROM || 'contacto.workuco@gmail.com').trim()}`,
  fakeFile: process.env.WORKUCO_PUSH_FAKE === '1' ? path.join(DATA, 'push-outbox.jsonl') : '',
});
/* manda el aviso a todos los celulares de una cuenta; borra los que ya no existen. Nunca hace fallar nada. */
function pushTo(type, id, { title, body = '', url = '/' }) {
  let subs = [];
  try { subs = store.pushSubs(type, id); } catch (e) { console.warn('Push:', e.message); return; }
  const msg = { title: String(title || 'WorkUco').slice(0, 120), body: String(body || '').slice(0, 300), url: /^\/(?!\/)/.test(url || '') ? url : '/' };
  for (const sub of subs) {
    PUSHER.send(sub, msg).then((r) => { if (r.gone) { try { store.deletePushSub(sub.endpoint); } catch (_) {} } }).catch(() => {});
  }
}
/* cosas nuevas para revisar en el admin: le llegan al celular del dueño de WorkUco */
function notifyAdmin(title, body = '', link = '/admin') {
  pushTo('admin', 'admin', { title, body, url: link });
}

/* ---------- pagos que se vienen (servidor, dominio): avisos al celular del admin ---------- */
const billsList = () => bills.normalize(jparse(store.adminMeta('bills'), []));
const saveBills = (list) => store.setAdminMeta('bills', JSON.stringify(list));
function checkBills() {
  const { notices, list } = bills.due(billsList(), bills.todayAR());
  if (!notices.length) return;
  saveBills(list);
  for (const n of notices) notifyAdmin(n.title, n.body, '/admin');
}

/* Los links de los mails salen SIEMPRE de PUBLIC_URL, nunca del Host del pedido
   (si no, alguien podría pedir un "recuperar contraseña" que apunte a otro sitio). */
const mailOrigin = () => PUBLIC_URL || `http://localhost:${PORT}`;
/* direcciones de ejemplo o de fichas importadas: no se les escribe */
const mailable = (email) => !!email && isEmail(email) && !/@(demo\.workuco|import\.workuco)$/i.test(email);

/* Gmail con el mail ya cargado, abierto SIEMPRE en la cuenta de WorkUco (authuser elige la cuenta aunque el
   navegador tenga otras abiertas). Se puede cambiar con WORKUCO_GMAIL_FROM. */
const GMAIL_FROM = (process.env.WORKUCO_GMAIL_FROM || 'contacto.workuco@gmail.com').trim();
const gmailUrl = (to, subject, body) => `https://mail.google.com/mail/?${GMAIL_FROM ? `authuser=${encodeURIComponent(GMAIL_FROM)}&` : ''}view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
/* avisar por Gmail a una empresa importada */
const IMPORT_MAIL_SUBJECT = 'Publicamos su búsqueda en WorkUco';
const gmailCompose = (email, message) => (email && message ? gmailUrl(email, IMPORT_MAIL_SUBJECT, message) : '');
/* ---------- avisos importados: plazo, vencimiento y filas del admin ---------- */
const IMPORT_TTL_DEFAULT = 14;
const importTtlDays = () => {
  const n = Math.round(Number(store.adminMeta('import_ttl_days')));
  return n >= 7 && n <= 30 ? n : IMPORT_TTL_DEFAULT;
};
const importStartOf = (j) => j.imported_at || j.published_at || j.created_at || 0;
function importRows(origin) {
  const ttl = importTtlDays() * 86400000;
  return store.importedOverview().map(({ company: c, jobs }) => {
    const claimUrl = c.claim_token ? `${origin}/reclamar/${c.claim_token}` : '';
    const applications = jobs.reduce((n, j) => n + j.applications, 0);
    const claimed = c.claimed !== 0;
    const opportunity = !claimed && applications >= OPPORTUNITY_MIN;
    const open = jobs.find((j) => j.status === 'approved') || jobs[0];
    /* el mensaje guardado sólo vale si se escribió para la misma situación (normal / gran oportunidad) */
    const saved = c.claim_msg && !!c.claim_msg_opp === opportunity ? c.claim_msg : '';
    const msg = !claimUrl ? '' : (saved || (open ? defaultClaimMessage({ jobTitle: open.title, sourceName: open.source_name, applications, claimUrl }) : ''));
    const email = importEmailOf(c.id);
    return {
      id: c.id, name: c.name, phone: c.phone || '', locality: c.locality || '',
      claimed, notifyStatus: c.notify_status || 'sin_avisar', notifiedAt: c.notified_at || null,
      claimUrl, waUrl: msg && c.phone_norm ? `https://wa.me/549${c.phone_norm}?text=${encodeURIComponent(msg)}` : '',
      message: saved, messageText: msg, email, gmailUrl: gmailCompose(email, msg),
      applications, opportunity, opportunityNotifiedAt: c.opp_notified_at || null,
      expiresAt: claimed || !jobs.length ? null : Math.min(...jobs.map(importStartOf)) + ttl,
      jobs: jobs.map((j) => ({ id: j.id, title: j.title, status: j.status, closesAt: j.closes_at, sourceName: j.source_name || '', sourceText: j.source_text || '', applications: j.applications })),
      createdAt: c.created_at,
    };
  });
}
/* borra la empresa con todo lo suyo, también sus archivos (logo, fotos, flyers) del disco */
function deleteCompanyAndFiles(id) {
  const files = store.companyFiles(id);
  store.deleteCompanyCascade(id);
  files.forEach(removeUpload);
}
/* Borra los avisos importados que nadie reclamó en el plazo; avisa a quienes se postularon y lo deja registrado.
   Una empresa importada que nunca reclamó su cuenta se borra entera cuando se queda sin avisos. */
function sweepImported() {
  const expired = store.importJobsExpired(Date.now() - importTtlDays() * 86400000);
  const byCompany = new Map();
  for (const j of expired) { if (!byCompany.has(j.company_id)) byCompany.set(j.company_id, []); byCompany.get(j.company_id).push(j); }
  let deleted = 0;
  for (const [companyId, jobs] of byCompany) {
    const c = store.company(companyId);
    if (!c || c.claimed !== 0) continue;
    const ids = new Set(jobs.map((j) => j.id));
    const applicants = store.applicantsOf(companyId).filter((a) => ids.has(a.jobId));
    store.recordImportResponse({ company: c, action: 'vencida', jobTitles: jobs.map((j) => j.title) });
    const total = store.one('SELECT COUNT(*) AS n FROM jobs WHERE company_id=?', companyId).n;
    if (total <= jobs.length) deleteCompanyAndFiles(companyId);
    else {
      for (const j of jobs) {
        const r = store.one('SELECT flyer_file, flyers FROM jobs WHERE id=?', j.id);
        store.removeJob(j.id);
        if (r) [r.flyer_file, ...jparse(r.flyers, [])].filter((f) => f && !/^https?:|^\//.test(f)).forEach(removeUpload);
      }
    }
    deleted += jobs.length;
    for (const a of applicants) {
      tryNotify('candidate', a.candidateId, { kind: 'etapa', title: `La búsqueda "${a.jobTitle}" cerró`, body: 'Hay más búsquedas en WorkUco para vos.', link: '/buscar' });
    }
  }
  /* empresas importadas sin reclamar que ya no tienen ningún aviso (se los borraron o cerraron por otro lado):
     la cuenta no sirve para nada y se borra (con un día de margen, por si se está cargando) */
  const orphans = store.all(`SELECT id FROM companies c WHERE claimed=0 AND created_at<?
    AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.company_id=c.id)`, Date.now() - 86400000);
  for (const o of orphans) deleteCompanyAndFiles(o.id);
  if (deleted) console.log(`Avisos importados vencidos borrados: ${deleted}`);
  if (orphans.length) console.log(`Cuentas importadas sin reclamar y sin avisos borradas: ${orphans.length}`);
  return { deleted, companies: orphans.length };
}

function importEmailOf(companyId) {
  const r = store.one("SELECT contact_email FROM jobs WHERE company_id=? AND contact_email IS NOT NULL AND contact_email<>'' ORDER BY created_at DESC LIMIT 1", companyId);
  const e = r ? String(r.contact_email).trim().toLowerCase() : '';
  return isEmail(e) ? e : '';
}

function sendMail(to, { subject, title, body, cta, why }) {
  if (!mailable(to)) return Promise.resolve({ ok: false, error: 'dirección no habilitada' });
  const footer = `${why ? `${why} ` : ''}WorkUco · Empleos en el Valle de Uco · <a href="${mailOrigin()}/privacidad" style="color:#56615a">Privacidad</a>`;
  return MAILER.send({
    to, subject: subject || title,
    html: emailHtml({ title, body, cta, footer }),
    text: emailText({ title, body, cta, footerText: `${why || ''} WorkUco · ${mailOrigin()}`.trim() }),
  });
}

/* Tipos de aviso que cada cuenta puede prender o apagar por mail (la campanita recibe todo). */
const MAIL_TYPES = { candidate: ['postulaciones', 'invitaciones', 'alertas', 'guia'], company: ['postulantes', 'avisos', 'guia'] };
const MAIL_KIND = {
  candidate: { etapa: 'postulaciones', invitacion: 'invitaciones', alerta: 'alertas', guia: 'guia' },
  company: { postulacion: 'postulantes', oferta: 'avisos', guia: 'guia' },
};
const parseObj = (v) => { try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; } };
function mailPrefsOf(role, row) {
  const saved = parseObj(row && row.mail_prefs);
  return Object.fromEntries((MAIL_TYPES[role] || []).map((t) => [t, !(row && row.mail_opt_out) && saved[t] !== false]));
}
function prefsOf(role, row) {
  const mail = mailPrefsOf(role, row);
  if (role !== 'candidate') return { mail };
  return {
    localities: jparse(row.pref_localities, []), types: jparse(row.pref_types, []),
    modalities: jparse(row.pref_modalities, []), gigs: row.pref_gigs !== 0, mail, pushJobs: row.push_jobs === 1,
  };
}

/* Cada aviso de la campanita también llega por mail, salvo que la cuenta haya apagado ese tipo. */
function mailNotice(type, id, data) {
  const row = type === 'candidate' ? store.candidate(id) : type === 'company' ? store.company(id) : null;
  if (!row || row.mail_opt_out || (type === 'company' && row.claimed === 0)) return;
  const kindType = (MAIL_KIND[type] || {})[data.kind];
  if (kindType && mailPrefsOf(type, row)[kindType] === false) return;
  const settings = type === 'candidate' ? '/mi-perfil' : '/panel#empresa';
  const msg = lockScreenText(data);
  sendMail(row.email, {
    title: msg.title, body: msg.body,
    cta: data.link ? { label: 'Ver en WorkUco', url: `${mailOrigin()}${data.link}` } : null,
    why: `Te llega porque tenés una cuenta en WorkUco. Podés apagar estos avisos en ${mailOrigin()}${settings} ("Tus datos").`,
  }).catch(() => {});
}

/* el asunto del mail y la notificación del celular se ven en la pantalla bloqueada: sin el nombre de quien se postuló */
function lockScreenText(data) {
  return data.kind === 'postulacion'
    ? { title: `Nueva postulación para "${data.body}"`, body: 'Entrá a tu panel para ver el perfil, el mensaje y el CV.' }
    : { title: data.title, body: data.body || '' };
}

function tryNotify(type, id, data) {
  try { store.notify(type, id, data); } catch (e) { console.warn('Notificación:', e.message); }
  try { mailNotice(type, id, data); } catch (e) { console.warn('Aviso por mail:', e.message); }
  try { const m = lockScreenText(data); pushTo(type, id, { title: m.title, body: m.body, url: data.link || '/' }); } catch (e) { console.warn('Aviso al celular:', e.message); }
}

/* ---------- cobro de destacados (Mercado Pago) ---------- */
/* precios y "cobrar sí/no" se manejan desde el panel de admin; la clave de Mercado Pago, en el servidor */
function payConfig() {
  const prices = {};
  for (const d of FEATURED_DAYS) {
    const v = Number(store.adminMeta(`price_${d}`)) || 0;
    if (v > 0) prices[d] = v;
  }
  const charge = store.adminMeta('charge_featured') === '1';
  /* Mercado Pago avisa y vuelve por https: sin una dirección pública https no se cobra */
  const enabled = mp.connected() && charge && mp.isPublicHttps(PUBLIC_URL) && Object.keys(prices).length > 0;
  return { charge, prices, enabled };
}

/* ---------- extra "Avisar al celular": el aviso le llega al celular a la gente de su zona ---------- */
const PUSH_JOB_PRICE_DEFAULT = 3500;
function pushJobConfig() {
  const price = Number(store.adminMeta('price_push')) || PUSH_JOB_PRICE_DEFAULT;
  /* en lanzamiento es gratis; después se cobra cuando está prendido el cobro de destacados y Mercado Pago anda */
  const paid = !LAUNCH_FREE && store.adminMeta('charge_featured') === '1' && mp.connected() && mp.isPublicHttps(PUBLIC_URL) && price > 0;
  return { price, free: LAUNCH_FREE, paid, offered: LAUNCH_FREE || paid };
}
function pushJobState(j) {
  const cfg = pushJobConfig();
  const aud = j.status === 'approved' ? store.pushJobsAudience(j) : { all: [], ready: [] };
  return { offered: cfg.offered, free: cfg.free, price: cfg.price, reach: aud.ready.length, sentAt: j.pushSentAt, sentCount: j.pushSentCount,
    canSend: cfg.offered && j.status === 'approved' && !j.pushSentAt && aud.ready.length > 0 };
}
/* manda el aviso a la gente (una sola vez por aviso: claimJobPush lo garantiza).
   Si es pago y mientras se aprobaba la gente de la zona ya recibió otro aviso hoy, sale igual a quienes lo pidieron:
   lo que se pagó tiene que llegar. Sin nadie a quien mandarlo no se consume el envío (devuelve 0). */
function sendJobPush(j, { paid = false } = {}) {
  const aud = store.pushJobsAudience(j);
  const ids = aud.ready.length ? aud.ready : paid ? aud.all : [];
  if (!ids.length || !store.claimJobPush(j.id)) return 0;
  const company = store.company(j.companyId);
  for (const id of ids) {
    pushTo('candidate', id, { title: `Empleo nuevo en ${j.locality === ALL_VALLE ? 'todo el Valle de Uco' : j.locality}: ${j.title}`, body: `${company ? company.name : 'Una empresa'} busca personal. Tocá para ver el aviso.`, url: `/oferta/${j.id}` });
  }
  store.finishJobPush(j.id, ids);
  tryNotify('company', j.companyId, { kind: 'oferta', title: `Tu aviso le llegó al celular a ${ids.length} persona${ids.length === 1 ? '' : 's'}`, body: j.title, link: '/panel#ofertas' });
  return ids.length;
}

/* cuenta de Mercado Pago conectada (se guarda 10 minutos) y monto del pago de prueba */
let mpAccountCache = null;
const MP_TEST_AMOUNT = 100;

/* ---------- CV Pro: CV con IA guiada (DeepSeek u otra IA del servidor) ----------
   Qué incluye el pago y por qué: docs/superpowers/specs/2026-12-15-cv-ia-guiada-design.md */
const CV_PRICE_DEFAULT = 2000;
const CV_MAX_VERSIONS = 3; // vistas previas antes de pagar (la primera incluida)
const CV_MAX_DAILY = 3; // análisis por día por cuenta
const CV_REWRITES = 5; // ajustes con IA incluidos en el pago
const CV_MAX_CALLS = 1 + CV_MAX_VERSIONS + CV_REWRITES + 3; // llamadas a la IA por orden (con margen por errores)
const cvNum = (k, d) => { const n = Number(process.env[k]); return Number.isFinite(n) && n > 0 ? n : d; };
/* precios de la IA en US$ por millón de tokens (sólo para estimar y topar el gasto): DeepSeek deepseek-flash, horario pico */
const CV_PRICE_IN = () => cvNum('WORKUCO_CV_AI_PRICE_IN', 0.30);
const CV_PRICE_CACHED = () => cvNum('WORKUCO_CV_AI_PRICE_CACHED', 0.006);
const CV_PRICE_OUT = () => cvNum('WORKUCO_CV_AI_PRICE_OUT', 1.20);
const CV_MAX_USD_ORDER = () => cvNum('WORKUCO_CV_AI_MAX_USD_ORDER', 0.05);
const CV_DAILY_MAX = () => cvNum('WORKUCO_CV_AI_DAILY_MAX', 400);
/** IA del CV: sólo WORKUCO_CV_AI_* (p. ej. DeepSeek). No se usa la del importador: el aviso de privacidad y los topes
    de gasto están pensados para esta. La clave sólo vive en el servidor. */
function cvAiConfig() {
  const c = ai.importConfig(process.env, 'WORKUCO_CV_AI');
  if (!c) return null;
  /* DeepSeek "piensa" por defecto: más lento y caro; para un CV no hace falta */
  const noThinking = process.env.WORKUCO_CV_AI_THINKING !== 'on' && /deepseek/i.test(`${c.baseUrl} ${c.model}`);
  return { ...c, noThinking, own: true };
}
/** Fotos del CV: sólo si la IA del CV lee imágenes (WORKUCO_CV_AI_VISION=1). */
function cvVisionConfig() {
  const c = cvAiConfig();
  return c && process.env.WORKUCO_CV_AI_VISION === '1' ? c : null;
}
const cvProAi = () => !!(IMPORT_FAKE || cvAiConfig());
const cvProVision = () => !!((IMPORT_FAKE && process.env.WORKUCO_CV_AI_VISION !== '0') || cvVisionConfig());
function cvSettings() {
  return { cvPrice: Number(store.adminMeta('price_cv')) || CV_PRICE_DEFAULT, sellCv: store.adminMeta('sell_cv') === '1' };
}
/* ---------- Pack Cosecha ---------- */
const COSECHA_DAYS = 30;
const COSECHA_INVITES = 100; // invitaciones por día con el pack
/* precio sugerido: 30 días, hasta 5 avisos de cosecha destacados, 100 invitaciones por día y sello (unos $ 1.500 por día).
   El admin lo cambia en Pagos; la venta se prende aparte ("Vender Pack Cosecha"). */
const COSECHA_PRICE_DEFAULT = 45000;
function cosechaConfig() {
  const price = Number(store.adminMeta('price_cosecha')) || COSECHA_PRICE_DEFAULT;
  const sell = store.adminMeta('sell_cosecha') === '1';
  return { price, sell, enabled: sell && price > 0 && mp.connected() && mp.isPublicHttps(PUBLIC_URL) };
}
const inviteLimit = (companyId) => (store.cosechaActive(companyId) ? COSECHA_INVITES : INVITE_LIMIT);
function cosechaState(companyId) {
  const c = store.company(companyId);
  const cfg = cosechaConfig();
  const active = store.cosechaActive(companyId);
  return {
    active, until: active ? c.cosecha_until : null, requested: !!c.cosecha_req_at,
    eligible: store.cosechaEligible(companyId).length, featured: store.cosechaFeaturedCount(companyId),
    price: cfg.price, payEnabled: cfg.enabled, launchFree: LAUNCH_FREE, inviteLimit: inviteLimit(companyId),
    days: COSECHA_DAYS, maxJobs: 5,
  };
}
function activateCosechaFor(companyId, days, body) {
  const r = store.activateCosecha(companyId, days);
  if (r) {
    tryNotify('company', companyId, {
      kind: 'oferta', title: 'Tu Pack Cosecha está activo',
      body: body || `Hasta el ${new Date(r.until - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/')}: tus avisos de cosecha salen arriba y podés invitar hasta ${COSECHA_INVITES} personas por día.`,
      link: '/panel',
    });
  }
  return r;
}

/* ---------- Convocatoria masiva: planes de 30 días (equipo | cuadrilla). Llega por la campanita y el celular
   a quien tiene cuenta; al resto, la empresa se lo manda por WhatsApp con el texto armado. Nunca por mail. ---------- */
function convocaConfig() {
  const plans = Object.values(convoca.PLANS).map((pl) => ({ ...pl, price: Number(store.adminMeta(`price_convoca_${pl.id}`)) || pl.price }));
  const sell = store.adminMeta('sell_convoca') === '1';
  return { plans, sell, enabled: sell && mp.connected() && mp.isPublicHttps(PUBLIC_URL) };
}
const convocaSettings = () => { const c = convocaConfig(); return { convocaEquipoPrice: c.plans[0].price, convocaCuadrillaPrice: c.plans[1].price, sellConvoca: c.sell }; };
function convocaStatus(companyId) {
  const st = store.convocaState(companyId);
  const cfg = convocaConfig();
  return { ...st, plans: cfg.plans, payEnabled: cfg.enabled, days: convoca.DAYS,
    members: store.teamMembers(companyId).length, maxMembers: st.plan ? convoca.PLANS[st.plan].maxMembers : 0 };
}
function activateConvocaFor(companyId, plan, body) {
  const r = store.activateConvoca(companyId, plan, convoca.DAYS);
  if (r) {
    const fecha = new Date(r.until - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
    tryNotify('company', companyId, { kind: 'oferta', title: `Tu plan ${convoca.PLANS[plan].name} está activo`,
      body: body || `Hasta el ${fecha}. Entrá a Convocatorias en tu panel para cargar tu equipo.`, link: '/panel#callouts' });
  }
  return r;
}
/* la página que abre cada persona con su link: quién la convoca, el mensaje y los botones Voy / No puedo */
function convocaPageVars(r) {
  const e = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const shell = (inner) => `<section class="band-night co-hero"><div class="container co-wrap">${inner}</div></section>`;
  if (!r) return { BODY: shell('<p class="co-kicker">Convocatoria</p><h1 class="display">No encontramos esta convocatoria.</h1><p class="hero-sub">Revisá que el link esté completo, tal como te llegó.</p><a class="btn btn-primary" href="/">Ir a WorkUco</a>') };
  const optedOut = store.isOptedOut(r.companyId, convoca.optKeys(r));
  const closed = calloutClosed(r);
  const fecha = (ms) => new Date(ms - 3 * 3600e3).toISOString().replace(/^(\d+)-(\d+)-(\d+)T(\d+:\d+).*/, '$3/$2 a las $4');
  const answer = r.response === 'voy' ? '<p class="co-state co-state-yes" data-co-state>Respondiste: <strong>Voy</strong>. ¡Gracias!</p>'
    : r.response === 'no' ? '<p class="co-state co-state-no" data-co-state>Respondiste: <strong>No puedo</strong>. Gracias por avisar.</p>'
      : '<p class="co-state" data-co-state hidden></p>';
  let actions;
  if (optedOut) actions = `<p class="co-closed">Listo: no vas a recibir más mensajes de ${e(r.companyName)} por WorkUco.</p>`;
  else if (closed) actions = `${answer}<p class="co-closed"><strong>Convocatoria cerrada.</strong> Ya no se aceptan respuestas.</p>`;
  else {
    actions = `${answer}
      <div class="co-actions" role="group" aria-label="Tu respuesta">
        <button class="co-btn co-yes${r.response === 'voy' ? ' is-on' : ''}" type="button" data-co-answer="voy"><span aria-hidden="true">✓</span> Voy</button>
        <button class="co-btn co-no${r.response === 'no' ? ' is-on' : ''}" type="button" data-co-answer="no"><span aria-hidden="true">✕</span> No puedo</button>
      </div>
      <label class="co-note"><span>Nota para la empresa (opcional)</span>
        <input type="text" maxlength="${convoca.MAX_NOTE}" placeholder="Por ejemplo: llego 7:30" value="${e(r.note)}" data-co-note></label>`;
  }
  const baja = optedOut ? '' : `<p class="co-baja">¿No querés recibir más mensajes de ${e(r.companyName)}? <button class="link-btn" type="button" data-co-baja>Darme de baja</button></p>`;
  return { BODY: shell(`
    <p class="co-kicker"><span class="co-dot" aria-hidden="true"></span> Convocatoria</p>
    <h1 class="display co-company">${e(r.companyName)} <span class="lime">te convoca</span></h1>
    <p class="co-via">a través de WorkUco · hola, ${e(r.name.split(' ')[0])}</p>
    <article class="co-card" data-co-token="${e(r.token)}">
      <h2>${e(r.title)}</h2>
      <p class="co-msg">${e(r.message).replace(/\n/g, '<br>')}</p>
      ${r.deadline ? `<p class="co-deadline">Respondé antes del ${fecha(r.deadline)}</p>` : ''}
      ${actions}
    </article>
    ${baja}
    <p class="co-foot">Este mensaje lo manda ${e(r.companyName)} a su equipo. WorkUco no comparte tus datos con otras empresas. <a href="/acceder?rol=empleado&amp;modo=registro&amp;next=/mi-perfil">Creá tu cuenta gratis</a> para que las próximas te lleguen directo al celular.</p>`) };
}
const convocaLink = (token) => `${mailOrigin()}/convocatoria/${token}`;
const calloutClosed = (c) => (c.deadline && c.deadline < Date.now()) || (c.createdAt || c.calloutCreatedAt) < Date.now() - convoca.DAYS * 86400000;
/* cómo ve la empresa a cada persona convocada: su respuesta y, si no le llegó por WorkUco, el WhatsApp armado */
function recipientView(r, callout, companyName) {
  const optedOut = store.isOptedOut(callout.companyId, convoca.optKeys(r));
  const text = convoca.waText({ company: companyName, title: callout.title, message: callout.message, link: convocaLink(r.token) });
  return { id: r.id, name: r.name, phone: r.phone, hasAccount: !!r.candidateId, notified: r.notified, response: r.response, note: r.note,
    respondedAt: r.respondedAt, manual: r.manual, optedOut, waUrl: optedOut ? '' : convoca.waUrl(r.phone, text) };
}

function cvProConfig() {
  const s = cvSettings();
  const enabled = cvProAi();
  return { enabled, price: s.cvPrice, canPay: enabled && s.sellCv && mp.connected() && mp.isPublicHttps(PUBLIC_URL),
    vision: enabled && cvProVision(), versions: CV_MAX_VERSIONS, rewrites: CV_REWRITES };
}
function cvLimitError(msg) { const e = new Error(msg); e.status = 429; e.user = true; return e; }
/**
 * Pide algo a la IA del CV y devuelve el JSON (o la respuesta simulada en pruebas). Antes de llamar revisa los topes
 * (diario global y por orden, en llamadas y en US$) y después anota tokens y costo. Una sola llamada, sin reintentos.
 */
async function cvAi(prompt, { images = [], fake, order = null, kind, maxTokens = 3000 }) {
  if (store.cvAiToday().calls >= CV_DAILY_MAX()) throw cvLimitError('El servicio está muy pedido hoy. Probá mañana.');
  if (order && (order.aiCalls >= CV_MAX_CALLS || order.aiCost >= CV_MAX_USD_ORDER())) {
    throw cvLimitError('Este CV ya usó todos los pedidos a la IA que incluye. Podés editarlo a mano.');
  }
  const log = (ok, u = {}) => {
    const tin = Number(u.in) || 0; const tout = Number(u.out) || 0; const cached = Math.min(tin, Number(u.cached) || 0);
    const cost = ((tin - cached) * CV_PRICE_IN() + cached * CV_PRICE_CACHED() + tout * CV_PRICE_OUT()) / 1e6;
    store.logCvAi({ orderId: order ? order.id : null, kind, ok, tokensIn: tin, tokensOut: tout, cost });
    return cost;
  };
  if (IMPORT_FAKE) {
    const out = fake();
    /* tokens aproximados del pedido simulado (4 caracteres ≈ 1 token), para probar los topes */
    const cost = log(true, { in: Math.ceil((prompt.system.length + prompt.user.length) / 4), out: Math.ceil(JSON.stringify(out).length / 4) });
    return Object.defineProperty(out, '__cost', { value: cost, enumerable: false });
  }
  const cfg = images.length ? cvVisionConfig() : cvAiConfig();
  if (!cfg) { const e = new Error('El servicio no está disponible en este momento'); e.status = 503; throw e; }
  let out;
  try { out = await ai.callProvider({ ...cfg, strictMax: true }, { ...prompt, images, maxTokens }); } catch (e) { log(false); throw e; }
  const cost = log(true, out.__usage);
  return Object.defineProperty(out, '__cost', { value: cost, enumerable: false });
}
/** Perfil que se manda a la IA: sin nombre, mail ni teléfono (el contacto lo pone el servidor). */
function cvProfileForAi(c) {
  const p = cvProfileOf(c);
  return cvpro.redact(JSON.stringify({ localidad: p.locality, titular: p.headline, sobre: p.about, habilidades: p.skills,
    experiencia: p.experience, estudios: p.education, disponibilidad: p.availability }), { names: [c.name] });
}
/** El nombre y el contacto del CV salen del perfil de la persona, nunca de la IA. */
function cvWithContact(cv, c) {
  return { ...cv, name: c.name || '', contact: { ...cv.contact, phone: c.phone || '', email: c.email || '', locality: c.locality || cv.contact.locality || '' } };
}
/** Aviso al que apunta el CV (sólo avisos publicados). */
function cvJob(jobId) {
  const j = jobId ? store.job(String(jobId)) : null;
  return j && j.status === 'approved' ? j : null;
}
/** Lo que la persona dio (perfil), en texto: sirve para la IA y para el control anti-invención. */
function cvProfileOf(c) {
  return {
    name: c.name, email: c.email, phone: c.phone || '', locality: c.locality || '', headline: c.headline || '', about: c.about || '',
    skills: jparse(c.skills, []), experience: c.experience || '', education: c.education || '', availability: c.availability || '',
  };
}
/** Lo que ve la persona: sin el texto original; antes de pagar, el CV recortado. */
function cvOrderOut(o) {
  const { sourceText, candidateId, aiCost, aiCalls, hasPhoto, ...rest } = o;
  const photo = hasPhoto && o.inputs.foto === 'si' ? `/api/cvpro/${o.id}/photo?v=${o.updatedAt}` : null;
  const j = o.jobId ? store.job(o.jobId) : null;
  const answered = new Set(o.answers.map((a) => a.id));
  return { ...rest, job: j ? { id: j.id, title: j.title, companyName: j.companyName || '' } : null,
    pending: o.questions.filter((q) => !answered.has(q.id)), photo, photoAsked: !!o.inputs.foto,
    cv: o.cv ? { ...(o.status === 'pagado' ? o.cv : cvpro.previewCv(o.cv)), photo } : null };
}
/** La foto que va en el PDF: sólo si la persona eligió ponerla. */
const cvPhotoOf = (o) => (o.hasPhoto && o.inputs.foto === 'si' ? store.cvOrderPhoto(o.id) : null);
/** Genera una versión: devuelve el CV validado (sin nada inventado) y las preguntas nuevas que hizo la IA. */
async function cvGenerate(order, cand, { inputs: allInputs, request, job = null, style = null }) {
  /* el estilo y la foto no son datos de la persona: no van a la IA ni cuentan para el control anti-invención */
  const { estilo, foto, ...inputs } = allInputs || {};
  const extracted = (order.analysis && order.analysis.extracted) || {};
  const answers = order.answers.filter((a) => a.a);
  const pref = style || estilo || null;
  const raw = await cvAi(cvpro.generatePrompt({ extracted, inputs, answers, request, job, names: [cand.name], style: pref }), {
    order, kind: order.status === 'pagado' ? 'ajuste' : 'version', maxTokens: 3500, fake: () => cvpro.fakeCv(extracted, { answers }) });
  /* lo permitido sale SÓLO de lo que dio la persona: su texto, sus respuestas (no las preguntas, que las escribe la IA),
     lo que completó y su perfil. Lo que "extrajo" la IA no cuenta, salvo con fotos (ahí no hay otro texto).
     El aviso tampoco: lo que pide el aviso no es algo que la persona hizo. */
  const corpus = cvpro.allowedCorpus(order.sourceText, inputs, answers.map((a) => a.a), cvProfileOf(cand),
    order.sourceKind === 'fotos' ? extracted : '');
  const cv = cvWithContact(cvpro.applyStyle(cvpro.normalizeCv(raw, corpus), pref), cand);
  const known = new Set(order.questions.map((q) => cvpro.norm(q.q)));
  const fresh = cvpro.normalizeQuestions(raw.questions).filter((q) => !known.has(cvpro.norm(q.q)))
    .map((q, i) => ({ ...q, id: `g${order.versions + 1}${i}-${q.id}` }));
  return { cv, questions: [...order.questions, ...fresh].slice(-20) };
}
const cvFileName = (cv) => `CV ${String(cv.name || '').replace(/[^\p{L}\p{N} .-]+/gu, '').trim() || 'WorkUco'}.pdf`;
const cvAccentHex = (cv) => (cvpro.ACCENTS.find((a) => a.id === cv.accent) || cvpro.ACCENTS[0]).hex;
/**
 * Aplica un pago de Mercado Pago: lo consulta con nuestra clave (nunca se cree el aviso tal cual),
 * controla referencia, estado, moneda y monto, y lo aplica una sola vez según el tipo:
 * 'destacado' → destaca el aviso; 'cv' → marca pagada la orden de CV Pro.
 * Con ownerId (y kind), sólo lo aplica si el pago es de esa cuenta y de ese tipo (si no, devuelve null).
 */
async function settlePayment(mpPaymentId, { companyId = null, kind = null } = {}) {
  const p = await mp.getPayment(mpPaymentId);
  const row = store.payment(p.external_reference);
  if (!row || (companyId && row.company_id !== companyId) || (kind && ![].concat(kind).includes(row.kind))) return null;
  if (p.status === 'approved') {
    if (p.currency_id !== 'ARS' || Number(p.transaction_amount) < row.amount) {
      store.setPaymentStatus(row.id, 'monto_incorrecto', p.id);
      console.warn(`Pago ${p.id}: monto o moneda distintos (${p.transaction_amount} ${p.currency_id}, esperado ${row.amount} ARS)`);
    } else if (store.approvePayment(row.id, p.id)) {
      /* approvePayment devuelve true sólo la primera vez: lo que sigue pasa una sola vez por pago */
      if (row.kind === 'convoca_equipo' || row.kind === 'convoca_cuadrilla') {
        activateConvocaFor(row.company_id, row.kind.slice(8), `Pago aprobado por $ ${row.amount.toLocaleString('es-AR')}. Entrá a Convocatorias en tu panel para cargar tu equipo.`);
      } else if (row.kind === 'cosecha') {
        activateCosechaFor(row.company_id, row.days || COSECHA_DAYS, `Pago aprobado por $ ${row.amount.toLocaleString('es-AR')}. Tus avisos de cosecha salen arriba y podés invitar hasta ${COSECHA_INVITES} personas por día.`);
      } else if (row.kind === 'prueba') {
        notifyAdmin('Llegó el pago de prueba', `$ ${row.amount.toLocaleString('es-AR')} aprobado en Mercado Pago (pago ${p.id}). El cobro funciona de punta a punta.`, '/admin#pagos');
      } else if (row.kind === 'push') {
        const j = store.job(row.job_id);
        const n = j && j.status === 'approved' ? sendJobPush(j, { paid: true }) : 0;
        /* pagó y no salió (el aviso se cerró o ya no queda nadie en la zona): se avisa para devolver el pago */
        if (!n) {
          tryNotify('company', row.company_id, { kind: 'oferta', title: 'No pudimos mandar tu aviso al celular', body: `${row.job_title} — te devolvemos los $ ${row.amount.toLocaleString('es-AR')}. Escribinos si tenés dudas.`, link: '/panel#ofertas' });
          notifyAdmin('Devolver un pago de "Avisar al celular"', `${row.job_title} · $ ${row.amount.toLocaleString('es-AR')} · no había a quién mandarlo`, '/admin');
        }
      } else if (row.kind === 'cv') {
        if (row.ref_id && store.payCvOrder(row.ref_id, p.id)) {
          tryNotify('candidate', row.company_id, {
            kind: 'cvpro', title: 'Tu CV Pro ya está listo para descargar',
            body: `Pago aprobado por $ ${row.amount.toLocaleString('es-AR')}. Podés bajarlo y ajustarlo cuando quieras.`, link: `/cv-pro/${row.ref_id}`,
          });
        }
      } else {
        const j = store.job(row.job_id);
        /* si ya estaba destacado, los días se suman a los que le quedaban; uno sin vencimiento queda igual */
        if (j && !(j.featured && j.featuredUntil == null)) {
          const base = Math.max(Date.now(), j.featured && j.featuredUntil ? j.featuredUntil : 0);
          store.setJobFeatured(j.id, base + row.days * 86400000);
        }
        tryNotify('company', row.company_id, {
          kind: 'oferta', title: `Tu aviso quedó destacado por ${row.days} días`,
          body: `${row.job_title} — pago aprobado por $ ${row.amount.toLocaleString('es-AR')}`, link: '/panel#ofertas',
        });
      }
    }
  } else if (['pending', 'in_process', 'rejected', 'cancelled', 'refunded', 'charged_back'].includes(p.status)) {
    store.setPaymentStatus(row.id, p.status, p.id);
  }
  return store.payment(row.id);
}

/* recuperar contraseña: código aleatorio por mail; en la base sólo queda su hash */
const RESET_TTL = 60 * 60 * 1000;
const forgotByIp = new Map();
function forgotLimited(req) {
  const key = throttleKey(req);
  const recent = (forgotByIp.get(key) || []).filter((t) => t > Date.now() - 60 * 60 * 1000);
  recent.push(Date.now());
  forgotByIp.set(key, recent);
  if (forgotByIp.size > 5000) forgotByIp.clear();
  return recent.length > 10;
}
const resetHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

const STAGE_NOTICE = {
  revisado: (c, t) => ['Tu postulación está en revisión', `${c} está mirando tu perfil para ${t}.`],
  entrevista: (c, t) => ['¡Te quieren entrevistar!', `${c} quiere conocerte por el puesto de ${t}. Estate atento/a al teléfono.`],
  ofrecido: (c, t) => ['¡Recibiste una oferta!', `${c} te hizo una propuesta por el puesto de ${t}.`],
  contratado: (c, t) => ['¡Felicitaciones, quedaste!', `${c} te eligió para el puesto de ${t}.`],
  descartado: (c, t) => ['Novedades de tu postulación', `${c} siguió con otros perfiles para ${t}. Gracias por postularte: hay más búsquedas para vos.`],
};

/* una alerta puede tener una localidad o varias ("San Carlos,Tunuyán", de las preferencias) */
const alertLocs = (a) => String(a.locality || '').split(',').filter(Boolean);
function alertLabel(a) {
  return [a.q ? `"${a.q}"` : '', a.gig ? 'Changas' : '', a.category, alertLocs(a).join(' o '), a.type, a.modality].filter(Boolean).join(' · ');
}
function alertMatches(a, j) {
  if (alertLocs(a).length && j.locality !== ALL_VALLE && !alertLocs(a).includes(j.locality)) return false;
  if (a.category && a.category !== j.category) return false;
  if (a.type && a.type !== j.type) return false;
  if (a.modality && a.modality !== j.modality) return false;
  if (a.gig && !j.gig) return false;
  if (a.q && !norm(`${j.title} ${j.description} ${j.companyName}`).includes(norm(a.q))) return false;
  return true;
}
/* Al publicarse una oferta: avisa a la empresa y a cada persona con una alerta que coincide (una vez). */
function announceJob(j) {
  tryNotify('company', j.companyId, { kind: 'oferta', title: 'Tu aviso ya está publicado', body: j.title, link: `/oferta/${j.id}` });
  if (!store.claimAnnouncement(j.id)) return; // ya se avisó a las alertas: no repetir al reaprobar
  try {
    const seen = new Set();
    for (const a of store.allAlerts()) {
      if (seen.has(a.candidateId) || !alertMatches(a, j)) continue;
      seen.add(a.candidateId);
      tryNotify('candidate', a.candidateId, {
        kind: 'alerta', title: `Nueva oferta para tu alerta: ${j.title}`,
        body: `${j.companyName} · ${j.locality}${j.salaryLabel ? ` · ${j.salaryLabel}` : ''}`, link: `/oferta/${j.id}`,
      });
    }
  } catch (e) { console.warn('Alertas:', e.message); }
}

/* Una empresa puede ver datos de una persona sólo si esa persona se le postuló. */
const companyHasApplicant = (companyId, candidateId) => !!store.one(`SELECT 1 AS x FROM applications a
  JOIN jobs j ON j.id=a.job_id WHERE a.candidate_id=? AND j.company_id=? LIMIT 1`, candidateId, companyId);

/* ------------------------------------------------------------------ */
/* Páginas                                                             */
/* ------------------------------------------------------------------ */
const NAV_ITEMS = [
  ['/', 'Inicio'],
  ['/buscar', 'Buscar empleo'],
  ['/changas', 'Changas'],
  ['/vecinos', 'Vecinos'],
  ['/flyers', 'Wik Works'],
  ['/guia', 'Guía'],
  ['/publicar', 'Para empresas'],
];

/* Logo de marca: "la W que se tilda". Una W cuyo último trazo se cierra como un tilde ✓:
   en WorkUco conseguís trabajo. La W toma el color del texto; el tilde, el acento (--brand-dot). */
const brandMark = () => `<svg class="brand-svg" viewBox="0 0 40 40" width="30" height="30" aria-hidden="true">
  <path d="M6.8 15.6 12.4 28.4 18 18" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="brand-dot" d="M18 18 22.8 26.8 33.2 11.6" fill="none" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

/* Tipografías propias (antes Google Fonts: dos conexiones más antes de mostrar texto en el celular).
   Se precargan las dos de letras latinas, que son las que usa la página. */
const HEAD_EXTRA = `<link rel="preload" href="/fonts/bricolage-grotesque-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/fonts/fonts.css">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/valle.css">
  <link rel="manifest" href="/manifest.webmanifest">
  <script src="/pwa.js" defer></script>`;

/* ícono del botón "Instalar app" (flecha hacia un celular) */
const APP_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M12 7v7"/><path d="m9 11 3 3 3-3"/><path d="M10.5 18.5h3"/></svg>';

/* Animación de inicio: se dibuja la W del logo, se cierra el tilde y se completa "WorkUco".
   Una vez por visita (sessionStorage), se saltea con un toque o una tecla y no se muestra
   con "reducir movimiento". Sin JS queda oculta, así nunca tapa la página. */
const INTRO_HTML = `<div class="wk-intro" id="wk-intro" aria-hidden="true" hidden>
  <p class="wk-intro-word"><svg class="wk-intro-w" viewBox="4.7 9.5 30.6 21"><path pathLength="1" d="M6.8 15.6 12.4 28.4 18 18"/><path class="wk-intro-tick" pathLength="1" d="M18 18 22.8 26.8 33.2 11.6"/></svg><span class="wk-intro-rest">ork<b>Uco</b></span></p>
</div>
<script>(function(){var el=document.getElementById('wk-intro');try{if((window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)||sessionStorage.getItem('wk-intro'))return el.remove();sessionStorage.setItem('wk-intro','1');}catch(e){return el.remove();}el.hidden=false;var t,out=function(){clearTimeout(t);if(el.classList.contains('is-out'))return;el.classList.add('is-out');setTimeout(function(){el.remove();},340);};t=setTimeout(out,1700);el.addEventListener('pointerdown',out);document.addEventListener('keydown',out,{once:true});})();</script>`;

function navHtml(active) {
  const links = NAV_ITEMS.map(([href, label]) =>
    `<a class="nav-link${active === href ? ' is-active' : ''}" href="${href}">${label}</a>`).join('');
  return `${INTRO_HTML}
<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="/" aria-label="WorkUco, inicio">
      ${brandMark()}
      <span class="brand-name">Work<b>Uco</b></span>
    </a>
    <nav class="main-nav" aria-label="Principal">${links}</nav>
    <div class="header-actions" data-auth-slot>
      <a class="btn btn-ghost btn-sm" href="/acceder">Ingresar</a>
      <a class="btn btn-primary btn-sm" href="/publicar">Publicar empleo</a>
    </div>
    <button class="app-install" type="button" data-app-install hidden title="Instalar WorkUco en tu celular o compu">${APP_ICON}<span>Instalar app</span></button>
    <button class="menu-toggle" type="button" aria-label="Abrir menú" aria-expanded="false" data-menu-toggle>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    </button>
  </div>
  <div class="mobile-menu" data-mobile-menu hidden>
    ${NAV_ITEMS.map(([href, label]) => `<a href="${href}">${label}</a>`).join('')}
    <a href="/acceder" data-auth-mobile>Ingresar</a>
    <button class="mobile-install" type="button" data-app-install hidden>${APP_ICON} Instalar la app de WorkUco</button>
    <button class="mobile-wik" type="button" data-wik-toggle aria-pressed="true">
      <span>Botón de Wik Works</span><span class="mobile-wik-state" data-wik-state>Activado</span>
    </button>
  </div>
</header>${process.env.WORKUCO_DEMO === '1' ? '\n<div class="demo-strip" role="note"><span class="ds-long">Modo demostración: las empresas, personas y ofertas que ves son ficticias.</span><span class="ds-short">Demo: empresas y personas ficticias</span></div>' : ''}`;
}

function footerSocial() {
  const n = normPhone(CONTACT_WA);
  const links = [
    n ? `<a class="footer-social-link" href="https://wa.me/549${n}" target="_blank" rel="noopener" aria-label="WhatsApp de WorkUco">${pageIcon('WHATSAPP', 18)}<span>WhatsApp</span></a>` : '',
    CONTACT_IG ? `<a class="footer-social-link" href="https://www.instagram.com/${CONTACT_IG}/" target="_blank" rel="noopener" aria-label="Instagram de WorkUco">${pageIcon('INSTAGRAM', 18)}<span>@${CONTACT_IG}</span></a>` : '',
  ].filter(Boolean);
  return links.length ? `      <div class="footer-social">${links.join('')}</div>` : '';
}

function footerHtml() {
  return `<footer class="site-footer">
  <div class="container footer-grid">
    <div class="footer-brand">
      <a class="brand" href="/">
        ${brandMark()}
        <span class="brand-name">Work<b>Uco</b></span>
      </a>
      <p>El portal de empleo del Valle de Uco. Conectamos talento local con empresas de San Carlos, Tunuyán y Tupungato.</p>
${footerSocial()}
    </div>
    <div class="footer-col">
      <h4>Para personas</h4>
      <a href="/buscar">Buscar empleo</a>
      <a href="/changas">Changas por día</a>
      <a href="/mi-perfil">Mi perfil y postulaciones</a>
      <a href="/acceder?rol=empleado">Crear cuenta</a>
    </div>
    <div class="footer-col">
      <h4>Para empresas</h4>
      <a href="/publicar">Publicar empleo</a>
      <a href="/panel">Panel de empresa</a>
      <a href="/panel#talento">Base de talento</a>
      <a href="/empresas">Empresas del Valle</a>
    </div>
    <div class="footer-col">
      <h4>WorkUco</h4>
      <a href="/acerca">Acerca de</a>
      <a href="/contacto">Contacto</a>
      <a href="/faq">Preguntas frecuentes</a>
      <a href="/terminos">Términos y condiciones</a>
      <a href="/privacidad">Privacidad</a>
      <a href="/baja">Botón de baja</a>
      <button class="footer-install" type="button" data-app-install hidden>${APP_ICON} Instalar la app</button>
    </div>
  </div>
  <div class="container footer-bottom">
    <span>© ${new Date().getFullYear()} WorkUco · Valle de Uco, Mendoza</span>
    <span>Hecho para el Valle de Uco</span>
  </div>
  <div class="container footer-legal">
    <p>${legalIdentity()}</p>
    <p>El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley Nº 25.326. La AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.</p>
  </div>
</footer>`;
}

/* Identificación del responsable (Res. 104/2005, Ley 25.326 art. 6): se completa con variables de entorno. */
function legalIdentity() {
  const l = legal.legalInfo();
  const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  const parts = [l.name ? `Responsable: ${esc(l.name)}` : 'Responsable: WorkUco', l.cuit ? `CUIT ${esc(l.cuit)}` : '', l.address ? `Domicilio: ${esc(l.address)}` : '', `Contacto: ${esc(l.email)}`];
  return parts.filter(Boolean).join(' · ');
}

/* Página no encontrada: a quien navega le mostramos una página amable; a archivos e imágenes, texto plano. */
function notFound(req, res) {
  const p = new URL(req.url || '/', 'http://x').pathname;
  const wantsPage = req.method === 'GET' && (!path.extname(p) || /\.html?$/i.test(p)) && /text\/html|\*\/\*/.test(req.headers.accept || '*/*');
  if (!wantsPage) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('No encontrado'); }
  return renderPage(res, '404.html', { req, title: 'Página no encontrada · WorkUco', status: 404, noindex: true });
}

/* Origen público (https://dominio) para links absolutos en vistas previas y en el mapa del sitio. */
/* En producción se usa PUBLIC_URL (confiable). Sin ella, el Host del pedido se limpia: sólo letras,
   números, puntos, guiones y puerto, para que nadie pueda meter un dominio raro en los links. */
function originOf(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = /https/i.test(String((req && req.headers['x-forwarded-proto']) || '')) ? 'https' : 'http';
  const host = String((req && req.headers.host) || '').toLowerCase();
  return `${proto}://${/^[a-z0-9.-]+(:\d{1,5})?$/.test(host) ? host : 'localhost'}`;
}

/* head: etiquetas propias de la página (aviso, empresa); si no hay, se arman las generales.
   En modo demo nada se indexa: los avisos ficticios no tienen que aparecer en Google. */
/* huella corta del contenido de un archivo público (cambia sólo si cambia el archivo); se recalcula si cambia la fecha */
const assetVersions = new Map();
function assetVersion(rel) {
  if (rel === 'sw.js') return '';
  const file = path.join(WEB, rel);
  try {
    const st = fs.statSync(file);
    const hit = assetVersions.get(rel);
    if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.v;
    const v = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
    assetVersions.set(rel, { mtime: st.mtimeMs, size: st.size, v });
    return v;
  } catch (_) { return ''; }
}

function renderPage(res, file, { active = '', title = 'WorkUco', req = null, head = '', status = 200, noindex = false, vars = null } = {}) {
  fs.readFile(path.join(WEB, file), 'utf8', (err, html) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('No encontrado'); }
    const hidden = noindex || DEMO || /<meta name="robots" content="noindex">/.test(html);
    if (!head && req) {
      const own = /<meta name="description" content="([^"]*)">/.exec(html);
      const pth = new URL(req.url || '/', 'http://x').pathname;
      head = seo.pageMeta({ origin: originOf(req), path: pth, title, description: own ? own[1] : undefined, noindex: hidden });
      /* portada: WorkUco como organización y sitio web con buscador (datos estructurados) */
      if (pth === '/') head += `\n  ${seo.siteLd(originOf(req), { email: legal.legalInfo().email })}`;
      /* verificación de Google Search Console y Bing Webmaster Tools (el código lo da cada herramienta; no es secreto) */
      if (pth === '/' && !DEMO) {
        const vg = String(process.env.WORKUCO_GOOGLE_VERIFY || '').replace(/[^\w-]/g, '');
        const vb = String(process.env.WORKUCO_BING_VERIFY || '').replace(/[^\w-]/g, '');
        if (vg) head += `\n  <meta name="google-site-verification" content="${vg}">`;
        if (vb) head += `\n  <meta name="msvalidate.01" content="${vb}">`;
      }
    } else if (head && hidden && !/name="robots"/.test(head)) head += '\n  <meta name="robots" content="noindex">';
    if (head) {
      html = html.replace(/\s*<meta name="description" content="[^"]*">/, '').replace(/\s*<meta name="robots" content="noindex">/, '');
      html = html.replace('</head>', () => `  ${head}\n</head>`);
    }
    const out = html
      .replace('{{TITLE}}', () => seo.escAttr(title))
      .replace('{{NAV}}', navHtml(active))
      .replace('{{FOOTER}}', footerHtml())
      .replace(/{{BRAND_MARK}}/g, brandMark())
      .replace('<link rel="stylesheet" href="/styles.css">', HEAD_EXTRA)
      .replace(/<meta name="theme-color" content="[^"]*">/, '<meta name="theme-color" content="#0b1612">')
      .replace(/\{\{ICON_([A-Z]+)\}\}/g, (_, name) => pageIcon(name))
      .replace(/\{\{V_([A-Z]+)\}\}/g, (m, k) => (vars && k in vars ? vars[k] : m))
      /* /app.js → /app.js?v=<huella>: el celular lo guarda hasta que el archivo cambie */
      .replace(/(href|src)="\/([\w\-/]+\.(?:css|js))"/g, (m, attr, f) => { const v = assetVersion(f); return v ? `${attr}="/${f}?v=${v}"` : m; });
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(out);
  });
}

const INFO_PAGES = {
  '/acerca': 'Acerca de WorkUco',
  '/contacto': 'Contacto',
  '/faq': 'Preguntas frecuentes',
  '/terminos': 'Términos y condiciones',
  '/privacidad': 'Privacidad',
  '/baja': 'Botón de baja',
};

/* Iconos de línea que se usan en las plantillas HTML */
const PAGE_ICONS = {
  HOME: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5h4v5"/>',
  BAG: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 12h18"/>',
  BUILDING: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3"/>',
  SEARCH: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  CHECK: '<path d="m5 12 4 4L19 6"/>',
  PIN: '<path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/>',
  USERS: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.5a3 3 0 0 1 0 5.8M18 20a6 6 0 0 0-3-5.2"/>',
  SPARKLES: '<path d="m12 3 1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z"/><path d="M18 15.5 19 18l2.5 1L19 20l-1 2.5L17 20l-2.5-1L17 18l1-2.5Z"/>',
  ARROW: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  USER: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  IMAGE: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 3 3 3-4 5 6"/>',
  FILE: '<path d="M6 3h8l4 4v14H6V3Z"/><path d="M14 3v5h4M9 13h6M9 17h6"/>',
  MAIL: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  LOCK: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  CLOCK: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  HEART: '<path d="M12 20s-7-4.4-7-9.2A4 4 0 0 1 12 8a4 4 0 0 1 7 2.8C19 15.6 12 20 12 20Z"/>',
  STAR: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.6l6.2-.9L12 3Z"/>',
  WAND: '<path d="m4 20 9-9M14 4l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z"/><path d="m18 14 .7 2.3L21 17l-2.3.7L18 20l-.7-2.3L15 17l2.3-.7L18 14Z"/>',
  FILTER: '<path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z"/>',
  EYE: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  PLUS: '<path d="M12 5v14M5 12h14"/>',
  X: '<path d="m6 6 12 12M18 6 6 18"/>',
  LEFT: '<path d="m15 6-6 6 6 6"/>',
  RIGHT: '<path d="m9 6 6 6-6 6"/>',
  SEND: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4 18-7Z"/>',
  TRASH: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/>',
  EDIT: '<path d="M4 20h4L20 8l-4-4L4 16v4Z"/><path d="m14 6 4 4"/>',
  COPY: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  BELL: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  CALENDAR: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h3"/>',
  PHONE: '<path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1C10.6 20 4 13.4 4 5a1 1 0 0 1 1-1Z"/>',
  INSTAGRAM: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6" fill="currentColor"/>',
  WHATSAPP: '<path d="M20 11.6a8 8 0 0 1-11.8 7L4 20l1.4-4.1A8 8 0 1 1 20 11.6Z"/><path d="M9 8.5c0 3 2.5 5.5 5.5 5.5.6 0 1.2-.5 1.2-1.1l-1.7-.9-1 .8a5 5 0 0 1-2-2l.8-1L11 8c-.7 0-1.2.5-1.2 1"/>',
  MONEY: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9v6M18 9v6"/>',
  CHART: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  SETTINGS: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  INBOX: '<path d="M4 4h16v16H4z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
  UPLOAD: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
};

const pageIcon = (name, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PAGE_ICONS[name] || ''}</svg>`;

/* Analiza una postulación en segundo plano y guarda el resultado. */
async function analyzeAndSave(applicationId, companyId) {
  const company = store.company(companyId);
  const app = store.applicationDetail(applicationId);
  if (!company || !app) return null;
  const job = store.job(app.jobId);
  if (!job) return null;
  const file = app.cvFile || (app.candidate && app.candidate.cvFile) || null;
  let cvText = { text: '', ok: false, reason: 'Sin CV' };
  if (file) {
    const p = path.join(UP_DIR, path.basename(file));
    if (fs.existsSync(p)) cvText = extractCv(p);
  }
  const result = await ai.analyzeApplication({ company, job, application: app, cvText });
  store.setApplicationAi(app.id, result);
  return result;
}

/* ------------------------------------------------------------------ */
/* GUÍA DEL VALLE: fichas de oficios, servicios, salidas y comida       */
/* ------------------------------------------------------------------ */
const MAX_PLACES = 5;
const MAX_PLACE_PHOTOS = 6;
const placeOrigin = (req) => PUBLIC_URL || originOf(req);
const mapsUrl = (p) => (p.address
  ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.address}, ${p.localities[0] || ''}, Mendoza`)}`
  : '');
/* Lo que ve cualquiera en la lista */
/* sólo toman turnos online las fichas publicadas que tienen dueño y los activaron */
const bookable = (p) => !!(p && p.status === 'approved' && p.claimed && turnosLib.isOpen(p.booking));
function placeSummary(p) {
  const turnos = bookable(p);
  return {
    id: p.id, slug: p.slug, name: p.name, section: p.section, category: p.category, localities: p.localities,
    cover: p.photos[0] || null, coverThumb: thumbOf(p.photos[0]), featured: p.featured, claimed: p.claimed, homeService: p.homeService,
    status: p.status, open: placesLib.openStatus(p.hours), booking: turnos,
    waUrl: placesLib.waLink(p.whatsapp, placesLib.waText(p, { booking: turnos })),
    telUrl: ((n) => (n && n.length === 10 ? `tel:+54${n}` : ''))(normPhone(p.phone || p.whatsapp)),
  };
}
/* El detalle; el dueño y el admin ven además estado de moderación y estadísticas */
function placeDetail(p, { owner = false } = {}) {
  const out = {
    ...placeSummary(p), description: p.description, address: p.address, whatsapp: p.whatsapp, phone: p.phone,
    instagram: p.instagram, website: p.website, hours: p.hours, photos: p.photos, mapsUrl: mapsUrl(p),
    imported: p.imported, updatedAt: p.updatedAt,
    services: bookingServices(p),
  };
  if (owner) {
    Object.assign(out, {
      bookingSettings: p.booking || turnosLib.defaultSettings(p.hours), canBook: !!p.claimed, turnosPending: store.pendingBookings(p.id, turnosLib.todayAR()),
      rejectReason: p.rejectReason, featuredUntil: p.featuredUntil,
      ownerType: p.ownerType, consentBy: p.consentBy, consentAt: p.consentAt, stats: store.placeStats(p.id),
    });
  }
  return out;
}
function bookingServices(p) {
  return bookable(p) ? p.booking.services.map((x) => ({ id: x.id, name: x.name, minutes: x.minutes, price: x.price })) : [];
}

/* ---------- turnos ---------- */
const turnoHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const turnoUrl = (req, token) => `${placeOrigin(req)}/turno/${token}`;
const agendaLink = (p) => (p.ownerType === 'candidate' ? `/mi-perfil?tab=servicios&turnos=${p.id}` : `/panel?turnos=${p.id}#guia`);
const TURNOS_PER_IP_HOUR = 5;
const TURNOS_PER_PHONE = 2;
const TURNOS_PER_PLACE_DAY = 60;
const turnoIpSeen = new Map();
function turnoIpCount(req) {
  const k = throttleKey(req);
  const list = (turnoIpSeen.get(k) || []).filter((t) => Date.now() - t < 3600e3);
  turnoIpSeen.set(k, list);
  if (turnoIpSeen.size > 20000) turnoIpSeen.clear();
  return list;
}
/* lo que ve quien pidió el turno (sin el celular) */
const turnoPublic = (b) => ({
  id: b.id, serviceName: b.serviceName, minutes: b.minutes, price: b.price, day: b.day, time: turnosLib.toHHMM(b.startMin),
  end: turnosLib.toHHMM(b.endMin), dateLabel: turnosLib.dateLabel(b.day), name: b.name, status: b.status,
});
/* lo que ve el negocio: con el celular y los mensajes de WhatsApp ya armados */
function turnoOwner(b, p) {
  return {
    ...turnoPublic(b), phone: b.phone, note: b.note, source: b.source, startMin: b.startMin, endMin: b.endMin, createdAt: b.createdAt,
    wa: b.phone ? {
      confirm: turnosLib.waUrl(b.phone, turnosLib.confirmText(p.name, b)),
      remind: turnosLib.waUrl(b.phone, turnosLib.reminderText(p.name, b)),
      moved: turnosLib.waUrl(b.phone, turnosLib.movedText(p.name, b)),
      cancel: turnosLib.waUrl(b.phone, turnosLib.cancelText(p.name, b)),
      chat: turnosLib.waUrl(b.phone, `¡Hola ${turnosLib.firstName(b.name)}! `),
    } : null,
  };
}
const turnoError = (code) => ({
  taken: 'Ese horario se acaba de ocupar. Elegí otro.',
  outside: 'Ese horario no está disponible. Elegí otro.',
  overlap: 'Ese horario se pisa con otro turno. Elegí otro.',
}[code] || code);

async function handleTurnosPublic(req, res, p, method) {
  const m = p.match(/^\/api\/places\/([a-z0-9-]+)\/turnos$/);
  if (m) {
    const pl = store.placeBySlug(m[1]);
    if (!bookable(pl)) return send(res, 404, { error: 'Este lugar no toma turnos online' });
    const s = pl.booking;
    if (method === 'GET') {
      const q = new URL(req.url, 'http://x').searchParams;
      const svc = s.services.find((x) => x.id === q.get('service')) || s.services[0];
      const today = turnosLib.todayAR();
      const last = turnosLib.addDays(today, s.daysAhead - 1);
      const busy = store.busyBetween(pl.id, today, last);
      const days = [];
      for (let i = 0; i < s.daysAhead; i++) {
        const day = turnosLib.addDays(today, i);
        days.push({ day, label: turnosLib.dateLabel(day), slots: turnosLib.freeSlots(s, day, svc.minutes, busy[day] || []) });
      }
      return send(res, 200, { service: svc.id, days });
    }
    if (method === 'POST') {
      const b = await readBody(req);
      if (b.website) return send(res, 400, { error: 'No se pudo pedir el turno' });
      const svc = s.services.find((x) => x.id === b.service);
      if (!svc) return send(res, 400, { error: 'Elegí un servicio' });
      const day = String(b.day || '');
      const start = String(b.time || '');
      if (!turnosLib.validDay(day) || !/^\d\d:\d\d$/.test(start)) return send(res, 400, { error: 'Elegí día y horario' });
      const v = turnosLib.validateClient(b);
      if (!v.ok) return send(res, 400, { error: 'Revisá tus datos', fields: v.errors });
      const ipList = turnoIpCount(req);
      if (ipList.length >= TURNOS_PER_IP_HOUR) return send(res, 429, { error: 'Pediste muchos turnos seguidos. Probá en un rato.' });
      if (store.activeBookingsByPhone(pl.id, v.data.phone, turnosLib.todayAR()) >= TURNOS_PER_PHONE) {
        return send(res, 409, { error: `Ya tenés ${TURNOS_PER_PHONE} turnos pedidos acá. Si querés cambiarlos, escribile al lugar.` });
      }
      if (store.onlineBookingsSince(pl.id, Date.now() - 86400e3) >= TURNOS_PER_PLACE_DAY) {
        return send(res, 429, { error: 'Hoy no se pueden pedir más turnos online acá. Escribiles por WhatsApp.' });
      }
      const startMin = turnosLib.toMin(start);
      const token = crypto.randomBytes(24).toString('hex');
      const r = store.bookingLocked(pl.id, day, '',
        (busy) => (turnosLib.slotAllowed(s, day, start, svc.minutes, busy) ? null : (turnosLib.overlaps(startMin, startMin + svc.minutes, busy) ? 'taken' : 'outside')),
        () => store.insertBooking({
          placeId: pl.id, serviceId: svc.id, serviceName: svc.name, minutes: svc.minutes, price: svc.price, day, startMin, endMin: startMin + svc.minutes,
          name: v.data.name, phone: v.data.phone, note: v.data.note, status: 'nuevo', source: 'online', tokenHash: turnoHash(token),
        }));
      if (r.error) return send(res, 409, { error: turnoError(r.error), code: r.error });
      ipList.push(Date.now());
      /* lo que se ve en la pantalla bloqueada no lleva el nombre ni el celular de quien pidió */
      notifyPlaceOwnerTurno(pl, 'Tenés un turno nuevo para confirmar', `${svc.name} · ${turnosLib.dateLabel(day)} a las ${start}`);
      const url = turnoUrl(req, token);
      return send(res, 201, { booking: turnoPublic(r.booking), token, url, calendar: turnosLib.calendarLinks(r.booking, pl, url),
        place: { name: pl.name, waUrl: placesLib.waLink(pl.whatsapp, `¡Hola! Pedí un turno por WorkUco (workuco.com.ar) en ${pl.name}: ${svc.name}, el ${turnosLib.dateLabel(day)} a las ${start}. Quedo atento a la confirmación. ¡Gracias!`) } });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }
  const t = p.match(/^\/api\/turnos\/([a-f0-9]{48})(\/cancel|\/ics)?$/);
  if (t) {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const b = store.bookingByToken(turnoHash(t[1]));
    const pl = b && store.place(b.placeId);
    if (!b || !pl) { loginFailed(req); return send(res, 404, { error: 'No encontramos ese turno' }); }
    const url = turnoUrl(req, t[1]);
    const future = turnosLib.instant(b.day, b.startMin) > Date.now();
    if (!t[2] && method === 'GET') {
      return send(res, 200, { booking: turnoPublic(b), canCancel: future && turnosLib.ACTIVE.includes(b.status), calendar: turnosLib.calendarLinks(b, pl, url),
        place: { name: pl.name, slug: pl.slug, address: pl.address, localities: pl.localities, mapsUrl: mapsUrl(pl),
          waUrl: placesLib.waLink(pl.whatsapp, `¡Hola! Te escribo por mi turno en ${pl.name} (lo pedí por WorkUco): ${b.serviceName}, el ${turnosLib.dateLabel(b.day)} a las ${turnosLib.toHHMM(b.startMin)}.`) } });
    }
    if (t[2] === '/ics' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="turno-workuco.ics"', 'Cache-Control': 'no-store' });
      return res.end(turnosLib.calendarLinks(b, pl, url).ics);
    }
    if (t[2] === '/cancel' && method === 'POST') {
      if (!turnosLib.ACTIVE.includes(b.status)) return send(res, 409, { error: 'Este turno ya no está activo' });
      if (!future) return send(res, 409, { error: 'Este turno ya pasó' });
      store.updateBooking(b.id, { status: 'cancelado' });
      notifyPlaceOwnerTurno(pl, 'Se canceló un turno', `${b.serviceName} · ${turnosLib.dateLabel(b.day)} a las ${turnosLib.toHHMM(b.startMin)}`);
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }
  return false;
}
function notifyPlaceOwnerTurno(p, title, body) {
  if (p && p.ownerType && p.ownerId) tryNotify(p.ownerType, p.ownerId, { kind: 'guia', title, body, link: agendaLink(p) });
}

/* agenda y configuración del negocio: /api/my/places/:id/turnos[/:turnoId] */
async function handleTurnosOwner(req, res, p, method, q, pl) {
  const sub = p.match(/^\/api\/my\/places\/[a-z0-9]+\/turnos(?:\/([a-z0-9]+))?$/);
  if (!sub) return send(res, 404, { error: 'No encontrado' });
  if (!sub[1] && method === 'GET') {
    const from = turnosLib.validDay(q.get('from')) ? q.get('from') : turnosLib.todayAR();
    const days = Math.max(1, Math.min(31, Number(q.get('days')) || 7));
    const list = store.bookingsOf(pl.id, from, turnosLib.addDays(from, days - 1));
    const upcoming = store.bookingsOf(pl.id, turnosLib.todayAR(), turnosLib.addDays(turnosLib.todayAR(), 60)).filter((b) => b.status === 'nuevo').length;
    return send(res, 200, {
      settings: pl.booking || turnosLib.defaultSettings(pl.hours), active: bookable(pl), canBook: pl.claimed, status: pl.status,
      today: turnosLib.todayAR(), from, days, pending: upcoming, bookings: list.map((b) => turnoOwner(b, pl)),
    });
  }
  if (!sub[1] && method === 'PUT') {
    const b = await readBody(req);
    const v = turnosLib.normalizeSettings(b);
    if (!v.ok) return send(res, 400, { error: Object.values(v.errors)[0], fields: v.errors });
    const saved = store.setPlaceBooking(pl.id, v.data);
    return send(res, 200, { settings: saved.booking, active: bookable(saved), message: v.data.enabled ? 'Listo: ya te pueden pedir turnos.' : 'Guardado. Los turnos online están apagados.' });
  }
  if (!sub[1] && method === 'POST') {
    /* turno cargado a mano (llegó por teléfono o en persona) */
    const b = await readBody(req);
    const s = pl.booking || turnosLib.defaultSettings(pl.hours);
    const svc = (s.services || []).find((x) => x.id === b.service);
    const minutes = svc ? svc.minutes : Math.round(Number(b.minutes));
    const serviceName = svc ? svc.name : clean(b.serviceName, 60) || 'Turno';
    const day = String(b.day || '');
    const start = String(b.time || '');
    if (!turnosLib.validDay(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) return send(res, 400, { error: 'Elegí día y hora' });
    if (!(minutes >= 5 && minutes <= 600)) return send(res, 400, { error: 'Elegí el servicio o la duración' });
    const startMin = turnosLib.toMin(start);
    if (startMin + minutes > 24 * 60) return send(res, 400, { error: 'El turno tiene que terminar el mismo día' });
    const name = clean(b.name, 60);
    if (name.length < 2) return send(res, 400, { error: 'Poné el nombre de la persona', fields: { name: 'Poné el nombre' } });
    const phone = normPhone(b.phone || '');
    if (b.phone && phone.length !== 10) return send(res, 400, { error: 'Revisá el celular (con característica)', fields: { phone: 'Revisá el celular' } });
    const r = store.bookingLocked(pl.id, day, '', (busy) => (turnosLib.overlaps(startMin, startMin + minutes, busy) ? 'overlap' : null),
      () => store.insertBooking({ placeId: pl.id, serviceId: svc ? svc.id : '', serviceName, minutes, price: svc ? svc.price : 0, day, startMin,
        endMin: startMin + minutes, name, phone, note: clean(b.note, 200), status: 'confirmado', source: 'manual' }));
    if (r.error) return send(res, 409, { error: turnoError(r.error), code: r.error });
    return send(res, 201, { booking: turnoOwner(r.booking, pl) });
  }
  const cur = sub[1] ? store.booking(sub[1]) : null;
  if (!cur || cur.placeId !== pl.id) return send(res, 404, { error: 'Turno no encontrado' });
  if (method === 'PATCH') {
    const b = await readBody(req);
    if (b.day !== undefined || b.time !== undefined) {
      const day = String(b.day || cur.day);
      const start = String(b.time || '');
      if (!turnosLib.validDay(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) return send(res, 400, { error: 'Elegí día y hora' });
      const startMin = turnosLib.toMin(start);
      if (startMin + cur.minutes > 24 * 60) return send(res, 400, { error: 'El turno tiene que terminar el mismo día' });
      const status = turnosLib.ACTIVE.includes(cur.status) ? cur.status : 'confirmado';
      const r = store.bookingLocked(pl.id, day, cur.id, (busy) => (turnosLib.overlaps(startMin, startMin + cur.minutes, busy) ? 'overlap' : null),
        () => store.updateBooking(cur.id, { day, startMin, endMin: startMin + cur.minutes, status }));
      if (r.error) return send(res, 409, { error: turnoError(r.error), code: r.error });
      return send(res, 200, { booking: turnoOwner(r.booking, pl) });
    }
    if (!turnosLib.STATUSES.includes(b.status)) return send(res, 400, { error: 'Estado inválido' });
    if (turnosLib.ACTIVE.includes(b.status) && !turnosLib.ACTIVE.includes(cur.status)) {
      /* volver a activar un turno cancelado: sólo si el horario sigue libre */
      const r = store.bookingLocked(pl.id, cur.day, cur.id, (busy) => (turnosLib.overlaps(cur.startMin, cur.endMin, busy) ? 'overlap' : null),
        () => store.updateBooking(cur.id, { status: b.status }));
      if (r.error) return send(res, 409, { error: turnoError(r.error), code: r.error });
      return send(res, 200, { booking: turnoOwner(r.booking, pl) });
    }
    return send(res, 200, { booking: turnoOwner(store.updateBooking(cur.id, { status: b.status }), pl) });
  }
  return send(res, 405, { error: 'Método no permitido' });
}

/* sólo para el admin: quién cargó la ficha (persona o empresa) */
function placeOwnerInfo(p) {
  if (!p.ownerType || !p.ownerId) return null;
  const o = p.ownerType === 'candidate' ? store.candidate(p.ownerId) : store.company(p.ownerId);
  return o ? { type: p.ownerType, name: o.name, email: o.email || '', phone: o.phone || '' } : null;
}
function adminPlace(p) { return { ...placeDetail(p, { owner: true }), owner: placeOwnerInfo(p) }; }
function claimPlaceLinks(req, p) {
  if (!p.claimToken) return {};
  const claimUrl = `${placeOrigin(req)}/reclamar-ficha/${p.claimToken}`;
  const msg = `Hola, ¿cómo están? Les escribo de WorkUco, el portal del Valle de Uco. Armamos una ficha de "${p.name}" en la Guía del Valle con los datos que tienen publicados, para que más gente los encuentre. Pueden reclamarla gratis para editarla y ver cuánta gente los contacta, o pedir que la borremos con un toque: ${claimUrl}. ¡Gracias!`;
  const n = normPhone(p.whatsapp || p.phone);
  return { claimUrl, waUrl: n ? `https://wa.me/549${n}?text=${encodeURIComponent(msg)}` : '' };
}
/* Fotos: las que se conservan (URLs propias de la ficha) + las nuevas (data URL) */
function placePhotos(cur, b) {
  const own = new Map(((cur && cur.photoFiles) || []).map((f) => [`/media/${f}`, f]));
  const keep = Array.isArray(b.keepPhotos) ? b.keepPhotos.map((u) => own.get(u)).filter(Boolean) : ((cur && cur.photoFiles) || []);
  const added = Array.isArray(b.photos) ? b.photos.filter(Boolean) : [];
  if (keep.length + added.length > MAX_PLACE_PHOTOS) {
    const e = new Error(`Podés subir hasta ${MAX_PLACE_PHOTOS} fotos`); e.status = 400; e.fields = { photos: `Hasta ${MAX_PLACE_PHOTOS} fotos` }; throw e;
  }
  return { files: [...new Set(keep), ...added.map((f) => saveImage(f, 'place'))], dropped: ((cur && cur.photoFiles) || []).filter((f) => !keep.includes(f)) };
}
function notifyPlaceOwner(p, title, body = '') {
  if (p && p.ownerType && p.ownerId) {
    tryNotify(p.ownerType, p.ownerId, { kind: 'guia', title, body, link: p.ownerType === 'candidate' ? '/mi-perfil?tab=servicios' : '/panel#guia' });
  }
}
/* un toque por IP, ficha y tipo cada 6 horas */
const placeContactSeen = new Map();
function firstContact(req, id, kind) {
  const key = `${throttleKey(req)}|${id}|${kind}`;
  const last = placeContactSeen.get(key);
  if (last && Date.now() - last < 6 * 3600e3) return false;
  if (placeContactSeen.size > 20000) placeContactSeen.clear();
  placeContactSeen.set(key, Date.now());
  return true;
}
const ownerOf = (me) => (me && me.role === 'candidate' ? ['candidate', me.candidate.id] : me && me.role === 'company' ? ['company', me.company.id] : null);

/* Devuelve false si la ruta no es de la guía. */
async function handlePlacesApi(req, res, p, method, q, me) {
  const turnosHandled = await handleTurnosPublic(req, res, p, method);
  if (turnosHandled !== false) return turnosHandled;
  /* ---- públicas ---- */
  if (p === '/api/places' && method === 'GET') {
    const section = Object.prototype.hasOwnProperty.call(placesLib.SECTIONS, q.get('section')) ? q.get('section') : '';
    const category = section && placesLib.SECTIONS[section].categories.includes(q.get('category')) ? q.get('category') : '';
    const locality = LOCALITIES.includes(q.get('locality')) ? q.get('locality') : '';
    const query = clean(q.get('q'), 60);
    const limit = Math.min(24, Math.max(3, Number(q.get('limit')) || 12));
    const page = Math.max(1, Number(q.get('page')) || 1);
    const sections = placesLib.SECTIONS;
    if (q.get('open') === '1') {
      const all = store.searchPlaces({ section, category, locality, q: query, limit: 5000 }).places
        .filter((x) => ['open', 'always'].includes(placesLib.openStatus(x.hours).state));
      const pages = Math.max(1, Math.ceil(all.length / limit));
      return send(res, 200, { places: all.slice((page - 1) * limit, page * limit).map(placeSummary), total: all.length, pages, sections });
    }
    const r = store.searchPlaces({ section, category, locality, q: query, page, limit });
    return send(res, 200, { places: r.places.map(placeSummary), total: r.total, pages: r.pages, sections });
  }
  const contact = p.match(/^\/api\/places\/([a-z0-9]+)\/contact$/);
  if (contact && method === 'POST') {
    const b = await readBody(req);
    if (!['whatsapp', 'calls', 'maps'].includes(b.kind)) return send(res, 400, { error: 'Tipo de contacto inválido' });
    const pl = store.place(contact[1]);
    if (!pl || pl.status !== 'approved') return send(res, 404, { error: 'Ficha no encontrada' });
    if (firstContact(req, pl.id, b.kind)) store.bumpPlaceStat(pl.id, b.kind);
    res.writeHead(204); return res.end();
  }
  const bySlug = p.match(/^\/api\/places\/([a-z0-9-]+)$/);
  if (bySlug && method === 'GET') {
    const pl = store.placeBySlug(bySlug[1]);
    const o = ownerOf(me);
    const isOwner = !!(pl && o && pl.ownerType === o[0] && pl.ownerId === o[1]);
    const isAdmin = !!(me && me.role === 'admin');
    if (!pl || (pl.status !== 'approved' && !isOwner && !isAdmin)) return send(res, 404, { error: 'Ficha no encontrada' });
    if (!isOwner && !isAdmin) store.bumpPlaceStat(pl.id, 'views');
    const out = isAdmin ? adminPlace(pl) : placeDetail(pl, { owner: isOwner });
    if (isAdmin) Object.assign(out, claimPlaceLinks(req, pl));
    return send(res, 200, { place: out, canEdit: isOwner });
  }

  /* ---- dueños (persona o empresa) ---- */
  if (p === '/api/my/places' || p.startsWith('/api/my/places/')) {
    const o = ownerOf(me);
    if (!o) return send(res, 401, { error: 'Iniciá sesión para manejar tus fichas' });
    if (p === '/api/my/places' && method === 'GET') {
      return send(res, 200, { places: store.placesOf(o[0], o[1]).map((x) => placeDetail(x, { owner: true })), max: MAX_PLACES });
    }
    if (p === '/api/my/places' && method === 'POST') {
      if (store.countPlacesOf(o[0], o[1]) >= MAX_PLACES) return send(res, 400, { error: `Llegaste al máximo de ${MAX_PLACES} fichas por cuenta` });
      const b = await readBody(req);
      const v = placesLib.validatePlace(b);
      if (!v.ok) return send(res, 400, { error: 'Revisá los datos de la ficha', fields: v.errors });
      const ph = placePhotos(null, b);
      const pl = store.insertPlace({ ...v.data, photoFiles: ph.files, status: 'pending', ownerType: o[0], ownerId: o[1] });
      notifyAdmin('Ficha nueva para revisar en la Guía', pl.name, '/admin');
      return send(res, 201, { place: placeDetail(pl, { owner: true }), message: 'Tu ficha quedó en revisión. Te avisamos cuando esté publicada.' });
    }
    const tm = p.match(/^\/api\/my\/places\/([a-z0-9]+)\/turnos(?:\/[a-z0-9]+)?$/);
    if (tm) {
      const pl = store.place(tm[1]);
      if (!pl || pl.ownerType !== o[0] || pl.ownerId !== o[1]) return send(res, 404, { error: 'Ficha no encontrada' });
      return handleTurnosOwner(req, res, p, method, q, pl);
    }
    const mine = p.match(/^\/api\/my\/places\/([a-z0-9]+)$/);
    const cur = mine ? store.place(mine[1]) : null;
    if (!cur || cur.ownerType !== o[0] || cur.ownerId !== o[1]) return send(res, 404, { error: 'Ficha no encontrada' });
    if (method === 'DELETE') {
      store.deletePlace(cur.id).forEach(removeUpload);
      return send(res, 200, { ok: true });
    }
    if (method === 'PUT') {
      const b = await readBody(req);
      const v = placesLib.validatePlace(b);
      if (!v.ok) return send(res, 400, { error: 'Revisá los datos de la ficha', fields: v.errors });
      const ph = placePhotos(cur, b);
      store.updatePlace(cur.id, { ...v.data, photoFiles: ph.files });
      ph.dropped.forEach(removeUpload);
      /* nombre, sección o rubro nuevos (o una ficha rechazada que se corrige) vuelven a revisión */
      const review = v.data.name !== cur.name || v.data.section !== cur.section || v.data.category !== cur.category || cur.status === 'rejected';
      const pl = review ? store.setPlaceStatus(cur.id, 'pending') : store.place(cur.id);
      if (review) notifyAdmin('Ficha de la Guía con cambios para revisar', pl.name, '/admin');
      return send(res, 200, { place: placeDetail(pl, { owner: true }), message: review ? 'Los cambios quedaron en revisión.' : 'Cambios publicados.' });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }

  /* ---- admin ---- */
  if (p === '/api/admin/places' || p.startsWith('/api/admin/places/')) {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    if (p === '/api/admin/places' && method === 'GET') {
      const st = q.get('status') || '';
      const list = st === 'recent' ? store.recentPlaceChanges()
        : st === 'unclaimed' ? store.allPlaces().filter((x) => !x.claimed)
          : ['pending', 'approved', 'rejected', 'hidden'].includes(st) ? store.allPlaces({ status: st }) : store.allPlaces();
      return send(res, 200, { places: list.map((x) => ({ ...adminPlace(x), ...claimPlaceLinks(req, x) })) });
    }
    if (p === '/api/admin/places' && method === 'POST') {
      const b = await readBody(req);
      const v = placesLib.validatePlace(b, { admin: true });
      const fields = { ...v.errors };
      if (v.data.section === 'oficios' && b.consent !== true) fields.consent = 'Para cargar un oficio, la persona tiene que haberte autorizado';
      if (Object.keys(fields).length) return send(res, 400, { error: 'Revisá los datos de la ficha', fields });
      if (store.placeBlocked(normPhone(v.data.whatsapp || v.data.phone), normName(v.data.name))) {
        return send(res, 409, { code: 'blocked', error: 'Este comercio o persona pidió no aparecer en la guía' });
      }
      const ph = placePhotos(null, b);
      const pl = store.insertPlace({
        ...v.data, photoFiles: ph.files, status: 'approved', imported: 1, claimToken: crypto.randomBytes(24).toString('hex'),
        consentBy: b.consent === true ? me.email : null, consentAt: b.consent === true ? now() : null,
      });
      return send(res, 201, { place: placeDetail(pl, { owner: true }), ...claimPlaceLinks(req, pl) });
    }
    const adm = p.match(/^\/api\/admin\/places\/([a-z0-9]+)$/);
    const cur = adm ? store.place(adm[1]) : null;
    if (!cur) return send(res, 404, { error: 'Ficha no encontrada' });
    if (method === 'DELETE') {
      const b = await readBody(req);
      const reason = clean(b.reason, 300);
      store.deletePlace(cur.id).forEach(removeUpload);
      notifyPlaceOwner(cur, `Borramos tu ficha "${cur.name}" de la Guía del Valle`, reason || 'Escribinos si querés saber por qué.');
      return send(res, 200, { ok: true });
    }
    if (method === 'PATCH') {
      const b = await readBody(req);
      let pl = cur;
      if (b.status !== undefined) {
        if (!['approved', 'rejected', 'hidden', 'pending'].includes(b.status)) return send(res, 400, { error: 'Estado inválido' });
        const reason = b.status === 'rejected' ? clean(b.reason, 300) || 'Revisá los datos de la ficha' : null;
        pl = store.setPlaceStatus(cur.id, b.status, reason);
        if (b.status !== cur.status) {
          if (b.status === 'approved') notifyPlaceOwner(pl, `Tu ficha "${pl.name}" ya está en la Guía del Valle`, 'Ya la puede ver todo el Valle.');
          if (b.status === 'rejected') notifyPlaceOwner(pl, `Tu ficha "${pl.name}" necesita cambios`, reason);
          if (b.status === 'hidden') notifyPlaceOwner(pl, `Tu ficha "${pl.name}" quedó oculta`, 'Escribinos si querés saber por qué.');
        }
      }
      if (b.featuredDays !== undefined) {
        const d = b.featuredDays;
        pl = store.setPlaceFeatured(cur.id, d === null ? null : Number(d) === 0 ? 0 : Date.now() + Math.min(365, Math.max(1, Number(d) || 7)) * 86400000);
      }
      return send(res, 200, { place: placeDetail(pl, { owner: true }) });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }

  /* ---- reclamo de fichas cargadas por el admin ---- */
  const cl = p.match(/^\/api\/claim-place\/([a-f0-9]{48})(\/accept|\/delete)?$/);
  if (cl) {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const pl = store.placeByClaimToken(cl[1]);
    if (!pl) { loginFailed(req); return send(res, 404, { error: 'Este link ya se usó o no existe' }); }
    if (!cl[2] && method === 'GET') return send(res, 200, { place: placeDetail(pl) });
    if (cl[2] === '/delete' && method === 'POST') {
      store.addPlaceBlock(normPhone(pl.whatsapp || pl.phone), normName(pl.name), pl.name);
      store.deletePlace(pl.id).forEach(removeUpload);
      return send(res, 200, { ok: true });
    }
    if (cl[2] === '/accept' && method === 'POST') {
      let o = ownerOf(me);
      if (o) {
        if (store.countPlacesOf(o[0], o[1]) >= MAX_PLACES) return send(res, 409, { error: `Ya tenés ${MAX_PLACES} fichas en tu cuenta. Borrá una para sumar esta.` });
      } else {
        const b = await readBody(req);
        const role = b.role === 'company' ? 'company' : 'candidate';
        const name = clean(b.name, 120);
        const email = clean(b.email, 160).toLowerCase();
        const password = String(b.password || '');
        const phone = clean(b.phone, 60);
        const errs = {};
        if (name.length < 2) errs.name = role === 'candidate' ? 'Ingresá tu nombre' : 'Ingresá el nombre de la empresa';
        if (!isEmail(email)) errs.email = 'Email inválido';
        if (password.length < 8) errs.password = 'La contraseña debe tener al menos 8 caracteres';
        if (!phoneOk(phone)) errs.phone = 'Ingresá un teléfono válido';
        if (store.companyByEmail(email) || store.candidateByEmail(email)) errs.email = 'Ya hay una cuenta con ese email: ingresá con ella';
        if (b.acceptTerms !== true) errs.acceptTerms = 'Para crear la cuenta tenés que aceptar los términos y la política de privacidad';
        if (Object.keys(errs).length) return send(res, 400, { error: 'Revisá los datos', fields: errs });
        if (role === 'candidate') {
          const c = store.insertCandidate({ id: uid('u'), name, email, phone, password: hashPassword(password), locality: pl.localities[0] || '' });
          store.acceptTerms('candidates', c.id, legal.TERMS_VERSION);
          o = ['candidate', c.id];
        } else {
          const c = store.insertCompany({ id: uid('c'), name, email, phone, website: '', description: '', password: hashPassword(password), verified: 0, plan: 'free', createdAt: now(), locality: pl.localities[0] || '' });
          store.acceptTerms('companies', c.id, legal.TERMS_VERSION);
          o = ['company', c.id];
          notifyAdmin('Empresa nueva en WorkUco', `${c.name} (reclamó su ficha de la Guía)`, '/admin');
        }
        setSession(res, o[0], req, o[0] === 'candidate' ? { candidateId: o[1] } : { companyId: o[1] });
      }
      const done = store.claimPlace(pl.id, o[0], o[1]);
      if (!done) return send(res, 404, { error: 'Este link ya se usó o no existe' });
      notifyPlaceOwner(done, `La ficha "${done.name}" ya es tuya`, 'Podés editarla y ver cuánta gente te contacta.');
      return send(res, 200, { ok: true, role: o[0] });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Changas de vecinos: pedidos de particulares                         */
/* El teléfono del vecino nunca se muestra; el de quien se ofrece lo ve */
/* sólo el vecino de ese pedido (como una postulación).                 */
/* ------------------------------------------------------------------ */
const vecinosTtlMs = () => {
  const d = Number(process.env.WORKUCO_VECINOS_DAYS || vecinosLib.DEFAULT_TTL_DAYS);
  return (Number.isFinite(d) && d > 0 ? d : vecinosLib.DEFAULT_TTL_DAYS) * 86400000;
};
function publicRequest(r) {
  return {
    id: r.id, title: r.title, description: r.description, category: r.category, categoryLabel: vecinosLib.CATEGORY_LABEL[r.category] || 'Otro',
    locality: r.locality, area: r.area, whenDate: r.whenDate, whenNote: r.whenNote, pay: r.pay, payUnit: r.payUnit,
    payLabel: vecinosLib.payLabel(r), status: r.status, interestCount: r.interestCount || 0,
    ownerFirstName: vecinosLib.firstName(r.ownerName), approvedAt: r.approvedAt, expiresAt: r.expiresAt,
  };
}
const ownRequest = (r) => ({ ...publicRequest(r), rejectReason: r.rejectReason, createdAt: r.createdAt, resolvedAt: r.resolvedAt });
const waNumber = (phone) => {
  let d = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.startsWith('549')) return d;
  if (d.startsWith('54')) d = d.slice(2);
  d = d.replace(/^(\d{2,4})15(\d{6,8})$/, '$1$2');
  return d.length >= 8 ? `549${d}` : '';
};

/* Devuelve false si la ruta no es de vecinos. */
async function handleVecinosApi(req, res, p, method, q, me) {
  const isCand = me && me.role === 'candidate';
  const myId = isCand ? me.candidate.id : null;

  /* ---- públicas ---- */
  if (p === '/api/vecinos' && method === 'GET') {
    const locality = LOCALITIES.includes(q.get('locality')) ? q.get('locality') : '';
    const category = vecinosLib.CATEGORY_LABEL[q.get('category')] ? q.get('category') : '';
    const list = store.openRequests({ locality, category }).map(publicRequest);
    return send(res, 200, { requests: list, total: list.length, categories: vecinosLib.CATEGORIES.map(([id, label]) => ({ id, label })) });
  }
  const one = p.match(/^\/api\/vecinos\/(r[0-9a-f]{12})$/);
  if (one && method === 'GET') {
    const r = store.request(one[1]);
    const isOwner = !!r && myId === r.candidateId;
    const isAdmin = me && me.role === 'admin';
    if (!r || (r.status !== 'approved' && !isOwner && !isAdmin)) return send(res, 404, { error: 'Ese pedido no existe o ya no está publicado' });
    const out = { request: isOwner ? ownRequest(r) : publicRequest(r), isOwner };
    if (isOwner) {
      const owner = vecinosLib.firstName(me.candidate.name);
      out.interested = store.interestedIn(r.id).map((i) => {
        const n = waNumber(i.phone);
        return {
          candidateId: i.candidate_id, name: i.name, locality: i.locality || '', headline: i.headline || '', message: i.message || '',
          chosen: !!i.chosen, createdAt: i.created_at, phone: i.phone || '',
          waUrl: n ? `https://wa.me/${n}?text=${encodeURIComponent(vecinosLib.waMessage({ ownerFirstName: owner, personFirstName: vecinosLib.firstName(i.name), title: r.title }))}` : '',
        };
      });
    } else if (isCand) out.myInterest = store.interestOf(r.id, myId);
    return send(res, 200, out);
  }

  /* ---- de la persona (cuenta de "busco trabajo", que también sirve para pedir) ---- */
  if (p === '/api/vecinos' && method === 'POST') {
    if (!isCand) return send(res, 401, { error: 'Ingresá con tu cuenta para publicar un pedido' });
    if (store.openRequestCount(myId) >= vecinosLib.MAX_OPEN_PER_PERSON) {
      return send(res, 429, { error: `Podés tener hasta ${vecinosLib.MAX_OPEN_PER_PERSON} pedidos abiertos a la vez. Marcá como resuelto alguno para publicar otro.` });
    }
    const b = await readBody(req, 64 * 1024);
    const v = vecinosLib.validateRequest(b);
    if (v.errors) return send(res, 400, { error: 'Revisá los datos del pedido', fields: v.errors });
    const r = store.insertRequest(myId, v.value);
    notifyAdmin('Pedido de vecinos para revisar', `${r.title}${r.locality ? ` · ${r.locality}` : ''}`, '/admin');
    return send(res, 201, { request: ownRequest(r) });
  }
  if (p === '/api/vecinos/mios' && method === 'GET') {
    if (!isCand) return send(res, 401, { error: 'Ingresá con tu cuenta' });
    return send(res, 200, {
      requests: store.requestsOf(myId).map(ownRequest),
      interests: store.interestsOf(myId).map((r) => ({ ...publicRequest(r), chosen: r.chosen, interestedAt: r.interestedAt })),
    });
  }
  const act = p.match(/^\/api\/vecinos\/(r[0-9a-f]{12})\/(interes|elegir|resuelto)$/);
  if (act && method !== 'GET') {
    if (!isCand) return send(res, 401, { error: 'Ingresá con tu cuenta' });
    /* el cuerpo se lee antes de mirar el estado: así no queda una espera entre la comprobación y la escritura */
    const b = method === 'POST' ? await readBody(req, 16 * 1024) : {};
    const r = store.request(act[1]);
    if (!r) return send(res, 404, { error: 'Ese pedido no existe' });
    const isOwner = r.candidateId === myId;
    const link = `/vecinos/${r.id}`;

    if (act[2] === 'interes' && method === 'POST') {
      if (isOwner) return send(res, 400, { error: 'Es tu propio pedido' });
      if (r.status !== 'approved') return send(res, 409, { error: 'Este pedido ya no recibe interesados' });
      const message = cleanMultiline(b.message, 300);
      if (vecinosLib.hasContactData(message)) return send(res, 400, { error: 'Sin teléfonos, mails ni links en el mensaje: el vecino ya ve tu WhatsApp', fields: { message: 'Sacá el teléfono o el link' } });
      const added = store.addInterest(r.id, myId, message);
      if (added) tryNotify('candidate', r.candidateId, { kind: 'vecinos', title: `Alguien quiere hacer tu pedido "${r.title}"`, body: 'Entrá para ver quién es y escribirle por WhatsApp.', link });
      return send(res, added ? 201 : 200, { ok: true, myInterest: store.interestOf(r.id, myId) });
    }
    if (act[2] === 'interes' && method === 'DELETE') {
      const mine = store.interestOf(r.id, myId);
      if (mine && mine.chosen) return send(res, 409, { error: 'Ya te eligieron para este pedido: avisale al vecino por WhatsApp si no podés' });
      store.removeInterest(r.id, myId);
      return send(res, 200, { ok: true });
    }
    if (act[2] === 'elegir' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'Sólo quien publicó el pedido puede elegir' });
      if (r.status !== 'approved') return send(res, 409, { error: 'Este pedido ya no está abierto' });
      const who = clean(b.candidateId, 40);
      if (!store.interestOf(r.id, who)) return send(res, 404, { error: 'Esa persona no se ofreció para este pedido' });
      if (store.chooseInterest(r.id, who)) {
        tryNotify('candidate', who, { kind: 'vecinos', title: `¡Te eligieron para "${r.title}"!`, body: `${vecinosLib.firstName(me.candidate.name)} te va a escribir por WhatsApp para coordinar.`, link });
      }
      return send(res, 200, { ok: true });
    }
    if (act[2] === 'resuelto' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'Sólo quien publicó el pedido puede cerrarlo' });
      if (!['approved', 'pending', 'expired'].includes(r.status)) return send(res, 409, { error: 'Este pedido ya está cerrado' });
      return send(res, 200, { request: ownRequest(store.setRequestStatus(r.id, 'resolved')) });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }
  const del = p.match(/^\/api\/vecinos\/(r[0-9a-f]{12})$/);
  if (del && method === 'DELETE') {
    const r = store.request(del[1]);
    const isAdmin = me && me.role === 'admin';
    if (!r || (!isAdmin && r.candidateId !== myId)) return send(res, 404, { error: 'Ese pedido no existe' });
    store.deleteRequest(r.id);
    return send(res, 200, { ok: true });
  }

  /* ---- admin: revisión antes de publicar ---- */
  if (p === '/api/admin/vecinos' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const status = ['pending', 'approved', 'rejected', 'resolved', 'expired'].includes(q.get('status')) ? q.get('status') : '';
    const list = store.adminRequests(status).map((r) => ({ ...ownRequest(r), ownerName: r.ownerName, ownerEmail: r.ownerEmail, warnings: legal.discriminationHints(r.title, r.description) }));
    return send(res, 200, { requests: list, pending: store.pendingRequestCount() });
  }
  const adm = p.match(/^\/api\/admin\/vecinos\/(r[0-9a-f]{12})\/(aprobar|rechazar)$/);
  if (adm && method === 'POST') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const b = adm[2] === 'rechazar' ? await readBody(req, 8 * 1024) : {};
    const r = store.request(adm[1]);
    if (!r) return send(res, 404, { error: 'Ese pedido no existe' });
    const link = `/vecinos/${r.id}`;
    /* sólo se aprueba lo que está para revisar (o rechazado por error); sólo se rechaza lo que está para revisar */
    if (adm[2] === 'aprobar' && !['pending', 'rejected'].includes(r.status)) return send(res, 409, { error: 'Ese pedido ya está publicado o cerrado' });
    if (adm[2] === 'rechazar' && r.status !== 'pending') return send(res, 409, { error: 'Sólo se rechazan pedidos que están para revisar' });
    if (adm[2] === 'aprobar') {
      const out = store.setRequestStatus(r.id, 'approved', { ttlMs: vecinosTtlMs() });
      tryNotify('candidate', r.candidateId, { kind: 'vecinos', title: `Tu pedido "${r.title}" ya está publicado`, body: 'Te avisamos cuando alguien se ofrezca a hacerlo.', link });
      return send(res, 200, { request: ownRequest(out) });
    }
    const reason = clean(b.reason, 200);
    const out = store.setRequestStatus(r.id, 'rejected', { reason });
    tryNotify('candidate', r.candidateId, { kind: 'vecinos', title: `Tu pedido "${r.title}" no se publicó`, body: reason || 'No cumple las reglas de la sección. Podés publicar otro.', link: '/vecinos#mis-pedidos' });
    return send(res, 200, { request: ownRequest(out) });
  }
  return false;
}

/* ---------- certificados de trabajo ---------- */
/* un código mal codificado en la URL (%E0%A4%A) no es un error del servidor: es "no existe" */
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch (_) { return ''; } };
/* lo que ve cualquiera con el código: nunca ids, motivos ni comentarios no aceptados */
function publicCertificate(c) {
  const code = certLib.formatCode(c.code);
  if (c.status !== 'valid') return { code, status: 'revoked', revokedBy: c.revokedBy === 'admin' ? 'admin' : 'company' };
  return {
    code, status: 'valid', personName: c.personName, companyName: c.companyName, position: c.position, locality: c.locality,
    startDate: c.startDate, endDate: c.endDate, period: certLib.periodLabel(c.startDate, c.endDate), issuedAt: c.issuedAt,
    ...(c.commentStatus === 'shown' && c.comment ? { comment: c.comment } : {}),
  };
}
/* lo que ve la empresa que lo emitió o la persona: sin el motivo interno de anulación */
function ownCertificate(c) {
  if (!c) return null;
  return {
    id: c.id, code: c.code, codeLabel: certLib.formatCode(c.code), applicationId: c.applicationId, personName: c.personName,
    companyName: c.companyName, position: c.position, locality: c.locality, startDate: c.startDate, endDate: c.endDate,
    period: certLib.periodLabel(c.startDate, c.endDate), comment: c.comment, commentStatus: c.commentStatus, onProfile: c.onProfile,
    status: c.status, revokedBy: c.revokedBy, issuedAt: c.issuedAt, revokedAt: c.revokedAt, url: `/certificado/${c.code}`,
  };
}
const certLink = '/mi-perfil?tab=certificados';
/* el certificado vigente de una postulación, o la anulación de WorkUco que impide reemitirlo */
function applicationCertificate(applicationId) {
  const list = store.certificatesForApplication(applicationId);
  const valid = list.find((c) => c.status === 'valid');
  if (valid) return ownCertificate(valid);
  const byAdmin = list.find((c) => c.revokedBy === 'admin');
  return byAdmin ? ownCertificate(byAdmin) : null;
}

async function handleCertificatesApi(req, res, p, method, q, me) {
  /* ---- verificación pública ---- */
  const pubM = p.match(/^\/api\/certificates\/([^/]+)$/);
  if (pubM && method === 'GET') {
    const code = certLib.normCode(safeDecode(pubM[1]));
    const c = code ? store.certificateByCode(code) : null;
    if (!c) return send(res, 404, { error: 'No existe un certificado con ese código' });
    return send(res, 200, { certificate: publicCertificate(c) });
  }

  /* ---- empresa ---- */
  const issueM = p.match(/^\/api\/company\/applications\/([a-z0-9]+)\/certificate$/);
  if (issueM && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const a = store.applicationDetail(issueM[1]);
    if (!a || a.companyId !== me.company.id) return send(res, 404, { error: 'Postulación no encontrada' });
    const b = await readBody(req);
    const company = store.company(me.company.id);
    if (!company || company.claimed === 0) return send(res, 400, { error: 'Sólo empresas con cuenta propia pueden dar certificados' });
    if (!a.candidateId || !a.candidate) return send(res, 400, { error: 'Sólo se puede certificar a personas que se postularon con su cuenta de WorkUco' });
    if (a.stage !== 'contratado') return send(res, 400, { error: 'Primero mové a la persona a "Contratado"' });
    const prev = store.certificatesForApplication(a.id);
    if (prev.some((c) => c.status === 'valid')) return send(res, 409, { error: 'Esta postulación ya tiene un certificado vigente' });
    if (prev.some((c) => c.revokedBy === 'admin')) return send(res, 409, { error: 'WorkUco anuló el certificado de esta postulación: no se puede volver a emitir' });
    const job = store.job(a.jobId);
    const v = certLib.validateIssue(b, {
      appliedDate: new Date(a.createdAt - 3 * 3600e3).toISOString().slice(0, 10), today: todayAR(), defaultPosition: a.jobTitle || (job && job.title) || '',
    });
    if (v.errors) return send(res, 400, { error: 'Revisá los datos del certificado', errors: v.errors });
    /* otro pedido pudo emitir mientras se leía el cuerpo (doble clic) */
    if (store.certificatesForApplication(a.id).some((c) => c.status === 'valid')) return send(res, 409, { error: 'Esta postulación ya tiene un certificado vigente' });
    const c = store.insertCertificate({
      applicationId: a.id, candidateId: a.candidateId, companyId: company.id, jobId: a.jobId,
      personName: a.candidate.name, companyName: company.name, locality: (job && job.locality) || '', ...v.value,
    });
    if (!c) return send(res, 409, { error: 'Esta postulación ya tiene un certificado vigente' });
    tryNotify('candidate', a.candidateId, { kind: 'etapa', title: `${company.name} te dio un certificado de trabajo`, body: `Puesto: ${c.position}`, link: certLink });
    return send(res, 201, { certificate: ownCertificate(c) });
  }
  if (p === '/api/company/certificates' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    return send(res, 200, { certificates: store.certificatesOfCompany(me.company.id).map(ownCertificate) });
  }
  const compRevM = p.match(/^\/api\/company\/certificates\/([a-z0-9]+)\/revoke$/);
  if (compRevM && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const c = store.certificate(compRevM[1]);
    if (!c || c.companyId !== me.company.id) return send(res, 404, { error: 'Certificado no encontrado' });
    const b = await readBody(req);
    const out = store.revokeCertificate(c.id, 'company', clean(b.reason, 200));
    if (!out) return send(res, 409, { error: 'Ese certificado ya estaba anulado' });
    tryNotify('candidate', c.candidateId, { kind: 'etapa', title: `Se anuló tu certificado de ${c.companyName}`, body: 'Lo anuló la empresa.', link: certLink });
    return send(res, 200, { certificate: ownCertificate(out) });
  }

  /* ---- persona ---- */
  if (p === '/api/candidate/certificates' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    return send(res, 200, { certificates: store.certificatesOfCandidate(me.candidate.id).map(ownCertificate) });
  }
  const candM = p.match(/^\/api\/candidate\/certificates\/([a-z0-9]+)$/);
  if (candM && method === 'PATCH') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    let c = store.certificate(candM[1]);
    if (!c || c.candidateId !== me.candidate.id) return send(res, 404, { error: 'Certificado no encontrado' });
    const b = await readBody(req);
    if (typeof b.commentShown === 'boolean') {
      if (c.commentStatus === 'none') return send(res, 400, { error: 'Este certificado no tiene comentario' });
      c = store.setCertificateComment(c.id, b.commentShown ? 'shown' : 'hidden');
    }
    if (typeof b.onProfile === 'boolean') c = store.setCertificateOnProfile(c.id, b.onProfile);
    return send(res, 200, { certificate: ownCertificate(c) });
  }

  /* ---- admin ---- */
  if (p === '/api/admin/certificates' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    return send(res, 200, { certificates: store.adminCertificates({ q: clean(q.get('q'), 60) }).map((c) => ({ ...ownCertificate(c), revokeReason: c.revokeReason })) });
  }
  const admRevM = p.match(/^\/api\/admin\/certificates\/([a-z0-9]+)\/revoke$/);
  if (admRevM && method === 'POST') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const c = store.certificate(admRevM[1]);
    if (!c) return send(res, 404, { error: 'Certificado no encontrado' });
    const b = await readBody(req);
    const out = store.revokeCertificate(c.id, 'admin', clean(b.reason, 200));
    if (!out) return send(res, 409, { error: 'Ese certificado ya estaba anulado' });
    tryNotify('candidate', c.candidateId, { kind: 'etapa', title: `Se anuló tu certificado de ${c.companyName}`, body: 'Lo anuló WorkUco.', link: certLink });
    return send(res, 200, { certificate: { ...ownCertificate(out), revokeReason: out.revokeReason } });
  }
  return false;
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;
  const q = url.searchParams;

  if (method !== 'GET' && !originOk(req)) return send(res, 403, { error: 'Origen no permitido' });

  /* ---------- metadatos ---------- */
  if (p === '/api/meta' && method === 'GET') {
    return send(res, 200, {
      localities: LOCALITIES, jobLocalities: JOB_LOCALITIES, categories: CATEGORIES, types: TYPES, modalities: MODALITIES,
      benefits: BENEFITS, stages: STAGES.map((id) => ({ id, label: STAGE_LABEL[id] })),
      aiProviders: ai.PROVIDERS,
      salaryPeriods: SALARY_PERIODS, templates: TEMPLATES, counts: store.publicCounts(), contactWa: CONTACT_WA,
      launchFree: LAUNCH_FREE,
      payments: ((c) => ({ enabled: c.enabled, options: c.enabled ? FEATURED_DAYS.filter((d) => c.prices[d]).map((d) => ({ days: d, price: c.prices[d] })) : [] }))(payConfig()),
      cvPro: cvProConfig(),
      cosecha: ((c) => ({ price: c.price, payEnabled: c.enabled, days: COSECHA_DAYS }))(cosechaConfig()),
      instagram: CONTACT_IG, instagramUrl: CONTACT_IG ? `https://www.instagram.com/${CONTACT_IG}/` : '',
      contactWaUrl: normPhone(CONTACT_WA) ? `https://wa.me/549${normPhone(CONTACT_WA)}` : '',
      legal: legal.legalInfo(), discriminationRules: legal.DISCRIMINATION_RULES,
    });
  }

  /* ---------- sesión ---------- */
  if (p === '/api/me' && method === 'GET') return send(res, 200, { user: current(req) });

  if (p === '/api/auth/forgot' && method === 'POST') {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    if (forgotLimited(req)) return send(res, 429, { error: 'Pediste muchos links. Probá de nuevo en un rato.' });
    const b = await readBody(req);
    const email = clean(b.email, 160).toLowerCase();
    if (!isEmail(email)) return send(res, 400, { error: 'Revisá el email', fields: { email: 'Email inválido' } });
    const role = b.role === 'company' ? 'company' : 'candidate';
    const row = role === 'candidate' ? store.candidateByEmail(email) : store.companyByEmail(email);
    /* misma respuesta exista o no la cuenta: no se puede averiguar quién está registrado */
    const answer = { ok: true, message: 'Si hay una cuenta con ese email, te mandamos un link para crear una contraseña nueva. Revisá también el correo no deseado.' };
    if (!row || row.password === '!' || (role === 'company' && row.claimed === 0)) return send(res, 200, answer);
    if (store.recentResets(role, row.id, 60 * 60 * 1000) >= 3) return send(res, 200, answer);
    const token = crypto.randomBytes(32).toString('hex');
    store.createReset(role, row.id, resetHash(token), RESET_TTL);
    sendMail(row.email, {
      title: 'Creá una contraseña nueva',
      body: `Hola, ${row.name}. Pediste recuperar el acceso a tu cuenta de WorkUco.\n\nEl link sirve una sola vez y vence en 1 hora. Si no fuiste vos, ignorá este mail: tu contraseña no cambia.`,
      cta: { label: 'Crear contraseña nueva', url: `${mailOrigin()}/restablecer#t=${token}` },
    }).catch(() => {});
    return send(res, 200, answer);
  }

  if (p === '/api/auth/reset' && method === 'POST') {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const b = await readBody(req);
    const password = String(b.password || '');
    if (password.length < 8) return send(res, 400, { error: 'Revisá la contraseña', fields: { password: 'Tiene que tener al menos 8 caracteres' } });
    const r = /^[a-f0-9]{64}$/.test(String(b.token || '')) ? store.consumeReset(resetHash(b.token)) : null;
    if (!r) { loginFailed(req); return send(res, 400, { error: 'El link venció o ya se usó. Pedí uno nuevo.' }); }
    store.setPassword(r.role, r.account_id, hashPassword(password));
    store.deleteSessionsFor(r.role, r.account_id); /* se cierran las sesiones abiertas en otros equipos */
    const row = r.role === 'candidate' ? store.candidate(r.account_id) : store.company(r.account_id);
    if (row) sendMail(row.email, { title: 'Tu contraseña cambió', body: 'La contraseña de tu cuenta de WorkUco se cambió recién. Si no fuiste vos, escribinos enseguida respondiendo este mail.' }).catch(() => {});
    return send(res, 200, { ok: true, role: r.role });
  }

  if (p === '/api/auth/register' && method === 'POST') {
    if (throttled(req)) return send(res, 429, { error: 'Demasiados intentos. Esperá unos minutos.' });
    const b = await readBody(req);
    const role = b.role === 'candidate' ? 'candidate' : 'company';
    const name = clean(b.name, 120);
    const email = clean(b.email, 160).toLowerCase();
    const password = String(b.password || '');
    const phone = clean(b.phone, 60);
    const errs = {};
    if (name.length < 2) errs.name = role === 'candidate' ? 'Ingresá tu nombre' : 'Ingresá el nombre de la empresa';
    if (!isEmail(email)) errs.email = 'Email inválido';
    if (password.length < 8) errs.password = 'La contraseña debe tener al menos 8 caracteres';
    if (!phoneOk(phone)) errs.phone = 'Ingresá un teléfono válido';
    if (role === 'company' && store.companyByEmail(email)) errs.email = 'Ya existe una cuenta con ese email';
    if (role === 'candidate' && store.candidateByEmail(email)) errs.email = 'Ya existe una cuenta con ese email';
    if (b.acceptTerms !== true) {
      errs.acceptTerms = role === 'candidate'
        ? 'Para crear la cuenta tenés que tener 16 años o más y aceptar los términos y la política de privacidad'
        : 'Para crear la cuenta tenés que aceptar los términos y la política de privacidad';
    }
    if (Object.keys(errs).length) return send(res, 400, { error: 'Revisá los datos', fields: errs });

    if (role === 'candidate') {
      const c = store.insertCandidate({
        id: uid('u'), name, email, phone, password: hashPassword(password),
        locality: LOCALITIES.includes(b.locality) ? b.locality : '',
      });
      store.acceptTerms('candidates', c.id, legal.TERMS_VERSION);
      setSession(res, 'candidate', req, { candidateId: c.id });
      return send(res, 201, { candidate: publicCandidate(c, { privateView: true }), user: { role: 'candidate' } });
    }
    const c = store.insertCompany({
      id: uid('c'), name, email, phone, website: cleanUrl(b.website),
      description: cleanMultiline(b.description, 1000), password: hashPassword(password),
      verified: 0, plan: 'free', createdAt: now(),
      locality: LOCALITIES.includes(b.locality) ? b.locality : '',
    });
    store.acceptTerms('companies', c.id, legal.TERMS_VERSION);
    setSession(res, 'company', req, { companyId: c.id });
    notifyAdmin('Empresa nueva en WorkUco', c.name, '/admin');
    return send(res, 201, { company: publicCompany(c, { privateView: true }) });
  }

  if (p === '/api/auth/login' && method === 'POST') {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const b = await readBody(req);
    const role = b.role === 'candidate' ? 'candidate' : 'company';
    if (role === 'candidate') {
      const c = store.candidateByEmail(b.email);
      if (!c || !verifyPassword(b.password, c.password)) {
        loginFailed(req);
        return send(res, 401, { error: 'Email o contraseña incorrectos' });
      }
      fails.delete(throttleKey(req));
      setSession(res, 'candidate', req, { candidateId: c.id });
      return send(res, 200, { candidate: publicCandidate(c, { privateView: true }) });
    }
    const c = store.companyByEmail(b.email);
    if (!c || !verifyPassword(b.password, c.password)) {
      loginFailed(req);
      return send(res, 401, { error: 'Email o contraseña incorrectos' });
    }
    fails.delete(throttleKey(req));
    setSession(res, 'company', req, { companyId: c.id });
    return send(res, 200, { company: publicCompany(c, { privateView: true }) });
  }

  if (p === '/api/auth/logout' && method === 'POST') {
    clearSession(req, res);
    return send(res, 200, { ok: true });
  }

  /* ---------- imágenes ---------- */
  if (p.startsWith('/api/photo/c/') && method === 'GET') {
    const me = current(req);
    const c = store.candidate(p.split('/').pop());
    if (!c || !c.photo_file) return send(res, 404, { error: 'Foto no encontrada' });
    let allowed = me && (me.role === 'admin' || (me.role === 'candidate' && me.candidate.id === c.id));
    if (!allowed && me && me.role === 'company') {
      allowed = !!c.open_to_work || companyHasApplicant(me.company.id, c.id);
    }
    if (!allowed) return send(res, 401, { error: 'Iniciá sesión para ver la foto' });
    return serveFile(res, path.join(UP_DIR, path.basename(c.photo_file)), 'image/*', 'private');
  }
  if (p.startsWith('/api/cv/c/') && method === 'GET') {
    const me = current(req);
    const c = store.candidate(p.split('/').pop());
    if (!c || !c.cv_file) return send(res, 404, { error: 'CV no encontrado' });
    let allowed = me && (me.role === 'admin' || (me.role === 'candidate' && me.candidate.id === c.id));
    if (!allowed && me && me.role === 'company') {
      allowed = !!store.one(`SELECT 1 AS x FROM applications a JOIN jobs j ON j.id=a.job_id
        WHERE a.candidate_id=? AND j.company_id=? LIMIT 1`, c.id, me.company.id);
    }
    if (!allowed) return send(res, 403, { error: 'Sin permiso' });
    return serveFile(res, path.join(UP_DIR, path.basename(c.cv_file)), 'application/pdf', false, c.cv_name || 'cv.pdf');
  }
  if (p.startsWith('/media/') && method === 'GET') {
    const name = path.basename(decodeURIComponent(p.slice(7)));
    /* sólo imágenes públicas: los CV (PDF) se bajan por /api/cv/... con permiso */
    if (!/\.(jpe?g|png|webp)$/i.test(name)) return send(res, 404, { error: 'Archivo no encontrado' });
    return serveFile(res, path.join(UP_DIR, name), 'image/*', 'immutable');
  }

  /* ---------- ofertas públicas ---------- */
  if (p === '/api/jobs' && method === 'GET') {
    const me = current(req);
    const cand = me && me.role === 'candidate' ? store.candidate(me.candidate.id) : null;
    const sort = ['old', 'salary', 'match', 'flyer'].includes(q.get('sort')) ? q.get('sort') : 'recent';
    const byMatch = sort === 'match' && !!cand;
    const limit = Math.min(30, Math.max(3, Number(q.get('limit') || 9)));
    const r = store.searchJobs({
      q: clean(q.get('q'), 80),
      /* una o varias localidades separadas por coma */
      locality: String(q.get('locality') || '').split(',').map((x) => x.trim()).filter((x) => LOCALITIES.includes(x)),
      category: CATEGORIES.includes(q.get('category')) ? q.get('category') : '',
      type: TYPES.includes(q.get('type')) ? q.get('type') : '',
      modality: MODALITIES.includes(q.get('modality')) ? q.get('modality') : '',
      withSalary: q.get('withSalary') === '1',
      gig: q.get('gig') || '',
      cosecha: q.get('cosecha') === '1' ? '1' : '',
      sort: sort === 'match' ? 'recent' : sort,
      /* por compatibilidad se ordena sobre todo el resultado y se pagina después */
      page: byMatch ? 1 : Number(q.get('page') || 1),
      limit: byMatch ? 1000 : limit,
    });
    let jobs = r.jobs.map((j) => (cand ? { ...jobSummary(j), match: matchFor(cand, j) } : jobSummary(j)));
    const out = { total: r.total, page: r.page, pages: r.pages, limit };
    if (byMatch) {
      jobs.sort(byMatchDesc);
      out.pages = Math.max(1, Math.ceil(r.total / limit));
      out.page = Math.min(Math.max(1, Number(q.get('page')) || 1), out.pages);
      jobs = jobs.slice((out.page - 1) * limit, out.page * limit);
    }
    const saved = cand ? store.savedJobs(cand.id).map((s) => s.id) : [];
    return send(res, 200, { ...out, jobs, saved });
  }

  if (p === '/api/companies' && method === 'GET') {
    return send(res, 200, {
      companies: store.companies()
        .filter((c) => c.published > 0)
        .map((c) => ({ ...publicCompany(c), jobs: c.published, applications: c.applications, response: store.responseStats(c.id) })),
    });
  }

  const compPublic = p.match(/^\/api\/companies\/([a-z0-9]+)$/);
  if (compPublic && method === 'GET') {
    const c = store.company(compPublic[1]);
    if (!c) return send(res, 404, { error: 'Empresa no encontrada' });
    const jobs = store.publicJobsForCompany(c.id);
    return send(res, 200, {
      company: { ...publicCompany(c), jobsCount: jobs.length, response: store.responseStats(c.id) },
      jobs: jobs.map(jobSummary),
    });
  }

  const jobMatch = p.match(/^\/api\/jobs\/([a-z0-9]+)$/);
  if (jobMatch && method === 'GET') {
    const j = store.job(jobMatch[1]);
    if (!j || (j.status !== 'approved' && !(current(req) || {}).role)) return send(res, 404, { error: 'Oferta no encontrada' });
    const viewer = current(req);
    const insider = viewer && (viewer.role === 'admin' || (viewer.role === 'company' && viewer.company.id === j.companyId));
    if (!insider) store.bumpViews(j.id);
    const unclaimed = (store.company(j.companyId) || {}).claimed === 0;
    const expired = j.closesAt && j.closesAt < todayAR();
    const me = current(req);
    let applied = false; let saved = false; let match;
    if (me && me.role === 'candidate') {
      match = matchFor(store.candidate(me.candidate.id), j);
      applied = !!store.applicationByCandidate(me.candidate.id, j.id);
      saved = !!store.one('SELECT 1 AS x FROM saved_jobs WHERE candidate_id=? AND job_id=?', me.candidate.id, j.id);
    }
    return send(res, 200, {
      job: {
        id: j.id, title: j.title, companyId: j.companyId, companyName: j.companyName, companyVerified: j.companyVerified,
        companyLogo: j.companyLogo, companyGallery: j.companyGallery,
        companyWebsite: j.companyWebsite, companyDescription: j.companyDescription,
        locality: j.locality, category: j.category, type: j.type, modality: j.modality,
        description: j.description, responsibilities: j.responsibilities, requirements: j.requirements,
        experience: j.experience, schedule: j.schedule, salary: j.salary,
        salaryMin: j.salaryMin, salaryMax: j.salaryMax, salaryPeriod: j.salaryPeriod, salaryLabel: j.salaryLabel,
        skills: j.skills, gig: j.gig, startDate: j.startDate, duration: j.duration,
        match, companyResponse: store.responseStats(j.companyId),
        flyer: j.flyer, flyers: j.flyers, flyerThumbs: (j.flyers || []).map(thumbOf), sourceKind: j.sourceKind, sourceName: j.sourceName, companyClaimed: !unclaimed,
        benefits: j.benefits, positions: j.positions,
        /* aviso importado sin reclamar: no se difunden teléfono ni mail de terceros (Ley 25.326, minimización); se postula por WorkUco */
        contactEmail: unclaimed ? '' : j.contactEmail, contactPhone: unclaimed ? '' : j.contactPhone,
        closesAt: j.closesAt, createdAt: j.createdAt, publishedAt: j.publishedAt, views: j.views + 1,
      },
      canApply: !expired, applied, saved,
    });
  }

  const applyMatch = p.match(/^\/api\/jobs\/([a-z0-9]+)\/apply$/);
  if (applyMatch && method === 'POST') {
    const j = store.job(applyMatch[1]);
    if (!j || j.status !== 'approved') return send(res, 404, { error: 'Oferta no encontrada' });
    if (j.closesAt && j.closesAt < todayAR()) return send(res, 410, { error: 'La búsqueda está cerrada' });
    const me = current(req);
    const cand = me && me.role === 'candidate' ? store.candidate(me.candidate.id) : null;
    const b = await readBody(req);
    const name = clean(cand ? cand.name : b.name, 120);
    const email = clean(cand ? cand.email : b.email, 160).toLowerCase();
    const phone = clean(cand ? cand.phone : b.phone, 60);
    const errs = {};
    if (name.length < 3) errs.name = 'Ingresá tu nombre y apellido';
    if (!isEmail(email)) errs.email = 'Email inválido';
    if (!phoneOk(phone)) errs.phone = 'Teléfono inválido';
    if (Object.keys(errs).length) return send(res, 400, { error: 'Revisá los datos', fields: errs });

    let cvFile = null; let cvName = '';
    if (b.cv && b.cv.data) {
      const buf = Buffer.from(String(b.cv.data), 'base64');
      if (buf.length > 4 * 1024 * 1024) return send(res, 413, { error: 'El CV supera los 4 MB' });
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return send(res, 400, { error: 'El CV debe ser un PDF' });
      cvFile = `cv-${uid('')}.pdf`;
      /* se conservan tildes y ñ (el encabezado de descarga ya las codifica) */
      cvName = clean(b.cv.name, 120).normalize('NFC').replace(/[^\p{L}\p{N}.\-() _]+/gu, '') || 'cv.pdf';
      fs.writeFileSync(path.join(UP_DIR, cvFile), buf);
    } else if (cand && cand.cv_file) {
      cvFile = cand.cv_file; cvName = cand.cv_name || 'cv.pdf';
    }

    const dup = store.one('SELECT id FROM applications WHERE job_id=? AND (lower(email)=lower(?)' +
      (cand ? ' OR candidate_id=?' : '') + ')', ...(cand ? [j.id, email, cand.id] : [j.id, email]));
    if (dup) return send(res, 409, { error: 'Ya te postulaste a esta oferta' });

    const app = store.insertApplication({
      id: uid('a'), jobId: j.id, candidateId: cand ? cand.id : null, name, email, phone,
      message: cleanMultiline(b.message, 2000), cvFile, cvName, createdAt: now(),
    });

    if (cand) store.markInvitationApplied(j.id, cand.id);
    tryNotify('company', j.companyId, {
      kind: 'postulacion', title: `Nueva postulación: ${name}`, body: j.title, link: '/panel#postulantes',
    });

    /* comodidad: si la empresa activó el análisis automático, corre en segundo plano */
    const company = store.company(j.companyId);
    if (company && company.ai_enabled && company.ai_auto && company.ai_key) {
      setImmediate(() => {
        analyzeAndSave(app.id, company.id).catch((e) => console.warn('IA automática:', e.message));
      });
    }
    return send(res, 201, { ok: true, application: { id: app.id } });
  }

  /* ---------- empresa ---------- */
  const me = current(req);

  /* ---------- guía del valle ---------- */
  const placeHandled = await handlePlacesApi(req, res, p, method, q, me);
  if (placeHandled !== false) return placeHandled;
  const vecinosHandled = await handleVecinosApi(req, res, p, method, q, me);
  if (vecinosHandled !== false) return vecinosHandled;
  const certHandled = await handleCertificatesApi(req, res, p, method, q, me);
  if (certHandled !== false) return certHandled;

  /* ---------- tus datos: descarga (derecho de acceso) y baja (supresión, "botón de baja") ---------- */
  if (p === '/api/account/export' && method === 'GET') {
    if (!me || (me.role !== 'candidate' && me.role !== 'company')) return send(res, 401, { error: 'Iniciá sesión' });
    const strip = (row) => { const { password, ai_key: aiKey, claim_token: claim, ...rest } = row || {}; return rest; };
    const data = { exportado: new Date().toISOString(), sitio: 'WorkUco' };
    if (me.role === 'candidate') {
      const c = store.candidate(me.candidate.id);
      data.perfil = strip(c);
      data.postulaciones = store.all('SELECT a.id, a.job_id, j.title AS puesto, a.name, a.email, a.phone, a.message, a.cv_name, a.status, a.created_at FROM applications a LEFT JOIN jobs j ON j.id=a.job_id WHERE a.candidate_id=? OR lower(a.email)=lower(?)', c.id, c.email);
      data.guardados = store.all('SELECT job_id, created_at FROM saved_jobs WHERE candidate_id=?', c.id);
      data.alertas = store.all('SELECT * FROM alerts WHERE candidate_id=?', c.id);
      data.invitaciones = store.all('SELECT id, job_id, company_id, message, status, created_at FROM invitations WHERE candidate_id=?', c.id);
      data.cvPro = store.cvOrdersOf(c.id).map(({ sourceText, ...o }) => o);
      data.certificados = store.certificatesOfCandidate(c.id).map(ownCertificate);
    } else {
      data.empresa = strip(store.company(me.company.id));
      data.certificadosEmitidos = store.certificatesOfCompany(me.company.id).map(ownCertificate);
      data.avisos = store.all('SELECT * FROM jobs WHERE company_id=?', me.company.id);
    }
    data.fichas = store.placesOf(me.role, me.role === 'candidate' ? me.candidate.id : me.company.id)
      .map(({ claimToken, photoFiles, ...pl }) => ({ ...pl, estadisticas: store.placeStats(pl.id) }));
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="mis-datos-workuco.json"',
    });
    return res.end(JSON.stringify(data, null, 2));
  }
  if (p === '/api/account/password' && method === 'POST') {
    if (!me || (me.role !== 'candidate' && me.role !== 'company')) return send(res, 401, { error: 'Iniciá sesión' });
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const b = await readBody(req);
    const id = me.role === 'candidate' ? me.candidate.id : me.company.id;
    const row = me.role === 'candidate' ? store.candidate(id) : store.company(id);
    if (!row || !verifyPassword(String(b.current || ''), row.password)) {
      loginFailed(req);
      return send(res, 401, { error: 'La contraseña actual no coincide', fields: { current: 'No coincide' } });
    }
    const next = String(b.next || '');
    if (next.length < 8) return send(res, 400, { error: 'Revisá la contraseña nueva', fields: { next: 'Tiene que tener al menos 8 caracteres' } });
    store.setPassword(me.role, id, hashPassword(next));
    store.deleteSessionsFor(me.role, id, parseCookies(req).wk_sess || ''); /* este equipo sigue adentro; los demás, no */
    sendMail(row.email, { title: 'Tu contraseña cambió', body: 'La contraseña de tu cuenta de WorkUco se cambió desde tu perfil. Si no fuiste vos, escribinos enseguida respondiendo este mail.' }).catch(() => {});
    return send(res, 200, { ok: true });
  }
  if (p === '/api/account/prefs' && method === 'PATCH') {
    if (!me || (me.role !== 'candidate' && me.role !== 'company')) return send(res, 401, { error: 'Iniciá sesión' });
    const b = await readBody(req);
    const id = me.role === 'candidate' ? me.candidate.id : me.company.id;
    const types = MAIL_TYPES[me.role];
    if (b.mailNotices === false || b.mailNotices === true) {
      store.setMailPrefs(me.role, id, Object.fromEntries(types.map((t) => [t, b.mailNotices])));
      store.setMailOptOut(me.role, id, b.mailNotices === false);
    }
    if (b.mail && typeof b.mail === 'object') {
      const row = me.role === 'candidate' ? store.candidate(id) : store.company(id);
      const cur = mailPrefsOf(me.role, row);
      for (const t of types) if (typeof b.mail[t] === 'boolean') cur[t] = b.mail[t];
      store.setMailPrefs(me.role, id, cur);
    }
    if (me.role === 'candidate') {
      const pick = (v, allowed) => (Array.isArray(v) ? [...new Set(v.filter((x) => allowed.includes(x)))] : undefined);
      store.setCandidatePrefs(id, {
        localities: pick(b.localities, LOCALITIES), types: pick(b.types, TYPES), modalities: pick(b.modalities, MODALITIES),
        gigs: typeof b.gigs === 'boolean' ? b.gigs : undefined,
      });
      if (typeof b.pushJobs === 'boolean') store.setPushJobs(id, b.pushJobs);
    }
    const row = me.role === 'candidate' ? store.candidate(id) : store.company(id);
    return send(res, 200, { ok: true, prefs: prefsOf(me.role, row), mailNotices: !row.mail_opt_out });
  }
  if (p === '/api/account/delete' && method === 'POST') {
    if (!me || (me.role !== 'candidate' && me.role !== 'company')) return send(res, 401, { error: 'Iniciá sesión' });
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const b = await readBody(req);
    const row = me.role === 'candidate' ? store.candidate(me.candidate.id) : store.company(me.company.id);
    if (!row || !verifyPassword(String(b.password || ''), row.password)) {
      loginFailed(req);
      return send(res, 401, { error: 'La contraseña no coincide', fields: { password: 'La contraseña no coincide' } });
    }
    let files;
    if (me.role === 'candidate') files = store.deleteCandidateCascade(row.id) || [];
    else { files = store.companyFiles(row.id); store.deleteCompanyCascade(row.id); }
    files.forEach(removeUpload);
    clearSession(req, res);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/company/profile' && method === 'PATCH') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const c = store.company(me.company.id);
    const b = await readBody(req);
    const patch = {};
    if ('name' in b) {
      patch.name = clean(b.name, 120);
      if (patch.name.length < 2) return send(res, 400, { error: 'Nombre inválido', fields: { name: 'Nombre inválido' } });
    }
    if ('phone' in b) patch.phone = clean(b.phone, 60);
    if ('website' in b) patch.website = cleanUrl(b.website);
    if ('description' in b) patch.description = cleanMultiline(b.description, 1600);
    if ('locality' in b) patch.locality = LOCALITIES.includes(b.locality) ? b.locality : '';
    if ('employees' in b) patch.employees = servicesLib.EMPLOYEES.includes(b.employees) ? b.employees : '';
    if ('logo' in b && b.logo) {
      const f = saveImage(b.logo, 'logo');
      if (c.logo_file) removeUpload(c.logo_file);
      patch.logo_file = f;
    }
    if (b.removeLogo) { if (c.logo_file) removeUpload(c.logo_file); patch.logo_file = null; }
    const updated = store.updateCompany(me.company.id, patch);
    return send(res, 200, { company: publicCompany(updated, { privateView: true }) });
  }

  /* Soluciones para empresas: la empresa marca qué servicio le interesa y si acepta que la contactemos */
  if (p === '/api/company/services' && (method === 'GET' || method === 'PUT')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    if (method === 'PUT') {
      const b = await readBody(req);
      const services = servicesLib.cleanServices(b.services);
      const note = clean(String(b.note == null ? '' : b.note).replace(/<[^>]*>/g, ''), servicesLib.NOTE_MAX);
      const marketingOk = b.marketingOk === true;
      if (services.length && !marketingOk) {
        const msg = 'Para que te escribamos, marcá que aceptás que WorkUco te contacte por estos servicios';
        return send(res, 400, { error: msg, fields: { marketingOk: msg } });
      }
      store.setServiceInterest(me.company.id, { services, note, marketingOk });
    }
    return send(res, 200, { services: servicesLib.SERVICES, interest: servicesLib.interestOf(store.company(me.company.id)) });
  }

  if (p === '/api/company/gallery' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const c = store.company(me.company.id);
    const b = await readBody(req);
    const gallery = jparse(c.gallery, []);
    if (gallery.length >= 8) return send(res, 400, { error: 'Podés subir hasta 8 fotos' });
    if (!b.image) return send(res, 400, { error: 'Falta la imagen' });
    const f = saveImage(b.image, 'foto');
    gallery.push(f);
    const updated = store.updateCompany(c.id, { gallery });
    return send(res, 201, { company: publicCompany(updated, { privateView: true }) });
  }

  if (p === '/api/company/gallery' && method === 'DELETE') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const c = store.company(me.company.id);
    const file = String(q.get('file') || '').split('/').pop();
    const gallery = jparse(c.gallery, []).filter((x) => x !== file);
    if (gallery.length === jparse(c.gallery, []).length) return send(res, 404, { error: 'Foto no encontrada' });
    removeUpload(file);
    const updated = store.updateCompany(c.id, { gallery });
    return send(res, 200, { company: publicCompany(updated, { privateView: true }) });
  }

  if (p === '/api/company/jobs' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    return send(res, 200, { jobs: store.companyJobs(me.company.id), stats: { applications: store.countApplicationsForCompany(me.company.id) } });
  }

  /* sueldo de referencia del rubro, para sugerir al publicar (sólo empresas) */
  if (p === '/api/company/salary-hint' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const cat = String(q.get('category') || ''); const per = String(q.get('period') || 'mes');
    if (!CATEGORIES.includes(cat) || !SALARY_PERIODS.includes(per)) return send(res, 400, { error: 'Rubro o período inválido' });
    return send(res, 200, { hint: store.salaryHint(cat, per) });
  }

  if (p === '/api/company/jobs' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const b = await readBody(req);
    const newFlyers = Array.isArray(b.flyers) ? b.flyers.filter(Boolean) : (b.flyer ? [b.flyer] : []);
    if (newFlyers.length > MAX_FLYERS) return send(res, 400, { error: `Podés subir hasta ${MAX_FLYERS} flyers`, fields: { flyers: `Hasta ${MAX_FLYERS} flyers` } });
    const v = validateJob(b, { hasFlyer: newFlyers.length > 0 });
    if (!v.ok) return send(res, 400, { error: 'Revisá los datos', fields: v.errors });
    const flyerFiles = newFlyers.map((f) => saveImage(f, 'flyer'));
    const j = store.insertJob({
      id: uid('j'), companyId: me.company.id, ...v.data, flyerFiles, status: 'pending', featured: 0, createdAt: now(),
    });
    notifyAdmin('Aviso nuevo para aprobar', `${j.title} · ${me.company.name}`, '/admin');
    return send(res, 201, { job: j, warnings: legal.discriminationHints(j.title, j.description, j.requirements, j.responsibilities) });
  }

  /* rendimiento de un aviso propio: vistas y postulaciones por día, y cuánto rinde destacado */
  const compStats = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)\/stats$/);
  if (compStats && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const j = store.job(compStats[1]);
    if (!j || j.companyId !== me.company.id) return send(res, 404, { error: 'Oferta no encontrada' });
    const perf = store.jobPerformance(j.id, 14);
    /* el promedio de toda la página sólo se muestra con datos suficientes, para no prometer de más */
    const site = store.featuredStats();
    perf.siteRatio = site.ratio && site.ratio > 1 && site.featured.jobs >= 3 && site.normal.jobs >= 3 ? site.ratio : null;
    return send(res, 200, perf);
  }

  const compJob = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)$/);
  if (compJob && (method === 'PUT' || method === 'DELETE' || method === 'PATCH')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const j = store.job(compJob[1]);
    if (!j || j.companyId !== me.company.id) return send(res, 404, { error: 'Oferta no encontrada' });
    if (method === 'DELETE') { store.removeJob(j.id); return send(res, 200, { ok: true }); }
    if (method === 'PATCH') {
      const b = await readBody(req);
      if (!['closed', 'pending', 'approved'].includes(b.status)) return send(res, 400, { error: 'Estado inválido' });
      if (b.status === 'approved') return send(res, 403, { error: 'Sólo administración puede aprobar' });
      const updated = store.updateJob(j.id, { status: b.status });
      return send(res, 200, { job: updated });
    }
    const b = await readBody(req);
    /* flyers: keepFlyers (URLs que ya eran del aviso) + flyers nuevos; "flyer" solo reemplaza todo */
    const own = new Map((j.flyerFiles || []).map((f) => [mediaUrl(f), f]));
    const keep = b.removeFlyer || b.flyer ? []
      : Array.isArray(b.keepFlyers) ? b.keepFlyers.map((u) => own.get(u)).filter(Boolean) : (j.flyerFiles || []);
    const added = Array.isArray(b.flyers) ? b.flyers.filter(Boolean) : (b.flyer ? [b.flyer] : []);
    if (keep.length + added.length > MAX_FLYERS) return send(res, 400, { error: `Podés tener hasta ${MAX_FLYERS} flyers`, fields: { flyers: `Hasta ${MAX_FLYERS} flyers` } });
    const v = validateJob(b, { hasFlyer: keep.length + added.length > 0 });
    if (!v.ok) return send(res, 400, { error: 'Revisá los datos', fields: v.errors });
    const flyerFiles = [...new Set(keep), ...added.map((f) => saveImage(f, 'flyer'))];
    const updated = store.updateJob(j.id, { ...v.data, flyerFiles, status: 'pending', rejectReason: null, publishedAt: null });
    notifyAdmin('Aviso editado para volver a aprobar', `${updated.title} · ${me.company.name}`, '/admin');
    return send(res, 200, { job: updated, message: 'Los cambios quedaron pendientes de aprobación', warnings: legal.discriminationHints(updated.title, updated.description, updated.requirements, updated.responsibilities) });
  }

  /* ---------- CV Pro (personas): CV con IA guiada ---------- */
  if (p.startsWith('/api/cvpro')) {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión con tu cuenta de persona' });
    const cand = store.candidate(me.candidate.id);
    if (!cand) return send(res, 401, { error: 'Iniciá sesión con tu cuenta de persona' });
    const conf = cvProConfig();
    const aiFail = (res2, e, what) => {
      console.warn(`CV Pro (${what}):`, e.message);
      if (e.user) return send(res2, e.status, { error: e.message });
      return send(res2, e.status === 503 ? 503 : 502, { error: `No pudimos ${what} en este momento. Probá de nuevo en un rato.` });
    };

    if (p === '/api/cvpro' && method === 'GET') {
      return send(res, 200, { orders: store.cvOrdersOf(cand.id).map(cvOrderOut) });
    }

    if (p === '/api/cvpro/analyze' && method === 'POST') {
      if (!conf.enabled) return send(res, 503, { error: 'El servicio no está disponible en este momento' });
      const b = await readBody(req, 24 * 1024 * 1024);
      if (b.consent !== true) return send(res, 400, { error: 'Para seguir tenés que aceptar que tu CV se procese con IA', fields: { consent: 'Obligatorio' } });
      if (!['pdf', 'fotos', 'perfil', 'cero'].includes(b.source)) return send(res, 400, { error: 'Elegí cómo cargar tu CV' });
      if (b.source === 'fotos' && !conf.vision) return send(res, 400, { error: 'Por ahora no podemos leer fotos: subí el PDF o armalo desde cero' });
      if (b.source === 'fotos' && (!Array.isArray(b.photos) || !b.photos.length || b.photos.length > 3)) return send(res, 400, { error: 'Subí entre 1 y 3 fotos de tu CV' });
      if (store.countCvAnalysesToday(cand.id) >= CV_MAX_DAILY) return send(res, 429, { error: `Podés empezar hasta ${CV_MAX_DAILY} CV por día. Probá mañana.` });
      const job = b.jobId ? cvJob(b.jobId) : null;
      if (b.jobId && !job) return send(res, 404, { error: 'Ese aviso ya no está publicado' });
      let text = '';
      const images = [];
      if (b.source === 'pdf') {
        const buf = Buffer.from(String((b.pdf && b.pdf.data) || ''), 'base64');
        if (buf.length > 5 * 1024 * 1024) return send(res, 413, { error: 'El PDF supera los 5 MB' });
        /* el archivo no se guarda: se lee el texto y se borra */
        const tmp = path.join(UP_DIR, `tmp-cvpro-${crypto.randomBytes(6).toString('hex')}.pdf`);
        fs.writeFileSync(tmp, buf);
        let r;
        try { r = extractCv(tmp); } finally { fs.rmSync(tmp, { force: true }); }
        if (!r.ok) return send(res, 400, { error: `No pudimos leer el texto de tu PDF (parece escaneado). ${conf.vision ? 'Subí fotos de tu CV' : 'Armalo desde cero'}.` });
        text = r.text;
      } else if (b.source === 'fotos') {
        for (const ph of b.photos) {
          const img = parseDataUrl(ph);
          if (!img) return send(res, 400, { error: 'Alguna foto no es válida (usá JPG, PNG o WebP)' });
          if (img.buf.length > 5 * 1024 * 1024) return send(res, 413, { error: 'Cada foto puede pesar hasta 5 MB' });
          images.push({ mime: img.mime, base64: img.buf.toString('base64') });
        }
      } else if (b.source === 'cero') {
        text = cvpro.scratchText(b.answers);
        if (text.length < 20) return send(res, 400, { error: 'Contanos un poco más para poder armar tu CV' });
      } else {
        const pr = cvProfileOf(cand);
        text = [pr.headline, pr.about, pr.experience, pr.education, pr.skills.join(', '), pr.availability].filter(Boolean).join('\n');
      }
      /* lo mínimo: sin nombre, mail, teléfono ni DNI, y recortado */
      text = cvpro.redact(text, { names: [cand.name] }).slice(0, cvpro.MAX_TEXT);
      let analysis; let raw;
      try {
        raw = await cvAi(cvpro.analyzePrompt({ text, profile: cvProfileForAi(cand), job }), {
          images, kind: 'analisis', maxTokens: 3500, fake: () => cvpro.fakeAnalysis(text || cvProfileForAi(cand)) });
        analysis = cvpro.normalizeAnalysis(raw);
      } catch (e) { return aiFail(res, e, 'analizar tu CV'); }
      const questions = analysis.questions.length ? analysis.questions : cvpro.fallbackQuestions(analysis);
      /* con fotos no hay texto: lo que la IA leyó de la foto es la base para el control anti-invención */
      const sourceText = text || JSON.stringify(analysis.extracted);
      const { questions: _q, ...stored } = analysis;
      const order = store.insertCvOrder({ candidateId: cand.id, sourceKind: b.source, sourceText, analysis: stored, price: conf.price,
        jobId: job ? job.id : null, questions, rewrites: CV_REWRITES });
      store.run('UPDATE cv_orders SET ai_calls=1, ai_cost=? WHERE id=?', raw.__cost || 0, order.id);
      return send(res, 201, { order: cvOrderOut(store.cvOrder(order.id)) });
    }

    if (p === '/api/cvpro/payments/confirm' && method === 'POST') {
      const b = await readBody(req);
      const id = String(b.paymentId || '');
      if (!/^\d{1,20}$/.test(id)) return send(res, 400, { error: 'Número de pago inválido' });
      let row;
      try { row = await settlePayment(id, { companyId: cand.id, kind: 'cv' }); } catch (e) {
        if (e.status === 404) return send(res, 404, { error: 'No encontramos ese pago' });
        console.warn('Mercado Pago:', e.message);
        return send(res, 502, { error: 'No pudimos consultar el pago. Si se aprobó, tu CV se habilita solo en unos minutos.' });
      }
      if (!row) return send(res, 404, { error: 'No encontramos ese pago' });
      return send(res, 200, { status: row.status, orderId: row.ref_id });
    }

    const m = p.match(/^\/api\/cvpro\/(cv[a-f0-9]{16})(\/generate|\/answers|\/style|\/photo|\/text|\/rewrite|\/checkout|\/pdf|\/use)?$/);
    const order = m ? store.cvOrder(m[1]) : null;
    if (!order || order.candidateId !== cand.id) return send(res, 404, { error: 'No encontramos ese CV' });
    const action = m[2] || '';
    const paid = order.status === 'pagado';

    if (!action && method === 'GET') return send(res, 200, { order: cvOrderOut(order) });

    /* respuestas a las preguntas de la IA (o un dato que la persona quiere sumar): no llaman a la IA */
    if (action === '/answers' && method === 'POST') {
      const b = await readBody(req);
      const byId = new Map(order.answers.map((a) => [a.id, a]));
      for (const x of (Array.isArray(b.answers) ? b.answers : []).slice(0, 30)) {
        const id = clean(x && x.id, 60);
        const q = order.questions.find((qq) => qq.id === id);
        const a = clean(x && x.a, 600);
        if (q) byId.set(id, { id, q: q.q, a });
        else if (id === 'extra' && a) byId.set(`extra-${byId.size}`, { id: `extra-${byId.size}`, q: 'Algo más que la persona quiso sumar', a });
      }
      const answers = [...byId.values()].slice(0, 40);
      return send(res, 200, { order: cvOrderOut(store.updateCvOrder(order.id, { answers })) });
    }

    if (action === '/generate' && method === 'POST') {
      if (paid) return send(res, 400, { error: 'Tu CV ya está pago: usá "Ajustar con IA"' });
      if (order.versions >= CV_MAX_VERSIONS) return send(res, 400, { error: `Llegaste a las ${CV_MAX_VERSIONS} vistas previas. Elegí una y pagá para descargarla.` });
      const b = await readBody(req);
      const inputs = { ...order.inputs };
      for (const [k, v] of Object.entries(b.inputs && typeof b.inputs === 'object' ? b.inputs : {}).slice(0, 20)) {
        const val = clean(v, 500);
        if (val && k !== 'estilo' && k !== 'foto') inputs[clean(k, 40)] = val;
      }
      /* el estilo que eligió la persona (sobrio o con diseño, cuál y qué color) queda guardado para las próximas versiones */
      if (b.style) inputs.estilo = cvpro.normalizeStyle(b.style);
      let r;
      try { r = await cvGenerate(order, cand, { inputs, request: clean(b.request, 300), job: cvJob(order.jobId) }); } catch (e) { return aiFail(res, e, 'armar tu CV'); }
      const up = store.updateCvOrder(order.id, { cv: r.cv, questions: r.questions, inputs, versions: order.versions + 1, status: 'generado' });
      return send(res, 200, { order: cvOrderOut(up) });
    }

    if (action === '/style' && method === 'PATCH') {
      if (!order.cv) return send(res, 400, { error: 'Primero generá tu CV' });
      const b = await readBody(req);
      const cv = { ...order.cv };
      if (b.design !== undefined) {
        if (!cvpro.DESIGNS.includes(b.design)) return send(res, 400, { error: 'Diseño inválido' });
        cv.design = b.design;
      }
      if (b.accent !== undefined) {
        if (!cvpro.ACCENTS.some((a) => a.id === b.accent)) return send(res, 400, { error: 'Color inválido' });
        cv.accent = b.accent;
      }
      return send(res, 200, { order: cvOrderOut(store.updateCvOrder(order.id, { cv })) });
    }

    /* foto del CV (opcional): JPEG cuadrado y chico que arma el navegador. Va sólo en la hoja y el PDF: nunca a la IA */
    if (action === '/photo' && method === 'GET') {
      const buf = store.cvOrderPhoto(order.id);
      if (!buf) return send(res, 404, { error: 'Sin foto' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      return res.end(buf);
    }
    if (action === '/photo' && method === 'PUT') {
      const b = await readBody(req, 1024 * 1024);
      const img = parseDataUrl(b.image);
      if (!img || !jpegInfo(img.buf)) return send(res, 400, { error: 'No pudimos usar esa foto. Probá con otra (JPG o PNG).' });
      if (img.buf.length > 400 * 1024) return send(res, 413, { error: 'La foto pesa demasiado. Probá con otra.' });
      store.setCvOrderPhoto(order.id, img.buf);
      return send(res, 200, { order: cvOrderOut(store.updateCvOrder(order.id, { inputs: { ...order.inputs, foto: 'si' } })) });
    }
    if (action === '/photo' && method === 'DELETE') {
      store.setCvOrderPhoto(order.id, null);
      return send(res, 200, { order: cvOrderOut(store.updateCvOrder(order.id, { inputs: { ...order.inputs, foto: 'no' } })) });
    }

    /* editar el texto a mano: incluido en el pago, sin límite (antes de pagar se corrigen las respuestas) */
    if (action === '/text' && method === 'PUT') {
      if (!paid) return send(res, 400, { error: 'El texto se edita cuando el CV está pago. Antes, corregí tus respuestas.' });
      const b = await readBody(req, 256 * 1024);
      const cv = cvpro.normalizeEdited(b.cv, order.cv);
      return send(res, 200, { order: cvOrderOut(store.updateCvOrder(order.id, { cv, edited: true })) });
    }

    if (action === '/rewrite' && method === 'POST') {
      if (!paid) return send(res, 400, { error: 'Los ajustes con IA se habilitan cuando el CV está pago' });
      if (order.rewritesLeft <= 0) return send(res, 400, { error: 'Ya usaste los ajustes con IA incluidos. Podés seguir editando el texto a mano.' });
      const b = await readBody(req);
      const job = b.jobId ? cvJob(b.jobId) : cvJob(order.jobId);
      if (b.jobId && !job) return send(res, 404, { error: 'Ese aviso ya no está publicado' });
      let r;
      try { r = await cvGenerate(order, cand, { inputs: order.inputs, request: clean(b.request, 300), job }); } catch (e) { return aiFail(res, e, 'ajustar tu CV'); }
      return send(res, 200, { order: cvOrderOut(store.updateCvOrder(order.id, { cv: r.cv, questions: r.questions, jobId: job ? job.id : order.jobId, rewritesLeft: order.rewritesLeft - 1 })) });
    }

    /* PDF real (texto seleccionable), sólo pago */
    if (action === '/pdf' && method === 'GET') {
      if (!paid || !order.cv) return send(res, 402, { error: 'El PDF se descarga cuando el CV está pago' });
      const pdf = cvPdf(order.cv, { accentHex: cvAccentHex(order.cv), photo: cvPhotoOf(order) });
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="cv.pdf"; filename*=UTF-8''${encodeURIComponent(cvFileName(order.cv))}` });
      return res.end(pdf);
    }

    /* usarlo como CV del perfil: se adjunta solo al postularse */
    if (action === '/use' && method === 'POST') {
      if (!paid || !order.cv) return send(res, 400, { error: 'Primero pagá el CV para usarlo en tus postulaciones' });
      const f = `cv-${uid('')}.pdf`;
      fs.writeFileSync(path.join(UP_DIR, f), cvPdf(order.cv, { accentHex: cvAccentHex(order.cv), photo: cvPhotoOf(order) }));
      /* el PDF anterior no se borra: puede estar adjunto a postulaciones ya hechas */
      store.updateCandidate(cand.id, { cv_file: f, cv_name: cvFileName(order.cv) });
      return send(res, 200, { ok: true, cvName: cvFileName(order.cv) });
    }

    if (action === '/checkout' && method === 'POST') {
      if (paid) return send(res, 409, { error: 'Este CV ya está pago' });
      if (!order.cv) return send(res, 400, { error: 'Primero generá tu CV' });
      if (!conf.canPay) return send(res, 400, { error: 'El pago en línea no está activo en este momento' });
      const row = store.insertPayment({ companyId: cand.id, jobTitle: 'CV Pro', amount: order.price, kind: 'cv', refId: order.id });
      try {
        const pref = await mp.createPreference({ reference: row.id, title: 'CV Pro WorkUco', amount: order.price, publicUrl: PUBLIC_URL, returnPath: `/cv-pro/${order.id}` });
        store.setPaymentPreference(row.id, pref.id);
        return send(res, 200, { url: pref.url });
      } catch (e) {
        console.warn('Mercado Pago:', e.message);
        store.setPaymentStatus(row.id, 'error');
        return send(res, 502, { error: 'No pudimos abrir Mercado Pago. Probá de nuevo en un rato.' });
      }
    }
    return send(res, 405, { error: 'Método no permitido' });
  }

  /* la empresa pide que se destaque su aviso (en el lanzamiento es gratis; lo aprueba el admin) */
  /* pagar un destacado: crea el pago y devuelve el link de Mercado Pago */
  const compCheckout = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)\/checkout$/);
  if (compCheckout && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const j = store.job(compCheckout[1]);
    if (!j || j.companyId !== me.company.id) return send(res, 404, { error: 'Oferta no encontrada' });
    if (j.status !== 'approved') return send(res, 400, { error: 'El aviso tiene que estar publicado para destacarlo' });
    const cfg = payConfig();
    if (!cfg.enabled) return send(res, 400, { error: 'El pago en línea no está activo. Pedí el destacado y te contactamos.' });
    const b = await readBody(req);
    const days = Number(b.days);
    const price = cfg.prices[days];
    if (!FEATURED_DAYS.includes(days) || !price) return send(res, 400, { error: 'Elegí una de las opciones de destacado' });
    const row = store.insertPayment({ companyId: me.company.id, jobId: j.id, jobTitle: j.title, days, amount: price });
    try {
      const pref = await mp.createPreference({
        reference: row.id, title: `Aviso destacado ${days} días: ${j.title}`.slice(0, 120), amount: price, publicUrl: PUBLIC_URL,
      });
      store.setPaymentPreference(row.id, pref.id);
      return send(res, 200, { url: pref.url, reference: row.id });
    } catch (e) {
      console.warn('Mercado Pago:', e.message);
      store.setPaymentStatus(row.id, 'error');
      return send(res, 502, { error: 'No pudimos abrir Mercado Pago. Probá de nuevo en un rato.' });
    }
  }

  /* aviso de Mercado Pago: se responde enseguida y el pago se consulta aparte */
  if (p === '/api/mp/webhook' && method === 'POST') {
    let b = {};
    try { b = await readBody(req, 64 * 1024); } catch (_) {}
    const type = q.get('type') || q.get('topic') || b.type || b.topic || '';
    const id = String(q.get('data.id') || q.get('id') || (b.data && b.data.id) || '');
    /* con la clave secreta de Webhooks cargada, un aviso sin firma válida no se procesa */
    if (!mp.verifySignature(req.headers, id)) return send(res, 401, { error: 'Firma inválida' });
    if ((!type || type === 'payment') && /^\d{1,20}$/.test(id)) {
      settlePayment(id).catch((e) => console.warn(`Webhook de Mercado Pago (${id}):`, e.message));
    }
    return send(res, 200, { ok: true });
  }

  /* al volver de Mercado Pago el panel confirma el pago (por si el aviso todavía no llegó) */
  if (p === '/api/company/payments/confirm' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const b = await readBody(req);
    const id = String(b.paymentId || '');
    if (!/^\d{1,20}$/.test(id)) return send(res, 400, { error: 'Número de pago inválido' });
    let row;
    try { row = await settlePayment(id, { companyId: me.company.id, kind: ['destacado', 'cosecha', 'push'] }); } catch (e) {
      if (e.status === 404) return send(res, 404, { error: 'No encontramos ese pago' });
      console.warn('Mercado Pago:', e.message);
      return send(res, 502, { error: 'No pudimos consultar el pago. Si se aprobó, el destacado se activa solo en unos minutos.' });
    }
    if (!row) return send(res, 404, { error: 'No encontramos ese pago' });
    return send(res, 200, { status: row.status, days: row.days, jobId: row.job_id, kind: row.kind });
  }

  /* ---------- Pack Cosecha (lado empresa): siempre sobre la empresa de la sesión ---------- */
  if (p === '/api/company/cosecha' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    return send(res, 200, cosechaState(me.company.id));
  }
  if (p === '/api/company/cosecha/request' && (method === 'POST' || method === 'DELETE')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    if (method === 'POST' && cosechaConfig().enabled) return send(res, 400, { error: 'El Pack Cosecha se paga con Mercado Pago desde tu panel' });
    if (method === 'POST' && store.cosechaActive(me.company.id)) return send(res, 400, { error: 'Ya tenés el Pack Cosecha activo' });
    store.setCosechaRequest(me.company.id, method === 'POST');
    return send(res, 200, cosechaState(me.company.id));
  }
  if (p === '/api/company/cosecha/checkout' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const cfg = cosechaConfig();
    if (!cfg.enabled) return send(res, 400, { error: 'El pago en línea del Pack Cosecha no está activo. Pedilo y te contactamos.' });
    const row = store.insertPayment({ companyId: me.company.id, jobTitle: 'Pack Cosecha', days: COSECHA_DAYS, amount: cfg.price, kind: 'cosecha' });
    try {
      const pref = await mp.createPreference({ reference: row.id, title: `Pack Cosecha WorkUco (${COSECHA_DAYS} días)`, amount: cfg.price, publicUrl: PUBLIC_URL, returnPath: '/panel' });
      store.setPaymentPreference(row.id, pref.id);
      return send(res, 200, { url: pref.url, reference: row.id });
    } catch (e) {
      console.warn('Mercado Pago:', e.message);
      store.setPaymentStatus(row.id, 'error');
      return send(res, 502, { error: 'No pudimos abrir Mercado Pago. Probá de nuevo en un rato.' });
    }
  }

  /* ---------- Convocatoria masiva (lado empresa): siempre sobre la empresa de la sesión ---------- */
  if (p.startsWith('/api/company/convoca')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const cid = me.company.id;
    const st = store.convocaState(cid);
    const needPlan = () => send(res, 402, { error: 'Activá un plan de Convocatoria para usar esta herramienta' });
    if (p === '/api/company/convoca' && method === 'GET') return send(res, 200, convocaStatus(cid));
    if (p === '/api/company/convoca/request' && (method === 'POST' || method === 'DELETE')) {
      const b = method === 'POST' ? await readBody(req, 4096) : {};
      if (method === 'POST' && !convoca.PLANS[b.plan]) return send(res, 400, { error: 'Elegí un plan' });
      if (method === 'POST' && convocaConfig().enabled) return send(res, 400, { error: 'El plan se paga con Mercado Pago desde tu panel' });
      store.setConvocaRequest(cid, method === 'POST' ? b.plan : null);
      if (method === 'POST') notifyAdmin('Pedido de Convocatoria', `${me.company.name} pidió ${convoca.PLANS[b.plan].name}`, '/admin');
      return send(res, 200, convocaStatus(cid));
    }
    if (p === '/api/company/convoca/checkout' && method === 'POST') {
      const b = await readBody(req, 4096);
      const cfg = convocaConfig();
      const plan = cfg.plans.find((x) => x.id === b.plan);
      if (!plan) return send(res, 400, { error: 'Elegí un plan' });
      if (!cfg.enabled) return send(res, 400, { error: 'El pago en línea todavía no está activo. Pedilo y te contactamos.' });
      const row = store.insertPayment({ companyId: cid, jobTitle: plan.name, days: convoca.DAYS, amount: plan.price, kind: `convoca_${plan.id}` });
      try {
        const pref = await mp.createPreference({ reference: row.id, title: `${plan.name} WorkUco (${convoca.DAYS} días)`, amount: plan.price, publicUrl: PUBLIC_URL, returnPath: '/panel#callouts' });
        store.setPaymentPreference(row.id, pref.id);
        return send(res, 200, { url: pref.url, reference: row.id });
      } catch (e) {
        console.warn('Mercado Pago:', e.message);
        store.setPaymentStatus(row.id, 'error');
        return send(res, 502, { error: 'No pudimos abrir Mercado Pago. Probá de nuevo en un rato.' });
      }
    }
    if (p === '/api/company/convoca/team' && method === 'GET') {
      return send(res, 200, { members: store.teamMembers(cid).map((m) => ({ id: m.id, name: m.name, email: m.email, phone: m.phone, group: m.group,
        source: m.source, hasAccount: !!m.candidateId, createdAt: m.createdAt })), max: st.plan ? convoca.PLANS[st.plan].maxMembers : 0 });
    }
    if (p === '/api/company/convoca/team' && method === 'DELETE') { store.clearTeam(cid); return send(res, 200, { ok: true }); }
    const teamDel = p.match(/^\/api\/company\/convoca\/team\/([a-z0-9]+)$/);
    if (teamDel && method === 'DELETE') {
      return store.deleteTeamMember(cid, teamDel[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'No está en tu lista' });
    }
    if (p === '/api/company/convoca/team/import' && method === 'POST') {
      if (!st.active) return needPlan();
      const b = await readBody(req, 1024 * 1024);
      if (b.consent !== true) return send(res, 400, { error: 'Marcá que estas personas son de tu equipo y aceptaron que las contactes' });
      const parsed = convoca.parseCsv(typeof b.csv === 'string' ? b.csv : '');
      if (!parsed.rows.length && !parsed.errors.length) return send(res, 400, { error: 'El archivo está vacío' });
      const r = store.addTeamMembers(cid, parsed.rows, 'csv');
      return send(res, 200, { ...r, errors: parsed.errors.slice(0, 50), errorCount: parsed.errors.length });
    }
    if (p === '/api/company/convoca/team/from-applicants' && method === 'POST') {
      if (!st.active) return needPlan();
      const b = await readBody(req, 4096);
      const apps = store.applicationsForCompany(cid, { jobId: clean(b.jobId, 40), stage: clean(b.stage, 20) });
      const rows = apps.map((a) => ({ name: a.name || (a.candidate && a.candidate.name) || '', email: a.email, phone: a.phone, group: clean(b.group, 40), candidateId: a.candidateId }));
      return send(res, 200, store.addTeamMembers(cid, rows, 'postulante'));
    }
    if (p === '/api/company/convoca/callouts' && method === 'GET') return send(res, 200, { callouts: store.callouts(cid) });
    if (p === '/api/company/convoca/callouts' && method === 'POST') {
      if (!st.active) return needPlan();
      const b = await readBody(req, 64 * 1024);
      const title = convoca.cleanText(b.title, convoca.MAX_TITLE).replace(/\s+/g, ' ');
      const message = convoca.cleanText(b.message, convoca.MAX_MSG);
      if (!title) return send(res, 400, { error: 'Poné un título', fields: { title: 'Falta el título' } });
      if (!message) return send(res, 400, { error: 'Escribí el mensaje', fields: { message: 'Falta el mensaje' } });
      let deadline = null;
      if (b.deadline != null && b.deadline !== '') {
        deadline = Number(b.deadline);
        if (!Number.isFinite(deadline) || deadline <= Date.now() || deadline > Date.now() + convoca.DAYS * 86400000) {
          return send(res, 400, { error: 'La fecha límite tiene que ser en los próximos 30 días', fields: { deadline: 'Fecha inválida' } });
        }
      }
      const all = store.teamMembers(cid);
      const max = convoca.PLANS[st.plan].maxMembers;
      if (all.length > max) return send(res, 400, { error: `Tu lista tiene ${all.length} personas y tu plan permite ${max}. Borrá algunas o pasate al plan Cuadrilla.` });
      const ids = Array.isArray(b.memberIds) ? new Set(b.memberIds.map(String)) : null;
      const group = clean(b.group, 40);
      const members = all.filter((m) => (ids ? ids.has(m.id) : !group || m.group === group));
      if (!members.length) return send(res, 400, { error: 'No hay personas para convocar' });
      const can = convoca.checkSend(store.calloutSentTimes(cid));
      if (!can.ok) return send(res, 429, { error: can.error });
      const { callout, recipients } = store.insertCallout({ companyId: cid, title, message, deadline, members });
      for (const r of recipients) {
        if (!r.candidateId) continue;
        const link = `/convocatoria/${r.token}`;
        try {
          store.notify('candidate', r.candidateId, { kind: 'convocatoria', title: `${me.company.name} te convoca`, body: title, link });
          pushTo('candidate', r.candidateId, { title: `${me.company.name} te convoca`, body: title, url: link });
          store.markRecipientNotified(r.id);
        } catch (e) { console.warn('Convocatoria:', e.message); }
      }
      const c = store.callout(cid, callout.id);
      return send(res, 200, { callout: c, recipients: store.calloutRecipients(c.id).map((r) => recipientView(r, c, me.company.name)) });
    }
    const coM = p.match(/^\/api\/company\/convoca\/callouts\/([a-z0-9]+)(?:\/recipients\/([a-z0-9]+))?$/);
    if (coM) {
      const c = store.callout(cid, coM[1]);
      if (!c) return send(res, 404, { error: 'Convocatoria no encontrada' });
      if (!coM[2] && method === 'GET') {
        return send(res, 200, { callout: { ...c, closed: !!calloutClosed(c) }, recipients: store.calloutRecipients(c.id).map((r) => recipientView(r, c, me.company.name)) });
      }
      if (coM[2] && method === 'POST') {
        const r = store.recipient(c.id, coM[2]);
        if (!r) return send(res, 404, { error: 'Persona no encontrada' });
        const b = await readBody(req, 4096);
        if (![null, 'voy', 'no'].includes(b.response)) return send(res, 400, { error: 'Respuesta inválida' });
        store.answerRecipient(r.id, b.response, r.note, true);
        return send(res, 200, { recipient: recipientView(store.recipient(c.id, r.id), c, me.company.name), callout: store.callout(cid, c.id) });
      }
    }
    return send(res, 404, { error: 'API no encontrada' });
  }

  /* ---------- Convocatoria: respuesta de la persona (link propio, sin cuenta) ---------- */
  const pubCo = p.match(/^\/api\/convocatoria\/([A-Za-z0-9_-]{20,80})(\/baja)?$/);
  if (pubCo && method === 'POST') {
    const r = store.recipientByToken(pubCo[1]);
    if (!r) return send(res, 404, { error: 'No encontramos esta convocatoria' });
    if (pubCo[2]) {
      store.addOptout(r.companyId, convoca.optKeys(r));
      store.removeOptedOutMembers(r.companyId, convoca.optKeys(r));
      return send(res, 200, { ok: true, optedOut: true });
    }
    if (calloutClosed(r)) return send(res, 410, { error: 'Esta convocatoria ya está cerrada' });
    if (store.isOptedOut(r.companyId, convoca.optKeys(r))) return send(res, 410, { error: 'Te diste de baja de los mensajes de esta empresa' });
    const b = await readBody(req, 4096);
    if (!['voy', 'no'].includes(b.response)) return send(res, 400, { error: 'Elegí "Voy" o "No puedo"' });
    store.answerRecipient(r.id, b.response, typeof b.note === 'string' ? b.note : '', false);
    const n = store.recipientByToken(pubCo[1]);
    return send(res, 200, { response: n.response, note: n.note });
  }

  const compJobPush = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)\/push$/);
  if (compJobPush && (method === 'GET' || method === 'POST')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const j = store.job(compJobPush[1]);
    if (!j || j.companyId !== me.company.id) return send(res, 404, { error: 'Oferta no encontrada' });
    const st = pushJobState(j);
    if (method === 'GET') return send(res, 200, st);
    if (!st.offered) return send(res, 400, { error: 'Esta opción todavía no está disponible' });
    if (j.status !== 'approved') return send(res, 400, { error: 'Sólo se pueden mandar avisos publicados' });
    if (j.pushSentAt) return send(res, 400, { error: 'Este aviso ya se mandó al celular de la gente' });
    if (!st.reach) return send(res, 400, { error: 'Por ahora no hay personas de esta zona con los avisos activados' });
    if (st.free) { const n = sendJobPush(j); return send(res, 200, { sent: n, state: pushJobState(store.job(j.id)) }); }
    const row = store.insertPayment({ companyId: me.company.id, jobId: j.id, jobTitle: j.title, amount: st.price, kind: 'push' });
    try {
      const pref = await mp.createPreference({ reference: row.id, title: `Avisar al celular: ${j.title}`.slice(0, 120), amount: st.price, publicUrl: PUBLIC_URL, returnPath: '/panel#ofertas' });
      store.setPaymentPreference(row.id, pref.id);
      return send(res, 200, { url: pref.url, reference: row.id });
    } catch (e) {
      console.warn('Mercado Pago:', e.message);
      store.setPaymentStatus(row.id, 'error');
      return send(res, 502, { error: 'No pudimos abrir Mercado Pago. Probá de nuevo en un rato.' });
    }
  }

  const compJobFeat = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)\/feature-request$/);
  if (compJobFeat && (method === 'POST' || method === 'DELETE')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const j = store.job(compJobFeat[1]);
    if (!j || j.companyId !== me.company.id) return send(res, 404, { error: 'Oferta no encontrada' });
    if (method === 'POST' && j.featured) return send(res, 400, { error: 'Este aviso ya está destacado' });
    if (method === 'POST' && j.status !== 'approved') return send(res, 400, { error: 'Sólo se pueden destacar avisos publicados' });
    if (method === 'POST' && !j.featureRequested) notifyAdmin('Piden destacar un aviso', `${j.title} · ${me.company.name}`, '/admin');
    return send(res, 200, { job: store.setFeatureRequest(j.id, method === 'POST') });
  }

  const compJobDup = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)\/duplicate$/);
  if (compJobDup && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const j = store.job(compJobDup[1]);
    if (!j || j.companyId !== me.company.id) return send(res, 404, { error: 'Oferta no encontrada' });
    const copy = store.insertJob({
      ...j, id: uid('j'), title: `${j.title} (copia)`, status: 'pending', featured: 0,
      createdAt: now(), publishedAt: null,
    });
    notifyAdmin('Aviso nuevo para aprobar', `${copy.title} · ${me.company.name}`, '/admin');
    return send(res, 201, { job: copy });
  }

  const compJobApps = p.match(/^\/api\/company\/jobs\/([a-z0-9]+)\/applications$/);
  if (compJobApps && method === 'GET') {
    if (!me) return send(res, 401, { error: 'Iniciá sesión' });
    const j = store.job(compJobApps[1]);
    if (!j) return send(res, 404, { error: 'Oferta no encontrada' });
    if (me.role === 'company' && j.companyId !== me.company.id) return send(res, 403, { error: 'Sin permiso' });
    return send(res, 200, { applications: store.applicationsForJob(j.id) });
  }

  if (p === '/api/company/applications' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const applications = store.applicationsForCompany(me.company.id, {
      jobId: clean(q.get('job'), 40),
      stage: clean(q.get('stage'), 20),
      q: clean(q.get('q'), 80),
    });
    return send(res, 200, {
      applications: withMatch(applications),
      stages: store.stageCounts(me.company.id),
    });
  }

  if (p === '/api/company/applications.csv' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const rows = store.applicationsForCompany(me.company.id);
    const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [['Nombre', 'Email', 'Teléfono', 'Puesto', 'Etapa', 'Puntaje IA', 'Postulación', 'Mensaje']]
      .concat(rows.map((a) => [
        a.name, a.email, a.phone, a.jobTitle, STAGE_LABEL[a.stage] || a.stage,
        a.aiScore == null ? '' : a.aiScore,
        new Date(a.createdAt).toLocaleDateString('es-AR'), a.message || '',
      ]))
      .map((r) => r.map(cell).join(';'));
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="postulantes-workuco.csv"',
      'Cache-Control': 'no-store',
    });
    return res.end(`\uFEFF${lines.join('\r\n')}`);
  }

  if (p === '/api/company/applications' && method === 'POST') {
    /* alta manual de un postulante (para empresas que reciben CV por WhatsApp) */
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const b = await readBody(req);
    const job = store.job(clean(b.jobId, 40));
    if (!job || job.companyId !== me.company.id) return send(res, 404, { error: 'Elegí una oferta válida' });
    const name = clean(b.name, 120);
    const email = clean(b.email, 160).toLowerCase();
    const phone = clean(b.phone, 60);
    if (name.length < 3 || !isEmail(email) || !phoneOk(phone)) {
      return send(res, 400, { error: 'Completá nombre, email y teléfono' });
    }
    let cvFile = null; let cvName = '';
    if (b.cv && b.cv.data) {
      const buf = Buffer.from(String(b.cv.data), 'base64');
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return send(res, 400, { error: 'El CV debe ser un PDF' });
      cvFile = `cv-${uid('')}.pdf`;
      cvName = clean(b.cv.name, 120) || 'cv.pdf';
      fs.writeFileSync(path.join(UP_DIR, cvFile), buf);
    }
    const app = store.insertApplication({
      id: uid('a'), jobId: job.id, name, email, phone, manual: true,
      message: cleanMultiline(b.message, 2000), cvFile, cvName, createdAt: now(),
    });
    return send(res, 201, { application: store.applicationDetail(app.id) });
  }

  const appOne = p.match(/^\/api\/company\/applications\/([a-z0-9]+)$/);
  if (appOne && (method === 'GET' || method === 'PATCH')) {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const a = store.applicationDetail(appOne[1]);
    if (!a || a.companyId !== me.company.id) return send(res, 404, { error: 'Postulación no encontrada' });
    if (method === 'GET') return send(res, 200, { application: { ...a, certificate: applicationCertificate(a.id) } });
    const b = await readBody(req);
    const patch = {};
    if ('stage' in b) {
      if (!STAGES.includes(b.stage)) return send(res, 400, { error: 'Etapa inválida' });
      patch.stage = b.stage;
    }
    if ('rating' in b) patch.rating = Math.max(0, Math.min(5, Number(b.rating) || 0));
    if ('notes' in b) patch.notes = cleanMultiline(b.notes, 4000);
    if ('tags' in b) patch.tags = arrOf(b.tags, 10, 30);
    if ('status' in b) { store.setApplicationStatus(a.id, b.status); }
    if (Object.keys(patch).length) store.updateApplication(a.id, patch);
    const after = store.applicationDetail(a.id);
    if (a.candidateId && after.stage !== a.stage && STAGE_NOTICE[after.stage]) {
      const [title, body] = STAGE_NOTICE[after.stage](a.companyName, a.jobTitle);
      tryNotify('candidate', a.candidateId, { kind: 'etapa', title, body, link: '/mi-perfil?tab=postulaciones' });
    }
    return send(res, 200, { application: after });
  }

  const appAnalyze = p.match(/^\/api\/company\/applications\/([a-z0-9]+)\/analyze$/);
  if (appAnalyze && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const a = store.applicationDetail(appAnalyze[1]);
    if (!a || a.companyId !== me.company.id) return send(res, 404, { error: 'Postulación no encontrada' });
    const company = store.company(me.company.id);
    const cfg = ai.configOf(company);
    if (!cfg.provider) return send(res, 400, { error: 'Primero configurá un proveedor de IA en la pestaña IA' });
    if (!cfg.apiKey) return send(res, 400, { error: 'Falta la API key de IA' });
    try {
      const result = await analyzeAndSave(a.id, me.company.id);
      return send(res, 200, { application: store.applicationDetail(a.id), ai: result });
    } catch (e) {
      return send(res, 502, { error: `No pudimos conectar con la IA: ${e.message || 'error desconocido'}` });
    }
  }

  const cvMatch = p.match(/^\/api\/company\/cv\/([a-z0-9]+)$/);
  if (cvMatch && method === 'GET') {
    const a = store.application(cvMatch[1]);
    if (!a || !a.cvFile) return send(res, 404, { error: 'CV no encontrado' });
    const user = current(req);
    const allowed = user && (user.role === 'admin' || (user.role === 'company' && a.companyId === user.company.id)
      || (user.role === 'candidate' && a.candidateId === user.candidate.id));
    if (!allowed) return send(res, user ? 403 : 401, { error: 'Sin permiso' });
    const file = path.join(UP_DIR, path.basename(a.cvFile));
    return serveFile(res, file, 'application/pdf', false, a.cvName || 'cv.pdf');
  }

  /* ---------- panel / IA de empresa ---------- */
  if (p === '/api/company/dashboard' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const jobs = store.companyJobs(me.company.id);
    const applications = withMatch(store.applicationsForCompany(me.company.id));
    const company = store.company(me.company.id);
    return send(res, 200, {
      company: publicCompany(company, { privateView: true }),
      jobs,
      applications,
      stageCounts: store.stageCounts(me.company.id),
      response: store.responseStats(me.company.id),
      kpis: {
        views: jobs.reduce((n, j) => n + (j.views || 0), 0),
        applications: applications.length,
        newApplications: applications.filter((a) => a.stage === 'nuevo').length,
        hired: applications.filter((a) => a.stage === 'contratado').length,
        published: jobs.filter((j) => j.status === 'approved').length,
        pending: jobs.filter((j) => j.status === 'pending').length,
      },
    });
  }

  if (p === '/api/company/ai' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    return send(res, 200, { ai: publicCompany(store.company(me.company.id), { privateView: true }).ai });
  }

  if (p === '/api/company/ai' && method === 'PATCH') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const c = store.company(me.company.id);
    const b = await readBody(req);
    const patch = {};
    if ('provider' in b) {
      if (b.provider && !ai.PROVIDERS.some((x) => x.id === b.provider)) return send(res, 400, { error: 'Proveedor inválido' });
      patch.ai_provider = b.provider || null;
    }
    if ('apiKey' in b) {
      const key = clean(b.apiKey, 300);
      patch.ai_key = key === '' ? null : key;
    }
    if ('model' in b) patch.ai_model = clean(b.model, 120) || null;
    if ('baseUrl' in b) patch.ai_base_url = clean(b.baseUrl, 300) || null;
    if ('enabled' in b) patch.ai_enabled = b.enabled ? 1 : 0;
    if ('auto' in b) patch.ai_auto = b.auto ? 1 : 0;
    const updated = store.updateCompanyAi(c.id, patch);
    return send(res, 200, { ai: publicCompany(updated, { privateView: true }).ai });
  }

  if (p === '/api/company/ai/test' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    try {
      const out = await ai.testConnection(store.company(me.company.id));
      return send(res, 200, { ok: true, reply: out });
    } catch (e) {
      return send(res, 502, { error: `No pudimos conectar con la IA: ${e.message}` });
    }
  }

  if (p === '/api/company/ai/flyer' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const b = await readBody(req);
    const img = parseDataUrl(b.image);
    if (!img) return send(res, 400, { error: 'El flyer tiene que ser una imagen JPG, PNG o WebP' });
    const cfg = ai.configOf(store.company(me.company.id));
    if (!cfg.provider || !cfg.apiKey) return send(res, 400, { error: 'Configurá tu IA en Panel → IA para completar el aviso desde el flyer' });
    try {
      const meta = { localities: JOB_LOCALITIES, categories: CATEGORIES, types: TYPES, modalities: MODALITIES };
      const { system, user } = buildImportPrompt(meta);
      const raw = await ai.callProvider(cfg, { system, user, images: [{ mime: img.mime, base64: img.buf.toString('base64') }], maxTokens: 3000 });
      const { drafts } = normalizeDrafts(raw, meta, '', 1);
      return send(res, 200, { draft: drafts[0] || null });
    } catch (e) {
      return send(res, 502, { error: `No pudimos leer el flyer con la IA: ${e.message}` });
    }
  }

  if (p === '/api/company/ai/describe' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const b = await readBody(req);
    const company = store.company(me.company.id);
    const cfg = ai.configOf(company);
    if (!cfg.provider || !cfg.apiKey) return send(res, 400, { error: 'Configurá tu API de IA para generar el aviso' });
    try {
      const out = await ai.generateJob({
        company,
        inputs: {
          title: clean(b.title, 120), category: clean(b.category, 60), locality: clean(b.locality, 60),
          modality: clean(b.modality, 40), type: clean(b.type, 40), notes: cleanMultiline(b.notes, 600),
          benefits: arrOf(b.benefits, 12, 40), positions: Number(b.positions) || 1,
        },
      });
      return send(res, 200, { draft: out });
    } catch (e) {
      return send(res, 502, { error: `No pudimos conectar con la IA: ${e.message}` });
    }
  }

  /* ---------- candidato ---------- */
  if (p === '/api/candidate/profile' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    const c = store.candidate(me.candidate.id);
    return send(res, 200, { candidate: publicCandidate(c, { privateView: true }) });
  }

  if (p === '/api/candidate/profile' && method === 'PATCH') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    const c = store.candidate(me.candidate.id);
    const b = await readBody(req);
    const patch = {};
    if ('name' in b) {
      patch.name = clean(b.name, 120);
      if (patch.name.length < 2) return send(res, 400, { error: 'Nombre inválido', fields: { name: 'Nombre inválido' } });
    }
    if ('phone' in b) {
      patch.phone = clean(b.phone, 60);
      if (!phoneOk(patch.phone)) return send(res, 400, { error: 'Teléfono inválido', fields: { phone: 'Teléfono inválido' } });
    }
    if ('locality' in b) patch.locality = LOCALITIES.includes(b.locality) ? b.locality : '';
    if ('headline' in b) patch.headline = clean(b.headline, 120);
    if ('about' in b) patch.about = cleanMultiline(b.about, 1600);
    if ('skills' in b) patch.skills = arrOf(b.skills, 20, 30);
    if ('experience' in b) patch.experience = cleanMultiline(b.experience, 1200);
    if ('education' in b) patch.education = cleanMultiline(b.education, 800);
    if ('availability' in b) patch.availability = clean(b.availability, 120);
    if ('linkedin' in b) patch.linkedin = cleanUrl(b.linkedin);
    if ('openToWork' in b) patch.open_to_work = b.openToWork ? 1 : 0;
    if ('isPublic' in b) patch.is_public = b.isPublic ? 1 : 0;
    if ('categories' in b) patch.categories = (Array.isArray(b.categories) ? b.categories : []).filter((x) => CATEGORIES.includes(x));
    if ('salaryMin' in b) patch.salary_min = Math.min(99999999, Math.max(0, Math.round(Number(b.salaryMin) || 0)));
    if ('photo' in b && b.photo) {
      const f = saveImage(b.photo, 'perfil');
      if (c.photo_file) removeUpload(c.photo_file);
      patch.photo_file = f;
    }
    if (b.removePhoto) { if (c.photo_file) removeUpload(c.photo_file); patch.photo_file = null; }
    if (b.cv && b.cv.data) {
      const buf = Buffer.from(String(b.cv.data), 'base64');
      if (buf.length > 4 * 1024 * 1024) return send(res, 413, { error: 'El CV supera los 4 MB' });
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return send(res, 400, { error: 'El CV debe ser un PDF' });
      const f = `cv-${uid('')}.pdf`;
      fs.writeFileSync(path.join(UP_DIR, f), buf);
      if (c.cv_file) removeUpload(c.cv_file);
      patch.cv_file = f; patch.cv_name = clean(b.cv.name, 120) || 'cv.pdf';
    }
    if (b.removeCv) { if (c.cv_file) removeUpload(c.cv_file); patch.cv_file = null; patch.cv_name = ''; }
    const updated = store.updateCandidate(c.id, patch);
    return send(res, 200, { candidate: publicCandidate(updated, { privateView: true }) });
  }

  if (p === '/api/candidate/applications' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    return send(res, 200, { applications: store.applicationsForCandidate(me.candidate.id) });
  }

  if (p === '/api/candidate/saved' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    return send(res, 200, { jobs: store.savedJobs(me.candidate.id) });
  }

  const saveMatch = p.match(/^\/api\/candidate\/saved\/([a-z0-9]+)$/);
  if (saveMatch && method === 'POST') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    return send(res, 200, { saved: store.toggleSaved(me.candidate.id, saveMatch[1]) });
  }

  if (p === '/api/candidate/recommended' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    const c = store.candidate(me.candidate.id);
    const applied = new Set(store.applicationsForCandidate(c.id).map((a) => a.jobId));
    const pr = prefsOf('candidate', c);
    const jobs = store.searchJobs({ limit: 1000 }).jobs
      .filter((j) => !applied.has(j.id))
      /* jornada, modalidad y changas elegidas en Preferencias (sin elegir, no se filtra) */
      .filter((j) => (!pr.types.length || pr.types.includes(j.type)) && (!pr.modalities.length || pr.modalities.includes(j.modality)) && (pr.gigs || !j.gig))
      .map((j) => ({ ...jobSummary(j), match: matchFor(c, j) }))
      .filter((j) => j.match && j.match.score >= 40)
      .sort(byMatchDesc).slice(0, 6);
    return send(res, 200, { jobs });
  }

  /* ---------- alertas de empleo ---------- */
  if (p === '/api/candidate/alerts' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    return send(res, 200, { alerts: store.alertsFor(me.candidate.id), max: MAX_ALERTS });
  }
  if (p === '/api/candidate/alerts' && method === 'POST') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    const b = await readBody(req);
    const a = {
      q: clean(b.q, 60),
      locality: [...new Set(String(b.locality || '').split(',').map((x) => x.trim()).filter((x) => LOCALITIES.includes(x)))].join(','),
      category: CATEGORIES.includes(b.category) ? b.category : '',
      type: TYPES.includes(b.type) ? b.type : '',
      modality: MODALITIES.includes(b.modality) ? b.modality : '',
      gig: b.gig === true || b.gig === '1' || b.gig === 1,
    };
    if (!a.q && !a.locality && !a.category && !a.type && !a.modality && !a.gig) {
      return send(res, 400, { error: 'Elegí al menos un filtro para la alerta' });
    }
    if (store.alertsFor(me.candidate.id).length >= MAX_ALERTS) {
      return send(res, 400, { error: `Podés tener hasta ${MAX_ALERTS} alertas. Borrá alguna para crear otra.` });
    }
    const alert = store.insertAlert({ id: uid('al'), candidateId: me.candidate.id, label: alertLabel(a), ...a });
    return send(res, 201, { alert });
  }
  const alertOne = p.match(/^\/api\/candidate\/alerts\/([a-z0-9]+)$/);
  if (alertOne && method === 'DELETE') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    if (!store.deleteAlert(alertOne[1], me.candidate.id)) return send(res, 404, { error: 'Alerta no encontrada' });
    return send(res, 200, { ok: true });
  }

  /* ---------- invitaciones (lado persona) ---------- */
  if (p === '/api/candidate/invitations' && method === 'GET') {
    if (!me || me.role !== 'candidate') return send(res, 401, { error: 'Iniciá sesión' });
    const invitations = store.invitationsForCandidate(me.candidate.id).map((i) => ({
      id: i.id, job: jobSummary(store.job(i.job_id)), companyName: i.company_name,
      message: i.message || '', status: i.status, createdAt: i.created_at,
    }));
    return send(res, 200, { invitations });
  }

  /* ---------- notificaciones en el celular: activar, desactivar y ver si está activo ---------- */
  if (p.startsWith('/api/push/')) {
    const owner = !me ? null : me.role === 'admin' ? ['admin', 'admin'] : me.role === 'company' ? ['company', me.company.id] : me.role === 'candidate' ? ['candidate', me.candidate.id] : null;
    if (p === '/api/push/key' && method === 'GET') return send(res, 200, { publicKey: PUSHER.publicKey });
    if (!owner) return send(res, 401, { error: 'Ingresá con tu cuenta para activar los avisos' });
    if (p === '/api/push/status' && method === 'POST') {
      const b = await readBody(req, 4096);
      return send(res, 200, { on: !!b.endpoint && store.hasPushSub(owner[0], owner[1], String(b.endpoint)) });
    }
    if (p === '/api/push/subscribe' && method === 'POST') {
      const b = await readBody(req, 8192);
      const sub = pushLib.cleanSubscription(b.subscription);
      if (!sub) return send(res, 400, { error: 'Este navegador no mandó una suscripción válida' });
      store.addPushSub(owner[0], owner[1], sub);
      PUSHER.send(sub, { title: 'Listo: los avisos llegan a este celular',
        body: owner[0] === 'admin' ? 'Te vamos a avisar cuando haya algo para revisar.' : 'Te avisamos de lo importante de tu cuenta.',
        url: owner[0] === 'admin' ? '/admin' : owner[0] === 'company' ? '/panel' : '/mi-perfil' }).catch(() => {});
      return send(res, 200, { ok: true });
    }
    if (p === '/api/push/unsubscribe' && method === 'POST') {
      const b = await readBody(req, 4096);
      if (b.endpoint) store.deletePushSub(String(b.endpoint), owner[0], owner[1]);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'No encontrado' });
  }

  /* ---------- notificaciones (personas y empresas) ---------- */
  if (p === '/api/notifications' || p === '/api/notifications/read') {
    const who = me && me.role === 'candidate' ? ['candidate', me.candidate.id]
      : me && me.role === 'company' ? ['company', me.company.id] : null;
    if (!who) return send(res, 401, { error: 'Iniciá sesión' });
    if (p === '/api/notifications' && method === 'GET') {
      return send(res, 200, { items: store.notifications(...who), unread: store.unreadCount(...who) });
    }
    if (p === '/api/notifications/read' && method === 'POST') {
      const b = await readBody(req);
      store.markRead(...who, clean(b.id, 40));
      return send(res, 200, { ok: true, unread: store.unreadCount(...who) });
    }
  }

  /* ---------- base de talento e invitaciones (lado empresa) ---------- */
  if (p === '/api/company/talent' && method === 'GET') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    let job = null;
    if (q.get('jobId')) {
      job = store.job(clean(q.get('jobId'), 40));
      if (!job) return send(res, 404, { error: 'Oferta no encontrada' });
      if (job.companyId !== me.company.id) return send(res, 403, { error: 'Esa oferta no es de tu empresa' });
    }
    const marks = job ? store.jobPeople(job.id) : null;
    const people = store.talent({
      q: clean(q.get('q'), 60),
      locality: LOCALITIES.includes(q.get('locality')) ? q.get('locality') : '',
      category: CATEGORIES.includes(q.get('category')) ? q.get('category') : '',
    }).map((c) => ({
      /* sin teléfono ni mail: el contacto llega recién cuando la persona se postula */
      id: c.id, name: c.name, photo: candPhoto(c),
      headline: c.headline || '', about: c.about || '', locality: c.locality || '',
      skills: jparse(c.skills, []), categories: jparse(c.categories, []),
      availability: c.availability || '', experience: c.experience || '',
      match: job ? matchFor(c, job, 'company') : null,
      invited: marks ? marks.invited.has(c.id) : false,
      applied: marks ? marks.applied.has(c.id) : false,
    }));
    if (job) people.sort(byMatchDesc);
    return send(res, 200, { people, invitesLeft: Math.max(0, inviteLimit(me.company.id) - store.invitationsToday(me.company.id)) });
  }

  if (p === '/api/company/invitations' && method === 'POST') {
    if (!me || me.role !== 'company') return send(res, 401, { error: 'Iniciá sesión como empresa' });
    const b = await readBody(req);
    const job = store.job(clean(b.jobId, 40));
    if (!job) return send(res, 404, { error: 'Oferta no encontrada' });
    if (job.companyId !== me.company.id) return send(res, 403, { error: 'Esa oferta no es de tu empresa' });
    if (job.status !== 'approved') return send(res, 400, { error: 'Sólo podés invitar a ofertas publicadas' });
    if (job.closesAt && job.closesAt < todayAR()) return send(res, 400, { error: 'Esa búsqueda ya cerró: extendé la fecha de cierre para invitar' });
    const c = store.candidate(clean(b.candidateId, 40));
    if (!c || !c.open_to_work) return send(res, 404, { error: 'Esa persona no está disponible' });
    if (store.applicationByCandidate(c.id, job.id)) return send(res, 409, { error: 'Esa persona ya se postuló a esta oferta' });
    if (store.invitation(job.id, c.id)) return send(res, 409, { error: 'Ya la invitaste a esta oferta' });
    const lim = inviteLimit(me.company.id);
    if (store.invitationsToday(me.company.id) >= lim) {
      return send(res, 429, { error: `Llegaste al límite de ${lim} invitaciones por día` });
    }
    const id = uid('i');
    store.insertInvitation({ id, companyId: me.company.id, jobId: job.id, candidateId: c.id, message: cleanMultiline(b.message, 400) });
    tryNotify('candidate', c.id, {
      kind: 'invitacion', title: `${job.companyName} te invitó a postularte`,
      body: `Puesto: ${job.title}`, link: `/oferta/${job.id}`,
    });
    return send(res, 201, { ok: true, invitation: { id } });
  }

  /* ---------- CV WorkUco y perfil público ---------- */
  const cvData = p.match(/^\/api\/cv-data\/([a-z0-9]+)$/);
  if (cvData && method === 'GET') {
    if (!me) return send(res, 401, { error: 'Iniciá sesión' });
    const c = store.candidate(cvData[1]);
    if (!c) return send(res, 404, { error: 'Perfil no encontrado' });
    const allowed = me.role === 'admin' || (me.role === 'candidate' && me.candidate.id === c.id)
      || (me.role === 'company' && companyHasApplicant(me.company.id, c.id));
    if (!allowed) return send(res, 403, { error: 'Sin permiso para ver este CV' });
    const out = publicCandidate(c, { privateView: true });
    if (me.role === 'company') { delete out.salaryMin; delete out.isPublic; delete out.publicSlug; }
    return send(res, 200, { candidate: out });
  }

  const pubProfile = p.match(/^\/api\/public\/([a-z0-9-]+)(\/photo)?$/);
  if (pubProfile && method === 'GET') {
    const c = store.candidateBySlug(pubProfile[1]);
    if (!c || !c.is_public) return send(res, 404, { error: 'Este perfil no es público' });
    if (pubProfile[2]) {
      if (!c.photo_file) return send(res, 404, { error: 'Sin foto' });
      return serveFile(res, path.join(UP_DIR, path.basename(c.photo_file)), 'image/*', 'private');
    }
    /* nunca teléfono ni mail en el perfil público */
    return send(res, 200, {
      person: {
        slug: c.public_slug, name: c.name, headline: c.headline || '', about: c.about || '',
        locality: c.locality || '', skills: jparse(c.skills, []), categories: jparse(c.categories, []),
        experience: c.experience || '', education: c.education || '', availability: c.availability || '',
        openToWork: !!c.open_to_work, photo: candPhoto(c, `/api/public/${c.public_slug}/photo`),
      },
      certificates: store.publicCertificatesOf(c.id).map((x) => ({
        code: x.code, codeLabel: certLib.formatCode(x.code), position: x.position, companyName: x.companyName,
        period: certLib.periodLabel(x.startDate, x.endDate), url: `/certificado/${x.code}`,
      })),
    });
  }

  /* ---------- avisos importados (admin) ---------- */
  if (p.startsWith('/api/admin/import')) {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const importMeta = { localities: JOB_LOCALITIES, categories: CATEGORIES, types: TYPES, modalities: MODALITIES };

    if (p === '/api/admin/import/config' && method === 'GET') {
      const cfg = ai.importConfig();
      const ver = ai.importVerifierConfig();
      return send(res, 200, {
        aiReady: IMPORT_FAKE || !!cfg, provider: IMPORT_FAKE ? 'prueba' : (cfg ? cfg.provider : ''),
        model: cfg ? cfg.model : '', verifier: ver ? { provider: ver.provider, model: ver.model } : null,
      });
    }

    if (p === '/api/admin/import/parse' && method === 'POST') {
      const b = await readBody(req, 40 * 1024 * 1024);
      const text = String(b.text || '');
      const images = Array.isArray(b.images) ? b.images : [];
      if (text.length > 20000) return send(res, 413, { error: 'El texto supera los 20.000 caracteres: pegalo en partes' });
      if (images.length > 6) return send(res, 400, { error: 'Podés subir hasta 6 imágenes por vez' });
      if (!text.trim() && !images.length) return send(res, 400, { error: 'Pegá el texto de los avisos o subí capturas' });
      const imgs = [];
      for (const i of images) {
        const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(i && i.mime) ? i.mime : '';
        const base64 = String((i && i.base64) || '').replace(/^data:[^,]+,/, '');
        if (!mime || !base64) return send(res, 400, { error: 'Las imágenes tienen que ser JPG, PNG o WebP' });
        if (base64.length > 4 * 1024 * 1024 * 1.37) return send(res, 413, { error: 'Cada imagen puede pesar hasta 4 MB' });
        imgs.push({ mime, base64 });
      }
      if (IMPORT_FAKE) return send(res, 200, normalizeDrafts(IMPORT_FAKE_REPLY, importMeta, text, imgs.length));
      const cfg = ai.importConfig();
      if (!cfg) return send(res, 400, { code: 'no_ai', error: 'La IA del importador no está configurada: cargá los avisos a mano o configurá WORKUCO_IMPORT_AI_PROVIDER y WORKUCO_IMPORT_AI_KEY' });
      /* la IA principal y, si está configurada, una segunda que lee lo mismo por separado para comparar */
      const ver = ai.importVerifierConfig();
      const { system, user } = buildImportPrompt(importMeta);
      const ask = (c) => ai.callProvider(c, { system, user: text.trim() ? `${user}\n\n${text}` : user, images: imgs, maxTokens: 6000, timeoutMs: 120000 })
        .then((raw) => normalizeDrafts(raw, importMeta, text, imgs.length));
      const [main, second] = await Promise.allSettled([ask(cfg), ver ? ask(ver) : Promise.resolve(null)]);
      if (main.status === 'rejected' && !(second.value && second.value.drafts.length)) {
        return send(res, 502, { error: `No pudimos leer los avisos con la IA: ${main.reason && main.reason.message}` });
      }
      /* si la principal falla, se usa la segunda (avisando) */
      const base = main.status === 'fulfilled' ? main.value : second.value;
      const out = { drafts: groundDrafts(base.drafts, text), warnings: [...(base.warnings || [])] };
      if (main.status === 'rejected') out.warnings.push(`La IA principal falló (${main.reason && main.reason.message}); estos borradores los leyó sólo la de verificación: revisalos bien.`);
      else if (ver && second.status === 'fulfilled' && second.value) {
        const cc = crossCheck(out.drafts, second.value.drafts);
        out.drafts = cc.drafts; out.warnings.push(...cc.warnings);
      } else if (ver) out.warnings.push(`La IA de verificación no respondió (${second.reason && second.reason.message}): estos borradores no están comparados.`);
      out.verified = !!(ver && main.status === 'fulfilled' && second.status === 'fulfilled');
      return send(res, 200, out);
    }

    if (p === '/api/admin/import/publish' && method === 'POST') {
      const b = await readBody(req);
      const d = b.draft || {};
      const companyName = clean(d.companyName, 120);
      const contactPhone = clean(d.contactPhone, 60);
      const hasEmail = isEmail(d.contactEmail);
      const v = validateJob({ ...d, contactEmail: hasEmail ? d.contactEmail : 'sin-email@import.workuco' }, { hasFlyer: !!b.flyer });
      const fields = { ...v.errors };
      if (companyName.length < 2) fields.companyName = 'Falta el nombre de la empresa';
      if (Object.keys(fields).length) return send(res, 400, { error: 'Revisá el borrador', fields });
      const phoneNorm = normPhone(contactPhone);
      const nameNorm = normName(companyName);
      if (store.blocked(phoneNorm, nameNorm)) {
        return send(res, 409, { code: 'blocked', error: 'Esta empresa pidió no aparecer en WorkUco' });
      }
      if (!b.force && store.importedDuplicate(phoneNorm, v.data.title)) {
        return send(res, 409, { code: 'duplicate', error: 'Ya hay un aviso igual de esta empresa publicado' });
      }
      const co = store.findUnclaimed({ phoneNorm, nameNorm })
        || store.createUnclaimed({ name: companyName, phone: contactPhone, locality: v.data.locality === ALL_VALLE ? '' : v.data.locality, phoneNorm, nameNorm });
      const flyerFile = b.flyer ? saveImage(b.flyer, 'flyer') : null;
      const limit = addDaysAR(30);
      const closesAt = v.data.closesAt && v.data.closesAt < limit ? v.data.closesAt : limit;
      const job = store.insertJob({
        id: uid('j'), companyId: co.id, ...v.data,
        contactEmail: hasEmail ? v.data.contactEmail : '', contactPhone, closesAt, flyerFiles: flyerFile ? [flyerFile] : [],
        status: 'approved', featured: 0, createdAt: now(), publishedAt: now(),
      });
      store.setJobSource(job.id, { sourceName: clean(b.sourceName, 80) || 'Canal de WhatsApp', sourceText: cleanMultiline(b.sourceText, 20000) });
      const saved = store.job(job.id);
      announceJob(saved);
      return send(res, 201, { job: saved, company: publicCompany(store.company(co.id)) });
    }

    if (p === '/api/admin/import/settings' && method === 'PUT') {
      const b = await readBody(req);
      const n = Number(b.ttlDays);
      if (!Number.isInteger(n) || n < 7 || n > 30) return send(res, 400, { error: 'El plazo tiene que ser de 7 a 30 días', fields: { ttlDays: 'Entre 7 y 30 días' } });
      store.setAdminMeta('import_ttl_days', String(n));
      return send(res, 200, { settings: { ttlDays: importTtlDays() } });
    }
    if (p === '/api/admin/import/sweep' && method === 'POST') return send(res, 200, sweepImported());

    if (p === '/api/admin/import' && method === 'GET') {
      const origin = PUBLIC_URL || `http://${req.headers.host}`;
      const companies = importRows(origin);
      const responses = store.importResponses();
      const acceptedAt = new Map(responses.filter((r) => r.action === 'aceptada').map((r) => [r.companyId, r.createdAt]));
      for (const c of companies) c.claimedAt = acceptedAt.get(c.id) || null;
      return send(res, 200, { companies, removed: store.blockedCompanies(), responses, settings: { ttlDays: importTtlDays() } });
    }

    /* mensaje para avisarle a la empresa: lo escribe la IA (o el texto fijo si no hay IA) y el admin lo puede editar */
    const impMsg = p.match(/^\/api\/admin\/import\/companies\/([a-z0-9]+)\/message$/);
    if (impMsg && (method === 'POST' || method === 'PUT')) {
      const c = store.company(impMsg[1]);
      if (!c || !c.imported || c.claimed !== 0 || !c.claim_token) return send(res, 404, { error: 'Ficha sin reclamar no encontrada' });
      const origin = PUBLIC_URL || `http://${req.headers.host}`;
      const claimUrl = `${origin}/reclamar/${c.claim_token}`;
      const out = (message, extra = {}) => {
        const apps = store.countApplicantsOf(c.id);
        store.setClaimMessage(c.id, message, apps >= OPPORTUNITY_MIN);
        return send(res, 200, { message, waUrl: c.phone_norm ? `https://wa.me/549${c.phone_norm}?text=${encodeURIComponent(message)}` : '', gmailUrl: gmailCompose(importEmailOf(c.id), message), ...extra });
      };
      if (method === 'PUT') {
        const b = await readBody(req);
        const text = cleanMultiline(b.message, 1500);
        if (!text) return send(res, 400, { error: 'El mensaje está vacío' });
        return out(normalizeClaimMessage(text, claimUrl));
      }
      const jobs = store.all(`SELECT j.title, j.locality, j.source_name,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id) AS apps FROM jobs j WHERE j.company_id=? ORDER BY j.created_at DESC`, c.id);
      const info = {
        name: c.name, jobs: jobs.map((j) => j.title), jobTitle: (jobs[0] || {}).title || '', locality: (jobs[0] || {}).locality || c.locality || '',
        sourceName: (jobs[0] || {}).source_name || '', applications: jobs.reduce((n, j) => n + j.apps, 0), claimUrl,
      };
      const fallback = (why) => out(defaultClaimMessage(info), { ai: false, warning: why });
      if (IMPORT_FAKE) {
        return out(normalizeClaimMessage({ mensaje: `Hola, ¿cómo están? Les escribimos de WorkUco, el portal de empleo del Valle de Uco 😊 Vimos que ${info.name} busca "${info.jobTitle}" y la publicamos gratis para que llegue a más gente de la zona. Si quieren, pueden reclamarla para ver a sus postulantes, o pedirnos que la borremos con un toque. ¡Muchas gracias! {LINK}` }, claimUrl), { ai: true });
      }
      const cfg = ai.importConfig();
      if (!cfg) return fallback('La IA del importador no está configurada: usamos el mensaje de siempre.');
      try {
        const { system, user } = buildClaimMessagePrompt(info);
        const raw = await ai.callProvider(cfg, { system, user, maxTokens: 700, timeoutMs: 120000 });
        return out(normalizeClaimMessage(raw, claimUrl), { ai: true });
      } catch (e) {
        return fallback(`La IA no respondió (${e.message}): usamos el mensaje de siempre.`);
      }
    }

    const impCo = p.match(/^\/api\/admin\/import\/companies\/([a-z0-9]+)(\/notified)?$/);
    if (impCo && method === 'POST' && impCo[2]) {
      const b = await readBody(req);
      if (!store.markNotified(impCo[1], b.kind === 'oportunidad' ? 'oportunidad' : '')) return send(res, 404, { error: 'Ficha no encontrada' });
      return send(res, 200, { ok: true });
    }
    if (impCo && method === 'DELETE' && !impCo[2]) {
      const c = store.company(impCo[1]);
      if (!c || !c.imported) return send(res, 404, { error: 'Ficha importada no encontrada' });
      deleteCompanyAndFiles(c.id);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'API no encontrada' });
  }

  /* ---------- reclamo de fichas importadas (público, con código) ---------- */
  /* cada respuesta queda registrada y le llega un mail al dueño de WorkUco */
  const importResponseMail = (r) => {
    const fecha = new Date(r.created_at - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    const avisos = jparse(r.jobs, []).join(', ') || 'sin avisos';
    const motivo = r.action === 'rechazada'
      ? `\nMotivo: ${IMPORT_REASONS[r.reason] || r.reason}${r.comment ? `\nComentario: ${r.comment}` : ''}` : '';
    sendMail(ADMIN_EMAIL, {
      subject: `${r.name} ${r.action === 'aceptada' ? 'aceptó su aviso en WorkUco' : 'borró su aviso de WorkUco'}`,
      title: r.action === 'aceptada' ? `${r.name} aceptó su aviso` : `${r.name} borró su aviso`,
      body: `Avisos: ${avisos}\nFecha: ${fecha} (hora argentina)${motivo}\n\nLo ves en Admin → Importar.`,
      cta: { label: 'Ver en el admin', url: `${mailOrigin()}/admin#importar` },
    }).catch(() => {});
    notifyAdmin(r.action === 'aceptada' ? `${r.name} aceptó su aviso` : `${r.name} borró su aviso`, `Avisos: ${avisos}`, '/admin#importar');
  };
  const claimM = p.match(/^\/api\/claim\/([^/]+)(\/accept|\/delete)?$/);
  if (claimM) {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const c = store.companyByClaimToken(claimM[1]);
    if (!c) { loginFailed(req); return send(res, 404, { error: 'Este link ya se usó o no existe' }); }
    const action = claimM[2] || '';

    if (!action && method === 'GET') {
      return send(res, 200, {
        company: publicCompany(c),
        jobs: store.companyJobs(c.id).map(jobSummary),
        applicationsCount: store.countApplicantsOf(c.id),
        reasons: Object.entries(IMPORT_REASONS).map(([id, label]) => ({ id, label })),
      });
    }

    if (action === '/accept' && method === 'POST') {
      const b = await readBody(req);
      const email = clean(b.email, 160).toLowerCase();
      const password = String(b.password || '');
      const fieldsErr = {};
      if (!isEmail(email)) fieldsErr.email = 'Email inválido';
      if (password.length < 8) fieldsErr.password = 'La contraseña debe tener al menos 8 caracteres';
      if (b.acceptTerms !== true) fieldsErr.acceptTerms = 'Para reclamar la ficha tenés que aceptar los términos y la política de privacidad';
      if (Object.keys(fieldsErr).length) return send(res, 400, { error: 'Revisá los datos', fields: fieldsErr });
      if (store.companyByEmail(email) || store.candidateByEmail(email)) {
        return send(res, 409, { error: 'Ya hay una cuenta con ese email: ingresá con ella o usá otro', fields: { email: 'Email ya registrado' } });
      }
      const claimed = store.claimCompany(c.id, { email, password: hashPassword(password) });
      if (!claimed) return send(res, 404, { error: 'Este link ya se usó o no existe' });
      store.acceptTerms('companies', c.id, legal.TERMS_VERSION);
      importResponseMail(store.recordImportResponse({ company: c, action: 'aceptada' }));
      setSession(res, 'company', req, { companyId: c.id });
      const seen = new Set();
      for (const a of store.applicantsOf(c.id)) {
        if (seen.has(a.candidateId)) continue;
        seen.add(a.candidateId);
        tryNotify('candidate', a.candidateId, { kind: 'etapa', title: `${c.name} ya administra su aviso en WorkUco`, body: `Tu postulación a "${a.jobTitle}" ya está en manos de la empresa.`, link: '/mi-perfil?tab=postulaciones' });
      }
      return send(res, 200, { company: publicCompany(claimed, { privateView: true }) });
    }

    if (action === '/delete' && method === 'POST') {
      const b = await readBody(req);
      const reason = String(b.reason || '');
      if (!Object.prototype.hasOwnProperty.call(IMPORT_REASONS, reason)) {
        return send(res, 400, { error: 'Contanos por qué lo borramos', fields: { reason: 'Elegí un motivo' } });
      }
      importResponseMail(store.recordImportResponse({ company: c, action: 'rechazada', reason, comment: cleanMultiline(b.comment, 300) }));
      const applicants = store.applicantsOf(c.id);
      store.addBlock('phone', c.phone_norm || normPhone(c.phone), c.name);
      store.addBlock('name', c.name_norm || normName(c.name), c.name);
      deleteCompanyAndFiles(c.id);
      for (const a of applicants) {
        tryNotify('candidate', a.candidateId, { kind: 'etapa', title: `El aviso "${a.jobTitle}" fue retirado por la empresa`, body: 'Hay más búsquedas en WorkUco para vos.', link: '/buscar' });
      }
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: 'Método no permitido' });
  }

  /* ---------- admin ---------- */
  if (p === '/api/admin/login' && method === 'POST') {
    const wait = throttled(req);
    if (wait) return send(res, 429, { error: `Demasiados intentos. Probá en ${wait} s.` });
    const b = await readBody(req);
    const okMail = String(b.email || '').trim().toLowerCase() === ADMIN_EMAIL;
    const okPass = String(b.password || '') === ADMIN_PASS;
    if (!okMail || !okPass) { loginFailed(req); return send(res, 401, { error: 'Credenciales incorrectas' }); }
    fails.delete(throttleKey(req));
    setSession(res, 'admin', req);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/stats' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    return send(res, 200, { stats: store.stats() });
  }

  if (p === '/api/admin/featured-stats' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    return send(res, 200, store.featuredStats());
  }

  if (p === '/api/admin/jobs' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const status = ['pending', 'approved', 'rejected', 'closed'].includes(q.get('status')) ? q.get('status') : '';
    const jobs = store.allJobs({ status }).map((j) => ({ ...j, warnings: legal.discriminationHints(j.title, j.description, j.requirements, j.responsibilities) }));
    return send(res, 200, { jobs });
  }

  const admJob = p.match(/^\/api\/admin\/jobs\/([a-z0-9]+)$/);
  if (admJob && method === 'PATCH') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const j = store.job(admJob[1]);
    if (!j) return send(res, 404, { error: 'Oferta no encontrada' });
    const b = await readBody(req);
    const patch = {};
    if ('status' in b) {
      if (!['pending', 'approved', 'rejected', 'closed'].includes(b.status)) return send(res, 400, { error: 'Estado inválido' });
      patch.status = b.status;
      patch.publishedAt = b.status === 'approved' ? (j.publishedAt || now()) : null;
      if (b.status === 'approved') patch.rejectReason = null;
    }
    if ('featured' in b) patch.featured = !!b.featured;
    if ('featuredDays' in b && b.featuredDays !== null && !FEATURED_DAYS.includes(Number(b.featuredDays))) {
      return send(res, 400, { error: `Elegí ${FEATURED_DAYS.join(', ')} días` });
    }
    if ('rejectReason' in b) patch.rejectReason = clean(b.rejectReason, 300);
    if (Object.keys(b).some((k) => ['title', 'description', 'locality', 'category', 'type', 'modality'].includes(k))) {
      /* un aviso importado puede tener sólo teléfono (o sólo flyer): se edita igual, sin inventarle un email */
      const owner = store.company(j.companyId);
      const email = b.contactEmail || j.contactEmail;
      const noEmail = !email && !!owner && owner.claimed === 0;
      const merged = { ...j, ...b, contactEmail: noEmail ? 'sin-email@import.workuco' : email };
      const v = validateJob(merged, { hasFlyer: (j.flyers || []).length > 0 });
      if (!v.ok) return send(res, 400, { error: 'Revisá los datos', fields: v.errors });
      if (noEmail) v.data.contactEmail = '';
      Object.assign(patch, v.data);
    }
    let updated = store.updateJob(j.id, patch);
    if ('featuredDays' in b) updated = store.setJobFeatured(j.id, b.featuredDays === null ? false : Date.now() + Number(b.featuredDays) * 86400000);
    if (patch.status === 'approved' && j.status !== 'approved') {
      announceJob(updated);
      /* Pack Cosecha vigente: un aviso de cosecha nuevo también sale destacado, hasta 5 */
      if (store.cosechaActive(j.companyId) && (updated.category === 'Agricultura' || updated.gig) && store.cosechaFeaturedCount(j.companyId) < 5) {
        store.featureUntilAtLeast(j.id, store.company(j.companyId).cosecha_until);
        updated = store.job(j.id);
      }
    }
    if (patch.status === 'rejected' && j.status !== 'rejected') {
      tryNotify('company', j.companyId, {
        kind: 'oferta', title: 'Tu aviso necesita cambios',
        body: `${j.title}${updated.rejectReason ? ` — ${updated.rejectReason}` : ''}`, link: '/panel#ofertas',
      });
    }
    return send(res, 200, { job: updated });
  }

  if (admJob && method === 'DELETE') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const j = store.job(admJob[1]);
    if (!j) return send(res, 404, { error: 'Oferta no encontrada' });
    const b = await readBody(req);
    const reason = clean(b.reason, 300);
    const applicants = store.applicationsForJob(j.id);
    store.removeJob(j.id);
    /* los flyers de un aviso eliminado se borran del disco (si ningún otro aviso los usa) */
    for (const f of j.flyerFiles) {
      if (!store.one('SELECT 1 AS x FROM jobs WHERE flyer_file=? OR flyers LIKE ?', f, `%"${f}"%`)) removeUpload(f);
    }
    tryNotify('company', j.companyId, {
      kind: 'oferta', title: 'Eliminamos tu aviso',
      body: `${j.title}${reason ? ` — ${reason}` : ''}`, link: '/panel#ofertas',
    });
    const seen = new Set();
    for (const a of applicants) {
      if (!a.candidateId || seen.has(a.candidateId)) continue;
      seen.add(a.candidateId);
      tryNotify('candidate', a.candidateId, { kind: 'etapa', title: `El aviso "${j.title}" ya no está disponible`, body: 'Hay más búsquedas en WorkUco para vos.', link: '/buscar' });
    }
    return send(res, 200, { ok: true });
  }

  const admJobInfo = p.match(/^\/api\/admin\/jobs\/([a-z0-9]+)\/info$/);
  if (admJobInfo && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const j = store.job(admJobInfo[1]);
    if (!j) return send(res, 404, { error: 'Oferta no encontrada' });
    const c = store.company(j.companyId) || {};
    return send(res, 200, {
      job: j,
      company: { id: c.id, name: c.name, email: c.claimed === 0 ? '' : c.email, phone: c.phone || '', verified: !!c.verified,
        claimed: c.claimed !== 0, imported: !!c.imported, createdAt: c.created_at },
      stats: store.jobAdminStats(j.id),
      warnings: legal.discriminationHints(j.title, j.description, j.requirements, j.responsibilities),
    });
  }

  /* ---------- empresas para contactar (sólo admin; el envío lo hace el dueño desde su WhatsApp o Gmail) ---------- */
  if (p.startsWith('/api/admin/prospects')) {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const keys = () => store.registeredCompanyKeys();
    const view = (r, k = keys()) => {
      const registered = (r.email && k.emails.has(r.email)) || (r.phone_norm && k.phones.has(r.phone_norm));
      const status = registered && r.status !== 'no_contactar' ? 'registrada' : r.status;
      const message = r.message || prospectsLib.defaultProspectMessage({ name: r.name, category: r.category, locality: r.locality });
      const blocked = status === 'no_contactar' || status === 'registrada';
      return {
        id: r.id, name: r.name, category: r.category || '', segment: prospectsLib.segmentOf(r.category), locality: r.locality || '',
        web: r.web || '', instagram: r.instagram || '', email: r.email || '', phone: r.phone || '', sourceUrl: r.source_url || '', notes: r.notes || '',
        status, contactedAt: r.contacted_at || null, remindedAt: r.reminded_at || null, createdAt: r.created_at,
        message: r.message || '', messageText: message,
        waUrl: !blocked && r.phone_norm ? `https://wa.me/549${r.phone_norm}?text=${encodeURIComponent(message)}` : '',
        gmailUrl: !blocked && r.email ? gmailUrl(r.email, prospectsLib.MAIL_SUBJECT, message) : '',
      };
    };
    if (p === '/api/admin/prospects' && method === 'GET') {
      const k = keys();
      const list = store.prospects().map((r) => view(r, k));
      const counts = Object.fromEntries(prospectsLib.STATUSES.map((s) => [s, list.filter((x) => x.status === s).length]));
      const today = Date.parse(`${todayAR()}T03:00:00Z`);
      return send(res, 200, { prospects: list, counts, today: store.prospectsContactedSince(today), dailyMax: 30 });
    }
    if (p === '/api/admin/prospects' && method === 'POST') {
      const b = await readBody(req);
      const pr = prospectsLib.normalizeProspect({ nombre: b.name, rubro: b.category, localidad: b.locality, web: b.web, instagram: b.instagram, email: b.email, telefono: b.phone, fuente_url: b.sourceUrl, notas: b.notes });
      if (!pr) return send(res, 400, { error: 'Falta el nombre de la empresa', fields: { name: 'Escribí el nombre' } });
      const row = store.insertProspect(pr);
      if (!row) return send(res, 409, { error: 'Esa empresa ya está en la lista' });
      return send(res, 201, { prospect: view(row) });
    }
    if (p === '/api/admin/prospects/import' && method === 'POST') {
      const b = await readBody(req, 2 * 1024 * 1024);
      const rows = prospectsLib.parseCsv(b.csv);
      let added = 0; let skipped = 0;
      for (const r of rows.slice(0, 2000)) {
        const pr = prospectsLib.normalizeProspect(r);
        if (pr && store.insertProspect(pr)) added++; else skipped++;
      }
      return send(res, 200, { added, skipped });
    }
    const pm = p.match(/^\/api\/admin\/prospects\/([a-z0-9]+)(\/message|\/contacted)?$/);
    const row = pm ? store.prospect(pm[1]) : null;
    if (pm && !row) return send(res, 404, { error: 'Empresa no encontrada' });
    if (pm && !pm[2] && method === 'PATCH') {
      const b = await readBody(req);
      const patch = {};
      if ('status' in b) {
        if (!prospectsLib.STATUSES.includes(b.status) || b.status === 'registrada') return send(res, 400, { error: 'Estado inválido' });
        patch.status = b.status;
      }
      if ('notes' in b) patch.notes = cleanMultiline(b.notes, 500);
      return send(res, 200, { prospect: view(store.updateProspect(row.id, patch)) });
    }
    if (pm && !pm[2] && method === 'DELETE') { store.deleteProspect(row.id); return send(res, 200, { ok: true }); }
    if (pm && pm[2] === '/contacted' && method === 'POST') {
      if (row.status === 'no_contactar') return send(res, 409, { error: 'Esta empresa pidió que no le escribamos más' });
      const b = await readBody(req);
      return send(res, 200, { prospect: view(store.markProspectContacted(row.id, b.kind === 'recordatorio' ? 'recordatorio' : 'contacto')) });
    }
    if (pm && pm[2] === '/message' && method === 'PUT') {
      const b = await readBody(req);
      const text = cleanMultiline(b.message, 1500);
      if (!text) return send(res, 400, { error: 'El mensaje está vacío' });
      const updated = view(store.updateProspect(row.id, { message: prospectsLib.normalizeProspectMessage(text) }));
      return send(res, 200, { message: updated.messageText, waUrl: updated.waUrl, gmailUrl: updated.gmailUrl });
    }
    if (pm && pm[2] === '/message' && method === 'POST') {
      const info = { name: row.name, category: row.category, locality: row.locality };
      let message; let aiUsed = true; let warning = '';
      if (IMPORT_FAKE) message = prospectsLib.normalizeProspectMessage({ mensaje: `Hola, ¿cómo están? Les escribimos de WorkUco, el portal de empleo gratuito del Valle de Uco. En WorkUco ${row.name} puede publicar sus búsquedas de personal gratis y recibir los postulantes ordenados. Si les interesa, pueden registrarse acá: {LINK}. ¡Muchas gracias!` });
      else {
        const cfg = ai.importConfig();
        try {
          if (!cfg) throw new Error('la IA del importador no está configurada');
          const { system, user } = prospectsLib.buildProspectPrompt(info);
          message = prospectsLib.normalizeProspectMessage(await ai.callProvider(cfg, { system, user, maxTokens: 700, timeoutMs: 120000 }));
        } catch (e) {
          aiUsed = false; warning = `No se pudo usar la IA (${e.message}): usamos el mensaje de siempre.`;
          message = prospectsLib.normalizeProspectMessage(prospectsLib.defaultProspectMessage(info));
        }
      }
      const updated = view(store.updateProspect(row.id, { message }));
      return send(res, 200, { message: updated.messageText, waUrl: updated.waUrl, gmailUrl: updated.gmailUrl, ai: aiUsed, warning });
    }
    return send(res, 404, { error: 'API no encontrada' });
  }

  if (p === '/api/admin/inbox' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const ib = store.adminInbox();
    const places = ib.places.map(adminPlace);
    const companies = ib.companies.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone || '', verified: !!c.verified, createdAt: c.created_at }));
    const rows = importRows(PUBLIC_URL || `http://${req.headers.host}`).filter((c) => !c.claimed);
    const t = Date.now();
    const pick = (c) => ({ id: c.id, name: c.name, applications: c.applications, expiresAt: c.expiresAt, jobs: c.jobs.map((j) => j.title) });
    const expiringSoon = rows.filter((c) => c.expiresAt && c.expiresAt > t && c.expiresAt - t <= 2 * 86400000).map(pick);
    const opportunities = rows.filter((c) => c.opportunity && !c.opportunityNotifiedAt).map(pick);
    const counts = { jobs: ib.jobs.length, places: places.length, companies: companies.length, featureRequests: ib.featureRequests.length, importResponses: ib.importResponses.length,
      expiringSoon: expiringSoon.length, opportunities: opportunities.length };
    const requests = store.adminRequests('pending').map((r) => ({ id: r.id, title: r.title, locality: r.locality, ownerName: r.ownerName, createdAt: r.createdAt }));
    counts.requests = requests.length;
    counts.total = counts.jobs + counts.places + counts.companies + counts.featureRequests + counts.importResponses + counts.expiringSoon + counts.opportunities + counts.requests;
    return send(res, 200, { jobs: ib.jobs, places, companies, featureRequests: ib.featureRequests, importResponses: ib.importResponses, expiringSoon, opportunities, requests, counts, seenAt: ib.seenAt });
  }
  /* pagos que se vienen: fecha del próximo pago y "ya lo pagué" (pasa al mes o al año siguiente) */
  const billM = p.match(/^\/api\/admin\/bills(?:\/([a-z0-9-]{1,40})(\/paid)?)?$/);
  if (billM) {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const today = bills.todayAR();
    if (!billM[1] && method === 'GET') return send(res, 200, { bills: bills.view(billsList(), today) });
    const list = billsList();
    const b = list.find((x) => x.id === billM[1]);
    if (!b) return send(res, 404, { error: 'No encontrado' });
    if (!billM[2] && method === 'PUT') {
      const body = await readBody(req, 4096);
      if (!bills.validDate(body.next)) return send(res, 400, { error: 'Elegí una fecha válida' });
      b.next = body.next;
    } else if (billM[2] && method === 'POST') {
      if (!b.next) return send(res, 400, { error: 'Primero cargá la fecha del próximo pago' });
      /* si se pagó con atraso de varios períodos, salta hasta la próxima fecha que viene */
      let next = bills.advance(b.next, b.period);
      while (bills.daysUntil(next, today) < 0) next = bills.advance(next, b.period);
      b.next = next;
    } else return send(res, 405, { error: 'Método no permitido' });
    saveBills(list);
    try { checkBills(); } catch (_) {}
    return send(res, 200, { bills: bills.view(list, today) });
  }
  if (p === '/api/admin/inbox/seen' && method === 'POST') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    store.setAdminMeta('inbox_seen_at', now());
    return send(res, 200, { ok: true });
  }

  if (p === '/api/admin/candidates' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const r = store.adminCandidates({
      q: clean(q.get('q'), 80), available: q.get('available') === '1',
      locality: LOCALITIES.includes(q.get('locality')) ? q.get('locality') : '',
    });
    return send(res, 200, {
      counts: r.counts,
      people: r.people.map((c) => ({
        id: c.id, name: c.name, email: c.email, phone: c.phone || '', locality: c.locality || '',
        headline: c.headline || '', about: c.about || '', skills: jparse(c.skills, []), categories: jparse(c.categories, []),
        availability: c.availability || '', openToWork: !!c.open_to_work, isPublic: !!c.is_public,
        publicUrl: c.is_public && c.public_slug ? `/p/${c.public_slug}` : '',
        photo: candPhoto(c), cvUrl: c.cv_file ? `/api/cv/c/${c.id}` : null,
        applications: c.applications, createdAt: c.created_at,
      })),
    });
  }

  if (p === '/api/admin/payments' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const cfg = payConfig();
    return send(res, 200, {
      mp: { connected: mp.connected(), publicUrl: mp.isPublicHttps(PUBLIC_URL), webhookSecret: mp.hasWebhookSecret() },
      settings: { charge: cfg.charge, prices: cfg.prices, ...cvSettings(), cosechaPrice: cosechaConfig().price, sellCosecha: cosechaConfig().sell, pushPrice: pushJobConfig().price, ...convocaSettings() }, enabled: cfg.enabled, featuredDays: FEATURED_DAYS,
      cvPro: { ai: cvProAi(), own: !!(cvAiConfig() && cvAiConfig().own), canPay: cvProConfig().canPay, usage: store.cvAiToday(), maxUsdOrder: CV_MAX_USD_ORDER() },
      totals: store.paymentTotals(),
      payments: store.allPayments().map((x) => ({
        reference: x.id, kind: x.kind || 'destacado', companyName: x.company_name || '', jobId: x.job_id, jobTitle: x.job_title, days: x.days,
        amount: x.amount, status: x.status, mpPaymentId: x.mp_payment_id || '', createdAt: x.created_at, paidAt: x.paid_at,
      })),
    });
  }
  /* a qué cuenta de Mercado Pago entra la plata (se consulta con la clave cargada) y el último pago de prueba */
  if (p === '/api/admin/payments/account' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const last = store.one("SELECT status, amount, created_at, paid_at, mp_payment_id FROM payments WHERE kind='prueba' ORDER BY created_at DESC LIMIT 1");
    const lastTest = last ? { status: last.status, amount: last.amount, createdAt: last.created_at, paidAt: last.paid_at, mpPaymentId: last.mp_payment_id || '' } : null;
    if (!mp.connected()) return send(res, 200, { connected: false, account: null, lastTest });
    try {
      if (!mpAccountCache || Date.now() - mpAccountCache.at > 10 * 60000) mpAccountCache = { at: Date.now(), account: await mp.getAccount() };
      return send(res, 200, { connected: true, account: mpAccountCache.account, lastTest });
    } catch (e) {
      console.warn('Mercado Pago (cuenta):', e.message);
      return send(res, 200, { connected: true, account: null, error: e.status === 401 ? 'Mercado Pago rechazó la clave: revisá WORKUCO_MP_TOKEN.' : 'No pudimos consultar la cuenta ahora. Probá en un rato.', lastTest });
    }
  }
  /* pago de prueba: recorre todo el camino de un cobro real (link, pago, aviso y aprobación) */
  if (p === '/api/admin/payments/test' && method === 'POST') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    if (!mp.connected()) return send(res, 400, { error: 'Primero cargá la clave de Mercado Pago en el servidor' });
    if (!mp.isPublicHttps(PUBLIC_URL)) return send(res, 400, { error: 'El pago de prueba necesita la dirección pública con https (PUBLIC_URL)' });
    const row = store.insertPayment({ companyId: 'admin', jobTitle: 'Pago de prueba', amount: MP_TEST_AMOUNT, kind: 'prueba' });
    try {
      const pref = await mp.createPreference({ reference: row.id, title: 'Pago de prueba WorkUco', amount: MP_TEST_AMOUNT, publicUrl: PUBLIC_URL, returnPath: '/admin' });
      store.setPaymentPreference(row.id, pref.id);
      return send(res, 200, { url: pref.url, amount: MP_TEST_AMOUNT });
    } catch (e) {
      console.warn('Mercado Pago:', e.message);
      store.setPaymentStatus(row.id, 'error');
      return send(res, 502, { error: 'No pudimos abrir Mercado Pago. Probá de nuevo en un rato.' });
    }
  }
  if (p === '/api/admin/payments/settings' && method === 'PUT') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const b = await readBody(req);
    /* sólo se cambia lo que viene: precios de destacados, cobrar destacados, precio y venta del CV Pro */
    const okPrice = (v) => Number.isInteger(v) && v >= 100 && v <= 10000000;
    if (b.prices && typeof b.prices === 'object') {
      const next = {};
      for (const d of FEATURED_DAYS) {
        const raw = b.prices[d];
        if (raw === undefined || raw === null || raw === '' || Number(raw) === 0) { next[d] = 0; continue; }
        const v = Number(raw);
        if (!okPrice(v)) return send(res, 400, { error: `El precio de ${d} días tiene que ser un número entero de pesos (mínimo $ 100)` });
        next[d] = v;
      }
      for (const d of FEATURED_DAYS) store.setAdminMeta(`price_${d}`, next[d]);
    }
    if ('cvPrice' in b && !okPrice(Number(b.cvPrice))) return send(res, 400, { error: 'El precio del CV Pro tiene que ser un número entero de pesos (mínimo $ 100)' });
    if ('cvPrice' in b) store.setAdminMeta('price_cv', Number(b.cvPrice));
    if ('charge' in b) store.setAdminMeta('charge_featured', b.charge ? '1' : '0');
    if ('sellCv' in b) store.setAdminMeta('sell_cv', b.sellCv ? '1' : '0');
    if ('cosechaPrice' in b && !(Number(b.cosechaPrice) === 0 || okPrice(Number(b.cosechaPrice)))) return send(res, 400, { error: 'El precio del Pack Cosecha tiene que ser un número entero de pesos (mínimo $ 100)' });
    if ('cosechaPrice' in b) store.setAdminMeta('price_cosecha', Number(b.cosechaPrice));
    if ('sellCosecha' in b) store.setAdminMeta('sell_cosecha', b.sellCosecha ? '1' : '0');
    if ('pushPrice' in b && !okPrice(Number(b.pushPrice))) return send(res, 400, { error: 'El precio de "Avisar al celular" tiene que ser un número entero de pesos (mínimo $ 100)' });
    if ('pushPrice' in b) store.setAdminMeta('price_push', Number(b.pushPrice));
    for (const [k, id] of [['convocaEquipoPrice', 'equipo'], ['convocaCuadrillaPrice', 'cuadrilla']]) {
      if (k in b && !okPrice(Number(b[k]))) return send(res, 400, { error: `El precio de ${convoca.PLANS[id].name} tiene que ser un número entero de pesos (mínimo $ 100)` });
    }
    if ('convocaEquipoPrice' in b) store.setAdminMeta('price_convoca_equipo', Number(b.convocaEquipoPrice));
    if ('convocaCuadrillaPrice' in b) store.setAdminMeta('price_convoca_cuadrilla', Number(b.convocaCuadrillaPrice));
    if ('sellConvoca' in b) store.setAdminMeta('sell_convoca', b.sellConvoca ? '1' : '0');
    const cfg = payConfig();
    return send(res, 200, { settings: { charge: cfg.charge, prices: cfg.prices, ...cvSettings(), cosechaPrice: cosechaConfig().price, sellCosecha: cosechaConfig().sell, pushPrice: pushJobConfig().price, ...convocaSettings() }, enabled: cfg.enabled });
  }

  if (p === '/api/admin/search' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const r = store.adminSearch(q.get('q'));
    return send(res, 200, {
      jobs: r.jobs,
      places: r.places.map(adminPlace),
      companies: r.companies.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone || '', verified: !!c.verified, createdAt: c.created_at })),
    });
  }

  if (p === '/api/admin/applications' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    return send(res, 200, { applications: store.allApplications() });
  }

  if (p === '/api/admin/companies' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    return send(res, 200, {
      companies: store.companies().map((c) => ({
        id: c.id, name: c.name, email: c.email, phone: c.phone, verified: !!c.verified,
        plan: c.plan, jobs: c.jobs, published: c.published, applications: c.applications,
        logo: mediaUrl(c.logo_file), createdAt: c.created_at,
        ai: c.ai_provider ? { provider: c.ai_provider, enabled: !!c.ai_enabled, hasKey: !!c.ai_key } : null,
        cosechaUntil: c.cosecha_until && c.cosecha_until > Date.now() ? c.cosecha_until : null, cosechaRequestedAt: c.cosecha_req_at || null,
        convocaPlan: c.convoca_plan && c.convoca_until > Date.now() ? c.convoca_plan : null,
        convocaUntil: c.convoca_until && c.convoca_until > Date.now() ? c.convoca_until : null, convocaRequest: c.convoca_req_plan || null,
      })),
    });
  }

  if (p === '/api/admin/services' && method === 'GET') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    return send(res, 200, {
      services: servicesLib.SERVICES,
      interested: store.interestedCompanies().map((c) => {
        const it = servicesLib.interestOf(c);
        return { id: c.id, name: c.name, email: c.email, phone: c.phone || '', locality: c.locality || '',
          employees: c.employees || '', website: c.website || '', services: it.services, note: it.note, at: it.at };
      }),
    });
  }

  const admCompany = p.match(/^\/api\/admin\/companies\/([a-z0-9]+)$/);
  if (admCompany && method === 'PATCH') {
    if (!me || me.role !== 'admin') return send(res, 401, { error: 'No autorizado' });
    const b = await readBody(req);
    const patch = {};
    if ('verified' in b) patch.verified = !!b.verified;
    if ('plan' in b) patch.plan = ['free', 'pro', 'premium'].includes(b.plan) ? b.plan : 'free';
    if ('cosechaDays' in b && b.cosechaDays !== null && Number(b.cosechaDays) !== COSECHA_DAYS) return send(res, 400, { error: `El Pack Cosecha dura ${COSECHA_DAYS} días` });
    if ('convocaPlan' in b && b.convocaPlan !== null && !convoca.PLANS[b.convocaPlan]) return send(res, 400, { error: 'Plan de Convocatoria inválido' });
    if (!store.company(admCompany[1])) return send(res, 404, { error: 'Empresa no encontrada' });
    if ('convocaPlan' in b) {
      if (b.convocaPlan === null) store.endConvoca(admCompany[1]);
      else activateConvocaFor(admCompany[1], b.convocaPlan);
    }
    if ('cosechaDays' in b) {
      if (b.cosechaDays === null) store.endCosecha(admCompany[1]);
      else activateCosechaFor(admCompany[1], COSECHA_DAYS);
    }
    const c = Object.keys(patch).length ? store.updateCompany(admCompany[1], patch) : store.company(admCompany[1]);
    if (!c) return send(res, 404, { error: 'Empresa no encontrada' });
    return send(res, 200, { company: publicCompany(c, { privateView: true }) });
  }

  return send(res, 404, { error: 'API no encontrada' });
}

function removeUpload(file) {
  if (!file) return;
  const del = (f, n = 0) => { try { fs.unlinkSync(f); } catch (e) { /* en Windows, si la miniatura se está armando, el archivo está en uso: reintentar */ if (e.code !== 'ENOENT' && n < 20) setTimeout(() => del(f, n + 1), 250); } };
  del(path.join(UP_DIR, path.basename(file)));
  /* y su miniatura, si tenía */
  const t = imagesLib.thumbName(path.basename(file));
  thumbs.delete(t); del(path.join(UP_DIR, t));
}

/* Nombre del archivo para el navegador. Un encabezado HTTP sólo admite caracteres simples: el nombre real va
   codificado (filename*, RFC 5987) y hay un respaldo sin tildes. Así "CV Joaquín Muñoz.pdf" — incluso con la
   tilde separada como la guardan los iPhone — no rompe la descarga. */
function contentDisposition(name) {
  const full = String(name || 'archivo').normalize('NFC').replace(/[\r\n"\\]/g, '').trim() || 'archivo';
  const ascii = full.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_');
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(full)}`;
}

function serveFile(res, file, mime, cache = false, downloadName = '') {
  if (!fs.existsSync(file)) return send(res, 404, { error: 'Archivo no encontrado' });
  const ext = path.extname(file).toLowerCase();
  const type = mime === 'image/*'
    ? ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream')
    : (mime || 'application/octet-stream');
  const headers = {
    'Content-Type': type,
    /* 'immutable': imagen subida (nombre único, nunca cambia) · 'private': sólo el navegador de quien la ve (fotos de personas)
       true: pública por un día · false: no se guarda */
    'Cache-Control': cache === 'immutable' ? 'public, max-age=31536000, immutable'
      : cache === 'private' ? 'private, max-age=86400' : cache ? 'public, max-age=86400' : 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (downloadName) headers['Content-Disposition'] = contentDisposition(downloadName);
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------ */
/* Servidor                                                            */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
};

/* Encabezados de seguridad en todas las respuestas:
   - nadie puede meter la página dentro de otro sitio (clickjacking): X-Frame-Options + CSP frame-ancestors;
   - al hacer clic hacia otro sitio sólo viaja el dominio, no la dirección completa (Referrer-Policy);
   - por https, el navegador recuerda usar siempre https durante un año (HSTS). Sin includeSubDomains:
     no sabemos si todos los subdominios tienen https. */
/* - CSP: además, nada de plugins (<object>), nadie puede cambiar la base de los links (<base>) y los
     formularios sólo envían a WorkUco;
   - Permissions-Policy: la página no usa cámara, micrófono ni ubicación, así que quedan apagados
     (aunque alguien lograra meter un script, no puede pedirlos). */
function setSecurityHeaders(req, res) {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  const https = /https/i.test(String(req.headers['x-forwarded-proto'] || '')) || !!(req.socket && req.socket.encrypted) || /^https:/.test(PUBLIC_URL);
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

const server = http.createServer(async (req, res) => {
  /* HEAD (lo usan buscadores, bots de vista previa y monitores) se responde igual que GET pero sin cuerpo:
     Node ya sabe que no tiene que mandar el cuerpo porque la respuesta se creó para un HEAD. */
  if (req.method === 'HEAD') req.method = 'GET';
  setSecurityHeaders(req, res);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);

    /* imágenes subidas por empresas y candidatos */
    if (url.pathname.startsWith('/media/') && req.method === 'GET') {
      const name = path.basename(decodeURIComponent(url.pathname.slice(7)));
      /* sólo imágenes públicas: los CV (PDF) se bajan por /api/cv/... con permiso */
      if (!name || name.startsWith('.') || !/\.(jpe?g|png|webp)$/i.test(name)) { res.writeHead(404); return res.end('No encontrado'); }
      return serveFile(res, path.join(UP_DIR, name), 'image/*', 'immutable');
    }

    /* páginas */
    if (url.pathname === '/' && req.method === 'GET') {
      return renderPage(res, 'index.html', { req, active: '/', title: 'WorkUco · Empleos en el Valle de Uco' });
    }
    if (url.pathname === '/buscar' && req.method === 'GET') {
      return renderPage(res, 'buscar.html', { req, active: '/buscar', title: 'Buscar empleo · WorkUco' });
    }
    if (/^\/reclamar\/[A-Za-z0-9]+$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'reclamar.html', { req, title: 'Tu empresa en WorkUco' });
    }
    if (url.pathname === '/flyers' && req.method === 'GET') {
      return renderPage(res, 'flyers.html', { req, active: '/flyers', title: 'Wik Works · WorkUco' });
    }
    if (url.pathname === '/changas' && req.method === 'GET') {
      return renderPage(res, 'changas.html', { req, active: '/changas', title: 'Changas y trabajos por temporada · WorkUco' });
    }
    const coPage = url.pathname.match(/^\/convocatoria\/([A-Za-z0-9_-]{20,80})$/);
    if (coPage && req.method === 'GET') {
      const r = store.recipientByToken(coPage[1]);
      if (!r) return renderPage(res, 'convocatoria.html', { req, title: 'Convocatoria · WorkUco', status: 404, noindex: true, vars: convocaPageVars(null) });
      return renderPage(res, 'convocatoria.html', { req, title: `${r.companyName} te convoca · WorkUco`, noindex: true, vars: convocaPageVars(r) });
    }
    if (url.pathname === '/cosecha' && req.method === 'GET') {
      return renderPage(res, 'cosecha.html', { req, active: '/changas', title: 'Cosecha en el Valle de Uco · WorkUco' });
    }
    if (url.pathname === '/vecinos' && req.method === 'GET') {
      return renderPage(res, 'vecinos.html', { req, active: '/vecinos', title: 'Changas de vecinos: pedí una mano en el Valle · WorkUco' });
    }
    if (/^\/vecinos\/r[0-9a-f]{12}$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'pedido.html', { req, active: '/vecinos', title: 'Pedido de un vecino · WorkUco', noindex: true });
    }
    if (/^\/cv\/[a-z0-9]+$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'cv.html', { req, title: 'CV · WorkUco' });
    }
    if (/^\/cv-pro(\/cv[a-f0-9]{16})?$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'cv-pro.html', { req, active: '/cv-pro', title: 'Mejorá tu CV con IA · WorkUco' });
    }
    if (/^\/p\/[a-z0-9-]+$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'perfil-publico.html', { req, title: 'Perfil · WorkUco' });
    }
    const certPage = url.pathname.match(/^\/certificado\/([^/]+)$/);
    if (certPage && req.method === 'GET') {
      const code = certLib.normCode(safeDecode(certPage[1]));
      if (!code || !store.certificateByCode(code)) return notFound(req, res);
      return renderPage(res, 'certificado.html', { req, title: 'Certificado de trabajo · WorkUco', noindex: true });
    }
    if (url.pathname === '/empresas' && req.method === 'GET') {
      return renderPage(res, 'empresas.html', { req, active: '/empresas', title: 'Empresas del Valle de Uco · WorkUco' });
    }
    if (/^\/empresa\/[a-z0-9]+$/.test(url.pathname) && req.method === 'GET') {
      const c = store.company(url.pathname.split('/').pop());
      if (!c) return notFound(req, res);
      /* las fichas importadas sin reclamar se ven, pero no se indexan */
      return renderPage(res, 'empresa.html', { req, active: '/empresas', title: `${c.name} · WorkUco`, head: seo.companyMeta(publicCompany(c), originOf(req)), noindex: c.claimed === 0 });
    }
    if (url.pathname === '/publicar' && req.method === 'GET') {
      return renderPage(res, 'publicar.html', { req, active: '/publicar', title: 'Publicar empleo · WorkUco' });
    }
    if (/^\/oferta\/[a-z0-9]+$/.test(url.pathname) && req.method === 'GET') {
      const j = store.job(url.pathname.split('/').pop());
      if (!j) return notFound(req, res);
      /* sin aprobar (lo ve su empresa o el admin) o cerrado: se muestra, pero no va a Google */
      const live = j.status === 'approved' && !(j.closesAt && j.closesAt < todayAR());
      const origin = originOf(req);
      const head = seo.jobMeta(j, origin, { noindex: !live }) + (live && !DEMO ? `\n  ${seo.jobPostingLd(j, origin)}` : '');
      return renderPage(res, 'oferta.html', { req, active: '/buscar', title: `${j.title} en ${j.companyName} · WorkUco`, head });
    }
    if (url.pathname === '/guia' && req.method === 'GET') {
      return renderPage(res, 'guia.html', { req, active: '/guia', title: 'Guía del Valle: oficios, servicios, salidas y comida · WorkUco' });
    }
    if (/^\/guia\/[a-z0-9-]+$/.test(url.pathname) && req.method === 'GET') {
      const pl = store.placeBySlug(url.pathname.split('/').pop());
      const viewer = current(req);
      const o = ownerOf(viewer);
      const privileged = !!(pl && ((viewer && viewer.role === 'admin') || (o && pl.ownerType === o[0] && pl.ownerId === o[1])));
      if (!pl || (pl.status !== 'approved' && !privileged)) return notFound(req, res);
      /* sólo van a Google las aprobadas que tienen dueño (las cargadas por el admin, recién cuando se reclaman) */
      const indexable = pl.status === 'approved' && pl.claimed;
      const origin = originOf(req);
      const head = seo.placeMeta(pl, origin, { noindex: !indexable }) + (indexable && !DEMO ? `\n  ${seo.localBusinessLd(pl, origin)}` : '');
      return renderPage(res, 'ficha.html', { req, active: '/guia', title: `${seo.placeTitle(pl)} · WorkUco`, head });
    }
    if (/^\/turno\/[a-f0-9]{48}$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'turno.html', { req, active: '/guia', title: 'Tu turno · WorkUco', noindex: true });
    }
    if (/^\/reclamar-ficha\/[a-f0-9]{48}$/.test(url.pathname) && req.method === 'GET') {
      return renderPage(res, 'reclamar-ficha.html', { req, title: 'Tu ficha en la Guía del Valle · WorkUco', noindex: true });
    }
    if (url.pathname === '/restablecer' && req.method === 'GET') {
      return renderPage(res, 'restablecer.html', { req, title: 'Recuperar contraseña · WorkUco', noindex: true });
    }
    if (url.pathname === '/acceder' && req.method === 'GET') {
      return renderPage(res, 'acceso.html', { req, title: 'Acceder · WorkUco' });
    }
    if (url.pathname === '/panel' && req.method === 'GET') {
      return renderPage(res, 'panel.html', { req, title: 'Panel de empresa · WorkUco' });
    }
    if (url.pathname === '/mi-perfil' && req.method === 'GET') {
      return renderPage(res, 'mi-perfil.html', { req, title: 'Mi perfil · WorkUco' });
    }
    if (url.pathname === '/admin' && req.method === 'GET') {
      return renderPage(res, 'admin.html', { req, title: 'Administración · WorkUco' });
    }
    if (INFO_PAGES[url.pathname] && req.method === 'GET') {
      return renderPage(res, 'info.html', { req, title: `${INFO_PAGES[url.pathname]} · WorkUco` });
    }
    /* RFC 9116: a quién avisar si alguien encuentra un problema de seguridad */
    if (url.pathname === '/.well-known/security.txt' || url.pathname === '/security.txt') {
      const exp = new Date(Date.now() + 180 * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      return res.end(`Contact: mailto:${legal.legalInfo().email}\nExpires: ${exp}\nPreferred-Languages: es, en\nCanonical: ${originOf(req)}/.well-known/security.txt\nPolicy: ${originOf(req)}/privacidad\n`);
    }
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(seo.robotsTxt(originOf(req), { demo: DEMO }));
    }
    if (url.pathname === '/sitemap.xml' && req.method === 'GET') {
      const today = todayAR();
      const pages = ['/', '/buscar', '/changas', '/vecinos', '/cosecha', '/flyers', '/guia', '/empresas', '/publicar', ...Object.keys(INFO_PAGES)]
        .map((p) => ({ path: p, priority: p === '/' ? '1.0' : '0.6' }));
      /* una consulta para avisos y otra para empresas (las reclamadas con avisos vigentes); 45.000 URL entran en un solo sitemap */
      const live = "status='approved' AND (closes_at IS NULL OR closes_at='' OR closes_at>=?)";
      const jobs = DEMO ? [] : store.all(`SELECT id, published_at, created_at FROM jobs WHERE ${live} ORDER BY published_at DESC LIMIT 45000`, today);
      const cos = DEMO ? [] : store.all(`SELECT DISTINCT c.id FROM companies c JOIN jobs j ON j.company_id=c.id
        WHERE (c.claimed IS NULL OR c.claimed<>0) AND j.status='approved'
          AND (j.closes_at IS NULL OR j.closes_at='' OR j.closes_at>=?)`, today)
        .map((c) => ({ path: `/empresa/${c.id}`, priority: '0.5' }));
      const fichas = DEMO ? [] : store.all("SELECT slug, updated_at FROM places WHERE status='approved' AND owner_id IS NOT NULL ORDER BY updated_at DESC LIMIT 20000")
        .map((x) => ({ path: `/guia/${x.slug}`, lastmod: x.updated_at, priority: '0.7' }));
      const out = seo.sitemapXml(originOf(req), [...pages, ...jobs.map((j) => ({ path: `/oferta/${j.id}`, lastmod: j.published_at || j.created_at, priority: '0.8' })), ...cos, ...fichas]);
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': PUBLIC_URL ? 'public, max-age=3600' : 'no-store' });
      return res.end(out);
    }

    /* estáticos */
    const safe = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
    const file = path.join(WEB, safe);
    if (!file.startsWith(WEB)) { res.writeHead(403); return res.end('Prohibido'); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return notFound(req, res);
      const ext = path.extname(file).toLowerCase();
      /* código y estilos pedidos con ?v= (la versión cambia cuando cambia el archivo): guardados un año en el celular */
      const versioned = ['.css', '.js'].includes(ext) && url.searchParams.has('v') && path.basename(file) !== 'sw.js';
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        /* las tipografías no cambian (si cambian, cambia el nombre): un año en caché */
        'Cache-Control': (ext === '.woff2' && /[\\/]fonts[\\/]/.test(file)) || versioned ? 'public, max-age=31536000, immutable'
          : ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      });
      fs.createReadStream(file).pipe(res);
    });
  } catch (e) {
    console.error(e);
    /* los errores pensados para la persona traen su status (400, 413…); los inesperados no muestran detalles internos */
    const status = e.status || 500;
    if (res.headersSent) { try { res.end(); } catch (_) { /* ya cerrado */ } return; }
    send(res, status, { error: status < 500 && e.message ? e.message : 'Ocurrió un error inesperado. Probá de nuevo en un momento.' });
  }
});

/* Demo para la versión pública */
/* demo de Convocatoria: Finca Los Nogales con plan Cuadrilla, su equipo (ficticio) y una convocatoria con respuestas */
function seedConvocaDemo() {
  const cid = 'cdemo02finca';
  if (!store.company(cid)) return;
  store.activateConvoca(cid, 'cuadrilla', convoca.DAYS);
  const names = ['Martina Salinas', 'Diego Ferreyra', 'Rosa Quiroga', 'Luis Moyano', 'Carla Funes', 'Hugo Ríos', 'Nadia Videla', 'Ramón Ortiz',
    'Sofía Lucero', 'Pablo Gil', 'Elena Ponce', 'Tomás Aguilar'];
  const phones = ['2622 512345', '2622 578901'];
  const rows = names.map((name, i) => ({ name, phone: phones[i] || `2622 5${String(10000 + i * 731).slice(-5)}`, group: i < 8 ? 'Poda' : 'Cosecha' }));
  store.addTeamMembers(cid, rows, 'csv');
  const t = Date.now() - 2 * 3600e3;
  const { recipients } = store.insertCallout({ companyId: cid, title: 'Poda en finca, lunes 7 hs',
    message: 'Hola, equipo. El lunes arrancamos la poda en el cuartel norte. Nos juntamos a las 7 en la entrada de la finca. Traigan tijera y guantes; el almuerzo lo pone la finca.',
    deadline: Date.now() + 2 * 86400000, members: store.teamMembers(cid).filter((m) => m.group === 'Poda') });
  store.run('UPDATE callouts SET created_at=? WHERE company_id=?', t, cid);
  const ans = [['voy', 'llego 7:30'], ['voy', ''], ['no', 'tengo turno médico'], ['voy', ''], [null, ''], ['voy', 'voy con mi hermano'], [null, ''], [null, '']];
  recipients.forEach((r, i) => {
    if (ans[i] && ans[i][0]) store.answerRecipient(r.id, ans[i][0], ans[i][1], i === 3);
    if (r.candidateId) {
      store.notify('candidate', r.candidateId, { kind: 'convocatoria', title: 'Finca Los Nogales te convoca', body: 'Poda en finca, lunes 7 hs', link: `/convocatoria/${r.token}`, createdAt: t });
      store.markRecipientNotified(r.id);
    }
  });
}

if (process.env.WORKUCO_DEMO === '1') {
  try {
    if (store.isEmpty()) {
      const { companies, candidates, jobs, applications, invitations, notifications } = demo.build();
      store.seedDemo({ companies, candidates, jobs, applications, invitations, notifications });
      console.log(`Demo: ${jobs.length} ofertas, ${applications.length} postulaciones y ${(candidates || []).length} perfiles cargados`);
      seedConvocaDemo();
    }
  } catch (e) { console.error('Demo seed:', e.message); }
}

/* avisos importados vencidos: se revisan al arrancar y cada hora */
setTimeout(() => { try { sweepImported(); } catch (e) { console.warn('Barrido de importados:', e.message); } }, 15000).unref();
setInterval(() => { try { sweepImported(); } catch (e) { console.warn('Barrido de importados:', e.message); } }, 3600000).unref();
/* privacidad del CV Pro: órdenes sin pagar y textos originales de más de 30 días */
setInterval(() => { try { store.purgeCvOrders(); } catch (e) { console.warn('Limpieza de CV Pro:', e.message); } }, 6 * 3600000).unref();
/* pagos que se vienen: se revisan al arrancar y cada hora (cada aviso sale una sola vez) */
setTimeout(() => { try { checkBills(); } catch (e) { console.warn('Recordatorio de pagos:', e.message); } }, 20000).unref();
setInterval(() => { try { checkBills(); } catch (e) { console.warn('Recordatorio de pagos:', e.message); } }, 3600000).unref();

server.listen(PORT, HOST, () => {
  backfillThumbs();
  console.log(`WorkUco en http://localhost:${PORT}`);
  console.log(`Base de datos: ${DB_FILE}`);
  if (PUBLIC_URL) console.log(`URL pública: ${PUBLIC_URL}`);
  console.log(`Mails: ${MAILER.mode === 'resend' ? 'Resend' : MAILER.mode === 'fake' ? 'de prueba (outbox.jsonl)' : 'desactivados (falta RESEND_API_KEY)'}`);
  if (!PUBLIC_URL && !DEMO) console.warn('Aviso: falta PUBLIC_URL (p. ej. https://workuco.com.ar). Los links de vistas previas y del mapa del sitio usan el dominio del pedido, y los de los mails, localhost.');
});

module.exports = { server, store };
