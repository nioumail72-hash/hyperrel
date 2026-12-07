// Calibrage : guide la personne à la bonne distance, prend 3 photos (face, gauche, droite)
// qui servent de « modèle réel », puis déduit teinte de peau, palette suggérée et taille indicative.
import { gsap } from 'gsap';
import { clamp, rgbToHex, rgbToHsl, canvasFrom, $ } from './util.js';

const vis = (lm, i, t = 0.4) => !!lm && !!lm[i] && (lm[i].visibility === undefined || lm[i].visibility > t);

const SILHOUETTES = {
  upper: 'M50 14 a11 13 0 1 0 0.01 0 M30 62 C32 52 42 49 50 49 C58 49 68 52 70 62 L76 120 L24 120 Z',
  full: 'M50 8 a7 8 0 1 0 0.01 0 M36 34 C38 28 44 27 50 27 C56 27 62 28 64 34 L68 70 L60 72 L61 124 L52 124 L50 86 L48 124 L39 124 L40 72 L32 70 Z',
  face: 'M50 24 C70 24 80 44 78 66 C76 92 64 108 50 108 C36 108 24 92 22 66 C20 44 30 24 50 24 Z',
};

const MODES = [
  { id: 'upper', label: 'Haut du corps', sub: 'T-shirts, chemises, robes' },
  { id: 'full', label: 'Corps entier', sub: 'Tenues complètes + taille' },
  { id: 'face', label: 'Visage', sub: 'Perruques, tresses' },
];

const PALETTES = {
  'deep-warm': ['#f2a900', '#ff5a2c', '#e63946', '#2e8b57', '#fff3d6', '#c8553d'],
  'deep-cool': ['#2f6bff', '#e63983', '#7b2cbf', '#0aa59a', '#f5f1ea', '#f2a900'],
  'medium-warm': ['#c8553d', '#8a9a5b', '#f2a900', '#0aa59a', '#7a3b2e', '#f5e6c8'],
  'medium-cool': ['#2f6bff', '#7b2cbf', '#c1121f', '#2e8b57', '#e8e4f0', '#111111'],
  'light-warm': ['#2f8f83', '#e07a5f', '#8a9a5b', '#c8553d', '#3d405b', '#f2cc8f'],
  'light-cool': ['#1d3557', '#7b2cbf', '#e63983', '#2e8b57', '#8ecae6', '#111111'],
};

export function analyseSkin(canvas, face) {
  if (!canvas || !face) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let r = 0, g = 0, b = 0, n = 0;
  for (const i of [50, 280]) {
    const p = face[i];
    if (!p) continue;
    const x = Math.round(p.x * canvas.width), y = Math.round(p.y * canvas.height);
    const s = Math.max(5, Math.round(canvas.width * 0.012));
    const d = ctx.getImageData(clamp(x - s, 0, canvas.width - 2 * s), clamp(y - s, 0, canvas.height - 2 * s), 2 * s, 2 * s).data;
    for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; n++; }
  }
  if (!n) return null;
  r /= n; g /= n; b /= n;
  const y = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const { h } = rgbToHsl(r, g, b);
  const depth = y < 0.34 ? 'deep' : y < 0.56 ? 'medium' : 'light';
  const warm = h >= 12 && h <= 34 && r - b > 40;
  return { hex: rgbToHex(r, g, b), depth, tone: warm ? 'warm' : 'cool', palette: PALETTES[`${depth}-${warm ? 'warm' : 'cool'}`] };
}

const LABEL = { deep: 'Peau foncée', medium: 'Peau mate / métissée', light: 'Peau claire', warm: 'sous-ton chaud', cool: 'sous-ton froid/neutre' };

