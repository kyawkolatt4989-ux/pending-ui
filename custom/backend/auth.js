'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const COST = 16384;
const BLOCK_SIZE = 8;
const PARALLEL = 1;

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new Error('Password must be 8 to 128 characters');
  }

  const salt = crypto.randomBytes(SALT_LENGTH);
  const derivedKey = await scrypt(password, salt, KEY_LENGTH, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLEL,
    maxmem: 64 * 1024 * 1024
  });

  return `scrypt$${COST}$${BLOCK_SIZE}$${PARALLEL}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, costText, blockText, parallelText, saltHex, keyHex] = parts;
  const cost = Number(costText);
  const blockSize = Number(blockText);
  const parallel = Number(parallelText);

  if (
    cost !== COST ||
    blockSize !== BLOCK_SIZE ||
    parallel !== PARALLEL ||
    !/^[a-f0-9]{32}$/i.test(saltHex) ||
    !/^[a-f0-9]{128}$/i.test(keyHex)
  ) return false;

  try {
    const expected = Buffer.from(keyHex, 'hex');
    const actual = await scrypt(
      password,
      Buffer.from(saltHex, 'hex'),
      KEY_LENGTH,
      { N: cost, r: blockSize, p: parallel, maxmem: 64 * 1024 * 1024 }
    );

    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

module.exports = { hashPassword, verifyPassword };
