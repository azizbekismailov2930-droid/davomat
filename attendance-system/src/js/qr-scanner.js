let html5QrInstance = null;
let isScanning = false;
let scanCooldown = false;

export function playScanTone(type = "success") {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "success") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.11);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.34);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } else if (type === "duplicate") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    }
  } catch (_) {}
}

/**
 * Checks whether a scanned QR payload matches the 1 Classroom Wall QR Code.
 * Accepts:
 *   - Any URL pointing to student.html (e.g. https://.../student.html?room=CLASSROOM-1)
 *   - Direct classroom code strings like ATTENDLY_ROOM|CLASSROOM-1 or CLASSROOM-1
 */

export function parseScannedQrPayload(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return { studentId: "", qrToken: "" };
  if (trimmed.startsWith("ATTENDLY|")) {
    const parts = trimmed.split("|");
    return {
      studentId: (parts[1] || "").trim().toUpperCase(),
      qrToken: (parts[2] || "").trim()
    };
  }
  return {
    studentId: trimmed.toUpperCase(),
    qrToken: ""
  };
}

export function parseClassroomQrPayload(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return { isClassroomQr: false, roomId: "" };

  if (trimmed.startsWith("ATTENDLY_ROOM|")) {
    const parts = trimmed.split("|");
    return {
      isClassroomQr: true,
      roomId: (parts[1] || "CLASSROOM-1").trim()
    };
  }

  if (/^CLASSROOM/i.test(trimmed)) {
    return {
      isClassroomQr: true,
      roomId: trimmed.toUpperCase()
    };
  }

  try {
    const parsedUrl = new URL(trimmed);
    const roomParam = parsedUrl.searchParams.get("room") || parsedUrl.searchParams.get("checkin");
    if (roomParam || parsedUrl.pathname.toLowerCase().includes("student.html")) {
      return {
        isClassroomQr: true,
        roomId: (roomParam || "CLASSROOM-1").trim()
      };
    }
  } catch (_) {
    // Not a URL
  }

  return { isClassroomQr: false, roomId: "" };
}

export async function populateCameraDevices() {
  const select = document.getElementById("camera-select");
  if (!select || typeof window.Html5Qrcode === "undefined") return;

  try {
    const devices = await window.Html5Qrcode.getCameras();
    if (devices && devices.length > 0) {
      select.innerHTML =
        `<option value="">Auto Rear Camera (Mobile Preferred)</option>` +
        devices
          .map(
            (d, i) =>
              `<option value="${d.id}">${d.label || `Camera ${i + 1}`}</option>`
          )
          .join("");
    }
  } catch (err) {
    console.warn("Camera enumeration deferred until permission prompt:", err);
  }
}

export async function startQrCameraScanner({ onDecodedText }) {
  if (isScanning) return;

  if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    throw new Error("Camera access requires HTTPS or localhost.");
  }

  if (typeof window.Html5Qrcode === "undefined") {
    throw new Error("QR Scanner library failed to load. Check internet connection.");
  }

  const select = document.getElementById("camera-select");
  const selectedDeviceId = select ? select.value : "";

  html5QrInstance = new window.Html5Qrcode("qr-reader");
  const cameraConfig = selectedDeviceId
    ? { deviceId: { exact: selectedDeviceId } }
    : { facingMode: "environment" };

  await html5QrInstance.start(
    cameraConfig,
    {
      fps: 12,
      qrbox: { width: 230, height: 230 },
      aspectRatio: 1.333334
    },
    async (decodedText) => {
      if (scanCooldown) return;
      scanCooldown = true;
      const badge = document.getElementById("scan-lock-badge");
      if (badge) badge.textContent = "Verifying...";

      try {
        await onDecodedText(decodedText);
      } finally {
        setTimeout(() => {
          scanCooldown = false;
          if (badge) badge.textContent = "Scanning Active";
        }, 3000);
      }
    },
    () => {}
  );

  isScanning = true;
  await populateCameraDevices();
}

export async function stopQrCameraScanner() {
  if (!html5QrInstance || !isScanning) return;
  try {
    await html5QrInstance.stop();
    await html5QrInstance.clear();
  } catch (err) {
    console.warn("Scanner stop warning:", err);
  } finally {
    isScanning = false;
    scanCooldown = false;
  }
}

export function isCameraRunning() {
  return isScanning;
}
