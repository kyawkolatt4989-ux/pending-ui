const { execFileSync } = require('child_process');
const applyXrayConfig = require('./xray-apply');
const { disableReason, localDateString } = require('./client-policy');
const notifyTelegram = require('./telegram-notifier');

const XRAY_BIN = '/usr/local/bin/xray';
const XRAY_API = '127.0.0.1:10085';
const POLL_INTERVAL = 60 * 1000;

module.exports = function startTrafficMonitor(db) {
  let running = false;

  const findClient = db.prepare(
    'SELECT id FROM clients WHERE email=?'
  );

  const findUsage = db.prepare(
    'SELECT * FROM client_usage WHERE client_id=?'
  );

  const insertUsage = db.prepare(
    'INSERT OR IGNORE INTO client_usage (client_id) VALUES (?)'
  );

  const updateUsage = db.prepare(`
    UPDATE client_usage
    SET upload_bytes=?,
        download_bytes=?,
        last_upload_counter=?,
        last_download_counter=?,
        updated_at=CURRENT_TIMESTAMP
    WHERE client_id=?
  `);

  function collectTraffic() {
    const output = execFileSync(XRAY_BIN, [
      'api', 'statsquery',
      `--server=${XRAY_API}`,
      '-pattern', 'user>>>'
    ], {
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 8000
    });

    const result = JSON.parse(output);
    const counters = new Map();

    for (const item of (result.stat || [])) {
      const match = /^user>>>([A-Za-z0-9_.-]{2,32})>>>traffic>>>(uplink|downlink)$/.exec(item.name);
      if (!match) continue;

      const value = Number(item.value);
      if (!Number.isSafeInteger(value) || value < 0) continue;

      const [, email, direction] = match;

      if (!counters.has(email)) {
        counters.set(email, { upload: 0, download: 0 });
      }

      counters.get(email)[direction === 'uplink' ? 'upload' : 'download'] = value;
    }

    db.exec('BEGIN IMMEDIATE');

    try {
      let updated = 0;

      for (const [email, current] of counters) {
        const client = findClient.get(email);
        if (!client) continue;

        insertUsage.run(client.id);
        const previous = findUsage.get(client.id);

        const uploadDelta = current.upload >= previous.last_upload_counter
          ? current.upload - previous.last_upload_counter
          : current.upload;

        const downloadDelta = current.download >= previous.last_download_counter
          ? current.download - previous.last_download_counter
          : current.download;

        updateUsage.run(
          previous.upload_bytes + uploadDelta,
          previous.download_bytes + downloadDelta,
          current.upload,
          current.download,
          client.id
        );

        updated++;
      }

      db.exec('COMMIT');

      if (updated) {
        console.log(`[Traffic] Updated usage for ${updated} client(s).`);
      }
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }


  function checkWarnings() {
    const today = localDateString();
    const todayDate = new Date(`${today}T00:00:00`);

    const clients = db.prepare(`
      SELECT c.id, c.username, c.traffic_limit, c.expiry_date,
        COALESCE(u.upload_bytes, 0) AS upload_bytes,
        COALESCE(u.download_bytes, 0) AS download_bytes
      FROM clients c
      LEFT JOIN client_usage u ON u.client_id=c.id
      WHERE c.enabled=1
    `).all();

    for (const client of clients) {
      if (client.expiry_date) {
        const expiry = new Date(`${client.expiry_date}T00:00:00`);
        const days = Math.round((expiry - todayDate) / 86400000);

        if (days === 3 || days === 1) {
          notifyTelegram(db, `expiry_warning_${days}:${client.id}:${client.expiry_date}`, {
            en: `Pending UI: Client expiry warning\nClient: ${client.username}\nExpires in ${days} day(s)\nExpiry date: ${client.expiry_date}`,
            my: `Pending UI: Client သက်တမ်းသတိပေးချက်\nClient: ${client.username}\nသက်တမ်းကုန်ရန် ${days} ရက် ကျန်ပါသည်\nExpiry: ${client.expiry_date}`
          });
        }
      }

      const limitBytes = Number(client.traffic_limit || 0) * 1024 * 1024 * 1024;
      const usedBytes =
        Number(client.upload_bytes || 0) +
        Number(client.download_bytes || 0);

      if (limitBytes > 0 && usedBytes >= limitBytes * 0.8 && usedBytes < limitBytes) {
        const percent = Math.floor((usedBytes / limitBytes) * 100);

        notifyTelegram(db, `traffic_80:${client.id}:${client.traffic_limit}`, {
          en: `Pending UI: Traffic usage reached ${percent}%\nClient: ${client.username}\nUsed: ${percent}%`,
          my: `Pending UI: Traffic အသုံးပြုမှု ${percent}% ရောက်ရှိပါပြီ\nClient: ${client.username}\nအသုံးပြုမှု: ${percent}%`
        });
      }
    }
  }

  function enforceLimits() {
    const clients = db.prepare(`
      SELECT c.id, c.username, c.traffic_limit, c.expiry_date,
        COALESCE(u.upload_bytes, 0) AS upload_bytes,
        COALESCE(u.download_bytes, 0) AS download_bytes
      FROM clients c
      LEFT JOIN client_usage u ON u.client_id=c.id
      WHERE c.enabled=1
    `).all();

    const targets = clients
      .map(client => ({ ...client, reason: disableReason(client) }))
      .filter(client => client.reason);

    if (!targets.length) return;

    db.exec('BEGIN IMMEDIATE');

    try {
      const disable = db.prepare(
        'UPDATE clients SET enabled=0 WHERE id=? AND enabled=1'
      );

      for (const client of targets) {
        disable.run(client.id);
      }

      applyXrayConfig(db);
      db.exec('COMMIT');

      for (const client of targets) {
        console.log(
          `[Enforcement] Disabled ${client.username}: ${client.reason}`
        );

        const messages = client.reason === 'traffic_limit'
          ? {
              en: `Pending UI: Traffic reached 100%; client disabled\nClient: ${client.username}`,
              my: `Pending UI: Traffic 100% ပြည့်သွား၍ Client ကို အလိုအလျောက် ပိတ်လိုက်ပါပြီ\nClient: ${client.username}`
            }
          : {
              en: `Pending UI: Client expired and was automatically disabled\nClient: ${client.username}\nExpiry date: ${client.expiry_date}`,
              my: `Pending UI: Client သက်တမ်းကုန်ဆုံး၍ အလိုအလျောက် ပိတ်လိုက်ပါပြီ\nClient: ${client.username}\nExpiry: ${client.expiry_date}`
            };

        notifyTelegram(
          db,
          `client_disabled_${client.reason}:${client.id}`,
          messages
        );
      }
    } catch (error) {
      db.exec('ROLLBACK');
      console.error(
        '[Enforcement] Apply failed; database changes rolled back:',
        error.message
      );
    }
  }

  function poll() {
    if (running) return;
    running = true;

    try {
      try {
        collectTraffic();
      } catch (error) {
        console.error('[Traffic] Stats collection error:', error.message);
      }

      // Warnings and enforcement also run if Xray Stats API is unavailable.
      try {
        checkWarnings();
      } catch (error) {
        console.error('[Notifications] Warning check failed:', error.message);
      }

      enforceLimits();
    } catch (error) {
      console.error('[Enforcement] Monitor error:', error.message);
    } finally {
      running = false;
    }
  }

  poll();
  const timer = setInterval(poll, POLL_INTERVAL);
  timer.unref();

  console.log('[Traffic] Monitor started. Poll interval: 60 seconds.');
  console.log('[Enforcement] Traffic and expiry enforcement enabled.');

  return () => clearInterval(timer);
};
