# MeetApp

**Video meetings that take notes for you.** Start a call in one click, read live captions in your own language,
run polls and draw together on a shared whiteboard. When the call ends, AI meeting notes (summary, decisions,
action items) are ready at once. Then track every to-do, send a follow-up email, and ask questions across all
your meetings.

**Live demo:** https://meet-app-xi.vercel.app (sign up free with email or Google; payments run in Stripe test mode)

![Landing page](docs/screenshots/landing.jpg)

---

## Engineering highlights

- **Translated captions from ~92 s to ~0.6-2 s.** The first version waited on a provider that returned errors and another that hung. Live calls now go Groq-first with a 5 s timeout and one attempt per provider, and each line is translated once per language and shared by everyone.
- **Real-time whiteboard merging.** Only changed elements are sent over a LiveKit text stream and merged with Excalidraw's `reconcileElements`; a late opener asks for the drawing and anyone with the board open replies with the whole thing.
- **Data-loss bug fixed in whiteboard saving.** Closing the board or leaving the page saved an empty drawing over the real one, because Excalidraw was already gone when the save ran. Saves now use a copy of the last drawing, never an empty board, and retry on failure.
- **Live latency investigation.** Timing logs around external calls showed a join spent ~1 s on a LiveKit `listParticipants` call and ~205 ms per Redis round trip. Joining now asks LiveKit for the room size only when the meeting could actually be full, and the API-wide limiter counts in memory: join went from ~1.46 s to ~240 ms on the server. The remaining ~200 ms on rate-limited routes is the Redis region (known, open).
- **A better transcript from the recording.** While recording, the browser also saves a small audio-only copy (~11 MB an hour). After the call, Groq Whisper re-listens to it; speaker names come from the live caption said closest in time. The notes use it for the part the recording covers and live captions for the rest, so a short recording never shrinks the notes.
- **To-dos that don't double up.** Spoken commitments (including Hinglish) are pre-filtered in the browser, confirmed by the AI, and merged into the notes' action items so the same task in other words is not listed twice.
- **Translated notes that stay editable.** The AI must return every list with the same length as the original, so ticks and owners on a translated action item save against the original task.
- **Safe concurrent edits on action items.** Ticking an item sends its text with its position; if the host changed the notes meanwhile, the server answers 409 and the page reloads instead of ticking the wrong item.
- **Tested against a separate database.** 64 API tests run on their own test database and never send email; the client has its own validation tests.

---

## Screenshots

| AI meeting notes | Notes in any language |
|---|---|
| ![AI notes](docs/screenshots/notes.jpg) | ![Notes in Hindi](docs/screenshots/notes-hindi.jpg) |
| **Ask all my meetings** | **Action item tracker** |
| ![Ask all](docs/screenshots/ask-all.jpg) | ![Action items](docs/screenshots/action-items.jpg) |
| **Ask AI about a meeting** | **Dashboard** |
| ![Ask AI](docs/screenshots/ask-ai.jpg) | ![Dashboard](docs/screenshots/dashboard.jpg) |

---

## Features

**In the call**
- One-click video calls in the browser, no app or account needed for guests (LiveKit WebRTC)
- Live captions: each person picks the language they speak (English, Hindi, Gujarati, Marathi, Tamil, Telugu, …)
- Translated captions: each viewer picks the language to read in; finished sentences are translated on the device by Chrome's built-in translator when it can (free, instant, nothing leaves the device), otherwise by the server's AI (Hinglish handled too)
- Polls: the host asks a question, everyone votes, results update live; final results go into the notes
- Shared whiteboard (Excalidraw): everyone draws on one board in real time; a picture of it is kept with the notes
- AI recap: "Recap so far" with decisions, open questions and to-dos heard, refreshed every minute
- "Catch me up" for late joiners: a few bullets on what was said before they arrived
- Real-time to-dos: when you say something like "I'll send the report by Friday", the app offers to add it as a to-do
- Chat, reactions, raise hand, screen share, background blur (runs on the device)
- Host controls: "Ask to join" waiting room, lock, mute, remove
- Recording to cloud storage (Backblaze B2, uploaded straight from the browser), playback and download
- Works on phones and tablets: icon sidebar on tablets, every call button on screen and easy to tap

**After the call**
- AI notes: title, summary, key points, decisions, action items with owners and due dates, open questions
- To-dos confirmed in the call and poll results flow into the notes, without duplicates
- Notes in any language: read the notes in Hindi, Gujarati, Marathi, Tamil, Telugu, English, Spanish, French or German
- Follow-up email writer: AI drafts a thank-you with decisions and one line per person; the host edits and sends
- Notes emailed to everyone who joined; export as Markdown, Word or PDF; host can edit and regenerate
- Full transcript, chat, polls and whiteboard kept with the meeting (transcript downloadable as text or Word)
- **Ask AI**: "What did we decide about the release?" answered only from that meeting, with who said it and when
- Better transcript from the recording: Whisper re-listens after the call; the host can rebuild the notes from it

