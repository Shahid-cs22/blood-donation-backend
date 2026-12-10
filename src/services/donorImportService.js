const crypto = require('crypto');
const Donor = require('../models/Donor');
const User = require('../models/User');

const SUPPORTED_BLOOD_GROUPS = ['A+', 'A-', 'A1+', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const VALID_GENDERS = ['Male', 'Female', 'Other', 'Not Specified'];
const EMAIL_REGEX = /^\S+@\S+\.\S+$/;

/**
 * Calculate exact age in full calendar years from Date of Birth.
 */
const calculateAge = (dob, referenceDate = new Date()) => {
  const birthDate = new Date(dob);
  if (Number.isNaN(birthDate.getTime())) return NaN;

  let age = referenceDate.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDiff = referenceDate.getUTCMonth() - birthDate.getUTCMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && referenceDate.getUTCDate() < birthDate.getUTCDate())
  ) {
    age -= 1;
  }
  return age;
};

/**
 * Normalize an email field from external exports ("Not Provided" -> "").
 */
const normalizeEmail = (rawEmail) => {
  if (!rawEmail || typeof rawEmail !== 'string') return '';
  const trimmed = rawEmail.trim().toLowerCase();
  if (!trimmed || trimmed === 'not provided' || trimmed === 'n/a' || trimmed === 'none') {
    return '';
  }
  return EMAIL_REGEX.test(trimmed) ? trimmed : '';
};

/**
 * Normalize gender to a valid Donor schema enum value.
 */
const normalizeDonorGender = (rawGender) => {
  const cleaned = typeof rawGender === 'string' ? rawGender.trim() : '';
  return VALID_GENDERS.includes(cleaned) ? cleaned : 'Not Specified';
};

/**
 * Normalize availability status strings ("available", "Not available", "unavailable").
 */
const normalizeAvailability = (rawStatus) => {
  if (typeof rawStatus === 'boolean') return rawStatus;
  if (!rawStatus || typeof rawStatus !== 'string') return true;
  const normalized = rawStatus.trim().toLowerCase();
  return normalized === 'available' || normalized === 'active' || normalized === 'true';
};

/**
 * Extract donor entry pairs [keyHint, record] from Firebase RTDB export or array payloads.
 */
const extractDonorEntries = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return [];
  }

  const root = payload.donors && typeof payload.donors === 'object' ? payload.donors : payload;

  if (Array.isArray(root)) {
    return root
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => [String(item.id || idx + 1), item]);
  }

  return Object.entries(root).filter(([, item]) => item && typeof item === 'object');
};

/**
 * Normalize and validate a single donor record into the Donor schema format.
 */
const normalizeDonorRecord = (rawRecord, keyHint = '') => {
  const rawId = rawRecord.id !== undefined && rawRecord.id !== null ? String(rawRecord.id).trim() : String(keyHint).trim();
  const externalId = rawId ? `firebase_rtdb:${rawId}` : '';

  const name = typeof rawRecord.name === 'string' ? rawRecord.name.trim() : '';
  if (!name) {
    return { valid: false, externalId, name: 'Unknown', error: 'Missing donor name' };
  }

  const bloodGroup = typeof rawRecord.bloodGroup === 'string' ? rawRecord.bloodGroup.trim().toUpperCase() : '';
  if (!SUPPORTED_BLOOD_GROUPS.includes(bloodGroup)) {
    return { valid: false, externalId, name, error: `Unsupported blood group: "${rawRecord.bloodGroup || ''}"` };
  }

  const rawDob = rawRecord.dob || rawRecord.dateOfBirth;
  const dobDate = rawDob ? new Date(rawDob) : null;
  if (!dobDate || Number.isNaN(dobDate.getTime())) {
    return { valid: false, externalId, name, error: `Invalid date of birth: "${rawDob || ''}"` };
  }

  const age = calculateAge(dobDate);
  if (Number.isNaN(age) || age < 18 || age > 65) {
    return { valid: false, externalId, name, error: `Age ${age} is outside eligible donation range (18-65)` };
  }

  const mobileNumber = rawRecord.phone || rawRecord.mobileNumber || '';
  const cleanedPhone = String(mobileNumber).replace(/\s+/g, ' ').trim();
  if (!cleanedPhone) {
    return { valid: false, externalId, name, error: 'Missing phone number' };
  }

  const email = normalizeEmail(rawRecord.email);
  const rawLocation = typeof rawRecord.location === 'string' ? rawRecord.location.trim() : '';
  const city = (typeof rawRecord.city === 'string' && rawRecord.city.trim()) || rawLocation || 'Kanyakumari';
  const district = (typeof rawRecord.district === 'string' && rawRecord.district.trim()) || 'Kanyakumari';
  const state = (typeof rawRecord.state === 'string' && rawRecord.state.trim()) || 'Tamil Nadu';
  const area = (typeof rawRecord.area === 'string' && rawRecord.area.trim()) || rawLocation;

  const gender = normalizeDonorGender(rawRecord.gender);

  const isAvailable =
    rawRecord.isAvailable !== undefined
      ? normalizeAvailability(rawRecord.isAvailable)
      : normalizeAvailability(rawRecord.status);

  const addedAt = rawRecord.addedAt ? new Date(rawRecord.addedAt) : null;

  return {
    valid: true,
    data: {
      externalId: externalId || undefined,
      source: 'firebase-rtdb',
      name,
      email,
      mobileNumber: cleanedPhone,
      bloodGroup,
      dateOfBirth: dobDate,
      age,
      gender,
      state,
      district,
      city,
      area,
      isAvailable,
      preferredContact: email ? 'In-App Request' : 'Phone',
      status: 'active',
      verificationStatus: 'verified',
      createdAt: addedAt && !Number.isNaN(addedAt.getTime()) ? addedAt : undefined
    }
  };
};

