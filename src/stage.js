import * as THREE from 'three';
import { WrapMesh } from './wrap.js';
import { PointFilter, canvasFrom, clamp } from './util.js';

const vis = (lm, i, t = 0.35) => !!lm && !!lm[i] && (lm[i].visibility === undefined || lm[i].visibility > t);
const V2 = (x = 0, y = 0) => new THREE.Vector2(x, y);

/**
 * Scène orthographique en pixels : x ∈ [0,W], y ∈ [0,H] (y vers le haut).
 * Le fond (caméra / photo) est un plan ; vêtement et perruque sont des WrapMesh ancrés sur les repères MediaPipe.
 */
export class Stage {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // tout est « brut » : pas de conversion de couleur
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0b0b0f, 1);
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 4000);
    this.cam.position.z = 2000;
    this.W = 1; this.H = 1;
    this.mirror = true;
    this.srcKind = null;

    this.bg = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: 0x15151b, toneMapped: false, depthWrite: false, side: THREE.DoubleSide })
    );
    this.bg.position.z = -1000;
    this.scene.add(this.bg);

    this.slots = { garment: null, wig: null };
    this.meshes = new Map();
    this.f = {};
    for (const k of ['sL', 'sR', 'hL', 'hR', 'p10', 'p152', 'p234', 'p454', 'p1']) this.f[k] = new PointFilter(k.startsWith('p') ? 0.4 : 0.3, 0.012);
    this.yaw = 0; this.yawTarget = 0; this.yawVel = 0;
    this.headYaw = 0;
    this.hideItems = false;
    this.fitG = null; this.fitW = null;
    this.gTarget = 0; this.wTarget = 0;
    this.status = { body: false, face: false };

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  resize() {
    const w = Math.max(2, this.host.clientWidth), h = Math.max(2, this.host.clientHeight);
    this.W = w; this.H = h;
    this.renderer.setSize(w, h, false);
    this.cam.left = 0; this.cam.right = w; this.cam.top = h; this.cam.bottom = 0;
    this.cam.updateProjectionMatrix();
    this.bg.position.set(w / 2, h / 2, -1000);
    this.bg.scale.set(this.mirror ? -w : w, h, 1);
  }

  /** @param {{el:HTMLElement|HTMLCanvasElement, kind:'video'|'canvas'|'image', w:number, h:number}} s */
  setSource({ el, kind, w, h }) {
    this.srcKind = kind;
    this.host.style.setProperty('--ar', (w / h).toFixed(4));
    if (this.bgTex) this.bgTex.dispose();
    let tex;
    if (kind === 'video') tex = new THREE.VideoTexture(el);
    else tex = new THREE.CanvasTexture(el);
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    this.bgTex = tex;
    this.bgEl = el;
    this.bg.material.map = tex;
    this.bg.material.color.set(0xffffff);
    this.bg.material.needsUpdate = true;
    requestAnimationFrame(() => this.resize());
  }

  setMirror(m) {
    this.mirror = m;
    this.resize();
    for (const k of Object.keys(this.f)) this.f[k].reset();
  }

  toScene(p) {
    return V2((this.mirror ? 1 - p.x : p.x) * this.W, (1 - p.y) * this.H);
  }

  /** Active un objet du catalogue (déjà préparé par prepareItem). */
  setItem(item) {
    const slot = item.kind === 'wig' ? 'wig' : 'garment';
    const prev = this.slots[slot];
    if (prev && prev.item === item) return;
    let wm = this.meshes.get(item.id);
    if (!wm) {
      const dress = item.kind === 'dress';
      wm = new WrapMesh({
        texture: item.texture, lumBase: item.lumBase,
        shape: slot === 'wig' ? 'cyl' : 'card', cullBack: slot === 'wig',
        depth: item.cfg.depth ?? (dress ? 0.42 : 0.3), profW: item.cfg.profW ?? (dress ? 1 : 0.62),
      });
      wm.mesh.renderOrder = slot === 'wig' ? 2 : 1;
      this.scene.add(wm.mesh);
      this.meshes.set(item.id, wm);
    }
    if (prev) { prev.wm.opacity = 0; }
    wm.opacity = 0;
    this.slots[slot] = { item, wm };
    this.applyTint(item);
    if (slot === 'garment') this.gTarget = 0; else this.wTarget = 0;
  }

  clearSlot(slot) {
    const s = this.slots[slot];
    if (s) s.wm.opacity = 0;
    this.slots[slot] = null;
  }

  applyTint(item) {
    const m = this.meshes.get(item.id);
    if (m) m.setTint(item.tint, item.tintAmt);
  }

  removeItem(id) {
    const m = this.meshes.get(id);
    if (!m) return;
    this.scene.remove(m.mesh);
    m.dispose();
    this.meshes.delete(id);
    for (const k of Object.keys(this.slots)) if (this.slots[k]?.item.id === id) this.slots[k] = null;
  }

  rotateBy(d) { this.yawTarget += d; this.yawVel = 0; }
  spin(v) { this.yawVel = v; }
  resetYaw() { this.yawVel = 0; this.yawTarget = Math.round(this.yawTarget / (2 * Math.PI)) * 2 * Math.PI; }

  /**
   * @param {{pose:{lm:any[]}|null, face:{lm:any[]}|null}} frame
   */
  update(frame, dtMs = 16) {
    if (this.srcKind === 'canvas') this.bgTex.needsUpdate = true;

    // Rotation (geste / souris) avec inertie
    this.yawTarget += this.yawVel;
    this.yawVel *= 0.94;
    if (Math.abs(this.yawVel) < 0.0004) this.yawVel = 0;
    this.yaw += (this.yawTarget - this.yaw) * 0.22;

    this.updateGarment(frame.pose?.lm);
    this.updateWig(frame.face?.lm);
  }

  updateGarment(lm) {
    const g = this.slots.garment;
    if (!g) return;
    const cfg = g.item.cfg, adj = g.item.adjust;
    let ok = false;
    if (lm && vis(lm, 11) && vis(lm, 12)) {
      const sL = this.f.sL.f(this.toScene(lm[11]));
      const sR = this.f.sR.f(this.toScene(lm[12]));
      const S = sL.clone().add(sR).multiplyScalar(0.5);
      const e = sR.clone().sub(sL);
      const sw = e.length();
      if (sw > 8) {
        e.normalize();
        if (e.x < 0) e.negate();
        let H;
        if (vis(lm, 23, 0.3) && vis(lm, 24, 0.3)) {
          const hL = this.f.hL.f(this.toScene(lm[23]));
          const hR = this.f.hR.f(this.toScene(lm[24]));
          H = hL.clone().add(hR).multiplyScalar(0.5);
        } else {
          H = S.clone().add(V2(e.y, -e.x).multiplyScalar(sw * 1.32));
          this.f.hL.reset(); this.f.hR.reset();
        }
        const T = H.clone().sub(S);
        const k = adj.scale;
        this.fitG = {
          o: S.clone().add(T.clone().multiplyScalar(adj.dy)),
          uAxis: e.clone().multiplyScalar((sw / (2 * cfg.shoulderU)) * k),
          vAxis: T.clone().multiplyScalar(k / (cfg.hipV - cfg.topV)),
          vRef: cfg.topV,
        };
        ok = true;
      }
    }
    this.status.body = ok;
    this.gTarget = ok && !this.hideItems ? 1 : 0;
    g.wm.opacity += (this.gTarget - g.wm.opacity) * 0.22;
    if (this.fitG && g.wm.opacity > 0.01) g.wm.update({ ...this.fitG, yaw: this.yaw, zBase: 0 });
  }

  updateWig(lm) {
    const w = this.slots.wig;
    if (!w) return;
    const cfg = w.item.cfg, adj = w.item.adjust;
    let ok = false;
    if (lm && lm[10] && lm[152] && lm[234] && lm[454] && lm[1]) {
      const p10 = this.f.p10.f(this.toScene(lm[10]));
      const p152 = this.f.p152.f(this.toScene(lm[152]));
      const p234 = this.f.p234.f(this.toScene(lm[234]));
      const p454 = this.f.p454.f(this.toScene(lm[454]));
      const p1 = this.f.p1.f(this.toScene(lm[1]));
      const upv = p10.clone().sub(p152);
      const Hf = upv.length();
      const Wf = p454.distanceTo(p234);
      if (Hf > 8 && Wf > 8) {
        upv.normalize();
        const e = V2(upv.y, -upv.x);
        const aspect = w.item.aspect;
        const W1 = Wf / cfg.faceWu;
        const W2 = Hf / cfg.faceHv / aspect;
        const Wt = ((W1 + W2) / 2) * adj.scale;
        const Ht = Wt * aspect;
        const C = p10.clone().add(p152).multiplyScalar(0.5);
        const M = p234.clone().add(p454).multiplyScalar(0.5);
        const off = clamp(p1.clone().sub(M).dot(e) / (Wf / 2), -0.92, 0.92);
        this.headYaw += (Math.asin(off) - this.headYaw) * 0.35;
        this.fitW = {
          o: C.clone().sub(upv.clone().multiplyScalar(adj.dy * Hf)),
          uAxis: e.multiplyScalar(Wt / 2),
          vAxis: upv.clone().multiplyScalar(-Ht),
          vRef: cfg.faceCV,
        };
        ok = true;
      }
    }
    this.status.face = ok;
    this.wTarget = ok && !this.hideItems ? 1 : 0;
    w.wm.opacity += (this.wTarget - w.wm.opacity) * 0.22;
    if (this.fitW && w.wm.opacity > 0.01) {
      const gy = clamp(((this.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI, -0.9, 0.9);
      const yaw = clamp(this.headYaw + gy, -1.3, 1.3);
      w.wm.update({ ...this.fitW, yaw, zBase: 80 });
    }
  }

  render() {
    this.renderer.render(this.scene, this.cam);
  }

  /** Image finale (ce que voit la personne) avec petit filigrane. */
  capture(mark = 'hyperrel') {
    this.render();
    const src = this.renderer.domElement;
    const c = canvasFrom(src.width, src.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0);
    if (mark) {
      const fs = Math.round(c.width * 0.034);
      ctx.font = `700 ${fs}px "Syne", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.shadowColor = 'rgba(0,0,0,.5)';
      ctx.shadowBlur = fs * 0.4;
      ctx.fillText(mark, fs * 0.8, c.height - fs * 0.8);
    }
    return c;
  }

  dispose() {
    this.ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
