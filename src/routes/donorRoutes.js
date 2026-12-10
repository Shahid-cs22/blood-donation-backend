const express = require('express');
const router = express.Router();
const {
  createDonor,
  getDonors,
  getDonorById,
  getMyDonorProfile,
  updateMyDonorProfile,
  toggleAvailability,
  deleteMyDonorProfile
} = require('../controllers/donorController');
const { protect, optionalProtect } = require('../middleware/auth');
const { requireVerified } = require('../middleware/requireVerified');

// Public search & view
router.get('/', optionalProtect, getDonors);
router.get('/me', protect, getMyDonorProfile);
router.get('/:id', optionalProtect, getDonorById);

// Owner protected actions
router.post('/', protect, requireVerified, createDonor);
router.put('/me', protect, requireVerified, updateMyDonorProfile);
router.patch('/me/availability', protect, requireVerified, toggleAvailability);
router.delete('/me', protect, requireVerified, deleteMyDonorProfile);

module.exports = router;

