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
