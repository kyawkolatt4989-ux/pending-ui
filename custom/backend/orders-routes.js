'use strict';

const fs = require('fs');
const path = require('path');
const applyXrayConfig = require('./xray-apply');
const { insertClient, makeLink } = require('./client-service');
const { localDateString } = require('./client-policy');
const { decryptSecret } = require('./secret-store');

module.exports = function registerOrderRoutes(app, db, requireAuth) {
  const paymentRoot = path.resolve(process.env.PENDING_UI_DATA_DIR || path.join(__dirname, '../data'), 'storage/payments');

  const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
  if (!orderColumns.includes('currency')) {
    db.exec("ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'MMK'");
  }

  function addDays(days) {
    if (!days) return null;
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return localDateString(date);
  }

  async function notifyApprovedCustomer(order, created, protocol, expiryDate, force = false) {
    if (process.env.PENDING_UI_ALLOW_TELEGRAM !== '1') {
      return { sent: false, skipped: true, reason: 'Telegram sending is disabled.' };
    }

    try {
      const setting = key => db.prepare(
        'SELECT setting_value FROM settings WHERE setting_key=?'
      ).get(key)?.setting_value || '';

      const chatId = String(order.telegram_id || '').trim();
      const encryptedToken = setting('telegram_token');
      if (setting('telegram_enabled') !== '1' || !chatId || !encryptedToken) return { sent: false, reason: 'Telegram settings or customer chat ID missing.' };

      db.exec(`CREATE TABLE IF NOT EXISTS telegram_customer_notification_events (
        event_key TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(event_key, chat_id)
      )`);

      const eventKey = `order-approved:${order.id}`;
      if (!force && db.prepare(`SELECT 1 FROM telegram_customer_notification_events
        WHERE event_key=? AND chat_id=?`).get(eventKey, chatId))
        return { sent: false, reason: 'Already sent.' };

      const token = decryptSecret(encryptedToken);
      const base = (setting('telegram_api_server') || 'https://api.telegram.org').replace(/\/+$/, '');
      const link = created.shareLink || 'VPN Key မရရှိသေးပါ။ Panel Settings ကို စစ်ဆေးပေးပါ။';

      const message =
        '┏━━━━━━━━━━━━━━━━━━━━━━┓\n' +
        '┃   ✓ ORDER APPROVED  ┃\n' +
        '┗━━━━━━━━━━━━━━━━━━━━━━┛\n\n' +
        'သင့် VPN Order ကို အတည်ပြုပြီးပါပြီ။\n\n' +
        `Order: ${order.order_code}\n` +
        `Package: ${order.package_name}\n` +
        `Client: ${created.client.username}\n` +
        `Price: ${Number(order.price).toLocaleString('en-US')} ${order.currency || 'MMK'}\n` +
        `Protocol: ${protocol}\n` +
        `Traffic: ${order.traffic_limit_gb} GB\n` +
        `Expiry: ${expiryDate || 'မရရှိသေးပါ'}\n\n` +
        '🔑 YOUR VPN KEY\n' + link + '\n\n' +
        'VPN Account ကို My Account မှာလည်း ကြည့်ရှုနိုင်ပါတယ်။';

      const response = await fetch(`${base}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: message }),
        signal: AbortSignal.timeout(12000)
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data.ok) {
        console.error('[Telegram] Customer approval notification failed:', data.description || response.status);
        return { sent: false, reason: data.description || `HTTP ${response.status}` };
      }

      db.prepare(`INSERT OR IGNORE INTO telegram_customer_notification_events
        (event_key, chat_id) VALUES (?, ?)`).run(eventKey, chatId);
      return { sent: true };
    } catch (error) {
      console.error('[Telegram] Customer approval notification error:', error.message);
      return { sent: false, reason: error.message };
    }
  }

  app.get('/api/orders', requireAuth, (req, res) => {
    try {
      const status = String(req.query.status || '').toUpperCase();
      const allowed = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
      if (status && !allowed.includes(status))
        return res.status(400).json({ error: 'Invalid order status.' });

      const rows = db.prepare(`
        SELECT o.*,
          c.customer_name, c.telegram_id, c.telegram_username,
          p.id AS payment_id, p.mime_type AS payment_mime_type,
          p.file_size AS payment_file_size, p.status AS payment_status,
          p.caption AS payment_caption, p.created_at AS payment_created_at,
          cl.id AS linked_client_id,
          cl.username AS created_client_name
        FROM orders o
        LEFT JOIN customers c ON c.id=o.customer_id
        LEFT JOIN order_payments p ON p.id=(
          SELECT MAX(p2.id) FROM order_payments p2 WHERE p2.order_id=o.id
        )
        LEFT JOIN clients cl ON cl.id=COALESCE(o.client_id,o.renewal_client_id)
        WHERE (?='' OR o.status=?)
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT 300
      `).all(status, status);

      res.json({ orders: rows });
    } catch (error) {
      console.error('[Orders] List failed:', error.message);
      res.status(500).json({ error: 'Could not load orders.' });
    }
  });

  app.get('/api/orders/:id/payment', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid order ID.' });

    const payment = db.prepare(`
      SELECT storage_path, mime_type
      FROM order_payments
      WHERE order_id=?
      ORDER BY id DESC LIMIT 1
    `).get(id);

    if (!payment || !payment.storage_path)
      return res.status(404).json({ error: 'Payment screenshot not found.' });

    const file = path.resolve(payment.storage_path);
    if (!file.startsWith(paymentRoot + path.sep))
      return res.status(403).json({ error: 'Invalid payment file path.' });

    if (!fs.existsSync(file))
      return res.status(404).json({ error: 'Payment screenshot file is missing.' });

    const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(payment.mime_type)
      ? payment.mime_type : 'application/octet-stream';

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(file);
  });


  app.post('/api/orders/:id/approve', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid order ID.' });

    const requestedProtocol = String(req.body?.protocol || '').toUpperCase();
    let transactionOpen = false;
    let xrayApplied = false;

    try {
      db.exec('BEGIN IMMEDIATE');
      transactionOpen = true;

      const order = db.prepare(`
        SELECT o.*, c.status AS customer_status,
          c.telegram_id, c.customer_name
        FROM orders o
        JOIN customers c ON c.id=o.customer_id
        WHERE o.id=?
      `).get(id);

      if (!order) throw new Error('Order or customer not found.');
      if (order.status !== 'PENDING' || order.client_id !== null)
        throw new Error('This order has already been processed.');
      if (order.customer_status !== 'ACTIVE')
        throw new Error('Customer is inactive. Activate the customer first.');

      const isRenewal = Number(order.renewal_client_id || 0) > 0;
      let protocol;
      let expiryDate;
      let created;

      if (isRenewal) {
        const client = db.prepare(`
          SELECT * FROM clients
          WHERE id=? AND customer_id=?
        `).get(order.renewal_client_id, order.customer_id);

        if (!client) throw new Error('Renewal client not found or not linked to this customer.');
        if (!['VLESS', 'SHADOWSOCKS'].includes(client.protocol))
          throw new Error('Existing client protocol is invalid.');

        protocol = client.protocol;
        if (order.package_protocol !== 'BOTH' &&
            order.package_protocol !== protocol)
          throw new Error('Selected package protocol does not match the existing client.');

        const inbound = db.prepare(`
          SELECT * FROM inbounds
          WHERE id=? AND enabled=1 AND protocol=?
        `).get(client.inbound_id, protocol);

        if (!inbound)
          throw new Error('The existing client inbound is unavailable or disabled.');

        const today = localDateString();
        const baseDate = client.expiry_date && client.expiry_date >= today
          ? client.expiry_date : today;

        const parts = baseDate.split('-').map(Number);
        const date = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
        const days = Number(order.duration_days);

        if (!Number.isInteger(days) || days < 1 || days > 3650)
          throw new Error('Invalid renewal duration.');

        date.setDate(date.getDate() + days);
        expiryDate = localDateString(date);

        const packageTraffic = Number(order.traffic_limit_gb);
        const currentTraffic = Number(client.traffic_limit || 0);

        if (!Number.isFinite(packageTraffic) || packageTraffic < 0 ||
            !Number.isFinite(currentTraffic) || currentTraffic < 0 ||
            currentTraffic + packageTraffic > 100000)
          throw new Error('Invalid renewal traffic total. Maximum is 100000 GB.');

        // Add new package quota to the existing total.
        const traffic = currentTraffic + packageTraffic;

        const changed = db.prepare(`
          UPDATE clients
          SET enabled=1, traffic_limit=?, expiry_date=?
          WHERE id=? AND customer_id=?
        `).run(traffic, expiryDate, client.id, order.customer_id);

        if (changed.changes !== 1)
          throw new Error('Could not update the existing VPN client.');

        db.prepare(`
          INSERT OR IGNORE INTO client_usage (client_id) VALUES (?)
        `).run(client.id);

        // Preserve accumulated usage and Xray last counters.
        db.prepare(`
          UPDATE client_usage
          SET updated_at=CURRENT_TIMESTAMP
          WHERE client_id=?
        `).run(client.id);

        const updatedClient = {
          ...client,
          enabled: 1,
          traffic_limit: traffic,
          expiry_date: expiryDate
        };

        created = {
          client: updatedClient,
          shareLink: makeLink(db, updatedClient, inbound)
        };

        const update = db.prepare(`
          UPDATE orders SET
            status='APPROVED', selected_protocol=?,
            approved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
          WHERE id=? AND status='PENDING'
            AND client_id IS NULL AND renewal_client_id=?
        `).run(protocol, id, client.id);

        if (update.changes !== 1)
          throw new Error('Order state changed. Renewal cancelled.');

        db.prepare(`
          UPDATE order_payments SET
            status='APPROVED', reviewed_at=CURRENT_TIMESTAMP
          WHERE id=(SELECT MAX(id) FROM order_payments WHERE order_id=?)
        `).run(id);

        db.prepare(`
          INSERT INTO order_events (order_id, event_type, details)
          VALUES (?, 'RENEWED', ?)
        `).run(id, JSON.stringify({
          renewal_client_id: client.id,
          protocol,
          expiry_date: expiryDate,
          traffic_limit_gb: traffic
        }));

      } else {
        protocol = order.package_protocol === 'BOTH'
          ? requestedProtocol : order.package_protocol;

        if (!['VLESS', 'SHADOWSOCKS'].includes(protocol))
          throw new Error('Select a valid protocol for this order.');
        if (order.package_protocol !== 'BOTH' &&
            protocol !== order.package_protocol)
          throw new Error('Selected protocol does not match the package.');

        const inbounds = db.prepare(`
          SELECT id FROM inbounds
          WHERE enabled=1 AND protocol=?
          ORDER BY id ASC
        `).all(protocol);

        if (inbounds.length !== 1)
          throw new Error(
            inbounds.length === 0
              ? `No enabled ${protocol} inbound is available.`
              : `Multiple ${protocol} inbounds found. Configure one eligible inbound before approval.`
          );

        const days = Number(order.duration_days);
        if (!Number.isInteger(days) || days < 1 || days > 3650)
          throw new Error('Invalid package duration.');

        const traffic = Number(order.traffic_limit_gb);
        if (!Number.isFinite(traffic) || traffic < 0 || traffic > 100000)
          throw new Error('Invalid package traffic limit.');

        const date = new Date();
        date.setHours(12, 0, 0, 0);
        date.setDate(date.getDate() + days);
        expiryDate = localDateString(date);

        created = insertClient(db, {
          username: order.client_name,
          inboundId: inbounds[0].id,
          trafficLimit: traffic,
          expiryDate,
          customerId: order.customer_id
        });

        const update = db.prepare(`
          UPDATE orders SET
            status='APPROVED', selected_protocol=?, client_id=?,
            approved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
          WHERE id=? AND status='PENDING'
            AND client_id IS NULL AND renewal_client_id IS NULL
        `).run(protocol, created.client.id, id);

        if (update.changes !== 1)
          throw new Error('Order state changed. Approval cancelled.');

        db.prepare(`
          UPDATE order_payments SET
            status='APPROVED', reviewed_at=CURRENT_TIMESTAMP
          WHERE id=(SELECT MAX(id) FROM order_payments WHERE order_id=?)
        `).run(id);

        db.prepare(`
          INSERT INTO order_events (order_id, event_type, details)
          VALUES (?, 'APPROVED', ?)
        `).run(id, JSON.stringify({
          client_id: created.client.id,
          protocol,
          inbound_id: inbounds[0].id
        }));
      }

      const xrayResult = applyXrayConfig(db);
      xrayApplied = xrayResult?.success === true;

      db.exec('COMMIT');
      transactionOpen = false;

      await notifyApprovedCustomer(order, created, protocol, expiryDate);

      res.json({
        message: isRenewal
          ? (xrayApplied
            ? 'Renewal approved. Existing VPN client has been renewed.'
            : 'Renewal approved in the panel. Xray configuration is pending apply.')
          : (xrayApplied
            ? 'Order approved and VPN client created.'
            : 'Order approved in the panel. Xray configuration is pending apply.'),
        xrayApplied,
        orderId: id,
        clientId: created.client.id,
        clientName: created.client.username,
        protocol,
        expiryDate,
        renewed: isRenewal,
        shareLink: created.shareLink || ''
      });
    } catch (error) {
      if (transactionOpen) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        transactionOpen = false;

        if (xrayApplied) {
          try {
            applyXrayConfig(db);
          } catch (rollbackError) {
            console.error(
              '[CRITICAL] Xray reapply after order rollback failed:',
              rollbackError.message
            );
          }
        }
      }

      console.error('[Orders] Approval failed:', error.message);
      const status = /already been processed|state changed/.test(error.message)
        ? 409 : 400;
      res.status(status).json({ error: error.message });
    }
  });

  // Resend notification for an already-approved order; never creates another client.

  app.post('/api/orders/:id/resend-notification', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid order ID.' });

    try {
      const order = db.prepare(`
        SELECT o.*, c.telegram_id, c.customer_name,
               cl.id AS linked_client_id,
               cl.username AS linked_client_username,
               cl.protocol AS linked_client_protocol,
               cl.client_uuid AS linked_client_uuid,
               cl.client_secret AS linked_client_secret,
               cl.expiry_date AS linked_client_expiry,
               i.id AS linked_inbound_id,
               i.port AS inbound_port,
               i.settings_json AS inbound_settings_json
        FROM orders o
        JOIN customers c ON c.id=o.customer_id
        JOIN clients cl ON cl.id=COALESCE(o.client_id,o.renewal_client_id)
        JOIN inbounds i ON i.id=cl.inbound_id
        WHERE o.id=? AND o.status='APPROVED'
      `).get(id);

      if (!order)
        return res.status(404).json({ error: 'Approved order or linked VPN client not found.' });
      if (!order.telegram_id)
        return res.status(400).json({ error: 'Customer Telegram ID is missing.' });

      const client = {
        id: order.linked_client_id,
        username: order.linked_client_username,
        protocol: order.linked_client_protocol,
        client_uuid: order.linked_client_uuid,
        client_secret: order.linked_client_secret,
        expiry_date: order.linked_client_expiry
      };

      const inbound = {
        id: order.linked_inbound_id,
        port: order.inbound_port,
        settings_json: order.inbound_settings_json
      };

      const shareLink = makeLink(db, client, inbound);
      if (!shareLink)
        return res.status(400).json({ error: 'VPN Key could not be generated. Check Server Host and inbound settings.' });

      const result = await notifyApprovedCustomer(
        order, { client, shareLink }, client.protocol, client.expiry_date, true
      );

      if (!result?.sent)
        return res.status(502).json({ error: result?.reason || 'Telegram notification failed.' });

      res.json({ message: 'Telegram notification resent successfully.' });
    } catch (error) {
      console.error('[Orders] Resend notification failed:', error.message);
      res.status(500).json({ error: 'Could not resend Telegram notification.' });
    }
  });

  app.delete('/api/orders/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid order ID.' });

    try {
      db.exec('BEGIN IMMEDIATE');

      const order = db.prepare(
        'SELECT id, status, client_id, renewal_client_id FROM orders WHERE id=?'
      ).get(id);

      if (!order) throw new Error('Order not found.');

      if (!['PENDING', 'REJECTED', 'CANCELLED'].includes(order.status) ||
          order.client_id !== null) {
        throw new Error('Only pending, rejected or cancelled orders without linked clients can be deleted.');
      }

      db.prepare('DELETE FROM orders WHERE id=?').run(id);
      db.exec('COMMIT');

      res.json({ message: 'Order deleted successfully.' });
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      res.status(400).json({ error: error.message });
    }
  });

  app.post('/api/orders/:id/reject', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim().slice(0, 500);

    if (!Number.isSafeInteger(id) || id < 1)
      return res.status(400).json({ error: 'Invalid order ID.' });

    try {
      db.exec('BEGIN IMMEDIATE');

      const order = db.prepare(
        'SELECT id, status, client_id FROM orders WHERE id=?'
      ).get(id);

      if (!order) throw new Error('Order not found.');
      if (order.status !== 'PENDING' || order.client_id !== null)
        throw new Error('Only pending orders can be rejected.');

      db.prepare(`
        UPDATE orders SET status='REJECTED',
          rejected_at=CURRENT_TIMESTAMP, rejection_reason=?,
          updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='PENDING' AND client_id IS NULL
      `).run(reason, id);

      db.prepare(`
        UPDATE order_payments SET status='REJECTED',
          reviewed_at=CURRENT_TIMESTAMP, rejection_reason=?
        WHERE id=(SELECT MAX(id) FROM order_payments WHERE order_id=?)
      `).run(reason, id);

      db.prepare(`
        INSERT INTO order_events (order_id, event_type, details)
        VALUES (?, 'REJECTED', ?)
      `).run(id, JSON.stringify({ reason }));

      db.exec('COMMIT');
      res.json({ message: 'Order rejected.' });
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      res.status(400).json({ error: error.message });
    }
  });
};
