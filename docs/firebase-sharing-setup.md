# Public sharing setup (Firebase, free)

Public exports ("everyone can see and edit") are stored in **Firebase
Firestore on the free Spark plan — no card required**. The app talks to
Firebase with plain `fetch` (no SDK), so there is nothing to install.

> Local exports work with no setup at all. This guide is only needed if you
> want the **Public** option in the Export dialog.

## 1. Create the Firebase project (5 min)

1. Open https://console.firebase.google.com and sign in with a Google account.
2. **Add project** → name it e.g. `medscope-studio` → continue (Google
   Analytics: leave off) → Create project.
3. The free **Spark** plan is the default. No card is asked for.

## 2. Enable Anonymous auth

1. Left menu → **Build → Authentication** → **Get started**.
2. **Sign-in method** tab → **Anonymous** → Enable → Save.
3. Visitors never see a login screen — anonymous sign-in is invisible.

## 3. Create the Firestore database

1. Left menu → **Build → Firestore Database** → **Create database**.
2. Location: pick the closest (`eur3` / Europe is fine) → **Start in
   production mode**.
3. After creation, open the **Rules** tab and paste exactly this:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /sharedExports/{docId} {
      // Anyone can read a public timetable.
      allow read: if true;
      // Only signed-in users (anonymous counts) can create or update one.
      allow create, update: if request.auth != null;
      // Nobody can delete a shared timetable from the app.
      allow delete: if false;
    }
  }
}
```

4. **Publish** the rules.

## 4. Copy your web config

1. Left menu → gear icon → **Project settings**.
2. Under **Your apps**, click the web icon `</>` → register the app
   (nickname e.g. `medscope-studio-web`; hosting: leave unchecked).
3. Copy the `apiKey` and `projectId` from the `firebaseConfig` object shown.

## 5. Put the config in the app (two ways)

**Way A — works for everyone (recommended).**
Copy `src/config/firebase.example.js` to `src/config/firebase.js` in this
repo, paste your real `apiKey` and `projectId`, then rebuild and redeploy:

```bash
npm run build
# deploy dist/ the way you normally do (e.g. gh-pages)
```

Public links (`#/shared/<id>`) then work for anyone who opens them — the
config is bundled in the deployed app.

**Way B — try it on this device only.**
Open the app → **Saved exports** → **Public sharing setup** and paste the
config JSON there:

```json
{ "apiKey": "PASTE_YOUR_API_KEY_HERE", "projectId": "PASTE_YOUR_PROJECT_ID_HERE" }
```

This stores the config in this browser only, so links you create will open
for other people only after Way A is done too.

## 6. Test it

1. In the app, open **Export**, pick **Public**, export one page.
2. A share link is copied (`.../#/shared/<id>`).
3. Open the link in a private/incognito window: the timetable loads, and
   edits you make there update the same public copy.

## Limits (Spark free tier)

- Firestore: 1 GiB stored, 50,000 reads/day, 20,000 writes/day — far more
  than a timetable team needs.
- One shared document is capped at 1 MiB; the app refuses to publish a
  project larger than ~900 KB and tells you why.
- The apiKey in the config is public by design (it only identifies the
  project). Do not put Admin SDK keys or service-account files anywhere in
  this repo.

## If public sharing is not set up

The **Public** option still appears in the Export dialog, but exporting with
it saves the export locally and shows a clear message that Firebase setup is
needed — it never fails silently and never loses the export.
