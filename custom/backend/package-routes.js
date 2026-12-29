'use strict';

module.exports = function registerPackageRoutes(app, db, requireAuth) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      duration_days INTEGER NOT NULL,
      traffic_limit_gb REAL NOT NULL DEFAULT 0,
      protocol TEXT NOT NULL DEFAULT 'BOTH',
      enabled INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const packageColumns = db.prepare('PRAGMA table_info(packages)').all().map(c => c.name);
  if (!packageColumns.includes('currency')) {
    db.exec("ALTER TABLE packages ADD COLUMN currency TEXT NOT NULL DEFAULT 'MMK'");
  }

  const validProtocol = value =>
    ['VLESS', 'SHADOWSOCKS', 'BOTH'].includes(value);

  function validate(body) {
    const name = String(body.name || '').trim();
    const price = Number(body.price);
    const duration = Number(body.duration_days);
    const traffic = Number(body.traffic_limit_gb);
    const protocol = String(body.protocol || 'BOTH').toUpperCase();
    const description = String(body.description || '').trim();
    const currency = String(body.currency || '').trim();

    if (!name || name.length > 80)
      throw new Error('Package name is required (maximum 80 characters).');
    if (!Number.isFinite(price) || price < 0 || price > 1000000000)
      throw new Error('Invalid package price.');
    if (!currency || currency.length > 20 || /[\u0000-\u001f\u007f]/.test(currency))
      throw new Error('Currency is required (maximum 20 characters).');
    if (!Number.isInteger(duration) || duration < 1 || duration > 3650)
      throw new Error('Duration must be 1–3650 days.');
    if (!Number.isFinite(traffic) || traffic < 0 || traffic > 100000)
      throw new Error('Traffic must be 0–100000 GB. 0 means unlimited.');
    if (!validProtocol(protocol))
      throw new Error('Invalid protocol.');
    if (description.length > 500)
      throw new Error('Description is too long.');

    return {
      name, price, currency, duration_days: duration,
      traffic_limit_gb: traffic, protocol, description
    };
  }

  app.get('/api/packages', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT * FROM packages ORDER BY sort_order ASC, id DESC
    `).all();
    res.json({ packages: rows });
  });

  app.post('/api/packages', requireAuth, (req, res) => {
    try {
      const p = validate(req.body || {});
      const result = db.prepare(`
        INSERT INTO packages
          (name, price, currency, duration_days, traffic_limit_gb, protocol, description)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        p.name, p.price, p.currency, p.duration_days,
        p.traffic_limit_gb, p.protocol, p.description
      );
      res.status(201).json({
        message: 'Package created.',
        package: db.prepare('SELECT * FROM packages WHERE id = ?').get(result.lastInsertRowid)
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.put('/api/packages/:id', requireAuth, (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1)
        return res.status(400).json({ error: 'Invalid package ID.' });

      const p = validate(req.body || {});
      const result = db.prepare(`
        UPDATE packages SET
          name = ?, price = ?, currency = ?, duration_days = ?,
          traffic_limit_gb = ?, protocol = ?, description = ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        p.name, p.price, p.currency, p.duration_days,
        p.traffic_limit_gb, p.protocol, p.description, id
      );

      if (!result.changes)
        return res.status(404).json({ error: 'Package not found.' });

      res.json({
        message: 'Package updated.',
        package: db.prepare('SELECT * FROM packages WHERE id = ?').get(id)
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.patch('/api/packages/:id/status', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const enabled = req.body && req.body.enabled;

    if (!Number.isInteger(id) || id < 1 || ![true, false, 0, 1].includes(enabled))
      return res.status(400).json({ error: 'Invalid package ID or status.' });

    const result = db.prepare(`
      UPDATE packages SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(enabled ? 1 : 0, id);

    if (!result.changes)
      return res.status(404).json({ error: 'Package not found.' });

    res.json({ message: 'Package status updated.' });
  });

  app.delete('/api/packages/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid package ID.' });

    const result = db.prepare('DELETE FROM packages WHERE id = ?').run(id);
    if (!result.changes)
      return res.status(404).json({ error: 'Package not found.' });

    res.json({ message: 'Package deleted.' });
  });
};
