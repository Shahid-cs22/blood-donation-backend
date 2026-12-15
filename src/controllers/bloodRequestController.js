const crypto = require('crypto');
const BloodRequest = require('../models/BloodRequest');
const Notification = require('../models/Notification');
const {
  SUPPORTED_BLOOD_GROUPS,
  normalizeExactBloodGroup,
  findExactMatchingDonors,
  dispatchBloodRequestNotifications,
  retryFailedBloodRequestNotifications
} = require('../services/bloodRequestNotificationService');
const { buildCaseInsensitiveRegex } = require('../utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../utils/query');

const ACTIVE_REQUEST_STATUSES = ['Pending', 'Approved', 'Donor Found', 'In Progress'];
const CLOSED_REQUEST_STATUSES = ['Fulfilled', 'Cancelled', 'Rejected'];
const VALID_REQUEST_STATUSES = [...ACTIVE_REQUEST_STATUSES, ...CLOSED_REQUEST_STATUSES];
const DUPLICATE_SUBMISSION_WINDOW_MS = 2 * 60 * 1000;

// Helper to generate unique Request ID: REQ-YYYY-XXXX
const generateRequestId = () => {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `REQ-${year}-${rand}`;
};

const extractIdempotencyKey = (req) => {
  const headerVal = req.get?.('idempotency-key') || req.headers?.['idempotency-key'];
  const raw = headerVal || req.body?.idempotencyKey;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= 128 ? trimmed : '';
};

const findExistingDuplicateRequest = async ({
  requesterId,
  idempotencyKey,
  patientName,
  bloodGroup,
  hospitalName,
  contactNumber,
  requiredDate
}) => {
  if (idempotencyKey) {
    const byKey = await BloodRequest.findOne({ requesterId, idempotencyKey });
    if (byKey) return byKey;
  }

  const windowStart = new Date(Date.now() - DUPLICATE_SUBMISSION_WINDOW_MS);
  return BloodRequest.findOne({
    requesterId,
    bloodGroup,
    patientName,
    hospitalName,
    contactNumber,
    requiredDate,
    createdAt: { $gte: windowStart }
  }).sort({ createdAt: -1 });
};

/**
 * @desc    Submit a new Blood Request (Exact Blood Group Notification)
 * @route   POST /api/blood-requests
 * @access  Private (Verified)
 */
