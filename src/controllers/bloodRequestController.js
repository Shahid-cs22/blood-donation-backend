const crypto = require('crypto');
const BloodRequest = require('../models/BloodRequest');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const { getCompatibleDonorGroups } = require('../services/matchingService');
const { sendUrgentBloodAlert } = require('../services/emailService');
const { buildCaseInsensitiveRegex } = require('../utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../utils/query');

const ACTIVE_REQUEST_STATUSES = ['Pending', 'Approved', 'Donor Found', 'In Progress'];
const CLOSED_REQUEST_STATUSES = ['Fulfilled', 'Cancelled', 'Rejected'];
const VALID_REQUEST_STATUSES = [...ACTIVE_REQUEST_STATUSES, ...CLOSED_REQUEST_STATUSES];

// Helper to generate unique Request ID: REQ-YYYY-XXXX
const generateRequestId = () => {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `REQ-${year}-${rand}`;
};

const findMatchedDonorsForRequest = async ({ bloodGroup, district, city, requesterId }) => {
  const compatibleGroups = getCompatibleDonorGroups(bloodGroup);
  return Donor.find({
    bloodGroup: { $in: compatibleGroups },
    isAvailable: true,
    status: 'active',
    userId: { $ne: requesterId },
    $or: [
      { district: { $regex: buildCaseInsensitiveRegex(district) } },
      { city: { $regex: buildCaseInsensitiveRegex(city) } }
    ]
  }).limit(15);
};

/**
 * @desc    Submit a new Blood Request
 * @route   POST /api/blood-requests
 * @access  Private (Verified)
 */
