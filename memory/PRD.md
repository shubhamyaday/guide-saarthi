# Saarthi — PRD
Tagline: Find your guide. Find your way.

## Original problem statement
Build Saarthi MVP: mobile-first multi-category expert marketplace (Astrology, Tarot, Numerology, Vastu, Pandit & Puja, Counselling, Companionship + admin categories). Three roles (Customer, Expert, Admin), one login, role-based routing, server-enforced RBAC. Customer onboarding with birth details (private). Admin-created experts with temp password + forced change. Expert profile & service management (5 service types, expert-set prices, draft/publish/unpublish/archive). Customer marketplace with search/filters, expert profiles, service details. Admin dashboard (summary, expert states Pending/Approved/Rejected/Suspended, create expert, reset credentials, categories, service moderation, account suspend). IST display. Keyboard-safe forms. No payments/wallet/Agora/chat yet.

## User choices
- Password recovery: customers contact support via WhatsApp/phone set by admin; admin resets the password
- Expert photos: Emergent Object Storage
- Expert access: admin sees the generated temporary password once and shares it manually
- Theme: dark only (midnight indigo + gold)

## Architecture
- Backend: FastAPI + MongoDB (server.py). JWT (30-day, token_version revocation), bcrypt, admin seeded from .env. Collections: users, customer_profiles, expert_profiles, services, categories, settings, files.
- Frontend: Expo Router. Groups: (customer) home/explore/account, (expert) dashboard/my-profile/services, (admin) overview/experts/catalog/customers; stack screens: login, register, forgot-password, change-password, expert/[id], service/[id], category/[id], service-editor/[id], admin/create-expert, admin/expert/[id], admin/support. NativeTabs on iOS 26+, otherwise JS Tabs.

## Implemented (2026-10-22)
- All of the above. Tested: 27/27 backend tests pass, plus the main frontend flows (testing iteration_1).

## Backlog
- P0 (next phases): bookings, payments/wallet, Agora calls, chat sessions, customer consent-based sharing of birth details
- P1: rate limiting on login, audit log for admin actions, expert verification document uploads (private), reviews (real only)
- P2: commission plans, promotions, admin-controlled home banners

## Phase 2 — Wallet, Razorpay, Bookings, Ledger (2026-10-22)
- backend/finance.py: integer-paise ledger (balance derived by replay; promo lots FIFO by expiry; cashback first, capped by setting), per-customer wallet lock, idempotent entries (unique idem_key)
- Razorpay: server-created orders, hosted checkout page (/api/payments/checkout/{id}?t=jwt) shown in WebView on native or a new tab on web, signature check + server-side fetch/capture, plus status reconciliation and signed, deduplicated webhooks. Admin top-up refunds go through the Razorpay refund API.
- Packs: admin CRUD/reorder, cashback, one-time offers, eligibility, per-customer/total limits enforced with atomic counters, fee/tax default or per pack
- Bookings: digital/scheduled/other; 30-min slot locks prevent double booking; status workflow; refunds to wallet; admin resolve; preliminary earnings records
- Admin Finance tab: Razorpay status, packs, fee/tax/policy settings, payments, ledger + adjustments, bookings, customers, audit log
- Tested: 24/24 phase-2 backend tests + UI flows (iteration_2). NOT tested: a successful real payment capture (keys are LIVE)
## Backlog next
- P0: Prompt 3 — Agora voice and chat sessions with per-minute billing
- P1: switch to rzp_test keys for staging; commission/Zero Commission plans; payouts

## Branding update — light theme (2026-10-22)
- theme.ts switched to Warm Ivory, Sunrise Gold, Krishna Blue, Soft Sand, Charcoal Plum and Sage Mist. Links, selected chips, tabs and toggles use blue; primary buttons use gold.
- New light logo (assets/images/logo.png; old one kept as logo-dark-legacy.png) and portrait splash (splash-full.jpg) shown while the session loads. Blue home hero banner. Checkout page restyled.
- UI tested across all roles (iteration_3). No logic changes.

## Phase 3 — Live sessions, chat, commission, Zero Commission plans (2026-10-22)
- backend/sessions.py has the session lifecycle (ringing → active → ended, plus rejected, cancelled, missed and billing_failed).
- Sessions are kept accurate on the server: ring timeout, auto-end when balance runs out, ending on disconnect via heartbeats, a funds reservation while a session is active, and idempotent billing (sess:{id}).
- The commission engine snapshots the plan active at the start of each transaction. Zero Commission plans (24/72/120/168h) are bought through the existing Razorpay payment flow; plans don't stack (a new one queues after the current expiry).
- Chat is stored on the backend with delivered/read status, client_msg_id dedupe and report/block, and only works during an active paid chat. The transport is polling, not Agora Chat.
- Agora RTC token endpoint added; credentials are empty. No native audio yet: it needs react-native-agora and a development build.
- Tested: 17/17 phase-3 backend tests plus a smoke test of the screens (iteration_4).
## Backlog
- P0: add Agora credentials and react-native-agora (dev build) for real audio, plus microphone permission flow; optionally Agora Chat SDK
- P0: Razorpay TEST keys to verify top-up and plan activation end to end
- P1: push/real-time incoming call alerts outside the dashboard (currently polling); payouts (Prompt 4)

