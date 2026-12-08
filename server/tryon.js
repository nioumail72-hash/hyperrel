// Essayage par IA générative (comme FitRoom) : la photo de la personne + l'image de l'article
// partent vers un modèle de diffusion hébergé chez fal.ai, qui renvoie la photo « habillée ».
//
//   GET  /api/config  → { ready, mock, code }   (la clé IA est-elle configurée ? un code d'accès est-il exigé ?)
//   POST /api/tryon   → { image: "data:image/jpeg;base64,…" }
//
// Variables d'environnement (Railway → Variables) :
//   FAL_KEY        clé API fal.ai (obligatoire en production)
//   ACCESS_CODE    code d'accès facultatif : sans lui, n'importe quel visiteur dépense TON crédit
//   DAILY_LIMIT    nombre maximum de générations par jour pour tout le site (défaut 150)
//   IP_LIMIT       générations max par visiteur et par heure (défaut 8)
//   TRYON_MODEL    modèle d'essayage de vêtements (défaut fal-ai/fashn/tryon/v1.6)
//   EDIT_MODEL     modèle d'édition d'image pour perruques et couleurs (défaut fal-ai/nano-banana/edit)
//   TRYON_MOCK=1   mode test : renvoie la photo d'origine sans appeler l'IA (aucun coût)
import express from 'express';

const FAL_KEY = process.env.FAL_KEY || '';
const ACCESS_CODE = process.env.ACCESS_CODE || '';
const FAL_BASE = (process.env.FAL_BASE || 'https://fal.run').replace(/\/$/, '');
const MOCK = process.env.TRYON_MOCK === '1';
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 150;
const IP_LIMIT = Number(process.env.IP_LIMIT) || 8;
const TRYON_MODEL = process.env.TRYON_MODEL || 'fal-ai/fashn/tryon/v1.6';
const EDIT_MODEL = process.env.EDIT_MODEL || 'fal-ai/nano-banana/edit';
const MAX_DATA_URI = 9 * 1024 * 1024;
const MAX_OUT = 20 * 1024 * 1024;

const CATEGORIES = new Set(['auto', 'tops', 'bottoms', 'one-pieces']);
const DATA_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

// ── garde-fous de coût ──
let day = new Date().toISOString().slice(0, 10);
let usedToday = 0;
const perIp = new Map();

function reserve(ip) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; usedToday = 0; }
  if (usedToday >= DAILY_LIMIT) return 'Limite journalière atteinte. Reviens demain.';
  const now = Date.now();
  const h = (perIp.get(ip) || []).filter((t) => now - t < 3_600_000);
  if (h.length >= IP_LIMIT) return `Tu as atteint ${IP_LIMIT} essayages par heure. Réessaie plus tard.`;
  h.push(now);
  perIp.set(ip, h);
  if (perIp.size > 5000) for (const [k, v] of perIp) if (!v.some((t) => now - t < 3_600_000)) perIp.delete(k);
  usedToday++;
  return null;
}
function refund(ip) {
  usedToday = Math.max(0, usedToday - 1);
  const h = perIp.get(ip);
  if (h) h.pop();
}

