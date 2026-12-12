import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  query,
  orderBy,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import {
  initFirebaseServices,
  isFirebaseConfigured,
  getFirebaseHandles
} from "./firebase.js";

import {
  startQrCameraScanner,
  stopQrCameraScanner,
  isCameraRunning,
  parseClassroomQrPayload,
  playScanTone
} from "./qr-scanner.js";

import { generateQrToken } from "./qr-generator.js";

const STUDENT_PROFILE_KEY = "attendly_registered_student_v1";
const DEFAULT_AVATAR = "./assets/images/default-avatar.svg";

let activeStudent = null;
let allRegisteredStudents = [];
let cameViaClassroomQrLink = false;

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getLocalTodayDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getLocalCurrentTime() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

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

function getSavedStudentProfile() {
  try {
    const raw = localStorage.getItem(STUDENT_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.studentId && parsed.fullName) return parsed;
  } catch (_) {}
  return null;
}

function saveStudentProfileLocally(studentObj) {
  localStorage.setItem(
    STUDENT_PROFILE_KEY,
    JSON.stringify({
      studentId: studentObj.studentId,
      fullName: studentObj.fullName,
      groupName: studentObj.groupName || "General Group",
      phone: studentObj.phone || ""
    })
  );
}

function clearSavedStudentProfile() {
  localStorage.removeItem(STUDENT_PROFILE_KEY);
}

function renderScanOutcome(html) {
  const panel = document.getElementById("scan-result-panel");
  if (!panel) return;
  panel.className = "";
  panel.innerHTML = html;
}

function showRegistrationView() {
  document.getElementById("student-register-section")?.classList.remove("hidden");
  document.getElementById("student-checkin-section")?.classList.add("hidden");
  if (cameViaClassroomQrLink) {
    document.getElementById("classroom-qr-detected-banner")?.classList.remove("hidden");
    const submitBtn = document.getElementById("btn-register-student-submit");
    if (submitBtn) submitBtn.textContent = "Register & Mark Me Present Now →";
  }
}

function showCheckInView(student) {
  activeStudent = student;
  document.getElementById("student-register-section")?.classList.add("hidden");
  document.getElementById("classroom-qr-detected-banner")?.classList.add("hidden");
  document.getElementById("student-checkin-section")?.classList.remove("hidden");

  document.getElementById("active-student-name").textContent = student.fullName;
  document.getElementById("active-student-group").textContent = student.groupName || "General Group";
  document.getElementById("active-student-id").textContent = student.studentId;
}

