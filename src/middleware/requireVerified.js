const requireVerified = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required.'
    });
  }

  if (!req.user.isEmailVerified) {
    return res.status(403).json({
      success: false,
      isEmailVerified: false,
      message: 'Please verify your email address before performing this action.'
    });
  }

  next();
};

module.exports = { requireVerified };

