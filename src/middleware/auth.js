const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getJwtSecret } = require('../config/security');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const extractRequestToken = (req) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return { token: authHeader.split(' ')[1], fromCookie: false };
  }
  if (req.cookies && req.cookies.token) {
    return { token: req.cookies.token, fromCookie: true };
  }
  return { token: null, fromCookie: false };
};

const isSafeCookieMutation = (req) => {
  if (!MUTATING_METHODS.has(req.method)) return true;
  const hasCustomHeader = Boolean(req.headers['x-requested-with']);
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  return hasCustomHeader || contentType.includes('application/json');
};

const verifyUserFromToken = async (token) => {
  const decoded = jwt.verify(token, getJwtSecret());
  const user = await User.findById(decoded.id).select('-password');
  if (!user) return { errorStatus: 401, errorMessage: 'The user belonging to this token no longer exists.' };

  const currentVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
  const tokenVersion = typeof decoded.v === 'number' ? decoded.v : 0;
  if (tokenVersion !== currentVersion) {
    return { errorStatus: 401, errorMessage: 'Session invalidated. Please log in again.' };
  }

  if (user.isSuspended) {
    return { errorStatus: 403, errorMessage: 'Your account has been suspended. Please contact support.' };
  }

  return { user };
};

const protect = async (req, res, next) => {
  const { token, fromCookie } = extractRequestToken(req);

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access denied. Please log in to continue.'
    });
  }

  // Block cross-site HTML form POSTs relying purely on SameSite=None cookies
  if (fromCookie && !isSafeCookieMutation(req)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: missing required request header or JSON content type.'
    });
  }

  try {
    const result = await verifyUserFromToken(token);
    if (result.errorStatus) {
      return res.status(result.errorStatus).json({
        success: false,
        message: result.errorMessage
      });
    }

    req.user = result.user;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired session. Please log in again.'
    });
  }
};

/**
 * Populates req.user when a valid session token is present, without blocking anonymous visitors.
 */
const optionalProtect = async (req, res, next) => {
  const { token } = extractRequestToken(req);
  if (!token) return next();

  try {
    const result = await verifyUserFromToken(token);
    if (result.user) {
      req.user = result.user;
    }
  } catch {
    // Ignore expired or malformed optional tokens on public routes
  }
  return next();
};

module.exports = { protect, optionalProtect };
