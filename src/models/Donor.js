const mongoose = require('mongoose');

const donorSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true // Strictly enforces 1 User -> 1 Donor Profile
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true
    },
    mobileNumber: {
      type: String,
      required: true,
      trim: true
    },
    bloodGroup: {
      type: String,
      required: [true, 'Please select a blood group'],
      enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
    },
    dateOfBirth: {
      type: Date,
      required: [true, 'Please provide date of birth']
    },
    age: {
      type: Number,
      required: true,
      min: [18, 'Must be at least 18 years old to donate blood'],
      max: [65, 'Maximum age for regular blood donation is 65']
    },
    gender: {
      type: String,
      enum: ['Male', 'Female', 'Other'],
      required: true
    },
    profileImage: {
      type: String,
      default: ''
    },
    state: {
      type: String,
      default: ''
    },
    district: {
      type: String,
      required: [true, 'Please provide district / county']
    },
    city: {
      type: String,
      required: [true, 'Please provide city']
    },
    area: {
      type: String,
      default: ''
    },
    lastDonationDate: {
      type: Date,
      default: null
    },
    isAvailable: {
      type: Boolean,
      default: true
    },
    preferredContact: {
      type: String,
      enum: ['Phone', 'WhatsApp', 'Email', 'In-App Request'],
      default: 'In-App Request'
    },
    bio: {
      type: String,
      maxlength: [300, 'Bio cannot exceed 300 characters'],
      default: ''
    },
    totalDonations: {
      type: Number,
      default: 0
    },
    status: {
      type: String,
      enum: ['active', 'paused', 'deactivated'],
      default: 'active'
    },
    verificationStatus: {
      type: String,
      enum: ['verified', 'pending', 'rejected'],
      default: 'verified'
    }
  },
  {
    timestamps: true
  }
);

// Compound indexes for performant donor search
donorSchema.index({ bloodGroup: 1, isAvailable: 1, status: 1 });
donorSchema.index({ district: 1, bloodGroup: 1 });
donorSchema.index({ city: 1, bloodGroup: 1 });

module.exports = mongoose.model('Donor', donorSchema);

