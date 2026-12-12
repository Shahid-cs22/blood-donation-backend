const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const Donor = require('../models/Donor');
const OTP = require('../models/OTP');
const { sendOtpEmail } = require('../services/emailService');
const { getJwtSecret } = require('../config/security');

// Generate JWT Helper
const generateToken = (userOrId, { expiresIn } = {}) => {
  const id = userOrId?._id || userOrId;
  const tokenVersion = typeof userOrId?.tokenVersion === 'number' ? userOrId.tokenVersion : 0;
  return jwt.sign({ id, v: tokenVersion }, getJwtSecret(), {
    expiresIn: expiresIn || process.env.JWT_EXPIRES_IN || '7d'
  });
};

const getAuthCookieOptions = ({ includeMaxAge = true } = {}) => {
  const isProd = process.env.NODE_ENV === 'production';
  const options = {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax'
  };
  if (includeMaxAge) {
    options.maxAge = 7 * 24 * 60 * 60 * 1000;
  }
  return options;
};

const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const VALID_OTP_PURPOSES = ['VERIFY_EMAIL', 'LOGIN_2FA', 'RESET_PASSWORD'];

const normalizeEmailValue = (email) => String(email || '').toLowerCase().trim();

const resolveUserByEmailOrDonor = async (normalizedEmail, { createIfDonorOnly = false } = {}) => {
  let user = await User.findOne({ email: normalizedEmail });
  if (user) return user;

  const donor = await Donor.findOne({ email: normalizedEmail });
  if (!donor) return null;

  if (donor.userId) {
    user = await User.findById(donor.userId);
    if (user) return user;
  }

  if (!createIfDonorOnly) return null;

  const randomPassword = crypto.randomBytes(24).toString('hex');
  user = await User.create({
    name: donor.name,
    email: normalizedEmail,
    mobileNumber: donor.mobileNumber,
    password: randomPassword,
    dateOfBirth: donor.dateOfBirth,
    gender: donor.gender === 'Not Specified' ? 'Prefer not to say' : donor.gender,
    location: {
      state: donor.state || '',
      district: donor.district || '',
      city: donor.city || '',
      address: donor.area || ''
    },
    role: 'user',
    isEmailVerified: false,
    termsAgreed: true
  });

  donor.userId = user._id;
  await donor.save();
  return user;
};

// Generate cryptographically random 6-digit numeric OTP
const generate6DigitOtp = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

const hashOtp = (email, purpose, otp) => crypto
  .createHmac('sha256', getJwtSecret())
  .update(`${normalizeEmailValue(email)}:${purpose}:${String(otp || '').trim()}`)
  .digest('hex');

const findValidOtp = async (email, otp, purpose) => {
  const normalizedEmail = normalizeEmailValue(email);
  const now = new Date();
  const otpRecord = await OTP.findOne({
    email: normalizedEmail,
    purpose,
    attempts: { $lt: OTP_MAX_ATTEMPTS },
    createdAt: { $gte: new Date(now.getTime() - OTP_EXPIRY_MS) }
  });
  if (!otpRecord) return null;

  const candidateHash = Buffer.from(hashOtp(normalizedEmail, purpose, otp));
  const storedHash = Buffer.from(String(otpRecord.otp || ''));
  const matches = candidateHash.length === storedHash.length && crypto.timingSafeEqual(candidateHash, storedHash);
  if (!matches) {
    await OTP.updateOne(
      { _id: otpRecord._id, attempts: { $lt: OTP_MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } }
    );
    return null;
  }

  const consumed = await OTP.deleteOne({ _id: otpRecord._id, attempts: { $lt: OTP_MAX_ATTEMPTS } });
  return consumed.deletedCount === 1 ? otpRecord : null;
};

const isDevelopmentOtpResponseEnabled = () =>
  process.env.NODE_ENV === 'development' && process.env.ALLOW_DEV_EMAIL_FALLBACK === 'true';

