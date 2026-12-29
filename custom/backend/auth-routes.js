'use strict';

const express = require('express');
const { hashPassword, verifyPassword } = require('./auth');

function createAuthRouter(db, security) {
  const router = express.Router();

  const findAdmin = db.prepare(
    'SELECT id, username, password_hash FROM admins WHERE username = ?'
  );

  router.get('/csrf', security.csrfToken, (req, res) => {
    res.json({ csrfToken: res.locals.csrfToken });
  });

  router.post('/login', security.loginLimiter, security.csrfProtection, async (req, res, next) => {
    try {
      const { username, password } = req.body || {};

      if (
        typeof username !== 'string' ||
        typeof password !== 'string' ||
        username.length > 32 ||
        password.length > 256
      ) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const admin = findAdmin.get(username);
      const valid = admin
        ? await verifyPassword(password, admin.password_hash)
        : false;

      if (!valid) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      await new Promise((resolve, reject) => {
        req.session.regenerate(error => error ? reject(error) : resolve());
      });

      req.session.admin = {
        id: admin.id,
        username: admin.username
      };

      await new Promise((resolve, reject) => {
        req.session.save(error => error ? reject(error) : resolve());
      });

      res.json({
        status: 'authenticated',
        admin: { username: admin.username }
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/me', (req, res) => {
    if (!req.session?.admin) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    res.json({ admin: req.session.admin });
  });

  router.post('/logout', security.csrfProtection, (req, res, next) => {
    req.session.destroy(error => {
      if (error) return next(error);

      res.clearCookie('pending.sid', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/'
      });

      res.json({ status: 'logged_out' });
    });
  });

  return router;
}

module.exports = { createAuthRouter };
