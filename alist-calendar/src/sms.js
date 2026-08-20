import twilio from 'twilio';
import {
  createUser,
  getUserByPhone,
  insertEvent,
  updateUserState,
} from './db.js';
import {
  finalizeParsedTicket,
  formatEventSummary,
  isParseComplete,
  parseTicketScreenshot,
} from './parser.js';
import { checkPassword } from './auth.js';

const onboardingMessages = {
  welcome: 'Private A-List calendar. Reply with the shared password to continue.',
  wrongPassword: 'Wrong password. Try again.',
  askName: 'What name should we use on the calendar? (e.g. Alex or Mike R)',
  linked: (name, calendarUrl) =>
    `You're set up as ${name}. Ticket screenshots you send are added to the shared calendar.\nCalendar: ${calendarUrl}`,
  alreadyLinked: (name) =>
    `You're already set up as ${name}. Send a ticket screenshot anytime.`,
  help: 'Send a screenshot of your AMC ticket (include the QR code).',
  duplicate: (summary) => `Already on the calendar: ${summary}`,
  added: (summary) => `Added: ${summary}`,
  parseFailed:
    "Couldn't read that screenshot. Send a full ticket screen including the QR code.",
};

function normalizePhone(phone) {
  return phone.trim();
}

function getCalendarUrl(req) {
  const configured = process.env.PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, '');

  const host = req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol;
  const basePath = (process.env.CALENDAR_PATH || '').replace(/\/$/, '');
  return `${proto}://${host}${basePath}`;
}

export function validateTwilioRequest(req) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) {
    return process.env.NODE_ENV !== 'production';
  }

  const signature = req.get('x-twilio-signature');
  if (!signature) return false;

  const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  return twilio.validateRequest(authToken, signature, url, req.body ?? {});
}

async function fetchTwilioMedia(mediaUrl) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;

  if (!accountSid || !authToken) {
    throw new Error('TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are required to fetch MMS media');
  }

  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const response = await fetch(mediaUrl, {
    headers: { Authorization: `Basic ${auth}` },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch media: ${response.status}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

function twiml(message) {
  const escaped = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escaped}</Message></Response>`;
}

async function handleLinkedUser(user, req, body, numMedia) {
  const mediaCount = Number(numMedia || 0);

  if (mediaCount > 0) {
    const mediaUrl = req.body?.MediaUrl0;
    if (!mediaUrl) {
      return twiml(onboardingMessages.parseFailed);
    }

    try {
      const imageBuffer = await fetchTwilioMedia(mediaUrl);
      const parsed = await parseTicketScreenshot(imageBuffer);
      if (!isParseComplete(parsed)) {
        return twiml(onboardingMessages.parseFailed);
      }

      const finalized = finalizeParsedTicket(user.id, parsed);
      const result = insertEvent({
        userId: user.id,
        movie: finalized.movie,
        showtime: finalized.showtime,
        showtimeIso: finalized.showtimeIso,
        theatre: finalized.theatre,
        seat: finalized.seat,
        dedupeKey: finalized.dedupeKey,
        rawText: finalized.rawText ?? finalized.ocrText,
      });

      const summary = formatEventSummary(finalized);
      if (result.duplicate) {
        return twiml(onboardingMessages.duplicate(summary));
      }

      return twiml(onboardingMessages.added(summary));
    } catch (err) {
      console.error('Ticket parse failed:', err);
      return twiml(onboardingMessages.parseFailed);
    }
  }

  const text = (body || '').trim().toLowerCase();
  if (!text || text === 'help') {
    return twiml(onboardingMessages.help);
  }

  return twiml(onboardingMessages.help);
}

export async function handleIncomingSms(req) {
  const phone = normalizePhone(req.body?.From ?? '');
  const body = (req.body?.Body ?? '').trim();
  const numMedia = req.body?.NumMedia ?? '0';

  if (!phone) {
    return twiml('Invalid sender.');
  }

  let user = getUserByPhone(phone);
  if (!user) {
    createUser(phone);
    return twiml(onboardingMessages.welcome);
  }

  if (user.state === 'linked') {
    return handleLinkedUser(user, req, body, numMedia);
  }

  if (user.state === 'awaiting_password') {
    if (!checkPassword(body)) {
      return twiml(onboardingMessages.wrongPassword);
    }

    updateUserState(phone, 'awaiting_name');
    return twiml(onboardingMessages.askName);
  }

  if (user.state === 'awaiting_name') {
    const name = body.split(/\s+/).slice(0, 3).join(' ').trim();
    if (!name || name.length < 2) {
      return twiml(onboardingMessages.askName);
    }

    updateUserState(phone, 'linked', name);
    const calendarUrl = getCalendarUrl(req);
    return twiml(onboardingMessages.linked(name, calendarUrl));
  }

  return twiml(onboardingMessages.welcome);
}

export { twiml, onboardingMessages };
