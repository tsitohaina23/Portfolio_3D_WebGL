# Portfolio 3D temps réel · Three.js / WebGL

Portfolio de **Sitraka Tsitohaina RAJOELISOLO**, développeur 3D temps réel pour le web.
Toutes les scènes sont générées en code : aucun modèle ni texture à télécharger.

**FR / EN** : bouton en haut à droite. Les scènes 3D ne dépendent pas de la langue : seul le texte HTML change.

## Démos

| Scène | Ce qu'elle montre |
|---|---|
| **Lampe à fibres optiques** (accueil) | Jusqu'à 1 500 brins en **un seul appel de rendu** (instancing), modelés sur une vraie lampe : chaque brin sort du faisceau presque à la verticale, s'ouvre puis retombe sous son poids (arc parabolique), racines fixes, brise continue. Brins presque transparents, lumière concentrée à la pointe (point + halo) et petites fuites aux rayures. Largeur en unités du monde jamais sous 1 pixel (la couverture perdue devient de la transparence : pas d'effet « touffu »). Couleurs qui tournent comme la roue colorée du socle. |
| **Récit au défilement** | Le défilement pilote une seule scène : un appareil traverse un panneau de **verre fumé** (`MeshPhysicalMaterial`, transmission) et grandit, puis un **ruban de Möbius** s'allume en trois phases (shader de faisceau). Environnement construit avec des `Lightformer`, sans fichier HDRI. |
| **Dépliage UV et textures** | Enceinte à l'échelle réelle dépliée dans **un seul atlas** : densité de texels constante (vérifiée face par face par une carte de densité), coutures sur les arêtes peu visibles, marges et padding contre les bavures de mipmaps, pièces identiques superposées. Textures PBR générées dans le navigateur (couleur, normale calculée depuis le relief, ORM comme dans glTF), une seule matière. Écran partagé rendu final / maillage / damier UV / densité / chaque texture, et dépliage UV avec repère de survol. 0 octet téléchargé. |
| **Configurateur produit** | HDRI, matériaux PBR, textures procédurales, rendus automatiques en série, export **glTF/GLB** à l'échelle réelle. |
| **Particules** | 6 500 particules en ressort vers des formes cibles, repoussées par la souris. |

## Performance et accessibilité

- Le texte s'affiche en HTML d'abord (bon LCP) ; chaque scène est un **chunk séparé**, chargé un écran avant d'être visible.
- Le rendu s'arrête **hors écran** et quand **l'onglet est masqué** ; R3F libère géométries et matériaux au démontage.
- **Trois niveaux de qualité** (nombre de fibres, segments, résolution, transmission) choisis selon l'appareil, puis baissés automatiquement si les images par seconde chutent (`PerformanceMonitor`).
  Pour forcer un niveau : `?q=low`, `?q=medium` ou `?q=high`.
- `prefers-reduced-motion` : pas d'animation continue, la scène suit le défilement sans interpolation.
- Navigation au clavier, lien d'évitement, contenu entièrement lisible sans 3D.
- **Version de secours** si WebGL 2 est absent ; une scène en erreur est remplacée par son affiche sans casser la page. Test : `?nowebgl`.

## Stack

React 18 · Vite 5 · three.js r169 · @react-three/fiber · @react-three/drei · GLSL

## Lancer en local

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # version de production dans dist/
npm run preview
```

`base: './'` dans `vite.config.js` : le dossier `dist/` fonctionne tel quel sur n'importe quel hébergement statique.

## Mettre en ligne

**GitHub Pages (automatique)** : le fichier `.github/workflows/deploy.yml` compile et publie le site à chaque `git push` sur `main`.
Réglage unique sur GitHub : *Settings > Pages > Source : GitHub Actions*.
Le site est ensuite à l'adresse `https://<utilisateur>.github.io/<dépôt>/`.

**Vercel ou Netlify** : importer le dépôt, tout est détecté (commande `npm run build`, dossier `dist`).

**Sans compte Git** : `npm run build`, puis glisser le dossier `dist/` sur https://app.netlify.com/drop.

## Structure

```
src/
  App.jsx              page, sections, chargement à la demande
  content.js           textes FR / EN
  lib/quality.js       niveaux de qualité, détection WebGL 2, préférences
  lib/useInView.js     visibilité de la section et de l'onglet
  three/FiberField.jsx fibres optiques (shaders GLSL)
  three/ScrollStory.jsx verre fumé, appareil, ruban de Möbius
  three/Configurator.jsx configurateur, rendus en série, export GLB
  three/Particles.jsx  particules
```

## Contact

- E-mail : tsitohaina.rajoelisolo@gmail.com
- LinkedIn : https://www.linkedin.com/in/sitraka-tsitohaina-rajoelisolo
- GitHub : https://github.com/tsitohaina23
