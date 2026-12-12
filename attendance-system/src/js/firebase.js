import { initializeApp, getApps, deleteApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { getFunctions } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js";

const STORAGE_KEY = "attendly_firebase_config_v1";

/**
 * Replace these placeholder values with your Firebase Web App config
 * OR enter them directly in the Attendly UI (Auth screen / Settings page).
 */
const firebaseConfig = {
  apiKey: "AIzaSyDP4eSnxkSPBLPFOUUvAeHCvqdc8ItqkSM",
  authDomain: "davomat-3f0bf.firebaseapp.com",
  databaseURL: "https://davomat-3f0bf-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "davomat-3f0bf",
  storageBucket: "davomat-3f0bf.firebasestorage.app",
  messagingSenderId: "454188882072",
  appId: "1:454188882072:web:398c74e90b36bbc643d8ed"
};
export function getActiveFirebaseConfig() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.apiKey && parsed.projectId) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn("Could not parse stored Firebase config:", err);
  }
  return firebaseConfig;
}

export function isFirebaseConfigured(cfg = getActiveFirebaseConfig()) {
  return Boolean(
    cfg &&
      cfg.apiKey &&
      cfg.projectId &&
      !String(cfg.apiKey).startsWith("REPLACE_WITH") &&
      !String(cfg.projectId).startsWith("REPLACE_WITH")
  );
}

export function saveFirebaseConfig(configObj) {
  const clean = {
    apiKey: String(configObj.apiKey || "").trim(),
    authDomain: String(configObj.authDomain || "").trim(),
    projectId: String(configObj.projectId || "").trim(),
    storageBucket: String(configObj.storageBucket || "").trim(),
    messagingSenderId: String(configObj.messagingSenderId || "").trim(),
    appId: String(configObj.appId || "").trim()
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  return clean;
}

let appInstance = null;
let authInstance = null;
let dbInstance = null;
let storageInstance = null;
let functionsInstance = null;

export async function initFirebaseServices() {
  const cfg = getActiveFirebaseConfig();
  if (!isFirebaseConfigured(cfg)) {
    return { ready: false, config: cfg };
  }

  if (getApps().length > 0) {
    for (const existing of getApps()) {
      await deleteApp(existing);
    }
  }

  appInstance = initializeApp(cfg);
  authInstance = getAuth(appInstance);
  dbInstance = getFirestore(appInstance);
  storageInstance = getStorage(appInstance);
  functionsInstance = getFunctions(appInstance);

  return {
    ready: true,
    config: cfg,
    app: appInstance,
    auth: authInstance,
    db: dbInstance,
    storage: storageInstance,
    functions: functionsInstance
  };
}

export function getFirebaseHandles() {
  return {
    app: appInstance,
    auth: authInstance,
    db: dbInstance,
    storage: storageInstance,
    functions: functionsInstance
  };
}
