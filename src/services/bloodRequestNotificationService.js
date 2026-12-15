const Donor = require('../models/Donor');
const Notification = require('../models/Notification');
const { sendUrgentBloodAlert } = require('./emailService');
const {
  buildDonorUserEmailMap,
  resolveDonorRegisteredEmail,
  maskEmail,
  hashEmail
} = require('../utils/donorEmail');

const SUPPORTED_BLOOD_GROUPS = ['A+', 'A-', 'A1+', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const VALID_BLOOD_GROUP_SET = new Set(SUPPORTED_BLOOD_GROUPS);
const EMAIL_BATCH_SIZE = 5;

/**
 * Strictly normalize and validate a blood group string against supported BloodHero groups.
 * Rejects partial or unknown strings (returns null) — never uses transfusion expansion.
 */
const normalizeExactBloodGroup = (value) => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return VALID_BLOOD_GROUP_SET.has(normalized) ? normalized : null;
};

/**
 * Find all active, available registered donors matching the exact requested blood group.
 */
const findExactMatchingDonors = async ({ bloodGroup }) => {
  const exactGroup = normalizeExactBloodGroup(bloodGroup);
  if (!exactGroup) return [];

  return Donor.find({
    bloodGroup: exactGroup,
    status: 'active',
    isAvailable: true
  })
    .select('name email userId bloodGroup district city status isAvailable')
    .lean();
};

const summarizeDelivery = (recipients = [], totalMatched = 0, skippedNoEmailCount = 0) => {
  const sentCount = recipients.filter((r) => r.status === 'sent').length;
  const failedCount = recipients.filter((r) => r.status === 'failed').length;
  const emailableCount = recipients.length;

  let status = 'none_matched';
  if (totalMatched === 0) {
    status = 'none_matched';
  } else if (emailableCount === 0) {
    status = 'no_valid_emails';
  } else if (failedCount === 0 && sentCount > 0) {
    status = 'sent';
  } else if (sentCount > 0 && failedCount > 0) {
    status = 'partial_failure';
  } else if (failedCount > 0) {
    status = 'failed';
  }

  return {
    status,
    totalMatched,
    emailableCount,
    sentCount,
    failedCount,
    skippedCount: skippedNoEmailCount
  };
};

const buildBloodRequestNotificationMessage = ({ bloodGroup, totalMatched, emailableCount, sentCount, failedCount }) => {
  if (totalMatched === 0) {
    return `No registered active donors found for ${bloodGroup} blood group. The blood request has been successfully created, but no email notifications were sent.`;
  }
  if (emailableCount === 0) {
    return `No registered active donors with a valid email address were found for ${bloodGroup} blood group. The blood request has been successfully created, but no email notifications were sent.`;
  }
  if (failedCount === 0 && sentCount > 0) {
    return `Blood request submitted successfully! ${sentCount} matching ${bloodGroup} donor${sentCount === 1 ? '' : 's'} notified via email.`;
  }
  if (sentCount > 0 && failedCount > 0) {
    return `Blood request submitted! ${sentCount} matching ${bloodGroup} donor email${sentCount === 1 ? '' : 's'} sent, and ${failedCount} failed (safe to retry).`;
  }
  return `Blood request created successfully, but email delivery failed for ${failedCount} matching ${bloodGroup} donor${failedCount === 1 ? '' : 's'}. You can retry notifications safely.`;
};

/**
 * Send individual urgent blood request emails + in-app notifications strictly to exact blood-group donors,
 * tracking per-recipient delivery status with deduplication and retry safety.
 */
