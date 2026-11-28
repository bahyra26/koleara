# KOLEARA — Peer Tutoring Marketplace for ITS Students

**KOLEARA** is a peer tutoring marketplace built for **Institut Teknologi Sepuluh Nopember (ITS)** students, starting with foundational courses (**Kalkulus 1**, **Fisika Dasar 1**, and core TPB subjects). It connects verified ITS tutors with fellow students through structured session requests, real-time chat, QRIS / Midtrans escrow checkout, multi-session packages, and admin payout reconciliation.

---

## Tech Stack

- **Frontend**: Next.js 16 (App Router, `cacheComponents: true`, Turbopack), React 19, TypeScript, Tailwind CSS 4
- **Backend & Real-Time Database**: Convex (`convex/`) — reactive queries, mutations, scheduled session/SLA jobs, file storage, and transactional emails via Resend
- **Payments & Escrow**: Static QRIS proof upload + Midtrans Core API QRIS webhook (`SHA-512` signature verification) with 0% commission pilot escrow
- **Package Manager**: `pnpm`

---

## Local Development

```bash
pnpm install
pnpm dev
```

In a second terminal, connect your Convex dev deployment:

```bash
pnpm exec convex dev
```

For local/demo testing without Resend email delivery, explicitly enable demo OTP fallback (`123456`) on your Convex dev deployment (disabled by default for security):

```bash
pnpm exec convex env set KOLEARA_ALLOW_DEMO_OTP true
```

Open [http://localhost:3000](http://localhost:3000).

---

## Environment Variables

Configure Next.js variables in `.env.local` and backend secrets via `pnpm exec convex env set <KEY> <VALUE>`:

| Variable | Scope | Description |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | Next.js + Server | Convex deployment URL (`https://<deployment>.convex.cloud`) |
| `KOLEARA_ADMIN_KEY` | Next.js + Convex | Shared admin secret (`x-admin-key` header / `/admin` console) |
| `GMAIL_USER` | Convex | Free domain-less OTP & alert sender Gmail address (e.g. `koleara.its@gmail.com`) |
| `GMAIL_APP_PASSWORD` | Convex | 16-char Google App Password for `smtp.gmail.com:465` (spaces stripped automatically) |
| `BREVO_API_KEY` + `BREVO_SENDER_EMAIL` | Convex | Optional alternative free HTTP email sender (300/day, no domain required) |
| `RESEND_API_KEY` + `RESEND_FROM_EMAIL` | Convex | Optional custom-domain sender via Resend |
| `KOLEARA_ALLOW_DEMO_OTP` | Convex | Optional (`true` / `false`, default `false`). Enables `123456` demo OTP & local fallback only for non-production demos |
| `MIDTRANS_SERVER_KEY` | Next.js + Convex | Optional Midtrans Server Key for automated QRIS generation & webhook verification |
| `MIDTRANS_IS_PRODUCTION` | Convex | `true` for production Midtrans API, `false` for sandbox |
| `KOLEARA_STATIC_QRIS_URL` | Convex | Optional custom static QRIS image URL (defaults to `/qris-koleara.svg`) |

---

## Route Map

| Route | Purpose |
|---|---|
| `/` | Landing page, course highlights, and marketplace entry points |
| `/cari` | Verified tutor search & deterministic matching (course, topic, budget, schedule, language, mode) |
| `/tutor/[id]` | Tutor profile, availability matrix, reviews, session request modal, and direct booking |
| `/login`, `/signup` | ITS student email (`10-digit NRP@student.its.ac.id`) + 6-digit OTP authentication |
| `/onboarding` | Student NRP cohort & WhatsApp setup |
| `/chat`, `/chat/[id]` | Real-time learner–tutor chat & session offers |
| `/sesi`, `/sesi/[id]` | Session lifecycle, meeting link/campus location, multi-session progress, 12h cancellation policy, disputes, and post-session reviews |
| `/pembayaran/[id]` | QRIS / Midtrans checkout, payment proof upload, and escrow status |
| `/jadi-tutor` | Tutor verification application with transcript/KHS upload |
| `/dashboard-tutor` | Tutor request inbox, availability editor, payout bank/e-wallet settings, and earnings summary |
| `/admin` | Admin operations console: tutor verification, QRIS payment approval, dispute resolution, payout batches, and pilot metrics |
| `/api-docs` | Interactive OpenAPI documentation for `/api/*` REST endpoints |

---

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
