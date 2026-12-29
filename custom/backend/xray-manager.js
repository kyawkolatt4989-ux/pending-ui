const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const secretStore = require('./secret-store');

const XRAY_BIN = '/usr/local/bin/xray';

function readJson(value, fallback = {}) {
  try { return JSON.parse(value || '{}'); } catch { return fallback; }
}

function buildConfig(db) {
  const rows = db.prepare('SELECT * FROM inbounds WHERE enabled=1 ORDER BY id ASC').all();
  const generated = [];

  for (const inbound of rows) {
    const settings = readJson(inbound.settings_json);
    const network = settings.network || 'raw';

    if (inbound.protocol === 'VLESS' && network === 'ws' && settings.security === 'tls') {
      const ws = settings.ws || {};
      const tls = settings.tls || {};
      const clients = db.prepare(`SELECT username, client_uuid, email FROM clients WHERE inbound_id=? AND enabled=1 AND protocol='VLESS' ORDER BY id`).all(inbound.id);
      const streamSettings = {
        network: 'ws',
        security: 'tls',
        wsSettings: { path: ws.path || '/vless-ws', headers: ws.host ? { Host: ws.host } : {} },
        tlsSettings: {
          serverName: tls.serverName || ws.host || '',
          certificates: (tls.certFile && tls.keyFile) ? [{ certificateFile: tls.certFile, keyFile: tls.keyFile }] : []
        }
      };
      generated.push({
        tag: inbound.tag, listen: inbound.listen, port: inbound.port, protocol: 'vless',
        settings: {
          clients: clients.map(c => ({ id: c.client_uuid, level: 0, email: c.email || c.username })),
          decryption: 'none'
        },
        streamSettings
      });
      continue;
    }

    if (inbound.protocol === 'VLESS') {
      const r = settings.reality || {};
      if (settings.security !== 'reality' || network !== 'raw' ||
          !r.dest || !Array.isArray(r.serverNames) || !r.serverNames.length ||
          !r.encryptedPrivateKey || !Array.isArray(r.shortIds) || !r.shortIds.length)
        throw new Error(`Inbound "${inbound.tag}": incomplete REALITY configuration.`);

      let privateKey;
      try { privateKey = secretStore.decryptSecret(r.encryptedPrivateKey); }
      catch { throw new Error(`Inbound "${inbound.tag}": encrypted REALITY key cannot be decrypted.`); }

      const clients = db.prepare(`
        SELECT username, client_uuid, email FROM clients
        WHERE inbound_id=? AND enabled=1 AND protocol='VLESS' ORDER BY id
      `).all(inbound.id);

      generated.push({
        tag: inbound.tag, listen: inbound.listen, port: inbound.port,
        protocol: 'vless',
        settings: {
          clients: clients.map(c => {
            if (!c.client_uuid) throw new Error(`Client "${c.username}" is missing a UUID.`);
            return { id: c.client_uuid, level: 0, email: c.email || c.username, flow: 'xtls-rprx-vision' };
          }),
          decryption: 'none'
        },
        streamSettings: {
          network: 'raw', security: 'reality',
          realitySettings: {
            show: false, dest: r.dest, xver: 0,
            serverNames: r.serverNames, privateKey, shortIds: r.shortIds
          }
        }
      });
      continue;
    }

    if (inbound.protocol === 'SHADOWSOCKS') {
      if (network !== 'raw' || settings.method !== 'aes-256-gcm' ||
          !settings.encryptedServerPassword)
        throw new Error(`Inbound "${inbound.tag}": incomplete Shadowsocks configuration.`);

      let serverPassword;
      try { serverPassword = secretStore.decryptSecret(settings.encryptedServerPassword); }
      catch { throw new Error(`Inbound "${inbound.tag}": server password cannot be decrypted.`); }

      const clients = db.prepare(`
        SELECT username, email, client_secret FROM clients
        WHERE inbound_id=? AND enabled=1 AND protocol='SHADOWSOCKS' ORDER BY id
      `).all(inbound.id);

      const ssClients = clients.map(c => {
        if (!c.client_secret) throw new Error(`Client "${c.username}" is missing a Shadowsocks password.`);
        let password;
        try { password = secretStore.decryptSecret(c.client_secret); }
        catch { throw new Error(`Client "${c.username}": encrypted password cannot be decrypted.`); }
        return { method: 'aes-256-gcm', password, level: 0, email: c.email || c.username };
      });

      generated.push({
        tag: inbound.tag, listen: inbound.listen, port: inbound.port,
        protocol: 'shadowsocks',
        settings: {
          method: 'aes-256-gcm',
          password: serverPassword,
          network: 'tcp',
          clients: ssClients
        }
      });
      continue;
    }

    throw new Error(`Inbound "${inbound.tag}": unsupported protocol.`);
  }

  return {
    log: { loglevel: 'warning' },
    api: { tag: 'api', services: ['StatsService'] },
    stats: {},
    policy: {
      levels: {
        '0': {
          statsUserUplink: true,
          statsUserDownlink: true
        }
      }
    },
    inbounds: [
      {
        tag: 'api',
        listen: '127.0.0.1',
        port: 10085,
        protocol: 'dokodemo-door',
        settings: { address: '127.0.0.1' }
      },
      ...generated
    ],
    outbounds: [
      { protocol: 'freedom', tag: 'direct' },
      { protocol: 'blackhole', tag: 'blocked' },
      { protocol: 'freedom', tag: 'api' }
    ],
    routing: {
      rules: [
        { type: 'field', inboundTag: ['api'], outboundTag: 'api' },
        { type: 'field', outboundTag: 'blocked', ip: ['geoip:private'] }
      ]
    }
  };
}

function validateConfig(config) {
  const tempFile = path.join('/tmp', `pending-xray-test-${process.pid}.json`);
  try {
    fs.writeFileSync(tempFile, JSON.stringify(config, null, 2), { mode: 0o600 });
    execFileSync(XRAY_BIN, ['run', '-test', '-config', tempFile],
      { encoding: 'utf8', stdio: 'pipe' });
    return true;
  } finally {
    try { fs.unlinkSync(tempFile); } catch {}
  }
}

function preview(db) {
  const config = buildConfig(db);
  validateConfig(config);
  return {
    valid: true,
    inboundCount: config.inbounds.filter(item => item.tag !== 'api').length,
    clientCount: config.inbounds.reduce((sum, item) => {
      if (item.protocol === 'vless') return sum + item.settings.clients.length;
      return sum + (item.settings.clients || []).length;
    }, 0)
  };
}

module.exports = { buildConfig, validateConfig, preview };