const dispatchBloodRequestNotifications = async ({
  bloodRequest,
  matchedDonors = [],
  requestOrigin = null,
  options = {},
  retryOnlyFailed = false
}) => {
  const exactGroup = normalizeExactBloodGroup(bloodRequest?.bloodGroup) || bloodRequest?.bloodGroup;
  const existingDelivery = bloodRequest.notificationDelivery || {};
  const existingRecipients = Array.isArray(existingDelivery.recipients)
    ? existingDelivery.recipients.map((r) => (typeof r.toObject === 'function' ? r.toObject() : { ...r }))
    : [];

  const recipientByDonorId = new Map();
  const sentEmailHashes = new Set();

  existingRecipients.forEach((entry) => {
    const key = entry.donorId ? String(entry.donorId) : '';
    if (key) recipientByDonorId.set(key, entry);
    if (entry.status === 'sent' && entry.emailHash) {
      sentEmailHashes.add(entry.emailHash);
    }
  });

  if (matchedDonors.length === 0 && !retryOnlyFailed) {
    const summary = summarizeDelivery([], 0, 0);
    bloodRequest.notificationDelivery = {
      ...summary,
      lastAttemptAt: new Date(),
      recipients: []
    };
    if (typeof bloodRequest.save === 'function') {
      await bloodRequest.save();
    }
    const message = buildBloodRequestNotificationMessage({ bloodGroup: exactGroup, ...summary });
    console.log(`[BloodRequest:${bloodRequest.requestId}] ${message}`);
    return { ...summary, notificationsSentNow: 0, message };
  }

  const userEmailMap = await buildDonorUserEmailMap(matchedDonors);
  const emailTargets = [];
  const seenEmailsInPass = new Set();
  const seenDonorIdsInPass = new Set();
  let skippedNoEmailCount = retryOnlyFailed ? Number(existingDelivery.skippedCount || 0) : 0;

  for (const donor of matchedDonors) {
    const donorIdStr = donor?._id ? String(donor._id) : '';
    if (!donorIdStr || seenDonorIdsInPass.has(donorIdStr)) continue;
    seenDonorIdsInPass.add(donorIdStr);

    // Strictly verify donor blood group matches request blood group before dispatching
    if (normalizeExactBloodGroup(donor.bloodGroup) !== exactGroup) {
      continue;
    }

    const existingEntry = recipientByDonorId.get(donorIdStr);
    if (existingEntry?.status === 'sent') {
      continue;
    }
    if (retryOnlyFailed && existingEntry?.status !== 'failed') {
      continue;
    }

    // Create in-app notification for initial match if userId is linked
    if (!retryOnlyFailed && donor.userId) {
      try {
        await Notification.create({
          recipientId: donor.userId,
          title: `🚨 Blood Required: ${exactGroup} Needed`,
          message: `Patient ${bloodRequest.patientName} urgently needs ${bloodRequest.unitsRequired} unit(s) of ${exactGroup} blood at ${bloodRequest.hospitalName}, ${bloodRequest.city}.`,
          type: 'request',
          link: '/requests'
        });
      } catch (err) {
        console.error(`[BloodRequest:${bloodRequest.requestId}] In-app notification error:`, err.message);
      }
    }

    const targetEmail = resolveDonorRegisteredEmail(donor, userEmailMap);
    if (!targetEmail) {
      if (!retryOnlyFailed) skippedNoEmailCount += 1;
      continue;
    }

    const targetEmailHash = hashEmail(targetEmail);
    if (sentEmailHashes.has(targetEmailHash) || seenEmailsInPass.has(targetEmail)) {
      continue;
    }

    seenEmailsInPass.add(targetEmail);
    emailTargets.push({
      donorId: donor._id,
      donorIdStr,
      donorName: donor.name || 'Donor',
      email: targetEmail,
      emailHash: targetEmailHash,
      maskedEmail: maskEmail(targetEmail)
    });
  }

  let notificationsSentNow = 0;

  for (let i = 0; i < emailTargets.length; i += EMAIL_BATCH_SIZE) {
    const batch = emailTargets.slice(i, i + EMAIL_BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map(async (target) => {
        const outcome = await sendUrgentBloodAlert(
          target.email,
          target.donorName,
          bloodRequest,
          { ...options, clientUrl: requestOrigin }
        );
        return { target, outcome };
      })
    );

    const now = new Date();
    settled.forEach((item, idx) => {
      const target = batch[idx];
      if (item.status === 'fulfilled' && item.value?.outcome?.delivered) {
        notificationsSentNow += 1;
        sentEmailHashes.add(target.emailHash);
        recipientByDonorId.set(target.donorIdStr, {
          donorId: target.donorId,
          maskedEmail: target.maskedEmail,
          emailHash: target.emailHash,
          status: 'sent',
          error: '',
          attemptedAt: now,
          deliveredAt: now
        });
      } else {
        const errorMessage =
          item.status === 'rejected'
            ? item.reason?.message || 'Email dispatch failed.'
            : item.value?.outcome?.error || 'Email delivery failed.';
        console.error(
          `⚠️ [BloodRequest:${bloodRequest.requestId}] Email failed for ${target.maskedEmail}: ${errorMessage}`
        );
        recipientByDonorId.set(target.donorIdStr, {
          donorId: target.donorId,
          maskedEmail: target.maskedEmail,
          emailHash: target.emailHash,
          status: 'failed',
          error: String(errorMessage).slice(0, 240),
          attemptedAt: now,
          deliveredAt: null
        });
      }
    });
  }

  const totalMatched = retryOnlyFailed
    ? Math.max(Number(existingDelivery.totalMatched || 0), recipientByDonorId.size)
    : matchedDonors.length;
  const mergedRecipients = Array.from(recipientByDonorId.values());
  const summary = summarizeDelivery(mergedRecipients, totalMatched, skippedNoEmailCount);

  bloodRequest.notificationDelivery = {
    ...summary,
    lastAttemptAt: new Date(),
    recipients: mergedRecipients
  };

  if (typeof bloodRequest.save === 'function') {
    await bloodRequest.save();
  }

  const message = buildBloodRequestNotificationMessage({ bloodGroup: exactGroup, ...summary });
  console.log(
    `[BloodRequest:${bloodRequest.requestId}] Group=${exactGroup} Matched=${summary.totalMatched} Emailable=${summary.emailableCount} Sent=${summary.sentCount} Failed=${summary.failedCount} Skipped=${summary.skippedCount}`
  );

  return {
    ...summary,
    notificationsSentNow,
    message
  };
};

