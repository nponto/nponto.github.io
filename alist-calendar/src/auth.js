import crypto from 'crypto';

const SESSION_COOKIE = 'alist_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export function getSessionCookieName() {
  return SESSION_COOKIE;
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function createSessionToken(secret) {
  const expires = Date.now() + SESSION_TTL_MS;
  const payload = `auth:${expires}`;
  const signature = sign(payload, secret);
  return `${Buffer.from(payload).toString('base64url')}.${signature}`;
}

export function verifySessionToken(token, secret) {
  if (!token || !secret) return false;
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) return false;

  let payload;
  try {
    payload = Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return false;
  }

  const expected = sign(payload, secret);
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return false;
  }

  const match = payload.match(/^auth:(\d+)$/);
  if (!match) return false;

  const expires = Number(match[1]);
  if (Number.isNaN(expires) || Date.now() > expires) return false;

  return true;
}

export function sessionCookieOptions(isProduction) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  };
}

export function requireAuth(req, res, next) {
  const secret = process.env.SESSION_SECRET;
  const token = req.cookies?.[SESSION_COOKIE];

  if (verifySessionToken(token, secret)) {
    return next();
  }

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  return res.redirect('/login');
}

export function checkPassword(candidate) {
  const expected = process.env.SHARED_PASSWORD ?? '';
  if (!expected || !candidate) return false;

  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;

  return crypto.timingSafeEqual(a, b);
}
