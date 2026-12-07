// Import d'un article : fichier, lien direct, lien TikTok / page web, presse-papiers.
// Trois façons d'extraire le vêtement ou la perruque :
//   • « person » : photo portée par quelqu'un → segmentation IA (vêtements / cheveux) en local dans le navigateur
//   • « flat »   : produit sur fond uni → détourage par couleur
//   • « alpha »  : PNG déjà détouré → utilisé tel quel
import { canvasFrom } from './util.js';
import { getSegmenter } from './vision.js';

export const DEFAULT_CFG = {
  top: { shoulderU: 0.55, topV: 0.07, hipV: 0.8 },
  dress: { shoulderU: 0.4, topV: 0.06, hipV: 0.5 },
  wig: { faceWu: 0.42, faceHv: 0.44, faceCV: 0.52 },
};

const MAX_SIDE = 960;

export async function imageFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return fitCanvas(img);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}

function fitCanvas(img) {
  const s = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = canvasFrom(img.naturalWidth * s, img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Récupère une image à partir d'un lien (image directe, TikTok, page web). */
export async function fetchFromLink(link) {
  link = link.trim();
  if (!/^https?:\/\//i.test(link)) throw new Error('Colle un lien qui commence par http(s)://');
  const grab = async (u) => {
    const r = await fetch('/api/image?url=' + encodeURIComponent(u));
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const e = new Error(j.error || 'Téléchargement impossible');
      e.status = r.status;
      throw e;
    }
    return r.blob();
  };
  try {
    return await imageFromBlob(await grab(link));
  } catch (e) {
    if (e.status !== 415 && e.status !== 502) throw e; // pas une image → c'est peut-être une page
  }
  const r = await fetch('/api/resolve?url=' + encodeURIComponent(link));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Lien non lisible');
  return imageFromBlob(await grab(j.image));
}

function hasAlpha(c) {
  const s = canvasFrom(64, 64);
  const x = s.getContext('2d', { willReadFrequently: true });
  x.drawImage(c, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data;
  let t = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 200) t++;
  return t / (64 * 64) > 0.02;
}

function alphaBBox(c, thr = 24) {
  const w = c.width, h = c.height;
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > thr) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const px = Math.round(w * 0.015), py = Math.round(h * 0.015);
  x0 = Math.max(0, x0 - px); y0 = Math.max(0, y0 - py);
  x1 = Math.min(w - 1, x1 + px); y1 = Math.min(h - 1, y1 + py);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function crop(c, b) {
  const o = canvasFrom(b.w, b.h);
  o.getContext('2d').drawImage(c, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  return o;
}

/** Détourage par couleur de fond (flood fill depuis les bords). */
export function flatCut(src, tol = 42) {
  const w = src.width, h = src.height;
  const c = canvasFrom(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const border = [];
  for (let x = 0; x < w; x++) { border.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { border.push(y * w, y * w + w - 1); }
  const med = (ch) => {
    const v = border.map((p) => d[p * 4 + ch]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const bg = [med(0), med(1), med(2)];
  const close = (p) => {
    const i = p * 4;
    const dr = d[i] - bg[0], dg = d[i + 1] - bg[1], db = d[i + 2] - bg[2];
    return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.9 < tol;
  };
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (const p of border) if (!seen[p] && close(p)) { seen[p] = 1; stack.push(p); }
  while (stack.length) {
    const p = stack.pop();
    const x = p % w, y = (p / w) | 0;
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (const q of nb) if (q >= 0 && !seen[q] && close(q)) { seen[q] = 1; stack.push(q); }
  }
  for (let p = 0; p < w * h; p++) if (seen[p]) d[p * 4 + 3] = 0;
  // adoucit le bord d'un pixel
  const a = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) a[p] = d[p * 4 + 3];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (a[p] === 255 && (a[p - 1] === 0 || a[p + 1] === 0 || a[p - w] === 0 || a[p + w] === 0)) d[p * 4 + 3] = 150;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Segmentation IA : 1 cheveux · 2 peau corps · 3 peau visage · 4 vêtements · 5 autres */
async function personCut(src, kind) {
  const seg = await getSegmenter();
  const res = seg.segment(src);
  const mask = res.categoryMask;
  const mw = mask.width, mh = mask.height;
  const m = mask.getAsUint8Array();
  const want = kind === 'wig' ? 1 : 4;
  const a = canvasFrom(mw, mh);
  const actx = a.getContext('2d');
  const id = actx.createImageData(mw, mh);
  let fx0 = mw, fy0 = mh, fx1 = -1, fy1 = -1;
  for (let i = 0; i < mw * mh; i++) {
    const on = m[i] === want;
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255;
    id.data[i * 4 + 3] = on ? 255 : 0;
    if (m[i] === 3) {
      const x = i % mw, y = (i / mw) | 0;
      if (x < fx0) fx0 = x; if (x > fx1) fx1 = x;
      if (y < fy0) fy0 = y; if (y > fy1) fy1 = y;
    }
  }
  actx.putImageData(id, 0, 0);
  res.close?.();

  // masque agrandi + flouté, puis contraste pour des bords nets mais non crénelés
  const big = canvasFrom(src.width, src.height);
  const bctx = big.getContext('2d');
  bctx.imageSmoothingQuality = 'high';
  bctx.filter = `blur(${Math.max(1.5, src.width / 260)}px)`;
  bctx.drawImage(a, 0, 0, big.width, big.height);
  bctx.filter = 'none';
  const bd = bctx.getImageData(0, 0, big.width, big.height);
  for (let i = 3; i < bd.data.length; i += 4) bd.data[i] = Math.max(0, Math.min(255, (bd.data[i] - 110) * 2.6));
  bctx.putImageData(bd, 0, 0);

  const out = canvasFrom(src.width, src.height);
  const octx = out.getContext('2d');
  octx.drawImage(src, 0, 0);
  octx.globalCompositeOperation = 'destination-in';
  octx.drawImage(big, 0, 0);
  octx.globalCompositeOperation = 'source-over';
  const face = fx1 > 0 ? { x0: fx0 / mw, y0: fy0 / mh, x1: (fx1 + 1) / mw, y1: (fy1 + 1) / mh } : null;
  return { canvas: out, face };
}

/**
 * @param {HTMLCanvasElement} src  image source
 * @param {{kind:'top'|'dress'|'wig', mode:'person'|'flat'|'alpha', tol?:number}} o
 * @returns {Promise<{canvas:HTMLCanvasElement, cfg:object}>}
 */
export async function extractItem(src, { kind, mode, tol = 42 }) {
  let work = src;
  let face = null;
  if (mode === 'alpha') {
    // rien à faire
  } else if (mode === 'flat') {
    work = flatCut(src, tol);
  } else {
    const r = await personCut(src, kind);
    work = r.canvas; face = r.face;
  }
  const bb = alphaBBox(work);
  if (!bb) throw new Error("Je n'ai rien trouvé à extraire. Essaie un autre mode ou une autre photo.");
  const canvas = crop(work, bb);
  let cfg = { ...DEFAULT_CFG[kind] };
  if (kind === 'wig' && face) {
    const fx = (face.x0 * src.width - bb.x) / bb.w, fy = (face.y0 * src.height - bb.y) / bb.h;
    const fw = ((face.x1 - face.x0) * src.width) / bb.w, fh = ((face.y1 - face.y0) * src.height) / bb.h;
    if (fw > 0.12 && fw < 0.9 && fh > 0.12 && fh < 0.9) cfg = { faceWu: fw * 1.06, faceHv: fh, faceCV: fy + fh / 2 };
    void fx;
  }
  return { canvas, cfg };
}

export { hasAlpha };
