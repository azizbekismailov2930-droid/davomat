import {
  collection,
  doc,
  setDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import {
  initFirebaseServices,
  getActiveFirebaseConfig,
  saveFirebaseConfig,
  isFirebaseConfigured,
  getFirebaseHandles
} from "./firebase.js";

import {
  subscribeAuthState,
  checkAdminAuthorization,
  loginAdmin,
  logoutAdmin
} from "./auth.js";

import {
  createGroup,
  renameGroupAndSyncStudents,
  deleteGroupRecord,
  assignStudentToGroup,
  renderGroupsSection
} from "./groups.js";

import {
  registerNewStudent,
  updateExistingStudent,
  deleteStudentRecord,
  renderStudentsTable,
  renderStudentProfileModal
} from "./students.js";

import {
  getDefaultClassroomQrUrl,
  saveClassroomQrUrl,
  renderClassroomQrCard,
  downloadClassroomQrPng,
  renderStudentQrCard,
  downloadQrPng,
  regenerateStudentQrToken
} from "./qr-generator.js";

import {
  getLocalTodayDate,
  getLocalCurrentTime,
  renderKelganSection,
  renderHistorySection,
  saveAttendanceCorrection
} from "./attendance.js";

import {
  getMsConfig,
  saveMsConfig,
  initMsalClient,
  getConnectedMicrosoftAccount,
  signInMicrosoftAccount,
  signOutMicrosoftAccount,
  verifyOrInitializeWorkbook,
  syncRecordToOneDrive,
  retryPendingQueue
} from "./excel-sync.js";

import {
  applyReportPresetDefaults,
  getFilteredReportRows,
  renderReportPreview,
  exportRowsToXlsx
} from "./reports.js";

import { renderDashboard } from "./dashboard.js";

const appState = {
  user: null,
  isAdmin: false,
  students: [],
  attendance: [],
  groups: [],
  auditLogs: [],
  activeQrStudent: null,
  unsubscribers: []
};

const SECTION_META = {
  dashboard: ["Dashboard", "Real-time learning centre statistics & sync status"],
  students: ["Students", "Register students, manage profiles & generate QR cards"],
  kelgan: ["Kelgan o‘quvchilar", "Live daily arrival monitor & instant Excel export"],
  history: ["Attendance History", "Historical logs, absent student tracking & audit corrections"],
  groups: ["Groups", "Manage learning cohorts, teachers & student assignments"],
  reports: ["Excel Reports", "Generate formatted .XLSX attendance spreadsheets"],
  settings: ["Settings", "Firebase connection, Microsoft OneDrive Graph API & audit trail"]
};

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, 4200);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openModal(modalId) {
  const backdrop = document.getElementById("modal-backdrop");
  if (!backdrop) return;
  backdrop.querySelectorAll(".modal-box").forEach((m) => m.classList.add("hidden"));
  const target = document.getElementById(modalId);
  if (target) target.classList.remove("hidden");
  backdrop.classList.remove("hidden");
}

function closeAllModals() {
  const backdrop = document.getElementById("modal-backdrop");
  if (!backdrop) return;
  backdrop.classList.add("hidden");
  backdrop.querySelectorAll(".modal-box").forEach((m) => m.classList.add("hidden"));
}

function updateTopbarStatusChips() {
  const fbChip = document.getElementById("status-firebase");
  const fbText = document.getElementById("status-firebase-text");
  if (fbChip && fbText) {
    if (isFirebaseConfigured() && appState.isAdmin) {
      fbChip.className = "status-chip chip-ok";
      fbText.textContent = "Firebase: Connected";
    } else if (isFirebaseConfigured()) {
      fbChip.className = "status-chip chip-warn";
      fbText.textContent = "Firebase: Auth Pending";
    } else {
      fbChip.className = "status-chip chip-err";
      fbText.textContent = "Firebase: Not Configured";
    }
  }

  const exChip = document.getElementById("status-excel");
  const exText = document.getElementById("status-excel-text");
  const msBadge = document.getElementById("ms-connection-badge");
  const msSignInBtn = document.getElementById("btn-ms-signin");
  const msSignOutBtn = document.getElementById("btn-ms-signout");

  const account = getConnectedMicrosoftAccount();
  const pendingCount = appState.attendance.filter((a) => !a.excelSynced).length;

  if (account) {
    if (msBadge) {
      msBadge.className = "badge badge-emerald";
      msBadge.textContent = `Connected (${account.username})`;
    }
    if (msSignInBtn) msSignInBtn.classList.add("hidden");
    if (msSignOutBtn) msSignOutBtn.classList.remove("hidden");

    if (exChip && exText) {
      if (pendingCount === 0) {
        exChip.className = "status-chip chip-ok";
        exText.textContent = "Excel Sync: Live & Synced";
      } else {
        exChip.className = "status-chip chip-warn";
        exText.textContent = `Excel Sync: ${pendingCount} Pending`;
      }
    }
  } else {
    if (msBadge) {
      msBadge.className = "badge badge-warn";
      msBadge.textContent = "Not Connected";
    }
    if (msSignInBtn) msSignInBtn.classList.remove("hidden");
    if (msSignOutBtn) msSignOutBtn.classList.add("hidden");

    if (exChip && exText) {
      exChip.className = "status-chip chip-warn";
      exText.textContent =
        pendingCount > 0 ? `Excel Queue: ${pendingCount} Unsynced` : "Excel Sync: Standby";
    }
  }
}

