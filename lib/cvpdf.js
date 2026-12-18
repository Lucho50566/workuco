/**
 * PDF del CV Pro generado en el servidor, sin librerías.
 * Texto real (seleccionable), fuentes estándar (Helvetica o Times) con WinAnsi (tildes, ñ, ¿, ¡), A4, una o dos hojas.
 *
 * Diseños:
 *   Sobrios (una columna, lo mejor para sistemas de selección): 'clasico', 'moderno'.
 *   Con diseño (más lindos para imprimir o mandar por WhatsApp): 'banda', 'lateral', 'elegante', 'creativo', 'suave'.
 * En todos, el texto se escribe en orden de lectura (en 'lateral', primero la columna principal).
 *   const pdf = cvPdf(cv, { accentHex: '#0a8263' }) → Buffer
 */
'use strict';
const zlib = require('zlib');
const M = require('./cvpdf-metrics');

const W = 595.28; const H = 841.89; // A4 en puntos
const UNI2WIN = new Map(Object.entries(M.win).map(([k, v]) => [v, Number(k)]));
const SECTION_TITLES = {
  resumen: 'Perfil', experiencia: 'Experiencia', estudios: 'Estudios', habilidades: 'Habilidades', idiomas: 'Idiomas',
  cursos: 'Cursos y capacitaciones', logros: 'Logros', voluntariado: 'Voluntariado y actividades',
  disponibilidad: 'Disponibilidad', referencias: 'Referencias',
};
/* en 'lateral', estas van en la columna de color */
const SIDE_SECTIONS = ['habilidades', 'idiomas', 'cursos', 'disponibilidad', 'referencias'];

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
const TABLES = { F1: M.regular, F2: M.bold, F3: M.times, F4: M.timesBold };
function widthOf(bytes, font, size, spacing = 0) {
  const t = TABLES[font];
  let w = 0;
  for (const b of bytes) w += t[b - 32] || 556;
  return (w * size) / 1000 + spacing * bytes.length;
}
const textW = (s, font, size, spacing = 0) => widthOf(toWin(s), font, size, spacing);
/** Corta un texto en líneas que entran en maxW. */
function wrap(s, font, size, maxW) {
  const words = String(s || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = []; let cur = '';
  for (const w of words) {
    const tryLine = cur ? `${cur} ${w}` : w;
    if (textW(tryLine, font, size) <= maxW || !cur) {
      if (!cur && textW(w, font, size) > maxW) {
        let piece = '';
        for (const ch of w) { if (textW(piece + ch, font, size) > maxW) { lines.push(piece); piece = ''; } piece += ch; }
        cur = piece;
      } else cur = tryLine;
    } else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0x0a8263;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
}
const rgbStr = (c) => c.map((x) => x.toFixed(3)).join(' ');
/** mezcla el color con blanco (t = 0 → color, 1 → blanco) */
const tint = (c, t) => c.map((x) => x + (1 - x) * t);
const hex = (bytes) => `<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}>`;
const initials = (name) => String(name || '').replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
/* foto de la persona: sólo JPEG en color (va tal cual al PDF, con DCTDecode). Devuelve el tamaño o null. */
function jpegInfo(b) {
  try { return jpegScan(b); } catch (_) { return null; } /* un archivo roto nunca rompe el pedido */
}
function jpegScan(b) {
  if (!Buffer.isBuffer(b) || b.length < 24 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const info = { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5), comps: b[i + 9] };
      return info.width && info.height && info.width <= 2000 && info.height <= 2000 && info.comps === 3 ? info : null;
    }
    i += 2 + len;
  }
  return null;
}
const circlePath = (cx, cy, r) => { const k = 0.5523 * r; return `${cx} ${cy + r} m ${cx + k} ${cy + r} ${cx + r} ${cy + k} ${cx + r} ${cy} c ${cx + r} ${cy - k} ${cx + k} ${cy - r} ${cx} ${cy - r} c ${cx - k} ${cy - r} ${cx - r} ${cy - k} ${cx - r} ${cy} c ${cx - r} ${cy + k} ${cx - k} ${cy + r} ${cx} ${cy + r} c`; };

