'use strict';
/* Convocatoria masiva (dominio, sin base ni red): planes, lectura del CSV del equipo, celulares argentinos,
   textos del mensaje y límites de envío. Todo lo que guarda o manda vive en store.js y server.js. */

const PLANS = {
  equipo: { id: 'equipo', name: 'Convocatoria Equipo', price: 15000, maxMembers: 200 },
  cuadrilla: { id: 'cuadrilla', name: 'Convocatoria Cuadrilla', price: 30000, maxMembers: 500 },
};
const DAYS = 30;
const GAP_MS = 10 * 60000; // una convocatoria cada 10 minutos
const MAX_PER_DAY = 3;
const MAX_TITLE = 80;
const MAX_MSG = 1000;
const MAX_NOTE = 140;
const MAX_NAME = 80;
const MAX_ROWS = 2000;

/* celular argentino → '549' + 10 dígitos (formato de wa.me), o '' si no se entiende */
function normPhone(raw) {
  let d = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('9') && d.length >= 11) d = d.slice(1);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 12) {
    for (const a of [2, 3, 4]) if (d.slice(a, a + 2) === '15') { d = d.slice(0, a) + d.slice(a + 2); break; }
  }
  return /^[1-9]\d{9}$/.test(d) ? `549${d}` : '';
}
function normEmail(raw) {
  const e = String(raw == null ? '' : raw).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 160 ? e : '';
}
/* claves con las que se registra una baja (por mail y por celular, normalizados) */
function optKeys({ email, phone } = {}) {
  const out = [];
  const e = normEmail(email); const p = normPhone(phone);
  if (e) out.push(`e:${e}`);
  if (p) out.push(`p:${p}`);
  return out;
}

/* texto plano: sin caracteres de control (salvo salto de línea y tab), sin espacios en los bordes, hasta max */
function cleanText(s, max) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, max);
}

function splitLine(line, sep) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"' && cur.trim() === '') { q = true; cur = ''; } else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
function headerKind(cell) {
  const h = plain(cell);
  if (/^(e-?mail|mail|correo)/.test(h)) return 'email';
  if (/^(celular|cel|telefono|tel|whatsapp|wsp|movil|phone)/.test(h)) return 'phone';
  if (/^(grupo|group|cuadrilla|equipo|sector)/.test(h)) return 'group';
  if (/nombre|^name|apellido|persona/.test(h)) return 'name';
  return null;
}

/**
 * Lee la planilla del equipo (CSV de Excel o Google Sheets): separador `;`, `,` o tab; con o sin encabezado.
 * Devuelve las filas válidas y los errores por número de línea (las líneas vacías no cuentan).
 */
function parseCsv(text) {
  const lines = String(text == null ? '' : text).replace(/^﻿/, '').split(/\r?\n/);
  const rows = []; const errors = [];
  const first = lines.find((l) => l.trim());
  if (!first) return { rows, errors };
  const sep = ['\t', ';', ','].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  let cols = null; let start = 0;
  const firstIdx = lines.indexOf(first);
  const kinds = splitLine(first, sep).map(headerKind);
  if (kinds.some((k) => k)) { cols = kinds; start = firstIdx + 1; }
  const seen = new Map();
  for (let i = start; i < lines.length; i++) {
    const line = i + 1;
    const cells = splitLine(lines[i], sep);
    if (cells.every((c) => !c)) continue;
    if (rows.length + errors.length >= MAX_ROWS) { errors.push({ line, reason: `Se leen hasta ${MAX_ROWS} filas` }); break; }
    let name = ''; let email = ''; let phoneRaw = ''; let group = '';
    if (cols) {
      cells.forEach((c, k) => {
        const kind = cols[k];
        if (kind === 'name') name = name ? `${name} ${c}`.trim() : c;
        else if (kind === 'email') email = email || c;
        else if (kind === 'phone') phoneRaw = phoneRaw || c;
        else if (kind === 'group') group = group || c;
      });
    } else {
      name = cells[0] || '';
      for (const c of cells.slice(1)) {
        if (!c) continue;
        if (c.includes('@') && !email) email = c;
        else if (normPhone(c) && !phoneRaw) phoneRaw = c;
        else if (!group) group = c;
      }
    }
    name = cleanText(name, MAX_NAME);
    const phone = normPhone(phoneRaw);
    email = normEmail(email);
    group = cleanText(group, 40);
    if (!name) { errors.push({ line, reason: 'Falta el nombre' }); continue; }
    if (!phone && !email) { errors.push({ line, reason: phoneRaw ? 'El celular no es válido' : 'Falta el celular o el mail' }); continue; }
    const keys = optKeys({ email, phone });
    const dup = keys.map((k) => seen.get(k)).find(Boolean);
    if (dup) { errors.push({ line, reason: `Repetido (ya está en la línea ${dup})` }); continue; }
    keys.forEach((k) => seen.set(k, line));
    rows.push({ name, email, phone, group });
  }
  return { rows, errors };
}

const dayAR = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
/* ¿puede mandar otra convocatoria ahora? (una cada 10 minutos y hasta 3 por día, en hora argentina) */
function checkSend(sentAtList, now = Date.now()) {
  const list = (sentAtList || []).map(Number).filter(Number.isFinite);
  if (list.some((t) => t > now - GAP_MS)) return { ok: false, error: 'Esperá 10 minutos entre una convocatoria y otra.' };
  const today = dayAR(now);
  if (list.filter((t) => dayAR(t) === today).length >= MAX_PER_DAY) return { ok: false, error: `Podés mandar hasta ${MAX_PER_DAY} por día. Probá mañana.` };
  return { ok: true };
}

/* el mensaje que la empresa manda por WhatsApp, persona por persona */
function waText({ company, title, message, link }) {
  return [
    `*${company}* te convoca a través de WorkUco:`,
    '',
    `*${title}*`,
    message,
    '',
    `Respondé "Voy" o "No puedo" acá: ${link}`,
    '',
    `Si querés que las próximas te lleguen al toque, podés crear tu cuenta gratis en WorkUco con este celular. Si no querés recibir más mensajes de ${company}, tocá "Darme de baja" en ese mismo link.`,
  ].join('\n');
}
const waUrl = (phone, text) => (phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : '');

module.exports = {
  PLANS, DAYS, GAP_MS, MAX_PER_DAY, MAX_TITLE, MAX_MSG, MAX_NOTE,
  normPhone, normEmail, optKeys, cleanText, parseCsv, checkSend, waText, waUrl, dayAR,
};
