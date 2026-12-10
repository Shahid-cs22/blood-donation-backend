const Donor = require('../models/Donor');
const User = require('../models/User');
const ContactRequest = require('../models/ContactRequest');

const {
  SUPPORTED_BLOOD_GROUPS,
  calculateAge,
  normalizeDonorGender,
  normalizeEmail
} = require('../services/donorImportService');
const { buildCaseInsensitiveRegex } = require('../utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../utils/query');

// Shared helper to validate and apply donor profile edits
const applyDonorUpdates = (donor, body, { allowAdminFields = false } = {}) => {
  const {
    name,
    bloodGroup,
    dateOfBirth,
    gender,
    mobileNumber,
    email,
    district,
    city,
    state,
    area,
    lastDonationDate,
    isAvailable,
    preferredContact,
    bio,
    profileImage,
    status
  } = body || {};

  if (name !== undefined) {
    const trimmedName = String(name).trim();
    if (!trimmedName) {
      return { error: 'Donor name cannot be empty.' };
    }
    donor.name = trimmedName;
  }

  if (bloodGroup !== undefined) {
    const normalizedGroup = String(bloodGroup).trim().toUpperCase();
    if (!SUPPORTED_BLOOD_GROUPS.includes(normalizedGroup)) {
      return { error: `Invalid blood group: ${bloodGroup}` };
    }
    donor.bloodGroup = normalizedGroup;
  }

  if (dateOfBirth !== undefined && dateOfBirth !== '') {
    const parsedDob = new Date(dateOfBirth);
    if (Number.isNaN(parsedDob.getTime())) {
      return { error: 'Please provide a valid date of birth.' };
    }
    const updatedAge = calculateAge(parsedDob);
    if (Number.isNaN(updatedAge) || updatedAge < 18 || updatedAge > 65) {
      return {
        error: `Donor age must be between 18 and 65 years. Calculated age: ${updatedAge}`
      };
    }
    donor.dateOfBirth = parsedDob;
    donor.age = updatedAge;
  }

  if (gender !== undefined) {
    donor.gender = normalizeDonorGender(gender);
  }

  if (mobileNumber !== undefined) {
    const trimmedPhone = String(mobileNumber).trim();
    if (!trimmedPhone) {
      return { error: 'Mobile number cannot be empty.' };
    }
    donor.mobileNumber = trimmedPhone;
  }

  if (district !== undefined) {
    const trimmedDistrict = String(district).trim();
    if (!trimmedDistrict) {
      return { error: 'District cannot be empty.' };
    }
    donor.district = trimmedDistrict;
  }

  if (city !== undefined) {
    const trimmedCity = String(city).trim();
    if (!trimmedCity) {
      return { error: 'City cannot be empty.' };
    }
    donor.city = trimmedCity;
  }

  if (state !== undefined) donor.state = String(state).trim();
  if (area !== undefined) donor.area = String(area).trim();
  if (lastDonationDate !== undefined) {
    donor.lastDonationDate = lastDonationDate ? new Date(lastDonationDate) : null;
  }
  if (isAvailable !== undefined) donor.isAvailable = Boolean(isAvailable);
  if (preferredContact) donor.preferredContact = preferredContact;
  if (bio !== undefined) donor.bio = String(bio).slice(0, 300);
  if (profileImage !== undefined) donor.profileImage = profileImage;

  if (allowAdminFields) {
    if (email !== undefined) {
      donor.email = normalizeEmail(email);
    }
    if (status && ['active', 'paused', 'deactivated'].includes(status)) {
      donor.status = status;
    }
  }

  return { error: null };
};

exports.applyDonorUpdates = applyDonorUpdates;

// Helper to mask phone number for privacy (+91 9876543210 -> +9••••••10 / 98••••••10)
const maskPhone = (phone) => {
  if (!phone || phone.length < 6) return '••••••••••';
  const first2 = phone.slice(0, 2);
  const last2 = phone.slice(-2);
  return `${first2}••••••${last2}`;
};

// Helper to mask email for privacy (john.doe@gmail.com -> j••••e@gmail.com)
const maskEmail = (email) => {
  if (!email || !email.includes('@')) return 'Not Provided';
  const [user, domain] = email.split('@');
  if (user.length <= 2) return `${user[0]}*@${domain}`;
  return `${user[0]}${'•'.repeat(user.length - 2)}${user[user.length - 1]}@${domain}`;
};

