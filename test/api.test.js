const test = require('node:test');
const assert = require('node:assert');
const { getCompatibleDonorGroups, isCompatible } = require('../src/services/matchingService');
const {
  isEmailApiConfigured,
  isBrevoConfigured,
  isWebhookConfigured,
  isSmtpConfigured,
  getSmtpConfig,
  createSmtpTransporter,
  verifySmtpHandshake,
  verifyEmailConfiguration,
  sendEmail,
  sendOtpEmail,
  sendUrgentBloodAlert,
  sendContactInquiryEmail,
  sendDonorAnnouncementEmail,
  resolvePublicClientUrl
} = require('../src/services/emailService');
const User = require('../src/models/User');
const Donor = require('../src/models/Donor');
const Donation = require('../src/models/Donation');
const BloodRequest = require('../src/models/BloodRequest');
const DonationCamp = require('../src/models/DonationCamp');
const CampRegistration = require('../src/models/CampRegistration');
const OTP = require('../src/models/OTP');
const Notification = require('../src/models/Notification');
const Announcement = require('../src/models/Announcement');
const { escapeRegex, buildCaseInsensitiveRegex } = require('../src/utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../src/utils/query');
const { protect, optionalProtect } = require('../src/middleware/auth');
const {
  generate6DigitOtp,
  hashOtp,
  findValidOtp,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  issueAndSendOtp,
  getAuthCookieOptions,
  OTP_EXPIRY_MS,
  register,
  verifyEmail,
  login,
  resendOtp,
  forgotPassword,
  resetPassword
} = require('../src/controllers/authController');
const { getJwtSecret, assertRequiredSecrets } = require('../src/config/security');
const { getAllowedOrigins, isOriginAllowed } = require('../src/config/cors');
const { createDonor } = require('../src/controllers/donorController');
const { updateDonorAdmin, exportCsv, updateUserRole, sendAnnouncement } = require('../src/controllers/adminController');
const { updateDonationStatus } = require('../src/controllers/donationController');
const { getAllRequests, updateRequestStatus, createRequest, retryRequestNotifications } = require('../src/controllers/bloodRequestController');
const { normalizeExactBloodGroup } = require('../src/services/bloodRequestNotificationService');
const { deleteCamp } = require('../src/controllers/campController');
const {
  calculateAge,
  normalizeEmail,
  normalizeAvailability,
  normalizeDonorGender,
  extractDonorEntries,
  normalizeDonorRecord
} = require('../src/services/donorImportService');

test('Blood Compatibility Logic - Universal Donor O-', () => {
  const compatibleForOminus = getCompatibleDonorGroups('O-');
  assert.deepStrictEqual(compatibleForOminus, ['O-'], 'O- can only receive from O-');

  assert.strictEqual(isCompatible('O-', 'AB+'), true, 'O- can donate to AB+');
  assert.strictEqual(isCompatible('O-', 'A+'), true, 'O- can donate to A+');
  assert.strictEqual(isCompatible('O-', 'A1+'), true, 'O- can donate to A1+');
  assert.strictEqual(isCompatible('O-', 'B-'), true, 'O- can donate to B-');
});

test('Blood Compatibility Logic - Universal Recipient AB+ & A1+ Support', () => {
  const compatibleForABplus = getCompatibleDonorGroups('AB+');
  assert.strictEqual(compatibleForABplus.length, 9, 'AB+ can receive from all 9 supported blood groups');
  assert.strictEqual(isCompatible('A+', 'AB+'), true);
  assert.strictEqual(isCompatible('A1+', 'AB+'), true);
  assert.strictEqual(isCompatible('A1+', 'A+'), true);
  assert.strictEqual(isCompatible('B+', 'AB+'), true);
  assert.strictEqual(isCompatible('O+', 'AB+'), true);
});

test('Blood Compatibility Logic - Incompatible Combinations', () => {
  assert.strictEqual(isCompatible('A+', 'B+'), false, 'A+ cannot donate to B+');
  assert.strictEqual(isCompatible('B+', 'A-'), false, 'B+ cannot donate to A-');
  assert.strictEqual(isCompatible('AB+', 'O+'), false, 'AB+ cannot donate to O+');
});

test('Donor Import Normalizer - Handles Firebase RTDB edge cases', () => {
  assert.strictEqual(normalizeEmail('Not Provided'), '');
  assert.strictEqual(normalizeEmail('  Moh.Shahid2004@GMAIL.com '), 'moh.shahid2004@gmail.com');
  assert.strictEqual(normalizeAvailability('available'), true);
  assert.strictEqual(normalizeAvailability('Not available'), false);
  assert.strictEqual(normalizeAvailability('unavailable'), false);
  assert.strictEqual(normalizeDonorGender('Prefer not to say'), 'Not Specified');
  assert.strictEqual(normalizeDonorGender('Female'), 'Female');

  const age = calculateAge('2008-03-16', new Date('2026-12-07T00:00:00Z'));
  assert.strictEqual(age, 18);

  const samplePayload = {
    donors: {
      '012': {
        id: '012',
        name: 'Thoufeeq Rameez',
        bloodGroup: 'A1+',
        dob: '1993-05-23',
        email: 'Not Provided',
        location: 'Eathamozhi',
        phone: '9944933816',
        status: 'available',
        addedAt: '2026-04-14T12:47:06.656Z'
      },
      '018': {
        id: '018',
        name: 'Maheenabubucker',
        bloodGroup: 'O+',
        dob: '1978-06-20',
        email: 'Not Provided',
        location: '',
        phone: '9487351688',
        status: 'available'
      }
    }
  };

  const entries = extractDonorEntries(samplePayload);
  assert.strictEqual(entries.length, 2);

  const rec12 = normalizeDonorRecord(entries[0][1], entries[0][0]);
  assert.strictEqual(rec12.valid, true);
  assert.strictEqual(rec12.data.bloodGroup, 'A1+');
  assert.strictEqual(rec12.data.email, '');
  assert.strictEqual(rec12.data.city, 'Eathamozhi');
  assert.strictEqual(rec12.data.district, 'Kanyakumari');
  assert.strictEqual(rec12.data.state, 'Tamil Nadu');
  assert.strictEqual(rec12.data.gender, 'Not Specified');

  const rec18 = normalizeDonorRecord(entries[1][1], entries[1][0]);
  assert.strictEqual(rec18.valid, true);
  assert.strictEqual(rec18.data.city, 'Kanyakumari');
});

test('Resend email API - sends with configured key and sender', async () => {
  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    fetch: global.fetch
  };

  try {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Blood Hero <no-reply@example.com>';
    let request;
    global.fetch = async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return { ok: true, status: 200, json: async () => ({ id: 'email_test_123' }) };
    };

    assert.strictEqual(isEmailApiConfigured(), true);
    const result = await sendEmail({ to: 'donor@example.com', subject: 'OTP', html: '<p>123456</p>' });

    assert.strictEqual(request.url, 'https://api.resend.com/emails');
    assert.strictEqual(request.options.headers.Authorization, 'Bearer re_test_key');
    assert.deepStrictEqual(request.body, {
      from: 'Blood Hero <no-reply@example.com>',
      to: 'donor@example.com',
      subject: 'OTP',
      html: '<p>123456</p>'
    });
    assert.deepStrictEqual(result, { success: true, delivered: true, messageId: 'email_test_123' });
  } finally {
    if (prev.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prev.RESEND_API_KEY;
    if (prev.EMAIL_FROM === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prev.EMAIL_FROM;
    global.fetch = prev.fetch;
  }
});

