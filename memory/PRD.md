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
