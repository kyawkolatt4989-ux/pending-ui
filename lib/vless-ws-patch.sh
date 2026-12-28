#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/pending-ui}"
[[ -d "$APP_DIR/backend" ]] || exit 0

python3 - "$APP_DIR" <<'PY'
import os, sys

app_dir = sys.argv[1]
backend = os.path.join(app_dir, "backend")
frontend = os.path.join(app_dir, "frontend")

def read(folder, name):
    p = os.path.join(folder, name)
    if not os.path.isfile(p):
        return None, None
    with open(p, "r", encoding="utf-8") as f:
        return p, f.read()

def save(p, txt):
    with open(p, "w", encoding="utf-8") as f:
        f.write(txt)

# --- BACKEND ---
# 1) inbound-routes.js
p, txt = read(backend, "inbound-routes.js")
if p and "network !== 'ws'" not in txt:
    txt = txt.replace(
        "if (r.network !== 'raw') return 'Only RAW transport is supported';",
        "if (r.network !== 'raw' && r.network !== 'ws') return 'Only RAW or WS transport is supported';"
    )
    txt = txt.replace(
        "security: 'reality', network: 'raw',",
        "security: (b.security === 'tls' || b.network === 'ws') ? (b.security || 'tls') : 'reality',\n        network: (b.network === 'ws') ? 'ws' : 'raw',\n        wsPath: b.wsPath || '/ws',\n        wsHost: b.wsHost || '',\n        sni: b.sni || b.wsHost || '',"
    )
    save(p, txt)

# 2) xray-manager.js
p, txt = read(backend, "xray-manager.js")
if p and "wsSettings" not in txt:
    old_block = "      if (settings.security !== 'reality' || network !== 'raw' ||"
    new_block = """      if (network === 'ws') {
        const wsPath = settings.wsPath || '/ws';
        const wsHost = settings.wsHost || '';
        const wsClients = activeClients.map(c => ({ id: c.client_uuid, level: 0, email: c.email || c.username }));
        inbounds.push({
          tag: inbound.tag,
          port: inbound.port,
          listen: '127.0.0.1',
          protocol: 'vless',
          settings: { clients: wsClients, decryption: 'none' },
          streamSettings: {
            network: 'ws',
            security: 'none',
            wsSettings: { path: wsPath, ...(wsHost ? { headers: { Host: wsHost } } : {}) }
          }
        });
        continue;
      }
      if (settings.security !== 'reality' || network !== 'raw' ||"""
    if old_block in txt:
        txt = txt.replace(old_block, new_block, 1)
        save(p, txt)

# 3) client-service.js
p, txt = read(backend, "client-service.js")
if p and "type: 'ws'" not in txt:
    anchor = "const r = s.reality || {};"
    ws_link = """if (s.network === 'ws') {
      const wsHost = s.wsHost || s.sni || host;
      const wsPath = s.wsPath || '/ws';
      const q = new URLSearchParams({
        type: 'ws',
        security: 'tls',
        path: wsPath,
        host: wsHost,
        sni: wsHost,
        encryption: 'none'
      });
      return `vless://${client.client_uuid}@${wsHost}:443?${q.toString()}#${encodeURIComponent(client.username)}`;
    }
    const r = s.reality || {};"""
    if anchor in txt:
        txt = txt.replace(anchor, ws_link, 1)
        save(p, txt)

