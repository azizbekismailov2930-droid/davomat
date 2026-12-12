import { getLocalTodayDate } from "./attendance.js";

const DEFAULT_AVATAR = "./assets/images/default-avatar.svg";
let weeklyChart = null;
let dailyChart = null;
let monthlyChart = null;

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getLastNDates(n) {
  const arr = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    arr.push(`${y}-${m}-${day}`);
  }
  return arr;
}

export function renderDashboard(state, callbacks = {}) {
  const today = getLocalTodayDate();
  const totalStudents = state.students.length;
  const totalGroups = state.groups.length;

  const todaysRecords = state.attendance.filter((a) => a.date === today);
  const presentTodayIds = new Set(
    todaysRecords
      .filter((a) => a.status === "Present" || a.status === "Late")
      .map((a) => a.studentId)
  );

  const presentToday = presentTodayIds.size;
  const absentToday = Math.max(0, totalStudents - presentToday);
  const attendanceRate =
    totalStudents > 0 ? Math.round((presentToday / totalStudents) * 100) : 0;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  setTxt("dash-total-students", totalStudents);
  setTxt("dash-present-today", presentToday);
  setTxt("dash-absent-today", absentToday);
  setTxt("dash-total-groups", totalGroups);
  setTxt("dash-attendance-rate", `${attendanceRate}%`);
  setTxt("dash-today-date", `Date: ${today}`);

  const pendingRecords = state.attendance.filter((a) => !a.excelSynced);
  setTxt("dash-pending-count", pendingRecords.length);

  setTxt("dash-came-list-count", presentToday);
  setTxt("dash-absent-list-count", absentToday);

  // Came Students Today Feed (with Admin quick status control)
  const arrivalsBox = document.getElementById("dash-latest-arrivals");
  if (arrivalsBox) {
    const latest = [...todaysRecords]
      .filter((a) => a.status !== "Absent")
      .sort((a, b) => String(b.arrivalTime).localeCompare(String(a.arrivalTime)))
      .slice(0, 12);

    if (!latest.length) {
      arrivalsBox.innerHTML = `<div class="empty-state">No students have scanned the classroom QR today (${escapeHtml(today)}).</div>`;
    } else {
      arrivalsBox.innerHTML = latest
        .map((r) => {
          const stu = state.students.find((s) => s.studentId === r.studentId);
          const photo = r.photoURL || stu?.photoURL || DEFAULT_AVATAR;
          return `
          <div class="feed-item">
            <div class="feed-left">
              <img src="${escapeHtml(photo)}" alt="${escapeHtml(r.fullName)}" class="avatar-sm" onerror="this.src='${DEFAULT_AVATAR}'" />
              <div>
                <strong>${escapeHtml(r.fullName)}</strong>
                <span>${escapeHtml(r.groupName)} • <span class="font-mono text-emerald">${escapeHtml(r.arrivalTime)}</span></span>
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap; justify-content:flex-end;">
              <span class="badge ${r.status === "Present" ? "badge-emerald" : "badge-warn"}">${escapeHtml(r.status)}</span>
              <button type="button" class="btn btn-sm btn-ghost" data-dash-mark-absent="${escapeHtml(r.recordId)}" title="Remove from Came list">Undo</button>
            </div>
          </div>
        `;
        })
        .join("");

      arrivalsBox.querySelectorAll("[data-dash-mark-absent]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (callbacks.onMarkRecordAbsent) {
            callbacks.onMarkRecordAbsent(btn.dataset.dashMarkAbsent);
          }
        });
      });
    }
  }

  // Didn't Come Today List (with Admin quick Mark Present / Excused)
  const absentBox = document.getElementById("dash-absent-students-list");
  if (absentBox) {
    const absentStudents = state.students.filter((s) => !presentTodayIds.has(s.studentId));
    if (!state.students.length) {
      absentBox.innerHTML = `<div class="empty-state">No students registered yet. Students can register on <code>student.html</code> or you can add them in <strong>Students</strong>.</div>`;
    } else if (!absentStudents.length) {
      absentBox.innerHTML = `<div class="empty-state">All ${totalStudents} registered students have arrived today!</div>`;
    } else {
      absentBox.innerHTML = absentStudents
        .slice(0, 12)
        .map(
          (s) => `
          <div class="feed-item">
            <div class="feed-left">
              <img src="${escapeHtml(s.photoURL || DEFAULT_AVATAR)}" alt="${escapeHtml(s.fullName)}" class="avatar-sm" onerror="this.src='${DEFAULT_AVATAR}'" />
              <div>
                <strong>${escapeHtml(s.fullName)}</strong>
                <span>${escapeHtml(s.groupName)} • <span class="font-mono">${escapeHtml(s.studentId)}</span></span>
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:0.35rem;">
              <button type="button" class="btn btn-sm btn-emerald" data-dash-present-stu="${s.id}">Mark Came</button>
              <button type="button" class="btn btn-sm btn-secondary" data-dash-excused-stu="${s.id}">Excused</button>
            </div>
          </div>
        `
        )
        .join("");

      absentBox.querySelectorAll("[data-dash-present-stu]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const stu = state.students.find((item) => item.id === btn.dataset.dashPresentStu);
          if (stu && callbacks.onQuickMarkStudent) {
            callbacks.onQuickMarkStudent(stu, today, "Present");
          }
        });
      });

      absentBox.querySelectorAll("[data-dash-excused-stu]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const stu = state.students.find((item) => item.id === btn.dataset.dashExcusedStu);
          if (stu && callbacks.onQuickMarkStudent) {
            callbacks.onQuickMarkStudent(stu, today, "Excused");
          }
        });
      });
    }
  }

  // Recent System & Audit Activity
  const activityBox = document.getElementById("dash-recent-activity");
  if (activityBox) {
    const logs = state.auditLogs.slice(0, 6);
    if (!logs.length) {
      activityBox.innerHTML = `<div class="empty-state">No system or audit events logged yet.</div>`;
    } else {
      activityBox.innerHTML = logs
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
  }

  updateDashboardCharts(state, presentToday, absentToday);
}

