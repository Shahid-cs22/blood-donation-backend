const mongoose = require('mongoose');

const donorSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false
    },
    externalId: {
      type: String,
      trim: true
    },
    source: {
      type: String,
      default: 'app'
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: false,
      trim: true,
      lowercase: true,
      default: ''
    },
    mobileNumber: {
      type: String,
      required: true,
      trim: true
    },
    bloodGroup: {
      type: String,
      required: [true, 'Please select a blood group'],
      enum: ['A+', 'A-', 'A1+', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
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
      enum: ['Male', 'Female', 'Other', 'Not Specified'],
      default: 'Not Specified'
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

// Compound & partial unique indexes for performant donor search and directory imports
donorSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } }
);
donorSchema.index(
  { externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } }
);
donorSchema.index({ bloodGroup: 1, isAvailable: 1, status: 1 });
donorSchema.index({ district: 1, bloodGroup: 1 });
donorSchema.index({ city: 1, bloodGroup: 1 });

module.exports = mongoose.model('Donor', donorSchema);

