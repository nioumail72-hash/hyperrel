// Mode démo : mannequin dessiné + repères « simulés » — utile sans caméra (refus, ordinateur sans webcam,
// démonstration à un client) et pour tester l'affichage sans IA.
import { canvasFrom } from './util.js';

const W = 720, H = 960;

function blank(n) {
  return Array.from({ length: n }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
}

export class MockSource {
  constructor() {
    this.canvas = canvasFrom(W, H);
    this.ctx = this.canvas.getContext('2d');
    this.pose = { lm: blank(33), t: 0 };
    this.face = { lm: blank(478), t: 0 };
    this.t0 = performance.now();
    this.w = W; this.h = H;
    this.draw(this.t0);
  }

  draw(now) {
    const t = (now - this.t0) / 1000;
    const c = this.ctx;
    const sway = Math.sin(t * 0.9) * 0.018;
    const yawn = Math.sin(t * 0.55) * 0.5; // -0.5..0.5 : le visage tourne un peu
    const bob = Math.sin(t * 1.6) * 0.004;

    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2a2733'); g.addColorStop(1, '#16151b');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,.04)';
    for (let i = 0; i < 9; i++) c.fillRect(i * 90, 0, 2, H);
    c.fillStyle = '#1d1c24'; c.fillRect(0, H * 0.9, W, H * 0.1);

    const skin = '#a8714f', skin2 = '#8d5b3d';
    const hx = 0.5 + sway, hy = 0.25 + bob;
    const rx = 0.115, ry = 0.088;
    const sy = 0.43 + bob, hipY = 0.76 + bob;
    const sL = 0.27 + sway, sR = 0.73 + sway;
    const hL = 0.37 + sway, hR = 0.63 + sway;

    // jambes (hors cadre en bas) + torse neutre sombre pour laisser vivre les vêtements
    c.fillStyle = '#25242d';
    poly(c, [[hL - 0.02, hipY], [hR + 0.02, hipY], [hR + 0.05, 1.05], [hL - 0.05, 1.05]]);
    c.fillStyle = '#34333d';
    poly(c, [[sL, sy], [sR, sy], [hR + 0.01, hipY], [hL - 0.01, hipY]]);
    // bras
    c.strokeStyle = skin2; c.lineWidth = 0.075 * W; c.lineCap = 'round';
    line(c, sL - 0.01, sy + 0.01, sL - 0.07, 0.66 + bob);
    line(c, sR + 0.01, sy + 0.01, sR + 0.07, 0.66 + bob);
    // cou + tête
    c.fillStyle = skin2; c.fillRect((hx - 0.05) * W, (hy + 0.06) * H, 0.1 * W, (sy - hy - 0.05) * H);
    c.fillStyle = skin;
    c.beginPath(); c.ellipse(hx * W, hy * H, rx * W, ry * H * 1.3, 0, 0, Math.PI * 2); c.fill();
    // yeux, nez, bouche (se déplacent avec le « yaw »)
    const fx = hx + yawn * rx * 0.55;
    c.fillStyle = '#2b1b14';
    for (const dx of [-0.045, 0.045]) { c.beginPath(); c.ellipse((fx + dx) * W, (hy - 0.012) * H, 0.012 * W, 0.007 * H, 0, 0, 7); c.fill(); }
    c.strokeStyle = skin2; c.lineWidth = 3;
    c.beginPath(); c.moveTo(fx * W, (hy - 0.005) * H); c.lineTo((fx + 0.006) * W, (hy + 0.03) * H); c.stroke();
    c.strokeStyle = '#6b3524'; c.lineWidth = 4;
    c.beginPath(); c.moveTo((fx - 0.03) * W, (hy + 0.055) * H); c.quadraticCurveTo(fx * W, (hy + 0.07) * H, (fx + 0.03) * W, (hy + 0.055) * H); c.stroke();

    // repères pose
    const P = this.pose.lm;
    const set = (a, i, x, y) => { a[i].x = x; a[i].y = y; };
    set(P, 0, fx, hy + 0.01);
    set(P, 11, sL, sy); set(P, 12, sR, sy);
    set(P, 23, hL, hipY); set(P, 24, hR, hipY);
    set(P, 25, hL, 1.0); set(P, 26, hR, 1.0);
    P[25].visibility = P[26].visibility = 0.1;
    this.pose.t = now;

    // repères visage (indices FaceMesh utilisés par l'app)
    const F = this.face.lm;
    set(F, 10, hx, hy - ry * 1.3 * 0.98);
    set(F, 152, hx, hy + ry * 1.3 * 0.99);
    set(F, 234, hx - rx * 0.97, hy);
    set(F, 454, hx + rx * 0.97, hy);
    set(F, 1, fx + 0.006, hy + 0.012);
    set(F, 33, fx - 0.07, hy - 0.012); set(F, 263, fx + 0.07, hy - 0.012);
    set(F, 50, hx - 0.07, hy + 0.04); set(F, 280, hx + 0.07, hy + 0.04);
    this.face.t = now;
  }

  frame(now) {
    this.draw(now);
    return { pose: this.pose, face: this.face, hand: null };
  }
}

function poly(c, pts) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x * W, y * H) : c.moveTo(x * W, y * H)));
  c.closePath(); c.fill();
}
function line(c, x0, y0, x1, y1) {
  c.beginPath(); c.moveTo(x0 * W, y0 * H); c.lineTo(x1 * W, y1 * H); c.stroke();
}
