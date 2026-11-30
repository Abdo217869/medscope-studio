/**
 * firebase.example.js — Firebase config for public sharing (EXAMPLE ONLY).
 *
 * To enable public sharing:
 *   1. Follow docs/firebase-sharing-setup.md to create a free Firebase
 *      project (Spark plan — no card), enable Anonymous auth + Firestore.
 *   2. Copy this file to `firebase.js` in this same folder and paste your
 *      real values. `firebase.js` is gitignored — it is never committed.
 *   3. Rebuild + redeploy the app. Public links then work for everyone.
 *
 * The web apiKey only identifies the project; it is NOT a secret. The data
 * is protected by the Firestore security rules in the setup guide.
 */

export const FIREBASE_CONFIG = {
  apiKey: 'PASTE_YOUR_API_KEY_HERE',
  projectId: 'PASTE_YOUR_PROJECT_ID_HERE'
};

export default FIREBASE_CONFIG;
