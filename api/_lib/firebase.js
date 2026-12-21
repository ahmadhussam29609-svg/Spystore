// Sambungan Firestore yang dikongsi oleh semua endpoint.
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

let warned = false;

function getDb() {
  try {
    const rawCreds = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!rawCreds) {
      if (!warned) { console.warn('[firebase] FIREBASE_SERVICE_ACCOUNT_JSON tidak ditetapkan — data tidak akan kekal.'); warned = true; }
      return null;
    }
    if (!getApps().length) {
      initializeApp({ credential: cert(JSON.parse(rawCreds)) });
    }
    return getFirestore();
  } catch (e) {
    console.error('[firebase] Gagal sambung:', e.message);
    return null;
  }
}

module.exports = { getDb };
