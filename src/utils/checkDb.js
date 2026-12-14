#!/usr/bin/env node

/**
 * Verify MongoDB connectivity, collection counts, indexes across all 10 models,
 * and perform a self-cleaning OTP create/fetch/delete round-trip check.
 * Usage: npm run db:check
 */

const path = require('path');
const assert = require('node:assert');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const User = require('../models/User');
const Donor = require('../models/Donor');
const Donation = require('../models/Donation');
const BloodRequest = require('../models/BloodRequest');
const DonationCamp = require('../models/DonationCamp');
const CampRegistration = require('../models/CampRegistration');
const ContactRequest = require('../models/ContactRequest');
const Notification = require('../models/Notification');
const OTP = require('../models/OTP');
const Announcement = require('../models/Announcement');

const MODELS = [
  ['User', User],
  ['Donor', Donor],
  ['Donation', Donation],
  ['BloodRequest', BloodRequest],
  ['DonationCamp', DonationCamp],
  ['CampRegistration', CampRegistration],
  ['ContactRequest', ContactRequest],
  ['Notification', Notification],
  ['OTP', OTP],
  ['Announcement', Announcement]
];

async function runDbCheck() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not configured in environment.');
  }

  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\n✅ Connected to MongoDB [${mongoose.connection.name}] (${mongoose.connection.host})`);

  try {
    for (const [label, Model] of MODELS) {
      const [count, indexes] = await Promise.all([
        Model.countDocuments(),
        Model.collection.indexes()
      ]);
      console.log(`   - ${label} (${Model.collection.collectionName}): ${count} docs, indexes: ${indexes.map((i) => i.name).join(', ')}`);
    }

    // Self-cleaning OTP write + fetch + delete verification
    const probeEmail = `db_check_${Date.now()}@example.com`;
    const probeOtp = '918273';
    try {
      await OTP.create({ email: probeEmail, otp: probeOtp, purpose: 'RESET_PASSWORD' });
      const fetched = await OTP.findOne({ email: probeEmail, otp: probeOtp, purpose: 'RESET_PASSWORD' }).lean();
      assert.ok(fetched && fetched.otp === probeOtp, 'Failed to fetch freshly inserted OTP record');
      console.log('   - OTP round-trip (write -> fetch -> delete): ✅ Passed\n');
    } finally {
      await OTP.deleteMany({ email: probeEmail });
    }
  } finally {
    await mongoose.disconnect();
  }
}

runDbCheck().catch((err) => {
  console.error('❌ DB check failed:', err.message);
  process.exit(1);
});
