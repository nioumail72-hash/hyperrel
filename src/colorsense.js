// « Scanner couleur » : la personne présente un objet / un tissu devant la caméra,
// on lit la couleur dans le viseur central ; si elle reste stable ~1 s, on l'applique.
import { canvasFrom, rgbToHex, rgbToHsl } from './util.js';

export class ColorSense {
  constructor(onColor, onProgress) {
    this.onColor = onColor;
    this.onProgress = onProgress;
    this.c = canvasFrom(28, 28);
    this.ctx = this.c.getContext('2d', { willReadFrequently: true });
    this.ref = null;
    this.since = 0;
    this.cool = 0;
    this.lastT = 0;
    this.live = '#888888';
  }

  reset() { this.ref = null; this.since = 0; this.onProgress(0, this.live); }

  /** box en coordonnées normalisées de la source (non miroir : le centre est le même). */
  update(src, now, box = { x: 0.42, y: 0.4, w: 0.16, h: 0.16 }) {
    if (now - this.lastT < 110) return;
    this.lastT = now;
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
    if (!sw || !sh) return;
    try { this.ctx.drawImage(src, box.x * sw, box.y * sh, box.w * sw, box.h * sh, 0, 0, 28, 28); } catch { return; }
    const d = this.ctx.getImageData(0, 0, 28, 28).data;
    const R = [], G = [], B = [];
    for (let i = 0; i < d.length; i += 4) { R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]); }
    const med = (a) => { a.sort((x, y) => x - y); return a[a.length >> 1]; };
    const r = med(R), g = med(G), b = med(B);
    this.live = rgbToHex(r, g, b);
    const hsl = rgbToHsl(r, g, b);

    const same = this.ref &&
      Math.min(Math.abs(hsl.h - this.ref.h), 360 - Math.abs(hsl.h - this.ref.h)) < (hsl.s < 0.15 ? 360 : 14) &&
      Math.abs(hsl.s - this.ref.s) < 0.2 && Math.abs(hsl.l - this.ref.l) < 0.14;
    if (!same) { this.ref = hsl; this.since = now; }
    const p = Math.min(1, (now - this.since) / 1000);
    this.onProgress(now < this.cool ? 0 : p, this.live);
    if (p >= 1 && now >= this.cool) {
      this.cool = now + 1800;
      this.since = now;
      this.onColor(this.live);
    }
  }
}
