// Catalogue intégré : vêtements et perruques dessinés en SVG (originaux, sans droit d'auteur).
// Les images sont en niveaux de gris « nuancés » : le shader les teinte à la volée.
import * as THREE from 'three';
import { mulberry32, canvasFrom } from './util.js';

const R = (n, d = 1) => (+n).toFixed(d);

// ───────────────────────── Vêtements (viewBox 400×500) ─────────────────────────
const gDefs = (extra = '') => `<defs>
<linearGradient id="gv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1f1f5"/><stop offset="1" stop-color="#b4b4c0"/></linearGradient>
<linearGradient id="gh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".26"/><stop offset=".2" stop-color="#000" stop-opacity="0"/><stop offset=".8" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".28"/></linearGradient>
${extra}</defs>`;

const folds = (xs, y0, y1, o = 0.09) =>
  xs
    .map(
      (x, i) =>
        `<path d="M${x} ${y0} Q${x + (i % 2 ? 14 : -14)} ${(y0 + y1) / 2} ${x + (i % 2 ? -6 : 6)} ${y1}" stroke="#000" stroke-opacity="${o}" stroke-width="3" fill="none" stroke-linecap="round"/>`
    )
    .join('');

function garmentSvg(path, { fill = 'url(#gv)', extraDefs = '', deco = '' } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500" width="800" height="1000">${gDefs(extraDefs)}
<path d="${path}" fill="${fill}"/>
<path d="${path}" fill="url(#gh)"/>
${deco}
<path d="${path}" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="2.4" stroke-linejoin="round"/>
</svg>`;
}

const P_TEE = 'M158 44 Q200 80 242 44 L300 68 L382 148 L336 190 L302 160 L302 432 Q200 446 98 432 L98 160 L64 190 L18 148 L100 68 Z';
const P_SHIRT = 'M150 40 L200 66 L250 40 L300 66 L366 124 L380 372 L334 378 L312 206 L304 190 L304 446 Q200 460 96 446 L96 190 L88 206 L66 378 L20 372 L34 124 L100 66 Z';
const P_DRESS = 'M158 50 Q200 92 242 50 L272 58 L276 112 Q264 152 262 192 L254 248 Q336 380 394 480 Q200 500 6 480 Q64 380 146 248 L138 192 Q136 152 124 112 L128 58 Z';

const tee = garmentSvg(P_TEE, {
  deco:
    `<path d="M158 44 Q200 80 242 44" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="9" stroke-linecap="round"/>` +
    `<path d="M158 44 Q200 80 242 44" fill="none" stroke="#000" stroke-opacity=".12" stroke-width="2"/>` +
    folds([150, 210, 262], 200, 420) +
    `<path d="M98 160 Q80 175 64 190 M302 160 Q320 175 336 190" stroke="#000" stroke-opacity=".12" stroke-width="3" fill="none"/>` +
    `<path d="M104 430 Q200 442 296 430" stroke="#000" stroke-opacity=".1" stroke-width="5" fill="none"/>`,
});

const shirt = garmentSvg(P_SHIRT, {
  deco:
    `<path d="M150 40 L200 98 L250 40 L228 36 L200 62 L172 36 Z" fill="#fff" fill-opacity=".85" stroke="#000" stroke-opacity=".2" stroke-width="2"/>` +
    `<path d="M200 98 L200 446" stroke="#000" stroke-opacity=".2" stroke-width="2.4"/>` +
    [140, 190, 240, 290, 340, 390].map((y) => `<circle cx="200" cy="${y}" r="5" fill="#fff" fill-opacity=".85" stroke="#000" stroke-opacity=".25" stroke-width="1.5"/>`).join('') +
    folds([140, 262], 210, 430) +
    folds([52, 348], 150, 360, 0.1) +
    `<path d="M334 378 L380 372 M66 378 L20 372" stroke="#000" stroke-opacity=".25" stroke-width="7"/>`,
});

const waxPattern = `<pattern id="wax" patternUnits="userSpaceOnUse" width="56" height="56">
<rect width="56" height="56" fill="#ececf1"/>
<circle cx="28" cy="28" r="21" fill="#4a4a55"/><circle cx="28" cy="28" r="14" fill="#f2f2f6"/>
<circle cx="28" cy="28" r="7" fill="#4a4a55"/><circle cx="28" cy="28" r="2.5" fill="#f2f2f6"/>
<path d="M0 0 L9 0 L0 9 Z M56 0 L47 0 L56 9 Z M0 56 L9 56 L0 47 Z M56 56 L47 56 L56 47 Z" fill="#7a7a86"/>
<path d="M28 0 L33 6 L28 12 L23 6 Z M28 56 L33 50 L28 44 L23 50 Z M0 28 L6 33 L12 28 L6 23 Z M56 28 L50 33 L44 28 L50 23 Z" fill="#9a9aa6"/></pattern>`;

const dressDeco =
  `<path d="M158 50 Q200 92 242 50" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="7" stroke-linecap="round"/>` +
  `<path d="M139 192 Q200 204 261 192" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="9"/>` +
  folds([120, 170, 230, 280], 270, 480, 0.08);

const dress = garmentSvg(P_DRESS, { deco: dressDeco });
const wax = garmentSvg(P_DRESS, { fill: 'url(#wax)', extraDefs: waxPattern, deco: `<path d="${P_DRESS}" fill="url(#gv)" fill-opacity=".28"/>` + dressDeco });

// ───────────────────────── Perruques (viewBox 400×500, ouverture visage = ellipse) ─────────────────────────
const HOLE = { cx: 200, cy: 262, rx: 84, ry: 110 };
const wDefs = `<defs>
<linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c2c2cc"/><stop offset=".5" stop-color="#8f8f9a"/><stop offset="1" stop-color="#6a6a75"/></linearGradient>
<radialGradient id="hs" cx=".5" cy=".16" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4"/></filter>
<mask id="hole" maskUnits="userSpaceOnUse" x="0" y="0" width="400" height="500"><rect width="400" height="500" fill="#fff"/><ellipse cx="${HOLE.cx}" cy="${HOLE.cy}" rx="${HOLE.rx}" ry="${HOLE.ry}" fill="#000" filter="url(#soft)"/></mask>
</defs>`;

const wigSvg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500" width="800" height="1000">${wDefs}<g mask="url(#hole)">${inner}</g></svg>`;

function strands(rng, { n, xl, xr, y0, y1, bend = 40 }) {
  let s = '';
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1);
    const xs = 200 + (t - 0.5) * 120 + (rng() - 0.5) * 16;
    const xe = xl + t * (xr - xl) + (rng() - 0.5) * 14;
    const cx = xs + (xe - xs) * 0.9 + (t - 0.5) * bend;
    const light = k % 2 === 0;
    s += `<path d="M${R(xs)} ${y0 + rng() * 14} Q${R(cx)} ${R((y0 + y1) / 2)} ${R(xe)} ${R(y1 - rng() * 14)}" fill="none" stroke="${light ? '#fff' : '#000'}" stroke-opacity="${light ? 0.2 : 0.24}" stroke-width="${R(1 + rng() * 1.6)}" stroke-linecap="round"/>`;
  }
  return s;
}

