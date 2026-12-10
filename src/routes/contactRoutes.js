const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { sendContactInquiryEmail } = require('../services/emailService');

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many contact submissions from this IP. Please try again later.'
  }
});

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;

router.post('/', contactLimiter, async (req, res, next) => {
  try {
    const { name, email, phone, subject, message } = req.body;
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim() : '';
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
    const cleanMessage = typeof message === 'string' ? message.trim() : '';

    if (!cleanName || !cleanEmail || !cleanMessage) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and message are required.'
      });
    }

    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address.'
      });
    }

    if (
      cleanName.length > 100 ||
      cleanEmail.length > 150 ||
      cleanPhone.length > 30 ||
      cleanSubject.length > 150 ||
      cleanMessage.length > 3000
    ) {
      return res.status(400).json({
        success: false,
        message: 'One or more contact fields exceed the maximum allowed length.'
      });
    }

    if (sendContactInquiryEmail) {
      await sendContactInquiryEmail({
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        subject: cleanSubject,
        message: cleanMessage
      }).catch((err) => {
        console.error('Contact email notification error:', err.message);
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Thank you for reaching out! A Blood Hero coordinator will respond to your inquiry shortly.'
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
