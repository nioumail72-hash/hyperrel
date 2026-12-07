// MediaPipe Tasks Vision : pose (épaules/hanches), visage (468 repères) et mains (gestes).
// Fichiers servis en local (/wasm, /models) quand ils sont présents, sinon repli sur les CDN.
import { FilesetResolver, PoseLandmarker, FaceLandmarker, HandLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';

const G = 'https://storage.googleapis.com/mediapipe-models';
export const MODELS = {
  pose: ['/models/pose_landmarker_lite.task', `${G}/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task`],
  face: ['/models/face_landmarker.task', `${G}/face_landmarker/face_landmarker/float16/latest/face_landmarker.task`],
  hand: ['/models/hand_landmarker.task', `${G}/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task`],
  seg: ['/models/selfie_multiclass_256x256.tflite', `${G}/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`],
};
const WASM_LOCAL = '/wasm';
const WASM_REMOTE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${__MP_VERSION__}/wasm`;

let filesetPromise;
function fileset() {
  filesetPromise ||= (async () => {
    try {
      const r = await fetch(WASM_LOCAL + '/vision_wasm_internal.wasm', { method: 'HEAD' });
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || ct.includes('html')) throw new Error('wasm local absent');
      return await FilesetResolver.forVisionTasks(WASM_LOCAL);
    } catch {
      return await FilesetResolver.forVisionTasks(WASM_REMOTE);
    }
  })();
  return filesetPromise;
}

async function create(Cls, key, options) {
  const fs = await fileset();
  let last;
  for (const src of MODELS[key]) {
    for (const delegate of ['GPU', 'CPU']) {
      try {
        return await Cls.createFromOptions(fs, { baseOptions: { modelAssetPath: src, delegate }, ...options });
      } catch (e) { last = e; }
    }
  }
  throw last || new Error('Chargement impossible : ' + key);
}

export class Vision {
  constructor() {
    this.pose = null; this.face = null; this.hand = null;
    this.errors = {};
    this.n = 0;
    this.ts = { pose: 0, face: 0, hand: 0 };
    this.last = { pose: null, face: null, hand: null };
    this.fps = 0; this._f = 0; this._t = performance.now();
  }

  /** Charge les modèles en parallèle. `onStep(label)` est appelé à chaque modèle prêt. */
  async init(onStep = () => {}) {
    const jobs = [
      ['pose', () => create(PoseLandmarker, 'pose', { runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 }), 'Corps'],
      ['face', () => create(FaceLandmarker, 'face', { runningMode: 'VIDEO', numFaces: 1, minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5 }), 'Visage'],
      ['hand', () => create(HandLandmarker, 'hand', { runningMode: 'VIDEO', numHands: 1, minHandDetectionConfidence: 0.55, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 }), 'Mains'],
    ];
    await Promise.all(
      jobs.map(async ([k, fn, label]) => {
        try { this[k] = await fn(); onStep(label, true); }
        catch (e) { this.errors[k] = e; console.warn('[vision]', k, e); onStep(label, false); }
      })
    );
    return this;
  }

  get ready() { return !!(this.pose || this.face); }

  /** Détecte corps + visage sur une photo fixe (mode IMAGE), puis remet les modèles en mode vidéo. */
  async still(canvas) {
    const out = { pose: null, face: null };
    const run = async (lm, pick) => {
      if (!lm) return null;
      try {
        await lm.setOptions({ runningMode: 'IMAGE' });
        return pick(lm.detect(canvas));
      } catch (e) {
        console.warn('[vision] photo', e);
        return null;
      } finally {
        try { await lm.setOptions({ runningMode: 'VIDEO' }); } catch { /* ignoré */ }
      }
    };
    out.pose = await run(this.pose, (r) => (r.landmarks?.[0] ? { lm: r.landmarks[0] } : null));
    out.face = await run(this.face, (r) => (r.faceLandmarks?.[0] ? { lm: r.faceLandmarks[0] } : null));
    return out;
  }

  /** Un seul modèle par image (tourniquet) pour tenir 30 i/s sur mobile. */
  process(video, now, want) {
    this.n++;
    const seq = [];
    if (want.pose && this.pose) seq.push('pose');
    if (want.hand && this.hand) seq.push('hand');
    if (want.face && this.face) seq.push('face');
    if (want.hand && this.hand) seq.push('hand');
    if (!seq.length) return this.last;
    const slot = seq[this.n % seq.length];
    const ts = Math.max(now, this.ts[slot] + 1);
    this.ts[slot] = ts;
    try {
      if (slot === 'pose') {
        const r = this.pose.detectForVideo(video, ts);
        this.last.pose = r.landmarks?.[0] ? { lm: r.landmarks[0], t: now } : this.fresh(this.last.pose, now);
      } else if (slot === 'face') {
        const r = this.face.detectForVideo(video, ts);
        this.last.face = r.faceLandmarks?.[0] ? { lm: r.faceLandmarks[0], t: now } : this.fresh(this.last.face, now);
      } else {
        const r = this.hand.detectForVideo(video, ts);
        this.last.hand = r.landmarks?.[0] ? { lm: r.landmarks[0], t: now } : this.fresh(this.last.hand, now);
      }
    } catch (e) {
      console.warn('[vision] détection', slot, e);
    }
    this._f++;
    if (now - this._t > 1000) { this.fps = this._f; this._f = 0; this._t = now; }
    return this.last;
  }

  /** Garde le dernier résultat ~350 ms (détection intermittente), puis l'oublie. */
  fresh(prev, now) { return prev && now - prev.t < 350 ? prev : null; }
}

let segPromise;
/** Segmenteur multi-classes (fond, cheveux, peau, visage, vêtements) — chargé à la demande. */
export function getSegmenter() {
  segPromise ||= create(ImageSegmenter, 'seg', { runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: false }).catch((e) => {
    segPromise = null;
    throw e;
  });
  return segPromise;
}