/**
 * Safely retry only failed donor notifications for an existing blood request.
 * Never resends to donors whose delivery status is already 'sent'.
 */
const retryFailedBloodRequestNotifications = async ({
  bloodRequest,
  requestOrigin = null,
  options = {}
}) => {
  const recipients = Array.isArray(bloodRequest?.notificationDelivery?.recipients)
    ? bloodRequest.notificationDelivery.recipients
    : [];
  const failedDonorIds = recipients
    .filter((r) => r.status === 'failed' && r.donorId)
    .map((r) => r.donorId);

  if (failedDonorIds.length === 0) {
    const summary = summarizeDelivery(
      recipients,
      Number(bloodRequest?.notificationDelivery?.totalMatched || 0),
      Number(bloodRequest?.notificationDelivery?.skippedCount || 0)
    );
    return {
      ...summary,
      notificationsSentNow: 0,
      message: 'No failed donor notifications remain to retry.'
    };
  }

  const exactGroup = normalizeExactBloodGroup(bloodRequest.bloodGroup);
  const donors = await Donor.find({
    _id: { $in: failedDonorIds },
    bloodGroup: exactGroup,
    status: 'active',
    isAvailable: true
  })
    .select('name email userId bloodGroup district city status isAvailable')
    .lean();

  return dispatchBloodRequestNotifications({
    bloodRequest,
    matchedDonors: donors,
    requestOrigin,
    options,
    retryOnlyFailed: true
  });
};

module.exports = {
  SUPPORTED_BLOOD_GROUPS,
  normalizeExactBloodGroup,
  findExactMatchingDonors,
  dispatchBloodRequestNotifications,
  retryFailedBloodRequestNotifications,
  buildBloodRequestNotificationMessage
};
