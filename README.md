# Hyperrel

Essayage virtuel interactif dans le navigateur : **vêtements, perruques et tresses** posés en direct sur le corps et le visage, couleur changeable à la volée, modèle qu'on fait tourner de la main. Sans appli, sans compte. Les photos restent sur l'appareil.

Stack : **Three.js** (rendu), **GSAP** + **Lenis** (animations, défilement fluide), **MediaPipe Tasks Vision** (corps, visage, mains, segmentation), Vite, Express.

## Lancer en local

```bash
npm install
npm run dev        # http://localhost:3000  (Vite en middleware + API)
```

La caméra exige HTTPS, sauf sur `localhost`. Pas de webcam ? Ouvre `http://localhost:3000/?demo=1` (développement) : un mannequin simulé. Pour une vraie personne sans caméra en direct : `?photo=1` (essayage sur une photo).

`npm run build` puis `npm start` pour la version de production.

## Ce que fait l'app

| Fonction | Comment |
|---|---|
| **Calibrage guidé** | Pose MediaPipe → « avance / recule / au centre », immobilité détectée, compte à rebours, 3 photos (face, gauche, droite). |
| **Modèle réel** | La photo de face + ses repères servent de modèle : mode **Photo** pour essayer sans bouger. |
| **Teinte & palette** | Teinte de peau estimée sur les joues → 6 couleurs suggérées (indicatif). Taille de vêtement indicative si la taille en cm est donnée (corps entier). |
| **Essayage en direct** | Épaules/hanches → vêtement ; contour du visage + nez → perruque (suit la rotation de la tête). |
| **Couleur instantanée** | Le shader garde la luminance (plis, ombres) et la teinte : pastilles, sélecteur libre, intensité. |
| **Scanner couleur** | On présente un objet dans le viseur ~1 s : sa couleur est appliquée. |
| **Gestes** | Pincer + glisser = tourner (avec inertie) · main ouverte, balayage = article suivant · poing 1 s = photo. Souris/doigt : glisser = tourner, double-clic = de face. |
| **Import** | Fichier, glisser-déposer, coller (Ctrl+V), lien d'image, lien TikTok (miniature via oEmbed), page web (`og:image`). Extraction : IA locale (vêtements/cheveux d'une photo portée), fond uni, ou PNG déjà détouré. |
| **Partage** | Photo avec filigrane, partage natif (WhatsApp…) ou téléchargement ; looks enregistrés localement. |

## Déployer sur Railway

1. Railway → *New Project* → *Deploy from GitHub repo* → `hyperrel`.
2. Rien à configurer : `railway.json` définit le build (`npm run build`), le démarrage (`npm start`) et la sonde `/healthz`. Railway fournit le HTTPS (obligatoire pour la caméra).
3. *Settings → Networking → Generate Domain* (ou ton domaine perso).

Au build, `scripts/prepare-assets.mjs` copie le WASM de MediaPipe et télécharge les 4 modèles (~25 Mo) dans `public/` : ils sont ensuite servis par ton propre domaine (plus rapide, indépendant des CDN). Si le téléchargement échoue, l'app retombe sur les CDN au runtime.

## Catalogue marchand (`public/catalog.json`)

Une boutique peut ajouter ses articles, sans toucher au code :

```json
[
  { "id": "perruque-1", "name": "Lace front 24\"", "kind": "wig",
    "src": "/catalog/perruque-1.png", "tint": "#2a1b14", "tintAmt": 0 },
  { "id": "robe-wax-3", "name": "Robe wax Adjamé", "kind": "dress",
    "src": "/catalog/robe-wax-3.png", "price": "18 000 FCFA",
    "cfg": { "shoulderU": 0.4, "topV": 0.06, "hipV": 0.5 } }
]
```

`kind` : `top`, `dress` ou `wig`. Images PNG **détourées** (fond transparent), vue de face.
Réglages `cfg` : vêtements → `shoulderU` (largeur épaules / largeur image), `topV` (hauteur de la ligne d'épaules), `hipV` (hauteur des hanches) ; perruques → `faceWu`, `faceHv`, `faceCV` (taille et centre de l'ouverture du visage).

## Structure

```
server/index.js      Express : statiques, /api/image (proxy anti-CORS, garde SSRF), /api/resolve (TikTok/og:image), /healthz
scripts/             prépare WASM + modèles
src/main.js          page d'accueil (GSAP, Lenis, curseur, boutons magnétiques)
src/studio.js        orchestration du studio (caméra, boucle, UI, import, looks)
src/stage.js         scène Three.js orthographique + ancrage sur les repères
src/wrap.js          maillage vêtement (face/dos) et perruque (cylindre) + shader de recolorage
src/vision.js        MediaPipe : pose, visage, mains, segmentation
src/calibrate.js     calibrage guidé, teinte de peau, palette, taille
src/gestures.js      gestes de la main
src/colorsense.js    scanner couleur
src/importer.js      import et extraction d'articles
src/assets.js        vêtements et perruques SVG intégrés (originaux)
src/mock.js          mode démo (mannequin simulé)
```

## Limites connues (volontairement honnêtes)

- Les articles sont des **images 2D déformées** sur le corps (pas de simulation de tissu) : très convaincant de face et en légère rotation, moins en vue de côté. Les manches et la jupe sont plates.
- Le dos d'un vêtement est l'image de face en miroir, assombrie : l'IA ne devine pas le vrai dos.
- Le corps n'occulte pas le vêtement (un bras levé passe *sous* l'article). Piste : masque de segmentation des bras.
- La teinte de peau et la taille sont des **estimations indicatives** (éclairage, objectif, posture).
- Instagram bloque la lecture automatique des liens : enregistrer l'image ou faire une capture d'écran, puis l'importer. TikTok donne la miniature de la vidéo.
- L'extraction IA travaille sur un masque 256×256 : bords un peu doux ; un fond uni ou un PNG détouré donne un meilleur résultat.

## Pistes

Occlusion des bras, vrais modèles 3D (glTF) pour les perruques, panier/WhatsApp commande, widget `<iframe>` pour boutiques, mode multi-articles, hébergement des catalogues par boutique.
