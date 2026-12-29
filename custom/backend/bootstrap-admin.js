const readline = require("readline");
const { hashPassword } = require("/opt/pending-ui/backend/auth");
const db = require("/opt/pending-ui/backend/database");
function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (!hidden) return rl.question(q, (v) => { rl.close(); resolve(v.trim()); });
    process.stdout.write(q);
    process.stdin.setRawMode && process.stdin.setRawMode(true);
    let buf = "";
    const onData = (ch) => {
      const s = ch.toString("utf8");
      if (s === "\r" || s === "\n") {
        process.stdin.removeListener("data", onData);
        process.stdin.setRawMode && process.stdin.setRawMode(false);
        rl.close(); process.stdout.write("\n"); resolve(buf);
      } else if (s === "\u0003") process.exit(1);
      else if (s === "\u007f" || s === "\b") buf = buf.slice(0, -1);
      else buf += s;
    };
    process.stdin.on("data", onData);
  });
}
(async () => {
  const username = (await ask("New admin username [admin]: ")) || "admin";
  const password = await ask("New admin password (min 8 chars, hidden): ", true);
  if (password.length < 8 || password.length > 128) {
    throw new Error("ERROR: Password must be at least 8 characters (8-128 characters).");
  }
  const hash = await hashPassword(password);
  const m = db;
  const raw = (typeof m.prepare === "function") ? m : (typeof m.getDb === "function") ? await m.getDb() : (m.db || m);
  const cols = raw.prepare("PRAGMA table_info(admins)").all().map((c) => c.name);
  const ex = raw.prepare("SELECT id FROM admins WHERE username = ?").get(username);
  if (ex) raw.prepare("UPDATE admins SET password_hash = ? WHERE id = ?").run(hash, ex.id);
  else if (cols.includes("role")) raw.prepare("INSERT INTO admins(username,password_hash,role) VALUES(?,?,?)").run(username, hash, "admin");
  else raw.prepare("INSERT INTO admins(username,password_hash) VALUES(?,?)").run(username, hash);
  console.log("ADMIN_UPDATED:", username);
  process.exit(0);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