test('Resend email API - returns provider errors and rejects missing configuration', async () => {
  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    fetch: global.fetch
  };

  try {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Blood Hero <no-reply@example.com>';
    global.fetch = async () => ({
      ok: false,
      status: 401,
      json: async () => ({ message: 'Invalid API key' })
    });
    const providerFailure = await sendEmail({ to: 'donor@example.com', subject: 'OTP', html: '<p>123456</p>' });
    assert.deepStrictEqual(providerFailure, { success: false, delivered: false, error: 'Invalid API key' });

    delete process.env.RESEND_API_KEY;
    const missingConfig = await sendEmail({ to: 'donor@example.com', subject: 'OTP', html: '<p>123456</p>' });
    assert.strictEqual(isEmailApiConfigured(), false);
    assert.strictEqual(missingConfig.success, false);
    assert.match(missingConfig.error, /RESEND_API_KEY/);

    process.env.RESEND_API_KEY = 're_test_key';
    delete process.env.EMAIL_FROM;
    const missingSender = await sendEmail({ to: 'donor@example.com', subject: 'OTP', html: '<p>123456</p>' });
    assert.match(missingSender.error, /EMAIL_FROM/);
  } finally {
    if (prev.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prev.RESEND_API_KEY;
    if (prev.EMAIL_FROM === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prev.EMAIL_FROM;
    global.fetch = prev.fetch;
  }
});

test('Email service - falls back to SMTP when Resend fails and supports direct SMTP', async () => {
  const keys = ['RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_HOST', 'EMAIL_PORT', 'EMAIL_USER', 'EMAIL_PASS'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const prevFetch = global.fetch;

  try {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Blood Hero <no-reply@example.com>';
    process.env.EMAIL_HOST = 'smtp.example.com';
    process.env.EMAIL_PORT = '587';
    process.env.EMAIL_USER = 'sender@example.com';
    process.env.EMAIL_PASS = 'app-password';

    const configSummary = await verifyEmailConfiguration();
    assert.strictEqual(configSummary.configured, true);
    assert.strictEqual(configSummary.transport, 'resend+smtp-fallback');

    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ message: 'Domain not verified' })
    });

    const sentPayloads = [];
    const mockSmtpTransporter = {
      sendMail: async (payload) => {
        sentPayloads.push(payload);
        return { messageId: 'smtp_msg_1' };
      }
    };

    const fallbackResult = await sendEmail(
      { to: 'donor@example.com', subject: 'OTP', html: '<p>654321</p>' },
      { smtpTransporter: mockSmtpTransporter }
    );
    assert.deepStrictEqual(fallbackResult, {
      success: true,
      delivered: true,
      messageId: 'smtp_msg_1'
    });
    assert.strictEqual(sentPayloads.length, 1);
    assert.strictEqual(sentPayloads[0].to, 'donor@example.com');

    delete process.env.RESEND_API_KEY;
    assert.strictEqual(isEmailApiConfigured(), false);
    assert.strictEqual(isSmtpConfigured(), true);

    const directSmtpResult = await sendEmail(
      { to: 'patient@example.com', subject: 'Alert', html: '<p>Alert</p>' },
      { smtpTransporter: mockSmtpTransporter }
    );
    assert.deepStrictEqual(directSmtpResult, {
      success: true,
      delivered: true,
      messageId: 'smtp_msg_1'
    });
    assert.strictEqual(sentPayloads.length, 2);
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    global.fetch = prevFetch;
  }
});

test('OTP generator & auth validation rules', async () => {
  assert.strictEqual(OTP_EXPIRY_MS, 10 * 60 * 1000);
  for (let i = 0; i < 200; i += 1) {
    const code = generate6DigitOtp();
    assert.match(code, /^\d{6}$/);
    const num = Number(code);
    assert.ok(num >= 100000 && num <= 999999);
  }

  const createMockRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (payload) => {
      res.body = payload;
      return res;
    };
    return res;
  };

  const origUserFindOne = User.findOne;
  const origOtpFindOne = OTP.findOne;

  try {
    // 1. Reject invalid resend purpose before DB lookup
    const badPurposeRes = createMockRes();
    await resendOtp(
      { body: { email: 'user@example.com', purpose: 'INVALID_PURPOSE' } },
      badPurposeRes,
      (err) => { throw err; }
    );
    assert.strictEqual(badPurposeRes.statusCode, 400);

    // 2. Reject resend for suspended user
    User.findOne = async () => ({ email: 'user@example.com', isSuspended: true, isEmailVerified: false });
    const suspendedResendRes = createMockRes();
    await resendOtp(
      { body: { email: 'user@example.com', purpose: 'VERIFY_EMAIL' } },
      suspendedResendRes,
      (err) => { throw err; }
    );
    assert.strictEqual(suspendedResendRes.statusCode, 403);

    // 3. Reject VERIFY_EMAIL resend for already verified user
    User.findOne = async () => ({ email: 'user@example.com', isSuspended: false, isEmailVerified: true });
    const verifiedResendRes = createMockRes();
    await resendOtp(
      { body: { email: 'user@example.com', purpose: 'VERIFY_EMAIL' } },
      verifiedResendRes,
      (err) => { throw err; }
    );
    assert.strictEqual(verifiedResendRes.statusCode, 400);

    // 4. Block re-registration on suspended unverified account
    User.findOne = async () => ({ email: 'user@example.com', isSuspended: true, isEmailVerified: false });
    const suspendedRegRes = createMockRes();
    await register(
      {
        body: {
          name: 'Test User',
          email: 'user@example.com',
          mobileNumber: '9876543210',
          password: 'Password@123'
        }
      },
      suspendedRegRes,
      (err) => { throw err; }
    );
    assert.strictEqual(suspendedRegRes.statusCode, 403);

    // 5. Ensure verifyEmail & resetPassword apply explicit createdAt cutoff
    const otpQueries = [];
    User.findOne = async () => ({ _id: 'user_1', email: 'user@example.com', isSuspended: false });
    OTP.findOne = async (query) => {
      otpQueries.push(query);
      return null;
    };

    const verifyExpiredRes = createMockRes();
    await verifyEmail(
      { body: { email: 'USER@example.com', otp: '123456' } },
      verifyExpiredRes,
      (err) => { throw err; }
    );
    assert.strictEqual(verifyExpiredRes.statusCode, 400);

    const resetExpiredRes = createMockRes();
    await resetPassword(
      { body: { email: 'USER@example.com', otp: '123456', newPassword: 'NewPassword123' } },
      resetExpiredRes,
      (err) => { throw err; }
    );
    assert.strictEqual(resetExpiredRes.statusCode, 400);

    assert.strictEqual(otpQueries.length, 2);
    for (const q of otpQueries) {
      assert.strictEqual(q.email, 'user@example.com');
      assert.ok(q.createdAt && q.createdAt.$gte instanceof Date);
    }
  } finally {
    User.findOne = origUserFindOne;
    OTP.findOne = origOtpFindOne;
  }
});

test('Email service - supports Brevo HTTPS API and Apps Script webhook fallback chain', async () => {
  const keys = [
    'RESEND_API_KEY',
    'BREVO_API_KEY',
    'EMAIL_WEBHOOK_URL',
    'EMAIL_WEBHOOK_SECRET',
    'EMAIL_FROM',
    'EMAIL_HOST',
    'EMAIL_USER',
    'EMAIL_PASS'
  ];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const prevFetch = global.fetch;

  try {
    for (const k of keys) delete process.env[k];

    // 1. Brevo direct delivery
    process.env.BREVO_API_KEY = 'xkeysib-test';
    process.env.EMAIL_FROM = '"Blood Hero, Nagercoil" <moh.shahid2004@gmail.com>';
    assert.strictEqual(isBrevoConfigured(), true);
    assert.strictEqual(isWebhookConfigured(), false);

    let brevoReq = null;
    global.fetch = async (url, options) => {
      brevoReq = { url, options, body: JSON.parse(options.body) };
      return { ok: true, status: 201, json: async () => ({ messageId: '<brevo-1>' }) };
    };

    const brevoRes = await sendEmail({
      to: 'donor@example.com',
      subject: 'Password Reset Code',
      html: '<p>654321</p>'
    });
    assert.deepStrictEqual(brevoRes, {
      success: true,
      delivered: true,
      messageId: '<brevo-1>'
    });
    assert.strictEqual(brevoReq.url, 'https://api.brevo.com/v3/smtp/email');
    assert.strictEqual(brevoReq.options.headers['api-key'], 'xkeysib-test');
    assert.deepStrictEqual(brevoReq.body.sender, {
      name: 'Blood Hero, Nagercoil',
      email: 'moh.shahid2004@gmail.com'
    });

    // 2. Resend + Brevo fails -> Webhook succeeds
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/demo/exec';
    process.env.EMAIL_WEBHOOK_SECRET = 'sec_123';

    const configInfo = await verifyEmailConfiguration();
    assert.strictEqual(configInfo.configured, true);
    assert.strictEqual(configInfo.transport, 'resend+brevo+webhook');

    const calledUrls = [];
    global.fetch = async (url, options) => {
      calledUrls.push(url);
      if (url.includes('resend.com')) {
        return { ok: false, status: 403, json: async () => ({ message: 'Domain not verified' }) };
      }
      if (url.includes('brevo.com')) {
        return { ok: false, status: 401, json: async () => ({ message: 'Invalid Brevo key' }) };
      }
      const webhookPayload = JSON.parse(options.body);
      assert.strictEqual(webhookPayload.secret, 'sec_123');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, messageId: 'gas_1' })
      };
    };

    const fallbackRes = await sendEmail({
      to: 'donor@example.com',
      subject: 'OTP',
      html: '<p>112233</p>'
    });
    assert.deepStrictEqual(fallbackRes, {
      success: true,
      delivered: true,
      messageId: 'gas_1'
    });
    assert.strictEqual(calledUrls.length, 3);

    // 3. Webhook JSON { ok: false } reports failure cleanly
    delete process.env.RESEND_API_KEY;
    delete process.env.BREVO_API_KEY;
    global.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: false, error: 'Unauthorized' })
    });
    const webhookErr = await sendEmail({
      to: 'donor@example.com',
      subject: 'OTP',
      html: '<p>112233</p>'
    });
    assert.deepStrictEqual(webhookErr, {
      success: false,
      delivered: false,
      error: 'Unauthorized'
    });
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    global.fetch = prevFetch;
  }
});

