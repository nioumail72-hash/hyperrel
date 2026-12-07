// Studio d'essayage : caméra, IA, scène 3D, catalogue, couleur, gestes, import, looks, photo.
import { gsap } from 'gsap';
import { Stage } from './stage.js';
import { Vision } from './vision.js';
import { Gestures } from './gestures.js';
import { ColorSense } from './colorsense.js';
import { Calibrator } from './calibrate.js';
import { MockSource } from './mock.js';
import { BUILTIN, prepareItem, svgDataUri, textureFromCanvas } from './assets.js';
import { extractItem, fetchFromLink, imageFromBlob, hasAlpha, DEFAULT_CFG } from './importer.js';
import { $, $$, clamp, toast, canvasFrom, sleep } from './util.js';

const SWATCH = {
  garment: ['#ff5a2c', '#f2a900', '#c1121f', '#e63983', '#7b2cbf', '#2f6bff', '#0aa59a', '#2e8b57', '#111111', '#f5f1ea', '#8d5b3d', '#a3b18a'],
  wig: ['#0f0a08', '#2a1b14', '#3a1d12', '#6b2d14', '#a05a2c', '#d6a757', '#e8d9b5', '#b0303a', '#7b2cbf', '#2f6bff', '#e63983', '#7f7f86'],
};

const LS = { cal: 'hyperrel.cal', looks: 'hyperrel.looks', custom: 'hyperrel.custom' };
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

export class Studio {
  constructor() {
    this.root = $('#studio');
    this.stage = null;
    this.vision = null;
    this.mock = null;
    this.video = null;
    this.stream = null;
    this.source = 'live'; // live | photo | demo
    this.mode = 'garment';
    this.items = new Map();
    this.active = { garment: null, wig: null };
    this.scanning = false;
    this.photo = null; // { canvas, pose, face }
    this.running = false;
    this.bound = false;
    this.frame = { pose: null, face: null, hand: null };
    this.calib = null;
    this.calibDone = null;
  }

  // ───────────────────────── ouverture / fermeture ─────────────────────────
  async open({ demo = false, photo = false } = {}) {
    this.root.hidden = false;
    document.body.classList.add('studio-open');
    gsap.fromTo(this.root, { clipPath: 'circle(0% at 50% 85%)' }, { clipPath: 'circle(150% at 50% 85%)', duration: 0.9, ease: 'power3.inOut' });
    this.bind();
    this.setLoader('Démarrage…', 0.05);
    try {
      if (!this.stage) this.stage = new Stage($('#stage'));
      if (!this.items.size) await this.loadCatalog();
      if (demo) await this.startDemo();
      else if (photo) await this.startPhoto();
      else await this.startCamera();
    } catch (e) {
      console.error(e);
      this.fail(e);
      return;
    }
    this.hideLoader();
    this.start();
  }

  close() {
    this.running = false;
    this.stopStream();
    this.calib?.close();
    gsap.to(this.root, {
      clipPath: 'circle(0% at 50% 85%)', duration: 0.6, ease: 'power3.inOut',
      onComplete: () => { this.root.hidden = true; document.body.classList.remove('studio-open'); this.root.style.clipPath = ''; },
    });
    this.onClose?.();
  }

  stopStream() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  setLoader(text, p) {
    const L = $('#loader');
    L.hidden = false;
    $('#loader-text').textContent = text;
    $('#loader-bar i').style.transform = `scaleX(${clamp(p, 0, 1)})`;
    $('#loader-actions').innerHTML = '';
  }
  hideLoader() {
    const L = $('#loader');
    gsap.to(L, { opacity: 0, duration: 0.4, onComplete: () => { L.hidden = true; L.style.opacity = ''; } });
  }

  fail(e) {
    this.setLoader(e.userMessage || 'Impossible de démarrer.', 0);
    const a = $('#loader-actions');
    a.innerHTML = `<button class="btn" id="ld-photo">Essayer sur une photo</button><button class="btn ghost" id="ld-retry">Réessayer</button>`;
    $('#ld-photo').onclick = () => this.open({ photo: true });
    $('#ld-retry').onclick = () => this.open();
  }

