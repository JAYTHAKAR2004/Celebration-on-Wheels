# Celebration on Wheels

A luxury doorstep car decoration and celebration booking web application built for **Celebration on Wheels** in **Ahmedabad, Gujarat, India**.

> *Turning ordinary drives into extraordinary memories.*

---

## Features

- **Editorial Luxury Brand Experience**: Dark charcoal (`#151515`), rich black (`#0B0B0B`), warm ivory (`#F5F1E9`), and champagne gold (`#C7A56B`) design system with `Cormorant Garamond`, `Plus Jakarta Sans`, and `JetBrains Mono`.
- **Interactive Car Studio (*"Your Vision. Your Ride."*)**:
  - Switch between **Sedan** and **SUV** silhouettes.
  - Customize exterior paint finishes (Pearl White, Midnight Black, Metallic Silver, Racing Red, Royal Blue, Champagne Gold, or custom colour picker).
  - Preview occasion-specific decorations (**Birthday**, **Anniversary**, **Wedding**, **New Baby**) across three styling tiers.
- **Centralized Pricing Engine**:
  - Occasion & vehicle-specific package pricing (`Basic`/`Classic`, `Standard`/`Royal`, `Premium`/`Grand`).
  - Optional extras: Extra Balloon Bunch (`₹299`), Photographer 1 Hour (`₹1,500`), Cold-Fire Fountain (`₹799`), Custom Name/Photo Banner (`₹499`).
  - Travel rule: First **8 km** from Ahmedabad city centre free, `₹10/km` thereafter (default 5 km).
  - Surcharge rules: Weekend (`+15%`) and Wedding (`+15%`) stackable; Urgent (`<3 hrs`, `+20%`) and Late-Night (`10 PM–6 AM`, `+20%`) non-stacking with each other.
  - Automatic **30% advance** (rounded to nearest rupee) and remaining doorstep balance calculation.
- **4-Step Booking Flow, UPI QR & WhatsApp Dispatch**:
  - Validated Indian mobile number (`6–9` prefix, 10 digits), date/time, and Ahmedabad address inputs.
  - Unique `COW-XXXXXX` booking reference ID.
  - Scannable **UPI QR code** (`qrcode.react`) and mobile UPI deep link (`tirthjani622@okaxis`), plus optional UTR input.
  - Pre-formatted WhatsApp booking summary dispatched to `+91 93161 38553` (manual send in WhatsApp; confirmation occurs only after business response).
- **Notification Management System (Frontend Prototype)**:
  - **Customer Notifications**: Bell drawer in desktop & mobile navigation tracking submitted, staff-confirmed, payment-verified, reminder, rescheduled, and cancelled updates with unread count, mark-as-read, mark-all-read, delete, and WhatsApp consent.
  - **Admin Notification Center**: Passcode-gated Admin Desk (default demo passcode `COW2026`, configurable via `VITE_ADMIN_PASSCODE`) with notification bell, unread counter, category filters, browser push alerts (`Notification` API), WhatsApp booking message parser, and explicit staff verification/confirmation controls.
  - *Note*: Bookings and notifications persist locally in `localStorage`. Cross-device persistence, automated WhatsApp Business Cloud API delivery receipts, and payment gateway webhook verification require a backend server and database.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8
- **Styling & Motion**: Tailwind CSS v4, Framer Motion, Lucide React
- **QR Payments**: `qrcode.react`
- **Testing**: Vitest

---

## Getting Started

```bash
# Install dependencies
npm install

# Start development server
npm run dev

# Run unit tests
npx vitest run

# Type-check and build for production
npm run build
```

### Environment Variables (Optional)

| Variable | Description | Default |
| --- | --- | --- |
| `VITE_ADMIN_PASSCODE` | Passcode for the client-side Admin Desk modal | `COW2026` |

---

## Project Structure

```text
src/
├── components/
│   ├── studio/CarStudio.tsx          # Interactive 2D car & decoration studio
│   ├── AdminAndFeedbackModal.tsx     # Admin notification center, parser & feedback
│   ├── BookingSection.tsx            # 4-step booking flow, UPI QR & WhatsApp dispatch
│   ├── CustomerNotificationsDrawer.tsx
│   ├── FaqSection.tsx
│   ├── Footer.tsx
│   ├── GallerySection.tsx
│   ├── Hero.tsx
│   ├── HowItWorksSection.tsx
│   ├── Navbar.tsx
│   ├── OccasionsSection.tsx
│   ├── PackagesSection.tsx
│   └── TrustAndTestimonials.tsx
├── config/
│   ├── brand.ts                      # Brand identity, WhatsApp & UPI details
│   └── pricing.ts                    # Centralized packages, extras & surcharge rates
├── lib/
│   ├── booking.ts                    # Validation, UPI links & WhatsApp formatting
│   ├── notifications.ts              # Local notification store, dedupe & push alerts
│   ├── notifications.test.ts         # Notification store unit tests
│   ├── pricing.ts                    # Pricing & surcharge calculation engine
│   └── pricing.test.ts               # Pricing & validation unit tests
└── types/
    ├── booking.ts
    └── notification.ts
```

---

## Contact

- **Business**: Celebration on Wheels — Ahmedabad, Gujarat, India
- **WhatsApp**: `+91 93161 38553`
- **UPI ID**: `tirthjani622@okaxis`