function populateGroupDropdowns() {
  const groupNames = appState.groups.map((g) => g.groupName);
  const filterIds = [
    "student-group-filter",
    "kelgan-group-filter",
    "history-group-filter",
    "rep-group"
  ];

  for (const id of filterIds) {
    const sel = document.getElementById(id);
    if (!sel) continue;
    const current = sel.value;
    sel.innerHTML =
      `<option value="">All Groups</option>` +
      groupNames
        .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
        .join("");
    if (groupNames.includes(current)) sel.value = current;
  }

  const stuGroupSel = document.getElementById("stu-group");
  if (stuGroupSel) {
    const current = stuGroupSel.value;
    stuGroupSel.innerHTML =
      `<option value="">Select Group...</option>` +
      groupNames
        .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
        .join("");
    if (groupNames.includes(current)) stuGroupSel.value = current;
  }

  const repStudentSel = document.getElementById("rep-student");
  if (repStudentSel) {
    const current = repStudentSel.value;
    repStudentSel.innerHTML =
      `<option value="">All Students</option>` +
      appState.students
        .map(
          (s) =>
            `<option value="${escapeHtml(s.studentId)}">${escapeHtml(s.fullName)} (${escapeHtml(s.studentId)})</option>`
        )
        .join("");
    repStudentSel.value = current;
  }
}

function renderPendingQueueInSettings() {
  const list = document.getElementById("pending-sync-list");
  const countEl = document.getElementById("settings-pending-count");
  const pending = appState.attendance.filter((a) => !a.excelSynced);

  if (countEl) countEl.textContent = String(pending.length);
  if (!list) return;

  if (!pending.length) {
    list.innerHTML = `<div class="empty-state">All attendance records are synchronized with OneDrive Excel.</div>`;
    return;
  }

  list.innerHTML = pending
    .map(
      (r) => `
      <div class="feed-item">
        <div class="feed-left">
          <div>
            <strong>${escapeHtml(r.fullName)} (${escapeHtml(r.date)} ${escapeHtml(r.arrivalTime)})</strong>
            <span class="text-rose">${escapeHtml(r.syncError || "Queued for OneDrive Excel sync")}</span>
          </div>
        </div>
        <span class="badge badge-warn font-mono">${escapeHtml(r.recordId)}</span>
      </div>
    `
    )
    .join("");
}

function renderAuditLogsInSettings() {
  const list = document.getElementById("audit-logs-list");
  if (!list) return;

  if (!appState.auditLogs.length) {
    list.innerHTML = `<div class="empty-state">No audit logs recorded yet.</div>`;
    return;
  }

  list.innerHTML = appState.auditLogs
    .slice(0, 25)
    .map(
      (l) => `
      <div class="feed-item">
        <div class="feed-left">
          <div>
            <strong>${escapeHtml(l.action)}</strong>
            <span>${escapeHtml(l.details || "")}</span>
          </div>
        </div>
        <span class="badge badge-neutral">${escapeHtml(l.performedBy || "admin")}</span>
      </div>
    `
    )
    .join("");
}

