import {
  collection,
  addDoc,
  doc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { getFirebaseHandles } from "./firebase.js";
import { generateQrToken } from "./qr-generator.js";

const DEFAULT_AVATAR = "./assets/images/default-avatar.svg";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatCreatedDate(ts) {
  if (!ts) return "Just now";
  if (typeof ts.toDate === "function") {
    return ts.toDate().toISOString().slice(0, 10);
  }
  return String(ts).slice(0, 10);
}

async function uploadStudentPhoto(studentId, file) {
  if (!file) return { photoURL: "", photoPath: "" };

  // Compress to a lightweight 200x200 JPEG data URL so student photos work on the Free Firebase Spark plan without Storage billing
  return new Promise((resolve) => {
    const img = new Image();
    const reader = new FileReader();
    reader.onload = (e) => {
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const size = 200;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve({ photoURL: canvas.toDataURL("image/jpeg", 0.8), photoPath: "" });
      };
      img.onerror = () => resolve({ photoURL: "", photoPath: "" });
      img.src = e.target.result;
    };
    reader.onerror = () => resolve({ photoURL: "", photoPath: "" });
    reader.readAsDataURL(file);
  });
}

export async function registerNewStudent({
  studentId,
  fullName,
  phone,
  groupName,
  photoFile,
  guardianConsent,
  existingStudents,
  adminEmail
}) {
  const { db } = getFirebaseHandles();
  const cleanId = String(studentId || "").trim().toUpperCase();
  const cleanName = String(fullName || "").trim();
  const cleanPhone = String(phone || "").trim();
  const cleanGroup = String(groupName || "").trim();

  if (!cleanId || !cleanName || !cleanPhone || !cleanGroup) {
    throw new Error("All required student fields must be filled.");
  }
  if (!guardianConsent) {
    throw new Error("Parent/guardian consent confirmation is required.");
  }

  // Prevent duplicate Student IDs (in-memory + Firestore server check)
  if (existingStudents.some((s) => String(s.studentId).toUpperCase() === cleanId)) {
    throw new Error(`Student ID "${cleanId}" is already registered.`);
  }
  const dupSnap = await getDocs(
    query(collection(db, "students"), where("studentId", "==", cleanId))
  );
  if (!dupSnap.empty) {
    throw new Error(`Student ID "${cleanId}" already exists in Firestore.`);
  }

  const { photoURL, photoPath } = await uploadStudentPhoto(cleanId, photoFile);
  const qrToken = generateQrToken();

  const payload = {
    studentId: cleanId,
    fullName: cleanName,
    phone: cleanPhone,
    groupName: cleanGroup,
    photoURL,
    photoPath,
    qrToken,
    guardianConsent: true,
    createdAt: serverTimestamp()
  };

  const docRef = await addDoc(collection(db, "students"), payload);

  await addDoc(collection(db, "auditLogs"), {
    action: "STUDENT_REGISTERED",
    details: `Registered student ${cleanName} (${cleanId}) in group "${cleanGroup}"`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });

  return {
    id: docRef.id,
    ...payload,
    createdAt: new Date().toISOString().slice(0, 10)
  };
}

export async function updateExistingStudent({
  docId,
  studentId,
  fullName,
  phone,
  groupName,
  photoFile,
  currentPhotoURL,
  currentPhotoPath,
  adminEmail
}) {
  const { db } = getFirebaseHandles();
  const cleanName = String(fullName || "").trim();
  const cleanPhone = String(phone || "").trim();
  const cleanGroup = String(groupName || "").trim();

  if (!cleanName || !cleanPhone || !cleanGroup) {
    throw new Error("Full name, phone, and group are required.");
  }

  let photoURL = currentPhotoURL || "";
  let photoPath = currentPhotoPath || "";

  if (photoFile) {
    const uploaded = await uploadStudentPhoto(studentId, photoFile);
    photoURL = uploaded.photoURL;
    photoPath = uploaded.photoPath;
  }

  await updateDoc(doc(db, "students", docId), {
    fullName: cleanName,
    phone: cleanPhone,
    groupName: cleanGroup,
    photoURL,
    photoPath,
    updatedAt: serverTimestamp()
  });

  await addDoc(collection(db, "auditLogs"), {
    action: "STUDENT_UPDATED",
    details: `Updated student profile for ${cleanName} (${studentId})`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });
}

export async function deleteStudentRecord({ student, adminEmail }) {
  const { db, storage } = getFirebaseHandles();
  await deleteDoc(doc(db, "students", student.id));

  if (student.photoPath && storage) {
    try {
      await deleteObject(storageRef(storage, student.photoPath));
    } catch (_) {
      // Ignore if file already removed
    }
  }

  await addDoc(collection(db, "auditLogs"), {
    action: "STUDENT_DELETED",
    details: `Deleted student ${student.fullName} (${student.studentId})`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });
}

