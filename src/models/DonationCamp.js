const mongoose = require('mongoose');

const donationCampSchema = new mongoose.Schema(
  {
    campName: {
      type: String,
      required: [true, 'Please provide camp name'],
      trim: true
    },
    description: {
      type: String,
      required: [true, 'Please provide camp description'],
      trim: true
    },
    bannerImage: {
      type: String,
      default: ''
    },
    date: {
      type: Date,
      required: [true, 'Please provide camp date']
    },
    startTime: {
      type: String,
      required: [true, 'Please provide start time']
    },
    endTime: {
      type: String,
      required: [true, 'Please provide end time']
    },
    venue: {
      type: String,
      required: [true, 'Please provide venue name'],
      trim: true
    },
    address: {
      type: String,
      required: [true, 'Please provide full venue address'],
      trim: true
    },
    city: {
      type: String,
      required: [true, 'Please provide city'],
      trim: true
    },
    district: {
      type: String,
      required: [true, 'Please provide district'],
      trim: true
    },
    state: {
      type: String,
      default: ''
    },
    organizer: {
      type: String,
      required: [true, 'Please provide organizer organization / name'],
      trim: true
    },
    contactPhone: {
      type: String,
      required: [true, 'Please provide organizer phone number'],
      trim: true
    },
    contactEmail: {
      type: String,
      trim: true,
      lowercase: true
    },
    registrationLimit: {
      type: Number,
      default: 100
    },
    registeredCount: {
      type: Number,
      default: 0,
      min: 0
    },
    status: {
      type: String,
      enum: ['Upcoming', 'Active', 'Completed', 'Cancelled'],
      default: 'Upcoming'
    }
  },
  {
    timestamps: true
  }
);

donationCampSchema.index({ date: 1, status: 1 });
donationCampSchema.index({ city: 1, district: 1 });

module.exports = mongoose.model('DonationCamp', donationCampSchema);

