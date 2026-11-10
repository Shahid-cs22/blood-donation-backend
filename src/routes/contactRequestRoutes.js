const express = require('express');
const router = express.Router();
const {
  createContactRequest,
  getMyContactRequests,
  respondToContactRequest
} = require('../controllers/contactRequestController');
const { protect } = require('../middleware/auth');
const { requireVerified } = require('../middleware/requireVerified');

router.post('/', protect, requireVerified, createContactRequest);
router.get('/me', protect, getMyContactRequests);
router.patch('/:id/respond', protect, requireVerified, respondToContactRequest);

module.exports = router;

