// Studio d'essayage par IA : 1) photo de la personne  2) article (vêtement / perruque)  3) résultat.
// La génération se fait côté serveur (voir server/tryon.js) ; ici : prise de photo guidée, import,
// comparaison avant/après, changement de couleur, empilement de looks, partage.
import { gsap } from 'gsap';
import { $, $$, toast, canvasFrom, rgbToHsl, hexToRgb, sleep } from './util.js';
import { Vision, classify } from './vision.js';
import { imageFromBlob, fetchFromLink, toJpeg } from './importer.js';
import { ColorSense } from './colorsense.js';
import { evaluateBody, evaluateFace, Stillness } from './guide.js';
import { saveLook, listLooks, deleteLook } from './looks.js';

// [hex, nom affiché, nom envoyé à l'IA]
const PALETTE = [
  ['#111111', 'Noir', 'black'], ['#f4f4f4', 'Blanc', 'white'], ['#d62828', 'Rouge', 'red'], ['#ff7a1a', 'Orange', 'orange'],
  ['#ffd23f', 'Jaune', 'yellow'], ['#2e9e5b', 'Vert', 'green'], ['#17a2a2', 'Turquoise', 'turquoise'], ['#2457d6', 'Bleu roi', 'royal blue'],
  ['#7b3fe4', 'Violet', 'purple'], ['#ff5fa2', 'Rose', 'pink'], ['#7a1530', 'Bordeaux', 'burgundy'], ['#d9c3a0', 'Beige', 'beige'], ['#14213d', 'Marine', 'navy blue'],
];
const HAIR = [
  ['#1b1512', 'Noir naturel', 'natural black'], ['#4a2c1a', 'Brun', 'dark brown'], ['#7a3b1f', 'Auburn', 'auburn'], ['#d8b46a', 'Blond', 'golden blonde'],
  ['#b5522b', 'Cuivré', 'copper'], ['#6b0f2a', 'Bordeaux', 'burgundy'], ['#ff6fa8', 'Rose', 'pink'], ['#2a5bd7', 'Bleu', 'blue'],
  ['#6a2cff', 'Violet', 'purple'], ['#c9ccd1', 'Argenté', 'silver grey'],
];
const TARGET = { tops: 'top', bottoms: 'trousers or skirt', 'one-pieces': 'dress', auto: 'main garment' };
const MSG = {
  garment: ['Analyse de ta silhouette…', 'Repérage du vêtement…', 'Ajustement sur ton corps…', 'Calcul des plis et des ombres…', 'Dernières retouches…'],
  wig: ['Analyse de ton visage…', 'Repérage de la coiffure…', 'Pose de la perruque…', 'Raccord de la ligne des cheveux…', 'Dernières retouches…'],
  recolor: ['Lecture de la matière…', 'Application de la couleur…', 'Respect des plis et des ombres…', 'Dernières retouches…'],
};

/** Nom anglais approximatif d'une couleur (pour l'IA) à partir de son code. */
export function colorNameEn(hex) {
  const { r, g, b } = hexToRgb(hex);
  const { h, s, l } = rgbToHsl(r, g, b);
  if (l < 0.1) return 'black';
  if (l > 0.93) return 'white';
  if (s < 0.12) return l < 0.35 ? 'dark grey' : l > 0.7 ? 'light grey' : 'grey';
  let n;
  if (h < 15 || h >= 345) n = 'red';
  else if (h < 40) n = l < 0.38 ? 'brown' : 'orange';
  else if (h < 65) n = 'yellow';
  else if (h < 160) n = 'green';
  else if (h < 200) n = 'turquoise';
  else if (h < 255) n = l < 0.28 ? 'navy blue' : 'blue';
  else if (h < 290) n = 'purple';
  else n = 'pink';
  return (l > 0.78 ? 'light ' : l < 0.25 && n !== 'navy blue' ? 'dark ' : '') + n;
}

const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

