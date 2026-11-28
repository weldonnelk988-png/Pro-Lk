# CARNET PRO — Journal de trading professionnel

Application de journal de trading **100 % hors ligne**, pensée pour les comptes standards, les **comptes cent (USC)** et les **prop firms**. Un seul fichier HTML — aucun serveur, aucun abonnement, vos données restent sur votre appareil sauf si vous décidez de les sauvegarder sur GitHub.

> **Priorités du projet** : précision des calculs financiers > compatibilité comptes cent > fiabilité des statistiques > sécurité des sauvegardes > effets visuels.

---

## 1. Contenu du dossier

| Fichier | Rôle |
|---|---|
| `CARNET-PRO.html` | **L'application complète** (fichier unique, ~300 ko, fonctionne seul) |
| `README-CARNET-PRO.md` | Ce guide |
| `tests/calculs.js` | Moteur de calculs financiers (copie exacte de celui embarqué dans l'app) |
| `tests/test-calculs.js` | Suite de **142 tests automatisés** (`node test-calculs.js`) |
| `pwa/manifest.webmanifest` | Manifest PWA (installation sur l'écran d'accueil) |
| `pwa/sw.js` | Service worker (mode hors ligne quand hébergé en HTTPS) |
| `pwa/icon-192.png` / `icon-512.png` | Icônes de l'application |

---

## 2. Démarrage en 30 secondes

1. **Double-cliquez sur `CARNET-PRO.html`** — l'app s'ouvre dans votre navigateur (Chrome, Edge, Firefox, Safari).
2. Au premier lancement, un **journal de démonstration** se charge (bannière orange « DÉMO ») : 42 trades fictifs, un compte standard, un compte cent et un compte prop firm, pour explorer toutes les pages sans risque.
3. Quand vous êtes prêt : **Réglages → Données de démonstration → « Supprimer toutes les données démo »**. Vos vraies données ne seront jamais mélangées aux données démo.

Aucune installation, aucun compte, aucune connexion internet nécessaire.

---

## 3. Les 15 pages

**Analyse** : Tableau de bord · Journal · Nouveau trade · Analytics · Discipline & mental · Stratégies · Calendrier
**Données** : Actifs · Comptes · Gestion du risque · Prop firm · Rapports · Revues & Coach · Sauvegarde · Réglages

Navigation : **sidebar** sur ordinateur ; **barre d'onglets en bas + bouton « + » + menu « Plus »** sur téléphone (l'app est conçue mobile-first, pas une version réduite du bureau).

---

## 4. Comptes cent (USC) et conversion USC/USD

- Un **compte cent** se crée avec la devise **USC** (dans Comptes → Nouveau compte). Ses soldes s'affichent en USC : `50 000 USC = 500 $`.
- En interne, **tous les montants sont des entiers** (cents USD ou unités USC — même échelle, 1 USC = 1 cent US) : aucune erreur d'arrondi décimal, testé par la suite automatisée.
- Le **Tableau de bord** convertit automatiquement tout en dollars (« Capital total »).
- Le calcul de lots tient compte de la devise : un risque de `1000 USC` (= 10 $) donne la même taille de position que `1000 cents` sur un compte USD.

## 5. Le système RR (théorique, réel, partielles, coût d'opportunité)

- **RR théorique** : figé à l'ouverture dans un instantané immuable (entrée/SL/TP/lots/risque). Modifier le SL en cours de trade **ne change jamais** le RR théorique.
- **Partielles** : ajoutez chaque sortie partielle (date, prix, lots réels, P&L). L'app calcule le **% des lots réels** (ex : 0.05 lot sur 0.11 = 45,45 %), le R de chaque partielle, les lots restants.
- **RR réel** = P&L net total (toutes partielles − commissions − swap − frais) ÷ risque initial.
- **Coût d'opportunité** : gain théorique au TP − gain réel. C'est un **contre-factuel**, pas une perte : négatif = votre gestion a fait mieux que le plan.
- **Comparateur A/B** : avec vs sans partielles, ou deux segments libres (setup, session, symbole…) — avant de changer de méthode, prouvez qu'elle aide.

## 6. Sauvegarde GitHub (recommandé)

### 6.1 Créer le jeton d'accès (PAT)