exports.createRequest = async (req, res, next) => {
  try {
    const patientName = typeof req.body.patientName === 'string' ? req.body.patientName.trim() : '';
    const exactBloodGroup = normalizeExactBloodGroup(req.body.bloodGroup);
    const unitsNum = Number.parseInt(req.body.unitsRequired, 10);
    const hospitalName = typeof req.body.hospitalName === 'string' ? req.body.hospitalName.trim() : '';
    const hospitalLocation = typeof req.body.hospitalLocation === 'string' ? req.body.hospitalLocation.trim() : '';
    const district = typeof req.body.district === 'string' ? req.body.district.trim() : '';
    const city = typeof req.body.city === 'string' ? req.body.city.trim() : '';
    const requiredDateRaw = req.body.requiredDate;
    const requiredDateObj = requiredDateRaw ? new Date(requiredDateRaw) : null;
    const requiredTime = typeof req.body.requiredTime === 'string' ? req.body.requiredTime.trim() : 'Immediate';
    const contactPerson = typeof req.body.contactPerson === 'string' ? req.body.contactPerson.trim() : '';
    const contactNumber = typeof req.body.contactNumber === 'string' ? req.body.contactNumber.trim() : '';
    const emergencyDescription = typeof req.body.emergencyDescription === 'string' ? req.body.emergencyDescription.trim() : '';
    const priority = ['Normal', 'Urgent', 'Critical'].includes(req.body.priority) ? req.body.priority : 'Urgent';
    const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

    if (req.body.bloodGroup !== undefined && !exactBloodGroup) {
      return res.status(400).json({
        success: false,
        message: `Invalid blood group. Supported groups: ${SUPPORTED_BLOOD_GROUPS.join(', ')}.`
      });
    }

    if (
      !patientName ||
      !exactBloodGroup ||
      !Number.isInteger(unitsNum) ||
      unitsNum < 1 ||
      unitsNum > 20 ||
      !hospitalName ||
      !hospitalLocation ||
      !district ||
      !city ||
      !requiredDateObj ||
      Number.isNaN(requiredDateObj.getTime()) ||
      !contactPerson ||
      !contactNumber ||
      !emergencyDescription
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please fill in all required blood request fields with valid values.'
      });
    }

    const idempotencyKey = extractIdempotencyKey(req);
    const existingDuplicate = await findExistingDuplicateRequest({
      requesterId: req.user._id,
      idempotencyKey,
      patientName,
      bloodGroup: exactBloodGroup,
      hospitalName,
      contactNumber,
      requiredDate: requiredDateObj
    });

    if (existingDuplicate) {
      return res.status(200).json({
        success: true,
        deduplicated: true,
        notificationsSentNow: 0,
        message: 'Duplicate request submission detected. Returning existing blood request without resending notifications.',
        requestId: existingDuplicate.requestId,
        matchedDonorsCount: existingDuplicate.matchedDonors?.length || 0,
        notificationStatus: existingDuplicate.notificationDelivery || null,
        bloodRequest: existingDuplicate
      });
    }

    const requestId = generateRequestId();
    const matchedDonors = await findExactMatchingDonors({ bloodGroup: exactBloodGroup });

    const matchedRecords = matchedDonors.map(donor => ({
      donorId: donor._id,
      notifiedAt: new Date(),
      response: 'Notified'
    }));

    let bloodRequest;
    try {
      bloodRequest = await BloodRequest.create({
        requestId,
        requesterId: req.user._id,
        requesterName: req.user.name,
        patientName,
        bloodGroup: exactBloodGroup,
        unitsRequired: unitsNum,
        hospitalName,
        hospitalLocation,
        district,
        city,
        requiredDate: requiredDateObj,
        requiredTime: requiredTime || 'Immediate',
        contactPerson,
        contactNumber,
        emergencyDescription,
        priority,
        status: priority === 'Critical' ? 'Approved' : 'Pending',
        matchedDonors: matchedRecords,
        notes,
        ...(idempotencyKey ? { idempotencyKey } : {})
      });
    } catch (createErr) {
      if (createErr?.code === 11000 && idempotencyKey) {
        const winner = await BloodRequest.findOne({ requesterId: req.user._id, idempotencyKey });
        if (winner) {
          return res.status(200).json({
            success: true,
            deduplicated: true,
            notificationsSentNow: 0,
            message: 'Duplicate request submission detected. Returning existing blood request without resending notifications.',
            requestId: winner.requestId,
            matchedDonorsCount: winner.matchedDonors?.length || 0,
            notificationStatus: winner.notificationDelivery || null,
            bloodRequest: winner
          });
        }
      }
      throw createErr;
    }

    const requestOrigin = req.get?.('origin') || req.headers?.origin;
    const notificationResult = await dispatchBloodRequestNotifications({
      bloodRequest,
      matchedDonors,
      requestOrigin
    });

    await Notification.create({
      recipientId: req.user._id,
      title: 'Blood Request Submitted',
      message:
        matchedDonors.length === 0
          ? `Your blood request (${requestId}) for ${exactBloodGroup} was created. No registered active ${exactBloodGroup} donors were found.`
          : `Your blood request (${requestId}) for patient ${patientName} (${exactBloodGroup}) has been recorded. ${notificationResult.sentCount}/${matchedDonors.length} exact-group donor email(s) sent.`,
      type: 'request',
      link: '/dashboard'
    });

    res.status(201).json({
      success: true,
      deduplicated: false,
      message: notificationResult.message,
      requestId,
      matchedDonorsCount: matchedDonors.length,
      notificationsSentNow: notificationResult.notificationsSentNow,
      notificationStatus: bloodRequest.notificationDelivery,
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

    const previousBloodGroup = request.bloodGroup;
    if (bloodGroup !== undefined) {
      const exactUpdatedGroup = normalizeExactBloodGroup(bloodGroup);
      if (!exactUpdatedGroup) {
        return res.status(400).json({
          success: false,
          message: `Invalid blood group. Supported groups: ${SUPPORTED_BLOOD_GROUPS.join(', ')}.`
        });
      }
      request.bloodGroup = exactUpdatedGroup;
    }

    const matchingChanged = Boolean(bloodGroup !== undefined && request.bloodGroup !== previousBloodGroup);

    if (patientName) request.patientName = patientName;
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
      const matchedDonors = await findExactMatchingDonors({
        bloodGroup: request.bloodGroup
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

/**
 * @desc    Retry Failed Email Notifications for a Blood Request (Never resends to sent donors)
 * @route   POST /api/blood-requests/:id/retry-notifications
 * @access  Private (Owner or Admin)
 */
exports.retryRequestNotifications = async (req, res, next) => {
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
        message: 'Forbidden: You do not have permission to retry notifications for this request.'
      });
    }

    const requestOrigin = req.get?.('origin') || req.headers?.origin;
    const result = await retryFailedBloodRequestNotifications({
      bloodRequest: request,
      requestOrigin
    });

    res.status(200).json({
      success: true,
      message: result.message,
      notificationsSentNow: result.notificationsSentNow,
      notificationStatus: request.notificationDelivery,
      bloodRequest: request
    });
  } catch (error) {
    next(error);
  }
};