async function loadGroupsAndStudents() {
  const { db } = getFirebaseHandles();
  if (!db) return;

  try {
    const grpSnap = await getDocs(query(collection(db, "groups"), orderBy("groupName", "asc")));
    const groupSelect = document.getElementById("sr-group");
    if (groupSelect) {
      if (grpSnap.empty) {
        groupSelect.innerHTML = `<option value="General Group">General Group</option>`;
      } else {
        groupSelect.innerHTML = grpSnap.docs
          .map((d) => {
            const name = d.data().groupName;
            return `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
          })
          .join("");
      }
    }
  } catch (err) {
    console.warn("Could not load groups:", err);
  }

  try {
    const stuSnap = await getDocs(query(collection(db, "students"), orderBy("fullName", "asc")));
    allRegisteredStudents = stuSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const existingSelect = document.getElementById("existing-student-select");
    if (existingSelect) {
      if (!allRegisteredStudents.length) {
        existingSelect.innerHTML = `<option value="">No registered students yet</option>`;
      } else {
        existingSelect.innerHTML =
          `<option value="">-- Choose your name --</option>` +
          allRegisteredStudents
            .map(
              (s) =>
                `<option value="${escapeHtml(s.studentId)}">${escapeHtml(s.fullName)} (${escapeHtml(s.groupName)})</option>`
            )
            .join("");
      }
    }
  } catch (err) {
    console.warn("Could not load students:", err);
  }
}

async function markRegisteredStudentPresent(student, roomId = "CLASSROOM-1") {
  const { db } = getFirebaseHandles();
  if (!db) {
    showToast("Firebase is not initialized. Paste your keys in src/js/firebase.js.", "error");
    return;
  }

  const today = getLocalTodayDate();
  const recordId = `${student.studentId}_${today}`;

  try {
    // Prevent duplicate check-ins on the same day
    const existingSnap = await getDoc(doc(db, "attendance", recordId));
    if (existingSnap.exists()) {
      const existing = existingSnap.data();
      playScanTone("duplicate");
      renderScanOutcome(`
        <div class="scan-outcome-card outcome-duplicate">
          <img src="${DEFAULT_AVATAR}" alt="${escapeHtml(student.fullName)}" class="outcome-avatar" style="border-color:var(--accent-amber);" />
          <span class="badge badge-warn" style="margin-bottom:0.5rem;">Already Checked In Today</span>
          <h3 style="color:#fcd34d; font-size:1.25rem; margin-bottom:0.35rem;">Ushbu o‘quvchi bugun kelgan.</h3>
          <p><strong>${escapeHtml(student.fullName)}</strong> (${escapeHtml(student.groupName)})</p>
          <p class="muted">Arrival recorded at <strong class="font-mono">${escapeHtml(existing.arrivalTime)}</strong></p>
        </div>
      `);
      showToast(`${student.fullName} — bugun allaqachon kelgan (${existing.arrivalTime}).`, "warn");
      return;
    }

    const arrivalTime = getLocalCurrentTime();
    const attendanceRecord = {
      recordId,
      studentId: student.studentId,
      fullName: student.fullName,
      groupName: student.groupName || "General Group",
      photoURL: student.photoURL || "",
      roomId,
      date: today,
      arrivalTime,
      status: "Present",
      excelSynced: false,
      syncStatus: "pending",
      syncError: null,
      recordedBy: "student-portal",
      createdAt: serverTimestamp()
    };

    await setDoc(doc(db, "attendance", recordId), attendanceRecord);

    playScanTone("success");
    renderScanOutcome(`
      <div class="scan-outcome-card outcome-success">
        <img src="${DEFAULT_AVATAR}" alt="${escapeHtml(student.fullName)}" class="outcome-avatar" />
        <span class="badge badge-emerald" style="margin-bottom:0.5rem;">Present • Added to Came Students</span>
        <h3 style="font-size:1.3rem;">${escapeHtml(student.fullName)}</h3>
        <p class="muted">Kelganligi qayd etildi — live on Admin Dashboard</p>

        <div class="outcome-meta-grid">
          <div class="outcome-meta-item">
            <span>Student ID</span>
            <strong class="font-mono">${escapeHtml(student.studentId)}</strong>
          </div>
          <div class="outcome-meta-item">
            <span>Group</span>
            <strong>${escapeHtml(student.groupName || "General Group")}</strong>
          </div>
          <div class="outcome-meta-item">
            <span>Date</span>
            <strong class="font-mono">${escapeHtml(today)}</strong>
          </div>
          <div class="outcome-meta-item">
            <span>Arrival Time</span>
            <strong class="font-mono text-emerald">${escapeHtml(arrivalTime)}</strong>
          </div>
        </div>
      </div>
    `);

    showToast(`${student.fullName} — kelganlar ro‘yxatiga qo‘shildi (${arrivalTime})`, "success");
  } catch (err) {
    playScanTone("error");
    renderScanOutcome(`
      <div class="scan-outcome-card outcome-error">
        <h3 style="color:#fca5a5; margin-bottom:0.35rem;">Check-In Error</h3>
        <p class="muted">${escapeHtml(err.message)}</p>
      </div>
    `);
    showToast(err.message, "error");
  }
}

async function handleClassroomQrScanned(rawDecodedText) {
  const { isClassroomQr, roomId } = parseClassroomQrPayload(rawDecodedText);
  if (!isClassroomQr) {
    playScanTone("error");
    renderScanOutcome(`
      <div class="scan-outcome-card outcome-error">
        <h3 style="color:#fca5a5; margin-bottom:0.35rem;">Invalid QR Code</h3>
        <p class="muted">Please scan the official <strong>ATTENDLY Classroom QR Code</strong> posted in the classroom.</p>
      </div>
    `);
    showToast("Invalid QR code. Scan the classroom wall QR.", "error");
    return;
  }

  if (!activeStudent) {
    showRegistrationView();
    showToast("Register your name first, then scan the classroom QR.", "info");
    return;
  }

  await markRegisteredStudentPresent(activeStudent, roomId);
}

function startClock() {
  const tick = () => {
    const el = document.getElementById("student-live-clock");
    if (el) el.textContent = getLocalCurrentTime();
  };
  tick();
  setInterval(tick, 1000);
}

document.addEventListener("DOMContentLoaded", async () => {
  startClock();

  const urlParams = new URLSearchParams(window.location.search);
  const roomFromUrl = urlParams.get("room") || urlParams.get("checkin");
  cameViaClassroomQrLink = Boolean(roomFromUrl);

  const fbChip = document.getElementById("student-fb-chip");
  const fbText = document.getElementById("student-fb-text");
  const fbAlert = document.getElementById("student-firebase-alert");

  const fbResult = await initFirebaseServices();
  if (!fbResult.ready || !isFirebaseConfigured()) {
    fbAlert?.classList.remove("hidden");
    if (fbChip && fbText) {
      fbChip.className = "status-chip chip-warn";
      fbText.textContent = "Firebase: Keys Required";
    }
  } else {
    if (fbChip && fbText) {
      fbChip.className = "status-chip chip-ok";
      fbText.textContent = "Firebase: Ready";
    }
    await loadGroupsAndStudents();
  }

  // Check if student already registered on this device
  const saved = getSavedStudentProfile();
  if (saved) {
    showCheckInView(saved);
    // If they reached student.html by scanning the 1 Classroom QR with their phone camera, check them in immediately!
    if (cameViaClassroomQrLink && isFirebaseConfigured()) {
      await markRegisteredStudentPresent(saved, roomFromUrl || "CLASSROOM-1");
    }
  } else {
    showRegistrationView();
  }

  // Self-registration submit
  document.getElementById("student-self-register-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { db } = getFirebaseHandles();
    if (!db) {
      showToast("Firebase is not initialized. Paste your keys in src/js/firebase.js.", "error");
      return;
    }

    const fullName = document.getElementById("sr-fullname").value.trim();
    const groupName = document.getElementById("sr-group").value || "General Group";
    const phone = document.getElementById("sr-phone").value.trim();

    if (fullName.length < 2) {
      showToast("Please enter your full name.", "error");
      return;
    }

    try {
      // Check if a student with the exact same name & group already exists
      let studentProfile = allRegisteredStudents.find(
        (s) =>
          s.fullName.trim().toLowerCase() === fullName.toLowerCase() &&
          (s.groupName || "General Group").toLowerCase() === groupName.toLowerCase()
      );

      if (!studentProfile) {
        const studentId = `STU-${Math.floor(1000 + Math.random() * 9000)}`;
        studentProfile = {
          studentId,
          fullName,
          groupName,
          phone,
          photoURL: "",
          qrToken: generateQrToken(),
          guardianConsent: true,
          registeredVia: "student-portal",
          createdAt: serverTimestamp()
        };
        await setDoc(doc(db, "students", studentId), studentProfile);
      }

      saveStudentProfileLocally(studentProfile);
      showCheckInView(studentProfile);
      showToast(`Welcome, ${studentProfile.fullName}! Profile saved.`, "success");

      // If they opened the page from the Classroom Wall QR code, immediately mark them Present!
      if (cameViaClassroomQrLink) {
        await markRegisteredStudentPresent(studentProfile, roomFromUrl || "CLASSROOM-1");
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Toggle "Find My Registered Name"
  document.getElementById("btn-toggle-existing-picker")?.addEventListener("click", () => {
    document.getElementById("existing-student-picker")?.classList.toggle("hidden");
  });

  document.getElementById("btn-use-existing-student")?.addEventListener("click", async () => {
    const selectedId = document.getElementById("existing-student-select")?.value;
    if (!selectedId) {
      showToast("Please select your name from the list.", "warn");
      return;
    }
    const found = allRegisteredStudents.find((s) => s.studentId === selectedId);
    if (!found) return;

    saveStudentProfileLocally(found);
    showCheckInView(found);
    if (cameViaClassroomQrLink) {
      await markRegisteredStudentPresent(found, roomFromUrl || "CLASSROOM-1");
    }
  });

  // Switch student on device
  document.getElementById("btn-change-student")?.addEventListener("click", async () => {
    if (isCameraRunning()) {
      await stopQrCameraScanner();
    }
    clearSavedStudentProfile();
    activeStudent = null;
    showRegistrationView();
  });

  // Camera scanner buttons
  document.getElementById("btn-start-scanner")?.addEventListener("click", async () => {
    try {
      await startQrCameraScanner({
        onDecodedText: async (decodedText) => {
          await handleClassroomQrScanned(decodedText);
        }
      });
      document.getElementById("btn-start-scanner")?.classList.add("hidden");
      document.getElementById("btn-stop-scanner")?.classList.remove("hidden");
      const badge = document.getElementById("scan-lock-badge");
      if (badge) {
        badge.textContent = "Scanning Active";
        badge.className = "badge badge-emerald";
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-stop-scanner")?.addEventListener("click", async () => {
    if (isCameraRunning()) {
      await stopQrCameraScanner();
    }
    document.getElementById("btn-start-scanner")?.classList.remove("hidden");
    document.getElementById("btn-stop-scanner")?.classList.add("hidden");
    const badge = document.getElementById("scan-lock-badge");
    if (badge) {
      badge.textContent = "Camera Stopped";
      badge.className = "badge badge-neutral";
    }
  });

  // Direct classroom check-in button (when student opened student.html via phone's camera scanning the classroom QR)
  document.getElementById("btn-confirm-classroom-checkin")?.addEventListener("click", async () => {
    if (!activeStudent) return;
    await markRegisteredStudentPresent(activeStudent, roomFromUrl || "CLASSROOM-1");
  });
});
