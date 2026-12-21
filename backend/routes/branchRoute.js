const express = require('express');
const router = express.Router();
const auth = require('../middlewares/auth');
const { authorize } = require('../middlewares/role');
const { validate } = require('../middlewares/validate');
const branchRules = require('../validators/branchValidator');
const {
  createBranch,
  getBranches,
  getBranchById,
  updateBranch,
  deleteBranch
} = require('../controllers/branchController');

// Public routes: the vehicle catalogue and detail pages list agencies and let
// anonymous visitors filter/select them, so no authentication is required here.
// The list reads an optional token so staff can ask for inactive branches.
router.get('/', auth.optional, getBranches);
router.get('/:id', getBranchById);

// Create: admin only
router.post(
  '/',
  auth.check,
  authorize('admin'),
  branchRules.create,
  validate,
  createBranch
);

// Update: admin, or an agency_manager on one of its own branches (checked in
// the controller against req.currentUser.branchIds)
router.patch(
  '/:id',
  auth.check,
  authorize('admin', 'agency_manager'),
  branchRules.update,
  validate,
  updateBranch
);

// Delete: admin only
router.delete(
  '/:id',
  auth.check,
  authorize('admin'),
  deleteBranch
);

module.exports = router;
