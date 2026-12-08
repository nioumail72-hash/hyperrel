// Guide de prise de vue : à partir des repères MediaPipe, dit à la personne quoi corriger.
// Renvoie { ok, msg, key } — `key` est une signature de position, pour détecter l'immobilité.
const vis = (lm, i) => lm?.[i]?.visibility ?? 0;

export function evaluateBody(lm) {
  if (!lm) return { ok: false, msg: 'Je ne te vois pas — place-toi devant la caméra' };
  if (vis(lm, 11) < 0.5 || vis(lm, 12) < 0.5) return { ok: false, msg: 'Mets-toi bien de face, épaules visibles' };
  const nose = lm[0];
  const feet = [27, 28].filter((i) => vis(lm, i) > 0.4 && lm[i].y < 0.99);
  if (!feet.length) return { ok: false, msg: 'Recule jusqu’à voir tes pieds dans le cadre' };
  const feetY = Math.max(...feet.map((i) => lm[i].y));
  const h = feetY - nose.y;
  const midX = (lm[11].x + lm[12].x) / 2;
  if (nose.y < 0.025) return { ok: false, msg: 'Ta tête est coupée — recule un peu' };
  if (feetY > 0.975) return { ok: false, msg: 'Tes pieds sont coupés — recule un peu' };
  if (h < 0.58) return { ok: false, msg: 'Avance un peu' };
  if (Math.abs(midX - 0.5) > 0.12) return { ok: false, msg: midX < 0.5 ? 'Décale-toi vers la droite de l’écran' : 'Décale-toi vers la gauche de l’écran' };
  if (Math.abs(lm[11].y - lm[12].y) > 0.045 || Math.abs(lm[11].x - lm[12].x) / h < 0.13) return { ok: false, msg: 'Tiens-toi droit(e), de face' };
  return { ok: true, msg: 'Parfait — ne bouge plus', key: [midX, nose.y, feetY] };
}

export function evaluateFace(lm) {
  if (!lm) return { ok: false, msg: 'Je ne vois pas ton visage' };
  const L = lm[234], R = lm[454], T = lm[10], C = lm[152], N = lm[1];
  const w = Math.abs(R.x - L.x);
  const midX = (L.x + R.x) / 2;
  const midY = (T.y + C.y) / 2;
  if (w < 0.3) return { ok: false, msg: 'Rapproche-toi' };
  if (w > 0.58) return { ok: false, msg: 'Recule un peu' };
  if (Math.abs(midX - 0.5) > 0.1) return { ok: false, msg: 'Centre ton visage' };
  if (midY < 0.28 || midY > 0.62) return { ok: false, msg: midY < 0.28 ? 'Baisse un peu le téléphone' : 'Monte un peu le téléphone' };
  if (Math.abs(N.x - midX) / w > 0.12) return { ok: false, msg: 'Regarde droit la caméra' };
  return { ok: true, msg: 'Parfait — ne bouge plus', key: [midX, midY, w] };
}

/** Vrai si la dernière signature de position est restée quasi identique pendant `ms`. */
export class Stillness {
  constructor(ms = 700, tol = 0.02) { this.ms = ms; this.tol = tol; this.ref = null; this.since = 0; }
  reset() { this.ref = null; this.since = 0; }
  update(key, now) {
    if (!key) { this.reset(); return false; }
    if (!this.ref || key.some((v, i) => Math.abs(v - this.ref[i]) > this.tol)) { this.ref = key; this.since = now; return false; }
    return now - this.since >= this.ms;
  }
}
