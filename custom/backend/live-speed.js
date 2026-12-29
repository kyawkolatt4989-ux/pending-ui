const { execFileSync } = require('child_process');

const XRAY_BIN = '/usr/local/bin/xray';
const XRAY_API = '127.0.0.1:10085';

module.exports = function registerLiveSpeed(app, db, requireAuth) {
  let previous = new Map();
  let speeds = {};
  let lastPoll = Date.now();
  let polling = false;

  function poll() {
    if (polling) return;
    polling = true;

    try {
      const output = execFileSync(XRAY_BIN, [
        'api', 'statsquery',
        `--server=${XRAY_API}`,
        '-pattern', 'user>>>'
      ], { encoding: 'utf8', timeout: 3000, stdio: 'pipe' });

      const result = JSON.parse(output);
      const current = new Map();

      for (const item of (result.stat || [])) {
        const match = /^user>>>([A-Za-z0-9_.-]{2,32})>>>traffic>>>(uplink|downlink)$/.exec(item.name);
        if (!match) continue;

        const value = Number(item.value);
        if (!Number.isSafeInteger(value) || value < 0) continue;

        const [, email, direction] = match;
        if (!current.has(email)) current.set(email, { upload: 0, download: 0 });
        current.get(email)[direction === 'uplink' ? 'upload' : 'download'] = value;
      }

      const now = Date.now();
      const seconds = Math.max((now - lastPoll) / 1000, 0.1);
      const clients = db.prepare('SELECT id, email FROM clients').all();
      const nextSpeeds = {};

      for (const client of clients) {
        const counters = current.get(client.email);
        const old = previous.get(client.email);

        let uploadBps = 0;
        let downloadBps = 0;

        if (counters && old) {
          const up = counters.upload >= old.upload
            ? counters.upload - old.upload : counters.upload;
          const down = counters.download >= old.download
            ? counters.download - old.download : counters.download;

          uploadBps = Math.round(up / seconds);
          downloadBps = Math.round(down / seconds);
        }

        nextSpeeds[client.id] = { uploadBps, downloadBps };
      }

      previous = current;
      speeds = nextSpeeds;
      lastPoll = now;
    } catch (_) {
      speeds = {};
      previous = new Map();
      lastPoll = Date.now();
    } finally {
      polling = false;
    }
  }

  poll();
  const timer = setInterval(poll, 2000);
  timer.unref();

  app.get('/api/clients/speeds', requireAuth, (req, res) => {
    res.json({ status: 'ok', speeds });
  });

  console.log('[Live Speed] Xray speed monitor started (2-second interval).');
};
