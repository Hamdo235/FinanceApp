# Budget FCFA — PWA iOS « Liquid Glass »

Application web de gestion de budget personnel, pensée pour l'iPhone (cible : iPhone 15 Pro Max, 430×932, Dynamic Island) et installable sur l'écran d'accueil comme une vraie app. Tout est en français, monnaie FCFA (format `150 000 F`).

- **Aucun framework, aucun serveur** : HTML, CSS et JavaScript vanilla
- **Données 100 % locales** (`localStorage`), fonctionne **hors ligne** (service worker)
- Design **Liquid Glass** façon iOS 26 : fond animé, surfaces en verre, tab bar flottante, bottom sheets, anneaux de progression

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Structure de l'app, meta tags iOS/PWA |
| `styles.css` | Design Liquid Glass, thèmes sombre/clair, animations ressort |
| `app.js` | Logique : données, calculs, écrans, gestes (swipe, sheet), export/import |
| `sw.js` | Service worker (cache hors ligne) |
| `manifest.json` | Manifeste PWA (`display: standalone`) |
| `icons/` | Icônes 180×180, 512×512, maskable, écran de lancement 1290×2796 |

## Fonctionnalités

- **Accueil** : « Reste ce mois » (montant animé), budget midi du jour + cagnotte, répartition du salaire (Maman / Banque / Dépensé / Restant), cartes catégorie avec anneaux (vert → orange à 80 % → rouge si dépassé), épargne cumulée, dernières dépenses
- **Ajout rapide** (bouton **+**) : pavé numérique iOS, catégories en pastilles, raccourcis *Midi 1 000 F*, *Essence 2 000 F*, *Vidange 4 000 F*, note, date
- **Historique** : groupé par jour (en-têtes collants), recherche, filtre par catégorie, navigation entre les mois ; **swipe gauche** sur une dépense → *Modifier* / *Supprimer* (swipe complet = suppression, avec « Annuler »)
- **Mois** : graphique dépensé vs budget, puis une carte par mois (dépensé, budget, épargné, courbe cumulée, détail par catégorie)
- **Réglages** : salaire, épargne maman, banque calculée automatiquement, catégories (nom, emoji, couleur, budget par jour / semaine / mois, raccourci, rappel), thème, verre allégé, animations réduites, retour haptique, rappels, export / import JSON, réinitialisation

### Règles de calcul

- Budget **journalier** = montant × nombre de jours du mois (1 000 F × 30 = 30 000 F)
- Budget **hebdomadaire** = montant × 4 semaines (2 000 F × 4 = 8 000 F)
- **Banque** = salaire − maman − total des budgets (150 000 − 50 000 − 52 000 = **48 000 F**)
- **Épargne cumulée** = maman + banque, additionnées pour chaque mois depuis le début
- Le 1er du mois, un **nouveau mois** est créé automatiquement avec la même configuration. Les mois passés gardent leur propre configuration ; modifier les réglages ne change que le mois en cours.
- **Rappel vidange** : bannière après le 20 si aucune dépense « Vidange » ce mois
- **Rappel de sauvegarde** : bannière une fois par mois tant que vous n'avez pas exporté

## Déployer gratuitement sur GitHub Pages

Les PWA et les service workers exigent **HTTPS** : GitHub Pages le fournit gratuitement.

1. Poussez ces fichiers à la racine d'un dépôt GitHub (ex. `FinanceApp`).
2. Sur GitHub : **Settings → Pages**.
3. **Source** : *Deploy from a branch*. **Branch** : la branche voulue (ex. `main`), dossier **`/ (root)`**, puis **Save**.
4. Après une minute environ, l'app est en ligne à l'adresse :
   `https://<votre-utilisateur>.github.io/<nom-du-depot>/`

Tous les chemins sont relatifs : l'app fonctionne aussi bien dans un sous-dossier qu'à la racine d'un domaine.

**Mettre à jour l'app** : après chaque modification, incrémentez `VERSION` dans `sw.js` (ex. `budget-v1.0.1`) pour que les iPhones téléchargent la nouvelle version. Fermez puis rouvrez l'app (parfois deux fois) pour voir la mise à jour.

### Tester en local

```bash
python3 -m http.server 8000
# puis ouvrez http://localhost:8000
```

Sur ordinateur, réduisez la fenêtre ou utilisez le mode appareil du navigateur (430×932). Avec le pavé numérique ouvert, le clavier fonctionne aussi (chiffres, Retour arrière, Entrée, Échap).

## Installer sur iPhone

1. Ouvrez l'adresse GitHub Pages dans **Safari**.
2. Touchez le bouton **Partager** (carré avec une flèche vers le haut).
3. Faites défiler et choisissez **« Sur l'écran d'accueil »**.
4. Validez avec **Ajouter**. L'icône « Budget » apparaît sur l'écran d'accueil.
5. Lancez l'app depuis cette icône : elle s'ouvre en plein écran, sans barre Safari, et fonctionne hors ligne.

## Sauvegarder vos données (important)

Les données restent **uniquement sur votre iPhone**. iOS peut effacer le stockage d'une app web peu utilisée, et supprimer l'icône efface aussi les données.

- **Réglages → Exporter (JSON)** : la feuille de partage iOS s'ouvre, choisissez **« Enregistrer dans Fichiers »** (iCloud Drive conseillé).
- **Réglages → Importer (JSON)** pour restaurer une sauvegarde (remplace les données actuelles).
- L'app vous le rappelle une fois par mois.

## Performance et accessibilité

- Toutes les animations n'utilisent que `transform` et `opacity` (jusqu'à 120 fps sur écran ProMotion), avec des courbes ressort (`linear()` sur Safari 17.2+).
- Le flou (`backdrop-filter`) est réservé aux éléments flottants qui passent au-dessus du contenu (barre de titre, tab bar, bouton +, sheets, toasts). Les cartes qui défilent utilisent un verre teinté sans flou, visuellement identique sur le fond en dégradés, ce qui garde un défilement fluide. Mesure dans Chromium avec le processeur ralenti 4× : ~16,7 ms par image (60 fps) pendant le défilement.
- **Verre allégé** (Réglages) supprime tout flou pour les iPhones plus anciens.
- Respecte `prefers-color-scheme` (thème *Auto*), `prefers-reduced-motion`, les safe areas (`env(safe-area-inset-*)`), et des cibles tactiles d'au moins 44 px.
