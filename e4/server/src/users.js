// Seed users for development/testing WITHOUT a database. Each test account has its own password.
const bcrypt = require("bcryptjs");

const DEV_PASSWORDS = {
  "admin@college.test": "Admin@2026",
  "coord1@college.test": "Coord1@2026",
  "coord2@college.test": "Coord2@2026",
  "judge@college.test": "Judge@2026",
  "judge2@college.test": "Judge2@2026",
  "judge3@college.test": "Judge3@2026",
  "judge4@college.test": "Judge4@2026",
  "judge5@college.test": "Judge5@2026",
  "student@college.test": "Student@2026",
};

const seed = [
  { id: "u1", name: "Admin", email: "admin@college.test", role: "admin" },
  { id: "u2", name: "Coordinator 1", email: "coord1@college.test", role: "coordinator" },
  { id: "u3", name: "Coordinator 2", email: "coord2@college.test", role: "coordinator" },
  { id: "u4", name: "Judge 1", email: "judge@college.test", role: "judge" },
  { id: "u6", name: "Judge 2", email: "judge2@college.test", role: "judge" },
  { id: "u7", name: "Judge 3", email: "judge3@college.test", role: "judge" },
  { id: "u8", name: "Judge 4", email: "judge4@college.test", role: "judge" },
  { id: "u9", name: "Judge 5", email: "judge5@college.test", role: "judge" },
  { id: "u5", name: "Student", email: "student@college.test", role: "student" },
];

// Hash each seed password with bcrypt (cost 8) for local auth
const users = seed.map((u) => ({
  ...u,
  passwordHash: bcrypt.hashSync(DEV_PASSWORDS[u.email], 8),
}));

// Strip passwordHash before returning user objects to API clients
const publicUser = ({ id, name, email, role }) => ({ id, name, email, role });

module.exports = { users, publicUser, DEV_PASSWORDS };
