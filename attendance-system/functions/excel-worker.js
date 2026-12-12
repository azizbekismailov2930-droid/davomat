/**
 * Microsoft Graph API Background Worker for OneDrive Excel Synchronization
 * Target Workbook: StudentAttendance.xlsx
 * Target Table: AttendanceTable
 * Columns: [Record ID, Student ID, Full Name, Group, Date, Arrival Time, Attendance Status]
 */

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

function getGraphConfig() {
  return {
    tenantId: process.env.MS_TENANT_ID || "",
    clientId: process.env.MS_CLIENT_ID || "",
    clientSecret: process.env.MS_CLIENT_SECRET || "",
    userId: process.env.MS_ONEDRIVE_USER_ID || "",
    workbookPath: process.env.EXCEL_WORKBOOK_PATH || "StudentAttendance.xlsx",
    tableName: process.env.EXCEL_TABLE_NAME || "AttendanceTable",
  };
}

function isGraphConfigured() {
  const cfg = getGraphConfig();
  return Boolean(
    cfg.tenantId &&
      cfg.clientId &&
      cfg.clientSecret &&
      cfg.userId &&
      !cfg.tenantId.startsWith("your-")
  );
}

/**
 * Acquires an OAuth2 access token from Microsoft Entra ID using client_credentials flow
 * (requires Application permission Files.ReadWrite.All granted admin consent in Entra ID).
 */
async function acquireGraphToken() {
  const cfg = getGraphConfig();
  if (!isGraphConfigured()) {
    throw new Error(
      "Microsoft Graph backend credentials are not configured in functions/.env"
    );
  }

  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    cfg.tenantId
  )}/oauth2/v2.0/token`;

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });

  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Entra ID token error (${res.status}): ${
        data.error_description || data.error || "Unknown token failure"
      }`
    );
  }
  return data.access_token;
}

/**
 * Checks if a row with the same Record ID already exists in AttendanceTable to guarantee idempotency.
 */
async function rowExistsInExcel(accessToken, recordId) {
  const cfg = getGraphConfig();
  const encodedPath = encodeURIComponent(cfg.workbookPath);
  const url = `${GRAPH_BASE}/users/${encodeURIComponent(
    cfg.userId
  )}/drive/root:/${encodedPath}:/workbook/tables/${encodeURIComponent(
    cfg.tableName
  )}/rows?$select=values`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });

  if (res.status === 404) {
    throw new Error(
      `Workbook '${cfg.workbookPath}' or table '${cfg.tableName}' was not found in OneDrive root.`
    );
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Graph API row lookup failed (${res.status}): ${errText}`);
  }

  const payload = await res.json();
  const rows = Array.isArray(payload.value) ? payload.value : [];
  return rows.some(
    (row) =>
      Array.isArray(row.values) &&
      Array.isArray(row.values[0]) &&
      String(row.values[0][0]).trim() === String(recordId).trim()
  );
}

/**
 * Appends a single attendance row to StudentAttendance.xlsx -> AttendanceTable.
 */
async function syncAttendanceRecordToExcel(record) {
  const accessToken = await acquireGraphToken();
  const cfg = getGraphConfig();

  const alreadyExists = await rowExistsInExcel(accessToken, record.recordId);
  if (alreadyExists) {
    return {
      status: "already_exists",
      recordId: record.recordId,
    };
  }

  const encodedPath = encodeURIComponent(cfg.workbookPath);
  const addRowUrl = `${GRAPH_BASE}/users/${encodeURIComponent(
    cfg.userId
  )}/drive/root:/${encodedPath}:/workbook/tables/${encodeURIComponent(
    cfg.tableName
  )}/rows/add`;

  const rowValues = [
    [
      String(record.recordId || ""),
      String(record.studentId || ""),
      String(record.fullName || ""),
      String(record.groupName || ""),
      String(record.date || ""),
      String(record.arrivalTime || ""),
      String(record.status || "Present"),
    ],
  ];

  const res = await fetch(addRowUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      index: null,
      values: rowValues,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Graph API rows/add failed (${res.status}): ${errBody}`);
  }

  return {
    status: "synced",
    recordId: record.recordId,
  };
}

module.exports = {
  isGraphConfigured,
  syncAttendanceRecordToExcel,
};
