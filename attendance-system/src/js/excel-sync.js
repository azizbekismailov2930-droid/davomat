import {
  doc,
  setDoc,
  updateDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { httpsCallable } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js";
import { getFirebaseHandles } from "./firebase.js";

const MS_CONFIG_KEY = "attendly_ms_graph_config_v1";
const GRAPH_SCOPES = ["User.Read", "Files.ReadWrite"];
const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

let msalInstance = null;
let activeAccount = null;

export function getMsConfig() {
  try {
    const saved = localStorage.getItem(MS_CONFIG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.clientId) return parsed;
    }
  } catch (_) {
    // ignore
  }
  return {
    clientId: "",
    tenantId: "common",
    workbookName: "StudentAttendance.xlsx",
    tableName: "AttendanceTable"
  };
}

export async function saveMsConfig(cfg) {
  const clean = {
    clientId: String(cfg.clientId || "").trim(),
    tenantId: String(cfg.tenantId || "common").trim() || "common",
    workbookName: String(cfg.workbookName || "StudentAttendance.xlsx").trim() || "StudentAttendance.xlsx",
    tableName: String(cfg.tableName || "AttendanceTable").trim() || "AttendanceTable"
  };
  localStorage.setItem(MS_CONFIG_KEY, JSON.stringify(clean));

  const { db } = getFirebaseHandles();
  if (db) {
    try {
      await setDoc(
        doc(db, "settings", "microsoftGraph"),
        {
          ...clean,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } catch (_) {
      // Ignore if not yet authenticated
    }
  }

  msalInstance = null;
  activeAccount = null;
  return clean;
}

export async function initMsalClient() {
  const cfg = getMsConfig();
  if (!cfg.clientId || typeof window.msal === "undefined") {
    return null;
  }

  if (!msalInstance) {
    msalInstance = new window.msal.PublicClientApplication({
      auth: {
        clientId: cfg.clientId,
        authority: `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}`,
        redirectUri: window.location.origin
      },
      cache: {
        cacheLocation: "localStorage",
        storeAuthStateInCookie: false
      }
    });

    if (typeof msalInstance.initialize === "function") {
      await msalInstance.initialize();
    }

    const accounts = msalInstance.getAllAccounts();
    if (accounts.length > 0) {
      activeAccount = accounts[0];
    }
  }

  return msalInstance;
}

export function getConnectedMicrosoftAccount() {
  return activeAccount;
}

export async function signInMicrosoftAccount() {
  const client = await initMsalClient();
  if (!client) {
    throw new Error("Enter your Microsoft Entra Application (Client) ID in Settings first.");
  }

  const response = await client.loginPopup({
    scopes: GRAPH_SCOPES,
    prompt: "select_account"
  });

  if (response && response.account) {
    activeAccount = response.account;
  }
  return activeAccount;
}

export async function signOutMicrosoftAccount() {
  const client = await initMsalClient();
  if (client && activeAccount) {
    await client.logoutPopup({ account: activeAccount });
  }
  activeAccount = null;
}

async function acquireDelegatedToken() {
  const client = await initMsalClient();
  if (!client || !activeAccount) {
    throw new Error("Microsoft OneDrive account is not connected in Settings.");
  }

  try {
    const silent = await client.acquireTokenSilent({
      scopes: GRAPH_SCOPES,
      account: activeAccount
    });
    return silent.accessToken;
  } catch (err) {
    throw new Error("Microsoft session expired. Click 'Connect Microsoft Account' in Settings to refresh token.");
  }
}

/**
 * Verifies StudentAttendance.xlsx and AttendanceTable exist in OneDrive root;
 * if missing (404), creates the workbook and Excel table automatically.
 */
export async function verifyOrInitializeWorkbook() {
  const token = await acquireDelegatedToken();
  const cfg = getMsConfig();
  const encodedFile = encodeURIComponent(cfg.workbookName);

  const checkRes = await fetch(`${GRAPH_BASE}/me/drive/root:/${encodedFile}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (checkRes.status === 404) {
    if (typeof window.XLSX === "undefined") {
      throw new Error("SheetJS library unavailable to build initial workbook.");
    }

    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet([
      [
        "Record ID",
        "Student ID",
        "Full Name",
        "Group",
        "Date",
        "Arrival Time",
        "Attendance Status"
      ]
    ]);
    window.XLSX.utils.book_append_sheet(wb, ws, "Attendance");
    const buffer = window.XLSX.write(wb, { type: "array", bookType: "xlsx" });

    const uploadRes = await fetch(
      `${GRAPH_BASE}/me/drive/root:/${encodedFile}:/content`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        },
        body: buffer
      }
    );

    if (!uploadRes.ok) {
      const txt = await uploadRes.text();
      throw new Error(`Failed to create ${cfg.workbookName} in OneDrive (${uploadRes.status}): ${txt}`);
    }

    // Create Excel Table 'AttendanceTable' over A1:G1
    const tableRes = await fetch(
      `${GRAPH_BASE}/me/drive/root:/${encodedFile}:/workbook/worksheets('Attendance')/tables/add`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          address: "A1:G1",
          hasHeaders: true
        })
      }
    );

    if (tableRes.ok) {
      const createdTable = await tableRes.json();
      if (createdTable.id && createdTable.name !== cfg.tableName) {
        await fetch(
          `${GRAPH_BASE}/me/drive/root:/${encodedFile}:/workbook/tables/${encodeURIComponent(
            createdTable.id
          )}`,
          {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: cfg.tableName })
          }
        );
      }
    }

    return { created: true, workbookName: cfg.workbookName, tableName: cfg.tableName };
  }

  if (!checkRes.ok) {
    const errText = await checkRes.text();
    throw new Error(`OneDrive lookup failed (${checkRes.status}): ${errText}`);
  }

  // Verify table exists
  const tblCheck = await fetch(
    `${GRAPH_BASE}/me/drive/root:/${encodedFile}:/workbook/tables/${encodeURIComponent(cfg.tableName)}`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );

  if (!tblCheck.ok) {
    throw new Error(
      `Workbook '${cfg.workbookName}' found, but Excel Table '${cfg.tableName}' was not found inside it.`
    );
  }

  return { created: false, workbookName: cfg.workbookName, tableName: cfg.tableName };
}

/**
 * Synchronizes a single Firestore attendance record to OneDrive Excel AttendanceTable
 * with idempotent duplicate Record ID protection.
 */
export async function syncRecordToOneDrive(record) {
  const { db } = getFirebaseHandles();
  const cfg = getMsConfig();

  try {
    const token = await acquireDelegatedToken();
    const encodedFile = encodeURIComponent(cfg.workbookName);
    const encodedTable = encodeURIComponent(cfg.tableName);

    // 1. Check existing rows to prevent duplicate Record IDs
    const rowsRes = await fetch(
      `${GRAPH_BASE}/me/drive/root:/${encodedFile}:/workbook/tables/${encodedTable}/rows?$select=values`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json"
        }
      }
    );

    if (!rowsRes.ok) {
      const errTxt = await rowsRes.text();
      throw new Error(`Graph API table read failed (${rowsRes.status}): ${errTxt}`);
    }

    const rowsPayload = await rowsRes.json();
    const existingRows = Array.isArray(rowsPayload.value) ? rowsPayload.value : [];
    const alreadyExists = existingRows.some(
      (row) =>
        Array.isArray(row.values) &&
        Array.isArray(row.values[0]) &&
        String(row.values[0][0]).trim() === String(record.recordId).trim()
    );

    if (!alreadyExists) {
      const addRes = await fetch(
        `${GRAPH_BASE}/me/drive/root:/${encodedFile}:/workbook/tables/${encodedTable}/rows/add`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            index: null,
            values: [
              [
                String(record.recordId || ""),
                String(record.studentId || ""),
                String(record.fullName || ""),
                String(record.groupName || ""),
                String(record.date || ""),
                String(record.arrivalTime || ""),
                String(record.status || "Present")
              ]
            ]
          })
        }
      );

      if (!addRes.ok) {
        const errBody = await addRes.text();
        throw new Error(`Graph API rows/add failed (${addRes.status}): ${errBody}`);
      }
    }

    if (db) {
      await updateDoc(doc(db, "attendance", record.recordId), {
        excelSynced: true,
        syncStatus: "synced",
        syncError: null,
        syncedAt: serverTimestamp()
      });
    }

    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (db && record?.recordId) {
      try {
        await updateDoc(doc(db, "attendance", record.recordId), {
          excelSynced: false,
          syncStatus: "pending",
          syncError: message.slice(0, 400)
        });
      } catch (_) {
        // ignore secondary update error
      }
    }
    return { ok: false, error: message };
  }
}

/**
 * Retries all pending unsynced attendance records via active MSAL session
 * or delegates to the backend Cloud Function worker if signed out locally.
 */
export async function retryPendingQueue(pendingRecords) {
  if (activeAccount) {
    let synced = 0;
    let failed = 0;
    let lastError = "";

    for (const rec of pendingRecords) {
      const res = await syncRecordToOneDrive(rec);
      if (res.ok) {
        synced++;
      } else {
        failed++;
        lastError = res.error || "Sync error";
      }
    }
    return { synced, failed, lastError };
  }

  // Fallback: invoke trusted backend Cloud Function worker
  const { functions } = getFirebaseHandles();
  if (!functions) {
    throw new Error("Connect Microsoft account in Settings or deploy Firebase Cloud Functions.");
  }
  const callable = httpsCallable(functions, "retryPendingExcelSync");
  const resp = await callable();
  return {
    synced: resp.data?.syncedCount || 0,
    failed: resp.data?.failedCount || 0,
    lastError: resp.data?.errors?.[0]?.error || ""
  };
}