test('Auth forgotPassword & resetPassword - resolves Donor email and auto-verifies user on reset', async () => {
  const createMockRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (payload) => {
      res.body = payload;
      return res;
    };
    return res;
  };

  const orig = {
    userFindOne: User.findOne,
    userFindById: User.findById,
    userCreate: User.create,
    donorFindOne: Donor.findOne,
    otpFindOne: OTP.findOne,
    otpDeleteMany: OTP.deleteMany,
    otpDeleteOne: OTP.deleteOne,
    otpCreate: OTP.create,
    fetch: global.fetch
  };
  const prevEnv = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    EMAIL_WEBHOOK_URL: process.env.EMAIL_WEBHOOK_URL,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_HOST: process.env.EMAIL_HOST,
    EMAIL_USER: process.env.EMAIL_USER,
    EMAIL_PASS: process.env.EMAIL_PASS,
    JWT_SECRET: process.env.JWT_SECRET
  };

  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_WEBHOOK_URL;
    delete process.env.EMAIL_HOST;
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;
    process.env.BREVO_API_KEY = 'xkeysib-donor-test';
    process.env.EMAIL_FROM = '"Blood Hero" <sender@example.com>';
    process.env.JWT_SECRET = 'a-secure-test-secret-that-is-longer-than-32-chars';

    const sentRecipients = [];
    global.fetch = async (_url, options) => {
      const payload = JSON.parse(options.body);
      sentRecipients.push(payload.to?.[0]?.email);
      return { ok: true, status: 201, json: async () => ({ messageId: 'brevo-donor-otp' }) };
    };

    const createdOtps = [];
    let storedOtp = null;
    let linkedSaved = false;
    User.findOne = async () => null;
    Donor.findOne = async ({ email }) => {
      if (email !== 'donor-only@example.com') return null;
      return {
        name: 'Directory Donor',
        mobileNumber: '9876543210',
        dateOfBirth: new Date('1998-01-01'),
        gender: 'Not Specified',
        district: 'Kanyakumari',
        city: 'Nagercoil',
        userId: null,
        save: async () => { linkedSaved = true; }
      };
    };
    User.create = async (doc) => ({ _id: 'new_user_1', ...doc, isSuspended: false });
    OTP.deleteMany = async () => ({ deletedCount: 0 });
    OTP.create = async (doc) => {
      createdOtps.push(doc);
      storedOtp = { _id: `otp_${createdOtps.length}`, ...doc, attempts: 0, sentAt: new Date() };
      return doc;
    };
    OTP.findOne = async () => storedOtp;
    OTP.deleteOne = async () => { storedOtp = null; return { deletedCount: 1 }; };

    const forgotRes = createMockRes();
    await forgotPassword(
      { body: { email: 'Donor-Only@example.com' } },
      forgotRes,
      (err) => { throw err; }
    );
    assert.strictEqual(forgotRes.statusCode, 200);
    assert.strictEqual(forgotRes.body.emailDelivered, true);
    assert.strictEqual(linkedSaved, true);
    assert.strictEqual(createdOtps.length, 1);
    assert.strictEqual(createdOtps[0].email, 'donor-only@example.com');
    assert.strictEqual(createdOtps[0].purpose, 'RESET_PASSWORD');
    assert.match(createdOtps[0].otp, /^[a-f0-9]{64}$/);
    assert.notStrictEqual(createdOtps[0].otp, '123456');
    assert.deepStrictEqual(sentRecipients, ['donor-only@example.com']);

    // Verify resetPassword sets isEmailVerified = true for previously unverified users
    let userSaved = false;
    const unverifiedUser = {
      _id: 'user_unverified',
      email: 'unverified@example.com',
      isEmailVerified: false,
      isSuspended: false,
      password: 'oldPassword',
      save: async () => { userSaved = true; }
    };
    User.findOne = async () => unverifiedUser;
    storedOtp = {
      _id: 'otp_reset',
      email: 'unverified@example.com',
      otp: hashOtp('unverified@example.com', 'RESET_PASSWORD', '123456'),
      purpose: 'RESET_PASSWORD',
      attempts: 0
    };

    const resetRes = createMockRes();
    await resetPassword(
      { body: { email: 'unverified@example.com', otp: '123456', newPassword: 'NewPassword@1' } },
      resetRes,
      (err) => { throw err; }
    );
    assert.strictEqual(resetRes.statusCode, 200);
    assert.strictEqual(userSaved, true);
    assert.strictEqual(unverifiedUser.isEmailVerified, true);
    assert.strictEqual(unverifiedUser.password, 'NewPassword@1');
  } finally {
    User.findOne = orig.userFindOne;
    User.findById = orig.userFindById;
    User.create = orig.userCreate;
    Donor.findOne = orig.donorFindOne;
    OTP.findOne = orig.otpFindOne;
    OTP.deleteMany = orig.otpDeleteMany;
    OTP.deleteOne = orig.otpDeleteOne;
    OTP.create = orig.otpCreate;
    global.fetch = orig.fetch;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Donor registration & Admin email sync validation rules', async () => {
  const createMockRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (payload) => {
      res.body = payload;
      return res;
    };
    return res;
  };

  const orig = {
    donorFindOne: Donor.findOne,
    donorFindById: Donor.findById,
    donorCreate: Donor.create,
    userFindOne: User.findOne,
    userFindByIdAndUpdate: User.findByIdAndUpdate
  };

  try {
    // 1. Reject donor age > 65 cleanly
    Donor.findOne = async () => null;
    const oldDonorRes = createMockRes();
    await createDonor(
      {
        user: { _id: 'u1', name: 'Senior', email: 'senior@example.com', mobileNumber: '9999999999' },
        body: { bloodGroup: 'O+', dateOfBirth: '1945-01-01', district: 'Kanyakumari', city: 'Nagercoil' }
      },
      oldDonorRes,
      (err) => { throw err; }
    );
    assert.strictEqual(oldDonorRes.statusCode, 400);
    assert.match(oldDonorRes.body.message, /18 and 65/);

    // 2. Claim existing unlinked directory donor matching req.user.email
    let createCalled = false;
    const unlinkedDoc = {
      _id: 'donor_dir_1',
      email: 'dir@example.com',
      userId: null,
      save: async function () { return this; }
    };
    Donor.findOne = async (query) => (query.userId === null ? unlinkedDoc : null);
    Donor.create = async () => {
      createCalled = true;
      return {};
    };
    const claimRes = createMockRes();
    await createDonor(
      {
        user: { _id: 'u2', name: 'Dir User', email: 'dir@example.com', mobileNumber: '9876543210' },
        body: { bloodGroup: 'B+', dateOfBirth: '1998-06-15', district: 'Kanyakumari', city: 'Nagercoil' }
      },
      claimRes,
      (err) => { throw err; }
    );
    assert.strictEqual(claimRes.statusCode, 201);
    assert.strictEqual(createCalled, false);
    assert.strictEqual(unlinkedDoc.userId, 'u2');
    assert.strictEqual(unlinkedDoc.bloodGroup, 'B+');

    // 3. Admin email update syncs linked User.email when unused
    const syncedUpdates = [];
    const adminDonorDoc = {
      _id: 'donor_linked',
      userId: 'u_linked',
      email: 'old@example.com',
      save: async function () { return this; }
    };
    Donor.findById = async () => adminDonorDoc;
    User.findOne = async () => null;
    User.findByIdAndUpdate = async (id, update) => {
      syncedUpdates.push({ id, update });
      return {};
    };
    const adminRes = createMockRes();
    await updateDonorAdmin(
      { params: { id: 'donor_linked' }, body: { email: 'NewDonor@example.com' } },
      adminRes,
      (err) => { throw err; }
    );
    assert.strictEqual(adminRes.statusCode, 200);
    assert.strictEqual(adminDonorDoc.email, 'newdonor@example.com');
    assert.deepStrictEqual(syncedUpdates, [{ id: 'u_linked', update: { email: 'newdonor@example.com' } }]);
  } finally {
    Donor.findOne = orig.donorFindOne;
    Donor.findById = orig.donorFindById;
    Donor.create = orig.donorCreate;
    User.findOne = orig.userFindOne;
    User.findByIdAndUpdate = orig.userFindByIdAndUpdate;
  }
});