// ── validation d'image (data URI + signature réelle du fichier) ──
function checkImage(v, name) {
  if (typeof v !== 'string' || v.length > MAX_DATA_URI) throw err(400, `Image « ${name} » absente ou trop lourde.`);
  const m = DATA_RE.exec(v);
  if (!m) throw err(400, `Image « ${name} » invalide (JPEG, PNG ou WebP).`);
  const b = Buffer.from(m[2].slice(0, 32), 'base64');
  const ok =
    (m[1] === 'jpeg' && b[0] === 0xff && b[1] === 0xd8) ||
    (m[1] === 'png' && b[0] === 0x89 && b[1] === 0x50) ||
    (m[1] === 'webp' && b.toString('latin1', 0, 4) === 'RIFF');
  if (!ok) throw err(400, `Image « ${name} » corrompue.`);
  return v;
}
function err(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}
const clean = (s, n = 40) => String(s || '').replace(/[^\p{L}\p{N} '’#,.-]/gu, '').slice(0, n).trim();

// ── prompts ──
export function wigPrompt(colorName, hex) {
  const colour = colorName ? ` Recolor the hair to ${colorName} (${hex}).` : '';
  return (
    'Photo edit. Image 1 is the person to edit. Image 2 is a reference showing a hairstyle or wig. ' +
    'Make the person in image 1 wear the exact hairstyle or wig shown in image 2: same cut, length, volume, texture, curl pattern and parting.' +
    colour +
    ' Blend it naturally with a realistic hairline, and shadows and highlights matching the lighting of image 1. ' +
    "Keep the person's face, identity, skin tone, expression, clothing, pose, body and background exactly unchanged. " +
    'Output only the edited photograph of the same person.'
  );
}
export function recolorPrompt(target, colorName, hex) {
  return (
    `Change only the colour of the ${target} worn by the person to ${colorName} (${hex}). ` +
    'Keep the exact same fabric or hair texture, folds, shading, lighting and pattern structure. ' +
    "Everything else — the person's face, skin, other clothing, pose and background — must stay exactly identical. " +
    'Output only the edited photograph.'
  );
}

// ── appel fal.ai ──
async function fal(model, input) {
  const r = await fetch(`${FAL_BASE}/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${FAL_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(115_000),
  }).catch((e) => {
    throw err(e.name === 'TimeoutError' ? 504 : 502, e.name === 'TimeoutError' ? 'L’IA met trop de temps, réessaie.' : 'Service IA injoignable.');
  });
  const text = await r.text();
  let j = {};
  try { j = JSON.parse(text); } catch { /* corps non JSON */ }
  if (!r.ok) {
    console.warn('[fal]', model, r.status, text.slice(0, 400));
    if (r.status === 401 || r.status === 403) {
      throw err(503, /balance|credit|exhaust|locked/i.test(text) ? 'Crédit IA épuisé côté serveur.' : 'Clé IA refusée côté serveur.', { code: 'provider_auth' });
    }
    if (r.status === 429) throw err(429, 'Le service IA est saturé, réessaie dans un instant.');
    const detail = Array.isArray(j.detail) ? j.detail.map((d) => d.msg).join(' ; ') : typeof j.detail === 'string' ? j.detail : '';
    throw err(r.status >= 500 ? 502 : 422, detail ? `L’IA a refusé cette image : ${detail}` : 'L’IA n’a pas pu traiter ces images.');
  }
  const out = j.images?.[0]?.url || j.image?.url || j.output?.[0]?.url;
  if (!out) throw err(502, 'L’IA n’a renvoyé aucune image (photo ou article non reconnu ?).');
  return out;
}

async function download(url, safeGet) {
  if (url.startsWith('data:')) {
    if (!DATA_RE.test(url) || url.length > MAX_OUT) throw err(502, 'Image générée invalide.');
    return url;
  }
  const { body, headers } = await safeGet(url, { maxBytes: MAX_OUT, accept: 'image/*', timeout: 30_000 });
  const type = String(headers['content-type'] || 'image/jpeg').split(';')[0].trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) throw err(502, 'Image générée invalide.');
  return `data:${type};base64,${body.toString('base64')}`;
}

export function registerTryon(app, { safeGet }) {
  const ready = MOCK || !!FAL_KEY;

  app.get('/api/config', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ready, mock: MOCK, code: !!ACCESS_CODE });
  });

  app.post('/api/tryon', express.json({ limit: '24mb' }), async (req, res) => {
    let reserved = false;
    try {
      if (!ready) throw err(503, 'L’essayage IA n’est pas encore activé sur ce site (clé FAL_KEY manquante).', { code: 'no_key' });
      if (ACCESS_CODE && req.get('x-access-code') !== ACCESS_CODE) throw err(401, 'Code d’accès requis ou incorrect.', { code: 'code' });

      const b = req.body || {};
      const kind = b.kind;
      if (!['garment', 'wig', 'recolor'].includes(kind)) throw err(400, 'Type de demande inconnu.');
      const person = checkImage(b.person, 'photo');
      const item = kind === 'recolor' ? null : checkImage(b.item, 'article');
      const hex = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color.toLowerCase() : '';
      const colorName = clean(b.colorName) || hex;
      if (kind === 'recolor' && !hex) throw err(400, 'Couleur invalide.');

      const limited = reserve(req.ip || 'x');
      if (limited) throw err(429, limited);
      reserved = true;

      let url;
      if (MOCK) {
        await new Promise((r) => setTimeout(r, 1800));
        url = person;
      } else if (kind === 'garment') {
        const category = CATEGORIES.has(b.category) ? b.category : 'auto';
        url = await fal(TRYON_MODEL, {
          model_image: person,
          garment_image: item,
          category,
          mode: 'balanced',
          garment_photo_type: 'auto',
          num_samples: 1,
          output_format: 'jpeg',
          sync_mode: true,
        });
      } else if (kind === 'wig') {
        url = await fal(EDIT_MODEL, {
          prompt: wigPrompt(hex ? colorName : '', hex),
          image_urls: [person, item],
          num_images: 1,
          output_format: 'jpeg',
          sync_mode: true,
        });
      } else {
        const target = clean(b.target, 30) || 'clothing item';
        url = await fal(EDIT_MODEL, {
          prompt: recolorPrompt(target, colorName, hex),
          image_urls: [person],
          num_images: 1,
          output_format: 'jpeg',
          sync_mode: true,
        });
      }
      const image = await download(url, safeGet);
      res.set('Cache-Control', 'no-store').json({ image, mock: MOCK });
    } catch (e) {
      if (reserved) refund(req.ip || 'x');
      if (e.type === 'entity.too.large') e = err(413, 'Photos trop lourdes.');
      res.status(e.status || 500).json({ error: e.message || 'Erreur', code: e.code });
    }
  });

  // Erreurs levées avant la route (JSON trop gros ou illisible)
  app.use('/api/tryon', (e, _req, res, _next) => {
    const big = e.type === 'entity.too.large';
    res.status(big ? 413 : 400).json({ error: big ? 'Photos trop lourdes.' : 'Requête illisible.' });
  });
}
