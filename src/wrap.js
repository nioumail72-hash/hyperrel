// Maillage d'essayage. Deux formes :
//  • 'card' (vêtements) : deux feuilles (face + dos) légèrement bombées, qui pivotent autour de l'axe du corps.
//    Manches et jupe restent plates comme sur un vrai patron ; le dos reprend l'image en miroir, assombrie.
//  • 'cyl'  (perruques) : l'image est enroulée sur un cylindre (seule la moitié visible est dessinée).
// Les couleurs sont recalculées dans le shader : on garde plis et ombres (luminance) et on les teinte
// → changement de couleur instantané, sans perdre le tombé du tissu.
import * as THREE from 'three';

const NC = 48; // colonnes par feuille (card)
const NA = 72; // colonnes autour du cylindre (5° chacune)
const M = 20; // lignes
const THETA = (80 * Math.PI) / 180;
const SIN_T = Math.sin(THETA);

const VERT = /* glsl */ `
attribute vec2 aN;
attribute float aB;
varying vec2 vUv;
varying vec2 vN;
varying float vB;
void main(){
  vUv = uv; vN = aN; vB = aB;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 tint;
uniform float tintAmt;
uniform float lumBase;
uniform float cullBack;
uniform float opacity;
varying vec2 vUv;
varying vec2 vN;
varying float vB;
void main(){
  if (cullBack > 0.5 && vN.y < 0.0) discard;
  vec4 c = texture2D(map, vUv);
  float a = smoothstep(0.06, 0.92, c.a) * opacity;
  if (a < 0.02) discard;
  float L = dot(c.rgb, vec3(0.299, 0.587, 0.114));
  vec3 recol = tint * clamp(L / lumBase, 0.0, 1.75);
  vec3 col = mix(c.rgb, recol, tintAmt);
  float lam = 0.60 + 0.40 * clamp(dot(vN, vec2(-0.35, 0.94)), -1.0, 1.0);
  col *= lam * mix(1.0, 0.8, vB);
  col += pow(max(vN.y, 0.0), 14.0) * 0.06;
  gl_FragColor = vec4(col, a);
}`;

export class WrapMesh {
  /**
   * @param {{texture:THREE.Texture, lumBase:number, cullBack?:boolean, shape?:'card'|'cyl', depth?:number, profW?:number}} o
   */
  constructor({ texture, lumBase = 0.7, cullBack = false, shape = 'card', depth = 0.3, profW = 0.62 }) {
    this.shape = shape;
    const per = shape === 'card' ? NC + 1 : NA + 1;
    const cols = shape === 'card' ? per * 2 : per;
    this.cols = cols; this.per = per;
    const count = cols * (M + 1);
    this.pos = new Float32Array(count * 3);
    this.nrm = new Float32Array(count * 2);
    const uv = new Float32Array(count * 2);
    const back = new Float32Array(count);

    // précalculs par colonne
    this.u = new Float32Array(cols); this.zo = new Float32Array(cols);
    this.n0x = new Float32Array(cols); this.n0z = new Float32Array(cols);
    this.ang = new Float32Array(cols); this.tu = new Float32Array(cols);
    if (shape === 'card') {
      for (let k = 0; k < cols; k++) {
        const sheet = k >= per ? 1 : 0, c = k % per;
        const u = -1 + (2 * c) / NC;
        const inside = Math.max(0, 1 - (u / profW) ** 2);
        const p = depth * inside + 0.02; // petit écart face/dos : évite le « z-fighting » sur les manches plates
        const dp = Math.abs(u) < profW ? (depth * (-2 * u)) / (profW * profW) : 0;
        this.u[k] = u;
        this.zo[k] = sheet ? -p : p;
        const nl = Math.hypot(dp, 1);
        this.n0x[k] = -dp / nl;
        this.n0z[k] = (sheet ? -1 : 1) / nl;
        this.tu[k] = c / NC;
        for (let j = 0; j <= M; j++) back[j * cols + k] = sheet;
      }
    } else {
      for (let i = 0; i <= NA; i++) {
        const a = -Math.PI + (2 * Math.PI * i) / NA;
        this.ang[i] = a;
        const d = (a * 180) / Math.PI;
        let b = Math.abs(d);
        if (b > 90) b = 180 - b;
        this.tu[i] = 0.5 + Math.sign(d || 1) * 0.5 * Math.min(1, b / 80);
      }
    }
    for (let j = 0; j <= M; j++) {
      for (let k = 0; k < cols; k++) {
        const idx = j * cols + k;
        uv[idx * 2] = this.tu[k];
        uv[idx * 2 + 1] = 1 - j / M;
      }
    }
    const idxs = [];
    const sheets = shape === 'card' ? 2 : 1;
    const nq = shape === 'card' ? NC : NA;
    for (let s = 0; s < sheets; s++) {
      for (let j = 0; j < M; j++) {
        for (let i = 0; i < nq; i++) {
          const a = j * cols + s * per + i, b = a + 1, c = a + cols, d = c + 1;
          idxs.push(a, c, b, b, c, d);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.nAttr = new THREE.BufferAttribute(this.nrm, 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('aN', this.nAttr);
    g.setAttribute('aB', new THREE.BufferAttribute(back, 1));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idxs);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      transparent: false,
      alphaToCoverage: true,
      uniforms: {
        map: { value: texture },
        tint: { value: new THREE.Color(1, 1, 1) },
        tintAmt: { value: 0 },
        lumBase: { value: Math.max(0.15, lumBase) },
        cullBack: { value: cullBack ? 1 : 0 },
        opacity: { value: 1 },
      },
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  setTint(hex, amt) {
    const n = parseInt(hex.replace('#', ''), 16);
    this.material.uniforms.tint.value.set(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
    this.material.uniforms.tintAmt.value = amt;
  }

  set opacity(v) {
    this.material.uniforms.opacity.value = v;
    this.mesh.visible = v > 0.01;
  }
  get opacity() { return this.material.uniforms.opacity.value; }

  /**
   * o      : point de la scène correspondant à la ligne v = vRef
   * uAxis  : demi-largeur (vecteur scène, du centre vers la droite)
   * vAxis  : vecteur scène pour +1 en v (vers le bas de l'image)
   */
  update({ o, uAxis, vAxis, vRef, yaw, zBase = 0 }) {
    const hw = Math.hypot(uAxis.x, uAxis.y);
    const P = this.pos, Nn = this.nrm, cols = this.cols;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    for (let k = 0; k < cols; k++) {
      let xr, zr, nx, nz;
      if (this.shape === 'card') {
        const u = this.u[k], z = this.zo[k];
        xr = u * cy + z * sy; zr = z * cy - u * sy;
        nx = this.n0x[k] * cy + this.n0z[k] * sy; nz = this.n0z[k] * cy - this.n0x[k] * sy;
      } else {
        const aa = this.ang[k] + yaw;
        xr = Math.sin(aa) / SIN_T; zr = Math.cos(aa) * 0.55;
        nx = Math.sin(aa); nz = Math.cos(aa);
      }
      const px = uAxis.x * xr, py = uAxis.y * xr, pz = zBase + hw * zr;
      for (let j = 0; j <= M; j++) {
        const i = j * cols + k;
        const dv = j / M - vRef;
        P[i * 3] = o.x + vAxis.x * dv + px;
        P[i * 3 + 1] = o.y + vAxis.y * dv + py;
        P[i * 3 + 2] = pz;
        Nn[i * 2] = nx;
        Nn[i * 2 + 1] = nz;
      }
    }
    this.posAttr.needsUpdate = true;
    this.nAttr.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.material.uniforms.map.value?.dispose?.();
  }
}
