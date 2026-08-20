import crypto from 'crypto';
import sharp from 'sharp';
import jsQR from 'jsqr';
import Tesseract from 'tesseract.js';
import OpenAI from 'openai';

function normalizeWhitespace(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function parseFieldsFromText(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const joined = normalizeWhitespace(text);

  let movie = null;
  let showtime = null;
  let showtimeIso = null;
  let theatre = null;
  let seat = null;

  const seatPatterns = [
    /\b(?:seat|row)\s*[:\-]?\s*([A-Z]?\d+[A-Z]?\d*|\d+\s*[A-Z]\d*|[A-Z]\s*\d+)/i,
    /\b([A-Z]\d{1,2})\b/,
    /\brow\s*(\d+)\s*,?\s*seat\s*(\d+)/i,
  ];

  for (const pattern of seatPatterns) {
    const match = joined.match(pattern);
    if (match) {
      seat = match[2] ? `Row ${match[1]} Seat ${match[2]}` : match[1];
      break;
    }
  }

  const datePatterns = [
    /\b((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+[A-Za-z]+\s+\d{1,2},?\s+\d{4}[^\n]{0,40}?\d{1,2}:\d{2}\s*(?:AM|PM)?)/i,
    /\b([A-Za-z]+\s+\d{1,2},?\s+\d{4}\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM)?)/i,
    /\b(\d{1,2}\/\d{1,2}\/\d{2,4}[^\n]{0,20}?\d{1,2}:\d{2}\s*(?:AM|PM)?)/i,
    /\b(\d{1,2}:\d{2}\s*(?:AM|PM)\b)/i,
  ];

  for (const pattern of datePatterns) {
    const match = joined.match(pattern);
    if (match) {
      showtime = normalizeWhitespace(match[1]);
      showtimeIso = tryParseDate(showtime)?.toISOString() ?? null;
      break;
    }
  }

  const theatreMatch = joined.match(/\b(AMC[\w\s.'\-]+?)(?:\n|$|\d{1,2}:\d{2})/i);
  if (theatreMatch) {
    theatre = normalizeWhitespace(theatreMatch[1]);
  }

  const skipWords = new Set([
    'amc',
    'stubs',
    'a-list',
    'ticket',
    'adult',
    'reserved',
    'seating',
    'digital',
    'confirmation',
    'auditorium',
    'screen',
    'pm',
    'am',
  ]);

  for (const line of lines) {
    if (line.length < 3 || line.length > 80) continue;
    if (/^amc\b/i.test(line)) continue;
    if (/^\d/.test(line)) continue;
    if (/seat|row|ticket|confirmation|auditorium|screen|reserved|digital/i.test(line)) continue;
    if (/\d{1,2}:\d{2}/.test(line)) continue;
    if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(line)) continue;

    const lower = line.toLowerCase();
    if ([...skipWords].some((w) => lower === w || lower.startsWith(`${w} `))) continue;

    movie = line;
    break;
  }

  return { movie, showtime, showtimeIso, theatre, seat, rawText: text };
}

function tryParseDate(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function imageToRgbaBuffer(imageBuffer) {
  const { data, info } = await sharp(imageBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    data: new Uint8ClampedArray(data),
    width: info.width,
    height: info.height,
  };
}

async function decodeQr(imageBuffer) {
  const { data, width, height } = await imageToRgbaBuffer(imageBuffer);
  const code = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  return code?.data ?? null;
}

async function runOcr(imageBuffer) {
  const png = await sharp(imageBuffer).png().toBuffer();
  const { data } = await Tesseract.recognize(png, 'eng', {
    logger: () => {},
  });
  return data.text ?? '';
}

async function runVisionParse(imageBuffer) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const client = new OpenAI({ apiKey });
  const base64 = imageBuffer.toString('base64');

  const response = await client.chat.completions.create({
    model: 'gpt-4o-mini',
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'Extract AMC movie ticket details from screenshots. Return JSON with keys: movie, showtime, theatre, seat. Use null for unknown fields. showtime should be human-readable with date and time when possible.',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Parse this AMC A-List ticket screenshot.' },
          {
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${base64}` },
          },
        ],
      },
    ],
  });

  const content = response.choices[0]?.message?.content;
  if (!content) return null;

  try {
    const parsed = JSON.parse(content);
    return {
      movie: parsed.movie ?? null,
      showtime: parsed.showtime ?? null,
      showtimeIso: parsed.showtime ? tryParseDate(parsed.showtime)?.toISOString() ?? null : null,
      theatre: parsed.theatre ?? null,
      seat: parsed.seat ?? null,
      rawText: content,
    };
  } catch {
    return null;
  }
}

function buildDedupeKey(userId, fields) {
  const payload = [
    userId,
    (fields.movie ?? '').toLowerCase(),
    (fields.showtime ?? '').toLowerCase(),
    (fields.theatre ?? '').toLowerCase(),
    (fields.seat ?? '').toLowerCase(),
  ].join('|');

  return crypto.createHash('sha256').update(payload).digest('hex');
}

export async function parseTicketScreenshot(imageBuffer) {
  const qrPayload = await decodeQr(imageBuffer);
  const ocrText = await runOcr(imageBuffer);
  let fields = parseFieldsFromText(ocrText);

  const missingCore = !fields.movie || !fields.showtime;
  if (missingCore && process.env.OPENAI_API_KEY) {
    const vision = await runVisionParse(imageBuffer);
    if (vision) {
      fields = {
        ...fields,
        movie: vision.movie ?? fields.movie,
        showtime: vision.showtime ?? fields.showtime,
        showtimeIso: vision.showtimeIso ?? fields.showtimeIso,
        theatre: vision.theatre ?? fields.theatre,
        seat: vision.seat ?? fields.seat,
        rawText: [fields.rawText, vision.rawText].filter(Boolean).join('\n---\n'),
      };
    }
  }

  return {
    ...fields,
    qrPayload,
    ocrText,
    dedupeKey: null,
  };
}

export function finalizeParsedTicket(userId, parsed) {
  const dedupeKey = buildDedupeKey(userId, parsed);
  return { ...parsed, dedupeKey };
}

export function formatEventSummary(parsed) {
  const parts = [
    parsed.movie ?? 'Unknown movie',
    parsed.showtime ?? 'Unknown time',
    parsed.theatre ?? 'Unknown theatre',
    parsed.seat ? `Seat ${parsed.seat}` : null,
  ].filter(Boolean);

  return parts.join(' · ');
}

export function isParseComplete(parsed) {
  return Boolean(parsed.movie && parsed.showtime);
}
