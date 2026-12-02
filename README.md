# NikZorah — Enterprise Retail, Wholesale & Reseller E-Commerce Platform

Official web platform for **NikZorah Fabrics Pakistan** (`nikzorahfabrics@gmail.com` · Official WhatsApp `03065257564`).

## Architecture Overview
- **Frontend**: React 19, TypeScript, Tailwind CSS v4 (Light/Dark Mode, English LTR & Urdu RTL), React Router.
- **Backend Server**: Express (`server.ts`) hosting Vite in development and static `dist/` in production, server-side `@google/genai` AI Concierge, Checkout Validation, WhatsApp Business Cloud API webhook/sender, TCS Courier lookup, Payment Gateway initiation, and dynamic SEO (`/sitemap.xml`, `/robots.txt`).
- **Database & Auth**: Firebase Authentication + Cloud Firestore + Firebase Storage (`firebase-applet-config.json`), protected by hardened `firestore.rules` and `firebase-blueprint.json`.

## Pending Merchant Credentials (Configure in Settings → Secrets)
The platform operates cleanly without fake data or mock credentials. Configure the following environment variables when ready to activate live external gateways:
- `GEMINI_API_KEY`: Powers the grounded NikZorah AI Shopping Concierge (`/api/ai/assistant`).
- `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: Official Meta WhatsApp Business Cloud API (`03065257564`).
- `TCS_API_KEY`, `TCS_CUSTOMER_ID`, `TCS_ACCOUNT_NUMBER`: Official TCS Courier API (manual tracking management in `/admin` works immediately).
- `JAZZCASH_MERCHANT_ID`, `JAZZCASH_PASSWORD`, `JAZZCASH_INTEGRITY_SALT`: JazzCash merchant gateway.
- `EASYPAISA_STORE_ID`, `EASYPAISA_HASH_KEY`: Easypaisa online checkout.
- `STRIPE_SECRET_KEY`: Debit / Credit Card gateway.
- `RAAST_MERCHANT_IBAN`: Raast instant bank transfer.

## Firebase Console Setup Notes
1. **Google Sign-In**: Pre-configured via Firebase provisioning.
2. **Email/Password, Phone OTP, and Facebook Sign-In**: Enable these providers in **Firebase Console → Authentication → Sign-in method** before using them in production.
3. **Super Admin Access**: Sign in via Google using `nikzorahgroupofcompanies@gmail.com` and visit `/admin` to add products, upload original NikZorah product photos & logo, manage retail orders, and configure storefront settings. Public customer support inquiries use `nikzorahfabrics@gmail.com` (zero admin privileges).

## Local & Production Commands
- `npm run dev` — Run full-stack Express + Vite dev server on port 3000.
- `npm run lint` — TypeScript verification (`tsc --noEmit`).
- `npm run build` — Build frontend bundle into `dist/`.
- `npm start` — Serve production build with `node server.ts`.