export class Studio {
  constructor() {
    this.root = $('#studio');
    this.cfg = { ready: true, mock: false, code: false };
    this.step = 1;
    this.shoot = 'body';
    this.kind = 'garment';
    this.category = 'auto';
    this.person = null; // { canvas, url, kind }
    this.item = null; // { url, name }
    this.hair = null; // [hex, nom, nomEn]
    this.col = null; // [hex, nom, nomEn]
    this.result = null; // { before, after, kind, label }
    this.history = [];
    this.catalog = [];
    this.stream = null;
    this.busy = false;
    this.vision = null;
    this.visionP = null;
    this.bound = false;
    this.camOn = false;
    this.still = new Stillness(700, 0.02);
  }

  // ───────────────────────── ouverture / fermeture ─────────────────────────
  open() {
    this.root.hidden = false;
    document.body.classList.add('studio-open');
    gsap.fromTo(this.root, { clipPath: 'circle(0% at 50% 85%)' }, { clipPath: 'circle(150% at 50% 85%)', duration: 0.9, ease: 'power3.inOut' });
    this.bind();
    this.warmVision();
    this.loadConfig();
    this.loadCatalog();
    this.refreshLooks();
    this.go(this.person ? this.step : 1);
  }

  close() {
    this.stopCamera();
    this.closeScan();
    gsap.to(this.root, {
      clipPath: 'circle(0% at 50% 85%)', duration: 0.6, ease: 'power3.inOut',
      onComplete: () => { this.root.hidden = true; document.body.classList.remove('studio-open'); this.root.style.clipPath = ''; },
    });
    this.onClose?.();
  }

  warmVision() {
    this.visionP ||= new Vision().init().then((v) => { this.vision = v; this.visionDone = true; return v; }).catch(() => { this.visionDone = true; return null; });
    return this.visionP;
  }

  async loadConfig() {
    try {
      const r = await fetch('/api/config', { cache: 'no-store' });
      this.cfg = await r.json();
    } catch { /* serveur statique : on laisse les valeurs par défaut */ }
    $('#mock-badge').hidden = !this.cfg.mock;
    $('#code-wrap').hidden = !this.cfg.code;
    if (this.cfg.code) $('#code').value = localStorage.getItem('hyperrel.code') || '';
    this.checkGo();
  }

  async loadCatalog() {
    if (this.catalogLoaded) return;
    this.catalogLoaded = true;
    try {
      const r = await fetch('/catalog.json', { cache: 'no-store' });
      const j = await r.json();
      this.catalog = (Array.isArray(j) ? j : []).filter((x) => x && x.src).map((x) => ({ ...x, k: x.kind === 'wig' ? 'wig' : 'garment' }));
    } catch { this.catalog = []; }
    this.renderCatalog();
  }

  // ───────────────────────── navigation ─────────────────────────
  go(n) {
    this.step = n;
    $$('[data-p]').forEach((s) => { s.hidden = +s.dataset.p !== n; });
    $$('#stepper li').forEach((li) => {
      const k = +li.dataset.s;
      li.classList.toggle('on', k === n);
      li.classList.toggle('done', k < n);
    });
    if (this.camOn) return;
    if (n === 3 && this.result) this.showResult(false);
    else if (this.person) this.showPerson();
    else this.setView('empty');
    $('#pip').hidden = !(n === 2 && this.item);
    if (n === 2) { this.setKind(this.kind); this.checkGo(); }
  }

  setView(m) {
    $('#v-empty').hidden = m !== 'empty';
    $('#cam').hidden = m !== 'camera';
    $('#v-photo').hidden = m !== 'photo';
    $('#cmp').hidden = m !== 'result';
    $('#guide').hidden = m !== 'camera';
    $('#shutter').hidden = m !== 'camera';
    if (m === 'empty') this.setAr(3, 4);
  }
  setAr(w, h) { $('#vbox').style.setProperty('--ar', (w / h).toFixed(4)); }

  showPerson() {
    const p = this.person;
    $('#v-photo').src = p.url;
    this.setAr(p.canvas.width, p.canvas.height);
    this.setView('photo');
  }

