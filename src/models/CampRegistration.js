const mongoose = require('mongoose');

const campRegistrationSchema = new mongoose.Schema(
  {
    campId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DonationCamp',
      required: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    donorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Donor',
      default: null
    },
    participantName: {
      type: String,
      required: true
    },
    participantEmail: {
      type: String,
      required: true
    },
    participantPhone: {
      type: String,
      required: true
    },
    bloodGroup: {
      type: String,
      default: ''
    },
    status: {
      type: String,
      enum: ['Registered', 'Attended', 'Cancelled'],
      default: 'Registered'
    }
  },
  {
    timestamps: true
  }
);

// Prevent duplicate camp registrations per user
campRegistrationSchema.index({ campId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('CampRegistration', campRegistrationSchema);

