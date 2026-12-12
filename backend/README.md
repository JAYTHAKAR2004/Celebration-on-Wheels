# Celebration on Wheels (પ્રસંગ) — Backend API

Production-ready Node.js, Express, TypeScript, PostgreSQL, Prisma, Socket.IO, and Swagger backend for **Celebration on Wheels** (`પ્રસંગ`).

## Prerequisites

- **Node.js** `>= 20.0.0`
- **PostgreSQL** `>= 15` (PostgreSQL 19 is installed locally)

## Environment Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Update `DATABASE_URL` with your PostgreSQL credentials, and generate strong `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values (minimum 32 characters each).
3. Optional external integrations (gracefully disabled and transparently reported in `/api/v1/health` when omitted):
   - **Nodemailer SMTP**: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`
   - **Razorpay**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - **WhatsApp Business Cloud API**: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`
   - **Initial Admin Seed**: `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`

## Database Migrations & Seeding

```bash
# Generate Prisma Client
npm run prisma:generate

# Run migrations against PostgreSQL
npm run prisma:migrate

# Seed packages, prices, extra services, and 14-day availability slots
npm run prisma:seed
```

## Running Commands

```bash
# Development server (hot-reload)
npm run dev

# TypeScript production build
npm run build

# Start compiled production server
npm start

# Run automated Jest + Supertest suite
npm test
```

## API & Docs

- **Health Check**: `GET /api/v1/health`
- **Swagger UI**: `GET /api/docs`
- **OpenAPI JSON**: `GET /api/docs.json`
