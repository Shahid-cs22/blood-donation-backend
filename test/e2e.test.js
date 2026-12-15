const http = require('http');
const assert = require('node:assert');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const User = require('../src/models/User');
const Donor = require('../src/models/Donor');
const Donation = require('../src/models/Donation');
const BloodRequest = require('../src/models/BloodRequest');
const DonationCamp = require('../src/models/DonationCamp');
const CampRegistration = require('../src/models/CampRegistration');
const ContactRequest = require('../src/models/ContactRequest');
const Notification = require('../src/models/Notification');
const OTP = require('../src/models/OTP');
const Announcement = require('../src/models/Announcement');
const { hashOtp } = require('../src/controllers/authController');

const PORT = process.env.PORT || 5000;

const request = (method, urlPath, body = null, token = null) => {
  return new Promise((resolve, reject) => {
    const dataString = body ? JSON.stringify(body) : '';
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (dataString) headers['Content-Length'] = Buffer.byteLength(dataString);

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method,
        headers
      },
      (res) => {
        let resData = '';
        res.on('data', (chunk) => (resData += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(resData) });
          } catch {
            resolve({ status: res.statusCode, raw: resData });
          }
        });
      }
    );
    req.on('error', reject);
    if (dataString) req.write(dataString);
    req.end();
  });
};

