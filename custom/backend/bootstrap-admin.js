const readline = require("readline");
const { spawnSync } = require("child_process");
const { hashPassword } = require("/opt/pending-ui/backend/auth");
const db = require("/opt/pending-ui/backend/database");

function askLine(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (v) => { rl.close(); resolve(v.trim()); });
  });
}

function askHidden(q) {
  return new Promise((resolve, reject) => {
    process.stdout.write(q);
    if (process.stdin.isTTY) spawnSync("stty", ["-echo"], { stdio: "inherit" });
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.once("line", (line) => {
      rl.close();
      if (process.stdin.isTTY) spawnSync("stty", ["echo"], { stdio: "inherit" });
      process.stdout.write("\n");
      resolve(line);
    });
    rl.once("SIGINT", () => {
      if (process.stdin.isTTY) spawnSync("stty", ["echo"], { stdio: "inherit" });
      process.stdout.write("\n");
      reject(new Error("Cancelled"));
    });
  });
}

(async () => {
  const username = (process.env.PENDING_ADMIN_USER || await askLine("New admin username [admin]: ")).trim() || "admin";
  let password = process.env.PENDING_ADMIN_PASS || "";
  if (!password) {
    password = await askHidden("New admin password (8-128 chars, hidden): ");
    if (password.length < 8 || password.length > 128) {
      throw new Error("ERROR: Password must be at least 8 characters (8-128 characters).");
    }
    const confirm = await askHidden("Confirm admin password (hidden): ");
    if (password !== confirm) {
      throw new Error("ERROR: Passwords do not match.");
    }
  } else if (password.length < 8 || password.length > 128) {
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
})().catch((e) => {
  try { if (process.stdin.isTTY) spawnSync("stty", ["echo"], { stdio: "inherit" }); } catch {}
  console.error(e.message || e);
  process.exit(1);
});
