// Import d'une image d'article ou de personne : fichier, lien direct, lien TikTok / page web, presse-papiers.
import { canvasFrom } from './util.js';

const MAX_SIDE = 1280;

/** Charge un fichier image en canvas (réduit à 1280 px max, orientation EXIF respectée). */
export async function imageFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const s = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = canvasFrom(Math.round(img.naturalWidth * s), Math.round(img.naturalHeight * s));
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; // PNG transparents : fond blanc, les modèles IA n'aiment pas l'alpha
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } catch {
    throw new Error('Image illisible. Essaie un JPEG ou un PNG.');
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}

/** JPEG (data URI) prêt à partir vers l'IA. */
export function toJpeg(canvas, max = 1280, q = 0.9) {
  const s = Math.min(1, max / Math.max(canvas.width, canvas.height));
  if (s === 1) return canvas.toDataURL('image/jpeg', q);
  const c = canvasFrom(Math.round(canvas.width * s), Math.round(canvas.height * s));
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}

/** Récupère une image à partir d'un lien (image directe, TikTok, page web). */
export async function fetchFromLink(link) {
  link = link.trim();
  if (!/^https?:\/\//i.test(link)) throw new Error('Colle un lien qui commence par http(s)://');
  const grab = async (u) => {
    const r = await fetch('/api/image?url=' + encodeURIComponent(u));
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const e = new Error(j.error || 'Téléchargement impossible');
      e.status = r.status;
      throw e;
    }
    return r.blob();
  };
  try {
    return await imageFromBlob(await grab(link));
  } catch (e) {
    if (e.status !== 415 && e.status !== 502) throw e; // pas une image → c'est peut-être une page
  }
  const r = await fetch('/api/resolve?url=' + encodeURIComponent(link));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Lien non lisible');
  return imageFromBlob(await grab(j.image));
}
