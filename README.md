# 🩸 Blood Hero – Backend API Service

[![Node.js](https://img.shields.io/badge/Node.js-18.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express.js](https://img.shields.io/badge/Express.js-4.x-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![JWT](https://img.shields.io/badge/JWT-Authentication-black?logo=json-web-tokens&logoColor=white)](https://jwt.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

> **Secure, modular, and production-ready RESTful API engine** powering the Blood Hero donation platform. Built with Node.js, Express, MongoDB Atlas, and strict role-based access control.

- 🌐 **Live Render Production URL**: [`https://blood-donation-backend-yfb7.onrender.com`](https://blood-donation-backend-yfb7.onrender.com)
- 🩺 **Live Health Probe**: [`https://blood-donation-backend-yfb7.onrender.com/api/health`](https://blood-donation-backend-yfb7.onrender.com/api/health)

---

## 🏗️ Architecture & Security Highlights

- **Strict Donor Privacy**: Phone numbers and email coordinates are masked in public endpoints (`+91 98401 *****`). Full coordinates are disclosed only when a donor explicitly reviews and accepts a verified patient contact request in-app.
- **Ownership Validation**: Backend middleware enforces that users can only modify their own donation appointments and blood requests. Admin overrides are strictly audited.
- **HTTPS Email Delivery**: Resend API delivery for OTPs and notifications, with a local development-only OTP fallback.
- **Production Hardening**: Equipped with `helmet` HTTP security headers, CORS origin whitelisting, HTTP-only cookie JWT session handling, rate limiting on authentication routes, and centralized error handling.

---

## 📋 REST API Reference

### 🔐 Authentication (`/api/auth`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public | Register new user and dispatch 6-digit email OTP |
| `POST` | `/api/auth/verify-otp` | Public | Verify registration OTP code |
| `POST` | `/api/auth/resend-otp` | Public | Resend new 6-digit OTP code |
| `POST` | `/api/auth/login` | Public | Authenticate user with password / 2FA check |
| `POST` | `/api/auth/verify-login-otp` | Public | Verify 2FA login OTP |
| `POST` | `/api/auth/forgot-password` | Public | Request password reset email code |
| `POST` | `/api/auth/reset-password` | Public | Reset password with verified code |
| `GET` | `/api/auth/me` | Authenticated | Retrieve authenticated user profile & donor record |
| `POST` | `/api/auth/logout` | Authenticated | Clear session cookie |

---

### 🩸 Donors Directory (`/api/donors`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/donors` | Public | List verified donors (filtered by bloodGroup, city, availability) |
| `GET` | `/api/donors/:id` | Public | Retrieve public donor profile |
| `POST` | `/api/donors` | Verified User | Register user as an active blood donor |
| `PUT` | `/api/donors/profile` | Donor Owner | Update blood donor profile and last donation date |
| `PATCH`| `/api/donors/availability` | Donor Owner | Instant 1-click toggle between Available & Paused |

---

### 📅 Blood Donations Management (`/api/donations`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/donations` | Verified User | Schedule blood donation appointment |
| `GET` | `/api/donations/my` | Verified User | Retrieve current user's personal donation history |
| `GET` | `/api/donations/:id` | Owner / Admin | Retrieve specific donation record |
| `PUT` | `/api/donations/:id` | Owner / Admin | Update donation date or notes |
| `PATCH`| `/api/donations/:id/cancel`| Owner / Admin | Cancel scheduled donation appointment |
| `PATCH`| `/api/donations/:id/complete`| Admin Only | Mark donation as completed & issue certificate |

---

### 🚨 Emergency Blood Requests (`/api/blood-requests`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/blood-requests` | Verified User | Create urgent blood request & auto-notify matching donors |
| `GET` | `/api/blood-requests` | Public | Public urgent requests feed (filtered by priority & group) |
| `GET` | `/api/blood-requests/my`| Verified User | Retrieve user's submitted blood requests |
| `PUT` | `/api/blood-requests/:id`| Owner / Admin | Update patient details or urgency |
| `PATCH`| `/api/blood-requests/:id/status`| Admin | Moderate request status (Approved, Fulfilled, Rejected) |

---

### ⛺ Community Donation Camps (`/api/camps`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/camps` | Public | List upcoming donation camps |
| `POST` | `/api/camps` | Admin Only | Create new blood donation camp drive |
| `POST` | `/api/camps/:id/register`| Verified User | Register for a camp slot |
| `GET` | `/api/camps/my/registrations`| Verified User| Retrieve user's camp registration passes |

---

### 🛡️ Admin Management & CSV Exports (`/api/admin`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/dashboard` | Admin Only | Analytics, counters & blood group distribution |
| `GET` | `/api/admin/users` | Admin Only | Full user roster |
| `PATCH`| `/api/admin/users/:id/suspend`| Admin Only | Toggle user suspension |
| `PATCH`| `/api/admin/users/:id/role` | Admin Only | Promote / demote between `user` and `admin` |
| `GET` | `/api/admin/donors` | Admin Only | Full unmasked donor directory |
| `GET` | `/api/admin/export/donors` | Admin Only | Download active donors as CSV |
| `GET` | `/api/admin/export/requests` | Admin Only | Download blood requests as CSV |
| `GET` | `/api/admin/export/donations`| Admin Only | Download donation records as CSV |
| `POST`| `/api/admin/test-email` | Admin Only | Send a diagnostic email |

---

## 📧 Email Configuration

Blood Hero sends OTP verification codes, urgent blood alerts, donor contact requests, and contact inquiries through HTTPS APIs/webhooks. Render Free blocks outbound SMTP ports, so SMTP is suitable for local development only.

Supported delivery options (in priority order):
1. **Resend HTTPS API**: Set `RESEND_API_KEY` and `EMAIL_FROM="Blood Hero <no-reply@your-verified-domain.com>"`. Resend requires a domain you own and have verified. A public Gmail sender such as `you@gmail.com` is not a verified sending domain and is rejected.
2. **Google Apps Script Gmail webhook (no custom domain needed)**:
   - Open `backend/scripts/gmail-email-webhook.gs` in Google Apps Script while signed into the Gmail account that should send the mail.
   - In **Project Settings → Script properties**, set `EMAIL_WEBHOOK_SECRET` to a new random secret. Do not put it in the script source.
   - Deploy as a **Web app**, execute as your account, and allow access to anyone. The endpoint is publicly reachable, but rejects requests without the shared secret.
   - Copy the deployed `/exec` URL. In Render → backend → Environment, set `EMAIL_WEBHOOK_URL` to that URL and `EMAIL_WEBHOOK_SECRET` to the same secret, then save and deploy.
   - Messages are sent from the Google account that deployed the script. Keep the secret private and rotate it in both places if exposed. Google account and Apps Script quotas apply.
3. **Brevo HTTPS API**: Set `BREVO_API_KEY` and a sender/domain accepted by your Brevo account. Do not use a free Gmail address as a production sender; authenticate a domain for reliable delivery.
4. **Nodemailer SMTP fallback (local development)**: Set `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, and `EMAIL_PASS` in local `backend/.env`. Port `465` uses implicit TLS; port `587` requires STARTTLS. `EMAIL_SECURE` may be omitted or must match. Gmail app-password spaces are removed automatically; other SMTP passwords are preserved.

The sender identity is provider-specific: the Apps Script webhook sends as the Google account that deployed it, while Resend and Brevo use `EMAIL_FROM`. A configured API key alone does not prove that the sender is authorized. Check provider logs after sending an admin diagnostic email.

### Render production setup without a sending domain

1. Rotate any credentials that have been pasted into chats or tickets before using them again. Update each dependent service together so MongoDB and the backend remain connected.
2. In Render, set `NODE_ENV=production`, `ALLOW_DEV_EMAIL_FALLBACK=false`, and `CLIENT_URL` to the deployed frontend origin. Do not copy the local `.env` values for localhost into production.
3. Deploy `backend/scripts/gmail-email-webhook.gs` as a Google Apps Script Web App that executes as your Google account and allows access to anyone. Store a newly generated `EMAIL_WEBHOOK_SECRET` under **Project Settings → Script properties**.
4. Set the deployed `/exec` URL as `EMAIL_WEBHOOK_URL` in Render and set `EMAIL_WEBHOOK_SECRET` to the same secret. Save and deploy. The shared secret is required for every webhook request; do not put it in source code.
5. Request and verify a password-reset code on the deployed site. Confirm delivery in Gmail and check Render logs for provider status without exposing codes or credentials.

On Render Free, do not rely on `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, or `EMAIL_PASS`; outbound SMTP is blocked. SMTP settings are for local development. With the current provider order, a failed Resend or Brevo attempt falls through to the configured webhook.

### Authentication and OTP Security

- Set `JWT_SECRET` to a unique random value of at least 32 characters before starting the backend. The server refuses to start without it. Changing this value invalidates existing sessions and outstanding email codes.
- OTPs remain six digits and expire after 10 minutes. Only a keyed digest is stored, each code allows up to five verification attempts, and a new code can be requested once per minute. Public auth endpoints also have route-specific rate limits.
- Resend the code after deploying the OTP storage change because existing plaintext OTP records cannot be verified by the new digest flow.
- Add each deployed frontend origin to the comma-separated `CLIENT_URL`; production CORS no longer accepts arbitrary Vercel, Netlify, or Render subdomains.

### Development Fallback
Without valid email API settings, local development can fall back to the backend terminal. Set `ALLOW_DEV_EMAIL_FALLBACK=true` only in your local `.env` to enable that behavior and show the OTP in the local verification screen. Do not set this on Render. The guard requires both this explicit flag and `NODE_ENV=development`, so a misconfigured Render `NODE_ENV` alone cannot expose or log OTPs. Configure the API key and sender before relying on email verification.
```
✉️  [DEV EMAIL DISPATCH]
   To: user@example.com
   OTP code is omitted from logs and shown only in the local development verification screen.
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js**: v18.0.0 or higher
- **MongoDB**: MongoDB Atlas Cluster connection URI or local MongoDB instance

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/Shahid-cs22/blood-donation-backend.git
   cd blood-donation-backend
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment:**
   ```bash
   cp .env.example .env
   ```
   Fill in your configuration:
   ```env
   PORT=5000
   NODE_ENV=development
   MONGODB_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/blood_donation?retryWrites=true&w=majority
   JWT_SECRET=<random value of at least 32 characters>
   JWT_EXPIRES_IN=7d
   CLIENT_URL=http://localhost:5173
   RESEND_API_KEY=re_your_resend_api_key
   EMAIL_FROM="Blood Hero Organization" <no-reply@your-verified-domain.com>
   ```

4. **Initialize Administrator Account:**
   ```bash
   npm run db:reset
   ```

5. **Start the Server:**
   ```bash
   # Development with nodemon auto-restart
   npm run dev

   # Production mode
   npm start
   ```

6. **Run Automated Tests:**
   ```bash
   npm test
   ```

---

## 📂 Project Structure

```
backend/
├── src/
│   ├── config/             # Database connection (Mongoose Atlas client)
│   ├── controllers/        # Request handlers (auth, donor, donation, camp, etc.)
│   ├── middleware/         # auth (JWT), requireVerified, requireRole, errorHandler
│   ├── models/             # Mongoose schemas (User, Donor, Donation, BloodRequest, Camp, OTP, etc.)
│   ├── routes/             # Express router definitions
│   ├── services/           # emailService (Resend API / dev logger), matchingService
│   └── utils/              # Database seed & reset scripts
├── test/                   # Automated API and compatibility test scripts
├── .env.example            # Sanitized environment template
├── .gitignore              # Strict secrets & node_modules exclusion
├── server.js               # Express application entry point
└── package.json            # Manifest & dependencies
```

---

## 🛡️ License

This project is licensed under the [MIT License](LICENSE).

