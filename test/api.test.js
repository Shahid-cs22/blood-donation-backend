const test = require('node:test');
const assert = require('node:assert');
const { getCompatibleDonorGroups, isCompatible } = require('../src/services/matchingService');
const { isEmailApiConfigured, sendEmail } = require('../src/services/emailService');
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