function waves(rng, { x0, x1, y0, y1, n, amp = 14 }) {
  let s = '';
  for (let k = 0; k < n; k++) {
    const x = x0 + ((x1 - x0) * k) / (n - 1) + (rng() - 0.5) * 6;
    let d = `M${R(x)} ${y0}`;
    for (let y = y0; y < y1; y += 46) {
      const dir = (Math.floor(y / 46) + k) % 2 ? 1 : -1;
      d += ` C${R(x + dir * amp)} ${y + 14} ${R(x - dir * amp)} ${y + 32} ${R(x)} ${y + 46}`;
    }
    s += `<path d="${d}" fill="none" stroke="${k % 2 ? '#fff' : '#000'}" stroke-opacity="${k % 2 ? 0.2 : 0.25}" stroke-width="2.2" stroke-linecap="round"/>`;
  }
  return s;
}

function bobSvg() {
  const rng = mulberry32(11);
  const P = 'M40 380 C28 130 90 12 200 12 C310 12 372 130 360 380 L296 394 C286 330 282 262 280 218 L120 218 C118 262 114 330 104 394 Z';
  return wigSvg(
    `<path d="${P}" fill="url(#hg)"/>` + strands(rng, { n: 46, xl: 40, xr: 360, y0: 20, y1: 380 }) +
    `<path d="${P}" fill="url(#hs)"/><path d="${P}" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="3"/>`
  );
}

