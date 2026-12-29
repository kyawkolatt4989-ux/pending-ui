'use strict';

const readline = require('node:readline');
const { hashPassword } = require('./auth');
const { db } = require('./database');

function ask(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function askHidden(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('A real SSH terminal is required.'));
  }

  return new Promise((resolve, reject) => {
    let value = '';
    let finished = false;

    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    process.stdout.write(question);

    function cleanup() {
      if (finished) return;
      finished = true;
      process.stdin.removeListener('keypress', onKeypress);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
    }

    function onKeypress(char, key = {}) {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        reject(new Error('Cancelled.'));
        return;
      }

      if (key.name === 'return' || key.name === 'enter') {
        cleanup();
        resolve(value);
        return;
      }

      if (key.name === 'backspace') {
        value = value.slice(0, -1);
        return;
      }

      if (char && !key.ctrl && !key.meta && char.length === 1) {
        if (value.length < 128) value += char;
      }
    }

    process.stdin.on('keypress', onKeypress);
  });
}

async function main() {
  const existing = db.prepare(
    'SELECT COUNT(*) AS total FROM admins'
  ).get();

  if (existing.total > 0) {
    throw new Error('Admin already exists. Bootstrap is disabled.');
  }

  const username = await ask('New admin username: ');

  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
    throw new Error('Username must be 3-32 letters, numbers or underscores.');
  }

  const password = await askHidden('New admin password (min 8 chars, hidden): ');
  if (password.length < 8 || password.length > 128) {
    throw new Error('ERROR: Password must be at least 8 characters (8-128 characters).');
  }
  const confirmPassword = await askHidden('Confirm password (hidden): ');

  if (password !== confirmPassword) {
    throw new Error('Passwords do not match.');
  }

  const passwordHash = await hashPassword(password);

  db.exec('BEGIN IMMEDIATE');

  try {
    const check = db.prepare(
      'SELECT COUNT(*) AS total FROM admins'
    ).get();

    if (check.total > 0) {
      throw new Error('Admin already exists. Bootstrap is disabled.');
    }

    db.prepare(
      'INSERT INTO admins (username, password_hash) VALUES (?, ?)'
    ).run(username, passwordHash);

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  console.log('Admin account created successfully.');
}

main()
  .catch(error => {
    console.error('Bootstrap failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => {
    db.close();
  });
