# KOLEARA: Peer Tutoring Marketplace for ITS Students

KOLEARA is a web marketplace that connects Institut Teknologi Sepuluh Nopember (ITS) students taking first-year foundational courses (`Kalkulus 1 / KM234101` and `Fisika Dasar 1 / KF234101`) with verified senior ITS peer tutors. Every account authenticates with a 10-digit NRP `@student.its.ac.id` email address, payments stay in escrow at 0% pilot commission until sessions finish, and tutor credentials are verified before a profile goes public.

Live production: `https://koleara.vercel.app`

---

## How the App Works

### 1. Student (Learner) Flow
- **ITS email OTP sign-in**: Students register or log in at `/signup` and `/login` using `NRP@student.its.ac.id` and a 6-digit OTP code sent to their inbox, then complete department, cohort year (auto-derived from NRP digits 5 and 6), and WhatsApp onboarding at `/onboarding`.
- **Explainable tutor matching**: `/cari` filters verified tutors by course, subtopic, hourly budget, weekly schedule, teaching mode (`online`, `offline`, `hybrid`), and language (`ID` / `EN`), ranking matches deterministically:
  `S = 0.35 * Topic + 0.30 * Trust + 0.20 * Budget + 0.15 * Schedule`
  where `Trust` combines the verification badge (`Verified Asdos` vs `Verified Grade >= AB`) with a Bayesian-smoothed session rating.
- **Chat first or direct slot booking**: On `/tutor/[id]`, students can message a tutor first in real time or pick an available weekly WIB slot for a **1-session** or **4-session** recurring package, attach a Pre-Session Brief, and accept the concept-learning integrity pledge (no assignment ghostwriting / joki).
- **Escrow checkout and contact unlock**: Students pay the exact session fee at `/pembayaran/[id]` (or inside the booking modal) via Static QRIS receipt upload or Midtrans QRIS. Meeting links, campus study spots, and WhatsApp numbers stay hidden until payment is verified into escrow.
- **Completion, cancellation, and disputes**: At `/sesi/[id]`, students confirm each held session and submit 1-to-5 clarity and pacing ratings. On 4-session packages, escrow remains `held` until all 4 weekly sessions finish. Cancellations follow a 12-hour pre-session refund rule, and either participant can open a dispute to freeze payout for admin review.

### 2. Peer Tutor Flow
- **Credential verification**: Senior students apply on `/jadi-tutor` by selecting courses and subtopics, setting a 60-minute rate and weekly WIB slots, uploading academic proof (transcript/KHS or teaching-assistant letter, max 5 MB), and registering a bank or e-wallet payout account.
- **Session & schedule operations**: Verified tutors use `/dashboard-tutor` to edit structured weekly availability slots, accept or decline incoming session requests, send custom session offers inside `/chat/[id]`, attach `https://` meeting links or ITS campus spots, mark held sessions done (triggering a 24-hour auto-completion timer if uncontested), and track escrow balances and disbursed payouts.

### 3. Operations Admin Flow
- **Two admin sign-in options**: Admins sign in either automatically via `/login` when their ITS email is listed in `KOLEARA_ADMIN_EMAILS`, or at `/admin` using `KOLEARA_ADMIN_KEY`.
- **Verification, escrow, and payouts**: From `/admin`, operators review pending tutor applications (uploaded transcript/KHS files are deleted from storage right after approval or rejection), verify or reject Static QRIS receipts, adjudicate disputed sessions (`refund_learner` vs `release_to_tutor`), update merchant QRIS configuration, disburse batch tutor payouts with transfer receipts, and inspect pilot metrics.

---

## Tech Stack & Architecture