## Phase 4 (Prompt 4 of 5) — Visibility, Promotions, Home CMS, Payouts, Admin Ops — DONE (agent-tested)
- Backend module `backend/growth.py`: promotional products (Profile Boost ₹99/7d, Top Placement ₹299/7d; admin CRUD, eligibility, inventory, deterministic first-paid scheduling, unique positions), campaigns (pending_payment/scheduled/active/completed/cancelled/refunded, snapshot of terms, activation only via verified Razorpay payment through finance PURPOSE_HANDLERS, auto-expiry by time, impressions/clicks tracking), fixed "Sponsored" label.
- Verification: private docs in object storage, admin approve/reject/request info/revoke with reason+history, badge only via approval (manual verified toggle removed; legacy badges cleared).
- Home CMS: banners (image, destination, schedule, order, publish/unpublish/archive), sections (experts/services/sponsored, sources, categories, manual picks, max, dates, active, order), preview + publish snapshot; customer /public/home uses published config.
- Organic ranking: relevance, availability, verified, profile completeness, real completed services (paid never affects organic).
- Earnings dashboard (gross, commission, refunds, other deductions, net, pending/available/requested/processing/paid, reconciliation). Clawback adjustment records for refunds after payout.
- Payouts: encrypted bank/UPI details, request with whole-transaction reservation, one open request, statuses w/ history & reasons, Paid requires transfer ref + exact amount + date, reject/failed releases, CSV export, in-app notification records (no push).
- Admin: metrics w/ IST date range, global search, support cases + reports, expert commercial view, audit on sensitive actions.
- Frontend: /growth, /verification, /earnings, /payouts, /admin/{home-screen,home-preview,promotions,verifications,verification/[id],payouts,payout/[id],support-cases,search}; overview metrics; banner carousel + dynamic sections; category Sponsored row.
- Tests: backend 99/99 (phases 1–4) serial; frontend testIDs verified (iteration_5).
- Not verified: real Razorpay payment/webhook for promotions (LIVE keys), real Agora calls/chat, push delivery of notifications.

## Phase 5 (Prompt 5 of 5) — Audit, ringing, Agora, reconciliation — agent-tested
- Agora creds configured (backend/.env AGORA_APP_ID / AGORA_APP_CERTIFICATE); rtc-token works for active voice participants.
- Voice audio: web via agora-rtc-sdk-ng (src/voice/useAgoraVoice.web.ts), native via react-native-agora (src/voice/useAgoraVoice.ts, needs dev/prod build; mic permission flow + Open Settings). app.json mic permissions added.
- Global expert IncomingRinger (src/components/IncomingRinger.tsx): looping ring sound + vibration + Accept/Decline modal for call AND chat; stops on accept/decline/customer cancel/timeout (verified in browser).
- Security: Mongo fixed-window rate limits (login 20/email/15min + 300/IP, register 30/IP/hour, change-password 10/15min).
- GET /api/admin/reconciliation + /admin/reconciliation screen: 6 ledger cross-checks, all matching on test data.
- Tests: phase5 28/28; phase3 stale "no Agora" assertions updated.
- Pending real-world validation: two-device Agora call, Razorpay sandbox payments/webhooks (keys are LIVE), push for background ringing (not built — ringing works only while app is open).

## Iteration 7 fixes (agent-tested)
- Sheet component: keyboard-safe ScrollView (tap Save with keyboard open works) — fixes Zero Commission plan save on phones.
- Live rates (per-minute call/chat) set in Services tab (PUT /api/expert/live-rates); voice/chat services are fixed-price packages (duration minutes or unlimited) started from the service page; ring the expert like live calls.
- New circular logo; login note removed; sign-up/login with email OR mobile (+91 normalisation, partial unique indexes).

## Iteration 8 — Background ringing via push (agent-tested structure; device delivery needs build)
- Emergent-managed push (backend/push.py): POST /api/register-push (auth, own user only), send_push + push_incoming fired as background task on POST /api/sessions (channel incoming-calls, sound ring.wav, action_url /session/{id}).
- Frontend: module-scope handler + Android channels in app/_layout.tsx; src/push.tsx PushManager (tap/cold-start routing, registration on login/app open, weekly settings nudge); ringing push dismissed when ringing stops.
- app.json: expo-notifications plugin (sounds ring.wav), googleServicesFile, POST_NOTIFICATIONS. EMERGENT_PUSH_KEY=placeholder (set at deploy).

## Iteration 9 — Session ratings (agent-tested 22/22)
- backend/reviews.py: customers review ended paid sessions (call/chat/package), one per session, rating 1–5 + comment; expert rating_avg/count; public reviews list (masked names); admin hide/restore with reason + audit. Rating (≥3 reviews) is an organic ranking signal.
- Frontend: review form on session receipt, Reviews tab + rating on expert profile, ★ on expert cards, /admin/reviews moderation.

## Iteration 10 — Expo SDK 58 upgrade (agent-tested)
- expo 58.0.17, RN 0.88.0, React 19.3, expo-router 58; expo-asset added; expo-doctor 20/20; strict TS API fixes; native-tabs import updated.
