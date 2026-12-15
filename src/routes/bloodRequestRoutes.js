const express = require('express');
const router = express.Router();
const {
  createRequest,
  getAllRequests,
  getMyRequests,
  getRequestById,
  updateMyRequest,
  updateRequestStatus,
  cancelMyRequest,
  retryRequestNotifications
} = require('../controllers/bloodRequestController');
const { protect, optionalProtect } = require('../middleware/auth');
const { requireVerified } = require('../middleware/requireVerified');

// Public requests feed
router.get('/', optionalProtect, getAllRequests);
router.get('/me', protect, getMyRequests);
router.get('/:id', optionalProtect, getRequestById);

// Protected actions
router.post('/', protect, requireVerified, createRequest);
router.post('/:id/retry-notifications', protect, requireVerified, retryRequestNotifications);
router.put('/:id', protect, requireVerified, updateMyRequest);
router.patch('/:id/status', protect, requireVerified, updateRequestStatus);
router.delete('/:id', protect, requireVerified, cancelMyRequest);

module.exports = router;

