// Prépare les fichiers servis en local : runtime WASM de MediaPipe (copié depuis node_modules)
// et modèles IA (.task / .tflite, téléchargés une seule fois). Un échec réseau n'est pas bloquant :
// l'application retombe sur les CDN au runtime.
import { mkdirSync, copyFileSync, existsSync, readdirSync, createWriteStream, renameSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = path.join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = path.join(root, 'public/wasm');
const modelsDst = path.join(root, 'public/models');

mkdirSync(wasmDst, { recursive: true });
mkdirSync(modelsDst, { recursive: true });

if (existsSync(wasmSrc)) {
  for (const f of readdirSync(wasmSrc)) copyFileSync(path.join(wasmSrc, f), path.join(wasmDst, f));
  console.log('[assets] wasm MediaPipe copié');
} else {
  console.warn('[assets] wasm introuvable (npm install ?)');
}

const G = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = {
  'pose_landmarker_lite.task': `${G}/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task`,
  'face_landmarker.task': `${G}/face_landmarker/face_landmarker/float16/latest/face_landmarker.task`,
  'hand_landmarker.task': `${G}/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task`,
  'selfie_multiclass_256x256.tflite': `${G}/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`,
};

for (const [name, url] of Object.entries(MODELS)) {
  const dst = path.join(modelsDst, name);
  if (existsSync(dst)) continue;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const tmp = dst + '.part';
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    renameSync(tmp, dst);
    console.log('[assets] modèle téléchargé :', name);
  } catch (e) {
    rmSync(dst + '.part', { force: true });
    console.warn(`[assets] ${name} non téléchargé (${e.message}) → chargement via CDN au runtime`);
  }
}