1. Sur github.com → photo de profil → **Settings** → tout en bas **Developer settings**.
2. **Personal access tokens → Fine-grained tokens → Generate new token**.
3. Nom : `carnet-pro` · expiration : 90 jours ou plus.
4. **Repository access : Only select repositories** → choisissez votre dépôt de backup.
5. **Permissions → Contents : Read and write** (rien d'autre).
6. Generate → **copiez le jeton** (il ne s'affiche qu'une fois).

### 6.2 Configurer dans l'app

**Sauvegarde → Configuration GitHub** :
- Dépôt : `votre-pseudo/carnet-pro-backup` (bouton « Créer le dépôt privé automatiquement » disponible).
- Branche : `main` · Dossier : `carnet-pro`.
- Collez le jeton → **Enregistrer** → **Tester la connexion** (vérifie dépôt privé + droits d'écriture).

### 6.3 Sauvegarder

- **« Sauvegarder maintenant »** : envoie tout (données + images) vers `carnet-pro/state/latest.json` + une **copie historisée** `carnet-pro/backups/backup-AAAAMMJJ-HHMMSS.json`. Les images vont dans `carnet-pro/images/…` (dédupliquées par empreinte SHA-256).
- Chaque sauvegarde porte une **somme de contrôle SHA-256** vérifiée avant toute restauration.

### 6.4 Restaurer (nouveau téléphone / navigateur)

1. Installez l'app sur le nouvel appareil (ouvrir le fichier, ou l'URL GitHub Pages).
2. **Sauvegarde** → saisissez le même dépôt + jeton → **Tester la connexion**.
3. **« Restaurer la dernière sauvegarde »** — ou choisissez une version dans l'**historique**. Une confirmation affiche le contenu exact avant d'écraser.
4. **« Récupérer les images manquantes »** pour télécharger les captures d'écran.
5. ✓ Tout est revenu : comptes, trades, images, notes, revues.

### 6.5 Conflits multi-appareils

Si des modifications locales ET une sauvegarde distante plus récente coexistent, une **bannière de conflit** s'affiche avec 3 choix : garder le local (nouveau backup), comparer (tableau des écarts), ou restaurer le distant. Sauvegardez toujours avant de changer d'appareil.

### 6.6 Backup sans GitHub

**« Télécharger une sauvegarde (.json) »** et **« Restaurer depuis un fichier »** fonctionnent 100 % hors ligne — idéal comme seconde ceinture de sécurité.

---

## 7. Publier sur GitHub Pages (optionnel)

1. Créez un dépôt public ou privé (privé : GitHub Pages nécessite un plan payant ; sinon un dépôt public fait l'affaire — **aucune donnée n'est dans le fichier de l'app**, tout est dans votre navigateur).
2. Téléversez `CARNET-PRO.html` (renommé `index.html` de préférence) et le dossier `pwa/`.
3. Settings → Pages → Branch `main` → Save.
4. L'app est accessible sur `https://votre-pseudo.github.io/votre-depot/` — installable comme application mobile (menu « Ajouter à l'écran d'accueil »).

## 8. Mettre l'app à jour

Remplacez simplement le fichier `CARNET-PRO.html` par la nouvelle version. **Vos données vivent dans IndexedDB (navigateur), pas dans le fichier** — elles sont conservées. Sauvegardez avant, par prudence.

## 9. Tests & précision

- **142 tests automatisés** couvrent : conversions USD/USC, comptes cent, valeur du point, calcul de lots (arrondi toujours vers le bas), RR théorique immuable, partielles (% réels), RR réel avec frais, coût d'opportunité, zone breakeven, statistiques complètes (winrate, PF, espérance, drawdown $/R, séries, agrégats), filtres, Edge Finder, discipline, détection revenge/FOMO, Monte Carlo (déterministe), règle de cohérence, statut prop firm, simulateur, risque de ruine, score de santé, scénario complet compte cent.
- **Dans l'app** : Réglages → « Lancer les 142 tests » (même suite, exécutée sur votre appareil).
- **En ligne de commande** : `cd tests && node test-calculs.js`.

## 10. Confidentialité

- Données stockées **uniquement dans votre navigateur** (IndexedDB). Jeton GitHub : localStorage local, jamais inclus dans les sauvegardes.
- Aucun serveur, aucun tracker, aucune dépendance CDN. Les seuls appels réseau **optionnels** : votre sauvegarde GitHub, les prix live (Binance/ECB — bouton dédié) et le calendrier éco (bouton « En ligne »). Tout fonctionne sans internet.
- Le partage mentor génère un fichier HTML autonome que **vous** choisissez d'envoyer.

## 11. Dépannage

| Problème | Solution |
|---|---|
| GitHub : 401 | Jeton expiré/faux — regénérez-le |
| GitHub : 403 | Permission **Contents: Read and write** manquante sur le dépôt |
| GitHub : 404 | Dépôt/dossier/branche mal orthographiés |
| Sauvegarde refusée à la restauration | « Somme de contrôle invalide » = fichier corrompu — utilisez une autre version de l'historique |
| App vide en navigation privée | IndexedDB limitée — utilisez une fenêtre normale |
| Prix live indisponibles | Normal hors ligne ou pour or/indices (pas de source gratuite) |
| Je veux repartir de zéro | Réglages → Zone dangereuse → « Effacer TOUTES les données » (double confirmation) |

---

*CARNET PRO v1.0 — fichier unique, hors ligne, sans serveur. La précision avant tout.*
