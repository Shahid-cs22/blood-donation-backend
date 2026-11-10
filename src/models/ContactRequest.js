const mongoose = require('mongoose');

const contactRequestSchema = new mongoose.Schema(
  {
    donorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Donor',
      required: true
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
    requesterPhone: {
      type: String,
      required: true
    },
    requesterEmail: {
      type: String,
      required: true
    },
    patientName: {
      type: String,
      required: true
    },
    bloodGroupRequired: {
      type: String,
      required: true
    },
    hospitalName: {
      type: String,
      required: true
    },
    urgency: {
      type: String,
      enum: ['Normal', 'Urgent', 'Critical'],
      default: 'Urgent'
    },
    message: {
      type: String,
      required: true
    },
    status: {
      type: String,
      enum: ['Pending', 'Accepted', 'Declined'],
      default: 'Pending'
    },
    donorResponseNotes: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

contactRequestSchema.index({ donorId: 1, status: 1 });
contactRequestSchema.index({ requesterId: 1 });

module.exports = mongoose.model('ContactRequest', contactRequestSchema);

