const applyXrayConfig = require('./xray-apply');
const { validExpiryDate, disableReason } = require('./client-policy');
const { makeLink, insertClient } = require('./client-service');
const notifyTelegram = require('./telegram-notifier');

module.exports = function registerClientRoutes(app, db, requireAuth) {
  app.get('/api/clients', requireAuth, (req, res) => {
    try {
      const clients = db.prepare(`
        SELECT c.id, c.username, c.protocol, c.enabled,
          c.traffic_limit, c.ip_limit, c.expiry_date, c.inbound_id,
          c.client_uuid, c.created_at, c.client_secret,
          i.tag AS inbound_tag, i.port AS inbound_port,
          i.settings_json AS inbound_settings_json,
          COALESCE(u.upload_bytes, 0) AS upload_bytes,
          COALESCE(u.download_bytes, 0) AS download_bytes,
          COALESCE(u.upload_bytes, 0) + COALESCE(u.download_bytes, 0) AS total_used_bytes
        FROM clients c
        LEFT JOIN inbounds i ON i.id=c.inbound_id
        LEFT JOIN client_usage u ON u.client_id=c.id
        ORDER BY c.id DESC
      `).all();

      const result = clients.map(c => {
        const inbound = c.inbound_id ? {
          port: c.inbound_port, settings_json: c.inbound_settings_json
        } : null;
        let shareLink = '';
        try { shareLink = makeLink(db, c, inbound); }
        catch (e) { console.error('Share link generation failed:', e.message); }
        const { client_secret, inbound_settings_json, ...safe } = c;
        return { ...safe, shareLink };
      });
      res.json({ status: 'ok', clients: result });
    } catch (error) {
      console.error('Client list error:', error.message);
      res.status(500).json({ error: 'Could not load clients' });
    }
  });

  app.post('/api/clients', requireAuth, (req, res) => {
    try {
      db.exec('BEGIN IMMEDIATE');
      let created;

      try {
        created = insertClient(db, {
          username: req.body.username,
          inboundId: req.body.inboundId,
          trafficLimit: req.body.trafficLimit,
          ipLimit: req.body.ipLimit,
          expiryDate: req.body.expiryDate || null,
          customerId: null
        });

        applyXrayConfig(db);
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        throw error;
      }

      const { client, inbound, shareLink } = created;

      notifyTelegram(db, `client_created:${client.id}`, {
        en: `Pending UI: New client created\nClient: ${client.username}\nProtocol: ${inbound.protocol}`,
        my: `Pending UI: Client အသစ်ဖန်တီးပြီးပါပြီ\nClient: ${client.username}\nProtocol: ${inbound.protocol}`
      });

      res.status(201).json({
        status: 'ok',
        message: 'Client created',
        client: {
          id: client.id,
          username: client.username,
          protocol: inbound.protocol,
          enabled: true,
          inboundId: inbound.id,
          clientUuid: client.client_uuid,
          trafficLimit: client.traffic_limit,
          ipLimit: client.ip_limit || 0,
          expiryDate: client.expiry_date,
          shareLink
        }
      });
    } catch (error) {
      if (String(error.message).includes('UNIQUE'))
        return res.status(409).json({ error: 'This username already exists' });

      const validationErrors = [
        'Invalid client name.',
        'Invalid inbound.',
        'Invalid traffic limit.',
        'Invalid expiry date.',
        'Expiry date has already passed.',
        'Inbound not found or disabled.',
        'Unsupported inbound protocol.'
      ];

      if (validationErrors.includes(error.message))
        return res.status(400).json({ error: error.message });

      console.error('Client create error:', error.message);
      res.status(500).json({ error: 'Could not create client' });
    }
  });


  app.put('/api/clients/:id', requireAuth, (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1)
        return res.status(400).json({ error: 'Invalid client ID' });

      const current = db.prepare(
        'SELECT * FROM clients WHERE id=?'
      ).get(id);

      if (!current)
        return res.status(404).json({ error: 'Client not found' });

      const explicitlySettingEnabled = req.body.enabled !== undefined;
      let enabled = current.enabled;

      if (explicitlySettingEnabled) {
        const value = req.body.enabled;
        enabled = (value === true || value === 1 || value === '1') ? 1 : 0;
      }

      const trafficLimit = req.body.trafficLimit === undefined
        ? current.traffic_limit
        : Number(req.body.trafficLimit);
      const ipLimit = req.body.ipLimit === undefined
        ? (current.ip_limit || 0)
        : Math.max(0, Math.floor(Number(req.body.ipLimit) || 0));

      const expiryDate = req.body.expiryDate === undefined
        ? current.expiry_date
        : (req.body.expiryDate || null);

      if (!Number.isFinite(trafficLimit) || trafficLimit < 0 || trafficLimit > 100000)
        return res.status(400).json({ error: 'Invalid traffic limit' });

      if (!validExpiryDate(expiryDate))
        return res.status(400).json({
          error: 'Expiry date must be a valid YYYY-MM-DD date'
        });

      const usage = db.prepare(`
        SELECT COALESCE(upload_bytes, 0) AS upload_bytes,
          COALESCE(download_bytes, 0) AS download_bytes
        FROM client_usage WHERE client_id=?
      `).get(id) || { upload_bytes: 0, download_bytes: 0 };

      const proposed = {
        traffic_limit: trafficLimit,
        ip_limit: ipLimit,
        expiry_date: expiryDate,
        upload_bytes: usage.upload_bytes,
        download_bytes: usage.download_bytes
      };

      const reason = disableReason(proposed);

      if (enabled === 1 && reason && explicitlySettingEnabled) {
        return res.status(400).json({
          error: reason === 'expired'
            ? 'Client has expired. Extend the expiry date before enabling.'
            : 'Traffic limit has been reached. Increase the limit before enabling.',
          reason
        });
      }

      // If an enabled client is edited to a limit/date it has already exceeded,
      // disable it immediately instead of leaving it active until the next poll.
      if (enabled === 1 && reason) {
        enabled = 0;
      }

      const enabledChanged = enabled !== current.enabled;

      db.exec('BEGIN IMMEDIATE');

      try {
        db.prepare(`
          UPDATE clients
          SET enabled=?, traffic_limit=?, ip_limit=?, expiry_date=?
          WHERE id=?
        `).run(enabled, trafficLimit, ipLimit, expiryDate, id);

        if (enabledChanged) {
          applyXrayConfig(db);
        }

        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }

      if (enabledChanged) {

        const eventKey = reason

          ? `client_disabled_${reason}:${id}`

          : `client_status:${id}:${enabled}:${Date.now()}`;

        const messages = enabled

          ? {

              en: `Pending UI: Client enabled\nClient: ${current.username}`,

              my: `Pending UI: Client ကို ပြန်လည်ဖွင့်လိုက်ပါပြီ\nClient: ${current.username}`

            }

          : {

              en: `Pending UI: Client disabled\nClient: ${current.username}`,

              my: `Pending UI: Client ကို ပိတ်လိုက်ပါပြီ\nClient: ${current.username}`

            };

        notifyTelegram(db, eventKey, messages);

      }


      res.json({
        status: 'ok',
        message: enabled === 0 && reason
          ? `Client disabled: ${reason}`
          : 'Client updated',
        enabled: Boolean(enabled),
        reason: enabled === 0 ? reason : null
      });
    } catch (error) {
      console.error('Client update error:', error.message);
      res.status(500).json({
        error: 'Could not update client. Changes were rolled back if Xray apply failed.'
      });
    }
  });

  app.delete('/api/clients/:id', requireAuth, (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1)
        return res.status(400).json({ error: 'Invalid client ID' });
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = db.prepare(
          'SELECT id FROM clients WHERE id=?'
        ).get(id);

        if (!existing) {
          db.exec('ROLLBACK');
          return res.status(404).json({ error: 'Client not found' });
        }

        db.prepare('DELETE FROM client_usage WHERE client_id=?').run(id);
        db.prepare('DELETE FROM clients WHERE id=?').run(id);

        applyXrayConfig(db);
        db.exec('COMMIT');

        res.json({ status: 'ok', message: 'Client deleted' });
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        throw error;
      }
    } catch (error) {
      console.error('Client delete error:', error.message);
      res.status(500).json({ error: 'Could not delete client' });
    }
  });
};