function refreshAllViews() {
  populateGroupDropdowns();
  updateTopbarStatusChips();
  renderDashboard(appState, {
    onMarkRecordAbsent: async (recordId) => {
      const rec = appState.attendance.find((a) => a.recordId === recordId);
      if (!rec) return;
      try {
        await saveAttendanceCorrection({
          record: rec,
          newStatus: "Absent",
          newTime: rec.arrivalTime || getLocalCurrentTime(),
          reason: "Marked absent from Dashboard quick action",
          adminEmail: appState.user?.email,
          onExcelSyncRequested: (updatedRec) => syncRecordToOneDrive(updatedRec)
        });
        showToast(`Removed ${rec.fullName} from Came list.`, "info");
      } catch (err) {
        showToast(err.message, "error");
      }
    },
    onQuickMarkStudent: async (student, targetDate, status) => {
      const { db } = getFirebaseHandles();
      const recordId = `${student.studentId}_${targetDate}`;
      const nowTime = getLocalCurrentTime();
      try {
        const record = {
          recordId,
          studentId: student.studentId,
          fullName: student.fullName,
          groupName: student.groupName,
          photoURL: student.photoURL || "",
          date: targetDate,
          arrivalTime: nowTime,
          status,
          excelSynced: false,
          syncStatus: "pending",
          syncError: null,
          recordedBy: appState.user?.email || "admin",
          createdAt: serverTimestamp()
        };
        await setDoc(doc(db, "attendance", recordId), record);
        showToast(`Marked ${student.fullName} as ${status} on ${targetDate}.`, "success");
        syncRecordToOneDrive(record);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  renderStudentsTable(appState, {
    onViewQr: (student) => {
      appState.activeQrStudent = student;
      renderStudentQrCard(student);
      openModal("modal-qr-card");
    },
    onViewProfile: (student) => {
      renderStudentProfileModal(student, appState.attendance);
      openModal("modal-student-profile");
    },
    onEditStudent: (student) => {
      document.getElementById("student-modal-title").textContent = "Edit Student Information";
      document.getElementById("stu-doc-id").value = student.id;
      const idInput = document.getElementById("stu-id");
      idInput.value = student.studentId;
      idInput.readOnly = true;
      document.getElementById("stu-fullname").value = student.fullName;
      document.getElementById("stu-phone").value = student.phone;
      document.getElementById("stu-group").value = student.groupName;
      document.getElementById("stu-photo").value = "";
      openModal("modal-student-form");
    },
    onDeleteStudent: async (student) => {
      if (!confirm(`Delete student "${student.fullName}" (${student.studentId})? This action is logged.`)) {
        return;
      }
      try {
        await deleteStudentRecord({
          student,
          adminEmail: appState.user?.email
        });
        showToast(`Deleted ${student.fullName}.`, "info");
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  renderKelganSection(appState, {
    onRetrySingleSync: async (rec) => {
      showToast(`Retrying Excel sync for ${rec.fullName}...`, "info");
      const res = await syncRecordToOneDrive(rec);
      if (res.ok) {
        showToast(`Synced ${rec.fullName} to OneDrive Excel!`, "success");
      } else {
        showToast(res.error || "Sync failed.", "error");
      }
    }
  });

  renderHistorySection(appState, {
    onOpenEditAttendance: (rec) => {
      document.getElementById("edit-att-record-id").value = rec.recordId;
      document.getElementById("edit-att-student-info").textContent =
        `${rec.fullName} (${rec.studentId}) — ${rec.date}`;
      document.getElementById("edit-att-status").value = rec.status || "Present";
      document.getElementById("edit-att-time").value = rec.arrivalTime || "09:00:00";
      document.getElementById("edit-att-reason").value = "";
      openModal("modal-edit-attendance");
    },
    onQuickMarkStudent: async (student, targetDate, status) => {
      const { db } = getFirebaseHandles();
      const recordId = `${student.studentId}_${targetDate}`;
      const nowTime = getLocalCurrentTime();
      try {
        const record = {
          recordId,
          studentId: student.studentId,
          fullName: student.fullName,
          groupName: student.groupName,
          photoURL: student.photoURL || "",
          date: targetDate,
          arrivalTime: nowTime,
          status,
          excelSynced: false,
          syncStatus: "pending",
          syncError: null,
          recordedBy: appState.user?.email || "admin",
          createdAt: serverTimestamp()
        };
        await setDoc(doc(db, "attendance", recordId), record);
        showToast(`Marked ${student.fullName} as ${status} on ${targetDate}.`, "success");
        syncRecordToOneDrive(record);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  renderGroupsSection(appState, {
    onManageGroup: (groupDocId) => {
      const group = appState.groups.find((g) => g.id === groupDocId);
      if (!group) return;
      document.getElementById("manage-group-title").textContent = `Manage Group: ${group.groupName}`;
      document.getElementById("mg-group-id").value = group.id;
      document.getElementById("mg-old-name").value = group.groupName;
      document.getElementById("mg-new-name").value = group.groupName;
      document.getElementById("mg-teacher").value = group.teacher || "";

      const box = document.getElementById("mg-students-checklist");
      if (!appState.students.length) {
        box.innerHTML = `<div class="empty-state">No students registered yet.</div>`;
      } else {
        box.innerHTML = appState.students
          .map((s) => {
            const inGroup = s.groupName === group.groupName;
            return `
              <div class="checklist-row">
                <div>
                  <strong>${escapeHtml(s.fullName)}</strong>
                  <span class="muted"> (${escapeHtml(s.studentId)}) • Current: ${escapeHtml(s.groupName)}</span>
                </div>
                <button type="button" class="btn btn-sm ${inGroup ? "btn-emerald" : "btn-secondary"}" data-assign-stu="${s.id}" ${inGroup ? "disabled" : ""}>
                  ${inGroup ? "Assigned" : "Assign Here"}
                </button>
              </div>
            `;
          })
          .join("");

        box.querySelectorAll("[data-assign-stu]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const stu = appState.students.find((item) => item.id === btn.dataset.assignStu);
            if (!stu) return;
            try {
              await assignStudentToGroup({
                studentDocId: stu.id,
                studentName: stu.fullName,
                newGroupName: group.groupName,
                adminEmail: appState.user?.email
              });
              showToast(`Assigned ${stu.fullName} to ${group.groupName}.`, "success");
              btn.textContent = "Assigned";
              btn.disabled = true;
            } catch (err) {
              showToast(err.message, "error");
            }
          });
        });
      }

      openModal("modal-manage-group");
    },
    onFilterAttendanceByGroup: (groupName) => {
      switchSection("kelgan");
      const sel = document.getElementById("kelgan-group-filter");
      if (sel) sel.value = groupName;
      refreshAllViews();
    },
    onDeleteGroup: async (groupDocId, groupName) => {
      const assignedCount = appState.students.filter((s) => s.groupName === groupName).length;
      const warn =
        assignedCount > 0
          ? `Group "${groupName}" still has ${assignedCount} student(s). Delete group anyway?`
          : `Delete group "${groupName}"?`;
      if (!confirm(warn)) return;

      try {
        await deleteGroupRecord({
          docId: groupDocId,
          groupName,
          adminEmail: appState.user?.email
        });
        showToast(`Deleted group "${groupName}".`, "info");
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  renderReportPreview(appState);
  renderPendingQueueInSettings();
  renderAuditLogsInSettings();
}

function clearFirestoreListeners() {
  for (const unsub of appState.unsubscribers) {
    if (typeof unsub === "function") unsub();
  }
  appState.unsubscribers = [];
}

function initClassroomQrWidget() {
  const initialUrl = getDefaultClassroomQrUrl();
  const inputEl = document.getElementById("classroom-qr-url-input");
  if (inputEl) inputEl.value = initialUrl;
  renderClassroomQrCard(initialUrl);
}

function startRealtimeFirestoreListeners() {
  clearFirestoreListeners();
  const { db } = getFirebaseHandles();
  if (!db) return;

  const unsubStudents = onSnapshot(
    query(collection(db, "students"), orderBy("fullName", "asc")),
    (snap) => {
      appState.students = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAllViews();
    },
    (err) => showToast(`Students sync error: ${err.message}`, "error")
  );

  const unsubGroups = onSnapshot(
    query(collection(db, "groups"), orderBy("groupName", "asc")),
    (snap) => {
      appState.groups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAllViews();
    },
    (err) => showToast(`Groups sync error: ${err.message}`, "error")
  );

  const unsubAttendance = onSnapshot(
    query(collection(db, "attendance"), orderBy("createdAt", "desc"), limit(1500)),
    (snap) => {
      appState.attendance = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAllViews();
    },
    (err) => showToast(`Attendance sync error: ${err.message}`, "error")
  );

  const unsubAudit = onSnapshot(
    query(collection(db, "auditLogs"), orderBy("timestamp", "desc"), limit(50)),
    (snap) => {
      appState.auditLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAllViews();
    },
    () => {
      // Optional collection; ignore if empty
    }
  );

  appState.unsubscribers.push(unsubStudents, unsubGroups, unsubAttendance, unsubAudit);
}

function switchSection(sectionKey) {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === sectionKey);
  });
  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `section-${sectionKey}`);
  });

  const [title, subtitle] = SECTION_META[sectionKey] || ["Attendly", ""];
  document.getElementById("page-title").textContent = title;
  document.getElementById("page-subtitle").textContent = subtitle;

  // Close mobile sidebar drawer if open
  document.getElementById("sidebar")?.classList.remove("mobile-open");
}

function populateSettingsForms() {
  const fbCfg = getActiveFirebaseConfig();
  if (isFirebaseConfigured(fbCfg)) {
    for (const key of ["projectId", "authDomain", "apiKey", "storageBucket", "messagingSenderId", "appId"]) {
      const el = document.getElementById(`sfb-${key}`);
      if (el) el.value = fbCfg[key] || "";
      const qEl = document.getElementById(`qfb-${key}`);
      if (qEl) qEl.value = fbCfg[key] || "";
    }
  }

  const msCfg = getMsConfig();
  document.getElementById("ms-client-id").value = msCfg.clientId || "";
  document.getElementById("ms-tenant-id").value = msCfg.tenantId || "common";
  document.getElementById("ms-workbook-name").value = msCfg.workbookName || "StudentAttendance.xlsx";
  document.getElementById("ms-table-name").value = msCfg.tableName || "AttendanceTable";
}

function bindUiEvents() {
  // Live clock
  setInterval(() => {
    const clockEl = document.getElementById("live-clock");
    if (clockEl) clockEl.textContent = getLocalCurrentTime();
  }, 1000);

  // Role Selector ("Enter as Admin" vs "Enter as Student")
  document.getElementById("btn-choose-admin")?.addEventListener("click", () => {
    document.getElementById("role-selector-panel")?.classList.add("hidden");
    document.getElementById("admin-login-panel")?.classList.remove("hidden");
    document.getElementById("auth-email")?.focus();
  });

  document.getElementById("btn-back-to-roles")?.addEventListener("click", () => {
    document.getElementById("admin-login-panel")?.classList.add("hidden");
    document.getElementById("role-selector-panel")?.classList.remove("hidden");
  });

  document.getElementById("btn-open-quick-firebase")?.addEventListener("click", () => {
    document.getElementById("quick-firebase-form").classList.toggle("hidden");
  });

  document.getElementById("quick-firebase-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveFirebaseConfig({
      apiKey: document.getElementById("qfb-apiKey").value,
      authDomain: document.getElementById("qfb-authDomain").value,
      projectId: document.getElementById("qfb-projectId").value,
      storageBucket: document.getElementById("qfb-storageBucket").value,
      messagingSenderId: document.getElementById("qfb-messagingSenderId").value,
      appId: document.getElementById("qfb-appId").value
    });
    showToast("Firebase configuration saved. Reloading services...", "success");
    setTimeout(() => location.reload(), 600);
  });

  document.getElementById("settings-firebase-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    saveFirebaseConfig({
      apiKey: document.getElementById("sfb-apiKey").value,
      authDomain: document.getElementById("sfb-authDomain").value,
      projectId: document.getElementById("sfb-projectId").value,
      storageBucket: document.getElementById("sfb-storageBucket").value,
      messagingSenderId: document.getElementById("sfb-messagingSenderId").value,
      appId: document.getElementById("sfb-appId").value
    });
    showToast("Firebase configuration updated. Reloading...", "success");
    setTimeout(() => location.reload(), 600);
  });

  // Single Admin Sign-In submit
  document.getElementById("auth-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("auth-email").value;
    const password = document.getElementById("auth-password").value;

    try {
      await loginAdmin(email, password);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-unauth-logout")?.addEventListener("click", () => logoutAdmin());
  document.getElementById("btn-logout")?.addEventListener("click", async () => {
    clearFirestoreListeners();
    await logoutAdmin();
  });

  // Sidebar navigation & collapse
  document.querySelectorAll(".nav-item[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.nav));
  });
  document.querySelectorAll("[data-jump-nav]").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.jumpNav));
  });
  document.getElementById("sidebar-toggle")?.addEventListener("click", () => {
    document.getElementById("sidebar")?.classList.toggle("collapsed");
  });
  document.getElementById("mobile-menu-btn")?.addEventListener("click", () => {
    document.getElementById("sidebar")?.classList.toggle("mobile-open");
  });

  // Classroom Wall QR Code Controls
  document.getElementById("btn-update-classroom-qr")?.addEventListener("click", () => {
    try {
      const val = document.getElementById("classroom-qr-url-input")?.value;
      const savedUrl = saveClassroomQrUrl(val);
      renderClassroomQrCard(savedUrl);
      showToast("Classroom QR link updated!", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-download-classroom-qr")?.addEventListener("click", () => {
    try {
      downloadClassroomQrPng();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-print-classroom-qr")?.addEventListener("click", () => {
    const container = document.getElementById("classroom-qr-container");
    const urlVal = document.getElementById("classroom-qr-url-input")?.value || getDefaultClassroomQrUrl();
    const img = container?.querySelector("img");
    const canvas = container?.querySelector("canvas");
    const dataUrl = canvas ? canvas.toDataURL("image/png") : img?.src || "";
    if (!dataUrl) {
      showToast("QR image is not ready yet.", "error");
      return;
    }
    const win = window.open("", "_blank", "width=620,height=760");
    if (!win) return;
    win.document.write(`
      <html>
        <head><title>ATTENDLY — Classroom Wall QR Poster</title></head>
        <body style="font-family:sans-serif; text-align:center; padding:48px 24px; color:#060913;">
          <h1 style="font-size:32px; margin-bottom:8px;">ATTENDLY</h1>
          <p style="font-size:18px; color:#334155; margin-bottom:28px;">Scan this QR code when you enter the classroom</p>
          <div style="display:inline-block; padding:20px; border:3px solid #060913; border-radius:20px;">
            <img src="${dataUrl}" style="width:280px; height:280px;" />
          </div>
          <p style="margin-top:24px; font-size:15px; color:#475569;">1. Scan QR with your phone camera<br/>2. Enter your name (first time only)<br/>3. You will appear as Present on the teacher's dashboard</p>
          <p style="margin-top:14px; font-size:12px; color:#94a3b8;">${urlVal}</p>
          <script>window.onload = () => { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  });

  // Modal close handlers
  document.querySelectorAll(".modal-close").forEach((btn) => {
    btn.addEventListener("click", closeAllModals);
  });
  document.getElementById("modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-backdrop") closeAllModals();
  });

  // Students: Open Add Student Modal
  document.getElementById("btn-open-add-student")?.addEventListener("click", () => {
    if (!appState.groups.length) {
      showToast("Create at least one Learning Group first before registering students.", "warn");
      switchSection("groups");
      return;
    }
    document.getElementById("student-modal-title").textContent = "Register New Student";
    document.getElementById("stu-doc-id").value = "";
    const idInput = document.getElementById("stu-id");
    idInput.readOnly = false;
    const nextNum = String(appState.students.length + 1).padStart(3, "0");
    idInput.value = `STU-${new Date().getFullYear()}-${nextNum}`;
    document.getElementById("stu-fullname").value = "";
    document.getElementById("stu-phone").value = "";
    document.getElementById("stu-photo").value = "";
    openModal("modal-student-form");
  });

  // Students: Submit Add / Edit Student
  document.getElementById("student-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById("stu-submit-btn");
    submitBtn.disabled = true;

    const docId = document.getElementById("stu-doc-id").value;
    const studentId = document.getElementById("stu-id").value;
    const fullName = document.getElementById("stu-fullname").value;
    const phone = document.getElementById("stu-phone").value;
    const groupName = document.getElementById("stu-group").value;
    const photoFile = document.getElementById("stu-photo").files?.[0] || null;
    const guardianConsent = document.getElementById("stu-consent").checked;

    try {
      if (!docId) {
        const created = await registerNewStudent({
          studentId,
          fullName,
          phone,
          groupName,
          photoFile,
          guardianConsent,
          existingStudents: appState.students,
          adminEmail: appState.user?.email
        });
        closeAllModals();
        showToast(`Registered ${created.fullName} (${created.studentId})!`, "success");
        appState.activeQrStudent = created;
        renderStudentQrCard(created);
        openModal("modal-qr-card");
      } else {
        const existing = appState.students.find((s) => s.id === docId);
        await updateExistingStudent({
          docId,
          studentId,
          fullName,
          phone,
          groupName,
          photoFile,
          currentPhotoURL: existing?.photoURL,
          currentPhotoPath: existing?.photoPath,
          adminEmail: appState.user?.email
        });
        closeAllModals();
        showToast(`Updated ${fullName}.`, "success");
      }
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Students: Filters
  document.getElementById("student-search")?.addEventListener("input", () => refreshAllViews());
  document.getElementById("student-group-filter")?.addEventListener("change", () => refreshAllViews());

  // QR Card Modal Actions
  document.getElementById("btn-qr-download")?.addEventListener("click", () => {
    if (!appState.activeQrStudent) return;
    try {
      downloadQrPng(appState.activeQrStudent);
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  document.getElementById("btn-qr-print")?.addEventListener("click", () => window.print());
  document.getElementById("btn-qr-regenerate")?.addEventListener("click", async () => {
    if (!appState.activeQrStudent) return;
    if (!confirm("Regenerate QR token? The previous printed QR card will no longer scan.")) return;
    try {
      const updated = await regenerateStudentQrToken(
        appState.activeQrStudent,
        appState.user?.email
      );
      appState.activeQrStudent = updated;
      renderStudentQrCard(updated);
      showToast("QR token regenerated.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Kelgan o‘quvchilar filters & export
  document.getElementById("kelgan-search")?.addEventListener("input", () => refreshAllViews());
  document.getElementById("kelgan-group-filter")?.addEventListener("change", () => refreshAllViews());
  document.getElementById("kelgan-date-filter")?.addEventListener("change", () => refreshAllViews());
  document.getElementById("btn-export-kelgan-today")?.addEventListener("click", () => {
    const targetDate = document.getElementById("kelgan-date-filter")?.value || getLocalTodayDate();
    const rows = appState.attendance.filter((a) => a.date === targetDate);
    try {
      exportRowsToXlsx(rows, `Kelgan_Oquvchilar_${targetDate}`);
      showToast(`Exported ${rows.length} records for ${targetDate}.`, "success");
    } catch (err) {
      showToast(err.message, "warn");
    }
  });

  // Attendance History filters & Absent panel
  document.getElementById("history-search")?.addEventListener("input", () => refreshAllViews());
  document.getElementById("history-group-filter")?.addEventListener("change", () => refreshAllViews());
  document.getElementById("history-date-filter")?.addEventListener("change", () => refreshAllViews());
  document.getElementById("history-month-filter")?.addEventListener("change", () => refreshAllViews());
  document.getElementById("btn-history-clear-filters")?.addEventListener("click", () => {
    document.getElementById("history-search").value = "";
    document.getElementById("history-group-filter").value = "";
    document.getElementById("history-date-filter").value = "";
    document.getElementById("history-month-filter").value = "";
    refreshAllViews();
  });

  document.getElementById("btn-toggle-absentees")?.addEventListener("click", () => {
    document.getElementById("absent-students-panel")?.classList.toggle("hidden");
  });
  document.getElementById("btn-close-absentees")?.addEventListener("click", () => {
    document.getElementById("absent-students-panel")?.classList.add("hidden");
  });

  // Edit Attendance Correction Form
  document.getElementById("edit-attendance-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const recordId = document.getElementById("edit-att-record-id").value;
    const record = appState.attendance.find((a) => a.recordId === recordId);
    if (!record) return;

    try {
      await saveAttendanceCorrection({
        record,
        newStatus: document.getElementById("edit-att-status").value,
        newTime: document.getElementById("edit-att-time").value,
        reason: document.getElementById("edit-att-reason").value,
        adminEmail: appState.user?.email,
        onExcelSyncRequested: (updatedRec) => syncRecordToOneDrive(updatedRec)
      });
      closeAllModals();
      showToast("Attendance record updated and logged in audit trail.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Groups Management
  document.getElementById("create-group-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nameInput = document.getElementById("group-name-input");
    const teacherInput = document.getElementById("group-teacher-input");
    try {
      await createGroup({
        groupName: nameInput.value,
        teacher: teacherInput.value,
        adminEmail: appState.user?.email
      });
      nameInput.value = "";
      teacherInput.value = "";
      showToast("Learning group created.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("rename-group-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await renameGroupAndSyncStudents({
        docId: document.getElementById("mg-group-id").value,
        oldName: document.getElementById("mg-old-name").value,
        newName: document.getElementById("mg-new-name").value,
        teacher: document.getElementById("mg-teacher").value,
        students: appState.students,
        adminEmail: appState.user?.email
      });
      closeAllModals();
      showToast("Group updated.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Excel Reports Section
  document.getElementById("rep-type")?.addEventListener("change", () => {
    applyReportPresetDefaults();
    renderReportPreview(appState);
  });
  document.getElementById("btn-preview-report")?.addEventListener("click", () => {
    renderReportPreview(appState);
  });
  document.getElementById("btn-download-report")?.addEventListener("click", () => {
    const rows = getFilteredReportRows(appState);
    const typeLabel = document.getElementById("rep-type")?.value || "Report";
    try {
      exportRowsToXlsx(rows, `Attendly_${typeLabel}`);
      showToast(`Downloaded Excel report (${rows.length} rows).`, "success");
    } catch (err) {
      showToast(err.message, "warn");
    }
  });

  // Microsoft Entra & OneDrive Sync Settings
  document.getElementById("ms-config-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveMsConfig({
      clientId: document.getElementById("ms-client-id").value,
      tenantId: document.getElementById("ms-tenant-id").value,
      workbookName: document.getElementById("ms-workbook-name").value,
      tableName: document.getElementById("ms-table-name").value
    });
    updateTopbarStatusChips();
    showToast("Microsoft Entra ID settings saved.", "success");
  });

  document.getElementById("btn-ms-signin")?.addEventListener("click", async () => {
    try {
      const account = await signInMicrosoftAccount();
      updateTopbarStatusChips();
      showToast(`Connected Microsoft account: ${account.username}`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-ms-signout")?.addEventListener("click", async () => {
    await signOutMicrosoftAccount();
    updateTopbarStatusChips();
    showToast("Disconnected Microsoft account.", "info");
  });

  document.getElementById("btn-ms-verify-workbook")?.addEventListener("click", async () => {
    try {
      const res = await verifyOrInitializeWorkbook();
      showToast(
        res.created
          ? `Created '${res.workbookName}' with table '${res.tableName}' in OneDrive!`
          : `Verified '${res.workbookName}' and table '${res.tableName}' in OneDrive!`,
        "success"
      );
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  const handleRetryAllPending = async () => {
    const pending = appState.attendance.filter((a) => !a.excelSynced);
    if (!pending.length) {
      showToast("No pending attendance records in queue.", "info");
      return;
    }
    showToast(`Synchronizing ${pending.length} pending record(s)...`, "info");
    try {
      const result = await retryPendingQueue(pending);
      if (result.synced > 0) {
        showToast(`Synchronized ${result.synced} record(s) to OneDrive Excel.`, "success");
      }
      if (result.failed > 0) {
        showToast(`${result.failed} record(s) failed: ${result.lastError}`, "error");
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("btn-ms-retry-all")?.addEventListener("click", handleRetryAllPending);
  document.getElementById("btn-dash-sync-retry")?.addEventListener("click", handleRetryAllPending);
}

async function bootstrapApplication() {
  bindUiEvents();
  populateSettingsForms();
  applyReportPresetDefaults();

  const fbResult = await initFirebaseServices();
  if (!fbResult.ready) {
    document.getElementById("auth-firebase-alert")?.classList.remove("hidden");
    updateTopbarStatusChips();
    return;
  }

  await initMsalClient();
  updateTopbarStatusChips();

  subscribeAuthState(async (user) => {
    const authView = document.getElementById("auth-view");
    const appShell = document.getElementById("app-shell");
    const unauthPanel = document.getElementById("unauthorized-panel");

    if (!user) {
      appState.user = null;
      appState.isAdmin = false;
      clearFirestoreListeners();
      appShell.classList.add("hidden");
      authView.classList.remove("hidden");
      unauthPanel.classList.add("hidden");
      updateTopbarStatusChips();
      return;
    }

    appState.user = user;
    const { isAdmin } = await checkAdminAuthorization(user);

    if (!isAdmin) {
      appState.isAdmin = false;
      appShell.classList.add("hidden");
      authView.classList.remove("hidden");
      document.getElementById("role-selector-panel")?.classList.add("hidden");
      document.getElementById("admin-login-panel")?.classList.remove("hidden");
      unauthPanel.classList.remove("hidden");
      document.getElementById("unauth-email").textContent = user.email;
      updateTopbarStatusChips();
      return;
    }

    appState.isAdmin = true;
    unauthPanel.classList.add("hidden");
    authView.classList.add("hidden");
    appShell.classList.remove("hidden");

    const email = user.email || "admin@attendly.uz";
    document.getElementById("sidebar-admin-email").textContent = email;
    document.getElementById("sidebar-admin-initials").textContent = email
      .slice(0, 2)
      .toUpperCase();

    initClassroomQrWidget();
    startRealtimeFirestoreListeners();
  });
}

document.addEventListener("DOMContentLoaded", bootstrapApplication);