const getOtpDeliveryFailureMessage = (developmentMessage) =>
  isDevelopmentOtpResponseEnabled()
    ? developmentMessage
    : 'We could not send the verification code. Please try again shortly.';

const getDevelopmentOtp = (otpCode, isDelivered) =>
  isDevelopmentOtpResponseEnabled() && !isDelivered ? otpCode : undefined;

// Issue a fresh OTP in MongoDB and dispatch through the email API.
const issueAndSendOtp = async (email, purpose = 'VERIFY_EMAIL') => {
  const normalizedEmail = normalizeEmailValue(email);
  const existing = await OTP.findOne({ email: normalizedEmail, purpose });
  if (existing?.sentAt && Date.now() - new Date(existing.sentAt).getTime() < OTP_RESEND_COOLDOWN_MS) {
    const error = new Error('Please wait before requesting another verification code.');
    error.statusCode = 429;
    throw error;
  }
  const otpCode = generate6DigitOtp();

  await OTP.deleteMany({ email: normalizedEmail, purpose });
  await OTP.create({
    email: normalizedEmail,
    otp: hashOtp(normalizedEmail, purpose, otpCode),
    purpose
  });

  const emailResult = await sendOtpEmail(normalizedEmail, otpCode, purpose);
  const isDelivered = Boolean(emailResult?.delivered);

  // Remove undelivered OTPs in production so provider failures do not trigger 60s retry lockouts
  if (!isDelivered && !isDevelopmentOtpResponseEnabled()) {
    await OTP.deleteMany({ email: normalizedEmail, purpose });
  }

  return {
    otpCode,
    isDelivered,
    emailError: emailResult?.error || null
  };
};

/**
 * @desc    Register a new user (or re-issue OTP for pending unverified signup)
 * @route   POST /api/auth/register
 * @access  Public
 */
