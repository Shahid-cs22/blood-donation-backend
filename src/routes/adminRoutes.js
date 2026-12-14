const express = require('express');
const router = express.Router();
const {
  getDashboardStats,
  getUsers,
  toggleUserSuspension,
  updateUserRole,
  getDonorsAdmin,
  updateDonorAdmin,
  importDonors,
  exportCsv,
  testEmail,
  getAnnouncements,
  sendAnnouncement
} = require('../controllers/adminController');
const { protect } = require('../middleware/auth');
const { requireRole } = require('../middleware/requireRole');

// All admin routes strictly require authentication and 'admin' role
router.use(protect);
router.use(requireRole('admin'));

router.get('/dashboard', getDashboardStats);
router.get('/users', getUsers);
router.patch('/users/:id/suspend', toggleUserSuspension);
router.patch('/users/:id/role', updateUserRole);
router.get('/donors', getDonorsAdmin);
router.put('/donors/:id', updateDonorAdmin);
router.post('/donors/import', importDonors);
router.get('/export/:type', exportCsv);
router.post('/test-email', testEmail);
router.get('/announcements', getAnnouncements);
router.post('/announcements', sendAnnouncement);

module.exports = router;