  // ───────────────────────── étape 1 : la photo ─────────────────────────
  async startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) { toast('Caméra indisponible ici : utilise « Galerie » ou « Selfie ».'); return; }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Caméra refusée : autorise-la dans le navigateur, ou utilise « Galerie ».' : 'Caméra introuvable : utilise « Galerie ».', 4200);
      return;
    }
    const cam = $('#cam');
    cam.srcObject = this.stream;
    await cam.play().catch(() => {});
    await new Promise((r) => (cam.videoWidth ? r() : cam.addEventListener('loadedmetadata', r, { once: true })));
    this.setAr(cam.videoWidth, cam.videoHeight);
    this.setView('camera');
    $('#g-body').hidden = this.shoot !== 'body';
    $('#g-face').hidden = this.shoot !== 'face';
    this.camOn = true;
    this.cd = null;
    this.still.reset();
    this.warmVision();
    this.last = 0;
    requestAnimationFrame(this.loop);
  }

  loop = (now) => {
    if (!this.camOn) return;
    requestAnimationFrame(this.loop);
    const guide = $('#guide'), msg = $('#gmsg');
    if (!this.vision?.ready) {
      msg.textContent = this.visionDone ? 'Guide indisponible : cadre-toi et appuie sur le bouton' : 'Chargement du guide… tu peux déjà prendre la photo';
      guide.classList.remove('ok');
      return;
    }
    if (now - this.last < 70) return;
    this.last = now;
    const lm = this.vision.live($('#cam'), now, this.shoot === 'body' ? 'pose' : 'face');
    const ev = (this.shoot === 'body' ? evaluateBody : evaluateFace)(lm);
    guide.classList.toggle('ok', ev.ok);
    const steady = ev.ok && this.still.update(ev.key, now);
    if (!ev.ok) this.still.reset();

    if (this.cd) {
      if (!ev.ok) {
        this.bad ??= now;
        if (now - this.bad > 600) this.cancelCount();
      } else this.bad = null;
      if (this.cd) {
        const n = 3 - Math.floor((now - this.cd) / 1000);
        if (n <= 0) { this.capture(); return; }
        this.setCount(n);
        msg.textContent = 'Ne bouge pas…';
        return;
      }
    }
    msg.textContent = ev.ok && !steady ? 'Parfait — ne bouge plus' : ev.msg;
    if (steady) { this.cd = now; this.bad = null; }
  };

  setCount(n) {
    const c = $('#gcount');
    if (c.textContent !== String(n)) {
      c.textContent = n;
      c.hidden = false;
      gsap.fromTo(c, { scale: 1.5, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: 'back.out(2)' });
    }
  }
  cancelCount() { this.cd = null; this.bad = null; const c = $('#gcount'); c.hidden = true; c.textContent = ''; this.still.reset(); }

  stopCamera() {
    this.camOn = false;
    this.cancelCount();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    const cam = $('#cam');
    if (cam) cam.srcObject = null;
  }

  capture() {
    const cam = $('#cam');
    if (!cam.videoWidth) return;
    const s = Math.min(1, 1280 / Math.max(cam.videoWidth, cam.videoHeight));
    const c = canvasFrom(cam.videoWidth * s, cam.videoHeight * s);
    c.getContext('2d').drawImage(cam, 0, 0, c.width, c.height); // image non miroir
    gsap.fromTo('#flash', { opacity: 0.95 }, { opacity: 0, duration: 0.5 });
    this.stopCamera();
    this.usePerson(c);
  }

  async usePerson(canvas) {
    this.person = { canvas, url: toJpeg(canvas), kind: 'unknown' };
    this.history = [];
    this.result = null;
    this.item = null;
    $('#pip').hidden = true;
    this.showPerson();
    this.go(1);
    this.showInfo('Analyse de la photo…');
    const v = await Promise.race([this.warmVision(), sleep(7000).then(() => null)]);
    if (this.person?.canvas !== canvas) return;
    if (v?.ready) this.person.kind = classify(await v.still(canvas));
    this.renderPersonInfo();
  }

  showInfo(text, warn = false) {
    const el = $('#p1-info');
    el.textContent = text;
    el.classList.toggle('warn', warn);
    el.hidden = false;
    $('#p1-next').hidden = false;
    this.checkConsent();
  }
  renderPersonInfo() {
    const T = {
      full: ['✓ Photo en pied détectée : vêtements et perruques possibles. (Pour une perruque, une photo plus rapprochée donne un meilleur résultat.)', false],
      half: ['✓ Photo à mi-corps : idéale pour les hauts et les perruques. Pour un pantalon ou une robe, prends une photo en pied.', false],
      face: ['✓ Visage détecté : parfait pour les perruques. Les vêtements demandent une photo du buste ou en pied.', false],
      none: ['Je ne détecte personne sur cette photo. L’IA risque de mal travailler : reprends-la de face, bien éclairée.', true],
      unknown: ['Analyse locale indisponible : tu peux continuer, l’IA fera de son mieux.', false],
    };
    const [t, w] = T[this.person.kind];
    this.showInfo(t, w);
    this.kind = this.person.kind === 'face' ? 'wig' : 'garment';
  }
  checkConsent() { $('#btn-to2').disabled = !$('#consent').checked || !this.person; }

  async onPersonFile(file) {
    if (!file) return;
    try { this.usePerson(await imageFromBlob(file)); } catch (e) { toast(e.message); }
  }

  // ───────────────────────── étape 2 : l'article ─────────────────────────
  setKind(k) {
    this.kind = k;
    $$('#kind-seg button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
    $('#opt-garment').hidden = k !== 'garment';
    $('#opt-wig').hidden = k !== 'wig';
    this.renderCatalog();
    this.checkGo();
  }

  /** Message bloquant (ou non) selon le type de photo et le type d'article. */
  compat() {
    const pk = this.person?.kind;
    if (this.kind === 'garment') {
      if (pk === 'face') return { block: true, text: 'Ta photo est un portrait : pour essayer un vêtement, reprends une photo du buste ou en pied.' };
      if (pk === 'half' && ['bottoms', 'one-pieces'].includes(this.category)) return { block: true, text: 'Photo à mi-corps : une robe ou un pantalon demandent une photo en pied.' };
    }
    if (this.kind === 'wig' && pk === 'full') return { block: false, text: 'Astuce : sur une photo en pied, le visage est petit. Une photo plus rapprochée donne une perruque plus fidèle.' };
    return null;
  }

  checkGo() {
    const c = this.compat();
    const warn = $('#p2-warn');
    let text = c?.text || '';
    let block = !!c?.block;
    if (!this.cfg.ready) { text = 'L’essayage IA n’est pas encore activé sur ce site (le propriétaire doit ajouter la clé FAL_KEY sur Railway).'; block = true; }
    warn.textContent = text;
    warn.hidden = !text;
    $('#btn-go').disabled = !this.item || block || this.busy;
  }

  async setItem(canvas, name = '') {
    this.item = { url: toJpeg(canvas, 1280, 0.9), name };
    $('#pip-img').src = this.item.url;
    $('#pip').hidden = this.step !== 2;
    gsap.fromTo('#pip', { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(2)' });
    this.checkGo();
  }

  async onItemFile(file) {
    if (!file) return;
    try { await this.setItem(await imageFromBlob(file), file.name); } catch (e) { toast(e.message); }
  }

  async onLink() {
    const btn = $('#btn-link'), input = $('#item-link');
    if (!input.value.trim()) return;
    btn.disabled = true; btn.textContent = '…';
    try { await this.setItem(await fetchFromLink(input.value), 'lien'); input.value = ''; }
    catch (e) { toast(e.message || 'Lien illisible', 4200); }
    finally { btn.disabled = false; btn.textContent = 'Charger'; }
  }

  renderCatalog() {
    const list = this.catalog.filter((x) => x.k === this.kind);
    $('#cat-wrap').hidden = !list.length;
    const row = $('#cat-row');
    row.replaceChildren(...list.map((x) => {
      const el = document.createElement('button');
      el.className = 'card';
      const t = document.createElement('div'); t.className = 'thumb';
      const im = document.createElement('img'); im.src = x.src; im.alt = ''; im.loading = 'lazy'; t.append(im);
      const b = document.createElement('b'); b.textContent = x.name || '';
      el.append(t, b);
      el.onclick = async () => {
        try {
          const r = await fetch(x.src);
          await this.setItem(await imageFromBlob(await r.blob()), x.name);
          if (x.category && ['auto', 'tops', 'bottoms', 'one-pieces'].includes(x.category)) this.setCategory(x.category);
          $$('#cat-row .card').forEach((c) => c.classList.toggle('on', c === el));
        } catch { toast('Article indisponible'); }
      };
      return el;
    }));
  }

  setCategory(c) {
    this.category = c;
    $$('#cat-chips button').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
    this.checkGo();
  }

  // ───────────────────────── génération ─────────────────────────
  async call(payload, kindKey) {
    if (this.busy) return null;
    this.busy = true;
    this.checkGo();
    const gen = $('#gen'), bar = $('#gen-bar'), msgEl = $('#gen-msg');
    gen.hidden = false;
    const msgs = MSG[kindKey];
    let i = 0;
    msgEl.textContent = msgs[0];
    const timer = setInterval(() => { i = Math.min(i + 1, msgs.length - 1); msgEl.textContent = msgs[i]; }, 3200);
    gsap.fromTo(bar, { scaleX: 0.04 }, { scaleX: 0.92, duration: 40, ease: 'power2.out' });
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 130_000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      const code = this.cfg.code ? $('#code').value.trim() : '';
      if (code) headers['x-access-code'] = code;
      const r = await fetch('/api/tryon', { method: 'POST', headers, body: JSON.stringify(payload), signal: ctrl.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (j.code === 'code') { $('#code-wrap').hidden = false; $('#code').focus(); }
        throw new Error(j.error || 'La génération a échoué.');
      }
      if (this.cfg.code && code) localStorage.setItem('hyperrel.code', code);
      gsap.to(bar, { scaleX: 1, duration: 0.3 });
      await sleep(250);
      return j.image;
    } catch (e) {
      toast(e.name === 'AbortError' ? 'Trop long, réessaie.' : e.message, 5200);
      return null;
    } finally {
      clearInterval(timer); clearTimeout(to);
      gsap.killTweensOf(bar);
      gen.hidden = true;
      this.busy = false;
      this.checkGo();
    }
  }

  async tryOn() {
    if (!this.person || !this.item || this.busy) return;
    const k = this.kind;
    const payload = { kind: k, person: this.person.url, item: this.item.url };
    let label;
    if (k === 'garment') { payload.category = this.category; label = TARGET[this.category]; }
    else {
      label = 'hair (wig)';
      if (this.hair) { payload.color = this.hair[0]; payload.colorName = this.hair[2]; }
    }
    const after = await this.call(payload, k);
    if (!after) return;
    this.history = [];
    this.result = { before: this.person.url, after, kind: k, label };
    this.go(3);
    this.showResult(true);
  }

  async recolor() {
    if (!this.result || !this.col) return;
    const prev = this.result;
    const after = await this.call({ kind: 'recolor', person: prev.after, color: this.col[0], colorName: this.col[2], target: prev.label }, 'recolor');
    if (!after) return;
    this.history.push(prev);
    this.result = { ...prev, after };
    this.showResult(true);
  }

  undo() {
    const p = this.history.pop();
    if (!p) return;
    this.result = p;
    this.showResult(false);
  }

  async showResult(reveal) {
    const r = this.result;
    $('#cmp-before').src = r.before;
    const after = $('#cmp-after');
    after.src = r.after;
    try { await after.decode(); } catch { /* ignoré */ }
    this.setAr(after.naturalWidth || 3, after.naturalHeight || 4);
    this.setView('result');
    $('#pip').hidden = true;
    $('#btn-undo').hidden = !this.history.length;
    $('#res-note').textContent = this.cfg.mock ? 'Mode test : la photo n’est pas modifiée (aucune IA appelée).' : 'Glisse sur l’image pour comparer avant / après.';
    if (reveal) {
      const o = { v: 4 };
      this.setCmp(4);
      this.reveal = gsap.to(o, { v: 100, duration: 1.6, delay: 0.25, ease: 'power2.inOut', onUpdate: () => this.setCmp(o.v) });
    } else this.setCmp(100);
  }
  setCmp(pct) { $('#cmp').style.setProperty('--x', `${Math.max(0, Math.min(100, pct))}%`); this.cmpX = pct; }

  // ───────────────────────── couleur ─────────────────────────
  setColor(hex, name, nameEn) {
    this.col = [hex, name || hex, nameEn || colorNameEn(hex)];
    $('#col-pick').value = hex;
    $$('#res-sw button').forEach((b) => b.classList.toggle('on', b.dataset.h === hex));
    $('#btn-recolor').disabled = this.busy;
  }

  async openScan() {
    try {
      this.scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    } catch { toast('Caméra indisponible pour le scanner.'); return; }
    const v = $('#scan-video');
    v.srcObject = this.scanStream;
    await v.play().catch(() => {});
    $('#scan').hidden = false;
    const ret = $('#reticle');
    const sense = new ColorSense(
      (hex) => { this.setColor(hex); this.closeScan(); toast('Couleur captée — appuie sur « Appliquer »'); },
      (p, live) => { ret.style.setProperty('--p', p); ret.style.setProperty('--live', live); }
    );
    const tick = (t) => {
      if (!this.scanStream) return;
      sense.update(v, t);
      this.scanRaf = requestAnimationFrame(tick);
    };
    this.scanRaf = requestAnimationFrame(tick);
  }
  closeScan() {
    cancelAnimationFrame(this.scanRaf);
    this.scanStream?.getTracks().forEach((t) => t.stop());
    this.scanStream = null;
    const s = $('#scan');
    if (s) s.hidden = true;
  }

  // ───────────────────────── partage / looks ─────────────────────────
  async finalBlob() {
    const img = await loadImg(this.result.after);
    const c = canvasFrom(img.naturalWidth, img.naturalHeight);
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const fs = Math.max(16, Math.round(c.width * 0.035));
    x.font = `800 ${fs}px Syne, Arial Black, sans-serif`;
    x.textAlign = 'right';
    x.fillStyle = 'rgba(255,255,255,.88)';
    x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = fs * 0.3;
    x.fillText('hyperrel', c.width - fs * 0.6, c.height - fs * 0.6);
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  }
  async download() {
    const b = await this.finalBlob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = 'hyperrel-look.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async share() {
    const b = await this.finalBlob();
    const f = new File([b], 'hyperrel-look.jpg', { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f], title: 'Mon look Hyperrel', text: 'Essayé avec Hyperrel' }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    this.download();
  }
  async saveLook() {
    const r = this.result;
    const img = await loadImg(r.after);
    const s = 360 / img.naturalWidth;
    const c = canvasFrom(360, img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    try {
      await saveLook({ id: String(Date.now()), ts: Date.now(), thumb: c.toDataURL('image/jpeg', 0.75), before: r.before, after: r.after, kind: r.kind, label: r.label });
      toast('Look gardé ★');
      this.refreshLooks();
    } catch { toast('Impossible d’enregistrer sur cet appareil'); }
  }
  async refreshLooks() {
    const list = await listLooks();
    $('#looks-wrap').hidden = !list.length;
    $('#looks').replaceChildren(...list.map((l) => {
      const d = document.createElement('div'); d.className = 'look';
      const im = document.createElement('img'); im.src = l.thumb; im.alt = 'Look enregistré';
      im.onclick = () => { this.result = { before: l.before, after: l.after, kind: l.kind, label: l.label }; this.history = []; this.go(3); this.showResult(false); };
      const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Supprimer');
      x.onclick = async (e) => { e.stopPropagation(); await deleteLook(l.id); this.refreshLooks(); };
      d.append(im, x);
      return d;
    }));
  }

  /** Le résultat devient la nouvelle photo de départ (pour empiler perruque + robe, etc.). */
  async stack() {
    if (!this.result) return;
    const img = await loadImg(this.result.after);
    const c = canvasFrom(img.naturalWidth, img.naturalHeight);
    c.getContext('2d').drawImage(img, 0, 0);
    this.person = { canvas: c, url: this.result.after, kind: this.person?.kind || 'unknown' };
    this.item = null;
    $('#pip').hidden = true;
    this.hair = null;
    this.result = null; this.history = [];
    this.kind = this.kind === 'garment' ? 'wig' : 'garment';
    this.go(2);
    toast('Ce look devient ta nouvelle photo de départ');
  }

  // ───────────────────────── événements ─────────────────────────
  bind() {
    if (this.bound) return;
    this.bound = true;
    $('#st-back').onclick = () => this.close();

    // étape 1
    $$('#shoot-mode button').forEach((b) => (b.onclick = () => {
      this.shoot = b.dataset.m;
      $$('#shoot-mode button').forEach((x) => x.classList.toggle('on', x === b));
      if (this.camOn) { $('#g-body').hidden = this.shoot !== 'body'; $('#g-face').hidden = this.shoot !== 'face'; this.cancelCount(); }
    }));
    $('#btn-cam').onclick = () => { if (!this.camOn) this.startCamera(); };
    $('#shutter').onclick = () => this.capture();
    $('#file-person').onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ''; this.onPersonFile(f); };
    $('#file-selfie').onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ''; this.onPersonFile(f); };
    const consent = $('#consent');
    consent.checked = localStorage.getItem('hyperrel.consent') === '1';
    consent.onchange = () => { localStorage.setItem('hyperrel.consent', consent.checked ? '1' : '0'); this.checkConsent(); };
    $('#btn-retake').onclick = () => { this.person = null; this.result = null; this.item = null; $('#p1-info').hidden = true; $('#p1-next').hidden = true; this.setView('empty'); };
    $('#btn-to2').onclick = () => { if (this.person) this.go(2); };

    // étape 2
    $$('#kind-seg button').forEach((b) => (b.onclick = () => this.setKind(b.dataset.k)));
    $$('#cat-chips button').forEach((b) => (b.onclick = () => this.setCategory(b.dataset.c)));
    $('#file-item').onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ''; this.onItemFile(f); };
    $('#btn-link').onclick = () => this.onLink();
    $('#item-link').onkeydown = (e) => { if (e.key === 'Enter') this.onLink(); };
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => this.onItemFile(e.dataTransfer?.files?.[0]));
    document.addEventListener('paste', (e) => {
      if (this.root.hidden || this.step !== 2) return;
      const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
      if (f) this.onItemFile(f);
    });
    $('#hair-sw').replaceChildren(...[null, ...HAIR].map((h) => {
      const b = document.createElement('button');
      if (h) { b.style.setProperty('--c', h[0]); b.title = h[1]; } else { b.className = 'none on'; b.textContent = '∅'; b.title = 'Garder la couleur d’origine'; }
      b.onclick = () => { this.hair = h; $$('#hair-sw button').forEach((x) => x.classList.toggle('on', x === b)); };
      return b;
    }));
    $('#btn-back1').onclick = () => this.go(1);
    $('#btn-go').onclick = () => this.tryOn();

    // étape 3
    $('#res-sw').replaceChildren(...PALETTE.map((c) => {
      const b = document.createElement('button');
      b.style.setProperty('--c', c[0]); b.dataset.h = c[0]; b.title = c[1];
      b.onclick = () => this.setColor(c[0], c[1], c[2]);
      return b;
    }));
    $('#col-pick').oninput = (e) => this.setColor(e.target.value);
    $('#btn-scan').onclick = () => this.openScan();
    $('#scan-close').onclick = () => this.closeScan();
    $('#btn-recolor').onclick = () => this.recolor();
    $('#btn-dl').onclick = () => this.download();
    $('#btn-share').onclick = () => this.share();
    $('#btn-save').onclick = () => this.saveLook();
    $('#btn-undo').onclick = () => this.undo();
    $('#btn-stack').onclick = () => this.stack();
    $('#btn-again').onclick = () => { this.item = null; this.result = null; this.history = []; $('#pip').hidden = true; this.go(2); };
    $('#btn-newphoto').onclick = () => { this.person = null; this.result = null; this.item = null; this.history = []; $('#p1-info').hidden = true; $('#p1-next').hidden = true; this.go(1); };

    // curseur avant / après
    const cmp = $('#cmp');
    let drag = false;
    const move = (e) => { const r = cmp.getBoundingClientRect(); this.reveal?.kill(); this.setCmp(((e.clientX - r.left) / r.width) * 100); };
    cmp.addEventListener('pointerdown', (e) => { drag = true; cmp.setPointerCapture(e.pointerId); move(e); });
    cmp.addEventListener('pointermove', (e) => { if (drag) move(e); });
    ['pointerup', 'pointercancel'].forEach((ev) => cmp.addEventListener(ev, () => { drag = false; }));
    document.addEventListener('keydown', (e) => {
      if (this.root.hidden || this.step !== 3 || !/^Arrow(Left|Right)$/.test(e.key)) return;
      this.setCmp((this.cmpX ?? 100) + (e.key === 'ArrowLeft' ? -6 : 6));
    });
  }
}
