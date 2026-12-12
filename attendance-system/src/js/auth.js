import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  limit,
  query,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getFirebaseHandles } from "./firebase.js";

/**
 * Checks whether the signed-in Firebase user is the authorized Single Administrator.
 * If no administrator exists in Firestore yet, automatically links this first signed-in admin.
 */
export async function checkAdminAuthorization(user) {
  const { db } = getFirebaseHandles();
  if (!user || !db) return { isAdmin: false };

  try {
    const tokenResult = await user.getIdTokenResult(true);
    if (tokenResult?.claims?.admin === true) {
      return { isAdmin: true };
    }
  } catch (err) {
    console.warn("Token claim inspection warning:", err);
  }

  try {
    const adminDoc = await getDoc(doc(db, "admins", user.uid));
    if (adminDoc.exists()) {
      return { isAdmin: true };
    }

    // If zero admins exist yet, bind this single admin account automatically on first sign-in
    const existingAdmins = await getDocs(query(collection(db, "admins"), limit(1)));
    if (existingAdmins.empty) {
      await bootstrapFirstAdmin(user);
      return { isAdmin: true };
    }

    return { isAdmin: false };
  } catch (err) {
    console.warn("Admin authorization check:", err);
    return { isAdmin: false };
  }
}

export async function bootstrapFirstAdmin(user) {
  const { db } = getFirebaseHandles();
  if (!user || !db) throw new Error("Not authenticated.");

  await setDoc(doc(db, "admins", user.uid), {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || user.email.split("@")[0],
    role: "admin",
    grantedAt: serverTimestamp()
  });

  await setDoc(doc(db, "auditLogs", `bootstrap_${Date.now()}`), {
    action: "SINGLE_ADMIN_ACTIVATED",
    details: `Activated single administrator ${user.email}`,
    performedBy: user.email,
    timestamp: serverTimestamp()
  });
}

export async function loginAdmin(email, password) {
  const { auth } = getFirebaseHandles();
  if (!auth) throw new Error("Firebase is not initialized.");
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function logoutAdmin() {
  const { auth } = getFirebaseHandles();
  if (auth) {
    await signOut(auth);
  }
}

export function subscribeAuthState(callback) {
  const { auth } = getFirebaseHandles();
  if (!auth) return () => {};
  return onAuthStateChanged(auth, callback);
}
