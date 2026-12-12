# ATTENDLY — Smart Student Attendance Management System

A production-oriented Student Attendance Management System built for private learning centres using **Firebase (Authentication, Cloud Firestore, Cloud Storage, Cloud Functions, Hosting)**, **QRCode.js & html5-qrcode**, **SheetJS (XLSX)**, and **Microsoft Graph API (MSAL.js + OneDrive Excel Live Sync)**.

---

## Project Architecture

```text
attendance-system/
├── index.html
├── package.json
├── firebase.json
├── firestore.rules
├── firestore.indexes.json
├── storage.rules
├── README.md
├── assets/
│   ├── icons/attendly-mark.svg
│   └── images/default-avatar.svg
├── templates/
│   └── StudentAttendance.xlsx
├── src/
│   ├── css/
│   │   ├── styles.css
│   │   └── responsive.css
│   └── js/
│       ├── app.js
│       ├── firebase.js
│       ├── auth.js
│       ├── students.js
│       ├── qr-generator.js
│       ├── qr-scanner.js
│       ├── attendance.js
│       ├── excel-sync.js
│       ├── reports.js
│       ├── dashboard.js
│       └── groups.js
└── functions/
    ├── package.json
    ├── .env.example
    ├── index.js
    ├── excel-worker.js
    └── set-admin.cjs
```

---

## Step-by-Step Setup & Deployment Guide

### Step 1: Firebase Project Setup
1. Open the [Firebase Console](https://console.firebase.google.com/) and create a new project (e.g., `attendly-learning-centre`).
2. Enable **Authentication → Sign-in method → Email/Password**.
3. Create **Cloud Firestore** in Production mode.
4. Enable **Firebase Storage** for optional student photographs.
5. Register a **Web App** in Project Settings and copy your `firebaseConfig` keys into `src/js/firebase.js` (or enter them directly in the Attendly Auth/Settings screen).

### Step 2: Deploy Security Rules, Indexes & Cloud Functions
```bash
npm install -g firebase-tools
firebase login
firebase use --add
firebase deploy --only firestore:rules,firestore:indexes,storage
cd functions && npm install && cd ..
firebase deploy --only functions
```

### Step 3: Grant Administrator Role
1. Register your first admin account on the Attendly login screen and click **Claim Initial Admin Access**, OR run:
```bash
node functions/set-admin.cjs admin@yourlearningcentre.uz
```

### Step 4: Microsoft Entra ID + OneDrive Excel Setup
1. Open the [Microsoft Entra Admin Center](https://entra.microsoft.com/) → **App registrations → New registration**.
2. Set **Supported account types** to *Accounts in any organizational directory and personal Microsoft accounts*.
3. Add a **Single-page application (SPA)** redirect URI matching your Hosting URL (e.g., `http://localhost:5000` and `https://your-project.web.app`).
4. Under **API permissions**, add Microsoft Graph delegated permissions: `User.Read` and `Files.ReadWrite`.
5. Copy the **Application (Client) ID** into Attendly → **Settings → Microsoft OneDrive + Excel Live Sync**, click **Connect Microsoft Account**, and click **Verify / Init Workbook** (or upload `templates/StudentAttendance.xlsx` to your OneDrive root).
6. *(Optional Background Worker)* Copy `functions/.env.example` to `functions/.env`, add your Entra tenant/client credentials, and redeploy functions (`firebase deploy --only functions`) so server-side queue retries continue even when browsers are closed.

### Step 5: Deploy to Firebase Hosting
```bash
firebase deploy --only hosting
```

---

## End-to-End Verification Checklist
1. **Create Group**: Open **Groups** and create a class cohort (e.g., `IELTS Intensive A1`).
2. **Register Student**: Open **Students → + Register Student**, enter unique ID, full name, phone, group, optional photo, and confirm guardian consent.
3. **Inspect QR Card**: Download PNG or print the generated QR badge (`ATTENDLY|<studentId>|<qrToken>`).
4. **Scan QR**: Open **QR Scanner**, allow camera access (or enter the Student ID), and verify:
   - First scan records attendance in Firestore, shows student photo/details, and appends a row to `StudentAttendance.xlsx` (`AttendanceTable`).
   - Second scan on the same day displays: `"Ushbu o‘quvchi bugun kelgan."`
   - Unregistered ID displays: `"O‘quvchi topilmadi."`
5. **Kelgan o‘quvchilar**: Confirm the student appears immediately at the top with `Excel Synced` status and export today's `.xlsx` file.
6. **Attendance History & Reports**: Test absent student filtering, audit-logged attendance corrections, and formatted `.xlsx` downloads in **Excel Reports**.