function updateDashboardCharts(state, presentToday, absentToday) {
  if (typeof window.Chart === "undefined") return;

  const commonGridColor = "rgba(148, 163, 184, 0.12)";
  const commonTickColor = "#94a3b8";

  // 1. Weekly Attendance Bar Chart (Last 7 days)
  const last7 = getLastNDates(7);
  const weeklyCounts = last7.map(
    (d) =>
      state.attendance.filter(
        (a) => a.date === d && (a.status === "Present" || a.status === "Late")
      ).length
  );

  const weeklyCtx = document.getElementById("chart-weekly");
  if (weeklyCtx) {
    if (weeklyChart) weeklyChart.destroy();
    weeklyChart = new window.Chart(weeklyCtx, {
      type: "bar",
      data: {
        labels: last7.map((d) => d.slice(5)),
        datasets: [
          {
            label: "Students Present",
            data: weeklyCounts,
            backgroundColor: "rgba(59, 130, 246, 0.78)",
            borderColor: "#3b82f6",
            borderWidth: 1,
            borderRadius: 8
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: commonTickColor } },
          y: {
            beginAtZero: true,
            ticks: { color: commonTickColor, precision: 0 },
            grid: { color: commonGridColor }
          }
        }
      }
    });
  }

  // 2. Daily Overview Doughnut Chart
  const dailyCtx = document.getElementById("chart-daily");
  if (dailyCtx) {
    if (dailyChart) dailyChart.destroy();
    dailyChart = new window.Chart(dailyCtx, {
      type: "doughnut",
      data: {
        labels: ["Present Today", "Absent Today"],
        datasets: [
          {
            data: [presentToday, absentToday],
            backgroundColor: ["#10b981", "rgba(239, 68, 68, 0.72)"],
            borderColor: "#0b1120",
            borderWidth: 3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "68%",
        plugins: {
          legend: {
            position: "bottom",
            labels: { color: commonTickColor, padding: 14 }
          }
        }
      }
    });
  }

  // 3. Monthly Attendance Trend Line Chart (Last 30 days)
  const last30 = getLastNDates(30);
  const monthlyCounts = last30.map(
    (d) =>
      state.attendance.filter(
        (a) => a.date === d && (a.status === "Present" || a.status === "Late")
      ).length
  );

  const monthlyCtx = document.getElementById("chart-monthly");
  if (monthlyCtx) {
    if (monthlyChart) monthlyChart.destroy();
    monthlyChart = new window.Chart(monthlyCtx, {
      type: "line",
      data: {
        labels: last30.map((d) => d.slice(5)),
        datasets: [
          {
            label: "Daily Check-Ins",
            data: monthlyCounts,
            borderColor: "#06b6d4",
            backgroundColor: "rgba(6, 182, 212, 0.14)",
            fill: true,
            tension: 0.35,
            pointRadius: 2.5,
            pointBackgroundColor: "#22d3ee"
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: commonTickColor, maxTicksLimit: 10 } },
          y: {
            beginAtZero: true,
            ticks: { color: commonTickColor, precision: 0 },
            grid: { color: commonGridColor }
          }
        }
      }
    });
  }
}
