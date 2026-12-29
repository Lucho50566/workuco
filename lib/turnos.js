'use strict';
/* Turnos de la Guía del Valle: configuración, horarios libres y textos.
   Funciones puras (sin base ni red), probadas en tools/test-turnos-lib.js.
   Todo se maneja en hora de Mendoza (UTC-3, sin horario de verano):
   un turno es un día 'AAAA-MM-DD' + minuto de inicio y de fin dentro de ese día. */
const { normPhone } = require('./importer');

const DAYS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
const DAY_NAME = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const AR_OFFSET = 3 * 3600e3;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/* step 0 = "uno detrás de otro": cada turno empieza cuando termina el anterior (más el margen),
   así un servicio de 40 min no deja huecos de 20. Los demás valores son una grilla fija. */
const STEPS = [0, 10, 15, 20, 30, 40, 45, 60];
const BUFFERS = [0, 5, 10, 15, 20, 30];
const NOTICES = [0, 30, 60, 120, 240, 720, 1440];
const MAX_SERVICES = 20;
const ACTIVE = ['nuevo', 'confirmado'];
const STATUSES = ['nuevo', 'confirmado', 'cancelado', 'no_vino'];

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const cleanText = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/* ---------- fechas (siempre en hora de Mendoza) ---------- */
const todayAR = (nowMs = Date.now()) => new Date(nowMs - AR_OFFSET).toISOString().slice(0, 10);
const nowMinAR = (nowMs = Date.now()) => { const d = new Date(nowMs - AR_OFFSET); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
function validDay(day) {
  if (!DAY_RE.test(String(day || ''))) return false;
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const dayUTC = (day) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (day, n) => new Date(dayUTC(day) + n * 86400e3).toISOString().slice(0, 10);
const weekday = (day) => new Date(dayUTC(day)).getUTCDay();
const diffDays = (a, b) => Math.round((dayUTC(b) - dayUTC(a)) / 86400e3);
/* instante real (ms) de un minuto de un día de Mendoza */
const instant = (day, min) => dayUTC(day) + AR_OFFSET + min * 60000;
const dateLabel = (day) => `${DAY_NAME[weekday(day)]} ${day.slice(8, 10)}/${day.slice(5, 7)}`;

/* ---------- configuración ---------- */
function normalizeRanges(list) {
  return (Array.isArray(list) ? list : [])
    .filter((r) => Array.isArray(r) && HHMM.test(String(r[0])) && HHMM.test(String(r[1])) && toMin(String(r[1])) > toMin(String(r[0])))
    .slice(0, 2)
    .map((r) => [String(r[0]), String(r[1])])
    .sort((a, b) => toMin(a[0]) - toMin(b[0]))
    .filter((r, i, arr) => i === 0 || toMin(r[0]) >= toMin(arr[i - 1][1]));
}

/* Convierte lo que manda el negocio en una configuración segura. Devuelve { ok, errors, data }. */
function normalizeSettings(raw = {}) {
  const errors = {};
  const seen = new Set();
  const services = [];
  for (const s of (Array.isArray(raw.services) ? raw.services : []).slice(0, MAX_SERVICES)) {
    const name = cleanText(s && s.name, 60);
    const minutes = Math.round(Number(s && s.minutes));
    if (!name) continue;
    let id = /^[a-z0-9]{1,12}$/.test(String(s.id || '')) ? String(s.id) : '';
    if (!id || seen.has(id)) { let i = services.length + 1; while (seen.has(`s${i}`)) i++; id = `s${i}`; }
    seen.add(id);
    const price = Math.max(0, Math.min(10000000, Math.round(Number(String(s.price == null ? '' : s.price).replace(/\D/g, '')) || 0)));
    if (!(minutes >= 5 && minutes <= 600)) { errors.services = `Revisá la duración de "${name}" (entre 5 minutos y 10 horas)`; continue; }
    services.push({ id, name, minutes, price });
  }
  const week = {};
  let anyDay = false;
  for (const d of DAYS) {
    week[d] = normalizeRanges(raw.week && raw.week[d]);
    if (week[d].length) anyDay = true;
  }
  const today = todayAR();
  const closed = [...new Set((Array.isArray(raw.closed) ? raw.closed : []).map(String).filter((d) => validDay(d) && d >= addDays(today, -1)))].sort().slice(0, 60);
  /* sin dato (o uno raro) queda la grilla de 30 de siempre; el modo "uno detrás de otro" (0) se elige a propósito */
  const step = raw.step !== undefined && raw.step !== null && raw.step !== '' && STEPS.includes(Number(raw.step)) ? Number(raw.step) : 30;
  const buffer = BUFFERS.includes(Number(raw.buffer)) ? Number(raw.buffer) : 0;
  const minNotice = NOTICES.includes(Number(raw.minNotice)) ? Number(raw.minNotice) : 60;
  const daysAhead = Math.max(1, Math.min(60, Math.round(Number(raw.daysAhead) || 14)));
  const enabled = raw.enabled === true;
  if (enabled && !services.length) errors.services = errors.services || 'Sumá al menos un servicio con su duración';
  if (enabled && !anyDay) errors.week = 'Marcá al menos un día y horario de atención';
  return { ok: Object.keys(errors).length === 0, errors, data: { enabled, services, week, closed, step, buffer, minNotice, daysAhead } };
}

/* Configuración inicial a partir del horario de la ficha (si tiene) */
function defaultSettings(hours) {
  const week = {};
  for (const d of DAYS) {
    const src = hours && hours.mode === 'horario' && hours.days ? normalizeRanges(hours.days[d]) : null;
    week[d] = src || (['lun', 'mar', 'mie', 'jue', 'vie'].includes(d) ? [['09:00', '13:00'], ['16:00', '20:00']] : d === 'sab' ? [['09:00', '13:00']] : []);
  }
  return { enabled: false, services: [], week, closed: [], step: 0, buffer: 0, minNotice: 60, daysAhead: 14 };
}

const isOpen = (s) => !!(s && s.enabled && Array.isArray(s.services) && s.services.length && DAYS.some((d) => s.week && (s.week[d] || []).length));

/* ---------- horarios libres ---------- */
/* Horarios en los que entra un servicio de `minutes` ese día, sin pisar `busy` ([[ini, fin], …] en minutos). */
function freeSlots(settings, day, minutes, busy = [], nowMs = Date.now()) {
  if (!isOpen(settings) || !validDay(day) || !(minutes > 0)) return [];
  const today = todayAR(nowMs);
  const ahead = diffDays(today, day);
  if (ahead < 0 || ahead >= settings.daysAhead) return [];
  if ((settings.closed || []).includes(day)) return [];
  const earliest = nowMs + (settings.minNotice || 0) * 60000;
  const gap = Math.max(0, Number(settings.buffer) || 0);
  /* configuraciones viejas sin `step` siguen con la grilla de 30 que tenían */
  const step = settings.step === undefined || settings.step === null ? 30 : Number(settings.step) || 0;
  /* el margen va entre turnos: el nuevo no puede empezar antes del fin+margen del anterior ni terminar después de inicio−margen del siguiente */
  const free = (t) => !busy.some(([bs, be]) => t < be + gap && t + minutes + gap > bs);
  const out = new Set();
  for (const [o, c] of settings.week[DAYS[weekday(day)]] || []) {
    const O = toMin(o); const C = toMin(c);
    const take = (t) => { if (t >= O && t + minutes <= C && instant(day, t) >= earliest && free(t)) out.add(t); };
    if (step) {
      for (let t = O; t + minutes <= C; t += step) take(t);
    } else {
      /* uno detrás de otro, desde la apertura y desde el final de cada turno tomado;
         también el horario justo anterior a cada turno tomado, para no dejar huecos */
      const anchors = [O, ...busy.map(([, be]) => be + gap).filter((a) => a > O && a < C)];
      for (const a of anchors) for (let t = a; t + minutes <= C; t += minutes + gap) take(t);
      for (const [bs] of busy) take(bs - gap - minutes);
    }
  }
  return [...out].sort((a, b) => a - b).map(toHHMM);
}

/* ¿Se puede tomar ese turno? (lo usa el servidor antes de guardar: nunca se confía en el navegador) */
function slotAllowed(settings, day, start, minutes, busy, nowMs = Date.now()) {
  return HHMM.test(String(start || '')) && freeSlots(settings, day, minutes, busy, nowMs).includes(start);
}

const overlaps = (start, end, busy) => busy.some(([bs, be]) => start < be && end > bs);

/* ---------- datos del cliente ---------- */
function validateClient(b = {}) {
  const errors = {};
  const name = cleanText(b.name, 60);
  const phone = normPhone(b.phone || '');
  const note = cleanText(b.note, 200);
  if (name.length < 2) errors.name = 'Poné tu nombre';
  if (phone.length !== 10) errors.phone = 'Revisá el celular (con característica, ej. 2622 555123)';
  return { ok: !Object.keys(errors).length, errors, data: { name, phone, note } };
}

/* ---------- textos ---------- */
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const waUrl = (phone10, text) => (phone10 && phone10.length === 10 ? `https://wa.me/549${phone10}?text=${encodeURIComponent(text)}` : '');

function confirmText(placeName, b, cancelUrl = '') {
  return `¡Hola ${firstName(b.name)}! Te confirmo tu turno en ${placeName}: ${b.serviceName}, el ${dateLabel(b.day)} a las ${toHHMM(b.startMin)}.`
    + `${cancelUrl ? ` Si no podés venir, avisame o cancelalo acá: ${cancelUrl}` : ' Si no podés venir, avisame.'} ¡Te espero!`;
}
function reminderText(placeName, b, nowMs = Date.now()) {
  const d = diffDays(todayAR(nowMs), b.day);
  const when = d === 0 ? 'hoy' : d === 1 ? 'mañana' : `el ${dateLabel(b.day)}`;
  return `¡Hola ${firstName(b.name)}! Te recuerdo tu turno en ${placeName} ${when} a las ${toHHMM(b.startMin)} (${b.serviceName}). Si no podés venir, avisame así le doy el lugar a otra persona. ¡Gracias!`;
}
function movedText(placeName, b) {
  return `¡Hola ${firstName(b.name)}! Te cuento que tu turno en ${placeName} (${b.serviceName}) quedó para el ${dateLabel(b.day)} a las ${toHHMM(b.startMin)}. Si no te queda bien, avisame y lo vemos.`;
}
function cancelText(placeName, b) {
  return `¡Hola ${firstName(b.name)}! Te aviso que tuvimos que cancelar tu turno en ${placeName} del ${dateLabel(b.day)} a las ${toHHMM(b.startMin)}. Disculpá las molestias. Si querés, te paso otro horario.`;
}

/* ---------- calendario ---------- */
const icsStamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const icsEsc = (s) => String(s || '').replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\r?\n/g, '\\n');
function calendarLinks(b, place, url = '') {
  const start = instant(b.day, b.startMin);
  const end = instant(b.day, b.endMin);
  const title = `Turno: ${b.serviceName} en ${place.name}`;
  const where = [place.address, (place.localities || [])[0], 'Mendoza'].filter(Boolean).join(', ');
  const details = url ? `Para ver o cancelar el turno: ${url}` : '';
  const google = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${icsStamp(start)}/${icsStamp(end)}`
    + `&details=${encodeURIComponent(details)}&location=${encodeURIComponent(where)}`;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WorkUco//Turnos//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${b.id}@workuco.com.ar`, `DTSTAMP:${icsStamp(Date.now())}`, `DTSTART:${icsStamp(start)}`, `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsEsc(title)}`, `LOCATION:${icsEsc(where)}`, `DESCRIPTION:${icsEsc(details)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return { google, ics };
}

module.exports = {
  DAYS, STEPS, BUFFERS, NOTICES, ACTIVE, STATUSES, MAX_SERVICES, toMin, toHHMM, todayAR, nowMinAR, validDay, addDays, weekday, diffDays,
  instant, dateLabel, normalizeSettings, defaultSettings, isOpen, freeSlots, slotAllowed, overlaps, validateClient,
  waUrl, confirmText, reminderText, movedText, cancelText, calendarLinks, firstName,
};