function longSvg() {
  const rng = mulberry32(23);
  const P = 'M26 500 C6 150 76 8 200 8 C324 8 394 150 374 500 L304 500 C298 400 292 300 282 218 L118 218 C108 300 102 400 96 500 Z';
  return wigSvg(
    `<path d="${P}" fill="url(#hg)"/>` +
    strands(rng, { n: 40, xl: 24, xr: 376, y0: 16, y1: 330 }) +
    waves(rng, { x0: 40, x1: 112, y0: 250, y1: 500, n: 6 }) + waves(rng, { x0: 288, x1: 360, y0: 250, y1: 500, n: 6 }) +
    `<path d="${P}" fill="url(#hs)"/><path d="${P}" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="3"/>`
  );
}

function afroSvg() {
  const rng = mulberry32(5);
  const cx = 200, cy = 200, rx = 190, ry = 182;
  let curls = '';
  for (let k = 0, placed = 0; placed < 1250 && k < 6000; k++) {
    const x = cx + (rng() * 2 - 1) * rx, y = cy + (rng() * 2 - 1) * ry;
    if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 0.98) continue;
    placed++;
    const r = 4 + rng() * 8;
    const light = rng() > 0.45;
    curls += `<circle cx="${R(x)}" cy="${R(y)}" r="${R(r)}" fill="none" stroke="${light ? '#fff' : '#000'}" stroke-opacity="${light ? 0.2 : 0.3}" stroke-width="${R(1.6 + rng() * 1.6)}"/>`;
  }
  return wigSvg(
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#hg)"/>${curls}` +
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#hs)"/><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="3"/>`
  );
}

function braidsSvg() {
  const rng = mulberry32(31);
  const cap = 'M44 300 C30 100 100 12 200 12 C300 12 370 100 356 300 Z';
  let b = '';
  const col = (x, yEnd) => {
    for (let y = 170; y < yEnd; y += 9) {
      b += `<ellipse cx="${R(x + Math.sin(y / 19) * 1.4)}" cy="${y}" rx="5.4" ry="6.4" fill="url(#hg)" stroke="#000" stroke-opacity=".38" stroke-width="1.2"/><path d="M${R(x - 2)} ${y - 3} L${R(x + 2)} ${y + 3}" stroke="#fff" stroke-opacity=".3" stroke-width="1.2"/>`;
    }
    b += `<ellipse cx="${x}" cy="${yEnd + 3}" rx="4" ry="5" fill="#000" fill-opacity=".45"/>`;
  };
  for (let i = 0; i < 8; i++) col(44 + i * 10.4 + rng() * 2, 440 + rng() * 54);
  for (let i = 0; i < 8; i++) col(284 + i * 10.4 + rng() * 2, 440 + rng() * 54);
  let parts = '';
  for (let k = 0; k < 15; k++) {
    const t = k / 14;
    parts += `<path d="M200 16 Q${R(200 + (t - 0.5) * 300)} ${R(70 + Math.abs(t - 0.5) * 80)} ${R(40 + t * 320)} ${R(250 + Math.abs(t - 0.5) * 20)}" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="2.4"/>`;
  }
  return wigSvg(`<path d="${cap}" fill="url(#hg)"/>${parts}${b}<path d="${cap}" fill="url(#hs)"/>`);
}