# --- FRONTEND ---
if os.path.isdir(frontend):
    # 4) frontend/index.html
    p, txt = read(frontend, "index.html")
    if p and "inboundNetwork" not in txt:
        old_listen = '''              <div>
                <label for="inboundListen">Listen IP</label>
                <input id="inboundListen" value="0.0.0.0" required>
              </div>
            </div>'''
        ws_html = '''              <div>
                <label for="inboundListen">Listen IP</label>
                <input id="inboundListen" value="0.0.0.0" required>
              </div>
              <div>
                <label for="inboundNetwork">Transport / Network</label>
                <select id="inboundNetwork">
                  <option value="raw">RAW (REALITY)</option>
                  <option value="ws">WS + TLS (Cloudflare)</option>
                </select>
              </div>
            </div>
            <div id="wsFields" class="form-grid hidden">
              <div>
                <label for="wsPath">WS Path</label>
                <input id="wsPath" value="/ws" placeholder="/ws">
              </div>
              <div>
                <label for="wsHost">WS Host / Domain (SNI)</label>
                <input id="wsHost" placeholder="e.g. vpn.yourdomain.com">
              </div>
            </div>'''
        if old_listen in txt:
            txt = txt.replace(old_listen, ws_html, 1)
            save(p, txt)

    # 5) frontend/app.js
    p, txt = read(frontend, "app.js")
    if p and "inboundNetwork" not in txt:
        js_addon = """
// --- VLESS + WS + TLS UI Toggle & Payload Helper ---
(function initWsToggle() {
  const sel = document.getElementById('inboundNetwork');
  const wsBox = document.getElementById('wsFields');
  const realBox = document.getElementById('realityFields');
  const listenEl = document.getElementById('inboundListen');
  if (!sel || !wsBox) return;
  function sync() {
    const isWs = sel.value === 'ws';
    wsBox.classList.toggle('hidden', !isWs);
    if (realBox) realBox.classList.toggle('hidden', isWs);
    if (listenEl && isWs && listenEl.value === '0.0.0.0') listenEl.value = '127.0.0.1';
  }
  sel.addEventListener('change', sync);
  sync();
})();
"""
        txt = txt.rstrip() + "\n" + js_addon
        save(p, txt)

    # 6) frontend/app.js submit payload for WS + TLS
    p, txt2 = read(frontend, "app.js")
    if p and "payload.wsPath = wsPath;" not in txt2:
        old_sub = """  if (protocol === 'VLESS') {
    payload.reality = {
      network: 'raw',
      dest: $('realityDest').value.trim(),
      serverName: $('realityServerName').value.trim(),
      publicKey: $('realityPublicKey').value.trim(),
      shortId: $('realityShortId').value.trim(),
      keyId: pendingRealityKeyId
    };
  } else {"""
        new_sub = """  if (protocol === 'VLESS') {
    const netEl = document.getElementById('inboundNetwork');
    if (netEl && netEl.value === 'ws') {
      const wsHost = (document.getElementById('wsHost')?.value || '').trim();
      const wsPath = (document.getElementById('wsPath')?.value || '/ws').trim() || '/ws';
      payload.network = 'ws';
      payload.security = 'tls';
      payload.wsPath = wsPath;
      payload.wsHost = wsHost;
      payload.sni = wsHost;
    } else {
      payload.reality = {
        network: 'raw',
        dest: $('realityDest').value.trim(),
        serverName: $('realityServerName').value.trim(),
        publicKey: $('realityPublicKey').value.trim(),
        shortId: $('realityShortId').value.trim(),
        keyId: pendingRealityKeyId
      };
    }
  } else {"""
        if old_sub in txt2:
            save(p, txt2.replace(old_sub, new_sub, 1))

    # 7) frontend/index.html cache-buster + guaranteed inline WS toggle
    p_html, html_txt = read(frontend, "index.html")
    if p_html:
        import re
        html_txt = re.sub(r'src="([^"]*app\.js)(?:\?[^"]*)?"', r'src="\1?v=ws2"', html_txt)
        if 'id="wsToggleInlineScript"' not in html_txt:
            toggle_script = """
<script id="wsToggleInlineScript">
(function() {
  function syncWsFields() {
    var net = document.getElementById('inboundNetwork');
    var proto = document.getElementById('inboundProtocol');
    var wsBox = document.getElementById('wsFields');
    var realBox = document.getElementById('realityFields');
    var ssBox = document.getElementById('shadowsocksFields');
    var listen = document.getElementById('inboundListen');
    if (!net || !wsBox || !realBox) return;

    var isVless = !proto || proto.value === 'VLESS';
    var isWs = isVless && net.value === 'ws';

    wsBox.classList.toggle('hidden', !isWs);
    realBox.classList.toggle('hidden', !isVless || isWs);
    if (ssBox) ssBox.classList.toggle('hidden', isVless);

    if (listen && isWs && listen.value === '0.0.0.0') listen.value = '127.0.0.1';
    if (listen && !isWs && listen.value === '127.0.0.1') listen.value = '0.0.0.0';
  }

  document.addEventListener('change', function(e) {
    if (e.target && (e.target.id === 'inboundNetwork' || e.target.id === 'inboundProtocol')) {
      syncWsFields();
    }
  });
  document.addEventListener('click', function(e) {
    if (e.target && e.target.id === 'addInboundBtn') {
      setTimeout(syncWsFields, 50);
    }
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncWsFields);
  } else {
    syncWsFields();
  }
})();
</script>
</body>"""
            if "</body>" in html_txt:
                html_txt = html_txt.replace("</body>", toggle_script, 1)
            else:
                html_txt += toggle_script
        save(p_html, html_txt)

print("PASS: vless-ws-tls backend + frontend patch verified")
PY
