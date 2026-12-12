/**
 * CLI Utility: Grant Administrator Privileges to a Firebase Auth User
 * Usage:
 *   node functions/set-admin.cjs admin@yourcenter.uz
 */

const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

async function grantAdmin(email) {
  if (!email) {
    console.error("Error: Please provide an email address.");
    console.error("Usage: node functions/set-admin.cjs admin@example.com");
    process.exit(1);
  }

  try {
    const userRecord = await admin.auth().getUserByEmail(email.trim());
    await admin.auth().setCustomUserClaims(userRecord.uid, {
      admin: true,
      role: "admin",
    });

    await admin.firestore().collection("admins").doc(userRecord.uid).set(
      {
        uid: userRecord.uid,
        email: userRecord.email,
        role: "admin",
        grantedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    console.log(`Success! Granted admin privileges to ${userRecord.email} (UID: ${userRecord.uid}).`);
    console.log("Note: Have the user sign out and sign back in to refresh their ID token.");
    process.exit(0);
  } catch (err) {
    console.error("Failed to assign admin role:", err.message);
    process.exit(1);
  }
}

grantAdmin(process.argv[2]);
