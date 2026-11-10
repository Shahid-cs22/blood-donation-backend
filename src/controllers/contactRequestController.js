const ContactRequest = require('../models/ContactRequest');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');

/**
 * @desc    Submit a Contact Request to a Donor (Privacy workflow)
 * @route   POST /api/contact-requests
 * @access  Private (Verified)
 */
exports.createContactRequest = async (req, res, next) => {
  try {
    const { donorId, patientName, bloodGroupRequired, hospitalName, urgency = 'Urgent', message } = req.body;

    if (!donorId || !patientName || !bloodGroupRequired || !hospitalName || !message) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all details for the donor contact request.'
      });
    }

    const donor = await Donor.findById(donorId);
    if (!donor) {
      return res.status(404).json({
        success: false,
        message: 'Donor not found.'
      });
    }

    // Do not allow requesting own donor profile
    if (donor.userId.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot request contact with your own donor profile.'
      });
    }

    const contactReq = await ContactRequest.create({
      donorId,
      requesterId: req.user._id,
      requesterName: req.user.name,
      requesterPhone: req.user.mobileNumber,
      requesterEmail: req.user.email,
      patientName,
      bloodGroupRequired,
      hospitalName,
      urgency,
      message,
      status: 'Pending'
    });

    // Notify Donor
    await Notification.create({
      recipientId: donor.userId,
      title: `Contact Request: ${bloodGroupRequired} Blood Needed`,
      message: `${req.user.name} has requested your direct contact for patient ${patientName} at ${hospitalName}.`,
      type: 'contact',
      link: '/dashboard'
    });

    res.status(201).json({
      success: true,
      message: 'Contact request sent to donor! You will be notified when they accept.',
      contactRequest: contactReq
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Contact Requests for the logged in Donor or Requester
 * @route   GET /api/contact-requests/me
 * @access  Private
 */
exports.getMyContactRequests = async (req, res, next) => {
  try {
    const donor = await Donor.findOne({ userId: req.user._id });

    // Incoming requests for my donor profile
    let incoming = [];
    if (donor) {
      incoming = await ContactRequest.find({ donorId: donor._id }).sort({ createdAt: -1 });
    }

    // Outgoing requests I made to other donors
    const outgoing = await ContactRequest.find({ requesterId: req.user._id })
      .populate('donorId', 'name bloodGroup city district mobileNumber email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      incoming,
      outgoing
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Donor responds to Contact Request (Accept / Decline)
 * @route   PATCH /api/contact-requests/:id/respond
 * @access  Private
 */
exports.respondToContactRequest = async (req, res, next) => {
  try {
    const { status, donorNotes = '' } = req.body;

    if (!['Accepted', 'Declined'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be Accepted or Declined.'
      });
    }

    const contactReq = await ContactRequest.findById(req.params.id);
    if (!contactReq) {
      return res.status(404).json({
        success: false,
        message: 'Contact request not found.'
      });
    }

    const donor = await Donor.findOne({ userId: req.user._id });
    if (!donor || donor._id.toString() !== contactReq.donorId.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Only the requested donor can respond to this contact request.'
      });
    }

    contactReq.status = status;
    contactReq.donorResponseNotes = donorNotes;
    await contactReq.save();

    // Notify requester
    await Notification.create({
      recipientId: contactReq.requesterId,
      title: `Donor Response: Request ${status}`,
      message: status === 'Accepted'
        ? `Donor ${donor.name} (${donor.bloodGroup}) accepted your request! Direct phone: ${donor.mobileNumber}`
        : `Donor ${donor.name} was unavailable to accept your contact request at this time.`,
      type: 'contact',
      link: '/dashboard'
    });

    res.status(200).json({
      success: true,
      message: `Contact request marked as ${status}.`,
      contactRequest: contactReq
    });
  } catch (error) {
    next(error);
  }
};

