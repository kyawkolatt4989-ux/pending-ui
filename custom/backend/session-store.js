'use strict';

const session = require('express-session');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

class SQLiteSessionStore extends session.Store {
  constructor(db) {
    super();

    if (!db || typeof db.prepare !== 'function') {
      throw new Error('A valid SQLite database connection is required.');
    }

    this.db = db;

    this.getStatement = db.prepare(
      'SELECT sess, expires_at FROM sessions WHERE sid = ?'
    );

    this.setStatement = db.prepare(`
      INSERT INTO sessions (sid, sess, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET
        sess = excluded.sess,
        expires_at = excluded.expires_at
    `);

    this.destroyStatement = db.prepare(
      'DELETE FROM sessions WHERE sid = ?'
    );

    this.cleanupStatement = db.prepare(
      'DELETE FROM sessions WHERE expires_at <= ?'
    );
  }

  get(sid, callback) {
    try {
      const row = this.getStatement.get(sid);

      if (!row || row.expires_at <= Date.now()) {
        if (row) this.destroyStatement.run(sid);
        return callback(null, null);
      }

      callback(null, JSON.parse(row.sess));
    } catch (error) {
      callback(error);
    }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const expiresAt = sess.cookie?.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + (sess.cookie?.maxAge || SESSION_TTL_MS);

      if (!Number.isFinite(expiresAt)) {
        throw new Error('Invalid session expiry.');
      }

      this.setStatement.run(sid, JSON.stringify(sess), expiresAt);
      this.cleanupStatement.run(Date.now());
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      this.destroyStatement.run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, sess, callback = () => {}) {
    this.set(sid, sess, callback);
  }

  clear(callback = () => {}) {
    try {
      this.db.prepare('DELETE FROM sessions').run();
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

module.exports = { SQLiteSessionStore, SESSION_TTL_MS };
