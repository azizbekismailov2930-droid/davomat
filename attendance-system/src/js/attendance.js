import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getFirebaseHandles } from "./firebase.js";
import { parseScannedQrPayload, playScanTone } from "./qr-scanner.js";

const DEFAULT_AVATAR = "./assets/images/default-avatar.svg";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function getLocalTodayDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getLocalCurrentTime() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function renderScanOutcomeCard(html) {
  const panel = document.getElementById("scan-result-panel");
  if (!panel) return;
  panel.className = "";
  panel.innerHTML = html;
}

/**
 * Core QR & Manual Check-In Verification Pipeline:
 * 1. Identify student in Firestore
 * 2. Check duplicate same-day attendance ("Ushbu o‘quvchi bugun kelgan.")
 * 3. Save attendance to Firestore immediately
 * 4. Trigger OneDrive Excel synchronization
 */
export async function processStudentCheckIn({
  rawQrOrId,
  state,
  adminEmail,
  onExcelSyncRequested,
  onNotify
}) {
  const { db } = getFirebaseHandles();
  const { studentId, qrToken } = parseScannedQrPayload(rawQrOrId);

  if (!studentId) {
    playScanTone("error");
    renderScanOutcomeCard(`
      <div class="scan-outcome-card outcome-error">
        <h3 style="color:#fca5a5; margin-bottom:0.35rem;">O‘quvchi topilmadi.</h3>
        <p class="muted">Invalid or empty QR code payload.</p>
      </div>
    `);
    if (onNotify) onNotify("O‘quvchi topilmadi.", "error");
    return { status: "not_found" };
  }

  const normalizedId = studentId.toUpperCase();
  const student = state.students.find(
    (s) => String(s.studentId).toUpperCase() === normalizedId
  );

  // Validate student existence & anti-clone QR token (when scanned from QR payload)
  if (!student || (qrToken && student.qrToken && qrToken !== student.qrToken)) {
    playScanTone("error");
    renderScanOutcomeCard(`
      <div class="scan-outcome-card outcome-error">
        <h3 style="color:#fca5a5; font-size:1.3rem; margin-bottom:0.4rem;">O‘quvchi topilmadi.</h3>
        <p class="muted">Code <span class="font-mono">${escapeHtml(normalizedId)}</span> is not registered or QR token was regenerated.</p>
      </div>
    `);
    if (onNotify) onNotify("O‘quvchi topilmadi.", "error");
    return { status: "not_found" };
  }

  const today = getLocalTodayDate();
  const recordId = `${student.studentId}_${today}`;

  // Check duplicate attendance on the same day (both in-memory and server check)
  const existingLocal = state.attendance.find((a) => a.recordId === recordId);
  let existingRecord = existingLocal;

  if (!existingRecord) {
    const serverSnap = await getDoc(doc(db, "attendance", recordId));
    if (serverSnap.exists()) {
      existingRecord = serverSnap.data();
    }
  }

  if (existingRecord) {
    playScanTone("duplicate");
    renderScanOutcomeCard(`
      <div class="scan-outcome-card outcome-duplicate">
        <img src="${escapeHtml(student.photoURL || DEFAULT_AVATAR)}" alt="${escapeHtml(student.fullName)}" class="outcome-avatar" style="border-color:var(--accent-amber);" onerror="this.src='${DEFAULT_AVATAR}'" />
        <span class="badge badge-warn" style="margin-bottom:0.5rem;">Duplicate Check-In Blocked</span>
        <h3 style="color:#fcd34d; font-size:1.25rem; margin-bottom:0.35rem;">Ushbu o‘quvchi bugun kelgan.</h3>
        <p><strong>${escapeHtml(student.fullName)}</strong> (${escapeHtml(student.studentId)})</p>
        <p class="muted">First recorded arrival today at <strong class="font-mono">${escapeHtml(existingRecord.arrivalTime)}</strong></p>
      </div>
    `);
    if (onNotify) onNotify("Ushbu o‘quvchi bugun kelgan.", "warn");
    return { status: "duplicate", record: existingRecord };
  }

  // Record attendance immediately in Firestore
  const arrivalTime = getLocalCurrentTime();
  const attendanceRecord = {
    recordId,
    studentId: student.studentId,
    fullName: student.fullName,
    groupName: student.groupName,
    photoURL: student.photoURL || "",
    date: today,
    arrivalTime,
    status: "Present",
    excelSynced: false,
    syncStatus: "pending",
    syncError: null,
    recordedBy: adminEmail || "scanner",
    createdAt: serverTimestamp()
  };

  await setDoc(doc(db, "attendance", recordId), attendanceRecord);

  playScanTone("success");
  renderScanOutcomeCard(`
    <div class="scan-outcome-card outcome-success">
      <img src="${escapeHtml(student.photoURL || DEFAULT_AVATAR)}" alt="${escapeHtml(student.fullName)}" class="outcome-avatar" onerror="this.src='${DEFAULT_AVATAR}'" />
      <span class="badge badge-emerald" style="margin-bottom:0.5rem;">Attendance Recorded Successfully</span>
      <h3 style="font-size:1.3rem;">${escapeHtml(student.fullName)}</h3>
      <p class="muted">Saved to Firebase &amp; queued for OneDrive Excel sync</p>

      <div class="outcome-meta-grid">
        <div class="outcome-meta-item">
          <span>Student ID</span>
          <strong class="font-mono">${escapeHtml(student.studentId)}</strong>
        </div>
        <div class="outcome-meta-item">
          <span>Learning Group</span>
          <strong>${escapeHtml(student.groupName)}</strong>
        </div>
        <div class="outcome-meta-item">
          <span>Current Date</span>
          <strong class="font-mono">${escapeHtml(today)}</strong>
        </div>
        <div class="outcome-meta-item">
          <span>Exact Arrival Time</span>
          <strong class="font-mono text-emerald">${escapeHtml(arrivalTime)}</strong>
        </div>
      </div>
    </div>
  `);

  if (onNotify) {
    onNotify(`${student.fullName} — kelganligi qayd etildi (${arrivalTime})`, "success");
  }

  // Trigger OneDrive Excel synchronization immediately
  if (typeof onExcelSyncRequested === "function") {
    onExcelSyncRequested(attendanceRecord);
  }

  return { status: "recorded", record: attendanceRecord };
}