- **Frontend**: Next.js 16.4 (App Router, `cacheComponents: true`, Partial Prerendering, Turbopack), React 19.3, TypeScript 5, Tailwind CSS 4.
- **Zero-flash session hydration**: `components/layout/Header.tsx` and `features/providers/KolearaProvider.tsx` pair a CSS-driven pre-hydration inline script with `useSyncExternalStore` stale-while-revalidate snapshots so authenticated reloads render the user's account state before first paint while revalidating `api.auth.getMe` against Convex in the background.
- **Backend & Real-Time Database**: Convex (`convex/`) with 15 indexed tables in `convex/schema.ts` (`users`, `sessions`, `otpChallenges`, `courses`, `tutors`, `availabilitySlots`, `tutorApplications`, `tutorPayoutAccounts`, `conversations`, `messages`, `bookings`, `payments`, `paymentConfigs`, `sessionReviews`, `payouts`), scheduled SLA jobs (`expireUnpaidBooking`, `autoCompleteTutorDoneSession`, `revokeExpiredSession`), and O(1) denormalized unread chat counters.
- **Email Delivery**: Domain-free TLS Gmail SMTP (`smtp.gmail.com:465` in `convex/gmailNode.ts`), with optional fallback support for Brevo HTTP API or Resend.
- **REST API & OpenAPI**: `/api/[...slug]` (`app/api/[...slug]/route.ts`), Midtrans `SHA-512` webhook (`app/api/midtrans/webhook/route.ts`), and interactive OpenAPI spec at `/api-docs` (`/api/openapi.json`).

---

## Security & Data Safeguards

- **Fail-closed production mode**: Demo OTP (`123456`), `actorUserId` fallback, and `resetDemoData` (`POST /api/demo/reset`) are disabled unless `KOLEARA_ALLOW_DEMO_OTP=true` is explicitly set in a non-production environment.
- **Admin brute-force protection**: Read-only Convex queries reject raw `adminKey` arguments; admin mutations and `/api/admin/*` routes enforce a 5-attempt, 10-minute lockout and exchange valid keys for hashed opaque `sessionToken` records.
- **Sharded OTP rate limiting**: `auth:createOtpChallengeInternal` enforces a 60-second per-email cooldown and an 8-shard per-minute quota to avoid Optimistic Concurrency Control (OCC) contention during exam-week login spikes.
- **Storage & privacy controls**: Uploads are capped at 5 MB with strict MIME allowlists (`JPG`, `PNG`, `WebP`, `PDF` for proofs; `SVG` allowed for admin QRIS images), indexed cross-table `storageId` reuse prevention, learner payment receipt redaction from peer tutors, and automatic credential blob deletion after tutor review.
- **Schedule & escrow guards**: 4-session packages lock all 4 weekly occurrences against double-booking, rejected QRIS proofs reschedule expiry automatically so slots never stay locked forever, and neither participant can mark or confirm a session complete before its scheduled `startAt`.

---

## Project Structure

```text
app/
  page.tsx                     # Single-screen hero landing page
  cari/                        # Verified tutor search & filter UI
  tutor/[id]/                  # Tutor profile, 4-week slot grid, booking & QRIS modals
  login/, signup/, onboarding/ # ITS email OTP auth & student profile setup
  chat/, chat/[id]/            # Real-time learner-tutor conversations & offers
  pembayaran/[id]/             # Escrow checkout & receipt upload
  sesi/, sesi/[id]/            # Session timeline, contact unlock, review, cancel, dispute
  jadi-tutor/                  # Tutor application & credential upload
  dashboard-tutor/             # Tutor request inbox, availability editor & earnings
  admin/                       # Operations console (5 tabs + pilot metrics)
  api/[...slug]/route.ts       # REST API endpoints
  api/midtrans/webhook/        # Midtrans SHA-512 webhook handler
  api/openapi.json/, api-docs/ # OpenAPI 3.0 spec & interactive viewer
components/                    # Reusable UI primitives & feature views
features/                      # Auth, tutor, chat, booking & payment hooks/providers
convex/                        # Schema, queries, mutations, scheduled jobs & SMTP action
lib/                           # Contracts, matching engine, WIB formatters & validators
tests/core.test.mts            # Automated unit, REST API, security & escrow test suite
```