/**
 * Sync Donor collection indexes so partial unique indexes on userId and externalId are active.
 */
const ensureDonorIndexes = async () => {
  await Donor.syncIndexes();
};

/**
 * Find or create a verified User account when a donor has a valid email,
 * and return its ObjectId if it is not already linked to a different Donor.
 */
const resolveUserLinkForDonor = async (donorData, existingDonor) => {
  if (!donorData.email) {
    return { userId: undefined, userCreated: false };
  }

  let user = await User.findOne({ email: donorData.email });
  let userCreated = false;

  if (!user) {
    const randomPassword = crypto.randomBytes(24).toString('hex');
    user = await User.create({
      name: donorData.name,
      email: donorData.email,
      mobileNumber: donorData.mobileNumber,
      password: randomPassword,
      dateOfBirth: donorData.dateOfBirth,
      gender: donorData.gender === 'Not Specified' ? 'Prefer not to say' : donorData.gender,
      location: {
        state: donorData.state,
        district: donorData.district,
        city: donorData.city,
        address: donorData.area
      },
      role: 'user',
      isEmailVerified: true,
      termsAgreed: true
    });
    userCreated = true;
  }

  const ownerDonor = await Donor.findOne({ userId: user._id });
  if (ownerDonor && (!existingDonor || ownerDonor._id.toString() !== existingDonor._id.toString())) {
    return { userId: undefined, userCreated };
  }

  return { userId: user._id, userCreated };
};

/**
 * Import donors idempotently from a Firebase RTDB JSON object or array payload.
 */
const importDonorsFromPayload = async (payload) => {
  const entries = extractDonorEntries(payload);
  if (entries.length === 0) {
    return {
      totalProcessed: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      usersCreated: 0,
      errors: [{ externalId: '', name: '', error: 'No donor records found in payload.' }]
    };
  }

  await ensureDonorIndexes();

  const summary = {
    totalProcessed: entries.length,
    created: 0,
    updated: 0,
    skipped: 0,
    usersCreated: 0,
    errors: []
  };

  for (const [keyHint, rawRecord] of entries) {
    const normalized = normalizeDonorRecord(rawRecord, keyHint);
    if (!normalized.valid) {
      summary.skipped += 1;
      summary.errors.push({
        externalId: normalized.externalId,
        name: normalized.name,
        error: normalized.error
      });
      continue;
    }

    const { data } = normalized;

    try {
      let existingDonor = null;
      if (data.externalId) {
        existingDonor = await Donor.findOne({ externalId: data.externalId });
      }
      if (!existingDonor) {
        existingDonor = await Donor.findOne({
          name: data.name,
          mobileNumber: data.mobileNumber
        });
      }

      const { userId, userCreated } = await resolveUserLinkForDonor(data, existingDonor);
      if (userCreated) summary.usersCreated += 1;

      const updateFields = {
        source: data.source,
        name: data.name,
        email: data.email,
        mobileNumber: data.mobileNumber,
        bloodGroup: data.bloodGroup,
        dateOfBirth: data.dateOfBirth,
        age: data.age,
        gender: data.gender,
        state: data.state,
        district: data.district,
        city: data.city,
        area: data.area,
        isAvailable: data.isAvailable,
        preferredContact: data.preferredContact,
        status: data.status,
        verificationStatus: data.verificationStatus
      };

      if (data.externalId) {
        updateFields.externalId = data.externalId;
      }
      if (userId) {
        updateFields.userId = userId;
      }

      if (existingDonor) {
        Object.assign(existingDonor, updateFields);
        await existingDonor.save();
        summary.updated += 1;
      } else {
        const createPayload = { ...updateFields };
        if (data.createdAt) {
          createPayload.createdAt = data.createdAt;
        }
        await Donor.create(createPayload);
        summary.created += 1;
      }
    } catch (err) {
      summary.skipped += 1;
      summary.errors.push({
        externalId: data.externalId || keyHint,
        name: data.name,
        error: err.message
      });
    }
  }

  return summary;
};

module.exports = {
  SUPPORTED_BLOOD_GROUPS,
  calculateAge,
  normalizeEmail,
  normalizeAvailability,
  normalizeDonorGender,
  extractDonorEntries,
  normalizeDonorRecord,
  ensureDonorIndexes,
  importDonorsFromPayload
};
