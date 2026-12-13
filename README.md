# College Fest Event Scheduler – Unified Project

A single, fully integrated university mini-project combining **E1**, **E2**, and **E4**.

---

## 🏛️ Integrated System Architecture

```
mini-project/
├── e1/                         # Engine 1: Timetable Generation & Scheduling Engine
│   ├── e1.js                   # Conflict-free scheduler (powered by E2 ResourceEngine)
│   └── e1.test.js              # E1 unit tests
├── e2/                         # Engine 2: Concurrency & Mutex Resource Engine
│   └── e2.js                   # Resource mutex locking, double-booking prevention
├── e3/                         # Engine 3: Database Engine (PostgreSQL / to be added)
├── e4/                         # Engine 4: Secure Access & Web Interface Engine
│   ├── client/                 # React + Vite frontend
│   └── server/                 # Express API + JWT Auth + Role-Based Access Control
├── test/
│   └── integrated.test.js      # Complete End-to-End multi-engine integration test
└── package.json                # Root package: single command to run and test everything
```

---

## 🚀 Running the Whole Project (Single Command)

You can run and test the entire project directly from the root folder without switching directories or running components separately:

### 1. Run the Entire Integrated Application
```bash
npm start
```
- Starts the unified server on **`http://localhost:4000`**.
- Serves the **React Web UI** and the **Express Backend API** on a single port.
- Directly connects the **E1 Timetable Engine** (using **E2's Mutex Resource Engine**) for scheduling.

### 2. Run the Full Integrated Test Suite
```bash
npm test
```
Runs all **14 tests across all engines** in one single shot:
- Engine E1 Timetable generation tests
- Engine E4 Server API & security tests
- Full End-to-End integration test (`test/integrated.test.js`)

---

## 👥 Test Accounts (Gate 2 Demo)

| Role | Email | Password | Allowed Capabilities |
|---|---|---|---|
| **Coordinator** | `coord1@college.test` | `Coord1@2026` | Propose events (hours, resources, venues), edit own events |
| **Admin** | `admin@college.test` | `Admin@2026` | Generate timetable (E1/E2), Publish timetable, View Access logs |
| **Student** | `student@college.test` | `Student@2026` | View published events, Register / Cancel registration |
| **Judge** | `judge@college.test` | `Judge@2026` | View personalized assigned schedule |

---

## 🔄 Integrating the Database (Engine E3) Afterwards

Because the backend data layer is abstracted inside `e4/server/src/store.js` and `e4/server/src/users.js`:
- Swapping in PostgreSQL / SQLite later only requires replacing the in-memory array methods with database SQL queries (`INSERT`, `SELECT`, `UPDATE`).
- The frontend UI and API endpoints remain 100% untouched.
