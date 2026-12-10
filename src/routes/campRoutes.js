const express = require('express');
const router = express.Router();
const {
  getCamps,
  getCampById,
  registerForCamp,
  cancelCampRegistration,
  getMyCampRegistrations,
  createCamp,
  updateCamp,
  deleteCamp
} = require('../controllers/campController');
const { protect, optionalProtect } = require('../middleware/auth');
const { requireVerified } = require('../middleware/requireVerified');
const { requireRole } = require('../middleware/requireRole');

// Public
router.get('/', getCamps);
router.get('/me/registrations', protect, getMyCampRegistrations);
router.get('/:id', optionalProtect, getCampById);

// User registration
router.post('/:id/register', protect, requireVerified, registerForCamp);
router.delete('/:id/register', protect, cancelCampRegistration);

// Admin camp management
router.post('/', protect, requireRole('admin'), createCamp);
router.put('/:id', protect, requireRole('admin'), updateCamp);
router.delete('/:id', protect, requireRole('admin'), deleteCamp);

module.exports = router;

