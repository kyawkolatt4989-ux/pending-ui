'use strict';

const crypto = require('node:crypto');
const session = require('express-session');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const { SQLiteSessionStore, SESSION_TTL_MS } = require('./session-store');

function createSecurityMiddleware(app, db) {
  const secret = process.env.SESSION_SECRET;

  if (!secret || Buffer.byteLength(secret) < 64) {
    throw new Error('SESSION_SECRET must contain at least 64 bytes.');
  }

  const production = process.env.NODE_ENV === 'production';

  if (production && process.env.TRUST_PROXY !== '1') {
    throw new Error('TRUST_PROXY=1 must be explicitly configured behind the HTTPS reverse proxy.');
  }

  if (production) app.set('trust proxy', 1);

  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } }));

  app.use(session({
    name: 'pending.sid',
    secret,
    store: new SQLiteSessionStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: production,
      sameSite: 'strict',
      maxAge: SESSION_TTL_MS,
      path: '/'
    }
  }));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: 'Too many login attempts. Please try again later.'
    }
  });

  const csrfToken = (req, res, next) => {
    if (!req.session.csrfToken) {
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    }

    res.locals.csrfToken = req.session.csrfToken;
    next();
  };

  const csrfProtection = (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return next();
    }

    const supplied = req.get('x-csrf-token') ||
      req.body?._csrf;

    const expected = req.session?.csrfToken;

    if (
      typeof supplied !== 'string' ||
      typeof expected !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(supplied) ||
      !crypto.timingSafeEqual(
        Buffer.from(supplied, 'hex'),
        Buffer.from(expected, 'hex')
      )
    ) {
      return res.status(403).json({ error: 'Invalid CSRF token.' });
    }

    next();
  };

  return {
    loginLimiter,
    csrfToken,
    csrfProtection,
    sessionStore: app
  };
}

module.exports = { createSecurityMiddleware };