async function runE2ETests() {
  console.log('🧪 Starting Full End-to-End Blood Hero Workflow Tests...\n');

  const testEmail = `e2e_user_${Date.now()}@example.com`;
  const adminTestEmail = `e2e_admin_${Date.now()}@example.com`;
  const testPassword = 'TestPassword@123';
  let createdAdminId = null;
  let createdUserId = null;
  let createdDonorId = null;
  let createdRequestId = null;
  let createdDonationId = null;
  let createdCampId = null;
  let createdAnnouncementId = null;
  let createdAdminRequestId = null;
  let createdEmptyRequestId = null;
  let directoryDonor = null;

  await mongoose.connect(process.env.MONGODB_URI);

  try {
    // 1. Health & MongoDB connectivity
    const health = await request('GET', '/api/health');
    assert.strictEqual(health.status, 200, 'Health endpoint should return 200');
    assert.strictEqual(health.data.database, 'connected', 'Database must be connected');
    assert.strictEqual(typeof health.data.emailConfigured, 'boolean', 'Health must expose emailConfigured flag');
    assert.ok(Array.isArray(health.data.emailTransports), 'Health must expose emailTransports array');
    console.log('1. Health & MongoDB Connectivity: ✅ Passed');

    // 2. Temporary E2E Admin Login & Dashboard Analytics
    const tempAdmin = await User.create({
      name: 'E2E Admin',
      email: adminTestEmail,
      mobileNumber: '9876543211',
      password: testPassword,
      role: 'admin',
      isEmailVerified: true,
      termsAgreed: true
    });
    createdAdminId = tempAdmin._id;

    const adminLogin = await request('POST', '/api/auth/login', {
      email: adminTestEmail,
      password: testPassword
    });
    assert.strictEqual(adminLogin.status, 200, `Admin login failed: ${adminLogin.data?.message}`);
    assert.strictEqual(adminLogin.data.user.role, 'admin', 'Admin account must have role=admin');
    const adminToken = adminLogin.data.token;
    console.log('2. Admin Login (E2E Admin): ✅ Passed');

    const adminStats = await request('GET', '/api/admin/dashboard', null, adminToken);
    assert.strictEqual(adminStats.status, 200);
    assert.ok(adminStats.data.stats.totalDonors >= 20, 'Should include the 20 imported donors');
    console.log(`3. Admin Dashboard Stats (Donors: ${adminStats.data.stats.totalDonors}): ✅ Passed`);

    const csvExport = await request('GET', '/api/admin/export/donors', null, adminToken);
    assert.strictEqual(csvExport.status, 200);
    assert.ok(csvExport.raw && csvExport.raw.includes('Name,Blood Group'), 'CSV header missing');
    console.log('4. Authenticated Admin CSV Export: ✅ Passed');

    // 3. Public Donor Directory & A1+ filter
    const allDonors = await request('GET', '/api/donors');
    assert.strictEqual(allDonors.status, 200);
    assert.ok(allDonors.data.total >= 17, 'Should return available donors');

    const a1PlusDonors = await request('GET', '/api/donors?bloodGroup=A1%2B');
    assert.strictEqual(a1PlusDonors.status, 200);
    assert.ok(a1PlusDonors.data.total >= 1, 'Should find A1+ available donor(s)');

    const unavailableIncluded = await request('GET', '/api/donors?bloodGroup=A1%2B&isAvailable=');
    assert.strictEqual(unavailableIncluded.status, 200);
    assert.ok(unavailableIncluded.data.total >= 2, 'Should find both available & unavailable A1+ donors');

    const parenSearch = await request('GET', '/api/donors?search=Farhan(Godson)&isAvailable=');
    assert.strictEqual(parenSearch.status, 200, 'Parentheses search must not throw 500');
    const plusSearch = await request('GET', '/api/donors?search=A%2B&isAvailable=');
    assert.strictEqual(plusSearch.status, 200, 'Plus search must not throw 500');
    console.log('5. Public Donor Directory, A1+ & Safe Regex Filtering: ✅ Passed');

    // 4. User Signup -> OTP Verification -> Login
    const regRes = await request('POST', '/api/auth/register', {
      name: 'E2E Test User',
      email: testEmail,
      mobileNumber: '9876543210',
      password: testPassword,
      dateOfBirth: '1999-05-15',
      gender: 'Prefer not to say',
      location: { state: 'Tamil Nadu', district: 'Kanyakumari', city: 'Nagercoil' }
    });
    assert.strictEqual(regRes.status, 201, `Register failed: ${regRes.data?.message}`);
    createdUserId = regRes.data.userId;

    const otpDoc = await OTP.findOne({ email: testEmail, purpose: 'VERIFY_EMAIL' }).lean();
    assert.ok(otpDoc && otpDoc.otp, 'OTP record must exist in MongoDB');
    assert.match(otpDoc.otp, /^[a-f0-9]{64}$/, 'Stored OTP must be an HMAC-SHA256 hex digest');

    const knownVerifyOtp = '482913';
    await OTP.updateOne(
      { _id: otpDoc._id },
      { $set: { otp: hashOtp(testEmail, 'VERIFY_EMAIL', knownVerifyOtp), attempts: 0 } }
    );

    const wrongVerifyRes = await request('POST', '/api/auth/verify-email', {
      email: testEmail,
      otp: '000000'
    });
    assert.strictEqual(wrongVerifyRes.status, 400, 'Wrong OTP code must fail verification');

    const verifyRes = await request('POST', '/api/auth/verify-email', {
      email: testEmail,
      otp: knownVerifyOtp
    });
    assert.strictEqual(verifyRes.status, 200, `Verify OTP failed: ${verifyRes.data?.message}`);
    assert.strictEqual(await OTP.findOne({ _id: otpDoc._id }), null, 'Verified OTP must be deleted atomically');
    const userToken = verifyRes.data.token;
    assert.ok(userToken, 'JWT token must be issued after verification');
    console.log('6. Signup & OTP Email Verification: ✅ Passed');

    // 5. Donor Enrollment (including Prefer not to say normalization & A1+)
    const donorRes = await request(
      'POST',
      '/api/donors',
      {
        bloodGroup: 'A1+',
        dateOfBirth: '1999-05-15',
        district: 'Kanyakumari',
        city: 'Nagercoil',
        bio: 'E2E test donor'
      },
      userToken
    );
    assert.strictEqual(donorRes.status, 201, `Donor registration failed: ${donorRes.data?.message}`);
    assert.strictEqual(donorRes.data.donor.gender, 'Not Specified');
    createdDonorId = donorRes.data.donor._id;

    // 5b. Donor Self-Edit (DOB with age recalc, Phone, Blood Group) & Admin Donor Edit
    const selfEditRes = await request(
      'PUT',
      '/api/donors/me',
      {
        dateOfBirth: '1995-04-10',
        mobileNumber: '9123456789',
        bloodGroup: 'B+'
      },
      userToken
    );
    assert.strictEqual(selfEditRes.status, 200, `Self donor edit failed: ${selfEditRes.data?.message}`);
    assert.strictEqual(selfEditRes.data.donor.mobileNumber, '9123456789');
    assert.strictEqual(selfEditRes.data.donor.bloodGroup, 'B+');
    assert.strictEqual(selfEditRes.data.donor.age, 31, 'Age must be recalculated from new DOB');

    const adminEditRes = await request(
      'PUT',
      `/api/admin/donors/${createdDonorId}`,
      {
        bloodGroup: 'A1+',
        city: 'Eathamozhi'
      },
      adminToken
    );
    assert.strictEqual(adminEditRes.status, 200, `Admin donor edit failed: ${adminEditRes.data?.message}`);
    assert.strictEqual(adminEditRes.data.donor.bloodGroup, 'A1+');
    assert.strictEqual(adminEditRes.data.donor.city, 'Eathamozhi');
    console.log('7. Donor Enrollment + Self & Admin Profile Edits: ✅ Passed');

    // 6. Exact Blood Group Request Matching (Admin B+, User A1+, Duplicate Idempotency, 0-Match & Invalid Validation)
    const adminBPlusReqPayload = {
      patientName: 'E2E B+ Patient',
      bloodGroup: 'B+',
      unitsRequired: 2,
      hospitalName: 'Kanyakumari Medical Center',
      hospitalLocation: 'Near Vadasery Bus Stand, Nagercoil',
      district: 'Kanyakumari',
      city: 'Nagercoil',
      requiredDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
      contactPerson: 'Test Attender',
      contactNumber: '9876543210',
      emergencyDescription: 'E2E exact B+ notification verification',
      priority: 'Urgent'
    };

    const adminReqRes = await request('POST', '/api/blood-requests', adminBPlusReqPayload, adminToken);
    assert.strictEqual(adminReqRes.status, 201, `Admin B+ request failed: ${adminReqRes.data?.message}`);
    assert.ok(adminReqRes.data.matchedDonorsCount >= 1, 'Live DB has active B+ donors to match');
    createdAdminRequestId = adminReqRes.data.bloodRequest._id;

    const matchedBPlusIds = (adminReqRes.data.bloodRequest.matchedDonors || []).map((m) => m.donorId);
    const matchedBPlusDocs = await Donor.find({ _id: { $in: matchedBPlusIds } }).select('bloodGroup status isAvailable').lean();
    assert.ok(matchedBPlusDocs.length >= 1, 'Matched B+ donors must exist in DB');
    assert.ok(
      matchedBPlusDocs.every((d) => d.bloodGroup === 'B+' && d.status === 'active' && d.isAvailable === true),
      `Every matched donor for B+ request must be active & exact B+, got: ${JSON.stringify(matchedBPlusDocs)}`
    );

    const dupReqRes = await request('POST', '/api/blood-requests', adminBPlusReqPayload, adminToken);
    assert.strictEqual(dupReqRes.status, 200, 'Duplicate rapid B+ submission must return existing request with 200');
    assert.strictEqual(dupReqRes.data.deduplicated, true);
    assert.strictEqual(dupReqRes.data.notificationsSentNow, 0);

    const reqRes = await request(
      'POST',
      '/api/blood-requests',
      {
        patientName: 'E2E A1+ Patient',
        bloodGroup: 'A1+',
        unitsRequired: 1,
        hospitalName: 'Kanyakumari Medical Center',
        hospitalLocation: 'Nagercoil',
        district: 'Kanyakumari',
        city: 'Nagercoil',
        requiredDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
        contactPerson: 'Test Attender',
        contactNumber: '9876543210',
        emergencyDescription: 'E2E automated exact A1+ verification request',
        priority: 'Urgent'
      },
      userToken
    );
    assert.strictEqual(reqRes.status, 201, `User A1+ request failed: ${reqRes.data?.message}`);
    assert.ok(reqRes.data.matchedDonorsCount >= 1, 'Should match exact A1+ donor');
    createdRequestId = reqRes.data.bloodRequest._id;
    const matchedA1Ids = (reqRes.data.bloodRequest.matchedDonors || []).map((m) => m.donorId);
    const matchedA1Docs = await Donor.find({ _id: { $in: matchedA1Ids } }).select('bloodGroup').lean();
    assert.ok(
      matchedA1Docs.every((d) => d.bloodGroup === 'A1+'),
      `Every matched donor for A1+ request must be exact A1+, got: ${JSON.stringify(matchedA1Docs)}`
    );

    const badGroupRes = await request(
      'POST',
      '/api/blood-requests',
      { ...adminBPlusReqPayload, patientName: 'Invalid Group', bloodGroup: 'B' },
      userToken
    );
    assert.strictEqual(badGroupRes.status, 400, 'Invalid partial blood group must return 400');

    const emptyGroupRes = await request(
      'POST',
      '/api/blood-requests',
      { ...adminBPlusReqPayload, patientName: 'No Donor AB- Patient', bloodGroup: 'AB-' },
      userToken
    );
    assert.strictEqual(emptyGroupRes.status, 201);
    createdEmptyRequestId = emptyGroupRes.data.bloodRequest._id;
    if (emptyGroupRes.data.matchedDonorsCount === 0) {
      assert.strictEqual(emptyGroupRes.data.notificationStatus?.status, 'none_matched');
      assert.match(emptyGroupRes.data.message, /No registered active donors found for AB- blood group/);
    }
    console.log(`8. Exact Blood Group Request Matching (B+: ${adminReqRes.data.matchedDonorsCount}, A1+: ${reqRes.data.matchedDonorsCount}, Dup Guard & Validation): ✅ Passed`);

    // 7. Schedule Donation & Complete with Certificate
    const donRes = await request(
      'POST',
      '/api/donations',
      {
        bloodGroup: 'A1+',
        donationDate: new Date().toISOString().split('T')[0],
        donationLocation: 'Nagercoil',
        hospitalName: 'City Blood Bank'
      },
      userToken
    );
    assert.strictEqual(donRes.status, 201, `Schedule donation failed: ${donRes.data?.message}`);
    createdDonationId = donRes.data.donation._id;

    const selfApproveBlocked = await request(
      'PATCH',
      `/api/blood-requests/${createdRequestId}/status`,
      { status: 'Approved' },
      userToken
    );
    assert.strictEqual(selfApproveBlocked.status, 403, 'Non-admin owner must not self-approve blood request');

    const selfCompleteBlocked = await request(
      'PATCH',
      `/api/donations/${createdDonationId}/status`,
      { status: 'Completed' },
      userToken
    );
    assert.strictEqual(selfCompleteBlocked.status, 403, 'Non-admin owner must not self-complete donation');

    const completeRes = await request(
      'PATCH',
      `/api/donations/${createdDonationId}/status`,
      { status: 'Completed' },
      adminToken
    );
    assert.strictEqual(completeRes.status, 200);
    assert.ok(completeRes.data.donation.certificateNumber.startsWith('CERT-'), 'Certificate should be generated');
    console.log('9. Donation Scheduling & Completion Certificate: ✅ Passed');

    // 8. Contact Request against Imported Directory Donor without userId (+ masking & Admin coordination)
    directoryDonor = await Donor.findOne({ source: 'firebase-rtdb', userId: { $exists: false } }).lean();
    assert.ok(directoryDonor, 'Imported directory donor without userId should exist');
    const crRes = await request(
      'POST',
      '/api/contact-requests',
      {
        donorId: directoryDonor._id,
        patientName: 'E2E Contact Patient',
        bloodGroupRequired: directoryDonor.bloodGroup,
        hospitalName: 'Nagercoil GH',
        urgency: 'Urgent',
        message: 'E2E verification inquiry'
      },
      userToken
    );
    assert.strictEqual(crRes.status, 201, `Directory donor contact request failed: ${crRes.data?.message}`);

    const myCrPending = await request('GET', '/api/contact-requests/me', null, userToken);
    assert.strictEqual(myCrPending.status, 200);
    const pendingOut = myCrPending.data.outgoing.find((c) => c._id === crRes.data.contactRequest._id);
    assert.ok(pendingOut && !pendingOut.donorId.mobileNumber, 'Phone must be masked while Pending');

    const adminCrList = await request('GET', '/api/contact-requests/admin', null, adminToken);
    assert.strictEqual(adminCrList.status, 200);
    assert.ok(adminCrList.data.requests.some((c) => c._id === crRes.data.contactRequest._id));

    const acceptCr = await request(
      'PATCH',
      `/api/contact-requests/${crRes.data.contactRequest._id}/respond`,
      { status: 'Accepted' },
      adminToken
    );
    assert.strictEqual(acceptCr.status, 200, `Admin accept failed: ${acceptCr.data?.message}`);

    const myCrAccepted = await request('GET', '/api/contact-requests/me', null, userToken);
    const acceptedOut = myCrAccepted.data.outgoing.find((c) => c._id === crRes.data.contactRequest._id);
    assert.strictEqual(acceptedOut.donorId.mobileNumber, directoryDonor.mobileNumber, 'Phone must be revealed after Accepted');
    console.log('10. Contact Request for Directory Donor (Privacy Mask + Admin Accept): ✅ Passed');

    // 9. Camp Creation (Admin, including city->district fallback) & User Registration / Cancellation
    const campRes = await request(
      'POST',
      '/api/camps',
      {
        campName: 'E2E Verification Camp',
        description: 'Automated test drive',
        date: new Date(Date.now() + 7 * 86400000).toISOString(),
        startTime: '09:00 AM',
        endTime: '04:00 PM',
        venue: 'Community Hall',
        address: 'Main Road',
        city: 'Nagercoil',
        organizer: 'Blood Hero E2E',
        contactPhone: '9876543210',
        registrationLimit: 50
      },
      adminToken
    );
    assert.strictEqual(campRes.status, 201, `Camp creation failed: ${campRes.data?.message}`);
    createdCampId = campRes.data.camp._id;

    const campReg = await request('POST', `/api/camps/${createdCampId}/register`, {}, userToken);
    assert.strictEqual(campReg.status, 200, `Camp registration failed: ${campReg.data?.message}`);

    const campCancel = await request('DELETE', `/api/camps/${createdCampId}/register`, null, userToken);
    assert.strictEqual(campCancel.status, 200);
    console.log('11. Camp Creation, Registration & Cancellation: ✅ Passed');

    // 12. Verified Resend Rejection, Forgot Password, Resend Reset OTP, Reset Password & Re-Login
    const badResend = await request('POST', '/api/auth/resend-otp', {
      email: testEmail,
      purpose: 'VERIFY_EMAIL'
    });
    assert.strictEqual(badResend.status, 400, 'Already-verified VERIFY_EMAIL resend must return 400');

    const forgotRes = await request('POST', '/api/auth/forgot-password', { email: testEmail });
    assert.strictEqual(forgotRes.status, 200, `Forgot password failed: ${forgotRes.data?.message}`);

    const throttledResend = await request('POST', '/api/auth/resend-otp', {
      email: testEmail,
      purpose: 'RESET_PASSWORD'
    });
    assert.strictEqual(throttledResend.status, 429, 'Immediate OTP resend within 60s must be throttled');

    await OTP.updateOne(
      { email: testEmail, purpose: 'RESET_PASSWORD' },
      { $set: { sentAt: new Date(Date.now() - 65 * 1000) } }
    );

    const resendResetRes = await request('POST', '/api/auth/resend-otp', {
      email: testEmail,
      purpose: 'RESET_PASSWORD'
    });
    assert.strictEqual(resendResetRes.status, 200, `Resend reset OTP failed: ${resendResetRes.data?.message}`);

    const resetOtpDoc = await OTP.findOne({ email: testEmail, purpose: 'RESET_PASSWORD' }).lean();
    assert.ok(resetOtpDoc && resetOtpDoc.otp, 'Password reset OTP must exist in MongoDB');
    assert.match(resetOtpDoc.otp, /^[a-f0-9]{64}$/, 'Reset OTP must be stored as an HMAC-SHA256 digest');

    const knownResetOtp = '659284';
    await OTP.updateOne(
      { _id: resetOtpDoc._id },
      { $set: { otp: hashOtp(testEmail, 'RESET_PASSWORD', knownResetOtp), attempts: 0 } }
    );

    const newPassword = 'ResetPassword@456';
    const resetRes = await request('POST', '/api/auth/reset-password', {
      email: testEmail,
      otp: knownResetOtp,
      newPassword
    });
    assert.strictEqual(resetRes.status, 200, `Reset password failed: ${resetRes.data?.message}`);
    assert.strictEqual(await OTP.findOne({ _id: resetOtpDoc._id }), null, 'Reset OTP must be deleted after use');

    const reloginRes = await request('POST', '/api/auth/login', {
      email: testEmail,
      password: newPassword
    });
    assert.strictEqual(reloginRes.status, 200, `Login with new password failed: ${reloginRes.data?.message}`);
    console.log('12. Forgot Password, Resend OTP & Password Reset: ✅ Passed');

    // 13. Admin Announcements Route, Validation & DB Integration
    const listAnnRes = await request('GET', '/api/admin/announcements?limit=5', null, adminToken);
    assert.strictEqual(listAnnRes.status, 200, `Admin announcements GET failed: ${listAnnRes.data?.message}`);
    assert.strictEqual(listAnnRes.data.success, true, 'Admin announcements response must have success=true');
    assert.ok(Array.isArray(listAnnRes.data.announcements), 'Admin announcements must return an array');

    const badAnnRes = await request(
      'POST',
      '/api/admin/announcements',
      {
        title: 'E2E Invalid Specific Announcement',
        message: 'Testing validation with empty donorIds array.',
        recipientMode: 'specific',
        donorIds: []
      },
      adminToken
    );
    assert.strictEqual(badAnnRes.status, 400, 'Specific announcement without donorIds must return 400');

    const sendAnnRes = await request(
      'POST',
      '/api/admin/announcements',
      {
        title: 'E2E Urgent Donor Notice',
        message: 'Automated E2E verification for BloodHero announcement pipeline.',
        recipientMode: 'specific',
        donorIds: [createdDonorId]
      },
      adminToken
    );
    assert.ok(
      sendAnnRes.status === 200 || sendAnnRes.status === 502,
      `Expected 200 or 502 (when outbound email suppressed), got ${sendAnnRes.status}: ${sendAnnRes.data?.message}`
    );
    assert.ok(sendAnnRes.data?.announcement?._id, 'Announcement POST must return saved announcement._id');
    createdAnnouncementId = sendAnnRes.data.announcement._id;
    assert.ok(sendAnnRes.data?.summary?.uniqueEmails >= 1, 'Announcement summary must include uniqueEmails >= 1');

    const verifyAnnListRes = await request('GET', '/api/admin/announcements?limit=5', null, adminToken);
    assert.strictEqual(verifyAnnListRes.status, 200);
    assert.ok(
      verifyAnnListRes.data.announcements.some((a) => String(a._id) === String(createdAnnouncementId)),
      'Saved announcement must appear in GET /api/admin/announcements history'
    );

    const dbAnnouncement = await Announcement.findById(createdAnnouncementId).lean();
    assert.ok(dbAnnouncement, 'Announcement document must exist in MongoDB');
    console.log('13. Admin Announcements Route, Validation & DB Integration: ✅ Passed');

    console.log('\n🎉 ALL 13 END-TO-END WORKFLOW TESTS PASSED!');
  } finally {
    // Clean up all test records so production DB stays pristine
    if (createdUserId) {
      await Notification.deleteMany({ recipientId: createdUserId });
      await ContactRequest.deleteMany({ requesterId: createdUserId });
    }
    if (directoryDonor) {
      await Notification.deleteMany({
        type: 'contact',
        message: new RegExp(directoryDonor.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      });
    }
    if (createdCampId) {
      await CampRegistration.deleteMany({ campId: createdCampId });
      await DonationCamp.findByIdAndDelete(createdCampId);
    }
    if (createdAnnouncementId) await Announcement.findByIdAndDelete(createdAnnouncementId);
    if (createdDonationId) await Donation.findByIdAndDelete(createdDonationId);
    await Notification.deleteMany({
      type: 'request',
      message: /E2E (B\+|A1\+) Patient/
    });
    if (createdEmptyRequestId) await BloodRequest.findByIdAndDelete(createdEmptyRequestId);
    if (createdAdminRequestId) await BloodRequest.findByIdAndDelete(createdAdminRequestId);
    if (createdRequestId) await BloodRequest.findByIdAndDelete(createdRequestId);
    if (createdDonorId) await Donor.findByIdAndDelete(createdDonorId);
    if (createdUserId) await User.findByIdAndDelete(createdUserId);
    if (createdAdminId) {
      await Notification.deleteMany({ recipientId: createdAdminId });
      await User.findByIdAndDelete(createdAdminId);
    }
    await OTP.deleteMany({ email: testEmail });
    await mongoose.disconnect();
  }
}

runE2ETests().catch((err) => {
  console.error('❌ E2E Test Failed:', err);
  process.exit(1);
});