test('Safe regex escaping & controller role/cleanup guards', async () => {
  assert.strictEqual(escapeRegex('Farhan(Godson)'), 'Farhan\\(Godson\\)');
  assert.strictEqual(escapeRegex('A+'), 'A\\+');
  assert.ok(buildCaseInsensitiveRegex('Farhan(Godson)').test('Muhammad Farhan(Godson)'));
  assert.ok(buildCaseInsensitiveRegex('a+').test('Group A+'));

  const createMockRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (payload) => {
      res.body = payload;
      return res;
    };
    return res;
  };

  const orig = {
    donationFindById: Donation.findById,
    requestFindById: BloodRequest.findById,
    campFindByIdAndDelete: DonationCamp.findByIdAndDelete,
    campRegDeleteMany: CampRegistration.deleteMany
  };

  try {
    // 1. Non-admin owner cannot self-complete a donation
    Donation.findById = async () => ({
      _id: 'don_1',
      userId: { toString: () => 'user_1' },
      status: 'Scheduled'
    });
    const selfCompleteRes = createMockRes();
    await updateDonationStatus(
      { params: { id: 'don_1' }, body: { status: 'Completed' }, user: { _id: 'user_1', role: 'user' } },
      selfCompleteRes,
      (err) => { throw err; }
    );
    assert.strictEqual(selfCompleteRes.statusCode, 403);

    // 2. Non-admin owner cannot self-approve or reject a blood request
    BloodRequest.findById = async () => ({
      _id: 'req_1',
      requesterId: { toString: () => 'user_1' },
      status: 'Pending'
    });
    const selfApproveRes = createMockRes();
    await updateRequestStatus(
      { params: { id: 'req_1' }, body: { status: 'Approved' }, user: { _id: 'user_1', role: 'user' } },
      selfApproveRes,
      (err) => { throw err; }
    );
    assert.strictEqual(selfApproveRes.statusCode, 403);

    // 3. Deleting a camp cleans up its registrations
    const cleanedQueries = [];
    DonationCamp.findByIdAndDelete = async () => ({ _id: 'camp_1' });
    CampRegistration.deleteMany = async (query) => {
      cleanedQueries.push(query);
      return { deletedCount: 2 };
    };
    const deleteCampRes = createMockRes();
    await deleteCamp(
      { params: { id: 'camp_1' } },
      deleteCampRes,
      (err) => { throw err; }
    );
    assert.strictEqual(deleteCampRes.statusCode, 200);
    assert.deepStrictEqual(cleanedQueries, [{ campId: 'camp_1' }]);
  } finally {
    Donation.findById = orig.donationFindById;
    BloodRequest.findById = orig.requestFindById;
    DonationCamp.findByIdAndDelete = orig.campFindByIdAndDelete;
    CampRegistration.deleteMany = orig.campRegDeleteMany;
  }
});

test('Auth cookie options - uses sameSite none + secure in production', () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.deepStrictEqual(getAuthCookieOptions(), {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    assert.deepStrictEqual(getAuthCookieOptions({ includeMaxAge: false }), {
      httpOnly: true,
      secure: true,
      sameSite: 'none'
    });

    process.env.NODE_ENV = 'development';
    assert.deepStrictEqual(getAuthCookieOptions({ includeMaxAge: false }), {
      httpOnly: true,
      secure: false,
      sameSite: 'lax'
    });
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test('SMTP config & handshake verification enforces implicit TLS and STARTTLS', async () => {
  const keys = ['EMAIL_HOST', 'EMAIL_PORT', 'EMAIL_SECURE', 'EMAIL_USER', 'EMAIL_PASS'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

  try {
    process.env.EMAIL_HOST = 'smtp.gmail.com';
    process.env.EMAIL_PORT = '465';
    delete process.env.EMAIL_SECURE;
    process.env.EMAIL_USER = 'sender@gmail.com';
    process.env.EMAIL_PASS = 'abcd efgh ijkl mnop';

    const cfg465 = getSmtpConfig();
    assert.strictEqual(cfg465.port, 465);
    assert.strictEqual(cfg465.secure, true);
    assert.strictEqual(cfg465.requireTLS, false);
    assert.strictEqual(cfg465.pass, 'abcdefghijklmnop');

    process.env.EMAIL_PORT = '587';
    const cfg587 = getSmtpConfig();
    assert.strictEqual(cfg587.port, 587);
    assert.strictEqual(cfg587.secure, false);
    assert.strictEqual(cfg587.requireTLS, true);

    const nodemailer = require('nodemailer');
    const originalCreateTransport = nodemailer.createTransport;
    let transportConfig;
    nodemailer.createTransport = (config) => { transportConfig = config; return { config }; };
    try {
      createSmtpTransporter();
      assert.strictEqual(transportConfig.secure, false);
      assert.strictEqual(transportConfig.requireTLS, true);
      assert.strictEqual(transportConfig.tls.minVersion, 'TLSv1.2');

      process.env.EMAIL_PORT = '465';
      createSmtpTransporter();
      assert.strictEqual(transportConfig.secure, true);
      assert.strictEqual(transportConfig.requireTLS, false);
    } finally {
      nodemailer.createTransport = originalCreateTransport;
    }

    process.env.EMAIL_PORT = 'not-a-port';
    assert.strictEqual(isSmtpConfigured(), false);
    assert.match(getSmtpConfig().configError, /EMAIL_PORT/);
    process.env.EMAIL_PORT = '587';
    process.env.EMAIL_SECURE = 'true';
    assert.strictEqual(isSmtpConfigured(), false);
    delete process.env.EMAIL_SECURE;

    process.env.EMAIL_PORT = '587';

    const okHandshake = await verifySmtpHandshake({ verify: async () => true });
    assert.strictEqual(okHandshake.ok, true);
    assert.strictEqual(okHandshake.port, 587);

    const failHandshake = await verifySmtpHandshake({
      verify: async () => {
        throw new Error('Connection timeout');
      }
    });
    assert.strictEqual(failHandshake.ok, false);
    assert.strictEqual(failHandshake.error, 'Connection timeout');

    const credentialError = await verifySmtpHandshake({
      verify: async () => { throw new Error('Authentication failed for sender@gmail.com using abcd efgh ijkl mnop'); }
    });
    assert.doesNotMatch(credentialError.error, /abcd|sender@gmail\.com/);
    assert.match(credentialError.error, /\[redacted\]/);
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
});

test('JWT secret and credentialed CORS fail closed for unsafe configuration', () => {
  assert.throws(() => assertRequiredSecrets({}), /JWT_SECRET/);
  assert.throws(() => getJwtSecret({ JWT_SECRET: 'short' }), /32 characters/);
  assert.throws(() => getJwtSecret({ JWT_SECRET: 'REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS' }), /randomly generated/);
  const env = { NODE_ENV: 'production', CLIENT_URL: 'https://bloodhero.example,https://app.example/path' };
  assert.deepStrictEqual([...getAllowedOrigins(env)].sort(), [
    'https://app.example',
    'https://bloodhero-nagercoil.vercel.app',
    'https://bloodhero.example'
  ]);
  assert.strictEqual(isOriginAllowed('https://bloodhero.example', env), true);
  assert.strictEqual(isOriginAllowed('https://attacker.vercel.app', env), false);
  assert.strictEqual(isOriginAllowed('https://bloodhero-nagercoil.vercel.app', { NODE_ENV: 'production' }), true);
  assert.strictEqual(isOriginAllowed('https://attacker.vercel.app', { NODE_ENV: 'production' }), false);
  assert.strictEqual(isOriginAllowed(undefined, env), true);
});

test('OTP email keeps the code out of its subject and escapes contact form HTML', async () => {
  const keys = ['BREVO_API_KEY', 'EMAIL_FROM', 'RESEND_API_KEY', 'EMAIL_WEBHOOK_URL', 'EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'ALLOW_DEV_EMAIL_FALLBACK', 'NODE_ENV'];
  const prev = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const previousFetch = global.fetch;
  const requests = [];
  try {
    for (const key of keys) delete process.env[key];
    process.env.BREVO_API_KEY = 'brevo-test-secret';
    process.env.EMAIL_FROM = '"Blood Hero" <sender@example.com>';
    global.fetch = async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: true, status: 201, json: async () => ({ messageId: 'mail-test' }) };
    };

    await sendOtpEmail('person@example.com', '123456');
    assert.doesNotMatch(requests[0].subject, /123456/);
    assert.match(requests[0].htmlContent, />123456</);

    await sendContactInquiryEmail({
      name: '<script>alert(1)</script>',
      email: 'person@example.com',
      phone: '',
      subject: '<img src=x onerror=alert(1)>',
      message: '<script>steal()</script>'
    });
    assert.doesNotMatch(requests[1].htmlContent, /<script>|<img src=x/);
    assert.match(requests[1].htmlContent, /&lt;script&gt;/);

    global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ message: 'rejected brevo-test-secret' }) });
    const failed = await sendEmail({ to: 'person@example.com', subject: 'Test', html: '<p>Test</p>' });
    assert.doesNotMatch(failed.error, /brevo-test-secret/);
    assert.match(failed.error, /\[redacted\]/);

    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_EMAIL_FALLBACK = 'true';
    const previousLog = console.log;
    const previousError = console.error;
    const emitted = [];
    console.log = (...args) => emitted.push(args.join(' '));
    console.error = (...args) => emitted.push(args.join(' '));
    try {
      await sendOtpEmail('person@example.com', '987654');
    } finally {
      console.log = previousLog;
      console.error = previousError;
    }
    assert.ok(!emitted.join('\n').includes('987654'));
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    global.fetch = previousFetch;
  }
});

