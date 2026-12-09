const crypto = require('crypto');
const BloodRequest = require('../models/BloodRequest');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const { getCompatibleDonorGroups } = require('../services/matchingService');
const { sendUrgentBloodAlert } = require('../services/emailService');
const { buildCaseInsensitiveRegex } = require('../utils/regex');

// Helper to generate unique Request ID: REQ-YYYY-XXXX
const generateRequestId = () => {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `REQ-${year}-${rand}`;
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

    // Find compatible donor groups
    const compatibleGroups = getCompatibleDonorGroups(bloodGroup);

    // Auto-match donors in the district or city who are active & available
    const matchedDonors = await Donor.find({
      bloodGroup: { $in: compatibleGroups },
      isAvailable: true,
      status: 'active',
      $or: [
        { district: { $regex: buildCaseInsensitiveRegex(district) } },
        { city: { $regex: buildCaseInsensitiveRegex(city) } }
      ]
    }).limit(15);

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
      status: priority === 'Critical' ? 'Approved' : 'Pending', // Critical requests immediately approved to save life
      matchedDonors: matchedRecords,
      notes
    });

    // Notify matching donors (async background alerts)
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

        // Email alert to donor when a valid email exists
        if (donor.email && donor.email.includes('@')) {
          sendUrgentBloodAlert(donor.email, donor.name, bloodRequest).catch(err => {
            console.error(`Email dispatch error for donor ${donor.email}:`, err.message);
          });
        }
      } catch (err) {
        console.error('Notification error:', err.message);
      }
    }

    // Confirmation notification to requester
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
 * @desc    Get All Blood Requests (Public / Filtered feed)
 * @route   GET /api/blood-requests
 * @access  Public
 */
exports.getAllRequests = async (req, res, next) => {
  try {
    const { bloodGroup, priority, status, district, city, search, page = 1, limit = 12 } = req.query;

    const query = {};

    // By default for public feed, show Approved, Pending, or In Progress
    if (status && status !== 'All') {
      query.status = status;
    } else {
      query.status = { $in: ['Pending', 'Approved', 'Donor Found', 'In Progress'] };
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

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 12;
    const skip = (pageNum - 1) * limitNum;

    // Prioritize Critical -> Urgent -> Normal, newest first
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
      { $limit: limitNum },
      { $project: { priorityWeight: 0 } }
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
    const requests = await BloodRequest.find({ requesterId: req.user._id })
      .sort({ createdAt: -1 })
      .populate('matchedDonors.donorId', 'name bloodGroup city district isAvailable');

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
 * @desc    Get Blood Request by ID
 * @route   GET /api/blood-requests/:id
 * @access  Public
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
 * @desc    Update Blood Request (Strict Ownership / Admin)
 * @route   PUT /api/blood-requests/:id
 * @access  Private
 */
exports.updateMyRequest = async (req, res, next) => {
  try {
    let request = await BloodRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Blood request not found.'
      });
    }

    // STRICT OWNERSHIP CHECK
    const isOwner = request.requesterId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot modify another user\'s blood request.'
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
    const { status } = req.body;
    const validStatuses = ['Pending', 'Approved', 'Donor Found', 'In Progress', 'Fulfilled', 'Cancelled', 'Rejected'];

    if (!status || !validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Valid status required: ${validStatuses.join(', ')}`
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

    // Users can update their own progress/cancel; Admin can approve/reject
    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to update this request status.'
      });
    }

    if (['Approved', 'Rejected'].includes(status) && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only administrators can approve or reject blood requests.'
      });
    }

    request.status = status;
    await request.save();

    // Notify requester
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

