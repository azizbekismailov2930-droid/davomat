import { doc, updateDoc, addDoc, collection, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getFirebaseHandles } from "./firebase.js";

const CLASSROOM_QR_URL_KEY = "attendly_classroom_qr_url_v1";

export function generateQrToken() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function getDefaultClassroomQrUrl() {
  try {
    const saved = localStorage.getItem(CLASSROOM_QR_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch (_) {}

  // Build URL from current location if hosted over http/https, otherwise default Firebase Hosting URL
  if (typeof window !== "undefined" && window.location && /^https?:/.test(window.location.protocol)) {
    const baseUrl = window.location.href.split("?")[0].split("#")[0];
    const dirUrl = baseUrl.endsWith("/")
      ? baseUrl
      : baseUrl.substring(0, baseUrl.lastIndexOf("/") + 1);
    return `${dirUrl}student.html?room=CLASSROOM-1`;
  }
  return "https://YOUR-PROJECT.web.app/student.html?room=CLASSROOM-1";
}

export function saveClassroomQrUrl(url) {
  const clean = String(url || "").trim();
  if (!clean) throw new Error("Classroom QR URL cannot be empty.");
  localStorage.setItem(CLASSROOM_QR_URL_KEY, clean);
  return clean;
}

/**
 * Renders the single Classroom Wall QR Code on the Admin Dashboard.
 */
export function renderClassroomQrCard(customUrl, containerId = "classroom-qr-container") {
  const container = document.getElementById(containerId);
  if (!container) return "";

  const targetUrl = String(customUrl || getDefaultClassroomQrUrl()).trim();
  container.innerHTML = "";

  if (typeof window.QRCode === "function") {
    new window.QRCode(container, {
      text: targetUrl,
      width: 200,
      height: 200,
      colorDark: "#060913",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.H
    });
  } else {
    container.textContent = targetUrl;
  }

  const inputEl = document.getElementById("classroom-qr-url-input");
  if (inputEl && !inputEl.value) {
    inputEl.value = targetUrl;
  }

  return targetUrl;
}

export function downloadClassroomQrPng(containerId = "classroom-qr-container") {
  const container = document.getElementById(containerId);
  if (!container) return;

  const canvas = container.querySelector("canvas");
  const img = container.querySelector("img");
  let dataUrl = "";

  if (canvas) {
    dataUrl = canvas.toDataURL("image/png");
  } else if (img && img.src) {
    dataUrl = img.src;
  }

  if (!dataUrl) {
    throw new Error("Classroom QR image is not ready yet.");
  }

  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = "ATTENDLY_Classroom_Wall_QR.png";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Legacy per-student QR helper (kept for compatibility if Admin views individual student card)
 */
export function buildQrPayload(student) {
  const token = student.qrToken || "V1";
  return `ATTENDLY|${student.studentId}|${token}`;
}

export function renderStudentQrCard(student, containerId = "qr-canvas-container") {
  const container = document.getElementById(containerId);
  if (!container) return;

  container.innerHTML = "";
  const payload = buildQrPayload(student);

  if (typeof window.QRCode === "function") {
    new window.QRCode(container, {
      text: payload,
      width: 186,
      height: 186,
      colorDark: "#060913",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.H
    });
  } else {
    container.textContent = payload;
  }

  const nameEl = document.getElementById("qr-card-name");
  const idEl = document.getElementById("qr-card-id");
  const groupEl = document.getElementById("qr-card-group");
  if (nameEl) nameEl.textContent = student.fullName;
  if (idEl) idEl.textContent = student.studentId;
  if (groupEl) groupEl.textContent = student.groupName;
}

export function downloadQrPng(student, containerId = "qr-canvas-container") {
  const container = document.getElementById(containerId);
  if (!container) return;

  const canvas = container.querySelector("canvas");
  const img = container.querySelector("img");
  let dataUrl = "";

  if (canvas) {
    dataUrl = canvas.toDataURL("image/png");
  } else if (img && img.src) {
    dataUrl = img.src;
  }

  if (!dataUrl) {
    throw new Error("QR image is not ready yet.");
  }

  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = `${student.studentId}_${student.fullName.replace(/\s+/g, "_")}_QR.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function regenerateStudentQrToken(student, adminEmail) {
  const { db } = getFirebaseHandles();
  const newToken = generateQrToken();
  await updateDoc(doc(db, "students", student.id), {
    qrToken: newToken,
    qrUpdatedAt: serverTimestamp()
  });

  await addDoc(collection(db, "auditLogs"), {
    action: "QR_TOKEN_REGENERATED",
    details: `Regenerated QR code token for ${student.fullName} (${student.studentId})`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });

  return { ...student, qrToken: newToken };
}
