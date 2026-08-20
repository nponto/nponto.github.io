# A-List Friends Calendar

Private shared calendar for AMC A-List tickets. Friends text ticket screenshots to a monitored SMS inbox; the app parses movie, showtime, theatre, and seat, then displays everything on a password-protected web calendar.

## How it works

### SMS onboarding (first time)

1. Friend texts your Twilio number
2. Bot asks for the shared password
3. Bot asks for their first name
4. Bot confirms setup and sends the calendar URL
5. Friend texts ticket screenshots anytime after that

### Viewing the calendar

- Open the calendar URL in a browser
- Enter the same shared password
- See everyone's upcoming showtimes

By texting a ticket screenshot, users consent to it appearing on the shared calendar.

## Quick start

```bash
cd alist-calendar
cp .env.example .env
# Edit .env — set SHARED_PASSWORD and SESSION_SECRET

npm install
npm start
```

Open `http://localhost:3000`, sign in with `SHARED_PASSWORD`.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `SHARED_PASSWORD` | Yes | Password for SMS onboarding and web login |
| `SESSION_SECRET` | Yes | Random string for signing session cookies |
| `TWILIO_AUTH_TOKEN` | Production SMS | Validates Twilio webhook signatures |
| `TWILIO_ACCOUNT_SID` | Production SMS | Fetches MMS images from Twilio |
| `PUBLIC_BASE_URL` | Recommended | Full calendar URL sent in SMS replies |
| `CALENDAR_PATH` | Optional | Secret path prefix, e.g. `/c/x7k9m2p4` |
| `OPENAI_API_KEY` | Optional | Improves screenshot parsing via vision |
| `PORT` | Optional | Default `3000` |

Generate secrets:

```bash
openssl rand -hex 32
```

## Twilio setup

1. Buy or configure a Twilio phone number with **SMS and MMS** enabled
2. Set the incoming webhook to:

   `https://your-domain.com/webhooks/twilio`

   (Include `CALENDAR_PATH` if configured, e.g. `/c/x7k9m2p4/webhooks/twilio`)

3. Set `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` in `.env`
4. Set `PUBLIC_BASE_URL` to your deployed calendar URL
5. Share privately with friends:
   - The Twilio phone number
   - The shared password
   - The calendar URL + password

## Security notes

- Calendar data is only returned after password login
- Session cookies are HttpOnly and signed
- Login attempts are rate-limited
- `noindex` headers prevent search indexing
- Use HTTPS in production
- Optional: set `CALENDAR_PATH` to a hard-to-guess path

The Twilio webhook URL is public by necessity, but it only accepts signed Twilio requests and does not expose calendar data.

## Parsing

Ticket screenshots are parsed with:

1. QR code detection
2. OCR (Tesseract)
3. Optional OpenAI vision when `OPENAI_API_KEY` is set and OCR is incomplete

For best results, text a **full ticket screen including the QR code**.

## Local development

Simulate SMS without Twilio:

```bash
# First contact
curl -X POST http://localhost:3000/dev/sms \
  -d "From=+15555550100&Body=hello"

# Password step
curl -X POST http://localhost:3000/dev/sms \
  -d "From=+15555550100&Body=your-shared-password"

# Name step
curl -X POST http://localhost:3000/dev/sms \
  -d "From=+15555550100&Body=Alex"

# Seed a demo event (after logging in via browser)
curl -X POST http://localhost:3000/dev/seed-event \
  -H "Cookie: alist_session=..." \
  -H "Content-Type: application/json" \
  -d '{"phone":"+15555550100"}'
```

## Deployment

Run on any Node-friendly host (Railway, Fly.io, Render, a VPS):

1. Set environment variables
2. Expose port `3000` (or your `PORT`)
3. Use HTTPS (most platforms provide this)
4. Point Twilio webhook to your `/webhooks/twilio` URL

Persistent storage: the SQLite database lives in `alist-calendar/data/`. Mount a volume or back up that folder.

## Project layout

```
alist-calendar/
  src/
    server.js     Express app
    sms.js        Twilio onboarding + MMS handling
    parser.js     Screenshot parsing
    auth.js       Password + session auth
    db.js         SQLite persistence
  public/         Login + calendar UI
  data/           SQLite database (created at runtime)
```

## Google Calendar alternative

This project uses a custom password-protected web calendar. You can revisit Google Calendar integration later if you prefer viewing events in the Google Calendar app.
