const mongoose = require('mongoose');

const announcementSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Please provide an announcement title'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters']
    },
    message: {
      type: String,
      required: [true, 'Please provide an announcement message'],
      trim: true,
      maxlength: [5000, 'Message cannot exceed 5000 characters']
    },
    recipientMode: {
      type: String,
      enum: ['all', 'specific'],
      required: true,
      default: 'all'
    },
    bloodGroupFilter: {
      type: String,
      default: 'All',
      trim: true
    },
    recipientCount: {
      type: Number,
      default: 0,
      min: 0
    },
    emailedCount: {
      type: Number,
      default: 0,
      min: 0
    },
    failedCount: {
      type: Number,
      default: 0,
      min: 0
    },
    skippedNoEmailCount: {
      type: Number,
      default: 0,
      min: 0
    },
    sentBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    timestamps: true
  }
);

announcementSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Announcement', announcementSchema);
