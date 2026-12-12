import {
  collection,
  addDoc,
  doc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getFirebaseHandles } from "./firebase.js";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function createGroup({ groupName, teacher, adminEmail }) {
  const { db } = getFirebaseHandles();
  const cleanName = String(groupName || "").trim();
  if (!cleanName) throw new Error("Group name is required.");

  const groupId = `GRP-${Date.now().toString(36).toUpperCase()}`;
  const ref = await addDoc(collection(db, "groups"), {
    groupId,
    groupName: cleanName,
    teacher: String(teacher || "Unassigned").trim(),
    createdAt: serverTimestamp()
  });

  await addDoc(collection(db, "auditLogs"), {
    action: "GROUP_CREATED",
    details: `Created learning group "${cleanName}"`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });

  return ref.id;
}

export async function renameGroupAndSyncStudents({
  docId,
  oldName,
  newName,
  teacher,
  students,
  adminEmail
}) {
  const { db } = getFirebaseHandles();
  const cleanNewName = String(newName || "").trim();
  if (!cleanNewName) throw new Error("New group name cannot be empty.");

  const batch = writeBatch(db);
  batch.update(doc(db, "groups", docId), {
    groupName: cleanNewName,
    teacher: String(teacher || "Unassigned").trim()
  });

  if (oldName && oldName !== cleanNewName) {
    const affected = students.filter((s) => s.groupName === oldName);
    for (const stu of affected) {
      batch.update(doc(db, "students", stu.id), {
        groupName: cleanNewName
      });
    }
  }

  await batch.commit();

  await addDoc(collection(db, "auditLogs"), {
    action: "GROUP_UPDATED",
    details: `Updated group "${oldName}" → "${cleanNewName}"`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });
}

export async function deleteGroupRecord({ docId, groupName, adminEmail }) {
  const { db } = getFirebaseHandles();
  await deleteDoc(doc(db, "groups", docId));
  await addDoc(collection(db, "auditLogs"), {
    action: "GROUP_DELETED",
    details: `Deleted group "${groupName}"`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });
}

export async function assignStudentToGroup({ studentDocId, studentName, newGroupName, adminEmail }) {
  const { db } = getFirebaseHandles();
  await updateDoc(doc(db, "students", studentDocId), {
    groupName: newGroupName
  });
  await addDoc(collection(db, "auditLogs"), {
    action: "STUDENT_GROUP_ASSIGNED",
    details: `Assigned ${studentName} to group "${newGroupName}"`,
    performedBy: adminEmail || "admin",
    timestamp: serverTimestamp()
  });
}

export function renderGroupsSection(state, callbacks) {
  const grid = document.getElementById("groups-grid");
  if (!grid) return;

  if (!state.groups.length) {
    grid.innerHTML = `<div class="empty-state">No learning groups created yet. Create your first group on the left.</div>`;
    return;
  }

  grid.innerHTML = state.groups
    .map((g) => {
      const count = state.students.filter((s) => s.groupName === g.groupName).length;
      return `
      <div class="group-card">
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.45rem;">
            <span class="badge badge-cyan font-mono">${escapeHtml(g.groupId || "GROUP")}</span>
            <span class="badge badge-blue">${count} ${count === 1 ? "student" : "students"}</span>
          </div>
          <h4 style="font-size:1.05rem; margin-bottom:0.2rem;">${escapeHtml(g.groupName)}</h4>
          <p class="muted">Teacher: ${escapeHtml(g.teacher || "Unassigned")}</p>
        </div>

        <div class="btn-row" style="margin-top:0.5rem;">
          <button type="button" class="btn btn-sm btn-secondary" data-action="manage-group" data-id="${g.id}">
            Manage / Assign
          </button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="filter-group-att" data-name="${escapeHtml(g.groupName)}">
            Attendance
          </button>
          <button type="button" class="btn btn-sm btn-danger" data-action="delete-group" data-id="${g.id}" data-name="${escapeHtml(g.groupName)}">
            Delete
          </button>
        </div>
      </div>
    `;
    })
    .join("");

  grid.querySelectorAll("[data-action='manage-group']").forEach((btn) => {
    btn.addEventListener("click", () => callbacks.onManageGroup(btn.dataset.id));
  });
  grid.querySelectorAll("[data-action='filter-group-att']").forEach((btn) => {
    btn.addEventListener("click", () => callbacks.onFilterAttendanceByGroup(btn.dataset.name));
  });
  grid.querySelectorAll("[data-action='delete-group']").forEach((btn) => {
    btn.addEventListener("click", () => callbacks.onDeleteGroup(btn.dataset.id, btn.dataset.name));
  });
}
