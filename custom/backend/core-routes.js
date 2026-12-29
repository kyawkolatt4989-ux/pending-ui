'use strict';

const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { hashPassword, verifyPassword } = require('./auth');
const secretStore = require('./secret-store');

module.exports = function registerCoreRoutes(app, db, requireAuth) {
  const get = key => db.prepare(
    'SELECT setting_value FROM settings WHERE setting_key=?'
  ).get(key)?.setting_value || '';

  const set = (key, value) => db.prepare(`
    INSERT INTO settings(setting_key,setting_value,updated_at)
    VALUES(?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(setting_key) DO UPDATE SET
      setting_value=excluded.setting_value,
      updated_at=CURRENT_TIMESTAMP
  `).run(key, String(value));

  app.get('/api/dashboard', requireAuth, (_req, res) => {
    try {
      const clients = db.prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS active,
          SUM(CASE WHEN enabled=0 THEN 1 ELSE 0 END) AS disabled,
          SUM(CASE WHEN expiry_date IS NOT NULL
            AND expiry_date < date('now','localtime')
            THEN 1 ELSE 0 END) AS expired
        FROM clients
      `).get();

      const traffic = db.prepare(`
        SELECT COALESCE(SUM(upload_bytes),0) AS upload,
               COALESCE(SUM(download_bytes),0) AS download
        FROM client_usage
      `).get();

      const inbounds = db.prepare(`
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS active
        FROM inbounds
      `).get();

      let xrayStatus = 'unknown';
      try {
        xrayStatus = execFileSync(
          'systemctl', ['is-active', 'xray'],
          { encoding: 'utf8', timeout: 2000, stdio: ['ignore','pipe','ignore'] }
        ).trim();
      } catch (e) {
        xrayStatus = String(e.stdout || '').trim() || 'inactive';
      }

      const disk = fs.statfsSync('/');
      const totalBytes = disk.blocks * disk.bsize;
      const freeBytes = disk.bavail * disk.bsize;
      const usedBytes = totalBytes - freeBytes;

      res.json({
        totalClients: clients.total || 0,
        activeClients: clients.active || 0,
        disabledClients: clients.disabled || 0,
        expiredClients: clients.expired || 0,
        uploadBytes: traffic.upload || 0,
        downloadBytes: traffic.download || 0,
        totalInbounds: inbounds.total || 0,
        activeInbounds: inbounds.active || 0,
        xrayStatus,
        disk: {
          usedPercent: totalBytes ? Math.round(usedBytes / totalBytes * 100) : 0,
          usedGB: Number((usedBytes / 1073741824).toFixed(2)),
          totalGB: Number((totalBytes / 1073741824).toFixed(2))
        }
      });
    } catch (error) {
      console.error('[Dashboard]', error.message);
      res.status(500).json({ error: 'Dashboard data unavailable.' });
    }
  });

  app.get('/api/system', requireAuth, (_req, res) => {
    const totalMemory = os.totalmem();
    const usedMemory = totalMemory - os.freemem();
    const load = os.loadavg()[0] || 0;
    const cpuUsage = Math.min(100, Math.round(load / Math.max(os.cpus().length, 1) * 100));

    res.json({
      cpuUsage,
      ramUsage: Math.round(usedMemory / totalMemory * 100),
      usedMemory: Number((usedMemory / 1073741824).toFixed(2)),
      totalMemory: Number((totalMemory / 1073741824).toFixed(2)),
      platform: `${os.type()} ${os.release()}`,
      uptime: `${Math.floor(os.uptime() / 86400)}d ${Math.floor(os.uptime() % 86400 / 3600)}h`,
      nodeVersion: process.version
    });
  });

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({
      serverHost: get('server_host'),
      defaultTrafficLimit: Number(get('default_traffic_limit') || 0),
      defaultExpiryDays: Number(get('default_expiry_days') || 0)
    });
  });

  app.put('/api/settings', requireAuth, (req, res) => {
    const body = req.body || {};
    const host = String(body.serverHost || '').trim();
    const traffic = Number(body.defaultTrafficLimit);
    const expiry = Number(body.defaultExpiryDays);

    if (host.length > 253 || (host && !/^[a-zA-Z0-9.-]+$/.test(host))) {
      return res.status(400).json({ error: 'Invalid server host.' });
    }
    if (!Number.isFinite(traffic) || traffic < 0 || traffic > 100000 ||
        !Number.isInteger(expiry) || expiry < 0 || expiry > 3650) {
      return res.status(400).json({ error: 'Invalid default settings.' });
    }

    set('server_host', host);
    set('default_traffic_limit', traffic);
    set('default_expiry_days', expiry);
    res.json({ message: 'Settings saved successfully.' });
  });

  app.get('/api/telegram/settings', requireAuth, (_req, res) => {
    res.json({
      enabled: get('telegram_enabled') === '1',
      tokenConfigured: Boolean(get('telegram_token')),
      adminChatIds: get('telegram_admin_chat_ids'),
      welcomeMessage: get('telegram_welcome_message'),
      paymentInstructions: get('telegram_payment_instructions'),
      language: get('telegram_language') || 'en',
      apiServer: get('telegram_api_server')
    });
  });

  app.put('/api/telegram/settings', requireAuth, (req, res) => {
    const body = req.body || {};
    const chatIds = String(body.adminChatIds || '').trim();
    const welcome = String(body.welcomeMessage || '');
    const payment = String(body.paymentInstructions || '');
    const language = String(body.language || 'en');
    const apiServer = String(body.apiServer || 'https://api.telegram.org').trim();
    const token = String(body.token || '').trim();

    if (chatIds.length > 2000 || welcome.length > 4000 ||
        payment.length > 4000) {
      return res.status(400).json({ error: 'Telegram settings are too long.' });
    }
    if (!['en', 'my'].includes(language)) {
      return res.status(400).json({ error: 'Invalid language.' });
    }
    try {
      const url = new URL(apiServer);
      if (url.protocol !== 'https:' || url.username || url.password) {
        throw new Error('Invalid URL');
      }
    } catch {
      return res.status(400).json({ error: 'API server must be a valid HTTPS URL.' });
    }
    if (token && (token.length > 256 || !/^\d+:[A-Za-z0-9_-]+$/.test(token))) {
      return res.status(400).json({ error: 'Invalid Telegram bot token format.' });
    }

    set('telegram_enabled', body.enabled === true ? '1' : '0');
    set('telegram_admin_chat_ids', chatIds);
    set('telegram_welcome_message', welcome);
    set('telegram_payment_instructions', payment);
    set('telegram_language', language);
    set('telegram_api_server', apiServer);

    if (token) set('telegram_token', secretStore.encryptSecret(token));

    res.json({
      message: 'Telegram settings saved. Bot service has not been started.',
      tokenConfigured: Boolean(token || get('telegram_token'))
    });
  });

  app.post('/api/telegram/test', requireAuth, async (_req, res) => {
    try {
      const encToken = get('telegram_token');
      const token = encToken ? secretStore.decryptSecret(encToken) : '';
      const chatId = (get('telegram_chat_id') || get('telegram_admin_chat_id') || get('telegram_admin_chat_ids') || '').split(',')[0].trim();
      if (!token || !chatId) {
        return res.status(400).json({ error: 'Telegram bot token or chat ID is not configured.' });
      }
      const apiBase = (get('telegram_api_server') || 'https://api.telegram.org').replace(/\/+$/, '');
      const tgRes = await fetch(`${apiBase}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: 'Pending UI Telegram test message OK.' })
      });
      const data = await tgRes.json().catch(() => ({}));
      if (!tgRes.ok || !data.ok) {
        return res.status(502).json({ error: data.description || 'Telegram API rejected test message.' });
      }
      return res.json({ ok: true, message: 'Test message sent.' });
    } catch (err) {
      return res.status(500).json({ error: (err && err.message) || 'Failed to send test message.' });
    }
  });

  app.put('/api/auth/password', requireAuth, async (req, res, next) => {
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body || {};
      if (typeof currentPassword !== 'string' ||
          typeof newPassword !== 'string' ||
          typeof confirmPassword !== 'string' ||
          newPassword.length < 8 || newPassword.length > 128 ||
          newPassword !== confirmPassword) {
        return res.status(400).json({ error: 'Invalid password details.' });
      }

      const admin = db.prepare(
        'SELECT id,password_hash FROM admins WHERE id=?'
      ).get(req.session.admin.id);

      if (!admin || !await verifyPassword(currentPassword, admin.password_hash)) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }

      const passwordHash = await hashPassword(newPassword);
      db.prepare('UPDATE admins SET password_hash=? WHERE id=?')
        .run(passwordHash, admin.id);

      db.prepare('DELETE FROM sessions').run();

      req.session.destroy(error => {
        if (error) return next(error);
        res.clearCookie('pending.sid', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'strict',
          path: '/'
        });
        res.json({ message: 'Password changed. Please sign in again.' });
      });
    } catch (error) {
      next(error);
    }
  });
};
