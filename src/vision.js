// MediaPipe Tasks Vision : sert uniquement à GUIDER la prise de photo (corps entier ? visage de face ?)
// et à reconnaître le type de photo. Tout tourne dans le navigateur, rien n'est envoyé.
// Fichiers servis en local (/wasm, /models) quand ils sont présents, sinon repli sur les CDN.
import { FilesetResolver, PoseLandmarker, FaceLandmarker } from '@mediapipe/tasks-vision';

const G = 'https://storage.googleapis.com/mediapipe-models';
export const MODELS = {
  pose: ['/models/pose_landmarker_lite.task', `${G}/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task`],
  face: ['/models/face_landmarker.task', `${G}/face_landmarker/face_landmarker/float16/latest/face_landmarker.task`],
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
    this.pose = null; this.face = null;
    this.ts = { pose: 0, face: 0 };
  }

  /** Charge les deux modèles en parallèle ; un échec n'est pas bloquant (l'app fonctionne sans guidage). */
  async init() {
    const jobs = [
      ['pose', () => create(PoseLandmarker, 'pose', { runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 })],
      ['face', () => create(FaceLandmarker, 'face', { runningMode: 'VIDEO', numFaces: 1, minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5 })],
    ];
    await Promise.all(jobs.map(async ([k, fn]) => { try { this[k] = await fn(); } catch (e) { console.warn('[vision]', k, e); } }));
    return this;
  }

  get ready() { return !!(this.pose || this.face); }

  /** Analyse une image du flux vidéo : `slot` = 'pose' (corps) ou 'face' (visage). Renvoie les repères ou null. */
  live(video, now, slot) {
    const lm = this[slot];
    if (!lm) return null;
    const ts = Math.max(now, this.ts[slot] + 1);
    this.ts[slot] = ts;
    try {
      const r = lm.detectForVideo(video, ts);
      return (slot === 'pose' ? r.landmarks?.[0] : r.faceLandmarks?.[0]) || null;
    } catch (e) { console.warn('[vision]', e); return null; }
  }

  /** Détecte corps + visage sur une photo fixe. */
  async still(canvas) {
    const run = async (lm, pick) => {
      if (!lm) return null;
      try {
        await lm.setOptions({ runningMode: 'IMAGE' });
        return pick(lm.detect(canvas));
      } catch (e) { console.warn('[vision] photo', e); return null; }
      finally { try { await lm.setOptions({ runningMode: 'VIDEO' }); } catch { /* ignoré */ } }
    };
    return {
      pose: await run(this.pose, (r) => r.landmarks?.[0] || null),
      face: await run(this.face, (r) => r.faceLandmarks?.[0] || null),
    };
  }
}

/** Type de photo d'après les repères : corps entier / buste / visage seul / personne introuvable. */
export function classify({ pose, face }) {
  const v = (i) => (pose?.[i]?.visibility ?? 0);
  const inFrame = (i) => pose?.[i] && pose[i].y > 0 && pose[i].y < 1 && pose[i].x > 0 && pose[i].x < 1;
  const torso = [11, 12, 23, 24].every((i) => v(i) > 0.5 && inFrame(i));
  const legs = [27, 28].some((i) => v(i) > 0.4 && inFrame(i)) || [25, 26].every((i) => v(i) > 0.5 && inFrame(i));
  if (torso && legs) return 'full';
  if (torso) return 'half';
  if (face) return 'face';
  return 'none';
}
