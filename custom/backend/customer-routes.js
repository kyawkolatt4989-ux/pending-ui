'use strict';

module.exports = function registerCustomerRoutes(app, db, requireAuth) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_name TEXT NOT NULL,
      telegram_id TEXT,
      telegram_username TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK(status IN ('ACTIVE','INACTIVE')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const columns = db.prepare('PRAGMA table_info(clients)').all();
  if (!columns.some(c => c.name === 'customer_id')) {
    db.exec(`
      ALTER TABLE clients
      ADD COLUMN customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL
    `);
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_telegram_id
    ON customers(telegram_id)
    WHERE telegram_id IS NOT NULL AND telegram_id != '';
    CREATE INDEX IF NOT EXISTS idx_clients_customer_id
    ON clients(customer_id);
  `);

  function validate(body) {
    const customer_name = String(body.customer_name || '').trim();
    const telegram_id = String(body.telegram_id || '').trim() || null;
    const telegram_username = String(body.telegram_username || '')
      .trim().replace(/^@/, '');
    const phone = String(body.phone || '').trim();
    const notes = String(body.notes || '').trim();
    const status = String(body.status || 'ACTIVE').toUpperCase();

    if (!customer_name || customer_name.length > 100)
      throw new Error('Customer name is required (maximum 100 characters).');
    if (telegram_id && !/^\d{1,25}$/.test(telegram_id))
      throw new Error('Telegram ID must contain digits only.');
    if (telegram_username.length > 64 || !/^[A-Za-z0-9_]*$/.test(telegram_username))
      throw new Error('Invalid Telegram username.');
    if (phone.length > 40) throw new Error('Phone number is too long.');
    if (notes.length > 1000) throw new Error('Notes are too long.');
    if (!['ACTIVE', 'INACTIVE'].includes(status))
      throw new Error('Invalid customer status.');

    return { customer_name, telegram_id, telegram_username, phone, notes, status };
  }

  function customerDetails(id) {
    const customer = db.prepare(
      'SELECT * FROM customers WHERE id = ?'
    ).get(id);
    if (!customer) return null;

    const clients = db.prepare(`
      SELECT id, username, protocol, enabled, traffic_limit, expiry_date
      FROM clients WHERE customer_id = ? ORDER BY id ASC
    `).all(id);

    return { ...customer, clients, client_count: clients.length };
  }

  app.get('/api/customers', requireAuth, (req, res) => {
    const rows = db.prepare('SELECT id FROM customers ORDER BY id DESC').all();
    res.json({ customers: rows.map(row => customerDetails(row.id)) });
  });

  app.get('/api/customers/available-clients', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT id, username, protocol, enabled, customer_id
      FROM clients ORDER BY username COLLATE NOCASE ASC
    `).all();
    res.json({ clients: rows });
  });

  app.post('/api/customers', requireAuth, (req, res) => {
    try {
      const c = validate(req.body || {});
      const result = db.prepare(`
        INSERT INTO customers
          (customer_name, telegram_id, telegram_username, phone, notes, status)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        c.customer_name, c.telegram_id, c.telegram_username,
        c.phone, c.notes, c.status
      );
      res.status(201).json({
        message: 'Customer created.',
        customer: customerDetails(Number(result.lastInsertRowid))
      });
    } catch (e) {
      const duplicate = String(e.message).includes('UNIQUE constraint failed');
      res.status(duplicate ? 409 : 400).json({
        error: duplicate ? 'This Telegram ID is already registered.' : e.message
      });
    }
  });

  app.put('/api/customers/:id', requireAuth, (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1)
        return res.status(400).json({ error: 'Invalid customer ID.' });

      const c = validate(req.body || {});
      const result = db.prepare(`
        UPDATE customers SET
          customer_name = ?, telegram_id = ?, telegram_username = ?,
          phone = ?, notes = ?, status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        c.customer_name, c.telegram_id, c.telegram_username,
        c.phone, c.notes, c.status, id
      );

      if (!result.changes)
        return res.status(404).json({ error: 'Customer not found.' });

      res.json({
        message: 'Customer updated.',
        customer: customerDetails(id)
      });
    } catch (e) {
      const duplicate = String(e.message).includes('UNIQUE constraint failed');
      res.status(duplicate ? 409 : 400).json({
        error: duplicate ? 'This Telegram ID is already registered.' : e.message
      });
    }
  });

  app.patch('/api/customers/:id/status', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const status = req.body && req.body.status;
    if (!Number.isSafeInteger(id) || id < 1 ||
        !['ACTIVE', 'INACTIVE'].includes(status)) {
      return res.status(400).json({ error: 'Invalid customer ID or status.' });
    }

    const result = db.prepare(`
      UPDATE customers SET status = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status, id);

    if (!result.changes)
      return res.status(404).json({ error: 'Customer not found.' });

    res.json({ message: 'Customer status updated.' });
  });

  app.put('/api/customers/:id/clients', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const clientIds = req.body && req.body.client_ids;

    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid customer ID.' });
    if (!Array.isArray(clientIds) ||
        clientIds.some(v => !Number.isSafeInteger(v) || v < 1) ||
        new Set(clientIds).size !== clientIds.length) {
      return res.status(400).json({ error: 'Invalid client ID list.' });
    }
    if (!db.prepare('SELECT id FROM customers WHERE id = ?').get(id))
      return res.status(404).json({ error: 'Customer not found.' });

    const findClient = db.prepare(
      'SELECT id, customer_id FROM clients WHERE id = ?'
    );
    for (const clientId of clientIds) {
      const client = findClient.get(clientId);
      if (!client)
        return res.status(404).json({ error: `Client ${clientId} not found.` });
      if (client.customer_id !== null && client.customer_id !== id) {
        return res.status(409).json({
          error: `Client ${clientId} is already attached to another customer.`
        });
      }
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE clients SET customer_id = NULL WHERE customer_id = ?')
        .run(id);
      const attach = db.prepare(
        'UPDATE clients SET customer_id = ? WHERE id = ?'
      );
      for (const clientId of clientIds) attach.run(id, clientId);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw e;
    }

    res.json({
      message: 'Customer clients updated.',
      customer: customerDetails(id)
    });
  });

  app.delete('/api/customers/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid customer ID.' });

    const customer = db.prepare(
      'SELECT id FROM customers WHERE id = ?'
    ).get(id);
    if (!customer)
      return res.status(404).json({ error: 'Customer not found.' });

    const count = db.prepare(
      'SELECT COUNT(*) AS total FROM clients WHERE customer_id = ?'
    ).get(id).total;

    if (count > 0) {
      return res.status(409).json({
        error: 'Detach all VPN clients before deleting this customer.'
      });
    }

    db.prepare('DELETE FROM customers WHERE id = ?').run(id);
    res.json({ message: 'Customer deleted.' });
  });
};
