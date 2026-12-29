'use strict';

const crypto = require('crypto');
const secretStore = require('./secret-store');
const { validExpiryDate, localDateString } = require('./client-policy');

function getHost(db) {
  return db.prepare(
    "SELECT setting_value FROM settings WHERE setting_key='server_host'"
  ).get()?.setting_value || '';
}

function makeLink(db, client, inbound) {
  const host = getHost(db);
  if (!host || !inbound) return '';

  const s = (() => {
    try { return JSON.parse(inbound.settings_json || '{}'); }
    catch { return {}; }
  })();

  if (client.protocol === 'VLESS') {
    if (s.network === 'ws') {
      const wsHost = s.wsHost || s.sni || host;
      const wsPath = s.wsPath || '/ws';
      const q = new URLSearchParams({
        type: 'ws',
        security: 'tls',
        path: wsPath,
        host: wsHost,
        sni: wsHost,
        encryption: 'none'
      });
      return `vless://${client.client_uuid}@${wsHost}:443?${q.toString()}#${encodeURIComponent(client.username)}`;
    }
    const r = s.reality || {};
    if (!client.client_uuid || !r.publicKey ||
        !r.shortIds?.[0] || !r.serverNames?.[0]) return '';

    const q = new URLSearchParams({
      encryption: 'none',
      security: 'reality',
      sni: r.serverNames[0],
      fp: 'chrome',
      pbk: r.publicKey,
      sid: r.shortIds[0],
      type: 'tcp',
      flow: 'xtls-rprx-vision'
    });

    return `vless://${client.client_uuid}@${host}:${inbound.port}?${q.toString()}#${encodeURIComponent(client.username)}`;
  }

  if (client.protocol === 'SHADOWSOCKS' && client.client_secret) {
    const method = s.method || 'aes-256-gcm';
    const password = secretStore.decryptSecret(client.client_secret);
    const userInfo = Buffer.from(`${method}:${password}`).toString('base64url');
    return `ss://${userInfo}@${host}:${inbound.port}?type=tcp#${encodeURIComponent(client.username)}`;
  }

  return '';
}

function insertClient(db, options) {
  const username = String(options.username || '').trim();
  const inboundId = Number(options.inboundId);
  const trafficLimit = Number(options.trafficLimit || 0);
  const ipLimit = Number(options.ipLimit || 0);
  const expiryDate = options.expiryDate || null;
  const customerId = options.customerId == null ? null : Number(options.customerId);

  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(username))
    throw new Error('Invalid client name.');
  if (!Number.isSafeInteger(inboundId) || inboundId < 1)
    throw new Error('Invalid inbound.');
  if (!Number.isFinite(trafficLimit) || trafficLimit < 0 || trafficLimit > 100000)
    throw new Error('Invalid traffic limit.');
  if (!validExpiryDate(expiryDate))
    throw new Error('Invalid expiry date.');
  if (expiryDate && expiryDate < localDateString())
    throw new Error('Expiry date has already passed.');

  if (customerId !== null) {
    if (!Number.isSafeInteger(customerId) || customerId < 1)
      throw new Error('Invalid customer.');
    const customer = db.prepare(
      'SELECT id, status FROM customers WHERE id=?'
    ).get(customerId);
    if (!customer || customer.status !== 'ACTIVE')
      throw new Error('Customer not found or inactive.');
  }

  const inbound = db.prepare(
    'SELECT * FROM inbounds WHERE id=? AND enabled=1'
  ).get(inboundId);

  if (!inbound) throw new Error('Inbound not found or disabled.');
  if (!['VLESS', 'SHADOWSOCKS'].includes(inbound.protocol))
    throw new Error('Unsupported inbound protocol.');

  const uuid = inbound.protocol === 'VLESS' ? crypto.randomUUID() : null;
  const clientSecret = inbound.protocol === 'SHADOWSOCKS'
    ? secretStore.encryptSecret(crypto.randomBytes(32).toString('base64url'))
    : null;

  const result = db.prepare(`
    INSERT INTO clients
      (username, protocol, enabled, traffic_limit, ip_limit, expiry_date,
       inbound_id, client_uuid, email, client_secret, customer_id)
    VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    username, inbound.protocol, trafficLimit, Number.isFinite(ipLimit) && ipLimit >= 0 ? Math.floor(ipLimit) : 0, expiryDate,
    inboundId, uuid, username, clientSecret, customerId
  );

  const clientId = Number(result.lastInsertRowid);

  db.prepare(
    'INSERT OR IGNORE INTO client_usage (client_id) VALUES (?)'
  ).run(clientId);

  const client = db.prepare(
    'SELECT * FROM clients WHERE id=?'
  ).get(clientId);

  return {
    client,
    inbound,
    shareLink: makeLink(db, client, inbound)
  };
}

module.exports = { insertClient, makeLink };
