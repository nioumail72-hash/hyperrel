// Serveur Hyperrel : fichiers statiques + deux petits endpoints utilitaires.
//   GET /api/resolve?url=…  → trouve l'image d'un lien TikTok / page web (oEmbed, og:image)
//   GET /api/image?url=…    → relaie une image distante (évite le blocage CORS), avec garde anti-SSRF
//   POST /api/tryon         → essayage par IA (voir server/tryon.js)
//   GET /healthz            → sonde pour Railway
// En dev : `npm run dev` (Vite en middleware, un seul port).
import './env.js';
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerTryon } from './tryon.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dev = process.argv.includes('--dev');
const PORT = Number(process.env.PORT) || 3000;
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_HTML = 1.5 * 1024 * 1024;

// ───────────────────────── Garde anti-SSRF ─────────────────────────
export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    if (x.startsWith('::ffff:')) return isPrivateIp(x.slice(7));
    return /^(fc|fd|fe[89ab])/.test(x) || x.startsWith('ff');
  }
  return true;
}

// `lookup` personnalisé : la vérification se fait sur l'adresse réellement utilisée pour la connexion
// (protège aussi contre le DNS rebinding).
function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return cb(new Error('Adresse bloquée'));
    if (options && options.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw httpError(400, 'URL invalide'); }
  if (!/^https?:$/.test(u.protocol)) throw httpError(400, 'Seuls http(s) sont acceptés');
  if (u.username || u.password) throw httpError(400, 'URL non autorisée');
  if (u.port && !['80', '443'].includes(u.port)) throw httpError(400, 'Port non autorisé');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateIp(host)) throw httpError(400, 'Adresse non autorisée');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw httpError(400, 'Hôte non autorisé');
  return u;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/** GET sécurisé : redirections suivies à la main (4 max), taille et durée plafonnées. */
function safeGet(rawUrl, { maxBytes, accept, timeout = 10_000, hops = 4 }) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = checkUrl(rawUrl); } catch (e) { return reject(e); }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(
      u,
      {
        lookup: safeLookup,
        timeout,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; HyperrelBot/0.1; +https://github.com/nioumail72-hash/hyperrel)',
          accept,
          'accept-encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
          res.resume();
          if (hops <= 0) return reject(httpError(508, 'Trop de redirections'));
          let next;
          try { next = new URL(res.headers.location, u).toString(); } catch { return reject(httpError(502, 'Redirection invalide')); }
          return safeGet(next, { maxBytes, accept, timeout, hops: hops - 1 }).then(resolve, reject);
        }
        if (code < 200 || code >= 300) {
          res.resume();
          return reject(httpError(502, `Le site distant répond ${code}`));
        }
        let stream = res;
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const chunks = [];
        let size = 0;
        stream.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) { req.destroy(); reject(httpError(413, 'Fichier trop volumineux')); return; }
          chunks.push(c);
        });
        stream.on('end', () => resolve({ body: Buffer.concat(chunks), headers: res.headers, url: u.toString() }));
        stream.on('error', reject);
      }
    );
    req.on('timeout', () => { req.destroy(); reject(httpError(504, 'Délai dépassé')); });
    req.on('error', (e) => reject(e.status ? e : httpError(502, 'Impossible de joindre le site distant')));
  });
}

// ───────────────────────── Limitation de débit ─────────────────────────
const buckets = new Map();
function rateLimit(max = 40, windowMs = 60_000) {
  return (req, res, next) => {
    const ip = req.ip || 'x';
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b || now - b.t > windowMs) b = { t: now, n: 0 };
    b.n++;
    buckets.set(ip, b);
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now - v.t > windowMs) buckets.delete(k);
    if (b.n > max) return res.status(429).json({ error: 'Trop de requêtes, réessaie dans une minute.' });
    next();
  };
}

// ───────────────────────── Application ─────────────────────────
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
  next();
});

app.get('/healthz', (_req, res) => res.type('text').send('ok'));
registerTryon(app, { safeGet });

app.get('/api/image', rateLimit(40), async (req, res) => {
  try {
    const { body, headers } = await safeGet(String(req.query.url || ''), {
      maxBytes: MAX_IMAGE,
      accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
    });
    const type = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpe?g|webp|gif|avif|bmp)$/.test(type)) throw httpError(415, "Ce lien ne pointe pas vers une image (SVG exclu par sécurité).");
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(body);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Erreur' });
  }
});

function absolute(href, base) {
  try { return new URL(href, base).toString(); } catch { return null; }
}

function metaImage(html, base) {
  const re = /<meta\s+[^>]*?(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*?>/gi;
  for (const m of html.match(re) || []) {
    const c = /content\s*=\s*["']([^"']+)["']/i.exec(m);
    if (c) return absolute(c[1].replace(/&amp;/g, '&'), base);
  }
  const rev = /<meta\s+[^>]*?content\s*=\s*["']([^"']+)["'][^>]*?(?:property|name)\s*=\s*["']og:image["']/i.exec(html);
  return rev ? absolute(rev[1].replace(/&amp;/g, '&'), base) : null;
}

app.get('/api/resolve', rateLimit(30), async (req, res) => {
  try {
    const u = checkUrl(String(req.query.url || ''));
    const host = u.hostname.toLowerCase();
    // 1) TikTok : oEmbed public → miniature de la vidéo
    if (/(^|\.)tiktok\.com$/.test(host)) {
      const o = await safeGet('https://www.tiktok.com/oembed?url=' + encodeURIComponent(u.toString()), {
        maxBytes: MAX_HTML, accept: 'application/json',
      });
      const j = JSON.parse(o.body.toString('utf8'));
      if (j.thumbnail_url) return res.json({ image: j.thumbnail_url, title: j.title || '', source: 'tiktok' });
      throw httpError(422, 'TikTok n’a pas fourni de miniature pour ce lien.');
    }
    // 2) Page web quelconque (dont Instagram, souvent protégé) : balise og:image
    const page = await safeGet(u.toString(), { maxBytes: MAX_HTML, accept: 'text/html,application/xhtml+xml' });
    const type = String(page.headers['content-type'] || '');
    if (type.startsWith('image/')) return res.json({ image: u.toString(), title: '', source: 'direct' });
    const img = metaImage(page.body.toString('utf8'), page.url);
    if (!img) {
      throw httpError(
        422,
        /instagram\.com$/.test(host)
          ? 'Instagram bloque la lecture automatique. Enregistre l’image puis importe-la (ou fais une capture d’écran).'
          : 'Aucune image trouvée sur cette page. Colle plutôt le lien direct de l’image.'
      );
    }
    res.json({ image: img, title: '', source: 'og' });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Erreur' });
  }
});

if (dev) {
  const { createServer } = await import('vite');
  const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const dist = path.join(root, 'dist');
  app.use(
    '/assets',
    express.static(path.join(dist, 'assets'), { maxAge: '365d', immutable: true })
  );
  app.use(
    express.static(dist, {
      maxAge: '1h',
      setHeaders(res, file) {
        if (/[\\/](wasm|models)[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=604800');
        if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.use((_req, res) => res.status(404).type('text').send('Introuvable'));
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Hyperrel ▶ http://localhost:${PORT} ${dev ? '(dev)' : ''}`);
});
