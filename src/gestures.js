// Gestes de la main (MediaPipe Hands) :
//   pincer (pouce+index) et glisser  → faire tourner le modèle (avec inertie)
//   main ouverte, balayage rapide    → article suivant / précédent
//   poing fermé maintenu ~1 s         → prendre la photo
import { dist } from './util.js';

export class Gestures {
  /**
   * @param {{rotate:(dRad:number)=>void, release:(vel:number)=>void, swipe:(dir:number)=>void,
   *          fist:(p:number)=>void, capture:()=>void, cursor:(c:any)=>void}} cb
   */
  constructor(cb) {
    this.cb = cb;
    this.pinch = false;
    this.lastX = 0;
    this.vel = 0;
    this.hist = [];
    this.cool = 0;
    this.fistSince = 0;
    this.fired = false;
    this.mirror = true;
  }

  stop() {
    if (this.pinch) this.cb.release(this.vel);
    this.pinch = false;
    this.hist.length = 0;
    this.fistSince = 0;
    this.cb.fist(0);
    this.cb.cursor(null);
  }

  update(hand, now) {
    if (!hand) return this.stop();
    const lm = hand.lm;
    const X = (p) => (this.mirror ? 1 - p.x : p.x);
    const size = dist(lm[0], lm[9]) || 0.1;
    const pd = dist(lm[4], lm[8]) / size;
    const pinching = this.pinch ? pd < 0.62 : pd < 0.4;
    const ext = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([t, p]) => dist(lm[0], lm[t]) > dist(lm[0], lm[p]) * 1.12);
    const nExt = ext.filter(Boolean).length;
    const open = nExt >= 4 && !pinching;
    const fist = nExt === 0 && !pinching && pd > 0.5;

    const px = pinching ? (X(lm[4]) + X(lm[8])) / 2 : X(lm[8]);
    const py = pinching ? (lm[4].y + lm[8].y) / 2 : lm[8].y;
    this.cb.cursor({ x: px, y: py, pinching, open, fist });

    // Pincer + glisser = rotation
    if (pinching) {
      if (!this.pinch) { this.pinch = true; this.lastX = px; this.vel = 0; }
      const dx = px - this.lastX;
      this.lastX = px;
      const d = dx * 5.2;
      this.vel = this.vel * 0.6 + d * 0.4;
      this.cb.rotate(d);
    } else if (this.pinch) {
      this.pinch = false;
      this.cb.release(this.vel);
    }

    // Balayage main ouverte
    const cx = X(lm[9]);
    this.hist.push({ x: cx, t: now });
    while (this.hist.length && now - this.hist[0].t > 320) this.hist.shift();
    if (open && now > this.cool && this.hist.length > 3) {
      const dx = cx - this.hist[0].x;
      if (Math.abs(dx) > 0.26) {
        this.cb.swipe(dx > 0 ? 1 : -1);
        this.cool = now + 900;
        this.hist.length = 0;
      }
    }

    // Poing maintenu = photo
    if (fist) {
      if (!this.fistSince) { this.fistSince = now; this.fired = false; }
      const p = Math.min(1, (now - this.fistSince) / 1000);
      this.cb.fist(p);
      if (p >= 1 && !this.fired) { this.fired = true; this.cb.capture(); }
    } else {
      this.fistSince = 0;
      this.cb.fist(0);
    }
  }
}
