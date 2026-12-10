const crypto = require('crypto');
const Donation = require('../models/Donation');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const { calculateAge, normalizeDonorGender } = require('../services/donorImportService');
const { buildCaseInsensitiveRegex } = require('../utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../utils/query');

// Helper to generate unique Donation ID: DON-YYYY-XXXX
const generateDonationId = () => {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `DON-${year}-${rand}`;
};

// Recompute totalDonations and latest lastDonationDate from Completed donations
const syncDonorStats = async (donorId) => {
  if (!donorId) return;
  const completed = await Donation.find({ donorId, status: 'Completed' })
    .sort({ donationDate: -1 })
    .select('donationDate')
    .lean();

  await Donor.findByIdAndUpdate(donorId, {
    totalDonations: completed.length,
    lastDonationDate: completed[0]?.donationDate || null
  });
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

    const parsedDate = new Date(donationDate);
    if (Number.isNaN(parsedDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid donation date.'
      });
    }

    const bloodType = sanitizeScalarFilter(bloodGroup) || (donor ? donor.bloodGroup : '');
    if (!bloodType) {
      return res.status(400).json({
        success: false,
        message: 'Please specify your blood group.'
      });
    }

    let donorId;
    if (donor) {
      donorId = donor._id;
    } else {
      const dob = req.user.dateOfBirth ? new Date(req.user.dateOfBirth) : null;
      const computedAge = dob ? calculateAge(dob) : NaN;
      if (!dob || Number.isNaN(computedAge) || computedAge < 18 || computedAge > 65) {
        return res.status(400).json({
          success: false,
          message: 'Eligible donor age (18-65) is required. Please complete your Donor Registration profile first.'
        });
      }

      donor = await Donor.create({
        userId: req.user._id,
        name: req.user.name,
        email: req.user.email,
        mobileNumber: req.user.mobileNumber,
        bloodGroup: bloodType,
        dateOfBirth: dob,
        age: computedAge,
        gender: normalizeDonorGender(req.user.gender),
        district: String(donationLocation).trim(),
        city: String(donationLocation).trim()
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
      donationDate: parsedDate,
      donationLocation: String(donationLocation).trim(),
      hospitalName: String(hospitalName).trim(),
      donationType,
      units: Math.max(1, Math.min(5, parseInt(units, 10) || 1)),
      status: 'Scheduled',
      notes
    });

    await Notification.create({
      recipientId: req.user._id,
      title: 'Donation Scheduled',
      message: `Your donation appointment (${donationId}) at ${donation.hospitalName} is scheduled for ${parsedDate.toLocaleDateString()}.`,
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
    const status = sanitizeScalarFilter(req.query.status);
    const bloodGroup = sanitizeScalarFilter(req.query.bloodGroup);
    const search = sanitizeScalarFilter(req.query.search);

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

    const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit, {
      defaultLimit: 20,
      maxLimit: 100
    });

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
        message: 'Forbidden: You do not have permission to modify another user\'s donation record.'
      });
    }

    if (['Completed', 'Cancelled'].includes(donation.status) && !isAdmin) {
      return res.status(400).json({
        success: false,
        message: `${donation.status} donation records cannot be modified.`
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

    if (donationDate !== undefined) {
      const parsed = new Date(donationDate);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ success: false, message: 'Please provide a valid donation date.' });
      }
      donation.donationDate = parsed;
    }
    if (donationLocation) donation.donationLocation = String(donationLocation).trim();
    if (hospitalName) donation.hospitalName = String(hospitalName).trim();
    if (donationType) donation.donationType = donationType;
    if (units) donation.units = Math.max(1, Math.min(5, parseInt(units, 10) || 1));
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
    const status = sanitizeScalarFilter(req.body.status);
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

    const isOwner = donation.userId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to update this donation status.'
      });
    }

    if (!isAdmin) {
      if (status === 'Completed') {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. Only administrators can mark a donation Completed and issue certificates.'
        });
      }
      if (['Completed', 'Cancelled'].includes(donation.status)) {
        return res.status(400).json({
          success: false,
          message: `${donation.status} donation appointments cannot be changed.`
        });
      }
      if (!['Confirmed', 'Cancelled'].includes(status)) {
        return res.status(403).json({
          success: false,
          message: 'You can only confirm or cancel an active scheduled donation.'
        });
      }
    }

    const previousStatus = donation.status;
    let updatedDonation;

    if (status === 'Completed') {
      const year = new Date().getFullYear();
      const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
      const certCode = donation.certificateNumber || `CERT-${year}-${rand}`;

      updatedDonation = await Donation.findOneAndUpdate(
        { _id: donation._id, status: { $ne: 'Completed' } },
        { status: 'Completed', certificateNumber: certCode },
        { new: true }
      );

      if (!updatedDonation) {
        return res.status(200).json({
          success: true,
          message: 'Donation is already marked Completed.',
          donation
        });
      }

      await syncDonorStats(updatedDonation.donorId);

      await Notification.create({
        recipientId: updatedDonation.userId,
        title: 'Donation Completed! 🎉',
        message: `Thank you for saving lives! Your donation ${updatedDonation.donationId} has been verified. Certificate #${updatedDonation.certificateNumber} is now ready.`,
        type: 'donation',
        link: '/dashboard'
      });
    } else {
      donation.status = status;
      updatedDonation = await donation.save();

      if (previousStatus === 'Completed') {
        await syncDonorStats(updatedDonation.donorId);
      }
    }

    res.status(200).json({
      success: true,
      message: `Donation status updated to ${status}.`,
      donation: updatedDonation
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

    if (donation.status === 'Completed' && !isAdmin) {
      return res.status(400).json({
        success: false,
        message: 'Completed donations cannot be cancelled.'
      });
    }

    const wasCompleted = donation.status === 'Completed';
    donation.status = 'Cancelled';
    await donation.save();

    if (wasCompleted) {
      await syncDonorStats(donation.donorId);
    }

    res.status(200).json({
      success: true,
      message: 'Donation appointment cancelled successfully.'
    });
  } catch (error) {
    next(error);
  }
};
