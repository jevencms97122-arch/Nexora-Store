# Nexora Store

Un store minimaliste façon Play Store pour PC (Windows) et Android, sans compte, pour publier et installer des jeux et des applications.
Construit avec **Tauri 2** (Rust) + **React / TypeScript**, **Tailwind CSS** et **Motion** pour les animations.

## Lancer

```bash
npm install
npm run tauri dev      # l'application complète
npm run dev            # l'interface seule dans un navigateur, avec des données de démo
npm run tauri build    # installeur .exe (NSIS) dans src-tauri/target/release/bundle
```

## Android

Il faut le SDK Android, le NDK (dans le SDK) et les variables `ANDROID_HOME` et `NDK_HOME`.

```bash
npm run android:dev      # sur un téléphone branché en USB (débogage USB activé)
npm run android:build    # APK dans src-tauri/gen/android/app/build/outputs/apk/
```

- Les APK de version sont signés avec la clé décrite dans `src-tauri/gen/android/keystore.properties`
  (jamais commitée). **Garde toujours la même clé** : Android refuse une mise à jour signée avec une autre.
- Le numéro de version vient de `src-tauri/tauri.conf.json` (`version`), comme sur Windows.

### Publier une mise à jour (Windows et/ou Android)

Avec Claude Code : `/maj-store 0.2.1 android` (ou `windows`, ou `les deux`). Le skill monte la version,
commite, construit et publie la release GitHub.

- Windows : le tag `v0.2.1` lance le build GitHub (`.github/workflows/release.yml`), qui publie l'installeur
  et `latest.json`.
- Android : l'APK signé est construit sur ce PC (`npm run android:build`) puis ajouté à la release
  (`v0.2.1` avec Windows, ou `android-v0.2.1` pour Android seul, jamais marquée « Latest » pour ne pas
  casser la mise à jour Windows).

Au lancement (et à chaque retour dans l'app), Nexora Store Android prend la release GitHub la plus récente
qui contient un `.apk`, la compare à sa version, télécharge l'APK et l'installe. Sur Android 12 et plus,
à partir de la 2e mise à jour, l'installation se fait sans confirmation ; avant, Android affiche « Mettre à jour ? ».

### Applications du catalogue

Dans le formulaire (sur PC), ajoute le fichier **Android (.apk)** à côté du fichier Windows.
Sur le téléphone, seules les apps qui ont un APK apparaissent. Sur la fiche d'une app installée,
le bouton « maison » ajoute une icône sur l'écran d'accueil qui passe par Nexora Store :
elle vérifie s'il y a une mise à jour, l'installe, puis ouvre l'app (comme les raccourcis du bureau sur Windows).

## Fonctionnement (mode local)

- **Ajouter** : bouton « Ajouter » ou glisser-déposer un `.exe`, `.msi` ou `.zip` (et des images) dans la fenêtre.
- **Installer** : un `.zip` est extrait, un `.exe` / `.msi` est copié ; « Ouvrir » lance l'exécutable depuis son dossier.
- Données dans `%APPDATA%/com.nexora.store/` :
  - `nexora.db` : catalogue SQLite (`apps`) et installations (`installs`)
  - `library/<id>/` : fichier de l'app, icône, captures
  - `installed/<id>/` : app installée

## Structure

```
src/
  providers/   StoreProvider (interface), LocalProvider (SQLite), DemoProvider (navigateur)
  state/       store, navigation, thème, notifications
  pages/       Discover, AppDetail, Library, SearchResults, AppForm, Settings
  components/  TopBar, Hero, Row, AppCard, AppIcon, InstallButton, Modal, ui
src-tauri/src/
  commands.rs  import, installation (avec progression), lancement, désinstallation
  lib.rs       plugins (sql, dialog, opener) et schéma SQLite
```

## Passer à PocketBase

L'interface ne parle qu'à `StoreProvider`. Il suffira d'ajouter un `PocketBaseProvider`
(collection `apps` aux mêmes champs) et de le sélectionner dans les paramètres ;
les installations restent locales (`LocalInstallService`).
