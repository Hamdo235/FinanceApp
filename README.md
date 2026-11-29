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

- **Assistant de configuration** au premier lancement et après une réinitialisation (ou depuis Réglages) : vous saisissez votre salaire, vos mises de côté (Maman, famille, tontine…) et activez vos catégories avec leur budget. Un bouton « Utiliser l'exemple » remplit la configuration d'origine.
- **Jour de paie** (Réglages ou assistant) : si tu es payé le 20, chaque période va du 20 au 19 ; budgets, historique et mois suivent ta paie.
- **Jusqu'à la paie** (carte sur l'accueil) : tu indiques ce que tu as en poche, l'app retire automatiquement chaque dépense notée ensuite, calcule ce qu'il te faut encore jusqu'à la paie (midis restants en tenant compte des jours lun–ven et des jours fériés/congés, semaines d'essence non payées, vidange pas encore faite…) et affiche ta **marge** ou ce qui **manque**. Chaque ligne se corrige avec − / ＋ ou se décoche.
- **Accueil** : « Reste ce mois » (montant animé), budget midi du jour + cagnotte, répartition des revenus (mises de côté / Banque / Dépensé / Restant ; touchez la carte pour modifier les montants du mois), cartes catégorie avec anneaux (vert → orange à 80 % → rouge si dépassé), épargne cumulée, derniers mouvements
- **Ajout rapide** (bouton **+**) : mode **Dépense** ou **Revenu en plus** (prime, cadeau…), pavé numérique iOS, catégories en pastilles, **« ＋ Nouvelle catégorie » sans quitter la saisie**, raccourcis, note, date
- **Catégories libres** : budget par jour, semaine, mois, ou **« Libre »** (sans budget, simplement suivie ; comptée « hors budget » et prise sur la banque). Catégorie « Divers » pour tout le reste.
- **Montants mois par mois** : salaire et mises de côté différents pour un mois précis, sans toucher aux valeurs par défaut (ou « Enregistrer aussi pour les mois suivants »)
- **Historique** : groupé par jour (en-têtes collants), recherche, filtre par catégorie ou revenus, navigation entre les mois ; **swipe gauche** → *Modifier* / *Supprimer* (swipe complet = suppression, avec « Annuler »)
- **Mois** : graphique dépensé vs budget, une carte par mois (dépensé, budget, épargné, courbe cumulée, détail par catégorie, bouton pour modifier les revenus de ce mois)
- **Réglages** : montants du mois, salaire par défaut, mises de côté, catégories, thème, verre allégé, animations réduites, retour haptique, rappels, assistant, export / import JSON, réinitialisation

### Règles de calcul

- Budget **journalier** = montant × nombre de jours du mois (1 000 F × 30 = 30 000 F)
- Budget **hebdomadaire** = montant × 4 semaines (2 000 F × 4 = 8 000 F)
- **Revenus du mois** = salaire du mois + revenus en plus
- **Banque** = revenus − mises de côté − total des budgets (ex. 150 000 − 50 000 − 52 000 = **48 000 F**). Pendant le mois, les dépenses hors budget et les dépassements sont déduits de la banque.
- **Épargne cumulée** = mises de côté + banque, additionnées pour chaque mois depuis le début
- Le 1er du mois, un **nouveau mois** est créé automatiquement avec la configuration par défaut. Les mois passés gardent leur propre configuration.
- **Rappel vidange** : bannière après le 20 si aucune dépense dans une catégorie avec rappel ce mois
- **Rappel de sauvegarde** : bannière une fois par mois tant que vous n'avez pas exporté

Les données d'une version précédente sont reprises automatiquement (l'ancienne « Épargne maman » devient la mise de côté « Maman »).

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
