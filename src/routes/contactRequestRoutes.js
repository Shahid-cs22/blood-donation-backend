const express = require('express');
const router = express.Router();
const {
  createContactRequest,
  getMyContactRequests,
  getAdminContactRequests,
  respondToContactRequest
} = require('../controllers/contactRequestController');
const { protect } = require('../middleware/auth');
const { requireVerified } = require('../middleware/requireVerified');
const { requireRole } = require('../middleware/requireRole');

router.post('/', protect, requireVerified, createContactRequest);
router.get('/me', protect, getMyContactRequests);
router.get('/admin', protect, requireRole('admin'), getAdminContactRequests);
router.patch('/:id/respond', protect, requireVerified, respondToContactRequest);

module.exports = router;