/**
 * Renders the dedicated "Kelgan o‘quvchilar" live arrivals table.
 */
export function renderKelganSection(state, callbacks) {
  const tbody = document.getElementById("kelgan-tbody");
  const countEl = document.getElementById("kelgan-daily-count");
  const navBadge = document.getElementById("nav-kelgan-badge");
  const dateInput = document.getElementById("kelgan-date-filter");

  if (!tbody) return;

  const today = getLocalTodayDate();
  if (dateInput && !dateInput.value) {
    dateInput.value = today;
  }
  const targetDate = dateInput?.value || today;
  const search = (document.getElementById("kelgan-search")?.value || "").trim().toLowerCase();
  const groupFilter = document.getElementById("kelgan-group-filter")?.value || "";

  // Today's total present count for sidebar badge
  const todayPresentCount = state.attendance.filter(
    (a) => a.date === today && (a.status === "Present" || a.status === "Late")
  ).length;
  if (navBadge) navBadge.textContent = String(todayPresentCount);

  const filtered = state.attendance
    .filter((a) => {
      const matchesDate = a.date === targetDate;
      const matchesGroup = !groupFilter || a.groupName === groupFilter;
      const matchesSearch =
        !search ||
        String(a.fullName).toLowerCase().includes(search) ||
        String(a.studentId).toLowerCase().includes(search);
      return matchesDate && matchesGroup && matchesSearch;
    })
    .sort((a, b) => String(b.arrivalTime).localeCompare(String(a.arrivalTime)));

  if (countEl) countEl.textContent = String(filtered.length);

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No arrivals recorded for ${escapeHtml(targetDate)}.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((r) => {
      const studentObj = state.students.find((s) => s.studentId === r.studentId);
      const photo = r.photoURL || studentObj?.photoURL || DEFAULT_AVATAR;
      const syncHtml = r.excelSynced
        ? `<span class="badge badge-emerald">Synced</span>`
        : `<button type="button" class="btn btn-sm btn-danger" data-retry-record="${escapeHtml(r.recordId)}" title="${escapeHtml(r.syncError || "Pending OneDrive sync")}">Retry Sync</button>`;

      return `
        <tr>
          <td>
            <img src="${escapeHtml(photo)}" alt="${escapeHtml(r.fullName)}" class="avatar-sm" onerror="this.src='${DEFAULT_AVATAR}'" />
          </td>
          <td><strong>${escapeHtml(r.fullName)}</strong></td>
          <td><span class="badge badge-neutral font-mono">${escapeHtml(r.studentId)}</span></td>
          <td><span class="badge badge-cyan">${escapeHtml(r.groupName)}</span></td>
          <td class="font-mono">${escapeHtml(r.date)}</td>
          <td class="font-mono text-emerald"><strong>${escapeHtml(r.arrivalTime)}</strong></td>
          <td><span class="badge ${r.status === "Present" ? "badge-emerald" : "badge-warn"}">${escapeHtml(r.status)}</span></td>
          <td>${syncHtml}</td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("[data-retry-record]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rec = state.attendance.find((a) => a.recordId === btn.dataset.retryRecord);
      if (rec && callbacks.onRetrySingleSync) {
        callbacks.onRetrySingleSync(rec);
      }
    });
  });
}

/**
 * Renders Attendance History + Absent Students identification + Audit-logged Corrections.
 */
export function renderHistorySection(state, callbacks) {
  const tbody = document.getElementById("history-tbody");
  const absentTbody = document.getElementById("absent-tbody");
  const absentCountEl = document.getElementById("history-absent-count");
  const absentTargetDateEl = document.getElementById("absent-target-date");

  if (!tbody) return;

  const search = (document.getElementById("history-search")?.value || "").trim().toLowerCase();
  const groupFilter = document.getElementById("history-group-filter")?.value || "";
  const dateFilter = document.getElementById("history-date-filter")?.value || "";
  const monthFilter = document.getElementById("history-month-filter")?.value || "";

  const filtered = state.attendance
    .filter((a) => {
      const matchesGroup = !groupFilter || a.groupName === groupFilter;
      const matchesDate = !dateFilter || a.date === dateFilter;
      const matchesMonth = !monthFilter || String(a.date).startsWith(monthFilter);
      const matchesSearch =
        !search ||
        String(a.fullName).toLowerCase().includes(search) ||
        String(a.studentId).toLowerCase().includes(search);
      return matchesGroup && matchesDate && matchesMonth && matchesSearch;
    })
    .sort((a, b) => {
      const dCmp = String(b.date).localeCompare(String(a.date));
      return dCmp !== 0 ? dCmp : String(b.arrivalTime).localeCompare(String(a.arrivalTime));
    });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No attendance records match the selected filters.</td></tr>`;
  } else {
    tbody.innerHTML = filtered
      .map(
        (r) => `
        <tr>
          <td class="font-mono">${escapeHtml(r.date)}</td>
          <td><strong>${escapeHtml(r.fullName)}</strong></td>
          <td class="font-mono">${escapeHtml(r.studentId)}</td>
          <td><span class="badge badge-cyan">${escapeHtml(r.groupName)}</span></td>
          <td class="font-mono">${escapeHtml(r.arrivalTime)}</td>
          <td><span class="badge ${r.status === "Present" ? "badge-emerald" : r.status === "Absent" ? "badge-rose" : "badge-warn"}">${escapeHtml(r.status)}</span></td>
          <td><span class="badge ${r.excelSynced ? "badge-emerald" : "badge-warn"}">${r.excelSynced ? "Synced" : "Pending"}</span></td>
          <td class="text-right">
            <button type="button" class="btn btn-sm btn-ghost" data-edit-att="${escapeHtml(r.recordId)}">Edit / Audit</button>
          </td>
        </tr>
      `
      )
      .join("");

    tbody.querySelectorAll("[data-edit-att]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = state.attendance.find((a) => a.recordId === btn.dataset.editAtt);
        if (rec && callbacks.onOpenEditAttendance) {
          callbacks.onOpenEditAttendance(rec);
        }
      });
    });
  }

  // Compute absent students for target date (defaults to today if no date selected)
  const targetAbsentDate = dateFilter || getLocalTodayDate();
  if (absentTargetDateEl) absentTargetDateEl.textContent = targetAbsentDate;

  const presentIdsOnDate = new Set(
    state.attendance
      .filter((a) => a.date === targetAbsentDate && a.status !== "Absent")
      .map((a) => a.studentId)
  );

  const absentees = state.students.filter((s) => {
    const matchesGroup = !groupFilter || s.groupName === groupFilter;
    return matchesGroup && !presentIdsOnDate.has(s.studentId);
  });

  if (absentCountEl) absentCountEl.textContent = String(absentees.length);

  if (absentTbody) {
    if (!absentees.length) {
      absentTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Zero absent students for ${escapeHtml(targetAbsentDate)}.</td></tr>`;
    } else {
      absentTbody.innerHTML = absentees
        .map(
          (s) => `
          <tr>
            <td><strong>${escapeHtml(s.fullName)}</strong></td>
            <td class="font-mono">${escapeHtml(s.studentId)}</td>
            <td><span class="badge badge-cyan">${escapeHtml(s.groupName)}</span></td>
            <td class="font-mono">${escapeHtml(s.phone)}</td>
            <td class="text-right">
              <div class="btn-row" style="justify-content:flex-end;">
                <button type="button" class="btn btn-sm btn-emerald" data-mark-absent-stu="${s.id}" data-mark-status="Present">Mark Present</button>
                <button type="button" class="btn btn-sm btn-secondary" data-mark-absent-stu="${s.id}" data-mark-status="Excused">Mark Excused</button>
              </div>
            </td>
          </tr>
        `
        )
        .join("");

      absentTbody.querySelectorAll("[data-mark-absent-stu]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const stu = state.students.find((item) => item.id === btn.dataset.markAbsentStu);
          if (stu && callbacks.onQuickMarkStudent) {
            callbacks.onQuickMarkStudent(stu, targetAbsentDate, btn.dataset.markStatus);
          }
        });
      });
    }
  }
}

export async function saveAttendanceCorrection({
  record,
  newStatus,
  newTime,
  reason,
  adminEmail,
  onExcelSyncRequested
}) {
  const { db } = getFirebaseHandles();
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) throw new Error("An audit reason is required when editing attendance.");

  const prevSummary = `${record.status} @ ${record.arrivalTime}`;
  const nextSummary = `${newStatus} @ ${newTime}`;

  await updateDoc(doc(db, "attendance", record.recordId), {
    status: newStatus,
    arrivalTime: newTime,
    excelSynced: false,
    syncStatus: "retry_requested",
    updatedAt: serverTimestamp()
  });

  await addDoc(collection(db, "auditLogs"), {
    action: "ATTENDANCE_CORRECTED",
    recordId: record.recordId,
    studentId: record.studentId,
    details: `${record.fullName} (${record.date}): ${prevSummary} → ${nextSummary} | Reason: ${cleanReason}`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });

  if (typeof onExcelSyncRequested === "function") {
    onExcelSyncRequested({
      ...record,
      status: newStatus,
      arrivalTime: newTime
    });
  }
}
