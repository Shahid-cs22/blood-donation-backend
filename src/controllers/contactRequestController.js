const ContactRequest = require('../models/ContactRequest');
const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { sendDonorContactRequestEmail } = require('../services/emailService');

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
    if (donor.userId && donor.userId.toString() === req.user._id.toString()) {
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

    if (donor.userId) {
      // Notify Donor in-app
      await Notification.create({
        recipientId: donor.userId,
        title: `Contact Request: ${bloodGroupRequired} Blood Needed`,
        message: `${req.user.name} has requested your direct contact for patient ${patientName} at ${hospitalName}.`,
        type: 'contact',
        link: '/dashboard?tab=contact-requests'
      });

      // Notify Donor by email if valid email exists (non-blocking)
      if (donor.email && donor.email.includes('@')) {
        sendDonorContactRequestEmail(
          {
            toEmail: donor.email,
            donorName: donor.name,
            isDirectoryDonor: false,
            patientName,
            bloodGroupRequired,
            hospitalName,
            urgency,
            message,
            requesterName: req.user.name,
            requesterPhone: req.user.mobileNumber
          },
          { clientUrl: req.get?.('origin') || req.headers?.origin }
        ).catch((err) => console.error('Donor contact email error:', err.message));
      }
    } else {
      // Directory donor without a linked user account: notify admin coordinators
      const admins = await User.find({ role: 'admin' }).select('_id name email');
      await Promise.all(
        admins.map((admin) =>
          Notification.create({
            recipientId: admin._id,
            title: `Directory Donor Contact Request: ${bloodGroupRequired}`,
            message: `${req.user.name} requested contact with directory donor ${donor.name} (${donor.mobileNumber}) for patient ${patientName} at ${hospitalName}.`,
            type: 'contact',
            link: '/admin'
          })
        )
      );

      const adminEmails = admins.map((a) => a.email).filter((e) => e && e.includes('@'));
      if (adminEmails.length === 0 && process.env.ADMIN_INITIAL_EMAIL) {
        adminEmails.push(process.env.ADMIN_INITIAL_EMAIL);
      }
      const requestOrigin = req.get?.('origin') || req.headers?.origin;
      adminEmails.forEach((adminEmail) => {
        sendDonorContactRequestEmail(
          {
            toEmail: adminEmail,
            recipientName: 'Admin Coordinator',
            donorName: donor.name,
            donorPhone: donor.mobileNumber,
            isDirectoryDonor: true,
            patientName,
            bloodGroupRequired,
            hospitalName,
            urgency,
            message,
            requesterName: req.user.name,
            requesterPhone: req.user.mobileNumber
          },
          { clientUrl: requestOrigin }
        ).catch((err) => console.error('Admin directory contact email error:', err.message));
      });
    }

    res.status(201).json({
      success: true,
      message: donor.userId
        ? 'Contact request sent to donor! You will be notified when they accept.'
        : 'Contact request submitted! Our admin coordination team has been notified to connect you with this directory donor.',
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

    // Outgoing requests I made to other donors (mask phone/email until Accepted)
    const rawOutgoing = await ContactRequest.find({ requesterId: req.user._id })
      .populate('donorId', 'name bloodGroup city district mobileNumber email')
      .sort({ createdAt: -1 })
      .lean();

    const outgoing = rawOutgoing.map((cr) => {
      if (cr.status !== 'Accepted' && cr.donorId) {
        return {
          ...cr,
          donorId: {
            _id: cr.donorId._id,
            name: cr.donorId.name,
            bloodGroup: cr.donorId.bloodGroup,
            city: cr.donorId.city,
            district: cr.donorId.district
          }
        };
      }
      return cr;
    });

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
 * @desc    Get Contact Requests for Admin Coordination (directory donors & overview)
 * @route   GET /api/contact-requests/admin
 * @access  Private (Admin)
 */
exports.getAdminContactRequests = async (req, res, next) => {
  try {
    const requests = await ContactRequest.find()
      .populate('donorId', 'name bloodGroup city district mobileNumber email userId source')
      .sort({ createdAt: -1 })
      .limit(100);

    res.status(200).json({
      success: true,
      total: requests.length,
      requests
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Donor (or Admin for directory donors) responds to Contact Request (Accept / Decline)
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

    const targetDonor = await Donor.findById(contactReq.donorId);
    if (!targetDonor) {
      return res.status(404).json({
        success: false,
        message: 'Donor profile not found.'
      });
    }

    const isDonorOwner = targetDonor.userId && targetDonor.userId.toString() === req.user._id.toString();
    const isAdminForDirectoryDonor = req.user.role === 'admin' && !targetDonor.userId;

    if (!isDonorOwner && !isAdminForDirectoryDonor) {
      return res.status(403).json({
        success: false,
        message: 'Only the requested donor (or an admin for directory donors) can respond to this contact request.'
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
        ? `Donor ${targetDonor.name} (${targetDonor.bloodGroup}) request accepted! Direct phone: ${targetDonor.mobileNumber}`
        : `Donor ${targetDonor.name} was unavailable to accept your contact request at this time.`,
      type: 'contact',
      link: '/dashboard?tab=contact-requests'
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