function pixieSvg() {
  const rng = mulberry32(47);
  const P = 'M50 270 C32 96 108 14 200 14 C292 14 368 96 350 270 L330 300 C322 230 300 200 280 180 L120 180 C100 200 78 230 70 300 Z';
  return wigSvg(
    `<path d="${P}" fill="url(#hg)"/>` + strands(rng, { n: 60, xl: 50, xr: 350, y0: 18, y1: 250, bend: 90 }) +
    `<path d="${P}" fill="url(#hs)"/><path d="${P}" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="3"/>`
  );
}

const WIG_CFG = { faceWu: (HOLE.rx * 2) / 400, faceHv: (HOLE.ry * 2) / 500, faceCV: HOLE.cy / 500 };

export const BUILTIN = [
  { id: 'tee', name: 'T-shirt', kind: 'top', svg: tee, cfg: { shoulderU: 0.5, topV: 0.136, hipV: 0.786 }, tint: '#ff5a2c', tintAmt: 0.92 },
  { id: 'shirt', name: 'Chemise', kind: 'top', svg: shirt, cfg: { shoulderU: 0.5, topV: 0.132, hipV: 0.81 }, tint: '#2f6bff', tintAmt: 0.92 },
  { id: 'dress', name: 'Robe', kind: 'dress', svg: dress, cfg: { shoulderU: 0.36, topV: 0.116, hipV: 0.5 }, tint: '#c1121f', tintAmt: 0.92 },
  { id: 'wax', name: 'Robe wax', kind: 'dress', svg: wax, cfg: { shoulderU: 0.36, topV: 0.116, hipV: 0.5 }, tint: '#f2a900', tintAmt: 0.78 },
  { id: 'afro', name: 'Afro', kind: 'wig', svg: afroSvg(), cfg: WIG_CFG, tint: '#1d130e', tintAmt: 0.95 },
  { id: 'bob', name: 'Bob lisse', kind: 'wig', svg: bobSvg(), cfg: WIG_CFG, tint: '#1b1210', tintAmt: 0.95 },
  { id: 'long', name: 'Longue ondulée', kind: 'wig', svg: longSvg(), cfg: WIG_CFG, tint: '#3a1d12', tintAmt: 0.95 },
  { id: 'braids', name: 'Tresses', kind: 'wig', svg: braidsSvg(), cfg: WIG_CFG, tint: '#120c0a', tintAmt: 0.95 },
  { id: 'pixie', name: 'Coupe courte', kind: 'wig', svg: pixieSvg(), cfg: WIG_CFG, tint: '#6b2d14', tintAmt: 0.95 },
];

export const svgDataUri = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

export async function rasterize(svg, w = 640, h = 800) {
  const img = new Image();
  img.src = svgDataUri(svg);
  await img.decode();
  const c = canvasFrom(w, h);
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}

/** Luminance moyenne des pixels opaques (référence pour le recolorage). */
export function meanLuminance(canvas) {
  const s = canvasFrom(96, Math.max(8, Math.round((96 * canvas.height) / canvas.width)));
  const ctx = s.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, s.width, s.height);
  const d = ctx.getImageData(0, 0, s.width, s.height).data;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 200) { sum += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255; n++; }
  }
  return n ? sum / n : 0.6;
}

export function textureFromCanvas(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Transforme une définition de catalogue en objet prêt à rendre. */
export async function prepareItem(def) {
  const canvas = def.canvas || (await rasterize(def.svg));
  return {
    ...def,
    canvas,
    texture: textureFromCanvas(canvas),
    lumBase: meanLuminance(canvas),
    aspect: canvas.height / canvas.width,
    tint: def.tint || '#ffffff',
    tintAmt: def.tintAmt ?? 0,
    adjust: def.adjust || { scale: 1, dy: 0 },
  };
}
