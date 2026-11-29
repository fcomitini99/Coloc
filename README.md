# Le Palais App

Sondage hebdomadaire pour choisir le jour du repas commun. Site installable + APK Android, votes partagés via Firebase (Firestore).

## 1. Firebase (une fois)
1. console.firebase.google.com → Ajouter un projet (Analytics inutile).
2. Build → Firestore Database → Créer une base (mode production, région `eur3`).
3. Onglet Règles → coller le contenu de `firestore.rules` → Publier.
4. Paramètres du projet → Vos applications → icône Web `</>` → enregistrer → copier l'objet `firebaseConfig` dans `www/firebase-config.js`.

## 1 bis. Notifications (une fois)
1. Firebase → Paramètres du projet → Cloud Messaging → Certificats Web Push → Générer une paire de clés → copier la clé dans `self.FIREBASE_VAPID_KEY` de `www/firebase-config.js`.
2. Paramètres du projet → Comptes de service → Générer une nouvelle clé privée → coller tout le JSON dans le secret GitHub `FIREBASE_SERVICE_ACCOUNT` (Settings → Secrets and variables → Actions).
3. Variable GitHub `SITE_URL` = adresse du site (ex. `https://pseudo.github.io/repas-coloc/`).
4. Pour l'APK : Firebase → Ajouter une application Android, nom de package `fr.coloc.repas` → télécharger `google-services.json` → coller son contenu dans le secret `GOOGLE_SERVICES_JSON`.

Calendrier envoyé par `.github/workflows/notify.yml` (toutes les 15 min, heure de Paris) :
- samedi 10 h : nouveau sondage (tout le monde)
- dimanche 18 h et lundi 8 h : rappel à ceux qui n'ont pas répondu
- dès qu'un jour est retenu (6 oui, ou lundi 9 h) : résultat (tout le monde)
- jour du repas 16 h : « Repas ce soir » (présents) et « tu viens ? » (peut-être)

Limites : GitHub peut retarder une exécution de quelques minutes et suspend les tâches planifiées après 60 jours sans activité sur le dépôt. Sur iPhone, les notifications exigent l'app ajoutée à l'écran d'accueil (iOS 16.4 ou plus).

## 2. GitHub
Pousser ce dossier sur la branche `main` d'un dépôt. Réglages → Pages → Source : GitHub Actions. Deux workflows se lancent :
- **Site web** : l'adresse du site s'affiche dans l'onglet Actions.
- **APK Android** : fichier `le-palais-app.apk` dans Releases (« APK Android »).

## Installer
- Android : télécharger l'APK, autoriser les sources inconnues, installer.
- iPhone ou sans APK : ouvrir le site, Partager → Sur l'écran d'accueil.

## Événements et tâches ménagères
- **Événements** : ajoutés dans l'onglet Repas, affichés à côté du jour dans la liste de la semaine.
- **Tâches** (onglet Ménage) : « toutes les N semaines » ou « à réactiver ». Chaque tâche est proposée à celui qui l'a le moins faite (égalité : tirage au sort), puis au suivant s'il refuse ou ne répond pas en 24 h. Si tous refusent, l'app et une notification l'indiquent. Logique : `scripts/chores-logic.mjs`, envoyée par le même workflow « Notifications » (toutes les 15 min).
- Après changement de `firestore.rules` : `firebase deploy --only firestore:rules`.
- **Suppression douce** : une tâche supprimée garde son historique ; en recréer une du même nom la retrouve (liste « Tâches supprimées » pour la rétablir).
- **Priorité** : bouton « Prioritaire » (en haut de liste) ; une tâche périodique non faite devient « En retard » et monte aussi, sauf « Sauter pour cette semaine ».
- **Prévenir tout le monde** : bouton par tâche (confirmation), notification envoyée à toute la coloc.

## Signature de l'APK
Pour que chaque nouvelle APK s'installe par-dessus la précédente, le workflow signe avec une clé stable : le secret GitHub `ANDROID_DEBUG_KEYSTORE_B64` contient un fichier `debug.keystore` (alias `androiddebugkey`, mot de passe `android`) encodé en base64. À ne jamais changer : une autre clé oblige à désinstaller l'appli avant de réinstaller.

## APK : coquille qui charge le site
L'APK ne contient que l'enveloppe Android : elle ouvre `https://fcomitini99.github.io/Coloc/`. Toute mise à jour du site (push sur `main`) est visible au prochain lancement, sans réinstaller. Il faut un APK neuf seulement si on change le plugin natif, l'icône ou le nom.
