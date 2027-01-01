const fs = require('fs');
const { execFileSync } = require('child_process');
const Database = require('better-sqlite3');

const DB_PATH = '/var/lib/pending-ui/panel.db';
const ACCESS_LOG = '/var/log/xray/access.log';
const CHECK_INTERVAL_MS = 10000;
const WINDOW_MS = 2 * 60 * 1000;
const BAN_MS = 3 * 60 * 1000;

const banned = new Map(); // ip -> unbanAt

function banIp(ip) {
  if (!ip || ip === '127.0.0.1' || banned.has(ip)) return;
  try {
    execFileSync('iptables', ['-I', 'INPUT', '-s', ip, '-j', 'DROP'], { stdio: 'ignore' });
    banned.set(ip, Date.now() + BAN_MS);
    console.log(`[IP-LIMIT] Banned ${ip} for ${BAN_MS / 1000}s`);
  } catch (e) {}
}

function unbanExpired() {
  const now = Date.now();
  for (const [ip, unbanAt] of banned.entries()) {
    if (now >= unbanAt) {
      try {
        execFileSync('iptables', ['-D', 'INPUT', '-s', ip, '-j', 'DROP'], { stdio: 'ignore' });
      } catch (e) {}
      banned.delete(ip);
      console.log(`[IP-LIMIT] Unbanned ${ip}`);
    }
  }
}

function checkLimits() {
  unbanExpired();
  if (!fs.existsSync(DB_PATH) || !fs.existsSync(ACCESS_LOG)) return;

  let limits = new Map();
  try {
    const db = new Database(DB_PATH, { readonly: true });
    const rows = db.prepare('SELECT email, ip_limit FROM clients WHERE enabled = 1 AND ip_limit > 0').all();
    db.close();
    for (const r of rows) {
      if (r.email) limits.set(String(r.email).trim(), Number(r.ip_limit));
    }
  } catch (e) {
    return;
  }
  if (limits.size === 0) return;

  let data = '';
  try {
    const stat = fs.statSync(ACCESS_LOG);
    const readSize = Math.min(stat.size, 512 * 1024);
    const fd = fs.openSync(ACCESS_LOG, 'r');
    const buf = Buffer.alloc(readSize);
    fs.readSync(fd, buf, 0, readSize, stat.size - readSize);
    fs.closeSync(fd);
    data = buf.toString('utf8');
  } catch (e) {
    return;
  }

  const now = Date.now();
  const seen = new Map(); // email -> Map<ip, lastTs>
  const lines = data.split('\n');
  for (const line of lines) {
    if (!line.includes('accepted') || !line.includes('email:')) continue;
    const tsMatch = line.match(/^(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2})/);
    const ipMatch = line.match(/from (?:tcp:|udp:)?(\d{1,3}(?:\.\d{1,3}){3}):\d+/);
    const emailMatch = line.match(/email:\s*(\S+)/);
    if (!tsMatch || !ipMatch || !emailMatch) continue;
    const ts = Date.parse(tsMatch[1].replace(/\//g, '-'));
    if (!ts || now - ts > WINDOW_MS) continue;
    const email = emailMatch[1].trim();
    if (!limits.has(email)) continue;
    const ip = ipMatch[1];
    if (!seen.has(email)) seen.set(email, new Map());
    seen.get(email).set(ip, ts);
  }

  for (const [email, ipMap] of seen.entries()) {
    const maxIps = limits.get(email);
    if (ipMap.size > maxIps) {
      const sorted = [...ipMap.entries()].sort((a, b) => a[1] - b[1]);
      const extra = sorted.slice(maxIps);
      for (const [ip] of extra) banIp(ip);
    }
  }
}

console.log('[IP-LIMIT] Enforcer started');
setInterval(checkLimits, CHECK_INTERVAL_MS);
