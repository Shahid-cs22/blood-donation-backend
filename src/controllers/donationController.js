const crypto = require('crypto');
const Donation = require('../models/Donation');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const { calculateAge, normalizeDonorGender } = require('../services/donorImportService');
const { buildCaseInsensitiveRegex } = require('../utils/regex');

// Helper to generate unique Donation ID: DON-YYYY-XXXX
const generateDonationId = () => {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `DON-${year}-${rand}`;
};

/**
 * @desc    Schedule or Register a new Donation
 * @route   POST /api/donations
 * @access  Private (Verified)
 */
exports.createDonation = async (req, res, next) => {
  try {
    let donor = await Donor.findOne({ userId: req.user._id });

    const {
      bloodGroup,
      donationDate,
      donationLocation,
      hospitalName,
      donationType = 'Whole Blood',
      units = 1,
      notes = ''
    } = req.body;

    if (!donationDate || !donationLocation || !hospitalName) {
      return res.status(400).json({
        success: false,
        message: 'Please provide donation date, location, and hospital/center name.'
      });
    }

    const bloodType = bloodGroup || (donor ? donor.bloodGroup : null);
    if (!bloodType) {
      return res.status(400).json({
        success: false,
        message: 'Please specify your blood group.'
      });
    }

    // If no donor profile yet, create a basic donor record or use existing
    let donorId;
    if (donor) {
      donorId = donor._id;
    } else {
      const dob = req.user.dateOfBirth || new Date('2000-01-01');
      const computedAge = calculateAge(dob);
      const validAge = !Number.isNaN(computedAge) && computedAge >= 18 && computedAge <= 65 ? computedAge : 24;

      donor = await Donor.create({
        userId: req.user._id,
        name: req.user.name,
        email: req.user.email,
        mobileNumber: req.user.mobileNumber,
        bloodGroup: bloodType,
        dateOfBirth: dob,
        age: validAge,
        gender: normalizeDonorGender(req.user.gender),
        district: donationLocation,
        city: donationLocation
      });
      donorId = donor._id;
    }

    const donationId = generateDonationId();

    const donation = await Donation.create({
      donationId,
      donorId,
      userId: req.user._id,
      donorName: req.user.name,
      bloodGroup: bloodType,
      donationDate,
      donationLocation,
      hospitalName,
      donationType,
      units: parseInt(units, 10) || 1,
      status: 'Scheduled',
      notes
    });

    // Create In-App Notification
    await Notification.create({
      recipientId: req.user._id,
      title: 'Donation Scheduled',
      message: `Your donation appointment (${donationId}) at ${hospitalName} is scheduled for ${new Date(donationDate).toLocaleDateString()}.`,
      type: 'donation',
      link: '/dashboard'
    });

    res.status(201).json({
      success: true,
      message: 'Donation appointment scheduled successfully!',
      donation
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Current User's Donations
 * @route   GET /api/donations/me
 * @access  Private
 */
exports.getMyDonations = async (req, res, next) => {
  try {
    const donations = await Donation.find({ userId: req.user._id }).sort({ donationDate: -1 });

    const totalDonations = donations.length;
    const completedDonations = donations.filter(d => d.status === 'Completed').length;
    const upcomingDonations = donations.filter(d => d.status === 'Scheduled').length;

    res.status(200).json({
      success: true,
      count: totalDonations,
      stats: {
        total: totalDonations,
        completed: completedDonations,
        upcoming: upcomingDonations
      },
      donations
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get All Donations (Admin only)
 * @route   GET /api/donations
 * @access  Private (Admin)
 */
exports.getAllDonations = async (req, res, next) => {
  try {
    const { status, bloodGroup, search, page = 1, limit = 20 } = req.query;

    const query = {};
    if (status && status !== 'All') query.status = status;
    if (bloodGroup && bloodGroup !== 'All') query.bloodGroup = bloodGroup;
    if (search) {
      const searchRegex = buildCaseInsensitiveRegex(search);
      query.$or = [
        { donorName: { $regex: searchRegex } },
        { hospitalName: { $regex: searchRegex } },
        { donationId: { $regex: searchRegex } }
      ];
    }

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 20;
    const skip = (pageNum - 1) * limitNum;

    const total = await Donation.countDocuments(query);
    const donations = await Donation.find(query)
      .sort({ donationDate: -1 })
      .skip(skip)
      .limit(limitNum);

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      donations
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Donation by ID (Strict Ownership / Admin check)
 * @route   GET /api/donations/:id
 * @access  Private
 */
exports.getDonationById = async (req, res, next) => {
  try {
    const donation = await Donation.findById(req.params.id);
    if (!donation) {
      return res.status(404).json({
        success: false,
        message: 'Donation record not found.'
      });
    }

    // CRITICAL OWNERSHIP CHECK
    const isOwner = donation.userId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You cannot view another user\'s donation record.'
      });
    }

    res.status(200).json({
      success: true,
      donation
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update Donation Details (Strict Ownership / Admin)
 * @route   PUT /api/donations/:id
 * @access  Private
 */
exports.updateMyDonation = async (req, res, next) => {
  try {
    let donation = await Donation.findById(req.params.id);
    if (!donation) {
      return res.status(404).json({
        success: false,
        message: 'Donation record not found.'
      });
    }

    // STRICT PERMISSION CHECK: Must be owner or admin
    const isOwner = donation.userId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You do not have permission to modify another user\'s donation record.'
      });
    }

    // Once completed, records cannot be edited by normal users
    if (donation.status === 'Completed' && !isAdmin) {
      return res.status(400).json({
        success: false,
        message: 'Completed donation records cannot be modified.'
      });
    }

    const {
      donationDate,
      donationLocation,
      hospitalName,
      donationType,
      units,
      notes
    } = req.body;

    if (donationDate) donation.donationDate = donationDate;
    if (donationLocation) donation.donationLocation = donationLocation;
    if (hospitalName) donation.hospitalName = hospitalName;
    if (donationType) donation.donationType = donationType;
    if (units) donation.units = units;
    if (notes !== undefined) donation.notes = notes;

    await donation.save();

    res.status(200).json({
      success: true,
      message: 'Donation record updated successfully.',
      donation
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update Donation Status (Admin or Owner Confirmation)
 * @route   PATCH /api/donations/:id/status
 * @access  Private
 */
exports.updateDonationStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!status || !['Scheduled', 'Confirmed', 'Completed', 'Cancelled'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Valid status is required: Scheduled, Confirmed, Completed, Cancelled'
      });
    }

    const donation = await Donation.findById(req.params.id);
    if (!donation) {
      return res.status(404).json({
        success: false,
        message: 'Donation record not found.'
      });
    }

    // Permissions check: User can cancel/confirm their own; Admin can do all
    const isOwner = donation.userId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to update this donation status.'
      });
    }

    if (status === 'Completed' && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only administrators can mark a donation Completed and issue certificates.'
      });
    }

    donation.status = status;

    // If marked completed, update donor stats & generate certificate
    if (status === 'Completed' && !donation.certificateNumber) {
      const year = new Date().getFullYear();
      const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
      donation.certificateNumber = `CERT-${year}-${rand}`;

      // Update donor record
      await Donor.findByIdAndUpdate(donation.donorId, {
        $inc: { totalDonations: 1 },
        lastDonationDate: donation.donationDate || new Date()
      });

      // Notification
      await Notification.create({
        recipientId: donation.userId,
        title: 'Donation Completed! 🎉',
        message: `Thank you for saving lives! Your donation ${donation.donationId} has been verified. Certificate #${donation.certificateNumber} is now ready.`,
        type: 'donation',
        link: '/dashboard'
      });
    }

    await donation.save();

    res.status(200).json({
      success: true,
      message: `Donation status updated to ${status}.`,
      donation
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Cancel My Scheduled Donation
 * @route   DELETE /api/donations/:id
 * @access  Private
 */
exports.cancelMyDonation = async (req, res, next) => {
  try {
    const donation = await Donation.findById(req.params.id);
    if (!donation) {
      return res.status(404).json({
        success: false,
        message: 'Donation record not found.'
      });
    }

    const isOwner = donation.userId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot cancel another user\'s donation.'
      });
    }

    donation.status = 'Cancelled';
    await donation.save();

    res.status(200).json({
      success: true,
      message: 'Donation appointment cancelled successfully.'
    });
  } catch (error) {
    next(error);
  }
};