**AI across meetings**
- **Action item tracker**: every to-do from every meeting you can see, filter by open / done / assigned to me, tick to mark done
- **Ask all my meetings**: one question, answered from the most relevant meetings, with links to the ones it used
- **Search** across titles, notes, transcripts and chat of every meeting, with highlighted matches that jump to the exact line

**Scheduling**
- Schedule with calendar invites (.ics) that land in Google Calendar, Outlook and Apple Calendar
- Edit or cancel like Teams: guests get updated invites or cancellations on the same calendar event
- Recurring meetings (daily / weekly) as one calendar series with a link that always opens the current meeting
- Guests reply Yes / Maybe / No from the email; the host sees the counts
- Reminder emails 10 minutes before the start
- In-app calendar (month, week and phone agenda views) plus a personal calendar feed to subscribe to

**Teams and billing**
- Teams with owner / admin / member roles, email invites, shared meetings and notes
- Team admin settings: "Ask to join" by default, only allow certain email domains, who can record
- Free, Pro and Business plans with limits enforced by the server
- Stripe Checkout (INR, monthly or yearly); switch plan with a price preview, cancel or renew inside the app; payment history with invoices and billing emails

**Accounts and security**
- Email + password (scrypt) or Google sign-in; email confirmation before using the app
- httpOnly session cookie that expires after 24 h of inactivity (never longer than 30 days); password changes sign out other devices
- Idle sign-out in the browser after 10 minutes (never during a call)
- Zod validation on both client and server, rate limits on every endpoint (sensitive ones shared through Upstash Redis)
- Installable as an app (PWA) with an offline page

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React 19 app<br/>Vite + Tailwind]
    SR[Speech recognition<br/>live captions]
    WB[Excalidraw<br/>whiteboard]
  end
  subgraph Vercel["Vercel (one project, one address)"]
    CDN[Static files<br/>client/dist]
    API[Express API<br/>serverless function /api/*]
  end
  UI -->|pages| CDN
  UI -->|/api, session cookie| API
  UI <-->|audio / video| LK[(LiveKit Cloud<br/>WebRTC)]
  UI <-->|data messages + text streams<br/>captions, polls, whiteboard, to-dos| LK
  UI -->|recording upload<br/>signed URL| B2[(Backblaze B2)]
  API --> DB[(Postgres<br/>Neon)]
  API --> RL[(Upstash Redis<br/>rate limits)]
  API --> AI[AI providers<br/>Groq, Mistral, Gemini, OpenRouter]
  API --> MAIL[Gmail SMTP<br/>invites, notes, follow-ups, reminders]
  API <-->|checkout, portal,<br/>webhook| ST[Stripe]
  CRON[cron-job.org] -->|every 5 min| API
```

- **One Vercel project:** the React app is served as static files; the Express app runs as a single serverless function for every `/api/*` request. Same address means simple, safe cookies (SameSite=Lax) and no CORS in production.
- **Video never touches the API:** browsers talk to LiveKit directly with a short-lived token the API signs.
- **Live features ride on LiveKit too:** captions, poll updates and to-dos go over LiveKit data messages; whiteboard edits go over a text stream. The API only stores results (votes, to-dos, the saved drawing).
- **Recordings never touch the API either:** the browser uploads to B2 with a pre-signed URL, then the API checks the file exists.
- **AI with fallbacks, tuned per feature:** notes try Mistral, then Gemini, Groq and OpenRouter. Live features (translated captions, recap, to-do detection) ask Groq first with short timeouts and one try per provider, so a slow provider never stalls the call.
- **Shared AI results:** a caption line is translated once per language for everyone; the recap is shared per meeting for 45 s; translated notes are cached per notes text and language.
- **Rate limits where they matter:** sign-in, sign-up, AI, invites and emails are limited through Upstash Redis (shared by all server copies); the API-wide safety net counts in memory.
- **Background work without a server:** emails go out after the response (`waitUntil`); reminders run when an external scheduler calls a protected endpoint.
- **Billing source of truth is Stripe:** the plan is kept in sync by the webhook and by checking Stripe when the Billing page opens.

## Tech stack

| Area | Tools |
|---|---|
| Frontend | React 19, React Router, TypeScript, Vite, Tailwind CSS 4, Radix UI / shadcn, Zod, Sonner |
| Video and live data | LiveKit (client SDK, server SDK, data messages, text streams, track processors for blur) |
| Whiteboard | Excalidraw (loaded only when the board opens) |
| Backend | Node.js 22, Express 5 (MVC: routes, controllers, services, validators), Zod, Pino |
| Database | PostgreSQL (Neon in production), Prisma 7, full-text search with GIN indexes |
| Services | Stripe, Backblaze B2 (S3 API), Nodemailer (Gmail SMTP), Upstash Redis, Google Identity |
| AI | Groq, Mistral, Gemini, OpenRouter (OpenAI-compatible chat API) |
| Testing | Node test runner: 64 API tests on a separate test database, client tests, Playwright for browser checks |
| Hosting | Vercel (static + serverless functions), Neon, LiveKit Cloud |

---

## Run it locally

You need **Node.js 22+** and **PostgreSQL** installed on your computer.

1. In `server/.env` (copy `server/.env.example`), set at least:
   - `DATABASE_URL` → database `meetapp` (development) and `TEST_DATABASE_URL` → database `meetapp_test` (tests only)
   - `JWT_SECRET` (32+ characters), `CLIENT_URL=http://localhost:5173`
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (free LiveKit Cloud project)
   - optional: an AI key (`GROQ_API_KEY` / `MISTRAL_API_KEY` / `GEMINI_API_KEY` / …; Groq is used first for live features), SMTP for real emails (without it emails are printed in the server log), B2 for recordings, Stripe for payments
2. Create the tables and start the backend:
   ```bash
   cd server
   npm install
   npx prisma migrate deploy
   npm run seed:demo   # optional: a demo account with meetings, notes and a recording
   npm run dev
   ```
3. In a second terminal, start the frontend:
   ```bash
   cd client
   npm install
   npm run dev
   ```
4. Open http://localhost:5173 → **New meeting** → copy the link → open it in a second browser window to join as another person.

**Payments locally (Stripe test mode):** put your `sk_test_…` key in `STRIPE_SECRET_KEY`, run `npm run stripe:setup` in `server`
(it creates the Pro and Business products with INR prices and prints the four `STRIPE_PRICE_…` values to add). Pay with the test card
`4242 4242 4242 4242`, any future date, any CVC. No Stripe CLI needed: the app checks Stripe when you return to the Billing page.

## Useful commands

| Where | Command | What it does |
|---|---|---|
| server | `npm test` | API tests (uses `TEST_DATABASE_URL`, never the live database, never sends email) |
| server | `npm run typecheck` | TypeScript check |
| server | `npm run db:migrate` | Create a migration after editing `prisma/schema.prisma` |
| server | `npm run seed:demo` | Demo account + sample data (local database only) |
| server | `npm run stripe:setup` | Create Stripe products, prices and portal settings (test mode only) |
| server | `npm run db:deploy:prod` | Apply migrations to the live database (`PROD_DIRECT_DATABASE_URL`) |
| client | `npm run build` | Production build (also type-checks) |
| client | `npm test` | Client tests |
| client | `npm run lint` | Lint (oxlint) |

## Deploy to Vercel (app + API on one address)

`vercel.json` builds both parts: the React app is served as static files and the Express API runs as one
serverless function (`api/index.js` → `server/dist/app.js`) for every `/api/*` request.

1. **Neon** (database): create a project, copy the **pooled** and **direct** connection strings, then create the tables:
   ```bash
   cd server
   npm run db:deploy:prod   # with PROD_DIRECT_DATABASE_URL in server/.env
   ```
2. **Upstash** (shared rate limits): create a free Redis database, copy the REST URL and token.
   Pick the same region as your Vercel functions (default N. Virginia, us-east-1); every rate-limited request makes a round trip to it.
3. **Vercel**: Add New → Project → import this GitHub repo (framework: Other; settings come from `vercel.json`).
   Environment variables (Production): everything from `server/.env.example` with real values (no quotes), plus:
   - `NODE_ENV=production`, `CLIENT_URL=https://<your-app>.vercel.app`
   - `DATABASE_URL` = Neon **pooled** string, `DIRECT_DATABASE_URL` = Neon **direct** string
   - `VITE_GOOGLE_CLIENT_ID` = same as `GOOGLE_CLIENT_ID`
   - do **not** set `VITE_API_URL` (the app then calls `/api` on its own address)
4. After the first deploy, allow the live address:
   - Google Cloud → OAuth client → Authorized JavaScript origins → add `https://<your-app>.vercel.app`
   - Backblaze bucket browser rule (CORS) → add `https://<your-app>.vercel.app`
5. **Stripe** (test mode): Developers → Webhooks → add `https://<your-app>.vercel.app/api/billing/webhook` with the events
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.paid`, `invoice.payment_failed`; put its signing secret in `STRIPE_WEBHOOK_SECRET`.
6. **Reminders**: set `CRON_SECRET`, then on cron-job.org (free) call `GET https://<your-app>.vercel.app/api/cron/reminders`
   every 5 minutes with the header `Authorization: Bearer <CRON_SECRET>` (Vercel's free cron runs only once a day).

Every push to `main` deploys automatically. Run `npm run db:deploy:prod` **before** pushing a new migration.
