# Hyperrel

Essayage virtuel **par IA** dans le navigateur : on prend une photo de soi (ou on la charge), on ajoute la photo d'un **vêtement** ou d'une **perruque** (image, capture TikTok, lien), et une IA de diffusion génère la photo de la personne habillée — rendu réaliste, comme FitRoom. Ensuite : comparaison avant/après, changement de couleur (palette, sélecteur ou **scanner couleur** à la caméra), empilement de looks (perruque puis robe…), partage WhatsApp.

Stack : Vite + JS vanilla, **GSAP** + **Lenis** (animations), **MediaPipe** (guide de prise de photo, 100 % dans le navigateur), Express, et l'API **fal.ai** pour la génération.

## Comment ça marche

1. **Photo** — caméra guidée (silhouette, « recule », « centre-toi », compte à rebours quand tu ne bouges plus) ou galerie/selfie. MediaPipe reconnaît le type de photo : corps entier, mi-corps, visage seul. Les vêtements sont bloqués sur un simple portrait ; les perruques sont recommandées sur un visage.
2. **Article** — fichier, glisser-déposer, coller (Ctrl+V), lien d'image, lien TikTok (miniature) ou page web (`og:image`), ou catalogue boutique.
3. **Résultat** — le serveur appelle l'IA :
   - vêtements → `fal-ai/fashn/tryon/v1.6` (modèle d'essayage dédié),
   - perruques et changements de couleur → `fal-ai/nano-banana/edit` (édition d'image guidée par la photo de référence + consigne).
   
   Les modèles sont modifiables par variables d'environnement.

## Configuration (obligatoire pour la production)

Sans clé IA, l'app s'affiche mais « Essayer » est désactivé avec un message explicite.

| Variable | Rôle |
|---|---|
| `FAL_KEY` | Clé API [fal.ai](https://fal.ai) (Dashboard → API Keys), avec du crédit sur le compte. **Obligatoire.** |
| `ACCESS_CODE` | Code d'accès demandé aux visiteurs. **Recommandé** : sans lui, n'importe qui qui trouve ton lien dépense ton crédit. |
| `DAILY_LIMIT` | Plafond de générations par jour pour tout le site (défaut `150`). |
| `IP_LIMIT` | Générations max par visiteur et par heure (défaut `8`). |
| `TRYON_MODEL` | Modèle d'essayage de vêtements (défaut `fal-ai/fashn/tryon/v1.6`). |
| `EDIT_MODEL` | Modèle d'édition pour perruques/couleurs (défaut `fal-ai/nano-banana/edit`). |
| `TRYON_MOCK=1` | Mode test : renvoie la photo d'origine sans appeler l'IA (aucun coût) — pour tester l'interface. |

Coût indicatif : le modèle d'essayage FASHN est facturé environ **0,075 $ par génération** sur fal.ai ; l'édition d'image (perruques, couleurs) coûte de l'ordre de **0,04 $**. Vérifie les prix actuels sur [fal.ai/pricing](https://fal.ai/pricing). Chaque changement de couleur est une nouvelle génération.

## Lancer en local

```bash
npm install
cp .env.example .env     # puis renseigne FAL_KEY (ou mets TRYON_MOCK=1)
npm run dev              # http://localhost:3000
```

La caméra exige HTTPS, sauf sur `localhost`. `npm run build` puis `npm start` pour la production.

## Déployer sur Railway

1. Railway → *New Project* → *Deploy from GitHub repo* → `hyperrel`.
2. *Variables* : ajoute `FAL_KEY` et `ACCESS_CODE` (et éventuellement `DAILY_LIMIT`).
3. *Settings → Networking → Generate Domain*. Railway fournit le HTTPS (requis pour la caméra). `railway.json` définit build, démarrage et sonde `/healthz`.

Au build, `scripts/prepare-assets.mjs` copie le WASM de MediaPipe et télécharge 2 petits modèles (corps, visage) dans `public/` ; si le téléchargement échoue, l'app retombe sur les CDN au runtime, et si même cela échoue, le guide de prise de vue est simplement désactivé (le bouton photo manuel reste disponible).

## Catalogue boutique (`public/catalog.json`)

```json
[
  { "id": "robe-wax-3", "name": "Robe wax Adjamé", "kind": "garment", "category": "one-pieces",
    "src": "/catalog/robe-wax-3.jpg", "price": "18 000 FCFA" },
  { "id": "lace-24", "name": "Lace front 24\"", "kind": "wig", "src": "/catalog/lace-24.jpg" }
]
```

`kind` : `garment` ou `wig` · `category` (vêtements) : `auto`, `tops`, `bottoms`, `one-pieces`. Images : article bien visible, fond uni de préférence.

## Sécurité et vie privée

- La photo et l'image de l'article sont envoyées au serveur Hyperrel puis à fal.ai uniquement pour générer l'image ; Hyperrel ne les enregistre pas. L'interface demande le consentement avant de continuer. Les looks « gardés » restent sur l'appareil (IndexedDB).
- Garde-fous : plafond journalier et par visiteur, code d'accès, validation du format réel des images, taille maximale, import de liens protégé contre le SSRF.
- Ne mets pas de photos de mineurs ou de tiers sans leur accord.

## Limites honnêtes

- Le résultat est **généré** : détails fins (logos, paillettes, motifs très denses) parfois imparfaits, comme chez tous les outils de ce type. Une photo de face, nette, bien éclairée change tout.
- Il y a 5 à 30 secondes d'attente par génération ; ce n'est pas du temps réel.
- Plus de rotation du modèle à la main ni de rendu en direct : ces idées demandent un modèle 3D ou de la vidéo générée, pistes pour une prochaine version.

## Structure

```
index.html          page d'accueil + studio (3 étapes)
src/main.js         animations GSAP/Lenis, ouverture du studio
src/studio.js       flux photo → article → résultat, avant/après, couleur, looks
src/guide.js        règles du guide de prise de vue (corps / visage, immobilité)
src/vision.js       MediaPipe (pose, visage) + classification du type de photo
src/importer.js     import d'images (fichier, lien, TikTok)
src/colorsense.js   scanner couleur
src/looks.js        looks enregistrés (IndexedDB)
server/index.js     Express : statique, import de liens, sécurité
server/tryon.js     /api/tryon : appel fal.ai, limites de coût, validation
```