function sizeFrom(shot, heightCm) {
  const P = shot?.pose, F = shot?.face;
  if (!heightCm || !P || !F || !vis(P, 27, 0.3) || !vis(P, 28, 0.3) || !vis(P, 11) || !vis(P, 12)) return null;
  const Wp = shot.canvas.width, Hp = shot.canvas.height;
  const ankleY = (P[27].y + P[28].y) / 2;
  const topY = F[10] ? F[10].y - 0.012 : P[0].y - 0.06;
  const bodyPx = (ankleY - topY) * Hp;
  if (bodyPx < 50) return null;
  const cmPerPx = heightCm / (bodyPx * 1.02);
  const shoulderCm = Math.abs(P[11].x - P[12].x) * Wp * cmPerPx;
  const chart = [[33, 'XS'], [36.5, 'S'], [40, 'M'], [43.5, 'L'], [47, 'XL']];
  const size = (chart.find(([m]) => shoulderCm < m) || [0, 'XXL'])[1];
  return { cm: Math.round(shoulderCm), size };
}

export class Calibrator {
  constructor(root, api) {
    this.root = root;
    this.api = api; // { getFrame, grabShot, onDone, onCancel }
    this.state = 'closed';
  }

  open(defaultMode = 'upper') {
    this.mode = defaultMode;
    this.shots = [];
    this.phase = 0;
    this.height = Number(localStorage.getItem('hyperrel.height')) || '';
    this.root.hidden = false;
    this.renderIntro();
    this.state = 'intro';
  }

  close() {
    this.state = 'closed';
    this.root.hidden = true;
    this.root.innerHTML = '';
  }

