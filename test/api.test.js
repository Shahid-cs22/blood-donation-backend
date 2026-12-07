const test = require('node:test');
const assert = require('node:assert');
const { getCompatibleDonorGroups, isCompatible } = require('../src/services/matchingService');
const { getSmtpTransportConfig } = require('../src/services/emailService');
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

test('SMTP Transport Config - Honors explicit EMAIL_HOST, EMAIL_PORT, and EMAIL_SECURE', () => {
  const prev = {
    EMAIL_HOST: process.env.EMAIL_HOST,
    EMAIL_PORT: process.env.EMAIL_PORT,
    EMAIL_SECURE: process.env.EMAIL_SECURE,
    EMAIL_USER: process.env.EMAIL_USER,
    EMAIL_PASS: process.env.EMAIL_PASS
  };

  try {
    process.env.EMAIL_HOST = 'smtp.gmail.com';
    process.env.EMAIL_PORT = '587';
    process.env.EMAIL_SECURE = 'false';
    process.env.EMAIL_USER = 'test@gmail.com';
    process.env.EMAIL_PASS = 'abcd efgh ijkl mnop';

    const cfg587 = getSmtpTransportConfig();
    assert.strictEqual(cfg587.host, 'smtp.gmail.com');
    assert.strictEqual(cfg587.port, 587);
    assert.strictEqual(cfg587.secure, false);
    assert.strictEqual(cfg587.connectionTimeout, 6000);
    assert.strictEqual(cfg587.greetingTimeout, 6000);
    assert.strictEqual(cfg587.socketTimeout, 8000);
    assert.strictEqual(cfg587.auth.pass, 'abcdefghijklmnop');

    process.env.EMAIL_PORT = '465';
    delete process.env.EMAIL_SECURE;
    const cfg465 = getSmtpTransportConfig();
    assert.strictEqual(cfg465.port, 465);
    assert.strictEqual(cfg465.secure, true);
    assert.strictEqual(cfg465.connectionTimeout, 6000);
  } finally {
    Object.entries(prev).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }
});