/**
 * @desc    Register as a Blood Donor (1:1 per verified account)
 * @route   POST /api/donors
 * @access  Private (Verified)
 */
exports.createDonor = async (req, res, next) => {
  try {
    // Check if user already has a donor profile
    const existingDonor = await Donor.findOne({ userId: req.user._id });
    if (existingDonor) {
      return res.status(400).json({
        success: false,
        message: 'You are already registered as a blood donor. You can manage your donor profile in the dashboard.'
      });
    }

    const {
      bloodGroup,
      dateOfBirth,
      gender,
      mobileNumber,
      district,
      city,
      state,
      area,
      lastDonationDate,
      isAvailable,
      preferredContact,
      bio,
      profileImage
    } = req.body;

    const dob = dateOfBirth || req.user.dateOfBirth;
    if (!dob) {
      return res.status(400).json({
        success: false,
        message: 'Date of birth is required to calculate donation eligibility.'
      });
    }

    const age = calculateAge(dob);
    if (Number.isNaN(age) || age < 18 || age > 65) {
      return res.status(400).json({
        success: false,
        message: `Donor age must be between 18 and 65 years. Calculated age: ${age}`
      });
    }

    const donorPayload = {
      userId: req.user._id,
      name: req.user.name,
      email: req.user.email,
      mobileNumber: mobileNumber || req.user.mobileNumber,
      bloodGroup,
      dateOfBirth: dob,
      age,
      gender: normalizeDonorGender(gender || req.user.gender),
      profileImage: profileImage || req.user.avatar || '',
      state: state || req.user.location?.state || '',
      district: district || req.user.location?.district || '',
      city: city || req.user.location?.city || '',
      area: area || req.user.location?.address || '',
      lastDonationDate: lastDonationDate || null,
      isAvailable: isAvailable !== undefined ? isAvailable : true,
      preferredContact: preferredContact || 'In-App Request',
      bio: bio || ''
    };

    const unlinkedDirectoryDonor = req.user.email
      ? await Donor.findOne({ email: req.user.email, userId: null })
      : null;

    let donor;
    if (unlinkedDirectoryDonor) {
      Object.assign(unlinkedDirectoryDonor, donorPayload);
      donor = await unlinkedDirectoryDonor.save();
    } else {
      donor = await Donor.create(donorPayload);
    }

    res.status(201).json({
      success: true,
      message: 'Congratulations! You have successfully registered as a Blood Hero donor.',
      donor
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Search and browse donors (Privacy-protected public list)
 * @route   GET /api/donors
 * @access  Public
 */
exports.getDonors = async (req, res, next) => {
  try {
    const bloodGroup = sanitizeScalarFilter(req.query.bloodGroup);
    const district = sanitizeScalarFilter(req.query.district);
    const city = sanitizeScalarFilter(req.query.city);
    const state = sanitizeScalarFilter(req.query.state);
    const isAvailable = sanitizeScalarFilter(req.query.isAvailable);
    const search = sanitizeScalarFilter(req.query.search);

    const query = {
      status: 'active'
    };

    if (bloodGroup && bloodGroup !== 'All') {
      query.bloodGroup = bloodGroup;
    }

    if (district) {
      query.district = { $regex: buildCaseInsensitiveRegex(district) };
    }

    if (city) {
      query.city = { $regex: buildCaseInsensitiveRegex(city) };
    }

    if (state) {
      query.state = { $regex: buildCaseInsensitiveRegex(state) };
    }

    if (isAvailable !== '') {
      query.isAvailable = isAvailable === 'true';
    }

    if (search) {
      const searchRegex = buildCaseInsensitiveRegex(search);
      query.$or = [
        { city: { $regex: searchRegex } },
        { district: { $regex: searchRegex } },
        { area: { $regex: searchRegex } },
        { name: { $regex: searchRegex } }
      ];
    }

    const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit, {
      defaultLimit: 12,
      maxLimit: 100
    });

    const totalDonors = await Donor.countDocuments(query);
    const donors = await Donor.find(query)
      .sort({ isAvailable: -1, lastDonationDate: 1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    // Privacy Masking: Do not expose raw phone numbers and full emails publicly
    const sanitizedDonors = donors.map((d) => {
      const isOwner = req.user && d.userId && req.user._id.toString() === d.userId.toString();
      const isAdmin = req.user && req.user.role === 'admin';

      return {
        _id: d._id,
        userId: d.userId,
        name: d.name,
        bloodGroup: d.bloodGroup,
        age: d.age,
        gender: d.gender,
        district: d.district,
        city: d.city,
        state: d.state,
        area: d.area,
        profileImage: d.profileImage,
        isAvailable: d.isAvailable,
        lastDonationDate: d.lastDonationDate,
        totalDonations: d.totalDonations,
        preferredContact: d.preferredContact,
        bio: d.bio,
        createdAt: d.createdAt,
        // Masked for privacy unless logged in owner or admin
        mobileNumber: isOwner || isAdmin ? d.mobileNumber : maskPhone(d.mobileNumber),
        email: isOwner || isAdmin ? d.email : maskEmail(d.email),
        isMasked: !(isOwner || isAdmin)
      };
    });

    res.status(200).json({
      success: true,
      total: totalDonors,
      page: pageNum,
      pages: Math.ceil(totalDonors / limitNum),
      donors: sanitizedDonors
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get donor profile by ID
 * @route   GET /api/donors/:id
 * @access  Public
 */
exports.getDonorById = async (req, res, next) => {
  try {
    const donor = await Donor.findById(req.params.id);
    if (!donor) {
      return res.status(404).json({
        success: false,
        message: 'Donor not found.'
      });
    }

    const isOwner = req.user && donor.userId && req.user._id.toString() === donor.userId.toString();
    const isAdmin = req.user && req.user.role === 'admin';

    const result = {
      ...donor.toObject(),
      mobileNumber: isOwner || isAdmin ? donor.mobileNumber : maskPhone(donor.mobileNumber),
      email: isOwner || isAdmin ? donor.email : maskEmail(donor.email),
      isMasked: !(isOwner || isAdmin)
    };

    res.status(200).json({
      success: true,
      donor: result
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get My Donor Profile (Owner)
 * @route   GET /api/donors/me
 * @access  Private
 */
exports.getMyDonorProfile = async (req, res, next) => {
  try {
    const donor = await Donor.findOne({ userId: req.user._id });
    if (!donor) {
      return res.status(404).json({
        success: false,
        isDonorRegistered: false,
        message: 'You have not registered as a blood donor yet.'
      });
    }

    res.status(200).json({
      success: true,
      isDonorRegistered: true,
      donor
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update My Donor Profile (Owner)
 * @route   PUT /api/donors/me
 * @access  Private (Verified)
 */
exports.updateMyDonorProfile = async (req, res, next) => {
  try {
    let donor = await Donor.findOne({ userId: req.user._id });
    if (!donor) {
      return res.status(404).json({
        success: false,
        message: 'Donor profile not found.'
      });
    }

    const { error } = applyDonorUpdates(donor, req.body);
    if (error) {
      return res.status(400).json({
        success: false,
        message: error
      });
    }

    await donor.save();

    res.status(200).json({
      success: true,
      message: 'Donor profile updated successfully.',
      donor
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Quick toggle donor availability (1-click toggle)
 * @route   PATCH /api/donors/me/availability
 * @access  Private (Verified)
 */
exports.toggleAvailability = async (req, res, next) => {
  try {
    const donor = await Donor.findOne({ userId: req.user._id });
    if (!donor) {
      return res.status(404).json({
        success: false,
        message: 'Donor profile not found.'
      });
    }

    donor.isAvailable = req.body.isAvailable !== undefined ? req.body.isAvailable : !donor.isAvailable;
    await donor.save();

    res.status(200).json({
      success: true,
      message: `Donation availability set to ${donor.isAvailable ? 'AVAILABLE' : 'UNAVAILABLE'}.`,
      isAvailable: donor.isAvailable
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Deactivate or Delete My Donor Profile
 * @route   DELETE /api/donors/me
 * @access  Private (Verified)
 */
exports.deleteMyDonorProfile = async (req, res, next) => {
  try {
    const donor = await Donor.findOneAndDelete({ userId: req.user._id });
    if (!donor) {
      return res.status(404).json({
        success: false,
        message: 'Donor profile not found.'
      });
    }

    await ContactRequest.updateMany(
      { donorId: donor._id, status: 'Pending' },
      { status: 'Declined', donorNotes: 'Donor profile deactivated.' }
    );

    res.status(200).json({
      success: true,
      message: 'Your donor profile has been removed successfully.'
    });
  } catch (error) {
    next(error);
  }
};