exports.createRequest = async (req, res, next) => {
  try {
    const {
      patientName,
      bloodGroup,
      unitsRequired,
      hospitalName,
      hospitalLocation,
      district,
      city,
      requiredDate,
      requiredTime,
      contactPerson,
      contactNumber,
      emergencyDescription,
      priority = 'Urgent',
      notes = ''
    } = req.body;

    if (!patientName || !bloodGroup || !unitsRequired || !hospitalName || !hospitalLocation || !district || !city || !requiredDate || !contactPerson || !contactNumber || !emergencyDescription) {
      return res.status(400).json({
        success: false,
        message: 'Please fill in all required blood request fields.'
      });
    }

    const requestId = generateRequestId();

    const matchedDonors = await findMatchedDonorsForRequest({
      bloodGroup,
      district,
      city,
      requesterId: req.user._id
    });

    const matchedRecords = matchedDonors.map(donor => ({
      donorId: donor._id,
      notifiedAt: new Date(),
      response: 'Notified'
    }));

    const bloodRequest = await BloodRequest.create({
      requestId,
      requesterId: req.user._id,
      requesterName: req.user.name,
      patientName,
      bloodGroup,
      unitsRequired: parseInt(unitsRequired, 10),
      hospitalName,
      hospitalLocation,
      district,
      city,
      requiredDate,
      requiredTime: requiredTime || 'Immediate',
      contactPerson,
      contactNumber,
      emergencyDescription,
      priority,
      status: priority === 'Critical' ? 'Approved' : 'Pending',
      matchedDonors: matchedRecords,
      notes
    });

    const requestOrigin = req.get?.('origin') || req.headers?.origin;

    for (const donor of matchedDonors) {
      try {
        if (donor.userId) {
          await Notification.create({
            recipientId: donor.userId,
            title: `🚨 Urgent: ${bloodGroup} Blood Needed`,
            message: `Patient ${patientName} urgently needs ${unitsRequired} unit(s) of ${bloodGroup} at ${hospitalName}, ${city}.`,
            type: 'request',
            link: '/requests'
          });
        }

        if (donor.email && donor.email.includes('@')) {
          sendUrgentBloodAlert(donor.email, donor.name, bloodRequest, { clientUrl: requestOrigin }).catch(err => {
            console.error(`Email dispatch error for donor ${donor.email}:`, err.message);
          });
        }
      } catch (err) {
        console.error('Notification error:', err.message);
      }
    }

    await Notification.create({
      recipientId: req.user._id,
      title: 'Blood Request Submitted',
      message: `Your blood request (${requestId}) for patient ${patientName} has been recorded. ${matchedDonors.length} eligible donors were matched nearby.`,
      type: 'request',
      link: '/dashboard'
    });

    res.status(201).json({
      success: true,
      message: `Blood request submitted successfully! ${matchedDonors.length} nearby donors have been notified.`,
      requestId,
      matchedDonorsCount: matchedDonors.length,
      bloodRequest
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get All Blood Requests (Public / Admin filtered feed)
 * @route   GET /api/blood-requests
 * @access  Public (Optional Auth for Admin All view)
 */
exports.getAllRequests = async (req, res, next) => {
  try {
    const bloodGroup = sanitizeScalarFilter(req.query.bloodGroup);
    const priority = sanitizeScalarFilter(req.query.priority);
    const status = sanitizeScalarFilter(req.query.status);
    const district = sanitizeScalarFilter(req.query.district);
    const city = sanitizeScalarFilter(req.query.city);
    const search = sanitizeScalarFilter(req.query.search);

    const isAdmin = req.user?.role === 'admin';
    const query = {};

    if (status === 'All') {
      // Admin dashboard needs visibility into all statuses; public 'All' remains active-only
      if (!isAdmin) {
        query.status = { $in: ACTIVE_REQUEST_STATUSES };
      }
    } else if (status && VALID_REQUEST_STATUSES.includes(status)) {
      if (!isAdmin && CLOSED_REQUEST_STATUSES.includes(status)) {
        query.status = { $in: ACTIVE_REQUEST_STATUSES };
      } else {
        query.status = status;
      }
    } else {
      query.status = { $in: ACTIVE_REQUEST_STATUSES };
    }

    if (bloodGroup && bloodGroup !== 'All') {
      query.bloodGroup = bloodGroup;
    }

    if (priority && priority !== 'All') {
      query.priority = priority;
    }

    if (district) {
      query.district = { $regex: buildCaseInsensitiveRegex(district) };
    }

    if (city) {
      query.city = { $regex: buildCaseInsensitiveRegex(city) };
    }

    if (search) {
      const searchRegex = buildCaseInsensitiveRegex(search);
      query.$or = [
        { patientName: { $regex: searchRegex } },
        { hospitalName: { $regex: searchRegex } },
        { city: { $regex: searchRegex } },
        { requestId: { $regex: searchRegex } }
      ];
    }

    const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit, {
      defaultLimit: 12,
      maxLimit: 100
    });

    const total = await BloodRequest.countDocuments(query);
    const requests = await BloodRequest.aggregate([
      { $match: query },
      {
        $addFields: {
          priorityWeight: {
            $switch: {
              branches: [
                { case: { $eq: ['$priority', 'Critical'] }, then: 1 },
                { case: { $eq: ['$priority', 'Urgent'] }, then: 2 },
                { case: { $eq: ['$priority', 'Normal'] }, then: 3 }
              ],
              default: 4
            }
          }
        }
      },
      { $sort: { priorityWeight: 1, createdAt: -1 } },
      { $skip: skip },
      { $limit: limitNum }
    ]);

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      requests
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Current User's Blood Requests
 * @route   GET /api/blood-requests/me
 * @access  Private
 */
exports.getMyRequests = async (req, res, next) => {
  try {
    const requests = await BloodRequest.find({ requesterId: req.user._id }).sort({ createdAt: -1 });
    res.status(200).json({
      success: true,
      count: requests.length,
      requests
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Single Blood Request Details
 * @route   GET /api/blood-requests/:id
 * @access  Public (Optional Auth)
 */
exports.getRequestById = async (req, res, next) => {
  try {
    const request = await BloodRequest.findById(req.params.id)
      .populate('matchedDonors.donorId', 'name bloodGroup city district isAvailable');

    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Blood request not found.'
      });
    }

    res.status(200).json({
      success: true,
      request
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update My Blood Request (Strict Ownership / Admin)
 * @route   PUT /api/blood-requests/:id
 * @access  Private
 */
exports.updateMyRequest = async (req, res, next) => {
  try {
    const request = await BloodRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Blood request not found.'
      });
    }

    const isOwner = request.requesterId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot modify another user\'s blood request.'
      });
    }

    if (CLOSED_REQUEST_STATUSES.includes(request.status) && !isAdmin) {
      return res.status(400).json({
        success: false,
        message: `${request.status} blood requests cannot be modified.`
      });
    }

    const {
      patientName,
      bloodGroup,
      unitsRequired,
      hospitalName,
      hospitalLocation,
      district,
      city,
      requiredDate,
      requiredTime,
      contactPerson,
      contactNumber,
      emergencyDescription,
      priority,
      notes
    } = req.body;

    const matchingChanged =
      (bloodGroup && bloodGroup !== request.bloodGroup) ||
      (district && district !== request.district) ||
      (city && city !== request.city);

    if (patientName) request.patientName = patientName;
    if (bloodGroup) request.bloodGroup = bloodGroup;
    if (unitsRequired) request.unitsRequired = unitsRequired;
    if (hospitalName) request.hospitalName = hospitalName;
    if (hospitalLocation) request.hospitalLocation = hospitalLocation;
    if (district) request.district = district;
    if (city) request.city = city;
    if (requiredDate) request.requiredDate = requiredDate;
    if (requiredTime) request.requiredTime = requiredTime;
    if (contactPerson) request.contactPerson = contactPerson;
    if (contactNumber) request.contactNumber = contactNumber;
    if (emergencyDescription) request.emergencyDescription = emergencyDescription;
    if (priority) request.priority = priority;
    if (notes !== undefined) request.notes = notes;

    if (matchingChanged) {
      const matchedDonors = await findMatchedDonorsForRequest({
        bloodGroup: request.bloodGroup,
        district: request.district,
        city: request.city,
        requesterId: request.requesterId
      });
      request.matchedDonors = matchedDonors.map(donor => ({
        donorId: donor._id,
        notifiedAt: new Date(),
        response: 'Notified'
      }));
    }

    await request.save();

    res.status(200).json({
      success: true,
      message: 'Blood request updated successfully.',
      request
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update Blood Request Status
 * @route   PATCH /api/blood-requests/:id/status
 * @access  Private
 */
exports.updateRequestStatus = async (req, res, next) => {
  try {
    const status = sanitizeScalarFilter(req.body.status);

    if (!status || !VALID_REQUEST_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Valid status required: ${VALID_REQUEST_STATUSES.join(', ')}`
      });
    }

    const request = await BloodRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Blood request not found.'
      });
    }

    const isOwner = request.requesterId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to update this request status.'
      });
    }

    if (!isAdmin) {
      if (['Approved', 'Rejected'].includes(status)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. Only administrators can approve or reject blood requests.'
        });
      }
      if (CLOSED_REQUEST_STATUSES.includes(request.status)) {
        return res.status(400).json({
          success: false,
          message: `${request.status} blood requests cannot be reopened or changed.`
        });
      }
      if (request.status === 'Pending' && status !== 'Cancelled') {
        return res.status(403).json({
          success: false,
          message: 'Pending requests can only be cancelled until approved by an administrator.'
        });
      }
    }

    request.status = status;
    await request.save();

    await Notification.create({
      recipientId: request.requesterId,
      title: `Blood Request Status: ${status}`,
      message: `Your blood request for ${request.patientName} (${request.requestId}) status has been updated to "${status}".`,
      type: 'request',
      link: '/dashboard'
    });

    res.status(200).json({
      success: true,
      message: `Blood request status updated to ${status}.`,
      request
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Cancel My Blood Request
 * @route   DELETE /api/blood-requests/:id
 * @access  Private
 */
exports.cancelMyRequest = async (req, res, next) => {
  try {
    const request = await BloodRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Blood request not found.'
      });
    }

    const isOwner = request.requesterId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot cancel another user\'s blood request.'
      });
    }

    if (CLOSED_REQUEST_STATUSES.includes(request.status) && !isAdmin) {
      return res.status(400).json({
        success: false,
        message: `${request.status} blood requests cannot be cancelled.`
      });
    }

    request.status = 'Cancelled';
    await request.save();

    res.status(200).json({
      success: true,
      message: 'Blood request cancelled successfully.'
    });
  } catch (error) {
    next(error);
  }
};
