const net = require('net');
const crypto = require('crypto');
const secretStore = require('./secret-store');

module.exports = function (app, db, requireAuth) {
  const pendingKeys = new Map();
  const readSettings = value => {
    try { return JSON.parse(value || '{}'); } catch { return {}; }
  };

  function safeInbound(row) {
    const s = readSettings(row.settings_json);
    const reality = s.reality || {};
    const { encryptedPrivateKey, privateKey, encryptedServerPassword, ...publicReality } = reality;
    const { settings_json, ...base } = row;
    return {
      ...base,
      settings: {
        security: s.security || '',
        network: s.network || 'raw',
        method: s.method || '',
        reality: publicReality
      }
    };
  }

  function validReality(r) {
    if (!r || typeof r !== 'object') return 'REALITY settings are required';
    if (r.network !== 'raw' && r.network !== 'ws') return 'Only RAW or WS transport is supported';
    if (typeof r.dest !== 'string' || !/^[a-zA-Z0-9.-]+:\d{1,5}$/.test(r.dest)) return 'Invalid destination host:port';
    if (typeof r.serverName !== 'string' || !/^[a-zA-Z0-9.-]+$/.test(r.serverName)) return 'Invalid Server Name';
    if (typeof r.publicKey !== 'string' || !r.publicKey.trim()) return 'Generate a REALITY key pair first';
    if (typeof r.shortId !== 'string' || !/^[a-f0-9]{2,16}$/i.test(r.shortId)) return 'Invalid Short ID';
    return null;
  }

  function dbError(res, error) {
    if (String(error.message).includes('UNIQUE constraint failed'))
      return res.status(409).json({ error: 'Inbound tag or port already exists' });
    console.error('Inbound API error:', error);
    return res.status(500).json({ error: 'Database operation failed' });
  }

  app.post('/api/inbounds/reality-keys', requireAuth, (req, res) => {
    try {
      const generated = secretStore.generateRealityKeys();
      const keyId = crypto.randomBytes(24).toString('hex');
      const now = Date.now();
      for (const [id, item] of pendingKeys) {
        if (item.expiresAt < now) pendingKeys.delete(id);
      }
      pendingKeys.set(keyId, {
        encryptedPrivateKey: generated.encryptedPrivateKey,
        publicKey: generated.publicKey,
        shortId: generated.shortId,
        expiresAt: now + 600000
      });
      res.json({
        status: 'ok', keyId,
        publicKey: generated.publicKey,
        shortId: generated.shortId
      });
    } catch (error) {
      console.error('REALITY key generation failed:', error.message);
      res.status(500).json({ error: 'Could not generate REALITY keys' });
    }
  });

  app.get('/api/inbounds', requireAuth, (req, res) => {
    try {
      const rows = db.prepare(`
        SELECT i.*,
          (SELECT COUNT(*) FROM clients c WHERE c.inbound_id=i.id) AS client_count
        FROM inbounds i ORDER BY i.id DESC
      `).all();
      res.json({ inbounds: rows.map(safeInbound) });
    } catch (error) { dbError(res, error); }
  });

  app.post('/api/inbounds', requireAuth, (req, res) => {
    const b = req.body || {};
    const protocol = typeof b.protocol === 'string' ? b.protocol.toUpperCase() : '';
    const listen = b.listen ?? '0.0.0.0';
    const enabled = b.enabled ?? true;

    if (typeof b.tag !== 'string' || !/^[A-Za-z0-9_.-]{2,64}$/.test(b.tag))
      return res.status(400).json({ error: 'Invalid inbound tag' });
    if (!['VLESS', 'SHADOWSOCKS'].includes(protocol))
      return res.status(400).json({ error: 'Only VLESS and Shadowsocks are supported' });
    if (!Number.isInteger(b.port) || b.port < 1 || b.port > 65535)
      return res.status(400).json({ error: 'Invalid port number' });
    if (typeof listen !== 'string' || (listen !== '0.0.0.0' && net.isIP(listen) === 0))
      return res.status(400).json({ error: 'Invalid listen IP' });
    if (![true, false, 1, 0].includes(enabled))
      return res.status(400).json({ error: 'Invalid enabled value' });

    let settings;
    if (protocol === 'VLESS') {
      const r = b.reality || {};
      const error = validReality(r);
      if (error) return res.status(400).json({ error });
      const pending = pendingKeys.get(r.keyId);
      if (!pending || pending.expiresAt < Date.now() ||
          pending.publicKey !== r.publicKey || pending.shortId !== r.shortId)
        return res.status(400).json({ error: 'Key session expired. Generate a new key pair.' });

      settings = {
        security: (b.security === 'tls' || b.network === 'ws') ? (b.security || 'tls') : 'reality',
        network: (b.network === 'ws') ? 'ws' : 'raw',
        wsPath: b.wsPath || '/ws',
        wsHost: b.wsHost || '',
        sni: b.sni || b.wsHost || '',
        reality: {
          dest: r.dest, serverNames: [r.serverName],
          publicKey: pending.publicKey, shortIds: [pending.shortId],
          encryptedPrivateKey: pending.encryptedPrivateKey
        }
      };
      pendingKeys.delete(r.keyId);
    } else {
      const method = b.method || 'aes-256-gcm';
      if (method !== 'aes-256-gcm')
        return res.status(400).json({ error: 'Only aes-256-gcm is enabled for Shadowsocks' });
      settings = {
        security: 'none', network: 'raw', method,
        encryptedServerPassword: secretStore.encryptSecret(
          crypto.randomBytes(32).toString('base64url')
        )
      };
    }

    try {
      const result = db.prepare(`
        INSERT INTO inbounds (tag, protocol, listen, port, enabled, settings_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        b.tag, protocol, listen, b.port,
        enabled === true || enabled === 1 ? 1 : 0,
        JSON.stringify(settings)
      );
      const row = db.prepare('SELECT * FROM inbounds WHERE id=?').get(Number(result.lastInsertRowid));
      res.status(201).json({ status: 'created', inbound: safeInbound(row) });
    } catch (error) { dbError(res, error); }
  });

  app.put('/api/inbounds/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid inbound ID' });
    const current = db.prepare('SELECT * FROM inbounds WHERE id=?').get(id);
    if (!current) return res.status(404).json({ error: 'Inbound not found' });

    const b = req.body || {};
    const tag = b.tag ?? current.tag;
    const protocol = b.protocol === undefined ? current.protocol :
      (typeof b.protocol === 'string' ? b.protocol.toUpperCase() : '');
    const port = b.port ?? current.port;
    const listen = b.listen ?? current.listen;
    const enabled = b.enabled ?? current.enabled;

    if (!['VLESS', 'SHADOWSOCKS'].includes(protocol))
      return res.status(400).json({ error: 'Only VLESS and Shadowsocks are supported' });
    if (protocol !== current.protocol) {
      const attached = db.prepare('SELECT COUNT(*) AS n FROM clients WHERE inbound_id=?').get(id).n;
      if (attached) return res.status(409).json({ error: 'Cannot change protocol while clients are attached' });
      return res.status(400).json({ error: 'Create a new inbound to change protocol' });
    }
    if (typeof tag !== 'string' || !/^[A-Za-z0-9_.-]{2,64}$/.test(tag))
      return res.status(400).json({ error: 'Invalid tag' });
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      return res.status(400).json({ error: 'Invalid port number' });
    if (typeof listen !== 'string' || (listen !== '0.0.0.0' && net.isIP(listen) === 0))
      return res.status(400).json({ error: 'Invalid listen IP' });
    if (![true, false, 1, 0].includes(enabled))
      return res.status(400).json({ error: 'Invalid enabled value' });

    let settings = readSettings(current.settings_json);
    if (protocol === 'VLESS' && b.reality) {
      const r = b.reality;
      const error = validReality(r);
      if (error) return res.status(400).json({ error });
      const old = settings.reality || {};
      let encryptedPrivateKey = old.encryptedPrivateKey;
      if (r.keyId) {
        const pending = pendingKeys.get(r.keyId);
        if (!pending || pending.expiresAt < Date.now() ||
            pending.publicKey !== r.publicKey || pending.shortId !== r.shortId)
          return res.status(400).json({ error: 'Key session expired. Generate a new key pair.' });
        encryptedPrivateKey = pending.encryptedPrivateKey;
        pendingKeys.delete(r.keyId);
      } else if (old.publicKey !== r.publicKey ||
                 old.shortIds?.[0] !== r.shortId || !encryptedPrivateKey) {
        return res.status(400).json({ error: 'Generate a new REALITY key pair before changing key details' });
      }
      settings = {
        security: (b.security === 'tls' || b.network === 'ws') ? (b.security || 'tls') : 'reality',
        network: (b.network === 'ws') ? 'ws' : 'raw',
        wsPath: b.wsPath || '/ws',
        wsHost: b.wsHost || '',
        sni: b.sni || b.wsHost || '',
        reality: {
          dest: r.dest, serverNames: [r.serverName],
          publicKey: r.publicKey, shortIds: [r.shortId],
          encryptedPrivateKey
        }
      };
    }

    try {
      db.prepare(`
        UPDATE inbounds SET tag=?, port=?, listen=?, enabled=?,
          settings_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?
      `).run(tag, port, listen, enabled === true || enabled === 1 ? 1 : 0,
        JSON.stringify(settings), id);
      const row = db.prepare('SELECT * FROM inbounds WHERE id=?').get(id);
      res.json({ status: 'updated', inbound: safeInbound(row) });
    } catch (error) { dbError(res, error); }
  });

  app.delete('/api/inbounds/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid inbound ID' });
    const inbound = db.prepare('SELECT id FROM inbounds WHERE id=?').get(id);
    if (!inbound) return res.status(404).json({ error: 'Inbound not found' });
    const count = db.prepare('SELECT COUNT(*) AS n FROM clients WHERE inbound_id=?').get(id).n;
    if (count > 0) return res.status(409).json({
      error: 'Cannot delete inbound while clients are attached', attachedClients: count
    });
    db.prepare('DELETE FROM inbounds WHERE id=?').run(id);
    res.json({ status: 'deleted' });
  });
};