/* ---------- temas ---------- */
function theme(design, accent) {
  const A = rgbStr(accent);
  const INK = '0.11 0.11 0.11'; const SOFT = '0.36 0.36 0.36'; const WHITE = '1 1 1';
  const base = {
    reg: 'F1', bold: 'F2', ink: INK, soft: SOFT, nameColor: INK, headColor: INK, ruleColor: '0.70 0.70 0.70', ruleW: 0.6,
    bulletColor: SOFT, mx: 52, top: 50, bottom: 50, nameSize: 22, headingStyle: 'rule', headerStyle: 'plain', skills: 'inline',
    headerRule: ['0.15 0.15 0.15', 0.9], layout: 'single', titleCase: 'upper', spacing: 0,
  };
  switch (design) {
    case 'moderno': return { ...base, nameColor: A, headColor: A, ruleColor: A, bulletColor: A, headerRule: [A, 1.6] };
    case 'banda': return { ...base, headerStyle: 'band', headingStyle: 'pill', bulletColor: A, headColor: WHITE, nameSize: 24, A, accent, top: 0 };
    case 'lateral': return { ...base, layout: 'lateral', headerStyle: 'none', headColor: A, ruleColor: A, bulletColor: A, nameColor: INK, nameSize: 24, A, accent, mx: 210 };
    case 'elegante': return { ...base, reg: 'F3', bold: 'F4', headerStyle: 'center', headingStyle: 'center', nameColor: INK, headColor: A, ruleColor: A,
      bulletColor: A, nameSize: 26, spacing: 1.2, A, accent, mx: 62 };
    case 'creativo': return { ...base, headerStyle: 'creative', headingStyle: 'square', headColor: INK, bulletColor: A, nameSize: 30, skills: 'chips', A, accent, mx: 66 };
    case 'suave': return { ...base, headerStyle: 'soft', headingStyle: 'short', headColor: A, bulletColor: A, skills: 'chips', A, accent, top: 0 };
    default: return base;
  }
}

