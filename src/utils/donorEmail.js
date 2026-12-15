const crypto = require('crypto');
const User = require('../models/User');

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Fetch registered User email addresses for a list of Donor records in one query.
 */
const buildDonorUserEmailMap = async (donors = []) => {
  const userIds = Array.from(
    new Set(donors.map((d) => (d.userId ? String(d.userId) : '')).filter(Boolean))
  );
  if (userIds.length === 0) return new Map();

  const users = await User.find({ _id: { $in: userIds } }).select('email').lean();
  const map = new Map();
  users.forEach((u) => {
    if (u.email) {
      map.set(String(u._id), String(u.email).trim().toLowerCase());
    }
  });
  return map;
};

/**
 * Resolve a donor's valid email from Donor.email first, then linked User.email.
 */
const resolveDonorRegisteredEmail = (donor, userEmailMap) => {
  const direct = String(donor?.email || '').trim().toLowerCase();
  if (EMAIL_FORMAT_RE.test(direct)) return direct;
  const fallback = donor?.userId && userEmailMap ? userEmailMap.get(String(donor.userId)) || '' : '';
  return EMAIL_FORMAT_RE.test(fallback) ? fallback : '';
};

/**
 * Mask an email address for safe status/audit display without exposing donor PII.
 */
const maskEmail = (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0) return '';
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
};

/**
 * Compute a deterministic non-reversible hash for per-request recipient deduplication.
 */
const hashEmail = (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex');
};

module.exports = {
  EMAIL_FORMAT_RE,
  buildDonorUserEmailMap,
  resolveDonorRegisteredEmail,
  maskEmail,
  hashEmail
};