  // ───────────────────────── sources ─────────────────────────
  async startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('no-media'), { userMessage: 'Ton navigateur ne permet pas l’accès caméra (HTTPS requis).' });
    }
    this.setLoader('Autorise la caméra…', 0.15);
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (e) {
      const denied = e.name === 'NotAllowedError' || e.name === 'SecurityError';
      throw Object.assign(e, { userMessage: denied ? 'Caméra refusée. Autorise-la dans ton navigateur, ou teste la démo.' : 'Aucune caméra disponible sur cet appareil.' });
    }
    const v = this.video || (this.video = Object.assign(document.createElement('video'), { playsInline: true, muted: true, autoplay: true }));
    v.srcObject = this.stream;
    await v.play();
    await new Promise((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', r, { once: true })));
    this.source = 'live';
    this.stage.setSource({ el: v, kind: 'video', w: v.videoWidth, h: v.videoHeight });
    this.stage.setMirror(true);
    this.gest.mirror = true;

    try { await this.ensureVision(); } catch (e) { this.stopStream(); throw e; }
    if (!this.vision.hand) toast('Gestes de la main indisponibles — la souris/le doigt fonctionnent.');
  }

  /** Charge (ou recharge après un échec) les modèles IA. */
  async ensureVision() {
    if (this.vision && !this.vision.ready) this.vision = null;
    if (!this.vision) {
      this.setLoader('Chargement de l’IA (corps, visage, mains)…', 0.45);
      this.vision = new Vision();
      let done = 0;
      await this.vision.init(() => this.setLoader('Chargement de l’IA…', 0.45 + 0.15 * ++done));
    }
    if (!this.vision.ready) {
      throw Object.assign(new Error('models'), { userMessage: 'Les modèles IA n’ont pas pu être chargés (connexion ?).' });
    }
  }

  /** Essayage sur une photo de la personne (galerie ou selfie) : pas de caméra en direct. */
  async startPhoto() {
    this.stopStream();
    this.source = 'photo';
    this.stage.setMirror(false);
    await this.ensureVision();
    this.hideLoader();
    if (!this.photo) this.showPhotoPicker();
  }

  showPhotoPicker(msg = '') {
    $('#photo-msg').textContent = msg;
    $('#photo-pick').hidden = false;
  }

  async usePhoto(file) {
    const msg = $('#photo-msg');
    msg.textContent = 'Analyse de la photo…';
    try {
      await this.ensureVision();
      const canvas = await imageFromBlob(file);
      const r = await this.vision.still(canvas);
      if (!r.pose && !r.face) { msg.textContent = 'Je ne vois personne sur cette photo. Essaie une photo de face, bien éclairée.'; return; }
      this.photo = { canvas, pose: r.pose?.lm || null, face: r.face?.lm || null };
      this.setSourceMode('photo', { mirror: false });
      $('#photo-pick').hidden = true;
      this.hideLoader();
      if (this.mode === 'garment' && !r.pose) toast('Corps non détecté : essaie une photo plus en retrait, ou passe aux perruques.');
      else if (this.mode === 'wig' && !r.face) toast('Visage non détecté : essaie une photo de face.');
      else toast('Photo prête — choisis un article, glisse pour tourner');
    } catch (e) {
      console.warn(e);
      msg.textContent = e.userMessage || 'Photo illisible, essaie une autre image.';
    }
  }

  async startDemo() {
    this.stopStream();
    this.mock = this.mock || new MockSource();
    this.source = 'demo';
    this.stage.setSource({ el: this.mock.canvas, kind: 'canvas', w: this.mock.w, h: this.mock.h });
    this.stage.setMirror(false);
    this.gest.mirror = false;
    toast('Mode démo : un mannequin simulé. Utilise la caméra pour de vrai.');
  }

  // ───────────────────────── catalogue ─────────────────────────
  async loadCatalog() {
    const defs = [...BUILTIN];
    for (const c of jget(LS.custom, [])) {
      try {
        const img = new Image(); img.src = c.data; await img.decode();
        const canvas = canvasFrom(img.naturalWidth, img.naturalHeight); canvas.getContext('2d').drawImage(img, 0, 0);
        defs.push({ id: c.id, name: c.name, kind: c.kind, canvas, cfg: c.cfg, tint: c.tint, tintAmt: c.tintAmt, custom: true });
      } catch { /* ignoré */ }
    }
    try {
      const r = await fetch('/catalog.json', { cache: 'no-cache' });
      if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
        for (const d of await r.json()) {
          try {
            const img = new Image(); img.crossOrigin = 'anonymous'; img.src = d.src; await img.decode();
            const canvas = canvasFrom(img.naturalWidth, img.naturalHeight); canvas.getContext('2d').drawImage(img, 0, 0);
            defs.push({ id: 'cat-' + d.id, name: d.name, kind: d.kind, canvas, cfg: d.cfg || DEFAULT_CFG[d.kind], tint: d.tint || '#ffffff', tintAmt: d.tintAmt ?? 0, price: d.price });
          } catch { /* ignoré */ }
        }
      }
    } catch { /* pas de catalogue marchand */ }
    for (const d of defs) this.items.set(d.id, await prepareItem(d));
    this.buildCatalogUI();
  }

  kindsOf(mode) { return mode === 'wig' ? ['wig'] : ['top', 'dress']; }

  buildCatalogUI() {
    const row = $('#cat-row');
    const list = [...this.items.values()].filter((i) => this.kindsOf(this.mode).includes(i.kind));
    const slot = this.mode === 'wig' ? 'wig' : 'garment';
    row.innerHTML =
      `<button class="card none ${this.active[slot] ? '' : 'on'}" data-id="" aria-label="Aucun"><span class="thumb"><i>∅</i></span><b>Aucun</b></button>` +
      list.map((it) => `<button class="card ${this.active[slot]?.id === it.id ? 'on' : ''}" data-id="${it.id}"><span class="thumb"><img alt="" src="${it.svg ? svgDataUri(it.svg) : it.canvas.toDataURL('image/webp', 0.6)}"></span><b>${it.name}</b></button>`).join('') +
      `<button class="card add" id="btn-import"><span class="thumb"><i>＋</i></span><b>Importer</b></button>`;
    $('#btn-import').onclick = () => this.openImport();
    $$('.card[data-id]', row).forEach((b) => (b.onclick = () => this.select(b.dataset.id)));
    gsap.from('#cat-row .card', { y: 14, opacity: 0, duration: 0.4, stagger: 0.03, ease: 'power2.out' });
    this.refreshColorUI();
  }

  select(id) {
    const slot = this.mode === 'wig' ? 'wig' : 'garment';
    if (!id) {
      this.stage.clearSlot(slot);
      this.active[slot] = null;
    } else {
      const it = this.items.get(id);
      if (!it) return;
      // un haut remplace une robe et inversement (même emplacement)
      this.stage.setItem(it);
      this.active[slot] = it;
    }
    $$('#cat-row .card[data-id]').forEach((b) => b.classList.toggle('on', b.dataset.id === (this.active[slot]?.id || '')));
    this.refreshColorUI();
    this.refreshAdjustUI();
  }

  cur() { return this.active[this.mode === 'wig' ? 'wig' : 'garment']; }

  setMode(mode) {
    this.mode = mode;
    $$('#mode-seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    this.buildCatalogUI();
    this.refreshAdjustUI();
    toast(mode === 'wig' ? 'Perruques : le visage est suivi en direct' : 'Vêtements : place-toi à ~1,5 m');
  }

  // ───────────────────────── couleur ─────────────────────────
  refreshColorUI() {
    const sw = $('#sw');
    sw.innerHTML = SWATCH[this.mode === 'wig' ? 'wig' : 'garment'].map((c) => `<button style="--c:${c}" data-c="${c}" aria-label="${c}"></button>`).join('');
    $$('#sw button').forEach((b) => (b.onclick = () => this.setColor(b.dataset.c)));
    const it = this.cur();
    $('#tint-amt').value = Math.round((it?.tintAmt ?? 0) * 100);
    $('#col-pick').value = it?.tint || '#ffffff';
    $('#tint-amt').disabled = !it;
  }

  setColor(hex, { announce = false } = {}) {
    const it = this.cur();
    if (!it) { toast('Choisis d’abord un article'); return; }
    it.tint = hex;
    if (it.tintAmt < 0.05) it.tintAmt = 0.9;
    this.stage.applyTint(it);
    $('#tint-amt').value = Math.round(it.tintAmt * 100);
    $('#col-pick').value = hex;
    $$('#sw button').forEach((b) => b.classList.toggle('on', b.dataset.c === hex));
    if (announce) {
      const r = $('#reticle');
      gsap.fromTo(r, { scale: 1.25 }, { scale: 1, duration: 0.5, ease: 'back.out(3)' });
      toast('Couleur appliquée : ' + hex.toUpperCase());
    }
  }

  setScanning(on) {
    this.scanning = on;
    $('#btn-scan').classList.toggle('on', on);
    $('#reticle').hidden = !on;
    if (on) {
      if (this.source !== 'live') { toast('Le scanner utilise la caméra : passe en mode caméra.'); this.setScanning(false); return; }
      this.colorSense.reset();
      toast('Présente un objet de couleur dans le viseur, ne bouge pas ~1 s');
    }
  }

  // ───────────────────────── réglages ─────────────────────────
  refreshAdjustUI() {
    const it = this.cur();
    $('#adj-scale').value = Math.round((it?.adjust.scale ?? 1) * 100);
    $('#adj-dy').value = Math.round((it?.adjust.dy ?? 0) * 100);
    $('#adj-scale').disabled = $('#adj-dy').disabled = !it;
  }

  // ───────────────────────── import ─────────────────────────
  openImport() {
    const dlg = $('#dlg-import');
    this.imp = { canvas: null, kind: this.mode === 'wig' ? 'wig' : 'top', mode: 'person', tol: 42 };
    $('#imp-link').value = '';
    $('#imp-msg').textContent = '';
    $('#imp-preview').innerHTML = '<span>Aucune image</span>';
    $('#imp-add').disabled = true;
    this.syncImportChips();
    dlg.showModal?.() ?? dlg.setAttribute('open', '');
  }

  syncImportChips() {
    $$('#imp-kind button').forEach((b) => b.classList.toggle('on', b.dataset.k === this.imp.kind));
    $$('#imp-how button').forEach((b) => b.classList.toggle('on', b.dataset.h === this.imp.mode));
    $('#imp-tol-wrap').hidden = this.imp.mode !== 'flat';
  }

  async setImportImage(canvas) {
    this.imp.canvas = canvas;
    this.imp.mode = hasAlpha(canvas) ? 'alpha' : (this.imp.kind === 'wig' ? 'person' : this.imp.mode);
    this.syncImportChips();
    await this.runExtract();
  }

  async runExtract() {
    const o = this.imp;
    if (!o.canvas) return;
    const msg = $('#imp-msg');
    msg.textContent = o.mode === 'person' ? 'Analyse IA en cours…' : 'Détourage…';
    $('#imp-add').disabled = true;
    try {
      const r = await extractItem(o.canvas, { kind: o.kind, mode: o.mode, tol: o.tol });
      o.result = r;
      const pv = $('#imp-preview');
      pv.innerHTML = '';
      const c = r.canvas;
      const img = new Image();
      img.src = c.toDataURL('image/png');
      pv.appendChild(img);
      msg.textContent = o.mode === 'person' ? 'Vérifie le résultat. Sinon essaie « Fond uni » ou une photo plus nette.' : 'Résultat prêt.';
      $('#imp-add').disabled = false;
    } catch (e) {
      console.warn(e);
      o.result = null;
      $('#imp-preview').innerHTML = '<span>—</span>';
      msg.textContent = o.mode === 'person' && !this.vision?.ready
        ? 'L’extraction IA a besoin du modèle de segmentation (connexion requise).'
        : e.message || 'Extraction impossible.';
    }
  }

  async addImported() {
    const { result, kind } = this.imp;
    if (!result) return;
    const id = 'my-' + Date.now().toString(36);
    const name = kind === 'wig' ? 'Ma perruque' : kind === 'dress' ? 'Ma robe' : 'Mon haut';
    const item = await prepareItem({ id, name, kind, canvas: result.canvas, cfg: result.cfg, tint: '#ffffff', tintAmt: 0, custom: true });
    this.items.set(id, item);
    // sauvegarde (réduite) pour la prochaine visite
    const sm = canvasFrom(Math.min(512, result.canvas.width), (Math.min(512, result.canvas.width) * result.canvas.height) / result.canvas.width);
    sm.getContext('2d').drawImage(result.canvas, 0, 0, sm.width, sm.height);
    const list = jget(LS.custom, []).slice(-9);
    list.push({ id, name, kind, cfg: result.cfg, tint: '#ffffff', tintAmt: 0, data: sm.toDataURL('image/webp', 0.8) });
    if (!jset(LS.custom, list)) toast('Article ajouté (stockage local plein : il ne sera pas gardé).');
    $('#dlg-import').close?.();
    this.setMode(kind === 'wig' ? 'wig' : 'garment');
    this.select(id);
    toast('Ajouté — ajuste la taille dans l’onglet « Ajuster »');
  }

  // ───────────────────────── looks / photo ─────────────────────────
  async shoot() {
    const c = this.stage.capture('hyperrel');
    const f = $('#flash');
    gsap.fromTo(f, { opacity: 0.9 }, { opacity: 0, duration: 0.45, ease: 'power2.out' });
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    this.lastShot = { canvas: c, blob };
    const dlg = $('#dlg-shot');
    $('#shot-img').src = URL.createObjectURL(blob);
    dlg.showModal?.() ?? dlg.setAttribute('open', '');
  }

  async shareShot() {
    const { blob } = this.lastShot || {};
    if (!blob) return;
    const file = new File([blob], 'mon-look-hyperrel.jpg', { type: 'image/jpeg' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Mon look', text: 'Mon essayage sur Hyperrel' }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    this.downloadShot();
  }

  downloadShot() {
    const { blob } = this.lastShot || {};
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'mon-look-hyperrel.jpg'; a.click();
    toast('Photo enregistrée');
  }

  saveLook() {
    const c = this.lastShot?.canvas || this.stage.capture('');
    const t = canvasFrom(160, (160 * c.height) / c.width);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    const snap = (it) => it && { id: it.id, tint: it.tint, tintAmt: it.tintAmt, adjust: { ...it.adjust } };
    const looks = jget(LS.looks, []);
    looks.unshift({ at: Date.now(), thumb: t.toDataURL('image/jpeg', 0.7), garment: snap(this.active.garment), wig: snap(this.active.wig) });
    jset(LS.looks, looks.slice(0, 12));
    this.renderLooks();
    toast('Look enregistré');
  }

  renderLooks() {
    const looks = jget(LS.looks, []);
    const box = $('#looks-list');
    box.innerHTML = looks.length
      ? looks.map((l, i) => `<button class="look" data-i="${i}"><img alt="" src="${l.thumb}"></button>`).join('')
      : '<p class="muted">Aucun look enregistré. Prends une photo puis « Enregistrer ».</p>';
    $$('#looks-list .look').forEach((b) => (b.onclick = () => this.applyLook(looks[+b.dataset.i])));
  }

  applyLook(l) {
    for (const slot of ['garment', 'wig']) {
      const s = l[slot];
      const it = s && this.items.get(s.id);
      if (it) {
        Object.assign(it, { tint: s.tint, tintAmt: s.tintAmt, adjust: { ...s.adjust } });
        this.stage.setItem(it); this.stage.applyTint(it); this.active[slot] = it;
      } else if (!s) { this.stage.clearSlot(slot); this.active[slot] = null; }
    }
    this.buildCatalogUI(); this.refreshAdjustUI();
    toast('Look appliqué');
  }

  // ───────────────────────── mode photo (modèle réel) ─────────────────────────
  setSourceMode(mode, { mirror } = {}) {
    const btn = $('#btn-photo');
    if (mode === 'photo') {
      if (!this.photo) { this.showPhotoPicker(); return; }
      this.source = 'photo';
      const c = this.photo.canvas;
      this.stage.setSource({ el: c, kind: 'canvas', w: c.width, h: c.height });
      if (mirror !== undefined) this.stage.setMirror(mirror);
      this.gest.stop();
      btn.classList.add('on'); btn.textContent = 'Caméra';
    } else if (this.stream || !this.mock) {
      btn.classList.remove('on'); btn.textContent = 'Ma photo';
      if (this.stream) {
        this.source = 'live';
        this.stage.setSource({ el: this.video, kind: 'video', w: this.video.videoWidth, h: this.video.videoHeight });
        this.stage.setMirror(true);
      } else {
        this.setLoader('Démarrage de la caméra…', 0.2);
        this.startCamera().then(() => this.hideLoader()).catch((e) => { this.hideLoader(); toast(e.userMessage || 'Caméra indisponible'); });
      }
    } else if (this.mock) {
      this.source = 'demo';
      this.stage.setSource({ el: this.mock.canvas, kind: 'canvas', w: this.mock.w, h: this.mock.h });
      btn.classList.remove('on'); btn.textContent = 'Ma photo';
    }
  }

  // ───────────────────────── calibrage ─────────────────────────
  openCalib() {
    if (this.source === 'demo') { toast('Le calibrage demande la caméra.'); return; }
    if (this.source === 'photo' || !this.stream) { toast('Le calibrage se fait avec la caméra en direct.'); this.setSourceMode('live'); return; }
    this.calib.open(this.mode === 'wig' ? 'face' : 'upper');
  }

  grabShot() {
    const v = this.video;
    if (!v?.videoWidth) return null;
    const c = canvasFrom(v.videoWidth, v.videoHeight);
    c.getContext('2d').drawImage(v, 0, 0);
    const f = this.vision.last;
    return { canvas: c, pose: f.pose?.lm ? f.pose.lm.map((p) => ({ ...p })) : null, face: f.face?.lm ? f.face.lm.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null };
  }

  // ───────────────────────── liaisons UI ─────────────────────────
  bind() {
    if (this.bound) return;
    this.bound = true;

    this.gest = new Gestures({
      rotate: (d) => this.stage?.rotateBy(d),
      release: (v) => this.stage?.spin(v),
      swipe: (dir) => this.cycle(dir),
      fist: (p) => this.fistRing(p),
      capture: () => this.shoot(),
      cursor: (c) => this.cursor(c),
    });
    this.colorSense = new ColorSense(
      (hex) => this.setColor(hex, { announce: true }),
      (p, live) => { const r = $('#reticle'); r.style.setProperty('--p', p); r.style.setProperty('--live', live); }
    );
    this.calib = new Calibrator($('#calib'), {
      getFrame: () => this.frame,
      grabShot: () => this.grabShot(),
      flash: () => gsap.fromTo($('#flash'), { opacity: 0.9 }, { opacity: 0, duration: 0.45 }),
      onModeChosen: (m) => this.setMode(m === 'face' ? 'wig' : 'garment'),
      onCancel: () => {},
      onDone: (res, opt) => {
        this.photo = res.shots[0] || null;
        if (opt?.photo && this.photo) this.setSourceMode('photo');
        this.cal = res;
        if (res.skin) {
          jset(LS.cal, { skin: res.skin, size: res.size, mode: res.mode });
          this.showSuggest(res.skin.palette);
        }
        toast('Modèle prêt — choisis un article');
      },
    });

    $('#st-back').onclick = () => this.close();
    $$('#mode-seg button').forEach((b) => (b.onclick = () => this.setMode(b.dataset.mode)));
    $('#btn-mirror').onclick = () => { this.stage.setMirror(!this.stage.mirror); this.gest.mirror = this.stage.mirror; };
    $('#btn-photo').onclick = () => this.setSourceMode(this.source === 'photo' ? 'live' : 'photo');
    const onPhoto = async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) await this.usePhoto(f); };
    $('#photo-file').onchange = onPhoto;
    $('#photo-selfie').onchange = onPhoto;
    $('#photo-close').onclick = () => { $('#photo-pick').hidden = true; };
    $('#btn-newphoto').onclick = () => this.showPhotoPicker();
    $('#btn-shot').onclick = () => this.shoot();
    $('#btn-recal').onclick = () => this.openCalib();
    $('#btn-scan').onclick = () => this.setScanning(!this.scanning);
    $('#col-pick').oninput = (e) => this.setColor(e.target.value);
    $('#tint-amt').oninput = (e) => { const it = this.cur(); if (!it) return; it.tintAmt = e.target.value / 100; this.stage.applyTint(it); };
    $('#adj-scale').oninput = (e) => { const it = this.cur(); if (it) it.adjust.scale = e.target.value / 100; };
    $('#adj-dy').oninput = (e) => { const it = this.cur(); if (it) it.adjust.dy = e.target.value / 100; };
    $('#btn-yaw').onclick = () => this.stage.resetYaw();
    $('#btn-spin').onclick = () => this.stage.spin(0.09);
    const cmp = $('#btn-compare');
    const hold = (v) => { if (this.stage) this.stage.hideItems = v; };
    cmp.onpointerdown = () => hold(true);
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) cmp.addEventListener(ev, () => hold(false));
    $('#btn-save-look').onclick = () => this.saveLook();
    $$('#tabs button').forEach((b) => (b.onclick = () => {
      $$('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
      $$('.tabpane').forEach((p) => (p.hidden = p.id !== 'tab-' + b.dataset.t));
      if (b.dataset.t === 'looks') this.renderLooks();
    }));

    // Glisser au doigt / à la souris = rotation
    const st = $('#stage');
    let drag = null;
    st.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.calib, button, input, label')) return; // ne pas voler les clics des surcouches
      drag = { x: e.clientX, v: 0 };
      st.setPointerCapture(e.pointerId);
    });
    st.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const d = ((e.clientX - drag.x) / st.clientWidth) * Math.PI * 1.6;
      drag.x = e.clientX; drag.v = drag.v * 0.5 + d * 0.5;
      this.stage.rotateBy(d);
    });
    const end = () => { if (drag) { this.stage.spin(drag.v); drag = null; } };
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    st.addEventListener('dblclick', () => this.stage.resetYaw());

    // Import
    const dlg = $('#dlg-import');
    $('#imp-close').onclick = () => dlg.close?.() ?? dlg.removeAttribute('open');
    $('#imp-file').onchange = async (e) => { const f = e.target.files?.[0]; if (f) { try { await this.setImportImage(await imageFromBlob(f)); } catch { $('#imp-msg').textContent = 'Image illisible.'; } } e.target.value = ''; };
    $('#imp-go').onclick = async () => {
      $('#imp-msg').textContent = 'Récupération…';
      try { await this.setImportImage(await fetchFromLink($('#imp-link').value)); } catch (e) { $('#imp-msg').textContent = e.message; }
    };
    $$('#imp-kind button').forEach((b) => (b.onclick = async () => { this.imp.kind = b.dataset.k; if (b.dataset.k === 'wig' && this.imp.mode === 'flat') this.imp.mode = 'person'; this.syncImportChips(); await this.runExtract(); }));
    $$('#imp-how button').forEach((b) => (b.onclick = async () => { this.imp.mode = b.dataset.h; this.syncImportChips(); await this.runExtract(); }));
    let tolT;
    $('#imp-tol').oninput = (e) => { this.imp.tol = +e.target.value; clearTimeout(tolT); tolT = setTimeout(() => this.runExtract(), 160); };
    $('#imp-add').onclick = () => this.addImported();
    const dz = $('#imp-drop');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', async (e) => { e.preventDefault(); dz.classList.remove('over'); const f = e.dataTransfer.files?.[0]; if (f) await this.setImportImage(await imageFromBlob(f)); });
    window.addEventListener('paste', async (e) => {
      if (!dlg.open) return;
      const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
      if (f) await this.setImportImage(await imageFromBlob(f));
    });

    // Photo
    const sd = $('#dlg-shot');
    $('#shot-close').onclick = () => sd.close?.() ?? sd.removeAttribute('open');
    $('#shot-share').onclick = () => this.shareShot();
    $('#shot-dl').onclick = () => this.downloadShot();
    $('#shot-save').onclick = () => { this.saveLook(); sd.close?.(); };

    const cal = jget(LS.cal, null);
    if (cal?.skin) this.showSuggest(cal.skin.palette);
  }

  showSuggest(palette) {
    const box = $('#suggest');
    box.hidden = false;
    $('#suggest div').innerHTML = palette.map((c) => `<button style="--c:${c}" data-c="${c}" aria-label="${c}"></button>`).join('');
    $$('#suggest button').forEach((b) => (b.onclick = () => this.setColor(b.dataset.c)));
  }

  cycle(dir) {
    const slot = this.mode === 'wig' ? 'wig' : 'garment';
    const list = [...this.items.values()].filter((i) => this.kindsOf(this.mode).includes(i.kind));
    if (!list.length) return;
    const i = list.findIndex((x) => x.id === this.active[slot]?.id);
    const n = list[(i + dir + list.length) % list.length];
    this.select(n.id);
    toast(n.name);
    const row = $('#cat-row .card.on');
    row?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }

  cursor(c) {
    const el = $('#hand-cursor');
    if (!c) { el.classList.remove('show'); return; }
    el.classList.add('show');
    el.classList.toggle('pinch', c.pinching);
    el.classList.toggle('open', c.open);
    el.style.left = c.x * 100 + '%';
    el.style.top = c.y * 100 + '%';
  }

  fistRing(p) {
    const el = $('#hand-cursor');
    el.style.setProperty('--fist', p);
  }

  // ───────────────────────── boucle ─────────────────────────
  start() {
    if (this.running) return;
    this.running = true;
    this.buildCatalogUI();
    if (!this.active.garment && !this.active.wig) { this.select(this.mode === 'wig' ? 'afro' : 'tee'); }
    this.refreshAdjustUI();
    if (!this.cal && this.source === 'live') {
      const stored = jget(LS.cal, null);
      if (!stored) this.openCalib();
    }
    const loop = (now) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      this.step(now);
    };
    requestAnimationFrame(loop);
  }

  step(now) {
    let frame = this.frame;
    if (this.source === 'live' && this.vision && this.video.readyState >= 2) {
      const calibrating = this.calib.state === 'run';
      const want = {
        pose: !!this.active.garment || (calibrating && this.calib.mode !== 'face') || this.mode === 'garment',
        face: !!this.active.wig || calibrating || this.mode === 'wig',
        hand: !calibrating && !!this.vision.hand,
      };
      const r = this.vision.process(this.video, now, want);
      frame = this.frame = { pose: r.pose, face: r.face, hand: r.hand };
      if (!calibrating) this.gest.update(r.hand, now);
      if (this.scanning) this.colorSense.update(this.video, now);
    } else if (this.source === 'demo') {
      frame = this.frame = this.mock.frame(now);
    } else if (this.source === 'photo') {
      frame = this.photo
        ? { pose: this.photo.pose ? { lm: this.photo.pose } : null, face: this.photo.face ? { lm: this.photo.face } : null }
        : { pose: null, face: null };
    }
    this.calib.update(now);
    this.stage.update(frame);
    this.stage.render();
    this.hud(frame);
  }

  hud(frame) {
    const slotNeeds = this.mode === 'wig' ? 'face' : 'body';
    const ok = this.stage.status[slotNeeds];
    const hint = $('#track-hint');
    const show = !ok && this.cur() && this.calib.state !== 'run';
    if (hint.hidden === show) hint.hidden = !show;
    if (show) hint.textContent = this.mode === 'wig' ? 'Montre ton visage à la caméra' : 'Place-toi face caméra : épaules et hanches visibles';
  }
}