---

## Local Development

Install dependencies and launch both the local Convex backend and Next.js dev server together in one terminal (`scripts/dev.mjs`):

```bash
pnpm install
pnpm dev
```

To run Next.js and Convex in separate terminals instead:

```bash
pnpm dev:convex
pnpm dev:next
```

For local development without SMTP credentials, enable the local demo OTP (`123456`) on your dev Convex deployment only:

```bash
pnpm exec convex env set KOLEARA_ALLOW_DEMO_OTP true
```

Open [http://localhost:3000](http://localhost:3000).

---

## Environment Variables

Set frontend variables in `.env.local` (or Vercel Project Settings) and backend variables in Convex (`pnpm exec convex env set <KEY> <VALUE>` or Convex Dashboard -> Settings -> Environment Variables):

| Variable | Scope | Description |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | Next.js + Server | Convex deployment URL (`https://<deployment>.convex.cloud`) |
| `KOLEARA_ADMIN_EMAILS` | Convex | Comma-separated `@student.its.ac.id` emails automatically granted admin access on OTP sign-in |
| `KOLEARA_ADMIN_KEY` | Convex (+ optional Next.js) | Strong random admin secret (`>= 32` chars) for `/admin` console and `x-admin-key` API access |
| `KOLEARA_ALLOW_DEMO_OTP` | Convex | Keep `false` (or unset) in production; set `true` only on local dev deployments to allow demo OTP `123456` |
| `GMAIL_USER` | Convex | Sender Gmail address for domain-free OTP & session emails |
| `GMAIL_APP_PASSWORD` | Convex | 16-character Google App Password for `smtp.gmail.com:465` (spaces stripped automatically) |
| `GMAIL_FROM_NAME` | Convex | Optional display name for outgoing emails (defaults to `KOLEARA ITS`) |
| `BREVO_API_KEY` + `BREVO_SENDER_EMAIL` | Convex | Optional alternative HTTP email provider |
| `RESEND_API_KEY` + `RESEND_FROM_EMAIL` | Convex | Optional custom-domain email provider via Resend |
| `MIDTRANS_SERVER_KEY` | Next.js + Convex | Optional Midtrans Server Key for dynamic Snap/QRIS and webhook verification |
| `MIDTRANS_IS_PRODUCTION` | Convex | `true` for live Midtrans API, `false` for sandbox |
| `KOLEARA_STATIC_QRIS_MERCHANT` | Convex | Optional default static QRIS merchant label (defaults to `KOLEARA ITS`) |
| `KOLEARA_STATIC_QRIS_URL` | Convex | Optional fallback static QRIS image URL (defaults to `/qris-koleara.svg`) |

---

## Route Map

| Route | Purpose |
|---|---|
| `/` | Landing page with ITS peer tutoring entry points and survey highlights |
| `/cari` | Verified tutor directory, filters, and explainable match scores |
| `/tutor/[id]` | Tutor profile, weekly availability matrix, reviews, chat modal, and direct booking |
| `/login`, `/signup` | `10-digit NRP@student.its.ac.id` + 6-digit email OTP authentication |
| `/onboarding` | Student department, cohort year, language, and WhatsApp setup |
| `/chat`, `/chat/[id]` | Real-time learner-tutor messaging and custom session offers |
| `/pembayaran/[id]` | Static QRIS / Midtrans escrow checkout and transfer proof submission |
| `/sesi`, `/sesi/[id]` | 5-step session tracker, unlocked Meet/WhatsApp contact, ratings, cancellation, and disputes |
| `/jadi-tutor` | Tutor verification form with KHS/transcript proof upload and payout details |
| `/dashboard-tutor` | Tutor request inbox, weekly slot editor, payout settings, and earnings summary |
| `/admin` | Operations console: tutor approvals, QRIS verification, disputes, QRIS config, payouts, and metrics |
| `/api-docs` | Interactive OpenAPI explorer for `/api/*` endpoints |

---

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