  renderIntro() {
    this.root.innerHTML = `
      <div class="cal-card" id="cal-intro">
        <h2>On prend tes mesures<span class="dot">.</span></h2>
        <p>Je te guide pour te placer à la bonne distance, puis je prends 3 photos (face, gauche, droite). Elles restent sur ton appareil.</p>
        <div class="cal-modes">${MODES.map((m) => `<button data-m="${m.id}" class="${m.id === this.mode ? 'on' : ''}"><b>${m.label}</b><small>${m.sub}</small></button>`).join('')}</div>
        <label class="cal-h">Ta taille (optionnel, pour estimer ta taille de vêtement)
          <span><input id="cal-height" type="number" inputmode="numeric" min="120" max="220" placeholder="170" value="${this.height}"> cm</span></label>
        <div class="cal-actions"><button class="btn ghost" id="cal-skip">Passer</button><button class="btn" id="cal-start">C'est parti →</button></div>
      </div>`;
    gsap.from('#cal-intro > *', { y: 18, opacity: 0, duration: 0.5, stagger: 0.06, ease: 'power3.out' });
    this.root.querySelectorAll('.cal-modes button').forEach((b) => {
      b.onclick = () => {
        this.mode = b.dataset.m;
        this.root.querySelectorAll('.cal-modes button').forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    $('#cal-skip', this.root).onclick = () => { this.close(); this.api.onCancel(this.mode); };
    $('#cal-start', this.root).onclick = () => {
      this.height = Number($('#cal-height', this.root).value) || '';
      if (this.height) localStorage.setItem('hyperrel.height', this.height);
      this.api.onModeChosen?.(this.mode);
      this.startRun();
    };
  }

  startRun() {
    this.state = 'run';
    this.phase = 0;
    this.shots = [];
    this.okSince = 0;
    this.phaseStart = performance.now();
    this.counting = 0;
    this.lastPos = null;
    this.root.innerHTML = `
      <div class="cal-run">
        <svg class="cal-frame" viewBox="0 0 100 133" preserveAspectRatio="xMidYMid meet"><path id="cal-path" d="${SILHOUETTES[this.mode]}" fill="none" stroke="#fff" stroke-width="1.2" stroke-dasharray="3 2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <div class="cal-msg" id="cal-msg">Je te cherche…</div>
        <div class="cal-count" id="cal-count"></div>
        <div class="cal-dots" id="cal-dots"><i></i><i></i><i></i></div>
        <button class="btn ghost small cal-quit" id="cal-quit">Annuler</button>
      </div>`;
    $('#cal-quit', this.root).onclick = () => { this.close(); this.api.onCancel(this.mode); };
    gsap.to('#cal-path', { strokeDashoffset: -60, duration: 6, ease: 'none', repeat: -1 });
    this.refDots();
  }

  refDots() {
    this.root.querySelectorAll('#cal-dots i').forEach((d, i) => d.classList.toggle('on', i < this.shots.length));
  }

  measure(frame) {
    const strict = this.phase === 0;
    if (this.mode === 'face') {
      const F = frame.face?.lm;
      if (!F) return { ok: false, msg: 'Je ne vois pas ton visage — mets-toi face à la caméra' };
      const w = Math.abs(F[454].x - F[234].x);
      const cx = (F[454].x + F[234].x) / 2;
      const lo = strict ? 0.26 : 0.2, hi = strict ? 0.4 : 0.48;
      if (w < lo) return { ok: false, msg: w < lo * 0.75 ? 'Rapproche-toi de la caméra' : 'Un tout petit peu plus près' };
      if (w > hi) return { ok: false, msg: 'Recule un peu' };
      if (Math.abs(cx - 0.5) > 0.12) return { ok: false, msg: 'Place ton visage au centre' };
      return { ok: true, pos: [cx, (F[10].y + F[152].y) / 2] };
    }
    const P = frame.pose?.lm;
    if (!P || !vis(P, 11) || !vis(P, 12)) return { ok: false, msg: 'Je ne te vois pas — mets-toi face à la caméra' };
    const w = Math.abs(P[11].x - P[12].x);
    const cx = (P[11].x + P[12].x) / 2;
    if (this.mode === 'upper') {
      if (!vis(P, 23, 0.3) || !vis(P, 24, 0.3)) return { ok: false, msg: 'Recule : je dois voir tes hanches' };
      const lo = strict ? 0.22 : 0.17, hi = strict ? 0.4 : 0.5;
      if (w < lo) return { ok: false, msg: 'Avance un peu' };
      if (w > hi) return { ok: false, msg: 'Recule d’un pas' };
    } else {
      if (!vis(P, 27, 0.3) || !vis(P, 28, 0.3)) return { ok: false, msg: 'Recule jusqu’à voir tes pieds' };
      const top = P[0].y, bot = (P[27].y + P[28].y) / 2;
      const hFrac = bot - top;
      if (strict && hFrac < 0.66) return { ok: false, msg: 'Avance un peu' };
      if (hFrac > 0.92) return { ok: false, msg: 'Recule d’un pas' };
    }
    if (Math.abs(cx - 0.5) > 0.14) return { ok: false, msg: 'Place-toi au centre' };
    return { ok: true, pos: [cx, (P[11].y + P[12].y) / 2] };
  }

  update(now) {
    if (this.state !== 'run') return;
    const frame = this.api.getFrame();
    const msgEl = $('#cal-msg', this.root), pathEl = $('#cal-path', this.root), countEl = $('#cal-count', this.root);
    if (!msgEl) return;
    const turnMsg = ['', this.mode === 'face' ? 'Tourne la tête un peu vers ta gauche' : 'Tourne un peu vers ta gauche', this.mode === 'face' ? 'Maintenant vers ta droite' : 'Maintenant vers ta droite'][this.phase];

    // phases 1 et 2 : laisser le temps de se tourner
    if (this.phase > 0 && now - this.phaseStart < 2800 && !this.counting) {
      msgEl.textContent = turnMsg;
      this.setPath(pathEl, false);
      return;
    }

    if (this.counting) {
      const left = this.counting - now;
      const n = Math.ceil(left / 1000);
      if (countEl.textContent !== String(n) && n > 0) {
        countEl.textContent = n;
        gsap.fromTo(countEl, { scale: 1.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: 'back.out(2)' });
      }
      const m = this.measure(frame);
      if (!m.ok) { this.counting = 0; countEl.textContent = ''; this.okSince = 0; }
      else if (left <= 0) { this.shoot(now); }
      return;
    }

    const m = this.measure(frame);
    this.setPath(pathEl, m.ok);
    if (!m.ok) { msgEl.textContent = m.msg; this.okSince = 0; this.lastPos = null; return; }

    // immobilité
    const moved = this.lastPos ? Math.hypot(m.pos[0] - this.lastPos[0], m.pos[1] - this.lastPos[1]) : 1;
    this.lastPos = m.pos;
    if (moved > 0.012) this.okSince = now;
    if (!this.okSince) this.okSince = now;
    const still = (now - this.okSince) / 1100;
    msgEl.textContent = still < 1 ? 'Parfait — ne bouge plus' : 'Top, on y va !';
    if (still >= 1) { this.counting = now + 3000; countEl.textContent = ''; }
  }

  setPath(p, ok) {
    if (!p) return;
    if (p._ok === ok) return;
    p._ok = ok;
    gsap.to(p, { stroke: ok ? '#c6ff3d' : '#ffffff', strokeWidth: ok ? 1.9 : 1.2, duration: 0.3 });
  }

  shoot(now) {
    const shot = this.api.grabShot();
    this.counting = 0;
    $('#cal-count', this.root).textContent = '';
    this.api.flash?.();
    if (shot) this.shots.push(shot);
    this.refDots();
    this.phase++;
    this.okSince = 0; this.lastPos = null;
    this.phaseStart = now;
    if (this.phase >= 3 || !shot) this.finish();
  }

  finish() {
    this.state = 'result';
    const front = this.shots[0];
    const skin = front ? analyseSkin(front.canvas, front.face) : null;
    const size = this.mode === 'full' ? sizeFrom(front, Number(this.height)) : null;
    const result = { mode: this.mode, shots: this.shots, skin, size, height: Number(this.height) || null };
    const thumbs = this.shots.map((s) => {
      const c = canvasFrom(120, (120 * s.canvas.height) / s.canvas.width);
      c.getContext('2d').drawImage(s.canvas, 0, 0, c.width, c.height);
      return `<img alt="" src="${c.toDataURL('image/jpeg', 0.7)}">`;
    }).join('');
    this.root.innerHTML = `
      <div class="cal-card" id="cal-res">
        <h2>Modèle créé<span class="dot">.</span></h2>
        <div class="cal-thumbs">${thumbs || '<p>Aucune photo prise.</p>'}</div>
        ${skin ? `<div class="cal-skin"><i style="background:${skin.hex}"></i><div><b>${LABEL[skin.depth]} · ${LABEL[skin.tone]}</b><small>Estimation indicative d'après tes joues — l'éclairage change tout.</small></div></div>
        <div class="cal-pal"><span>Couleurs qui te vont, d'après cette estimation</span><div>${skin.palette.map((c) => `<i style="background:${c}"></i>`).join('')}</div></div>` : ''}
        ${size ? `<div class="cal-size"><b>Taille indicative : ${size.size}</b><small>Épaules ≈ ${size.cm} cm (±3 cm). Vérifie toujours le tableau du vendeur.</small></div>` : ''}
        <div class="cal-actions"><button class="btn ghost" id="cal-redo">Refaire</button><button class="btn ghost" id="cal-photo">Sur ma photo</button><button class="btn" id="cal-go">En direct →</button></div>
      </div>`;
    gsap.from('#cal-res > *', { y: 16, opacity: 0, duration: 0.5, stagger: 0.07, ease: 'power3.out' });
    $('#cal-redo', this.root).onclick = () => this.startRun();
    $('#cal-go', this.root).onclick = () => { this.close(); this.api.onDone(result); };
    $('#cal-photo', this.root).onclick = () => { this.close(); this.api.onDone(result, { photo: true }); };
  }
}
