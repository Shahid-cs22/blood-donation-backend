const express = require('express');
const router = express.Router();
const {
  createDonation,
  getMyDonations,
  getAllDonations,
  getDonationById,
  updateMyDonation,
  updateDonationStatus,
  cancelMyDonation
} = require('../controllers/donationController');
const { protect } = require('../middleware/auth');
const { requireVerified } = require('../middleware/requireVerified');
const { requireRole } = require('../middleware/requireRole');

router.post('/', protect, requireVerified, createDonation);
router.get('/me', protect, getMyDonations);
router.get('/', protect, requireRole('admin'), getAllDonations);
router.get('/:id', protect, getDonationById);
router.put('/:id', protect, requireVerified, updateMyDonation);
router.patch('/:id/status', protect, requireVerified, updateDonationStatus);
router.delete('/:id', protect, requireVerified, cancelMyDonation);

module.exports = router;