exports.register = async (req, res, next) => {
  try {
    const { name, email, mobileNumber, password, dateOfBirth, gender, location, termsAgreed } = req.body;

    if (!name || !email || !mobileNumber || !password || !String(password).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide full name, email, mobile number, and password.'
      });
    }

    if (termsAgreed === false) {
      return res.status(400).json({
        success: false,
        message: 'You must agree to the terms and conditions to register.'
      });
    }

    const normalizedEmail = normalizeEmailValue(email);

    // Check if user already exists
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      if (existingUser.isSuspended) {
        return res.status(403).json({
          success: false,
          message: 'Your account is suspended. Please contact platform administration.'
        });
      }

      if (existingUser.isEmailVerified) {
        return res.status(400).json({
          success: false,
          message: 'An account with this email address already exists. Please log in.'
        });
      }

      const linkedDonorExists = await Donor.exists({ userId: existingUser._id });
      if (linkedDonorExists) {
        return res.status(400).json({
          success: false,
          message: 'A donor account with this email already exists. Use Forgot Password or Verify Email to activate access.'
        });
      }

      // Unverified pending signup: refresh details and issue a new OTP
      existingUser.name = name;
      existingUser.mobileNumber = mobileNumber;
      existingUser.password = password;
      if (dateOfBirth) existingUser.dateOfBirth = dateOfBirth;
      if (gender) existingUser.gender = gender;
      if (location) existingUser.location = location;
      if (termsAgreed !== undefined) existingUser.termsAgreed = termsAgreed;
      await existingUser.save();

      const { otpCode, isDelivered } = await issueAndSendOtp(existingUser.email, 'VERIFY_EMAIL');

      return res.status(200).json({
        success: true,
        isPendingVerification: true,
        message: isDelivered
          ? 'A fresh 6-digit verification code has been sent to your email.'
          : getOtpDeliveryFailureMessage('Email service unavailable: use the on-screen code below.'),
        email: existingUser.email,
        userId: existingUser._id,
        emailDelivered: isDelivered,
        devOtp: getDevelopmentOtp(otpCode, isDelivered)
      });
    }

    // Create user with isEmailVerified: false
    const user = await User.create({
      name,
      email: normalizedEmail,
      mobileNumber,
      password,
      dateOfBirth: dateOfBirth || undefined,
      gender,
      location: location || {},
      termsAgreed: termsAgreed !== undefined ? termsAgreed : true,
      isEmailVerified: false
    });

    const { otpCode, isDelivered } = await issueAndSendOtp(user.email, 'VERIFY_EMAIL');

    res.status(201).json({
      success: true,
      message: isDelivered
        ? 'Account created successfully! A 6-digit verification code has been sent to your email.'
        : `Account created. ${getOtpDeliveryFailureMessage('Email service unavailable: use the on-screen verification code')}`,
      email: user.email,
      userId: user._id,
      emailDelivered: isDelivered,
      devOtp: getDevelopmentOtp(otpCode, isDelivered)
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Verify email with 6-digit OTP
 * @route   POST /api/auth/verify-email
 * @access  Public
 */
exports.verifyEmail = async (req, res, next) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and verification code.'
      });
    }

    const normalizedEmail = normalizeEmailValue(email);
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (!existingUser) {
      return res.status(404).json({
        success: false,
        message: 'User account not found.'
      });
    }

    if (existingUser.isSuspended) {
      return res.status(403).json({
        success: false,
        message: 'Your account is suspended. Please contact platform administration.'
      });
    }

    const otpRecord = await findValidOtp(normalizedEmail, otp, 'VERIFY_EMAIL');

    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification code. Please request a new code.'
      });
    }

    // Mark user as verified
    const user = await User.findByIdAndUpdate(
      existingUser._id,
      { isEmailVerified: true },
      { new: true }
    );

    // Generate JWT
    const token = generateToken(user);

    // Set cookie
    res.cookie('token', token, getAuthCookieOptions());

    const donorProfile = await Donor.findOne({ userId: user._id });

    res.status(200).json({
      success: true,
      message: 'Email verified successfully! You are now logged in.',
      token,
      user,
      donorProfile
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    User Login
 * @route   POST /api/auth/login
 * @access  Public
 */
exports.login = async (req, res, next) => {
  try {
    const { email, password, rememberMe = true } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password.'
      });
    }

    const user = await User.findOne({ email: normalizeEmailValue(email) });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        message: 'Your account is suspended. Please contact platform administration.'
      });
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    // Check if email is verified
    if (!user.isEmailVerified) {
      const { otpCode, isDelivered } = await issueAndSendOtp(user.email, 'VERIFY_EMAIL');

      return res.status(403).json({
        success: false,
        isEmailVerified: false,
        email: user.email,
        message: isDelivered
          ? 'Your email is not verified yet. We have sent a new verification code to your email.'
          : `Your email is not verified yet. ${getOtpDeliveryFailureMessage('Email service unavailable: use the on-screen code')}`,
        emailDelivered: isDelivered,
        devOtp: getDevelopmentOtp(otpCode, isDelivered)
      });
    }

    const rememberSession = rememberMe !== false;
    // Generate JWT
    const token = generateToken(user, {
      expiresIn: rememberSession ? (process.env.JWT_EXPIRES_IN || '7d') : '12h'
    });

    res.cookie('token', token, getAuthCookieOptions({ includeMaxAge: rememberSession }));

    const donorProfile = await Donor.findOne({ userId: user._id });

    res.status(200).json({
      success: true,
      message: 'Login successful!',
      rememberMe: rememberSession,
      token,
      user,
      donorProfile
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Resend OTP
 * @route   POST /api/auth/resend-otp
 * @access  Public
 */
exports.resendOtp = async (req, res, next) => {
  try {
    const { email, purpose = 'VERIFY_EMAIL' } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email address.'
      });
    }

    if (!VALID_OTP_PURPOSES.includes(purpose)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid verification code purpose.'
      });
    }

    const normalizedEmail = normalizeEmailValue(email);
    const user =
      purpose === 'RESET_PASSWORD'
        ? await resolveUserByEmailOrDonor(normalizedEmail, { createIfDonorOnly: true })
        : await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Account not found with this email.'
      });
    }

    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        message: 'Your account is suspended. Please contact platform administration.'
      });
    }

    if (purpose === 'VERIFY_EMAIL' && user.isEmailVerified) {
      return res.status(400).json({
        success: false,
        message: 'This email address is already verified. Please log in.'
      });
    }

    const otpTargetEmail = purpose === 'RESET_PASSWORD' ? normalizedEmail : user.email;
    const { otpCode, isDelivered } = await issueAndSendOtp(otpTargetEmail, purpose);

    res.status(200).json({
      success: true,
      message: isDelivered
        ? `A fresh verification code has been sent to ${otpTargetEmail}.`
        : getOtpDeliveryFailureMessage('Fresh verification code generated; use the on-screen code.'),
      emailDelivered: isDelivered,
      devOtp: getDevelopmentOtp(otpCode, isDelivered)
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Forgot Password - Request Reset OTP
 * @route   POST /api/auth/forgot-password
 * @access  Public
 */
exports.forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Please provide your email address.'
      });
    }

    const normalizedEmail = normalizeEmailValue(email);
    const user = await resolveUserByEmailOrDonor(normalizedEmail, { createIfDonorOnly: true });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No account registered with this email address.'
      });
    }

    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        message: 'Your account is suspended. Please contact platform administration.'
      });
    }

    const { otpCode, isDelivered } = await issueAndSendOtp(normalizedEmail, 'RESET_PASSWORD');

    res.status(200).json({
      success: true,
      message: isDelivered
        ? 'Password reset code has been sent to your email.'
        : getOtpDeliveryFailureMessage('Password reset code generated; use the on-screen code.'),
      emailDelivered: isDelivered,
      devOtp: getDevelopmentOtp(otpCode, isDelivered)
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Reset Password with OTP
 * @route   POST /api/auth/reset-password
 * @access  Public
 */
exports.resetPassword = async (req, res, next) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email, OTP code, and new password.'
      });
    }

    if (String(newPassword).trim().length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 non-space characters.'
      });
    }

    const normalizedEmail = normalizeEmailValue(email);
    const user = await resolveUserByEmailOrDonor(normalizedEmail);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User account not found.'
      });
    }

    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        message: 'Your account is suspended. Please contact platform administration.'
      });
    }

    const otpRecord = await findValidOtp(normalizedEmail, otp, 'RESET_PASSWORD');

    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset code.'
      });
    }

    // Update password (pre-save hook hashes with bcrypt), bump tokenVersion, and confirm email ownership
    user.password = newPassword;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    if (!user.isEmailVerified) {
      user.isEmailVerified = true;
    }
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Password has been reset successfully! You can now log in with your new password.'
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Get Current Logged In User
 * @route   GET /api/auth/me
 * @access  Private
 */
exports.getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    const donorProfile = await Donor.findOne({ userId: req.user._id });

    res.status(200).json({
      success: true,
      user,
      donorProfile
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Logout User / Clear Cookie
 * @route   POST /api/auth/logout
 * @access  Private
 */
exports.logout = async (req, res) => {
  if (req.user?._id) {
    await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } }).catch(() => {});
  }
  res.clearCookie('token', getAuthCookieOptions({ includeMaxAge: false }));
  res.status(200).json({
    success: true,
    message: 'Logged out successfully.'
  });
};

exports.generate6DigitOtp = generate6DigitOtp;
exports.getAuthCookieOptions = getAuthCookieOptions;
exports.OTP_EXPIRY_MS = OTP_EXPIRY_MS;
exports.VALID_OTP_PURPOSES = VALID_OTP_PURPOSES;
exports.hashOtp = hashOtp;
exports.findValidOtp = findValidOtp;
exports.OTP_MAX_ATTEMPTS = OTP_MAX_ATTEMPTS;
exports.OTP_RESEND_COOLDOWN_MS = OTP_RESEND_COOLDOWN_MS;
exports.issueAndSendOtp = issueAndSendOtp;

