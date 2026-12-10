const mongoose = require('mongoose');

const otpSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true
    },
    otp: {
      type: String,
      required: true
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
      max: 5
    },
    sentAt: {
      type: Date,
      default: Date.now
    },
    purpose: {
      type: String,
      enum: ['VERIFY_EMAIL', 'LOGIN_2FA', 'RESET_PASSWORD'],
      default: 'VERIFY_EMAIL'
    },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 600 // Auto-deleted after 10 minutes (TTL index)
    }
  }
);

otpSchema.index({ email: 1, purpose: 1 });

module.exports = mongoose.model('OTP', otpSchema);