export function renderStudentsTable(state, callbacks) {
  const tbody = document.getElementById("students-tbody");
  if (!tbody) return;

  const search = (document.getElementById("student-search")?.value || "").trim().toLowerCase();
  const groupFilter = document.getElementById("student-group-filter")?.value || "";

  const filtered = state.students.filter((s) => {
    const matchesGroup = !groupFilter || s.groupName === groupFilter;
    const matchesSearch =
      !search ||
      String(s.fullName).toLowerCase().includes(search) ||
      String(s.studentId).toLowerCase().includes(search) ||
      String(s.phone).toLowerCase().includes(search);
    return matchesGroup && matchesSearch;
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No students match the current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (s) => `
      <tr>
        <td>
          <div class="student-cell">
            <img src="${escapeHtml(s.photoURL || DEFAULT_AVATAR)}" alt="${escapeHtml(s.fullName)}" class="avatar-sm" onerror="this.src='${DEFAULT_AVATAR}'" />
            <div>
              <strong>${escapeHtml(s.fullName)}</strong>
            </div>
          </div>
        </td>
        <td><span class="badge badge-neutral font-mono">${escapeHtml(s.studentId)}</span></td>
        <td><span class="badge badge-cyan">${escapeHtml(s.groupName)}</span></td>
        <td class="font-mono" style="font-size:0.83rem;">${escapeHtml(s.phone)}</td>
        <td class="muted">${escapeHtml(formatCreatedDate(s.createdAt))}</td>
        <td>
          <button type="button" class="btn btn-sm btn-secondary" data-stu-action="qr" data-id="${s.id}">
            View QR
          </button>
        </td>
        <td class="text-right">
          <div class="btn-row" style="justify-content:flex-end;">
            <button type="button" class="btn btn-sm btn-ghost" data-stu-action="profile" data-id="${s.id}">Profile</button>
            <button type="button" class="btn btn-sm btn-ghost" data-stu-action="edit" data-id="${s.id}">Edit</button>
            <button type="button" class="btn btn-sm btn-danger" data-stu-action="delete" data-id="${s.id}">Delete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-stu-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.stuAction;
      const student = state.students.find((item) => item.id === btn.dataset.id);
      if (!student) return;
      if (action === "qr") callbacks.onViewQr(student);
      if (action === "profile") callbacks.onViewProfile(student);
      if (action === "edit") callbacks.onEditStudent(student);
      if (action === "delete") callbacks.onDeleteStudent(student);
    });
  });
}

export function renderStudentProfileModal(student, attendanceRecords) {
  const container = document.getElementById("student-profile-body");
  if (!container) return;

  const studentAtt = attendanceRecords
    .filter((a) => a.studentId === student.studentId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const presentCount = studentAtt.filter((a) => a.status === "Present" || a.status === "Late").length;
  const totalTracked = studentAtt.length;
  const rate = totalTracked > 0 ? Math.round((presentCount / totalTracked) * 100) : 100;

  container.innerHTML = `
    <div style="display:flex; align-items:center; gap:1rem; margin-bottom:1.25rem;">
      <img src="${escapeHtml(student.photoURL || DEFAULT_AVATAR)}" alt="${escapeHtml(student.fullName)}" style="width:68px; height:68px; border-radius:50%; object-fit:cover; border:2px solid var(--accent-cyan);" onerror="this.src='${DEFAULT_AVATAR}'" />
      <div>
        <h4 style="font-size:1.2rem;">${escapeHtml(student.fullName)}</h4>
        <div class="btn-row" style="margin-top:0.3rem;">
          <span class="badge badge-neutral font-mono">${escapeHtml(student.studentId)}</span>
          <span class="badge badge-cyan">${escapeHtml(student.groupName)}</span>
          <span class="badge badge-emerald">${rate}% Attendance</span>
        </div>
        <p class="muted" style="margin-top:0.3rem;">Phone: ${escapeHtml(student.phone)} • Joined: ${escapeHtml(formatCreatedDate(student.createdAt))}</p>
      </div>
    </div>

    <h4 style="font-size:0.95rem; margin-bottom:0.65rem;">Attendance History (${studentAtt.length} records)</h4>
    <div class="table-container" style="max-height:260px; overflow-y:auto;">
      <table class="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Arrival Time</th>
            <th>Status</th>
            <th>Excel Sync</th>
          </tr>
        </thead>
        <tbody>
          ${
            studentAtt.length
              ? studentAtt
                  .map(
                    (r) => `
                  <tr>
                    <td class="font-mono">${escapeHtml(r.date)}</td>
                    <td class="font-mono">${escapeHtml(r.arrivalTime)}</td>
                    <td><span class="badge ${r.status === "Present" ? "badge-emerald" : "badge-warn"}">${escapeHtml(r.status)}</span></td>
                    <td><span class="badge ${r.excelSynced ? "badge-emerald" : "badge-warn"}">${r.excelSynced ? "Synced" : "Pending"}</span></td>
                  </tr>
                `
                  )
                  .join("")
              : `<tr><td colspan="4" class="empty-cell">No attendance records for this student yet.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  `;
}
