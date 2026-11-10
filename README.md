# 🩸 Blood Hero – Backend API Service

[![Node.js](https://img.shields.io/badge/Node.js-18.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express.js](https://img.shields.io/badge/Express.js-4.x-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![JWT](https://img.shields.io/badge/JWT-Authentication-black?logo=json-web-tokens&logoColor=white)](https://jwt.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

> **Secure, modular, and production-ready RESTful API engine** powering the Blood Hero donation platform. Built with Node.js, Express, MongoDB Atlas, and strict role-based access control.

- 🌐 **Live Render Production URL**: [`https://blood-donation-backend-60mr.onrender.com`](https://blood-donation-backend-60mr.onrender.com)
- 🩺 **Live Health Probe**: [`https://blood-donation-backend-60mr.onrender.com/api/health`](https://blood-donation-backend-60mr.onrender.com/api/health)

---

## 🏗️ Architecture & Security Highlights

- **Strict Donor Privacy**: Phone numbers and email coordinates are masked in public endpoints (`+91 98401 *****`). Full coordinates are disclosed only when a donor explicitly reviews and accepts a verified patient contact request in-app.
- **Ownership Validation**: Backend middleware enforces that users can only modify their own donation appointments and blood requests. Admin overrides are strictly audited.
- **Dual-Mode Email Dispatcher**: Production-grade Nodemailer transporter with real SMTP (Gmail / SendGrid / AWS SES) and automatic console fallback for instant local development without SMTP credentials.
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
| `POST`| `/api/admin/test-email` | Admin Only | Test SMTP configuration & send diagnostic email |

---

## 📧 Email & Nodemailer Configuration Guide

Blood Hero uses Nodemailer for dispatching OTP verification codes, emergency blood alerts, and contact inquiries.

### How to Configure Gmail SMTP (Google App Password)
Standard Google account passwords are **not accepted** by Google SMTP. You must generate an App Password:

1. Go to your **Google Account Security Settings**: [https://myaccount.google.com/security](https://myaccount.google.com/security)
2. Ensure **2-Step Verification** is turned **ON**.
3. Go to **App Passwords**: [https://myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
4. Under *App name*, enter `Blood Hero`, and click **Create**.
5. Google will provide a 16-character code (e.g. `abcd efgh ijkl mnop`).
6. Set the variables in your local `.env` or in your **Render Environment Variables**:
   ```env
   EMAIL_SERVICE=gmail
   EMAIL_USER=your_email@gmail.com
   EMAIL_PASS=abcdefghijklmnop
   EMAIL_FROM="Blood Hero Organization" <your_email@gmail.com>
   ```
   *(Note: The server automatically strips any spaces from `EMAIL_PASS`).*

### Automated Development Fallback
If `EMAIL_USER` or `EMAIL_PASS` is not set (or during local offline development), Blood Hero will never block registration. The 6-digit OTP code is automatically logged into the terminal output:
```
✉️  [DEV EMAIL DISPATCH]
   To: user@example.com
   👉 OTP CODE: >>> 123456 <<<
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
   JWT_SECRET=your_jwt_secret_key_here
   JWT_EXPIRES_IN=7d
   CLIENT_URL=http://localhost:5173
   EMAIL_HOST=smtp.gmail.com
   EMAIL_PORT=587
   EMAIL_USER=your_email@gmail.com
   EMAIL_PASS=your_email_app_password
   EMAIL_FROM="Blood Hero Organization" <no-reply@bloodhero.org>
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
│   ├── services/           # emailService (SMTP / dev logger), matchingService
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

