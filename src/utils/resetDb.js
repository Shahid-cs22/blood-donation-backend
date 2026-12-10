const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

const User = require('../models/User');
const Donor = require('../models/Donor');
const Donation = require('../models/Donation');
const BloodRequest = require('../models/BloodRequest');
const DonationCamp = require('../models/DonationCamp');
const CampRegistration = require('../models/CampRegistration');
const Notification = require('../models/Notification');
const OTP = require('../models/OTP');
const ContactRequest = require('../models/ContactRequest');

const resetDatabase = async () => {
  try {
    console.log('🧹 Connecting to MongoDB Atlas to purge sample data and initialize admin...');
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ Connected to MongoDB Atlas');

    // 1. Remove all sample data from every collection
    console.log('🗑️  Deleting all existing records from collections...');
    await Promise.all([
      User.deleteMany({}),
      Donor.deleteMany({}),
      Donation.deleteMany({}),
      BloodRequest.deleteMany({}),
      DonationCamp.deleteMany({}),
      CampRegistration.deleteMany({}),
      Notification.deleteMany({}),
      OTP.deleteMany({}),
      ContactRequest.deleteMany({})
    ]);
    console.log('✅ All sample records successfully removed.');

    // 2. Create the exact requested admin account
    const adminEmail = process.env.ADMIN_INITIAL_EMAIL || 'admin@bloodhero.org';
    const adminPassword = process.env.ADMIN_INITIAL_PASSWORD || 'Admin@123456';
    console.log(`👑 Creating initial Admin account: ${adminEmail}...`);
    const admin = await User.create({
      name: 'System Administrator',
      email: adminEmail,
      mobileNumber: '+91 98401 23456',
      password: adminPassword, // pre-save hook in User model hashes with bcrypt
      dateOfBirth: new Date('2000-01-01'),
      gender: 'Male',
      location: {
        state: 'Tamil Nadu',
        district: 'Chennai',
        city: 'Chennai',
        address: 'Central Administration'
      },
      role: 'admin',
      isEmailVerified: true,
      termsAgreed: true
    });

    console.log('\n======================================================');
    console.log('🎉 DATABASE CLEANED & ADMIN INITIALIZED SUCCESSFULLY!');
    console.log('======================================================');
    console.log(`Admin Name:     ${admin.name}`);
    console.log(`Admin Email:    ${admin.email}`);
    console.log(`Admin Password: [configured via ADMIN_INITIAL_PASSWORD or default]`);
    console.log(`Role:           ${admin.role}`);
    console.log(`Email Verified: ${admin.isEmailVerified}`);
    console.log('All sample data (donors, requests, camps) have been purged.');
    console.log('======================================================\n');

    process.exit(0);
  } catch (error) {
    console.error('❌ Reset Error:', error);
    process.exit(1);
  }
};

resetDatabase();

