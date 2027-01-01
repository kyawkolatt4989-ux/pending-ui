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

  app.post('/api/telegram/test',requireAuth,(req,res)=>{const b=req.body||{};const ss=require('/opt/pending-ui/backend/secret-store.js');let t=String(b.token||'').trim();if(!t){try{const raw=get('telegram_token');if(raw)t=String(ss.decryptSecret(raw)||'').trim();}catch(e){return res.status(500).json({error:'Decrypt failed: '+e.message});}}const rawC=String(b.chatId||b.chat_id||b.adminChatIds||get('telegram_admin_chat_ids')||'').trim();const c=rawC.split(/[,\s]+/).filter(Boolean)[0]||'';const api=String(b.apiServer||get('telegram_api_server')||'https://api.telegram.org').replace(/\/+$/,'');if(!t||!c)return res.status(400).json({error:'Missing Telegram token or chat ID.',hasToken:Boolean(t),hasChatId:Boolean(c)});fetch(api+'/bot'+t+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:c,text:'Pending UI test message'})}).then(r=>r.json()).then(o=>o.ok?res.json({ok:true,message:'Test message sent.'}):res.status(502).json({error:o.description||'Telegram API error'})).catch(e=>res.status(500).json({error:e.message||'Send failed'}));});

  app.get("/api/iplimit/status", requireAuth, (_req, res) => {
    const { execFileSync } = require("child_process");
    let banned = [];
    try {
      const out = execFileSync("iptables", ["-L", "INPUT", "-n"], { encoding: "utf8" });
      banned = out.split("\n").filter(l => l.includes("DROP")).map(l => (l.match(/(\d{1,3}(?:\.\d{1,3}){3})/) || [])[1]).filter(Boolean);
    } catch (e) {}
    let active = {};
    try {
      const stat = fs.statSync("/var/log/xray/access.log");
      const size = Math.min(stat.size, 256 * 1024);
      const fd = fs.openSync("/var/log/xray/access.log", "r");
      const buf = Buffer.alloc(size);
      fs.readSync(fd, buf, 0, size, stat.size - size);
      fs.closeSync(fd);
      const now = Date.now();
      for (const line of buf.toString("utf8").split("\n")) {
        if (!line.includes("accepted") || !line.includes("email:")) continue;
        const tsM = line.match(/^(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2})/);
        const ipM = line.match(/from (?:tcp:|udp:)?(\d{1,3}(?:\.\d{1,3}){3}):\d+/);
        const emM = line.match(/email:\s*(\S+)/);
        if (!tsM || !ipM || !emM) continue;
        const ts = Date.parse(tsM[1].replace(/\//g, "-"));
        if (!ts || now - ts > 120000) continue;
        if (!active[emM[1]]) active[emM[1]] = new Set();
        active[emM[1]].add(ipM[1]);
      }
    } catch (e) {}
    const online = {};
    for (const [k, v] of Object.entries(active)) online[k] = [...v];
    res.json({ ok: true, online, banned: [...new Set(banned)] });
  });

  app.post("/api/iplimit/unban", requireAuth, (req, res) => {
    const { execFileSync } = require("child_process");
    const ip = String((req.body && req.body.ip) || "").trim();
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return res.status(400).json({ error: "Invalid IP" });
    try { execFileSync("iptables", ["-D", "INPUT", "-s", ip, "-j", "DROP"], { stdio: "ignore" }); } catch (e) {}
    res.json({ ok: true, unbanned: ip });
  });
};
