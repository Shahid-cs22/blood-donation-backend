const mongoose = require('mongoose');

const bloodRequestSchema = new mongoose.Schema(
  {
    requestId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true
    },
    requesterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    requesterName: {
      type: String,
      required: true
    },
    patientName: {
      type: String,
      required: [true, 'Please provide patient name'],
      trim: true
    },
    bloodGroup: {
      type: String,
      required: [true, 'Please select required blood group'],
      enum: ['A+', 'A-', 'A1+', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
    },
    unitsRequired: {
      type: Number,
      required: [true, 'Please specify units required'],
      min: [1, 'At least 1 unit required'],
      max: [20, 'Units cannot exceed 20 per request']
    },
    hospitalName: {
      type: String,
      required: [true, 'Please provide hospital name'],
      trim: true
    },
    hospitalLocation: {
      type: String,
      required: [true, 'Please provide hospital address / location'],
      trim: true
    },
    district: {
      type: String,
      required: [true, 'Please provide district'],
      trim: true
    },
    city: {
      type: String,
      required: [true, 'Please provide city'],
      trim: true
    },
    requiredDate: {
      type: Date,
      required: [true, 'Please provide required date']
    },
    requiredTime: {
      type: String,
      default: ''
    },
    contactPerson: {
      type: String,
      required: [true, 'Please provide contact person name'],
      trim: true
    },
    contactNumber: {
      type: String,
      required: [true, 'Please provide contact phone number'],
      trim: true
    },
    emergencyDescription: {
      type: String,
      required: [true, 'Please provide emergency description / condition'],
      trim: true
    },
    priority: {
      type: String,
      enum: ['Normal', 'Urgent', 'Critical'],
      default: 'Urgent'
    },
    status: {
      type: String,
      enum: ['Pending', 'Approved', 'Donor Found', 'In Progress', 'Fulfilled', 'Cancelled', 'Rejected'],
      default: 'Pending'
    },
    matchedDonors: [
      {
        donorId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Donor'
        },
        notifiedAt: {
          type: Date,
          default: Date.now
        },
        response: {
          type: String,
          enum: ['Notified', 'Accepted', 'Declined'],
          default: 'Notified'
        }
      }
    ],
    notes: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

bloodRequestSchema.index({ requesterId: 1, createdAt: -1 });
bloodRequestSchema.index({ bloodGroup: 1, status: 1 });
bloodRequestSchema.index({ priority: 1, status: 1 });
bloodRequestSchema.index({ district: 1, city: 1 });

module.exports = mongoose.model('BloodRequest', bloodRequestSchema);

