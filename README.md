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

Calendrier (heure de Paris, été comme hiver) — logique dans `scripts/notify-logic.mjs`, testée par `npm test` :
- **jeudi 19 h** : « Tes disponibilités pour la semaine prochaine » (tout le monde) ; l'app affiche aussi un encart d'invitation
- **samedi 19 h** : relance à ceux qui n'ont encore rien saisi
- **dimanche 12 h** : décision et annonce à tout le monde
  - un jour à 6/6 est retenu (et annoncé dès qu'il atteint 6/6, même avant dimanche) ;
  - sinon le jour avec le plus de oui, départagé par les peut-être ;
  - égalité parfaite : les jours ex aequo sont annoncés et n'importe qui en retient un dans l'app (bouton « Retenir … »), ce qui envoie le résultat à tous.
- jour du repas 16 h : « Repas ce soir » (présents) et « tu viens ? » (peut-être)

Les notifications sont envoyées par le workflow GitHub « Notifications » (toutes les 15 min, gratuit car le dépôt est public). GitHub retarde souvent ces passages de plusieurs heures : pour des envois à l'heure, utiliser le Cloudflare Worker (section suivante, facultative).

## 1 ter. Facultatif : notifications à l'heure avec un Cloudflare Worker
Le Worker (dossier `worker/`) se réveille toutes les 15 min, lit Firestore et envoie les notifications via Firebase Cloud Messaging. Il fait aussi le ménage (propositions, « Prévenir tout le monde »). Le plan gratuit suffit (1 Cron Trigger sur 5, ~100 exécutions par jour sur 100 000).

1. Créer un compte : https://dash.cloudflare.com/sign-up (gratuit, aucune carte bancaire) puis valider l'e-mail.
2. Clé Firebase : Firebase → Paramètres du projet → Comptes de service → **Générer une nouvelle clé privée** → un fichier `.json` est téléchargé (ex. `~/Téléchargements/cle.json`). Ne jamais le publier.
3. Sur l'ordinateur (Node.js 18 ou plus installé) :
   ```sh
   git clone https://github.com/fcomitini99/coloc.git && cd coloc/worker
   npm install
   npx wrangler login                 # ouvre le navigateur : autoriser Wrangler
   npx wrangler deploy                # la 1re fois, choisir un sous-domaine workers.dev
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT < ~/Téléchargements/cle.json
   npx wrangler secret put TEST_KEY   # taper un mot de passe au choix, ex. palais2026
   ```
4. Essai : ouvrir `https://le-palais-notifications.<sous-domaine>.workers.dev/test?key=<TEST_KEY>` → chaque appareil enregistré reçoit « Notification d'essai » et la page liste les résultats. `/run?key=<TEST_KEY>` lance un passage complet tout de suite.
5. Suivi : Cloudflare → Workers & Pages → `le-palais-notifications` → Logs (ou `npx wrangler tail`).
6. Ensuite, supprimer le fichier `cle.json` de l'ordinateur. Pour changer l'adresse du site, modifier `SITE_URL` dans `worker/wrangler.toml` puis `npx wrangler deploy`.

Une fois le Worker en place, retirer le bloc `schedule` de `.github/workflows/notify.yml` pour éviter deux envoyeurs (le workflow reste lançable à la main : Actions → Notifications → Run workflow, case « test » pour une notification d'essai).

## 2. GitHub
Pousser ce dossier sur la branche `main` d'un dépôt. Réglages → Pages → Source : GitHub Actions. Deux workflows se lancent, seulement quand c'est utile :
- **Site web** : quand `www/` change ; l'adresse du site s'affiche dans l'onglet Actions.
- **APK Android** : quand la partie native change (`capacitor.config.json`, `package.json`, icône) ; fichier `le-palais-app.apk` dans Releases (« APK Android »). Les deux se lancent aussi à la main (Run workflow).

## Installer
- Android : télécharger l'APK, autoriser les sources inconnues, installer.
- iPhone ou sans APK : ouvrir le site, Partager → Sur l'écran d'accueil.

## Événements et tâches ménagères
- **Événements** : ajoutés dans l'onglet Repas, affichés à côté du jour dans la liste de la semaine.
- **Tâches** (onglet Ménage) : « toutes les N semaines » ou « à réactiver ». Chaque tâche est proposée à celui qui l'a le moins faite (égalité : tirage au sort), puis au suivant s'il refuse ou ne répond pas en 24 h. Si tous refusent, l'app et une notification l'indiquent. Logique : `scripts/chores-logic.mjs`, exécutée par le même envoi de notifications (toutes les 15 min).
- Après changement de `firestore.rules` : `firebase deploy --only firestore:rules`.
- **Suppression douce** : une tâche supprimée garde son historique ; en recréer une du même nom la retrouve (liste « Tâches supprimées » pour la rétablir).
- **Priorité** : bouton « Prioritaire » (en haut de liste) ; une tâche périodique non faite devient « En retard » et monte aussi, sauf « Sauter pour cette semaine ».
- **Prévenir tout le monde** : bouton par tâche (confirmation), notification envoyée à toute la coloc.

## Signature de l'APK
Pour que chaque nouvelle APK s'installe par-dessus la précédente, le workflow signe avec une clé stable : le secret GitHub `ANDROID_DEBUG_KEYSTORE_B64` contient un fichier `debug.keystore` (alias `androiddebugkey`, mot de passe `android`) encodé en base64. À ne jamais changer : une autre clé oblige à désinstaller l'appli avant de réinstaller.

## APK : coquille qui charge le site
L'APK ne contient que l'enveloppe Android : elle ouvre `https://fcomitini99.github.io/Coloc/`. Toute mise à jour du site (push sur `main`) est visible au prochain lancement, sans réinstaller. Il faut un APK neuf seulement si on change le plugin natif, l'icône ou le nom.