function cvPdf(cv, { accentHex = '#0a8263', photo = null } = {}) {
  const pic = photo ? jpegInfo(photo) : null;
  const accent = hexRgb(accentHex);
  const T = theme(cv.design, accent);
  const pages = [];
  const page = (i) => { while (pages.length <= i) pages.push({ bg: [], main: [], side: [] }); return pages[i]; };

  /* una "columna" que escribe hacia abajo y pasa de hoja cuando no entra */
  function column({ x, w, layer, top = 50, firstTop = top }) {
    const col = { x, w, layer, p: 0, y: H - firstTop };
    col.ops = () => page(col.p)[layer];
    col.need = (h) => { if (col.y - h < T.bottom) { col.p += 1; page(col.p); col.y = H - Math.max(top, 50); } };
    col.text = (s, xx, yy, { font = T.reg, size = 10, color = T.ink, spacing = 0 } = {}) => {
      const b = toWin(s);
      if (!b.length) return;
      col.ops().push(`BT /${font} ${size} Tf ${spacing} Tc ${color} rg ${xx.toFixed(2)} ${yy.toFixed(2)} Td ${hex(b)} Tj ET`);
    };
    col.rect = (xx, yy, ww, hh, color) => col.ops().push(`${color} rg ${xx.toFixed(2)} ${yy.toFixed(2)} ${ww.toFixed(2)} ${hh.toFixed(2)} re f`);
    col.line = (x1, y1, x2, y2, color, lw) => col.ops().push(`${color} RG ${lw} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
    col.para = (s, { font = T.reg, size = 10, color = T.ink, lead = 1.38, align = 'left' } = {}) => {
      for (const l of wrap(s, font, size, col.w)) {
        col.need(size * lead); col.y -= size * lead;
        const xx = align === 'center' ? col.x + (col.w - textW(l, font, size)) / 2 : col.x;
        col.text(l, xx, col.y, { font, size, color });
      }
    };
    col.bullets = (list, size = 10, color = T.ink) => {
      for (const item of list) {
        wrap(item, T.reg, size, col.w - 14).forEach((l, i) => {
          col.need(size * 1.38); col.y -= size * 1.38;
          if (i === 0) col.text('•', col.x + 3, col.y, { size, color: T.bulletColor === T.ink ? T.soft : (layer === 'side' ? color : T.bulletColor) });
          col.text(l, col.x + 14, col.y, { size, color });
        });
        col.y -= 1.5;
      }
    };
    return col;
  }

  /* títulos de sección según el diseño */
  function heading(col, title, { side = false } = {}) {
    col.need(50);
    col.y -= 25;
    const up = title.toUpperCase();
    if (side) {
      col.text(up, col.x, col.y, { font: T.bold, size: 9.5, color: '1 1 1', spacing: 0.6 });
      col.y -= 5; col.line(col.x, col.y, col.x + col.w, col.y, rgbStr(tint(accent, 0.55)), 0.6); col.y -= 2;
      return;
    }
    switch (T.headingStyle) {
      case 'pill': {
        const tw = textW(up, T.bold, 9.5, 0.6);
        col.rect(col.x, col.y - 4.5, tw + 16, 16, T.A);
        col.text(up, col.x + 8, col.y, { font: T.bold, size: 9.5, color: '1 1 1', spacing: 0.6 });
        col.y -= 8;
        return;
      }
      case 'center': {
        const tw = textW(up, T.bold, 10.5, T.spacing);
        const cx = col.x + col.w / 2;
        col.text(up, cx - tw / 2, col.y, { font: T.bold, size: 10.5, color: T.headColor, spacing: T.spacing });
        col.line(col.x, col.y + 3.5, cx - tw / 2 - 12, col.y + 3.5, T.ruleColor, 0.5);
        col.line(cx + tw / 2 + 12, col.y + 3.5, col.x + col.w, col.y + 3.5, T.ruleColor, 0.5);
        col.y -= 6;
        return;
      }
      case 'square':
        col.rect(col.x, col.y - 0.5, 8, 8, T.A);
        col.text(title, col.x + 15, col.y, { font: T.bold, size: 13, color: T.ink });
        col.y -= 6;
        return;
      case 'short':
        col.text(up, col.x, col.y, { font: T.bold, size: 10.5, color: T.headColor, spacing: 0.4 });
        col.y -= 6; col.rect(col.x, col.y - 1.2, 28, 2.4, T.A); col.y -= 3;
        return;
      default:
        col.text(up, col.x, col.y, { font: T.bold, size: 10.5, color: T.headColor });
        col.y -= 5; col.line(col.x, col.y, col.x + col.w, col.y, T.ruleColor, T.ruleW); col.y -= 2;
    }
  }
  function itemTop(col, left, right, sub) {
    col.need(sub ? 34 : 20);
    col.y -= 18;
    const rw = right ? textW(right, T.reg, 9.5) : 0;
    const lines = wrap(left, T.bold, 10.5, col.w - (rw ? rw + 12 : 0));
    col.text(lines[0] || '', col.x, col.y, { font: T.bold, size: 10.5 });
    if (right) col.text(right, col.x + col.w - rw, col.y, { size: 9.5, color: T.design === 'creativo' ? T.A : T.soft });
    for (const l of lines.slice(1)) { col.y -= 13; col.text(l, col.x, col.y, { font: T.bold, size: 10.5 }); }
    if (sub) { col.y -= 13; col.text(sub, col.x, col.y, { size: 10, color: T.layout === 'lateral' || T.headerStyle === 'creative' ? T.A : T.soft }); }
    col.y -= 3;
  }
  /* habilidades como "chips" (rectángulos de color suave) */
  function chips(col, list) {
    const size = 9.5; const padX = 7; const hh = 16; const gap = 5;
    let x = col.x;
    col.need(hh + 8); col.y -= hh + 4;
    for (const s of list) {
      const w = textW(s, T.reg, size) + padX * 2;
      if (x + w > col.x + col.w && x > col.x) { x = col.x; col.need(hh + gap); col.y -= hh + gap; }
      col.rect(x, col.y - 4, w, hh, rgbStr(tint(accent, 0.86)));
      col.text(s, x + padX, col.y + 0.5, { size, color: T.ink });
      x += w + gap;
    }
  }

  function section(col, s, { side = false } = {}) {
    const color = side ? '1 1 1' : T.ink;
    const sideList = (list) => { col.y -= 3; for (const it of list) col.para(`• ${it}`, { size: 9.5, color, lead: 1.4 }); };
    switch (s) {
      case 'resumen': if (cv.summary) { heading(col, SECTION_TITLES[s]); col.y -= 2; col.para(cv.summary, { size: 10.2 }); } break;
      case 'experiencia':
        if ((cv.experience || []).length) {
          heading(col, SECTION_TITLES[s]);
          for (const e of cv.experience) {
            itemTop(col, e.role || e.company, [e.from, e.to].filter(Boolean).join(' – '), e.role && e.company ? e.company : '');
            col.bullets(e.bullets || []);
          }
        }
        break;
      case 'estudios':
        if ((cv.education || []).length) {
          heading(col, SECTION_TITLES[s]);
          for (const e of cv.education) itemTop(col, e.title || e.institution, e.year, e.title ? e.institution : '');
        }
        break;
      case 'habilidades':
        if ((cv.skills || []).length) {
          heading(col, SECTION_TITLES[s], { side });
          if (side) sideList(cv.skills);
          else if (T.skills === 'chips') chips(col, cv.skills);
          else { col.y -= 2; col.para(cv.skills.join('  ·  ')); }
        }
        break;
      case 'idiomas':
        if ((cv.languages || []).length) {
          heading(col, SECTION_TITLES[s], { side });
          const ls = cv.languages.map((l) => (l.level ? `${l.name}: ${l.level}` : l.name));
          if (side) sideList(ls); else { col.y -= 2; col.para(ls.join('  ·  ')); }
        }
        break;
      case 'cursos': if ((cv.courses || []).length) { heading(col, side ? 'Cursos' : SECTION_TITLES[s], { side }); if (side) sideList(cv.courses); else { col.y -= 3; col.bullets(cv.courses); } } break;
      case 'logros': if ((cv.achievements || []).length) { heading(col, SECTION_TITLES[s]); col.y -= 3; col.bullets(cv.achievements); } break;
      case 'voluntariado': if ((cv.volunteering || []).length) { heading(col, SECTION_TITLES[s]); col.y -= 3; col.bullets(cv.volunteering); } break;
      case 'disponibilidad': if (cv.availability) { heading(col, SECTION_TITLES[s], { side }); col.y -= 2; col.para(cv.availability, { size: side ? 9.5 : 10, color }); } break;
      case 'referencias': if (cv.references) { heading(col, SECTION_TITLES[s], { side }); col.y -= 2; col.para(cv.references, { size: side ? 9.5 : 10, color }); } break;
      default:
    }
  }

  const c = cv.contact || {};
  const contactList = [c.phone, c.email, c.locality, c.extra].filter(Boolean);
  const contact = contactList.join('   ·   ');
  const name = cv.name || 'Tu nombre';
  T.design = cv.design;
  /* la foto, recortada en círculo y con un borde; sin foto, cada diseño queda como siempre (iniciales o nada) */
  const drawPhoto = (col, cx, cy, r, ring = '1 1 1') => {
    const min = Math.min(pic.width, pic.height); const dw = (2 * r * pic.width) / min; const dh = (2 * r * pic.height) / min;
    col.ops().push(`${ring} rg ${circlePath(cx, cy, r + 2)} f`);
    col.ops().push(`q ${circlePath(cx, cy, r)} W n ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${(cx - dw / 2).toFixed(2)} ${(cy - dh / 2).toFixed(2)} cm /Im1 Do Q`);
  };

  /* ---------- encabezado + cuerpo según el diseño ---------- */
  if (T.layout === 'lateral') {
    const SW = 172; // ancho de la columna de color
    const main = column({ x: SW + 30, w: W - SW - 30 - 40, layer: 'main', top: 48, firstTop: 48 });
    const side = column({ x: 24, w: SW - 46, layer: 'side', top: 48, firstTop: 48 });
    /* nombre y puesto arriba de la columna principal */
    main.y -= 24;
    for (const [i, l] of wrap(name, T.bold, T.nameSize, main.w).entries()) { if (i) main.y -= T.nameSize + 3; main.text(l, main.x, main.y, { font: T.bold, size: T.nameSize, color: T.ink }); }
    if (cv.headline) { main.y -= 6; main.para(cv.headline, { size: 12, color: T.A, lead: 1.3 }); }
    main.y -= 8; main.rect(main.x, main.y, 40, 3, T.A);
    for (const s of (cv.sections || []).filter((x) => !SIDE_SECTIONS.includes(x))) section(main, s);
    /* columna de color: iniciales, contacto y lo corto */
    const ini = initials(name);
    const cx = 24 + (SW - 46) / 2; const cy = H - 96; const r = 34;
    const k = 0.5523 * r;
    if (pic) drawPhoto(side, cx, cy, r);
    else {
      side.ops().push(`1 1 1 rg ${cx} ${cy + r} m ${cx + k} ${cy + r} ${cx + r} ${cy + k} ${cx + r} ${cy} c ${cx + r} ${cy - k} ${cx + k} ${cy - r} ${cx} ${cy - r} c ${cx - k} ${cy - r} ${cx - r} ${cy - k} ${cx - r} ${cy} c ${cx - r} ${cy + k} ${cx - k} ${cy + r} ${cx} ${cy + r} c f`);
      if (ini) side.text(ini, cx - textW(ini, T.bold, 22) / 2, cy - 8, { font: T.bold, size: 22, color: T.A });
    }
    side.y = cy - r - 6;
    if (contactList.length) {
      heading(side, 'Contacto', { side: true });
      side.y -= 2;
      for (const it of contactList) { side.para(it, { size: 9.2, color: '1 1 1', lead: 1.35 }); side.y -= 3; }
    }
    for (const s of (cv.sections || []).filter((x) => SIDE_SECTIONS.includes(x))) section(side, s, { side: true });
    const n = pages.length;
    for (let i = 0; i < n; i++) page(i).bg.push(`${T.A} rg 0 0 ${SW} ${H} re f`);
  } else {
    const mx = T.mx;
    const main = column({ x: mx, w: W - mx * 2, layer: 'main', top: 50, firstTop: T.top || 50 });
    const hs = T.headerStyle;
    if (hs === 'band') {
      const pw = pic ? 92 : 0;
      const lines = wrap(name, T.bold, T.nameSize, main.w - pw);
      const hh = Math.max(pic ? 112 : 0, 58 + lines.length * (T.nameSize + 4) + (cv.headline ? 18 : 0) + (contact ? 16 : 0));
      main.rect(0, H - hh, W, hh, T.A);
      if (pic) drawPhoto(main, W - mx - 38, H - hh / 2, 38);
      main.y = H - 30;
      lines.forEach((l) => { main.y -= T.nameSize + 2; main.text(l, mx, main.y, { font: T.bold, size: T.nameSize, color: '1 1 1' }); });
      if (cv.headline) { main.y -= 18; main.text(cv.headline, mx, main.y, { size: 12.5, color: '1 1 1' }); }
      if (contact) { main.y -= 18; for (const l of wrap(contact, T.reg, 9.5, main.w - pw)) { main.text(l, mx, main.y, { size: 9.5, color: rgbStr(tint(accent, 0.75)) }); main.y -= 12; } }
      main.y = H - hh - 8;
    } else if (hs === 'soft') {
      const ini = initials(name);
      const lines = wrap(name, T.bold, T.nameSize, main.w - 80);
      const hh = 62 + lines.length * (T.nameSize + 4) + (cv.headline ? 16 : 0) + (contact ? 16 : 0);
      main.rect(0, H - hh, W, hh, rgbStr(tint(accent, 0.9)));
      const cx = mx + 26; const cy = H - hh / 2; const r = 26; const k = 0.5523 * r;
      if (pic) drawPhoto(main, cx, cy, r, T.A);
      else {
        main.ops().push(`${T.A} rg ${cx} ${cy + r} m ${cx + k} ${cy + r} ${cx + r} ${cy + k} ${cx + r} ${cy} c ${cx + r} ${cy - k} ${cx + k} ${cy - r} ${cx} ${cy - r} c ${cx - k} ${cy - r} ${cx - r} ${cy - k} ${cx - r} ${cy} c ${cx - r} ${cy + k} ${cx - k} ${cy + r} ${cx} ${cy + r} c f`);
        if (ini) main.text(ini, cx - textW(ini, T.bold, 18) / 2, cy - 6.5, { font: T.bold, size: 18, color: '1 1 1' });
      }
      const tx = mx + 68;
      main.y = H - 32;
      lines.forEach((l) => { main.y -= T.nameSize + 2; main.text(l, tx, main.y, { font: T.bold, size: T.nameSize, color: T.ink }); });
      if (cv.headline) { main.y -= 17; main.text(cv.headline, tx, main.y, { size: 12, color: T.A }); }
      if (contact) { main.y -= 16; for (const l of wrap(contact, T.reg, 9.2, main.w - 68)) { main.text(l, tx, main.y, { size: 9.2, color: T.soft }); main.y -= 12; } }
      main.y = H - hh - 6;
    } else if (hs === 'center') {
      if (pic) { drawPhoto(main, W / 2, main.y - 38, 36, T.A); main.y -= 80; }
      main.y -= 26;
      const up = name.toUpperCase();
      for (const l of wrap(up, T.bold, T.nameSize, main.w)) {
        const tw = textW(l, T.bold, T.nameSize, 2);
        main.text(l, main.x + (main.w - tw) / 2, main.y, { font: T.bold, size: T.nameSize, color: T.ink, spacing: 2 });
        main.y -= T.nameSize + 2;
      }
      if (cv.headline) { main.y += 6; main.para(cv.headline, { size: 12.5, color: T.A, align: 'center', font: 'F3' }); }
      if (contact) { main.y -= 2; main.para(contact, { size: 9.5, color: T.soft, align: 'center' }); }
      main.y -= 8; main.line(main.x, main.y, main.x + main.w, main.y, T.A, 0.8); main.y -= 2.5; main.line(main.x, main.y, main.x + main.w, main.y, T.A, 0.3);
    } else if (hs === 'creative') {
      const fullW = main.w; const y0 = main.y;
      if (pic) { main.w -= 96; drawPhoto(main, main.x + fullW - 40, y0 - 44, 40, T.A); }
      main.y -= 28;
      const parts = name.split(/\s+/);
      const first = parts.shift() || ''; const rest = parts.join(' ');
      main.text(first, main.x, main.y, { font: T.bold, size: T.nameSize, color: T.A });
      if (rest) {
        const fw = textW(`${first} `, T.bold, T.nameSize);
        if (fw + textW(rest, T.bold, T.nameSize) <= main.w) main.text(rest, main.x + fw, main.y, { font: T.bold, size: T.nameSize, color: T.ink });
        else { main.y -= T.nameSize + 2; for (const l of wrap(rest, T.bold, T.nameSize, main.w)) { main.text(l, main.x, main.y, { font: T.bold, size: T.nameSize, color: T.ink }); main.y -= T.nameSize + 2; } main.y += T.nameSize + 2; }
      }
      if (cv.headline) { main.y -= 6; main.para(cv.headline, { size: 13, color: T.ink, lead: 1.35 }); }
      main.y -= 11; main.rect(main.x, main.y, 52, 4, T.A);
      if (contact) { main.y -= 4; main.para(contact, { size: 9.5, color: T.soft }); }
      if (pic) { main.w = fullW; main.y = Math.min(main.y, y0 - 92); }
    } else {
      const fullW = main.w; const y0 = main.y;
      if (pic) { main.w -= 90; drawPhoto(main, main.x + fullW - 37, y0 - 40, 37, '0.82 0.82 0.82'); }
      main.y -= 22;
      for (const [i, l] of wrap(name, T.bold, T.nameSize, main.w).entries()) { if (i) main.y -= T.nameSize + 3; main.text(l, main.x, main.y, { font: T.bold, size: T.nameSize, color: T.nameColor }); }
      if (cv.headline) { main.y -= 4; main.para(cv.headline, { size: 12, lead: 1.35 }); }
      if (contact) { main.y -= 2; main.para(contact, { size: 9.5, color: T.soft }); }
      if (pic) { main.w = fullW; main.y = Math.min(main.y, y0 - 82); }
      main.y -= 6; main.line(main.x, main.y, main.x + main.w, main.y, T.headerRule[0], T.headerRule[1]);
    }
    for (const s of cv.sections || []) section(main, s);
    if (hs === 'creative') for (let i = 0; i < pages.length; i++) page(i).bg.push(`${T.A} rg 0 0 18 ${H} re f`);
  }

  /* ---------- armado del archivo ---------- */
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null); const pagesId = add(null);
  const fonts = [['F1', 'Helvetica'], ['F2', 'Helvetica-Bold'], ['F3', 'Times-Roman'], ['F4', 'Times-Bold']]
    .map(([k, f]) => [k, add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`)]);
  const fontRes = fonts.map(([k, id]) => `/${k} ${id} 0 R`).join(' ');
  const xobj = pic ? ` /XObject << /Im1 ${add(`<< /Type /XObject /Subtype /Image /Width ${pic.width} /Height ${pic.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${photo.length} >>\nstream\n${photo.toString('latin1')}\nendstream`)} 0 R >>` : '';
  const kids = [];
  pages.forEach((pg, i) => {
    const ops = [...pg.bg, ...pg.main, ...pg.side];
    if (pages.length > 1) ops.push(`BT /F1 8 Tf 0.45 0.45 0.45 rg ${(W - 92).toFixed(2)} 26 Td ${hex(toWin(`${i + 1} / ${pages.length}`))} Tj ET`);
    const stream = zlib.deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
    const content = add(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n${stream.toString('latin1')}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << ${fontRes} >>${xobj} >> /Contents ${content} 0 R >>`));
  });
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R /Lang (es-AR) >>`;
  const info = add(`<< /Title ${hex([0xfe, 0xff, ...Buffer.from(`${cv.name || 'CV'} - CV`, 'utf16le').swap16()])} /Producer (WorkUco) >>`);
  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(body, 'latin1')); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

module.exports = { cvPdf, wrap, toWin, textW, SIDE_SECTIONS, initials, jpegInfo };
