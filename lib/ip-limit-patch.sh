#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/pending-ui}"
[[ -d "$APP_DIR/backend" && -d "$APP_DIR/frontend" ]] || exit 0

python3 - "$APP_DIR" <<'PY'
import os, re, sys

base = sys.argv[1]

def read(rel):
    p = os.path.join(base, rel)
    if not os.path.isfile(p):
        return None, None
    with open(p, "r", encoding="utf-8") as f:
        return p, f.read()

def save(p, txt):
    with open(p, "w", encoding="utf-8") as f:
        f.write(txt)

# 1) backend/database.js
p, txt = read("backend/database.js")
if p and "ip_limit" not in txt:
    txt = txt.replace(
        "traffic_limit INTEGER DEFAULT 0,",
        "traffic_limit INTEGER DEFAULT 0,\n    ip_limit INTEGER DEFAULT 0,"
    )
    txt += """
// Auto-migration: ensure ip_limit column exists on existing SQLite DBs
try {
  const cols = db.prepare("PRAGMA table_info(clients)").all();
  if (!cols.some(c => c.name === 'ip_limit')) {
    db.prepare("ALTER TABLE clients ADD COLUMN ip_limit INTEGER DEFAULT 0").run();
  }
} catch (_) {}
"""
    save(p, txt)

# 2) backend/client-service.js
p, txt = read("backend/client-service.js")
if p and "ip_limit" not in txt:
    txt = txt.replace(
        "const trafficLimit = Number(options.trafficLimit || 0);",
        "const trafficLimit = Number(options.trafficLimit || 0);\n  const ipLimit = Number(options.ipLimit || 0);"
    )
    txt = txt.replace(
        "(username, protocol, enabled, traffic_limit, expiry_date,",
        "(username, protocol, enabled, traffic_limit, ip_limit, expiry_date,"
    )
    txt = txt.replace(
        "username, inbound.protocol, trafficLimit, expiryDate,",
        "username, inbound.protocol, trafficLimit, Number.isFinite(ipLimit) && ipLimit >= 0 ? Math.floor(ipLimit) : 0, expiryDate,"
    )
    txt = re.sub(
        r"(VALUES\s*\(\s*\?\s*,\s*\?\s*,\s*\?\s*,\s*\?)",
        r"\1, ?",
        txt,
        count=1
    )
    save(p, txt)

# 3) backend/client-routes.js
p, txt = read("backend/client-routes.js")
if p and "ip_limit" not in txt:
    txt = txt.replace(
        "c.traffic_limit, c.expiry_date, c.inbound_id,",
        "c.traffic_limit, c.ip_limit, c.expiry_date, c.inbound_id,"
    )
    txt = txt.replace(
        "trafficLimit: req.body.trafficLimit,",
        "trafficLimit: req.body.trafficLimit,\n          ipLimit: req.body.ipLimit,"
    )
    txt = txt.replace(
        "trafficLimit: client.traffic_limit,",
        "trafficLimit: client.traffic_limit,\n          ipLimit: client.ip_limit || 0,"
    )
    txt = txt.replace(
        "const trafficLimit = req.body.trafficLimit === undefined\n        ? current.traffic_limit\n        : Number(req.body.trafficLimit);",
        "const trafficLimit = req.body.trafficLimit === undefined\n        ? current.traffic_limit\n        : Number(req.body.trafficLimit);\n      const ipLimit = req.body.ipLimit === undefined\n        ? (current.ip_limit || 0)\n        : Math.max(0, Math.floor(Number(req.body.ipLimit) || 0));"
    )
    txt = txt.replace(
        "traffic_limit: trafficLimit,",
        "traffic_limit: trafficLimit,\n        ip_limit: ipLimit,"
    )
    txt = txt.replace(
        "SET enabled=?, traffic_limit=?, expiry_date=?",
        "SET enabled=?, traffic_limit=?, ip_limit=?, expiry_date=?"
    )
    txt = txt.replace(
        ".run(enabled, trafficLimit, expiryDate, id);",
        ".run(enabled, trafficLimit, ipLimit, expiryDate, id);"
    )
    save(p, txt)

# 4) frontend/index.html
p, txt = read("frontend/index.html")
if p and "clientIpLimit" not in txt:
    ip_input = '''              <div>
                <label for="clientIpLimit">IP Limit (Devices)</label>
                <input id="clientIpLimit" type="number" min="0" max="100" step="1" value="0">
                <small class="field-hint">0 means unlimited devices.</small>
              </div>
            </div>
            <p id="clientFormError"'''
    txt = txt.replace('            </div>\n            <p id="clientFormError"', ip_input)
    save(p, txt)

# 5) frontend/app.js
p, txt = read("frontend/app.js")
if p and "clientIpLimit" not in txt:
    txt = txt.replace(
        "$('clientTraffic').value = client ? String(client.traffic_limit || 0) : '0';",
        "$('clientTraffic').value = client ? String(client.traffic_limit || 0) : '0';\n  if ($('clientIpLimit')) $('clientIpLimit').value = client ? String(client.ip_limit || 0) : '0';"
    )
    txt = txt.replace(
        "['Traffic Limit', Number(client.traffic_limit || 0) > 0 ? `${client.traffic_limit} GB` : 'Unlimited'],",
        "['Traffic Limit', Number(client.traffic_limit || 0) > 0 ? `${client.traffic_limit} GB` : 'Unlimited'],\n          ['IP Limit', Number(client.ip_limit || 0) > 0 ? `${client.ip_limit} device(s)` : 'Unlimited'],"
    )
    txt = txt.replace(
        "const trafficLimit = Number($('clientTraffic').value);",
        "const trafficLimit = Number($('clientTraffic').value);\n  const ipLimit = $('clientIpLimit') ? Math.max(0, Math.floor(Number($('clientIpLimit').value) || 0)) : 0;"
    )
    txt = txt.replace(
        "    trafficLimit,",
        "    trafficLimit,\n    ipLimit,"
    )
    save(p, txt)

print("PASS: ip_limit patch verified")
PY
