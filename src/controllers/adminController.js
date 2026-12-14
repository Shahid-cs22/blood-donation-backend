const mongoose = require('mongoose');
const User = require('../models/User');
const Donor = require('../models/Donor');
const Donation = require('../models/Donation');
const BloodRequest = require('../models/BloodRequest');
const DonationCamp = require('../models/DonationCamp');
const Notification = require('../models/Notification');
const Announcement = require('../models/Announcement');
const { sendTestEmail, sendDonorAnnouncementEmail } = require('../services/emailService');
const { importDonorsFromPayload } = require('../services/donorImportService');
const { applyDonorUpdates } = require('./donorController');
const { buildCaseInsensitiveRegex } = require('../utils/regex');
const { sanitizeScalarFilter, parsePagination } = require('../utils/query');

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const buildDonorUserEmailMap = async (donors) => {
  const userIds = Array.from(
    new Set(donors.map((d) => (d.userId ? String(d.userId) : '')).filter(Boolean))
  );
  if (userIds.length === 0) return new Map();

  const users = await User.find({ _id: { $in: userIds } }).select('email').lean();
  const map = new Map();
  users.forEach((u) => {
    if (u.email) map.set(String(u._id), String(u.email).trim().toLowerCase());
  });
  return map;
};

const resolveDonorRegisteredEmail = (donor, userEmailMap) => {
  const direct = String(donor?.email || '').trim().toLowerCase();
  if (EMAIL_FORMAT_RE.test(direct)) return direct;
  const fallback = donor?.userId ? userEmailMap.get(String(donor.userId)) || '' : '';
  return EMAIL_FORMAT_RE.test(fallback) ? fallback : '';
};

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const escapeCsvCell = (value) => {
  const raw = String(value == null ? '' : value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};
const formatCsvRow = (fields) => fields.map(escapeCsvCell).join(',') + '\n';

/**
 * @desc    Get High-Level Admin Dashboard Statistics & Analytics
 * @route   GET /api/admin/dashboard
 * @access  Private (Admin)
 */
exports.getDashboardStats = async (req, res, next) => {
  try {
    const [
      totalUsers,
      totalDonors,
      totalRequests,
      totalDonations,
      pendingRequests,
      completedDonations,
      activeDonors,
      upcomingCamps
    ] = await Promise.all([
      User.countDocuments(),
      Donor.countDocuments(),
      BloodRequest.countDocuments(),
      Donation.countDocuments(),
      BloodRequest.countDocuments({ status: 'Pending' }),
      Donation.countDocuments({ status: 'Completed' }),
      Donor.countDocuments({ isAvailable: true, status: 'active' }),
      DonationCamp.countDocuments({ status: 'Upcoming' })
    ]);

    // Blood Group Distribution Aggregate
    const bloodGroupDistribution = await Donor.aggregate([
      { $group: { _id: '$bloodGroup', count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]);

    // Request Status Breakdown
    const requestStatusBreakdown = await BloodRequest.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);

    // Recent 5 Requests
    const recentRequests = await BloodRequest.find()
      .sort({ createdAt: -1 })
      .limit(5);

    // Recent 5 Donations
    const recentDonations = await Donation.find()
      .sort({ createdAt: -1 })
      .limit(5);

    res.status(200).json({
      success: true,
      stats: {
        totalUsers,
        totalDonors,
        totalRequests,
        totalDonations,
        pendingRequests,
        completedDonations,
        activeDonors,
        upcomingCamps
      },
      bloodGroupDistribution,
      requestStatusBreakdown,
      recentRequests,
      recentDonations
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get All Registered Users (Admin)
 * @route   GET /api/admin/users
 * @access  Private (Admin)
 */
exports.getUsers = async (req, res, next) => {
  try {
    const role = sanitizeScalarFilter(req.query.role);
    const isSuspended = sanitizeScalarFilter(req.query.isSuspended);
    const search = sanitizeScalarFilter(req.query.search);

    const query = {};
    if (role && role !== 'All') query.role = role;
    if (isSuspended !== '') query.isSuspended = isSuspended === 'true';
    if (search) {
      const searchRegex = buildCaseInsensitiveRegex(search);
      query.$or = [
        { name: { $regex: searchRegex } },
        { email: { $regex: searchRegex } },
        { mobileNumber: { $regex: searchRegex } }
      ];
    }

    const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit, {
      defaultLimit: 20,
      maxLimit: 100
    });

    const total = await User.countDocuments(query);
    const users = await User.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      users
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Toggle User Suspension Status
 * @route   PATCH /api/admin/users/:id/suspend
 * @access  Private (Admin)
 */
exports.toggleUserSuspension = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    // Protect super admin from self-suspension
    if (user._id.toString() === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot suspend your own admin account.' });
    }

    user.isSuspended = !user.isSuspended;
    await user.save();

    res.status(200).json({
      success: true,
      message: `User account has been ${user.isSuspended ? 'suspended' : 'reactivated'}.`,
      user
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update User Role (User <-> Admin)
 * @route   PATCH /api/admin/users/:id/role
 * @access  Private (Admin)
 */
exports.updateUserRole = async (req, res, next) => {
  try {
    const { role } = req.body;
    if (!['user', 'admin'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Role must be user or admin.' });
    }

    if (req.params.id === req.user._id.toString() && role !== 'admin') {
      return res.status(400).json({
        success: false,
        message: 'You cannot remove your own administrator role.'
      });
    }

    const user = await User.findByIdAndUpdate(req.params.id, { role }, { new: true });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    res.status(200).json({
      success: true,
      message: `User role updated to ${role}.`,
      user
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get All Donors (Admin - Unmasked details)
 * @route   GET /api/admin/donors
 * @access  Private (Admin)
 */
exports.getDonorsAdmin = async (req, res, next) => {
  try {
    const bloodGroup = sanitizeScalarFilter(req.query.bloodGroup);
    const status = sanitizeScalarFilter(req.query.status);
    const search = sanitizeScalarFilter(req.query.search);

    const query = {};
    if (bloodGroup && bloodGroup !== 'All') query.bloodGroup = bloodGroup;
    if (status && status !== 'All') query.status = status;
    if (search) {
      const searchRegex = buildCaseInsensitiveRegex(search);
      query.$or = [
        { name: { $regex: searchRegex } },
        { city: { $regex: searchRegex } },
        { district: { $regex: searchRegex } },
        { email: { $regex: searchRegex } }
      ];
    }

    const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit, {
      defaultLimit: 20,
      maxLimit: 100
    });

    const total = await Donor.countDocuments(query);
    const donors = await Donor.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    const userEmailMap = await buildDonorUserEmailMap(donors);
    const enrichedDonors = donors.map((d) => ({
      ...d,
      registeredEmail: resolveDonorRegisteredEmail(d, userEmailMap)
    }));

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      donors: enrichedDonors
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Update Any Donor Record (Admin)
 * @route   PUT /api/admin/donors/:id
 * @access  Private (Admin)
 */
exports.updateDonorAdmin = async (req, res, next) => {
  try {
    const donor = await Donor.findById(req.params.id);
    if (!donor) {
      return res.status(404).json({
        success: false,
        message: 'Donor record not found.'
      });
    }

    const { error } = applyDonorUpdates(donor, req.body, { allowAdminFields: true });
    if (error) {
      return res.status(400).json({
        success: false,
        message: error
      });
    }

    await donor.save();

    if (req.body?.email !== undefined && donor.userId && donor.email) {
      const conflictingUser = await User.findOne({
        email: donor.email,
        _id: { $ne: donor.userId }
      });
      if (!conflictingUser) {
        await User.findByIdAndUpdate(donor.userId, { email: donor.email });
      }
    }

    res.status(200).json({
      success: true,
      message: 'Donor record updated successfully.',
      donor
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Export Records as CSV (Donors, Requests, Donations)
 * @route   GET /api/admin/export/:type
 * @access  Private (Admin)
 */
exports.exportCsv = async (req, res, next) => {
  try {
    const { type } = req.params;

    if (type === 'donors') {
      const donors = await Donor.find().lean();
      let csv = 'Name,Blood Group,Age,Gender,Phone,Email,City,District,Available,Total Donations\n';
      donors.forEach(d => {
        csv += formatCsvRow([
          d.name,
          d.bloodGroup,
          d.age,
          d.gender,
          d.mobileNumber,
          d.email || 'Not Provided',
          d.city,
          d.district,
          d.isAvailable,
          d.totalDonations
        ]);
      });
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="blood_donors.csv"');
      return res.status(200).send(csv);
    }

    if (type === 'requests') {
      const requests = await BloodRequest.find().lean();
      let csv = 'Request ID,Patient Name,Blood Group,Units,Hospital,City,District,Priority,Status,Contact,Created At\n';
      requests.forEach(r => {
        csv += formatCsvRow([
          r.requestId,
          r.patientName,
          r.bloodGroup,
          r.unitsRequired,
          r.hospitalName,
          r.city,
          r.district,
          r.priority,
          r.status,
          r.contactNumber,
          new Date(r.createdAt).toISOString()
        ]);
      });
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="blood_requests.csv"');
      return res.status(200).send(csv);
    }

    if (type === 'donations') {
      const donations = await Donation.find().lean();
      let csv = 'Donation ID,Donor Name,Blood Group,Date,Hospital,Location,Type,Units,Status,Certificate\n';
      donations.forEach(d => {
        csv += formatCsvRow([
          d.donationId,
          d.donorName,
          d.bloodGroup,
          new Date(d.donationDate).toISOString(),
          d.hospitalName,
          d.donationLocation,
          d.donationType,
          d.units,
          d.status,
          d.certificateNumber || 'N/A'
        ]);
      });
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="donations.csv"');
      return res.status(200).send(csv);
    }

    return res.status(400).json({ success: false, message: 'Invalid export type. Use donors, requests, or donations.' });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Test email delivery (admin diagnostic)
 * @route   POST /api/admin/test-email
 * @access  Private (Admin)
 */
exports.testEmail = async (req, res, next) => {
  try {
    const targetEmail = req.body.email || req.user?.email || process.env.ADMIN_EMAIL;
    if (!targetEmail) {
      return res.status(400).json({
        success: false,
        message: 'Recipient email address is required.'
      });
    }

    const result = await sendTestEmail(targetEmail);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message,
        error: result.error
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      messageId: result.messageId
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Import Donors from Firebase RTDB JSON export or array payload
 * @route   POST /api/admin/donors/import
 * @access  Private (Admin)
 */
exports.importDonors = async (req, res, next) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({
        success: false,
        message: 'Invalid JSON payload. Expected a donor object or array.'
      });
    }

    const summary = await importDonorsFromPayload(payload);
    if (summary.totalProcessed === 0) {
      return res.status(400).json({
        success: false,
        message: summary.errors[0]?.error || 'No donor records found in payload.',
        summary
      });
    }

    return res.status(200).json({
      success: true,
      message: `Import complete: ${summary.created} created, ${summary.updated} updated, ${summary.skipped} skipped.`,
      summary
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Recent Admin Announcements
 * @route   GET /api/admin/announcements
 * @access  Private (Admin)
 */
exports.getAnnouncements = async (req, res, next) => {
  try {
    const { limitNum } = parsePagination(1, req.query.limit, { defaultLimit: 20, maxLimit: 50 });
    const announcements = await Announcement.find()
      .sort({ createdAt: -1 })
      .limit(limitNum)
      .populate('sentBy', 'name email')
      .lean();

    res.status(200).json({
      success: true,
      announcements
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Send Sudden Announcement Email to Selected or All Donors via Registered Gmail
 * @route   POST /api/admin/announcements
 * @access  Private (Admin)
 */
exports.sendAnnouncement = async (req, res, next) => {
  try {
    const title = sanitizeScalarFilter(req.body.title);
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const recipientMode = sanitizeScalarFilter(req.body.recipientMode) || 'all';
    const bloodGroupFilter = sanitizeScalarFilter(req.body.bloodGroupFilter) || 'All';
    const onlyAvailable = req.body.onlyAvailable === true;

    if (!title || title.length > 150) {
      return res.status(400).json({
        success: false,
        message: 'Announcement title is required and must be 150 characters or fewer.'
      });
    }

    if (!message || message.length > 5000) {
      return res.status(400).json({
        success: false,
        message: 'Announcement message is required and must be 5000 characters or fewer.'
      });
    }

    if (!['all', 'specific'].includes(recipientMode)) {
      return res.status(400).json({
        success: false,
        message: 'recipientMode must be all or specific.'
      });
    }

    const query = { status: { $ne: 'deactivated' } };
    if (recipientMode === 'specific') {
      const rawIds = Array.isArray(req.body.donorIds) ? req.body.donorIds : [];
      const validIds = Array.from(
        new Set(rawIds.map((id) => String(id || '').trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))
      );
      if (validIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Please select at least one donor to send the announcement.'
        });
      }
      query._id = { $in: validIds };
    } else {
      if (bloodGroupFilter && bloodGroupFilter !== 'All') {
        query.bloodGroup = bloodGroupFilter;
      }
      if (onlyAvailable) {
        query.isAvailable = true;
      }
    }

    const donors = await Donor.find(query)
      .select('name email userId bloodGroup')
      .lean();

    if (donors.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No matching donors were found for this announcement.'
      });
    }

    const userEmailMap = await buildDonorUserEmailMap(donors);
    const emailTargetMap = new Map();
    const linkedUserIds = new Set();
    let skippedNoEmailCount = 0;

    donors.forEach((donor) => {
      if (donor.userId) linkedUserIds.add(String(donor.userId));
      const targetEmail = resolveDonorRegisteredEmail(donor, userEmailMap);
      if (!targetEmail) {
        skippedNoEmailCount += 1;
        return;
      }
      if (!emailTargetMap.has(targetEmail)) {
        emailTargetMap.set(targetEmail, {
          toEmail: targetEmail,
          recipientName: donor.name || 'Donor'
        });
      }
    });

    const emailTargets = Array.from(emailTargetMap.values());
    if (emailTargets.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'None of the selected donors have a registered email address on file.'
      });
    }

    let emailedCount = 0;
    let failedCount = 0;
    const failures = [];
    const BATCH_SIZE = 5;
    const requestOrigin = req.get?.('origin') || req.headers?.origin;

    for (let i = 0; i < emailTargets.length; i += BATCH_SIZE) {
      const batch = emailTargets.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (target) => {
          const outcome = await sendDonorAnnouncementEmail(
            {
              toEmail: target.toEmail,
              recipientName: target.recipientName,
              title,
              message
            },
            { clientUrl: requestOrigin }
          );
          return { target, outcome };
        })
      );

      results.forEach(({ target, outcome }) => {
        if (outcome?.delivered) {
          emailedCount += 1;
        } else {
          failedCount += 1;
          if (failures.length < 10) {
            failures.push({
              name: target.recipientName,
              email: target.toEmail,
              error: outcome?.error || 'Email delivery failed.'
            });
          }
        }
      });
    }

    let notificationsCreated = 0;
    if (emailedCount > 0 && linkedUserIds.size > 0) {
      const notificationDocs = Array.from(linkedUserIds).map((recipientId) => ({
        recipientId,
        title: `📢 ${title}`,
        message,
        type: 'system',
        link: '/dashboard'
      }));
      await Notification.insertMany(notificationDocs);
      notificationsCreated = notificationDocs.length;
    }

    const announcement = await Announcement.create({
      title,
      message,
      recipientMode,
      bloodGroupFilter: recipientMode === 'all' ? bloodGroupFilter : 'Selected',
      recipientCount: donors.length,
      emailedCount,
      failedCount,
      skippedNoEmailCount,
      sentBy: req.user._id
    });

    if (emailedCount === 0 && failedCount > 0) {
      return res.status(502).json({
        success: false,
        message: failures[0]?.error || 'Announcement email delivery via registered Gmail failed.',
        summary: {
          totalDonors: donors.length,
          uniqueEmails: emailTargets.length,
          emailedCount,
          failedCount,
          skippedNoEmailCount,
          notificationsCreated,
          failures
        },
        announcement
      });
    }

    return res.status(200).json({
      success: true,
      message: `Announcement sent to ${emailedCount} donor email${emailedCount === 1 ? '' : 's'} via registered Gmail.`,
      summary: {
        totalDonors: donors.length,
        uniqueEmails: emailTargets.length,
        emailedCount,
        failedCount,
        skippedNoEmailCount,
        notificationsCreated,
        failures
      },
      announcement
    });
  } catch (error) {
    next(error);
  }
};

