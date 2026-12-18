/**
 * Genera lib/cvpdf-metrics.js: anchos de letra de Helvetica / Helvetica-Bold (iguales a Arial) y Times para los caracteres
 * de WinAnsi (32–255). Se corre una sola vez en Windows: node tools/make-pdf-metrics.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

/* WinAnsi 128–159 → Unicode (el resto coincide con Latin-1) */
const WIN = { 128: 0x20ac, 130: 0x201a, 131: 0x192, 132: 0x201e, 133: 0x2026, 134: 0x2020, 135: 0x2021, 136: 0x2c6, 137: 0x2030,
  138: 0x160, 139: 0x2039, 140: 0x152, 142: 0x17d, 145: 0x2018, 146: 0x2019, 147: 0x201c, 148: 0x201d, 149: 0x2022, 150: 0x2013,
  151: 0x2014, 152: 0x2dc, 153: 0x2122, 154: 0x161, 155: 0x203a, 156: 0x153, 158: 0x17e, 159: 0x178 };

function widths(file) {
  const b = fs.readFileSync(file);
  const n = b.readUInt16BE(4);
  const t = {};
  for (let i = 0; i < n; i++) { const o = 12 + i * 16; t[b.toString('latin1', o, o + 4)] = b.readUInt32BE(o + 8); }
  const upm = b.readUInt16BE(t.head + 18);
  const nh = b.readUInt16BE(t.hhea + 34);
  const adv = (g) => b.readUInt16BE(t.hmtx + 4 * Math.min(g, nh - 1));
  /* cmap formato 4 (Unicode BMP) */
  const cm = t.cmap; let sub = 0;
  for (let i = 0; i < b.readUInt16BE(cm + 2); i++) {
    const o = cm + 4 + i * 8;
    if (b.readUInt16BE(o) === 3 && b.readUInt16BE(o + 2) === 1) sub = cm + b.readUInt32BE(o + 4);
  }
  const seg = b.readUInt16BE(sub + 6) / 2;
  const ends = sub + 14; const starts = ends + seg * 2 + 2; const deltas = starts + seg * 2; const ranges = deltas + seg * 2;
  function glyph(u) {
    for (let i = 0; i < seg; i++) {
      if (u > b.readUInt16BE(ends + i * 2)) continue;
      const s = b.readUInt16BE(starts + i * 2);
      if (u < s) return 0;
      const ro = b.readUInt16BE(ranges + i * 2);
      const d = b.readInt16BE(deltas + i * 2);
      if (!ro) return (u + d) & 0xffff;
      const g = b.readUInt16BE(ranges + i * 2 + ro + (u - s) * 2);
      return g ? (g + d) & 0xffff : 0;
    }
    return 0;
  }
  const out = [];
  for (let c = 32; c < 256; c++) out.push(Math.round((adv(glyph(WIN[c] || c)) * 1000) / upm));
  return out;
}
const F = 'C:/Windows/Fonts';
const src = `/* Generado por tools/make-pdf-metrics.js: anchos (1/1000 em) de los caracteres WinAnsi 32–255. */
'use strict';
module.exports = {
  regular: ${JSON.stringify(widths(path.join(F, 'arial.ttf')))},
  bold: ${JSON.stringify(widths(path.join(F, 'arialbd.ttf')))},
  /* Times-Roman / Times-Bold (iguales a Times New Roman), para el diseño Elegante */
  times: ${JSON.stringify(widths(path.join(F, 'times.ttf')))},
  timesBold: ${JSON.stringify(widths(path.join(F, 'timesbd.ttf')))},
  /* WinAnsi 128–159 → Unicode */
  win: ${JSON.stringify(WIN)},
};
`;
fs.writeFileSync(path.join(__dirname, '..', 'lib', 'cvpdf-metrics.js'), src);
console.log('listo');
