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

const seedAdminOnly = async () => {
  try {
    console.log('🌱 Connecting to MongoDB Atlas...');
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ Connected to MongoDB Atlas');

    const adminEmail = process.env.ADMIN_INITIAL_EMAIL || 'admin@bloodhero.org';
    const adminPassword = process.env.ADMIN_INITIAL_PASSWORD || 'Admin@123456';

    // Purge any residual sample data
    console.log('🧹 Purging any dummy / sample records...');
    await Promise.all([
      Donor.deleteMany({}),
      Donation.deleteMany({}),
      BloodRequest.deleteMany({}),
      DonationCamp.deleteMany({}),
      CampRegistration.deleteMany({}),
      Notification.deleteMany({}),
      OTP.deleteMany({}),
      ContactRequest.deleteMany({}),
      User.deleteMany({ email: { $ne: adminEmail } })
    ]);

    // Check or create admin
    let admin = await User.findOne({ email: adminEmail });
    if (!admin) {
      admin = await User.create({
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
      console.log(`👑 Admin user created: ${adminEmail}`);
    } else {
      admin.password = adminPassword;
      admin.role = 'admin';
      admin.isEmailVerified = true;
      await admin.save();
      console.log('ℹ️ Admin user credentials verified and updated.');
    }

    console.log('\n======================================================');
    console.log('🎉 SYSTEM READY - PRODUCTION STATE INITIALIZED!');
    console.log('======================================================');
    console.log(`Admin Email:    ${admin.email}`);
    console.log('Admin Password: [configured via ADMIN_INITIAL_PASSWORD or default]');
    console.log('Role:           admin');
    console.log('Status:         Email Verified (Active)');
    console.log('Sample Data:    Completely Removed (Clean State)');
    console.log('======================================================\n');

    process.exit(0);
  } catch (error) {
    console.error('❌ Seeding Error:', error);
    process.exit(1);
  }
};

seedAdminOnly();
