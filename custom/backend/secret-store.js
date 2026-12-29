'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const KEY_FILE = process.env.PENDING_UI_KEY_FILE ||
  path.join(__dirname, '../data/encryption.key');
const XRAY_BIN = process.env.XRAY_BIN || '/usr/local/bin/xray';

function getEncryptionKey() {
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true, mode: 0o700 });

  try {
    const key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(KEY_FILE, key + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }

  fs.chmodSync(KEY_FILE, 0o600);
  const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();

  if (!/^[a-f0-9]{64}$/i.test(hex)) {
    throw new Error('Invalid Pending UI encryption key.');
  }

  return Buffer.from(hex, 'hex');
}

function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final()
  ]);

  return [
    'v1',
    iv.toString('hex'),
    cipher.getAuthTag().toString('hex'),
    encrypted.toString('hex')
  ].join(':');
}

function decryptSecret(value) {
  const parts = String(value || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format.');
  }

  const [, ivHex, tagHex, dataHex] = parts;
  if (!/^[a-f0-9]{24}$/i.test(ivHex) ||
      !/^[a-f0-9]{32}$/i.test(tagHex) ||
      !/^(?:[a-f0-9]{2})*$/i.test(dataHex)) {
    throw new Error('Invalid encrypted secret data.');
  }

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm', getEncryptionKey(), Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final()
  ]).toString('utf8');
}

function generateRealityKeys() {
  const output = execFileSync(XRAY_BIN, ['x25519'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000
  });

  const privateMatch = output.match(/^PrivateKey:\s*(\S+)/m);
  const publicMatch = output.match(/^(?:Password \(PublicKey\)|PublicKey):\s*(\S+)/m);

  if (!privateMatch || !publicMatch) {
    throw new Error('Could not parse Xray REALITY key output.');
  }

  return {
    privateKey: privateMatch[1],
    publicKey: publicMatch[1],
    encryptedPrivateKey: encryptSecret(privateMatch[1]),
    shortId: crypto.randomBytes(8).toString('hex')
  };
}

module.exports = { encryptSecret, decryptSecret, generateRealityKeys };
