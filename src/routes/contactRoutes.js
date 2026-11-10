const express = require('express');
const router = express.Router();
const { sendContactInquiryEmail } = require('../services/emailService');

router.post('/', async (req, res, next) => {
  try {
    const { name, email, phone, subject, message } = req.body;
    if (!name || !email || !message) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and message are required.'
      });
    }

    if (sendContactInquiryEmail) {
      await sendContactInquiryEmail({ name, email, phone, subject, message }).catch(err => {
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