test('OTP digests are keyed, one-time, and stop accepting codes after five attempts', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'a-secure-test-secret-that-is-longer-than-32-chars';
  const original = { findOne: OTP.findOne, updateOne: OTP.updateOne, deleteOne: OTP.deleteOne };
  try {
    assert.strictEqual(OTP_MAX_ATTEMPTS, 5);
    assert.strictEqual(OTP_RESEND_COOLDOWN_MS, 60 * 1000);
    const code = '123456';
    const otpRecord = { _id: 'otp_test', otp: hashOtp('User@example.com', 'RESET_PASSWORD', code), attempts: 0 };
    assert.notStrictEqual(otpRecord.otp, code);

    let updates = 0;
    let consumed = false;
    OTP.findOne = async () => (otpRecord.attempts < OTP_MAX_ATTEMPTS && !consumed ? otpRecord : null);
    OTP.updateOne = async (_query, update) => {
      updates += 1;
      otpRecord.attempts += update.$inc.attempts;
      return { modifiedCount: 1 };
    };
    OTP.deleteOne = async () => { consumed = true; return { deletedCount: 1 }; };

    for (let attempt = 0; attempt < OTP_MAX_ATTEMPTS; attempt += 1) {
      assert.strictEqual(await findValidOtp('user@example.com', '999999', 'RESET_PASSWORD'), null);
    }
    assert.strictEqual(updates, OTP_MAX_ATTEMPTS);
    assert.strictEqual(await findValidOtp('user@example.com', code, 'RESET_PASSWORD'), null);

    otpRecord.attempts = 0;
    consumed = false;
    const valid = await findValidOtp('USER@example.com', code, 'RESET_PASSWORD');
    assert.strictEqual(valid, otpRecord);
    assert.strictEqual(consumed, true);
    assert.strictEqual(await findValidOtp('user@example.com', code, 'RESET_PASSWORD'), null);
  } finally {
    OTP.findOne = original.findOne;
    OTP.updateOne = original.updateOne;
    OTP.deleteOne = original.deleteOne;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('OTP resend is throttled for one minute per email and purpose', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'a-secure-test-secret-that-is-longer-than-32-chars';
  const originalFindOne = OTP.findOne;
  const originalDeleteMany = OTP.deleteMany;
  const originalCreate = OTP.create;
  let changed = false;
  try {
    OTP.findOne = async () => ({ sentAt: new Date(Date.now() - 1000) });
    OTP.deleteMany = async () => { changed = true; };
    OTP.create = async () => { changed = true; };
    await assert.rejects(issueAndSendOtp('user@example.com', 'VERIFY_EMAIL'), (error) => error.statusCode === 429);
    assert.strictEqual(changed, false);
  } finally {
    OTP.findOne = originalFindOne;
    OTP.deleteMany = originalDeleteMany;
    OTP.create = originalCreate;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('Urgent blood alert unwraps Mongoose documents before escaping HTML', async () => {
  const keys = ['BREVO_API_KEY', 'EMAIL_FROM', 'RESEND_API_KEY', 'EMAIL_WEBHOOK_URL', 'EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL'];
  const prev = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const prevFetch = global.fetch;

  try {
    for (const key of keys) delete process.env[key];
    process.env.BREVO_API_KEY = 'brevo-alert-key';
    process.env.EMAIL_FROM = '"Blood Hero" <alerts@example.com>';
    process.env.CLIENT_URL = 'https://bloodhero-nagercoil.vercel.app';

    let sentPayload;
    global.fetch = async (_url, options) => {
      sentPayload = JSON.parse(options.body);
      return { ok: true, status: 201, json: async () => ({ messageId: 'alert-msg-1' }) };
    };

    const mongooseDocLike = {
      $__: { activePaths: {} },
      toObject: () => ({
        patientName: 'Ananya <Test>',
        bloodGroup: 'O-',
        unitsRequired: 2,
        hospitalName: 'KIMS Hospital',
        city: 'Nagercoil',
        priority: 'Critical',
        requiredDate: new Date('2026-12-12T00:00:00Z')
      })
    };

    const res = await sendUrgentBloodAlert('donor@example.com', 'Arshad', mongooseDocLike);
    assert.strictEqual(res.delivered, true);
    assert.match(sentPayload.htmlContent, /Ananya &lt;Test&gt;/);
    assert.match(sentPayload.htmlContent, /KIMS Hospital, Nagercoil/);
    assert.match(sentPayload.htmlContent, /2 Unit\(s\)/);
    assert.match(sentPayload.htmlContent, /Critical/);
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    global.fetch = prevFetch;
  }
});

test('Email service - suppresses outbound calls when SUPPRESS_OUTBOUND_EMAIL=true', async () => {
  const prevSuppress = process.env.SUPPRESS_OUTBOUND_EMAIL;
  const prevBrevo = process.env.BREVO_API_KEY;
  const prevFrom = process.env.EMAIL_FROM;
  const prevFetch = global.fetch;
  let networkCalled = false;

  try {
    process.env.SUPPRESS_OUTBOUND_EMAIL = 'true';
    process.env.BREVO_API_KEY = 'brevo-test-key';
    process.env.EMAIL_FROM = '"Blood Hero" <sender@example.com>';
    global.fetch = async () => {
      networkCalled = true;
      return { ok: true, status: 200, json: async () => ({ messageId: 'unexpected' }) };
    };

    const result = await sendEmail({ to: 'fake@example.com', subject: 'OTP', html: '<p>123456</p>' });
    assert.strictEqual(networkCalled, false);
    assert.strictEqual(result.delivered, false);
    assert.strictEqual(result.skipped, true);
  } finally {
    if (prevSuppress === undefined) delete process.env.SUPPRESS_OUTBOUND_EMAIL;
    else process.env.SUPPRESS_OUTBOUND_EMAIL = prevSuppress;
    if (prevBrevo === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevBrevo;
    if (prevFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevFrom;
    global.fetch = prevFetch;
  }
});

test('OTP delivery failure in production cleans up undelivered record so retries are not locked out', async () => {
  const keys = [
    'NODE_ENV',
    'ALLOW_DEV_EMAIL_FALLBACK',
    'JWT_SECRET',
    'RESEND_API_KEY',
    'BREVO_API_KEY',
    'EMAIL_WEBHOOK_URL',
    'EMAIL_HOST',
    'EMAIL_USER',
    'EMAIL_PASS'
  ];
  const prev = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const origFindOne = OTP.findOne;
  const origDeleteMany = OTP.deleteMany;
  const origCreate = OTP.create;

  const deleteCalls = [];
  let createdCount = 0;

  try {
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_DEV_EMAIL_FALLBACK = 'false';
    process.env.JWT_SECRET = 'a-secure-test-secret-that-is-longer-than-32-chars';

    OTP.findOne = async () => null;
    OTP.deleteMany = async (query) => {
      deleteCalls.push(query);
      return { deletedCount: 1 };
    };
    OTP.create = async (doc) => {
      createdCount += 1;
      return doc;
    };

    const outcome = await issueAndSendOtp('donor@example.com', 'RESET_PASSWORD');
    assert.strictEqual(outcome.isDelivered, false);
    assert.strictEqual(createdCount, 1);
    assert.strictEqual(deleteCalls.length, 2);
    assert.deepStrictEqual(deleteCalls[1], {
      email: 'donor@example.com',
      purpose: 'RESET_PASSWORD'
    });
  } finally {
    OTP.findOne = origFindOne;
    OTP.deleteMany = origDeleteMany;
    OTP.create = origCreate;
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('Query sanitization blocks operator objects and clamps pagination bounds', () => {
  assert.strictEqual(sanitizeScalarFilter({ $ne: 'Pending' }), '');
  assert.strictEqual(sanitizeScalarFilter(['Approved']), '');
  assert.strictEqual(sanitizeScalarFilter('  Urgent '), 'Urgent');

  assert.deepStrictEqual(parsePagination('-3', '5000', { defaultLimit: 12, maxLimit: 100 }), {
    pageNum: 1,
    limitNum: 100,
    skip: 0
  });
  assert.deepStrictEqual(parsePagination('2', '25', { defaultLimit: 12, maxLimit: 100 }), {
    pageNum: 2,
    limitNum: 25,
    skip: 25
  });
});

test('Auth middleware enforces CSRF header for cookie mutations and tokenVersion revocation', async () => {
  const jwt = require('jsonwebtoken');
  const prevSecret = process.env.JWT_SECRET;
  const origFindById = User.findById;

  const createMockRes = () => ({
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  });

  try {
    process.env.JWT_SECRET = 'a-secure-test-secret-that-is-longer-than-32-chars';
    const token = jwt.sign({ id: 'u1', v: 0 }, process.env.JWT_SECRET);
    User.findById = () => ({
      select: async () => ({ _id: 'u1', role: 'user', isSuspended: false, tokenVersion: 1 })
    });

    const csrfRes = createMockRes();
    let nextCalled = false;
    await protect(
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        cookies: { token }
      },
      csrfRes,
      () => { nextCalled = true; }
    );
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(csrfRes.statusCode, 403);

    const revokedRes = createMockRes();
    await protect(
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cookies: { token }
      },
      revokedRes,
      () => { nextCalled = true; }
    );
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(revokedRes.statusCode, 401);

    let optionalNext = false;
    await optionalProtect({ method: 'GET', headers: { authorization: 'Bearer invalid.jwt' } }, createMockRes(), () => {
      optionalNext = true;
    });
    assert.strictEqual(optionalNext, true);
  } finally {
    User.findById = origFindById;
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

test('Admin CSV export neutralizes spreadsheet formulas and updateUserRole blocks self-demotion', async () => {
  const origDonorFind = Donor.find;
  let sentCsv = '';
  try {
    Donor.find = () => ({
      lean: async () => [
        {
          name: '=CMD("calc")',
          bloodGroup: 'O+',
          age: 25,
          gender: 'Male',
          mobileNumber: '+919999999999',
          email: 'test@example.com',
          city: 'City "Main"',
          district: 'Kanyakumari',
          isAvailable: true,
          totalDonations: 2
        }
      ]
    });

    await exportCsv(
      { params: { type: 'donors' } },
      {
        setHeader() {},
        status() { return this; },
        send(payload) { sentCsv = payload; return this; }
      },
      (err) => { throw err; }
    );

    assert.ok(sentCsv.includes("\"'=CMD(\"\"calc\"\")\""), `Expected formula prefix neutralization, got: ${sentCsv}`);
    assert.ok(sentCsv.includes('"\'+919999999999"'));

    let selfRoleStatus = 200;
    await updateUserRole(
      { params: { id: 'admin-1' }, body: { role: 'user' }, user: { _id: 'admin-1' } },
      {
        status(code) { selfRoleStatus = code; return this; },
        json() { return this; }
      },
      (err) => { throw err; }
    );
    assert.strictEqual(selfRoleStatus, 400);
  } finally {
    Donor.find = origDonorFind;
  }
});

test('Admin blood request list includes closed statuses on status=All and rejects invalid owner transitions', async () => {
  const origCount = BloodRequest.countDocuments;
  const origAggregate = BloodRequest.aggregate;
  const origFindById = BloodRequest.findById;
  const capturedMatches = [];

  try {
    BloodRequest.countDocuments = async (query) => {
      capturedMatches.push(query);
      return 0;
    };
    BloodRequest.aggregate = async () => [];

    const mockRes = { status() { return this; }, json() { return this; } };
    await getAllRequests({ query: { status: 'All' }, user: { role: 'admin' } }, mockRes, (e) => { throw e; });
    assert.strictEqual(capturedMatches[0].status, undefined);

    await getAllRequests({ query: { status: 'All' } }, mockRes, (e) => { throw e; });
    assert.ok(Array.isArray(capturedMatches[1].status?.$in));
    assert.ok(!capturedMatches[1].status.$in.includes('Fulfilled'));

    BloodRequest.findById = async () => ({
      _id: 'r1',
      requesterId: 'u1',
      status: 'Pending'
    });
    let transitionStatus = 200;
    await updateRequestStatus(
      { params: { id: 'r1' }, body: { status: 'Fulfilled' }, user: { _id: 'u1', role: 'user' } },
      { status(code) { transitionStatus = code; return this; }, json() { return this; } },
      (e) => { throw e; }
    );
    assert.strictEqual(transitionStatus, 403);
  } finally {
    BloodRequest.countDocuments = origCount;
    BloodRequest.aggregate = origAggregate;
    BloodRequest.findById = origFindById;
  }
});

test('Auth login respects rememberMe=false with session cookie and 12h JWT expiry', async () => {
  const jwt = require('jsonwebtoken');
  const prevSecret = process.env.JWT_SECRET;
  const origUserFindOne = User.findOne;
  const origDonorFindOne = Donor.findOne;
  const cookieCalls = [];

  try {
    process.env.JWT_SECRET = 'a-secure-test-secret-that-is-longer-than-32-chars';
    const mockUser = {
      _id: 'u-rem',
      email: 'donor@example.com',
      isSuspended: false,
      isEmailVerified: true,
      tokenVersion: 0,
      matchPassword: async () => true
    };
    User.findOne = async () => mockUser;
    Donor.findOne = async () => null;

    const runLogin = async (rememberMe) => {
      let jsonBody;
      await login(
        { body: { email: 'donor@example.com', password: 'secret', rememberMe } },
        {
          cookie(name, val, opts) { cookieCalls.push({ name, val, opts }); },
          status() { return this; },
          json(payload) { jsonBody = payload; return this; }
        },
        (e) => { throw e; }
      );
      return jsonBody;
    };

    const shortRes = await runLogin(false);
    const longRes = await runLogin(true);

    assert.strictEqual(shortRes.rememberMe, false);
    assert.strictEqual(cookieCalls[0].opts.maxAge, undefined);
    assert.strictEqual(longRes.rememberMe, true);
    assert.ok(cookieCalls[1].opts.maxAge > 0);

    const shortDecoded = jwt.decode(shortRes.token);
    const longDecoded = jwt.decode(longRes.token);
    assert.ok(shortDecoded.exp < longDecoded.exp);
  } finally {
    User.findOne = origUserFindOne;
    Donor.findOne = origDonorFindOne;
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

test('sendDonorAnnouncementEmail prioritizes registered Gmail webhook ahead of Resend/Brevo and escapes HTML', async () => {
  const keys = ['RESEND_API_KEY', 'BREVO_API_KEY', 'EMAIL_FROM', 'EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_SECRET', 'SUPPRESS_OUTBOUND_EMAIL'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;
  const calledUrls = [];
  let sentBody = null;

  try {
    for (const k of keys) delete process.env[k];
    process.env.RESEND_API_KEY = 're_test';
    process.env.BREVO_API_KEY = 'br_test';
    process.env.EMAIL_FROM = '"Blood Hero" <sender@example.com>';
    process.env.EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/test/exec';
    process.env.EMAIL_WEBHOOK_SECRET = 'hook_secret_123';

    global.fetch = async (url, options) => {
      calledUrls.push(url);
      sentBody = JSON.parse(options.body);
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    const result = await sendDonorAnnouncementEmail({
      toEmail: 'donor@example.com',
      recipientName: '<b>Nabeel</b>',
      title: 'Urgent <Camp>\nUpdate',
      message: 'Line 1 <script>x</script>\nLine 2'
    });

    assert.strictEqual(result.delivered, true);
    assert.strictEqual(calledUrls.length, 1);
    assert.strictEqual(calledUrls[0], 'https://script.google.com/macros/s/test/exec');
    assert.strictEqual(sentBody.subject, '[Blood Hero Announcement] Urgent <Camp> Update');
    assert.match(sentBody.html, /&lt;b&gt;Nabeel&lt;\/b&gt;/);
    assert.doesNotMatch(sentBody.html, /<script>/);
    assert.match(sentBody.html, /Line 1 &lt;script&gt;x&lt;\/script&gt;<br>Line 2/);
  } finally {
    global.fetch = origFetch;
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Admin sendAnnouncement resolves linked User email, deduplicates, skips missing, and logs notifications', async () => {
  const keys = ['EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_SECRET', 'RESEND_API_KEY', 'BREVO_API_KEY', 'EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'SUPPRESS_OUTBOUND_EMAIL'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;
  const origDonorFind = Donor.find;
  const origUserFind = User.find;
  const origNotifInsertMany = Notification.insertMany;
  const origAnnouncementCreate = Announcement.create;

  const dispatchedTo = [];
  const insertedNotifications = [];
  let savedAnnouncement = null;

  try {
    for (const k of keys) delete process.env[k];
    process.env.EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/test/exec';
    process.env.EMAIL_WEBHOOK_SECRET = 'hook_secret_123';

    global.fetch = async (_url, options) => {
      const payload = JSON.parse(options.body);
      dispatchedTo.push(payload.to);
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    Donor.find = () => ({
      select: () => ({
        lean: async () => [
          { _id: '65a000000000000000000001', name: 'Donor One', email: 'one@gmail.com', userId: 'u1' },
          { _id: '65a000000000000000000002', name: 'Donor Two', email: '', userId: 'u2' },
          { _id: '65a000000000000000000003', name: 'No Email Donor', email: '', userId: null }
        ]
      })
    });

    User.find = () => ({
      select: () => ({
        lean: async () => [{ _id: 'u2', email: 'two@gmail.com' }]
      })
    });

    Notification.insertMany = async (docs) => {
      insertedNotifications.push(...docs);
      return docs;
    };

    Announcement.create = async (doc) => {
      savedAnnouncement = doc;
      return { _id: 'ann1', ...doc };
    };

    let statusCode = 200;
    let body = null;
    await sendAnnouncement(
      {
        body: {
          title: 'Emergency Camp Shift',
          message: 'Venue moved to Nagercoil GH at 10 AM.',
          recipientMode: 'specific',
          donorIds: ['65a000000000000000000001', '65a000000000000000000002', '65a000000000000000000003']
        },
        user: { _id: 'admin-1' }
      },
      {
        status(code) { statusCode = code; return this; },
        json(payload) { body = payload; return this; }
      },
      (err) => { throw err; }
    );

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(body.success, true);
    assert.deepStrictEqual(dispatchedTo.sort(), ['one@gmail.com', 'two@gmail.com']);
    assert.strictEqual(body.summary.emailedCount, 2);
    assert.strictEqual(body.summary.skippedNoEmailCount, 1);
    assert.strictEqual(insertedNotifications.length, 2);
    assert.strictEqual(savedAnnouncement.emailedCount, 2);
  } finally {
    global.fetch = origFetch;
    Donor.find = origDonorFind;
    User.find = origUserFind;
    Notification.insertMany = origNotifInsertMany;
    Announcement.create = origAnnouncementCreate;
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('resolvePublicClientUrl skips localhost, blocks spoofed origins, and falls back to hosted Vercel domain', () => {
  assert.strictEqual(
    resolvePublicClientUrl(null, { CLIENT_URL: 'http://localhost:5173,https://bloodhero-nagercoil.vercel.app' }),
    'https://bloodhero-nagercoil.vercel.app'
  );
  assert.strictEqual(
    resolvePublicClientUrl(null, { CLIENT_URL: 'http://localhost:5173' }),
    'https://bloodhero-nagercoil.vercel.app'
  );
  assert.strictEqual(
    resolvePublicClientUrl(null, {}),
    'https://bloodhero-nagercoil.vercel.app'
  );
  assert.strictEqual(
    resolvePublicClientUrl('https://evil-phish.example', { CLIENT_URL: 'http://localhost:5173' }),
    'https://bloodhero-nagercoil.vercel.app'
  );
  assert.strictEqual(
    resolvePublicClientUrl('https://custom-bloodhero.example/path', {
      CLIENT_URL: 'http://localhost:5173,https://custom-bloodhero.example'
    }),
    'https://custom-bloodhero.example'
  );
  assert.strictEqual(
    resolvePublicClientUrl('http://localhost:5173', {
      PUBLIC_APP_URL: 'https://portal.bloodhero.org/',
      CLIENT_URL: 'http://localhost:5173'
    }),
    'https://portal.bloodhero.org'
  );
});

test('sendDonorAnnouncementEmail links CTA button to hosted dashboard even when CLIENT_URL is localhost', async () => {
  const keys = ['EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_SECRET', 'CLIENT_URL', 'PUBLIC_APP_URL', 'FRONTEND_URL', 'SUPPRESS_OUTBOUND_EMAIL'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;
  let sentBody = null;

  try {
    for (const k of keys) delete process.env[k];
    process.env.CLIENT_URL = 'http://localhost:5173';
    process.env.EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/test/exec';
    process.env.EMAIL_WEBHOOK_SECRET = 'hook_secret_123';

    global.fetch = async (_url, options) => {
      sentBody = JSON.parse(options.body);
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    const result = await sendDonorAnnouncementEmail(
      {
        toEmail: 'donor@example.com',
        recipientName: 'Shahid',
        title: 'Emergency Camp',
        message: 'Check dashboard.'
      },
      { clientUrl: 'http://localhost:5173' }
    );

    assert.strictEqual(result.delivered, true);
    assert.match(sentBody.html, /href="https:\/\/bloodhero-nagercoil\.vercel\.app\/dashboard"/);
    assert.doesNotMatch(sentBody.html, /localhost:5173/);
  } finally {
    global.fetch = origFetch;
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Exact blood-group notifications: all 8+1 groups, Admin & User requests, 0-match, inactive/invalid filtering', async () => {
  const keys = ['EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_SECRET', 'CLIENT_URL', 'SUPPRESS_OUTBOUND_EMAIL'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;
  const origDonorFind = Donor.find;
  const origUserFind = User.find;
  const origReqFindOne = BloodRequest.findOne;
  const origReqCreate = BloodRequest.create;
  const origNotifCreate = Notification.create;

  const donorPool = [
    { _id: 'd-ap', userId: 'u-ap', name: 'Donor A+', bloodGroup: 'A+', email: 'ap1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-am', userId: 'u-am', name: 'Donor A-', bloodGroup: 'A-', email: 'am1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-a1p', userId: 'u-a1p', name: 'Donor A1+', bloodGroup: 'A1+', email: 'a1p@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-bp-1', userId: 'u-bp-1', name: 'Donor B+ Direct', bloodGroup: 'B+', email: 'bp1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-bp-2', userId: 'u-bp-linked', name: 'Donor B+ LinkedUser', bloodGroup: 'B+', email: '', status: 'active', isAvailable: true },
    { _id: 'd-bp-paused', userId: 'u-bp-p', name: 'Paused B+', bloodGroup: 'B+', email: 'paused-bp@gmail.com', status: 'paused', isAvailable: true },
    { _id: 'd-bp-unavail', userId: 'u-bp-u', name: 'Unavail B+', bloodGroup: 'B+', email: 'unavail-bp@gmail.com', status: 'active', isAvailable: false },
    { _id: 'd-bp-bademail', userId: 'u-bp-bad', name: 'BadEmail B+', bloodGroup: 'B+', email: 'not-an-email', status: 'active', isAvailable: true },
    { _id: 'd-bm', userId: 'u-bm', name: 'Donor B-', bloodGroup: 'B-', email: 'bm1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-abp', userId: 'u-abp', name: 'Donor AB+', bloodGroup: 'AB+', email: 'abp1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-abm', userId: 'u-abm', name: 'Donor AB-', bloodGroup: 'AB-', email: 'abm1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-op', userId: 'u-op', name: 'Donor O+', bloodGroup: 'O+', email: 'op1@gmail.com', status: 'active', isAvailable: true },
    { _id: 'd-om', userId: 'u-om', name: 'Donor O-', bloodGroup: 'O-', email: 'om1@gmail.com', status: 'active', isAvailable: true }
  ];

  let activePool = donorPool;
  let sentEmails = [];

  try {
    for (const k of keys) delete process.env[k];
    process.env.EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/test/exec';
    process.env.EMAIL_WEBHOOK_SECRET = 'hook_secret_123';
    process.env.CLIENT_URL = 'https://bloodhero-nagercoil.vercel.app';

    global.fetch = async (_url, options) => {
      sentEmails.push(JSON.parse(options.body));
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    Donor.find = (query) => ({
      select() {
        return {
          async lean() {
            return activePool.filter((d) => {
              if (query.bloodGroup && d.bloodGroup !== query.bloodGroup) return false;
              if (query.status && d.status !== query.status) return false;
              if (query.isAvailable !== undefined && d.isAvailable !== query.isAvailable) return false;
              return true;
            });
          }
        };
      }
    });

    User.find = () => ({
      select() {
        return {
          async lean() {
            return [{ _id: 'u-bp-linked', email: 'bp2-linked@gmail.com' }];
          }
        };
      }
    });

    BloodRequest.findOne = () => ({
      sort: async () => null,
      then(resolve, reject) {
        return Promise.resolve(null).then(resolve, reject);
      }
    });

    BloodRequest.create = async (doc) => ({
      ...doc,
      _id: `req-${doc.bloodGroup}`,
      toObject() {
        return { ...this };
      },
      async save() {
        return this;
      }
    });

    Notification.create = async (doc) => doc;

    const expectedEmailsByGroup = {
      'A+': ['ap1@gmail.com'],
      'A-': ['am1@gmail.com'],
      'A1+': ['a1p@gmail.com'],
      'B+': ['bp1@gmail.com', 'bp2-linked@gmail.com'],
      'B-': ['bm1@gmail.com'],
      'AB+': ['abp1@gmail.com'],
      'AB-': ['abm1@gmail.com'],
      'O+': ['op1@gmail.com'],
      'O-': ['om1@gmail.com']
    };

    const groupsToTest = Object.keys(expectedEmailsByGroup);
    for (let idx = 0; idx < groupsToTest.length; idx++) {
      const bg = groupsToTest[idx];
      sentEmails = [];
      const isAdminCaller = idx % 2 === 0;
      let statusCode = null;
      let resBody = null;

      await createRequest(
        {
          headers: {},
          user: { _id: isAdminCaller ? 'admin-1' : 'user-1', name: 'Requester', role: isAdminCaller ? 'admin' : 'user' },
          body: {
            patientName: `Patient ${bg}`,
            bloodGroup: bg,
            unitsRequired: 2,
            hospitalName: 'Nagercoil Medical Center',
            hospitalLocation: 'Near Vadasery Bus Stand',
            district: 'Kanyakumari',
            city: 'Nagercoil',
            requiredDate: '2026-12-20',
            requiredTime: '10:00 AM',
            contactPerson: 'Attender Ali',
            contactNumber: '9876543210',
            emergencyDescription: 'Urgent surgery requirement',
            priority: 'Critical'
          }
        },
        {
          status(code) { statusCode = code; return this; },
          json(payload) { resBody = payload; return this; }
        },
        (err) => { throw err; }
      );

      assert.strictEqual(statusCode, 201, `Expected 201 for ${bg}`);
      assert.strictEqual(resBody.success, true);
      const actualRecipients = sentEmails.map((m) => m.to).sort();
      const expected = [...expectedEmailsByGroup[bg]].sort();
      assert.deepStrictEqual(actualRecipients, expected, `Only ${bg} donors may receive emails`);

      // Verify required content, privacy (1 recipient per email), and no unrelated donors
      sentEmails.forEach((mail) => {
        assert.match(mail.subject, /\[Blood Required\]/);
        assert.match(mail.html, new RegExp(`Patient ${bg.replace('+', '\\+')}`));
        assert.match(mail.html, /Near Vadasery Bus Stand/);
        assert.match(mail.html, /Attender Ali/);
        assert.match(mail.html, /9876543210/);
        assert.match(mail.html, /https:\/\/bloodhero-nagercoil\.vercel\.app\/requests/);
        assert.doesNotMatch(mail.html, /paused-bp@gmail\.com|unavail-bp@gmail\.com|not-an-email/);
      });
    }

    // Invalid/partial blood group must fail validation before querying donors
    assert.strictEqual(normalizeExactBloodGroup('B'), null);
    assert.strictEqual(normalizeExactBloodGroup(' b+ '), 'B+');
    let badStatus = null;
    let badBody = null;
    await createRequest(
      {
        headers: {},
        user: { _id: 'user-1', name: 'Requester', role: 'user' },
        body: {
          patientName: 'Bad Group',
          bloodGroup: 'B',
          unitsRequired: 1,
          hospitalName: 'GH',
          hospitalLocation: 'Main Rd',
          district: 'Kanyakumari',
          city: 'Nagercoil',
          requiredDate: '2026-12-20',
          contactPerson: 'Ali',
          contactNumber: '9876543210',
          emergencyDescription: 'Need'
        }
      },
      {
        status(code) { badStatus = code; return this; },
        json(payload) { badBody = payload; return this; }
      },
      (err) => { throw err; }
    );
    assert.strictEqual(badStatus, 400);
    assert.strictEqual(badBody.success, false);

    // No matching active donors -> request saved, 0 emails sent, clear message returned
    activePool = donorPool.filter((d) => d.bloodGroup !== 'AB-');
    sentEmails = [];
    let zeroStatus = null;
    let zeroBody = null;
    await createRequest(
      {
        headers: {},
        user: { _id: 'admin-1', name: 'Admin', role: 'admin' },
        body: {
          patientName: 'Zero Match Patient',
          bloodGroup: 'AB-',
          unitsRequired: 1,
          hospitalName: 'GH',
          hospitalLocation: 'Main Rd',
          district: 'Kanyakumari',
          city: 'Nagercoil',
          requiredDate: '2026-12-20',
          contactPerson: 'Ali',
          contactNumber: '9876543210',
          emergencyDescription: 'Need'
        }
      },
      {
        status(code) { zeroStatus = code; return this; },
        json(payload) { zeroBody = payload; return this; }
      },
      (err) => { throw err; }
    );
    assert.strictEqual(zeroStatus, 201);
    assert.strictEqual(sentEmails.length, 0);
    assert.strictEqual(zeroBody.matchedDonorsCount, 0);
    assert.strictEqual(zeroBody.notificationStatus.status, 'none_matched');
    assert.match(zeroBody.message, /No registered active donors found for AB- blood group/);
  } finally {
    global.fetch = origFetch;
    Donor.find = origDonorFind;
    User.find = origUserFind;
    BloodRequest.findOne = origReqFindOne;
    BloodRequest.create = origReqCreate;
    Notification.create = origNotifCreate;
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Blood request duplicate idempotency, donor email deduplication, SMTP failure recording & safe retry', async () => {
  const keys = ['EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_SECRET', 'SUPPRESS_OUTBOUND_EMAIL'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;
  const origDonorFind = Donor.find;
  const origUserFind = User.find;
  const origReqFindOne = BloodRequest.findOne;
  const origReqFindById = BloodRequest.findById;
  const origReqCreate = BloodRequest.create;
  const origNotifCreate = Notification.create;

  let storedRequest = null;
  let sentTo = [];
  let shouldFailSecondRecipient = true;

  try {
    for (const k of keys) delete process.env[k];
    process.env.EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/test/exec';
    process.env.EMAIL_WEBHOOK_SECRET = 'hook_secret_123';

    global.fetch = async (_url, options) => {
      const payload = JSON.parse(options.body);
      if (shouldFailSecondRecipient && payload.to === 'failfirst@gmail.com') {
        return { ok: false, status: 500, text: async () => 'Transient SMTP/Webhook error' };
      }
      sentTo.push(payload.to);
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    // Include duplicate email across two B+ donors + one donor that fails initially
    const pool = [
      { _id: 'd1', name: 'B1', bloodGroup: 'B+', email: 'dup@gmail.com', status: 'active', isAvailable: true },
      { _id: 'd2', name: 'B2', bloodGroup: 'B+', email: 'dup@gmail.com', status: 'active', isAvailable: true },
      { _id: 'd3', name: 'B3', bloodGroup: 'B+', email: 'failfirst@gmail.com', status: 'active', isAvailable: true }
    ];

    Donor.find = (query) => ({
      select() {
        return {
          async lean() {
            const ids = query._id?.$in ? new Set(query._id.$in.map(String)) : null;
            return pool.filter((d) => (!ids || ids.has(d._id)) && d.bloodGroup === 'B+');
          }
        };
      }
    });
    User.find = () => ({ select: () => ({ lean: async () => [] }) });
    Notification.create = async (doc) => doc;
    BloodRequest.findOne = (filter) => {
      const match =
        storedRequest && filter.idempotencyKey && storedRequest.idempotencyKey === filter.idempotencyKey
          ? storedRequest
          : null;
      return {
        sort: async () => match,
        then(resolve, reject) {
          return Promise.resolve(match).then(resolve, reject);
        }
      };
    };
    BloodRequest.create = async (doc) => {
      storedRequest = {
        ...doc,
        _id: 'req-dup-1',
        requesterId: { toString: () => String(doc.requesterId) },
        toObject() {
          return { ...this };
        },
        async save() {
          return this;
        }
      };
      return storedRequest;
    };
    BloodRequest.findById = async () => storedRequest;

    const payloadBody = {
      patientName: 'Idem Patient',
      bloodGroup: 'B+',
      unitsRequired: 1,
      hospitalName: 'City Care',
      hospitalLocation: 'Main Rd',
      district: 'Kanyakumari',
      city: 'Nagercoil',
      requiredDate: '2026-12-20',
      contactPerson: 'Ali',
      contactNumber: '9876543210',
      emergencyDescription: 'Need B+'
    };

    // First submit: dup@gmail.com sent once (not twice!), failfirst@gmail.com recorded as failed
    let firstStatus = null;
    let firstRes = null;
    await createRequest(
      {
        headers: { 'idempotency-key': 'idem-key-xyz' },
        user: { _id: 'user-99', name: 'Ali', role: 'user' },
        body: payloadBody
      },
      {
        status(c) { firstStatus = c; return this; },
        json(p) { firstRes = p; return this; }
      },
      (err) => { throw err; }
    );

    assert.strictEqual(firstStatus, 201);
    assert.deepStrictEqual(sentTo, ['dup@gmail.com']);
    assert.strictEqual(firstRes.notificationStatus.status, 'partial_failure');
    assert.strictEqual(firstRes.notificationStatus.sentCount, 1);
    assert.strictEqual(firstRes.notificationStatus.failedCount, 1);
    assert.strictEqual(
      JSON.stringify(firstRes.notificationStatus).includes('dup@gmail.com'),
      false,
      'Donor raw email PII must not be exposed in API response'
    );

    // Duplicate submit with same idempotencyKey -> returns existing request, 0 extra emails
    sentTo = [];
    let dupStatus = null;
    let dupRes = null;
    await createRequest(
      {
        headers: { 'idempotency-key': 'idem-key-xyz' },
        user: { _id: 'user-99', name: 'Ali', role: 'user' },
        body: payloadBody
      },
      {
        status(c) { dupStatus = c; return this; },
        json(p) { dupRes = p; return this; }
      },
      (err) => { throw err; }
    );
    assert.strictEqual(dupStatus, 200);
    assert.strictEqual(dupRes.deduplicated, true);
    assert.strictEqual(dupRes.notificationsSentNow, 0);
    assert.strictEqual(sentTo.length, 0);

    // Retry failed notifications after webhook recovers -> retries ONLY failfirst@gmail.com (never resends dup@gmail.com)
    shouldFailSecondRecipient = false;
    sentTo = [];
    let retryStatus = null;
    let retryRes = null;
    await retryRequestNotifications(
      {
        params: { id: 'req-dup-1' },
        headers: {},
        user: { _id: 'user-99', name: 'Ali', role: 'user' }
      },
      {
        status(c) { retryStatus = c; return this; },
        json(p) { retryRes = p; return this; }
      },
      (err) => { throw err; }
    );
    assert.strictEqual(retryStatus, 200);
    assert.deepStrictEqual(sentTo, ['failfirst@gmail.com']);
    assert.strictEqual(retryRes.notificationStatus.status, 'sent');
    assert.strictEqual(retryRes.notificationStatus.sentCount, 2);
    assert.strictEqual(retryRes.notificationStatus.failedCount, 0);
  } finally {
    global.fetch = origFetch;
    Donor.find = origDonorFind;
    User.find = origUserFind;
    BloodRequest.findOne = origReqFindOne;
    BloodRequest.findById = origReqFindById;
    BloodRequest.create = origReqCreate;
    Notification.create = origNotifCreate;
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

