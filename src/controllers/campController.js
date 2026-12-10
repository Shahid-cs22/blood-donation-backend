const DonationCamp = require('../models/DonationCamp');
const CampRegistration = require('../models/CampRegistration');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const { buildCaseInsensitiveRegex } = require('../utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../utils/query');

const CAMP_EDITABLE_FIELDS = [
  'campName',
  'description',
  'bannerImage',
  'date',
  'startTime',
  'endTime',
  'venue',
  'address',
  'city',
  'district',
  'organizer',
  'contactPhone',
  'contactEmail',
  'registrationLimit',
  'status'
];

/**
 * @desc    Get all donation camps
 * @route   GET /api/camps
 * @access  Public
 */
exports.getCamps = async (req, res, next) => {
  try {
    const status = sanitizeScalarFilter(req.query.status);
    const city = sanitizeScalarFilter(req.query.city);
    const district = sanitizeScalarFilter(req.query.district);

    const query = {};
    if (status && status !== 'All') {
      query.status = status;
    } else {
      query.status = { $in: ['Upcoming', 'Active'] };
    }

    if (city) query.city = { $regex: buildCaseInsensitiveRegex(city) };
    if (district) query.district = { $regex: buildCaseInsensitiveRegex(district) };

    const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit, {
      defaultLimit: 12,
      maxLimit: 100
    });

    const total = await DonationCamp.countDocuments(query);
    const camps = await DonationCamp.find(query)
      .sort({ date: 1 })
      .skip(skip)
      .limit(limitNum);

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      camps
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get donation camp by ID
 * @route   GET /api/camps/:id
 * @access  Public (Optional Auth)
 */
exports.getCampById = async (req, res, next) => {
  try {
    const camp = await DonationCamp.findById(req.params.id);
    if (!camp) {
      return res.status(404).json({
        success: false,
        message: 'Donation camp not found.'
      });
    }

    let isUserRegistered = false;
    if (req.user) {
      const registration = await CampRegistration.findOne({
        campId: camp._id,
        userId: req.user._id,
        status: 'Registered'
      });
      if (registration) isUserRegistered = true;
    }

    res.status(200).json({
      success: true,
      camp,
      isUserRegistered
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Register for a Donation Camp
 * @route   POST /api/camps/:id/register
 * @access  Private (Verified)
 */
exports.registerForCamp = async (req, res, next) => {
  try {
    const camp = await DonationCamp.findById(req.params.id);
    if (!camp) {
      return res.status(404).json({
        success: false,
        message: 'Donation camp not found.'
      });
    }

    if (camp.status === 'Completed' || camp.status === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: `This donation camp is already ${camp.status.toLowerCase()}.`
      });
    }

    const existing = await CampRegistration.findOne({
      campId: camp._id,
      userId: req.user._id
    });

    if (existing && existing.status === 'Registered') {
      return res.status(400).json({
        success: false,
        message: 'You are already registered for this donation camp.'
      });
    }

    if (existing && existing.status === 'Attended') {
      return res.status(400).json({
        success: false,
        message: 'You have already attended this donation camp.'
      });
    }

    // Atomically claim capacity slot before creating/activating registration
    const updatedCamp = await DonationCamp.findOneAndUpdate(
      {
        _id: camp._id,
        status: { $nin: ['Completed', 'Cancelled'] },
        $expr: { $lt: ['$registeredCount', '$registrationLimit'] }
      },
      { $inc: { registeredCount: 1 } },
      { new: true }
    );

    if (!updatedCamp) {
      return res.status(400).json({
        success: false,
        message: 'Registration full! This camp has reached its capacity limit.'
      });
    }

    const donor = await Donor.findOne({ userId: req.user._id });

    try {
      if (existing) {
        existing.status = 'Registered';
        await existing.save();
      } else {
        await CampRegistration.create({
          campId: camp._id,
          userId: req.user._id,
          donorId: donor ? donor._id : null,
          participantName: req.user.name,
          participantEmail: req.user.email,
          participantPhone: req.user.mobileNumber,
          bloodGroup: donor ? donor.bloodGroup : '',
          status: 'Registered'
        });
      }
    } catch (regErr) {
      await DonationCamp.findOneAndUpdate(
        { _id: camp._id, registeredCount: { $gt: 0 } },
        { $inc: { registeredCount: -1 } }
      );
      throw regErr;
    }

    await Notification.create({
      recipientId: req.user._id,
      title: 'Camp Registration Confirmed',
      message: `You are successfully registered for "${updatedCamp.campName}" on ${new Date(updatedCamp.date).toLocaleDateString()} at ${updatedCamp.venue}.`,
      type: 'camp',
      link: '/dashboard'
    });

    res.status(200).json({
      success: true,
      message: `Successfully registered for ${updatedCamp.campName}!`,
      camp: updatedCamp
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Cancel Camp Registration
 * @route   DELETE /api/camps/:id/register
 * @access  Private
 */
exports.cancelCampRegistration = async (req, res, next) => {
  try {
    const camp = await DonationCamp.findById(req.params.id);
    if (camp && ['Completed', 'Cancelled'].includes(camp.status)) {
      return res.status(400).json({
        success: false,
        message: `Registrations cannot be cancelled for a ${camp.status.toLowerCase()} camp.`
      });
    }

    const registration = await CampRegistration.findOneAndUpdate(
      {
        campId: req.params.id,
        userId: req.user._id,
        status: 'Registered'
      },
      { status: 'Cancelled' },
      { new: true }
    );

    if (!registration) {
      return res.status(404).json({
        success: false,
        message: 'Active camp registration not found.'
      });
    }

    await DonationCamp.findOneAndUpdate(
      { _id: req.params.id, registeredCount: { $gt: 0 } },
      { $inc: { registeredCount: -1 } }
    );

    res.status(200).json({
      success: true,
      message: 'Camp registration cancelled.'
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Current User's Camp Registrations
 * @route   GET /api/camps/me/registrations
 * @access  Private
 */
exports.getMyCampRegistrations = async (req, res, next) => {
  try {
    const registrations = await CampRegistration.find({
      userId: req.user._id,
      status: 'Registered'
    }).populate('campId');

    res.status(200).json({
      success: true,
      count: registrations.length,
      registrations
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Create Camp (Admin)
 * @route   POST /api/camps
 * @access  Private (Admin)
 */
exports.createCamp = async (req, res, next) => {
  try {
    const payload = {};
    for (const key of CAMP_EDITABLE_FIELDS) {
      if (req.body[key] !== undefined) payload[key] = req.body[key];
    }
    if (!payload.district || !String(payload.district).trim()) {
      payload.district = payload.city ? String(payload.city).trim() : '';
    }
    if (!payload.startTime) payload.startTime = '09:00 AM';
    if (!payload.endTime) payload.endTime = '04:00 PM';

    const camp = await DonationCamp.create(payload);
    res.status(201).json({
      success: true,
      message: 'Donation camp created successfully.',
      camp
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update Camp (Admin)
 * @route   PUT /api/camps/:id
 * @access  Private (Admin)
 */
exports.updateCamp = async (req, res, next) => {
  try {
    const updates = {};
    for (const key of CAMP_EDITABLE_FIELDS) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    const camp = await DonationCamp.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true
    });
    if (!camp) {
      return res.status(404).json({ success: false, message: 'Camp not found.' });
    }
    res.status(200).json({
      success: true,
      message: 'Donation camp updated successfully.',
      camp
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Delete Camp (Admin)
 * @route   DELETE /api/camps/:id
 * @access  Private (Admin)
 */
exports.deleteCamp = async (req, res, next) => {
  try {
    const camp = await DonationCamp.findByIdAndDelete(req.params.id);
    if (!camp) {
      return res.status(404).json({ success: false, message: 'Camp not found.' });
    }
    await CampRegistration.deleteMany({ campId: req.params.id });
    res.status(200).json({
      success: true,
      message: 'Donation camp removed successfully.'
    });
  } catch (error) {
    next(error);
  }
};
