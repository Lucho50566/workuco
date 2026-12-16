/**
 * PDF del CV Pro generado en el servidor, sin librerías.
 * Una columna, texto real (seleccionable y legible por sistemas de selección), Helvetica estándar con WinAnsi
 * (tildes, ñ, ¿, ¡), A4, una o dos hojas. Dos diseños: 'clasico' (negro y gris) y 'moderno' (color elegido).
 *   const pdf = cvPdf(cv, { accentHex: '#0a8263' }) → Buffer
 */
'use strict';
const zlib = require('zlib');
const M = require('./cvpdf-metrics');

const W = 595.28; const H = 841.89; // A4 en puntos
const MX = 52; const MTOP = 50; const MBOT = 50;
const UNI2WIN = new Map(Object.entries(M.win).map(([k, v]) => [v, Number(k)]));
const SECTION_TITLES = {
  resumen: 'Perfil', experiencia: 'Experiencia', estudios: 'Estudios', habilidades: 'Habilidades', idiomas: 'Idiomas',
  cursos: 'Cursos y capacitaciones', logros: 'Logros', voluntariado: 'Voluntariado y actividades',
  disponibilidad: 'Disponibilidad', referencias: 'Referencias',
};

/** Unicode → byte WinAnsi (lo que no existe se reemplaza por algo parecido o se quita). */
function winByte(ch) {
  const u = ch.codePointAt(0);
  if (u >= 32 && u < 127) return u;
  if (u >= 160 && u <= 255) return u;
  if (UNI2WIN.has(u)) return UNI2WIN.get(u);
  const simple = { 0x2010: 45, 0x2011: 45, 0x2212: 45, 0x00a0: 32, 0x2032: 39, 0x25cf: 149, 0x25aa: 149 }[u];
  if (simple) return simple;
  const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const b = base.codePointAt(0);
  return b >= 32 && b < 127 && base.length === 1 ? b : null;
}
function toWin(s) {
  const out = [];
  for (const ch of String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ')) { const b = winByte(ch); if (b != null) out.push(b); }
  return out;
}
function widthOf(bytes, bold, size) {
  const t = bold ? M.bold : M.regular;
  let w = 0;
  for (const b of bytes) w += t[b - 32] || 556;
  return (w * size) / 1000;
}
const textW = (s, bold, size) => widthOf(toWin(s), bold, size);
/** Corta un texto en líneas que entran en maxW. */
function wrap(s, bold, size, maxW) {
  const words = String(s || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = []; let cur = '';
  for (const w of words) {
    const tryLine = cur ? `${cur} ${w}` : w;
    if (textW(tryLine, bold, size) <= maxW || !cur) {
      /* palabra sola más larga que la línea: se corta */
      if (!cur && textW(w, bold, size) > maxW) {
        let piece = '';
        for (const ch of w) { if (textW(piece + ch, bold, size) > maxW) { lines.push(piece); piece = ''; } piece += ch; }
        cur = piece;
      } else cur = tryLine;
    } else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function rgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0x0a8263;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => (x / 255).toFixed(3)).join(' ');
}
const hex = (bytes) => `<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}>`;

function cvPdf(cv, { accentHex = '#0a8263' } = {}) {
  const modern = cv.design === 'moderno';
  const ACC = modern ? rgb(accentHex) : '0.10 0.10 0.10';
  const INK = '0.11 0.11 0.11'; const SOFT = '0.36 0.36 0.36'; const RULE = modern ? rgb(accentHex) : '0.70 0.70 0.70';
  const pages = [[]];
  let y = H - MTOP;
  const maxW = W - MX * 2;
  const out = () => pages[pages.length - 1];
  function newPage() { pages.push([]); y = H - MTOP; }
  function need(h) { if (y - h < MBOT) newPage(); }
  function text(s, x, yy, { bold = false, size = 10, color = INK } = {}) {
    const b = toWin(s);
    if (!b.length) return;
    out().push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg ${x.toFixed(2)} ${yy.toFixed(2)} Td ${hex(b)} Tj ET`);
  }
  function rule(yy, color = RULE, wdt = 0.6) { out().push(`${color} RG ${wdt} w ${MX} ${yy.toFixed(2)} m ${(W - MX).toFixed(2)} ${yy.toFixed(2)} l S`); }
  function para(s, { bold = false, size = 10, color = INK, indent = 0, lead = 1.38, gap = 0 } = {}) {
    const lines = wrap(s, bold, size, maxW - indent);
    for (const l of lines) { need(size * lead); y -= size * lead; text(l, MX + indent, y, { bold, size, color }); }
    y -= gap;
  }
  function bullets(list, size = 10) {
    for (const item of list) {
      const lines = wrap(item, false, size, maxW - 14);
      lines.forEach((l, i) => {
        need(size * 1.38); y -= size * 1.38;
        if (i === 0) text('•', MX + 3, y, { size, color: modern ? ACC : SOFT });
        text(l, MX + 14, y, { size });
      });
      y -= 1.5;
    }
  }
  function heading(title) {
    need(50); // que un título nunca quede solo al pie de la hoja
    y -= 25;
    text(title.toUpperCase(), MX, y, { bold: true, size: 10.5, color: ACC });
    y -= 5; rule(y); y -= 2;
  }
  function itemTop(left, right, sub) {
    need(sub ? 34 : 20);
    y -= 18;
    const rw = right ? textW(right, false, 9.5) : 0;
    const lines = wrap(left, true, 10.5, maxW - (rw ? rw + 12 : 0));
    text(lines[0] || '', MX, y, { bold: true, size: 10.5 });
    if (right) text(right, W - MX - rw, y, { size: 9.5, color: SOFT });
    for (const l of lines.slice(1)) { y -= 13; text(l, MX, y, { bold: true, size: 10.5 }); }
    if (sub) { y -= 13; text(sub, MX, y, { size: 10, color: SOFT }); }
    y -= 3;
  }

  /* encabezado */
  y -= 22;
  for (const [i, l] of wrap(cv.name || 'Tu nombre', true, 22, maxW).entries()) { if (i) y -= 25; text(l, MX, y, { bold: true, size: 22, color: modern ? ACC : INK }); }
  if (cv.headline) { y -= 4; para(cv.headline, { size: 12, color: INK, lead: 1.35 }); }
  const c = cv.contact || {};
  const contact = [c.phone, c.email, c.locality, c.extra].filter(Boolean).join('   ·   ');
  if (contact) { y -= 2; para(contact, { size: 9.5, color: SOFT }); }
  y -= 6; rule(y, modern ? RULE : '0.15 0.15 0.15', modern ? 1.6 : 0.9);

  for (const s of cv.sections || []) {
    switch (s) {
      case 'resumen': if (cv.summary) { heading(SECTION_TITLES[s]); y -= 2; para(cv.summary, { size: 10.2 }); } break;
      case 'experiencia':
        if ((cv.experience || []).length) {
          heading(SECTION_TITLES[s]);
          for (const e of cv.experience) {
            itemTop(e.role || e.company, [e.from, e.to].filter(Boolean).join(' – '), e.role && e.company ? e.company : '');
            bullets(e.bullets || []);
          }
        }
        break;
      case 'estudios':
        if ((cv.education || []).length) {
          heading(SECTION_TITLES[s]);
          for (const e of cv.education) itemTop(e.title || e.institution, e.year, e.title ? e.institution : '');
        }
        break;
      case 'habilidades': if ((cv.skills || []).length) { heading(SECTION_TITLES[s]); y -= 2; para(cv.skills.join('  ·  '), { size: 10 }); } break;
      case 'idiomas': if ((cv.languages || []).length) { heading(SECTION_TITLES[s]); y -= 2; para(cv.languages.map((l) => (l.level ? `${l.name}: ${l.level}` : l.name)).join('  ·  ')); } break;
      case 'cursos': if ((cv.courses || []).length) { heading(SECTION_TITLES[s]); y -= 3; bullets(cv.courses); } break;
      case 'logros': if ((cv.achievements || []).length) { heading(SECTION_TITLES[s]); y -= 3; bullets(cv.achievements); } break;
      case 'voluntariado': if ((cv.volunteering || []).length) { heading(SECTION_TITLES[s]); y -= 3; bullets(cv.volunteering); } break;
      case 'disponibilidad': if (cv.availability) { heading(SECTION_TITLES[s]); y -= 2; para(cv.availability); } break;
      case 'referencias': if (cv.references) { heading(SECTION_TITLES[s]); y -= 2; para(cv.references); } break;
      default:
    }
  }

  /* armado del archivo */
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null); const pagesId = add(null);
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  pages.forEach((ops, i) => {
    if (pages.length > 1) ops.push(`BT /F1 8 Tf ${SOFT} rg ${(W - MX - 40).toFixed(2)} 26 Td ${hex(toWin(`${i + 1} / ${pages.length}`))} Tj ET`);
    const stream = zlib.deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
    const content = add(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n${stream.toString('latin1')}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
  });
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R /Lang (es-AR) >>`;
  const info = add(`<< /Title ${hex([0xfe, 0xff, ...Buffer.from(`﻿${cv.name || 'CV'} - CV`.slice(1), 'utf16le').swap16()])} /Producer (WorkUco) >>`);
  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(body, 'latin1')); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

module.exports = { cvPdf, wrap, toWin, textW };
