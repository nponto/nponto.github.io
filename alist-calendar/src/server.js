import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  checkPassword,
  createSessionToken,
  getSessionCookieName,
  requireAuth,
  sessionCookieOptions,
  verifySessionToken,
} from './auth.js';
import { deleteEvent, getUserByPhone, insertEvent, listEvents } from './db.js';
import { handleIncomingSms, validateTwilioRequest } from './sms.js';
import {
  finalizeParsedTicket,
  formatEventSummary,
  isParseComplete,
  parseTicketScreenshot,
} from './parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');
const basePath = (process.env.CALENDAR_PATH || '').replace(/\/$/, '');
const isProduction = process.env.NODE_ENV === 'production';

function route(pathSuffix) {
  return `${basePath}${pathSuffix}` || pathSuffix;
}

function ensureConfig() {
  if (!process.env.SHARED_PASSWORD || process.env.SHARED_PASSWORD === 'change-me-to-a-strong-secret') {
    console.warn('Warning: set SHARED_PASSWORD in .env before deploying.');
  }
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET === 'replace-with-random-hex') {
    console.warn('Warning: set SESSION_SECRET in .env before deploying.');
  }
}

ensureConfig();

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
      },
    },
  })
);

app.use(express.urlencoded({ extended: false }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  next();
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(route(''), express.static(publicDir));

app.get(route('/'), (req, res) => {
  const token = req.cookies?.[getSessionCookieName()];
  if (verifySessionToken(token, process.env.SESSION_SECRET)) {
    return res.sendFile(path.join(publicDir, 'calendar.html'));
  }
  return res.redirect(route('/login'));
});

app.get(route('/login'), (req, res) => {
  const token = req.cookies?.[getSessionCookieName()];
  if (verifySessionToken(token, process.env.SESSION_SECRET)) {
    return res.redirect(route('/'));
  }
  return res.sendFile(path.join(publicDir, 'login.html'));
});

app.post(route('/login'), loginLimiter, (req, res) => {
  const password = req.body?.password ?? '';

  if (!checkPassword(password)) {
    return res.status(401).redirect(`${route('/login')}?error=1`);
  }

  const token = createSessionToken(process.env.SESSION_SECRET);
  res.cookie(getSessionCookieName(), token, sessionCookieOptions(isProduction));
  return res.redirect(route('/'));
});

app.post(route('/logout'), (req, res) => {
  res.clearCookie(getSessionCookieName(), { path: '/' });
  return res.redirect(route('/login'));
});

app.get(route('/api/events'), requireAuth, (_req, res) => {
  res.json({ events: listEvents() });
});

app.delete(route('/api/events/:id'), requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'Invalid id' });
  }
  deleteEvent(id);
  return res.json({ ok: true });
});

app.post(route('/webhooks/twilio'), async (req, res) => {
  if (!validateTwilioRequest(req)) {
    return res.status(403).send('Forbidden');
  }

  try {
    const xml = await handleIncomingSms(req);
    res.type('text/xml').send(xml);
  } catch (err) {
    console.error('Twilio webhook error:', err);
    res.type('text/xml').send(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Message>Something went wrong. Try again later.</Message></Response>'
    );
  }
});

if (process.env.NODE_ENV !== 'production') {
  app.post(route('/dev/sms'), async (req, res) => {
    req.body = req.body ?? {};
    const xml = await handleIncomingSms(req);
    res.type('text/xml').send(xml);
  });

  app.post(route('/dev/seed-event'), requireAuth, (req, res) => {
    let user = getUserByPhone(req.body?.phone || '+15555550100');
    if (!user) {
      return res.status(400).json({ error: 'Seed a linked user via /dev/sms first' });
    }

    const finalized = finalizeParsedTicket(user.id, {
      movie: req.body?.movie || 'Demo Movie',
      showtime: req.body?.showtime || 'Friday 7:30 PM',
      showtimeIso: new Date().toISOString(),
      theatre: req.body?.theatre || 'AMC Demo 14',
      seat: req.body?.seat || 'G12',
    });

    const result = insertEvent({
      userId: user.id,
      movie: finalized.movie,
      showtime: finalized.showtime,
      showtimeIso: finalized.showtimeIso,
      theatre: finalized.theatre,
      seat: finalized.seat,
      dedupeKey: finalized.dedupeKey,
      rawText: 'seed',
    });

    res.json({ ok: true, duplicate: result.duplicate, summary: formatEventSummary(finalized) });
  });
}

app.use((_req, res) => {
  res.status(404).send('Not found');
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`A-List calendar listening on http://localhost:${port}${basePath || ''}`);
});
