const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const {
  isGraphConfigured,
  syncAttendanceRecordToExcel,
} = require("./excel-worker");

admin.initializeApp();
const db = admin.firestore();

/**
 * Helper: Verify caller is an authenticated administrator.
 */
async function assertAdmin(auth) {
  if (!auth) {
    throw new HttpsError("unauthenticated", "Authentication required.");
  }
  if (auth.token && auth.token.admin === true) {
    return true;
  }
  const adminSnap = await db.collection("admins").doc(auth.uid).get();
  if (!adminSnap.exists) {
    throw new HttpsError("permission-denied", "Administrator privileges required.");
  }
  return true;
}

/**
 * Helper: Attempt syncing one attendance document and update its Firestore status cleanly.
 */
async function processSingleAttendanceSync(docSnap) {
  const data = docSnap.data();
  if (!data || data.excelSynced === true) {
    return { skipped: true, reason: "already_synced" };
  }

  if (!isGraphConfigured()) {
    await docSnap.ref.update({
      syncError: "Backend Microsoft Graph credentials not configured; awaiting browser MSAL sync.",
      lastSyncAttempt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { skipped: true, reason: "not_configured" };
  }

  try {
    const result = await syncAttendanceRecordToExcel({
      recordId: data.recordId || docSnap.id,
      studentId: data.studentId,
      fullName: data.fullName,
      groupName: data.groupName,
      date: data.date,
      arrivalTime: data.arrivalTime,
      status: data.status || "Present",
    });

    await docSnap.ref.update({
      excelSynced: true,
      syncStatus: "synced",
      syncError: null,
      syncedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastSyncAttempt: admin.firestore.FieldValue.serverTimestamp(),
    });

    logger.info("Synced attendance record to OneDrive Excel", {
      recordId: docSnap.id,
      result: result.status,
    });

    return { synced: true, result: result.status };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("Excel sync failed for record", {
      recordId: docSnap.id,
      error: message,
    });

    await docSnap.ref.update({
      excelSynced: false,
      syncStatus: "failed",
      syncError: message.slice(0, 500),
      retryCount: admin.firestore.FieldValue.increment(1),
      lastSyncAttempt: admin.firestore.FieldValue.serverTimestamp(),
    });

    return { synced: false, error: message };
  }
}

/**
 * 1. Real-time Firestore trigger when a new attendance check-in is recorded.
 * Ensures reliable server-side OneDrive Excel sync even if the browser closes immediately.
 */
exports.onAttendanceCreated = onDocumentCreated("attendance/{recordId}", async (event) => {
  const snap = event.data;
  if (!snap) return;

  // Brief 2-second grace delay so foreground MSAL sync can finish first if active
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const freshSnap = await snap.ref.get();
  if (!freshSnap.exists || freshSnap.data().excelSynced === true) {
    return;
  }

  await processSingleAttendanceSync(freshSnap);
});

/**
 * 2. Re-sync trigger if an administrator corrects an attendance record and resets excelSynced = false.
 */
exports.onAttendanceUpdated = onDocumentUpdated("attendance/{recordId}", async (event) => {
  const afterSnap = event.data && event.data.after;
  if (!afterSnap || !afterSnap.exists) return;

  const data = afterSnap.data();
  if (data.excelSynced === false && data.syncStatus === "retry_requested") {
    await processSingleAttendanceSync(afterSnap);
  }
});

/**
 * 3. Scheduled background worker (every 15 minutes) to retry any pending/failed Excel records.
 */
exports.scheduledExcelQueueRetry = onSchedule("every 15 minutes", async () => {
  if (!isGraphConfigured()) {
    logger.info("Skipping scheduled Excel retry: backend Graph credentials not set.");
    return;
  }

  const pendingSnap = await db
    .collection("attendance")
    .where("excelSynced", "==", false)
    .limit(50)
    .get();

  if (pendingSnap.empty) {
    return;
  }

  logger.info(`Retrying ${pendingSnap.size} pending attendance records...`);
  for (const docSnap of pendingSnap.docs) {
    await processSingleAttendanceSync(docSnap);
  }
});

/**
 * 4. HTTPS Callable for administrators to manually retry all pending Excel sync records.
 */
exports.retryPendingExcelSync = onCall(async (request) => {
  await assertAdmin(request.auth);

  if (!isGraphConfigured()) {
    throw new HttpsError(
      "failed-precondition",
      "Server-side Microsoft Graph credentials are not configured in functions/.env. Use browser MSAL sync or configure Entra ID secrets."
    );
  }

  const pendingSnap = await db
    .collection("attendance")
    .where("excelSynced", "==", false)
    .limit(100)
    .get();

  let syncedCount = 0;
  let failedCount = 0;
  const errors = [];

  for (const docSnap of pendingSnap.docs) {
    const res = await processSingleAttendanceSync(docSnap);
    if (res.synced) {
      syncedCount++;
    } else if (!res.skipped) {
      failedCount++;
      errors.push({ recordId: docSnap.id, error: res.error });
    }
  }

  return {
    totalChecked: pendingSnap.size,
    syncedCount,
    failedCount,
    errors: errors.slice(0, 10),
  };
});
