const { execFileSync } = require("child_process");
const { hashPassword } = require("/opt/pending-ui/backend/auth");
const db = require("/opt/pending-ui/backend/database");

function askUser() {
  return execFileSync("bash", ["-c", "read -r -p \"New admin username [admin]: \" U < /dev/tty; printf \"%s\" \"${U:-admin}\""], { stdio: ["inherit", "pipe", "inherit"] }).toString().trim() || "admin";
}

function askPass() {
  return execFileSync("bash", ["-c", "IFS= read -r -s -p \"New admin password (8-128 chars, hidden): \" P < /dev/tty; echo \"\" > /dev/tty; [ \"${#P}\" -ge 8 ] && [ \"${#P}\" -le 128 ] || { echo \"ERROR: Password must be at least 8 characters (8-128 characters).\" > /dev/tty; exit 1; }; IFS= read -r -s -p \"Confirm admin password (hidden): \" C < /dev/tty; echo \"\" > /dev/tty; [ \"$P\" = \"$C\" ] || { echo \"ERROR: Passwords do not match.\" > /dev/tty; exit 1; }; printf \"%s\" \"$P\""], { stdio: ["inherit", "pipe", "inherit"] }).toString();
}

(async () => {
  const username = (process.env.PENDING_ADMIN_USER || askUser()).trim() || "admin";
  const password = process.env.PENDING_ADMIN_PASS || askPass();
  if (password.length < 8 || password.length > 128) {
    throw new Error("ERROR: Password must be at least 8 characters (8-128 characters).");
  }
  const hash = await hashPassword(password);
  const raw = (typeof db.prepare === "function") ? db : (typeof db.getDb === "function") ? await db.getDb() : (db.db || db);
  const cols = raw.prepare("PRAGMA table_info(admins)").all().map((c) => c.name);
  const ex = raw.prepare("SELECT id FROM admins WHERE username = ?").get(username);
  if (ex) raw.prepare("UPDATE admins SET password_hash = ? WHERE id = ?").run(hash, ex.id);
  else if (cols.includes("role")) raw.prepare("INSERT INTO admins(username,password_hash,role) VALUES(?,?,?)").run(username, hash, "admin");
  else raw.prepare("INSERT INTO admins(username,password_hash) VALUES(?,?)").run(username, hash);
  console.log("ADMIN_UPDATED:", username);
  process.exit(0);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
