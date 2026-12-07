const mongoose = require('mongoose');

const donationSchema = new mongoose.Schema(
  {
    donationId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true
    },
    donorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Donor',
      required: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true // Owner reference for backend permission check
    },
    donorName: {
      type: String,
      required: true
    },
    bloodGroup: {
      type: String,
      required: true,
      enum: ['A+', 'A-', 'A1+', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
    },
    donationDate: {
      type: Date,
      required: [true, 'Please provide donation date']
    },
    donationLocation: {
      type: String,
      required: [true, 'Please provide donation location / city']
    },
    hospitalName: {
      type: String,
      required: [true, 'Please provide hospital or donation center name']
    },
    donationType: {
      type: String,
      enum: ['Whole Blood', 'Platelets', 'Plasma', 'Red Blood Cells'],
      default: 'Whole Blood'
    },
    units: {
      type: Number,
      default: 1,
      min: 1,
      max: 5
    },
    status: {
      type: String,
      enum: ['Scheduled', 'Confirmed', 'Completed', 'Cancelled'],
      default: 'Scheduled'
    },
    certificateNumber: {
      type: String,
      default: ''
    },
    notes: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

donationSchema.index({ userId: 1, donationDate: -1 });
donationSchema.index({ donorId: 1 });
donationSchema.index({ status: 1 });

module.exports = mongoose.model('Donation', donationSchema);

