const mongoose = require('mongoose');
const crypto = require('crypto');
const User = require('../models/user');
const Branch = require('../models/branch');
const Booking = require('../models/booking');
const bcrypt = require('bcryptjs');
const { escapeRegex } = require('../utils/search');
const { effectiveRole } = require('../middlewares/role');
const { asyncHandler } = require('../middlewares/asyncHandler');
const {
  successResponse,
  createdResponse,
  notFoundResponse,
  badRequestResponse,
  conflictResponse,
  forbiddenResponse,
  paginatedResponse
} = require('../utils/apiResponse');
const { parsePagination, getPaginationMeta } = require('../utils/pagination');

const USER_FIELDS = 'name email role branchIds isActive createdAt';

/**
 * Accounts an agency manager may see: clients with a booking picked up or
 * returned at one of its branches, and non-admin accounts attached to one of
 * its branches. Admins (including legacy `isAdmin: true` accounts) are never
 * visible. Returns null for an admin (no restriction).
 */
const userScopeFor = async (actor = {}) => {
  if (actor.role === 'admin') return null;
  const branchIds = actor.branchIds || [];
  const customerIds = branchIds.length === 0 ? [] : await Booking.distinct('customer', {
    $or: [
      { pickupBranch: { $in: branchIds } },
      { returnBranch: { $in: branchIds } }
    ]
  });
  return {
    isAdmin: { $ne: true },
    $or: [
      { role: 'user', _id: { $in: customerIds } },
      { role: { $ne: 'admin' }, branchIds: { $in: branchIds } }
    ]
  };
};

// Active administrators, legacy `isAdmin: true` accounts included. Accounts
// created before `isActive` existed have no such field and count as active.
const ACTIVE_ADMIN_FILTER = {
  isActive: { $ne: false },
  $or: [{ role: 'admin' }, { isAdmin: true }]
};

const isSelf = (req) => {
  const actorId = req.currentUser?._id || req.userId;
  return actorId !== undefined && String(actorId) === String(req.params.id);
};

const isActiveAdmin = (user) => effectiveRole(user) === 'admin' && user.isActive !== false;

const otherActiveAdminExists = async (userId) =>
  (await User.countDocuments({ ...ACTIVE_ADMIN_FILTER, _id: { $ne: userId } })) > 0;

/**
 * Saves a change that removes `user` from the active administrators, unless it
 * would leave none. The count is checked again after the write: if two admins
 * were demoted concurrently and none is left, the change is undone. Returns
 * false when the change was refused or undone.
 */
const saveUnlessLastAdmin = async (user, previous) => {
  if (!(await otherActiveAdminExists(user._id))) return false;
  await user.save();
  if (await User.countDocuments(ACTIVE_ADMIN_FILTER) === 0) {
    await User.updateOne({ _id: user._id }, { $set: previous });
    return false;
  }
  return true;
};

const LAST_ADMIN_MESSAGE = 'At least one active administrator must remain';

/**
 * Paginated list of users with filters
 * GET /api/admin/users
 */
const listUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);

  // Build filter from query parameters
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  if (req.query.branchId && mongoose.isValidObjectId(req.query.branchId)) {
    filter.branchIds = req.query.branchId;
  }
  if (req.query.search) {
    const searchRegex = new RegExp(escapeRegex(String(req.query.search).slice(0, 60)), 'i');
    filter.$or = [
      { name: searchRegex },
      { email: searchRegex }
    ];
  }

  const scope = await userScopeFor(req.currentUser);
  const query = scope ? { $and: [filter, scope] } : filter;

  const [users, total] = await Promise.all([
    User.find(query)
      .select(USER_FIELDS)
      .populate('branchIds', 'name code')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(query)
  ]);

  return paginatedResponse(res, users, getPaginationMeta(page, limit, total), 'Users retrieved successfully');
});

/**
 * Get user details by ID
 * GET /api/admin/users/:id
 */
const getUserById = asyncHandler(async (req, res) => {
  // Out-of-scope accounts answer 404, like unknown ids, so a manager cannot
  // probe which accounts exist.
  const scope = await userScopeFor(req.currentUser);
  const query = scope ? { $and: [{ _id: req.params.id }, scope] } : { _id: req.params.id };
  const user = await User.findOne(query)
    .select(USER_FIELDS)
    .populate('branchIds', 'name code')
    .lean();

  if (!user) {
    return notFoundResponse(res, 'User');
  }

  return successResponse(res, user, 'User retrieved successfully');
});

/**
 * Update a user (role, branches, status)
 * PATCH /api/admin/users/:id
 */
const updateUser = asyncHandler(async (req, res) => {
  const { role, branchIds, isActive } = req.body;

  if (isSelf(req) && (role !== undefined || isActive !== undefined)) {
    return forbiddenResponse(res, 'You cannot change your own role or status');
  }

  const user = await User.findById(req.params.id);
  if (!user) {
    return notFoundResponse(res, 'User');
  }
  const previous = { role: user.role, isAdmin: user.isAdmin === true, isActive: user.isActive !== false };
  const wasActiveAdmin = isActiveAdmin(user);

  const actor = req.currentUser || {};
  const actorRole = actor.isAdmin ? 'admin' : actor.role || 'user';

  if (role !== undefined) {
    if (role === 'admin' && actorRole !== 'admin') {
      return forbiddenResponse(res, 'Insufficient permissions');
    }
    if (actorRole === 'agency_manager' && role !== 'user') {
      return forbiddenResponse(res, 'Insufficient permissions');
    }
    user.role = role;
    // The legacy flag would otherwise keep the account an admin whatever its role.
    user.isAdmin = false;
  }

  if (branchIds !== undefined) {
    if (actorRole === 'agency_manager') {
      if (!Array.isArray(branchIds) || branchIds.length === 0) {
        return badRequestResponse(res, 'Agency manager can only assign to assigned branches');
      }
      const actorBranches = (actor.branchIds || []).map((id) => String(id));
      const allAssigned = branchIds.every((id) => actorBranches.includes(String(id)));
      if (!allAssigned) {
        return forbiddenResponse(res, 'Cannot assign branches outside your scope');
      }
    }
    const validBranches = await Branch.find({ _id: { $in: branchIds } }).select('_id');
    if (validBranches.length !== branchIds.length) {
      return badRequestResponse(res, 'One or more branches are invalid');
    }
    user.branchIds = branchIds;
  }

  if (isActive !== undefined) user.isActive = isActive;

  if (wasActiveAdmin && !isActiveAdmin(user)) {
    if (!(await saveUnlessLastAdmin(user, previous))) {
      return conflictResponse(res, LAST_ADMIN_MESSAGE);
    }
  } else {
    await user.save();
  }

  const updatedUser = await User.findById(user._id)
    .select('name email role branchIds isActive')
    .populate('branchIds', 'name code')
    .lean();

  return successResponse(res, updatedUser, 'User updated successfully');
});

/**
 * Delete a user (soft delete)
 * DELETE /api/admin/users/:id
 */
const deleteUser = asyncHandler(async (req, res) => {
  if (isSelf(req)) {
    return forbiddenResponse(res, 'You cannot delete your own account');
  }

  const user = await User.findById(req.params.id);
  if (!user) {
    return notFoundResponse(res, 'User');
  }

  // Soft delete: deactivate account
  const wasActiveAdmin = isActiveAdmin(user);
  const previous = { isActive: user.isActive !== false };
  user.isActive = false;
  if (wasActiveAdmin) {
    if (!(await saveUnlessLastAdmin(user, previous))) {
      return conflictResponse(res, LAST_ADMIN_MESSAGE);
    }
  } else {
    await user.save();
  }

  return successResponse(res, null, 'User deleted successfully');
});

/**
 * Invite a new user
 * POST /api/admin/users/invite
 */
const inviteUser = asyncHandler(async (req, res) => {
  const { name, email, role = 'user', branchIds = [] } = req.body;
  const actor = req.currentUser || {};
  const actorRole = actor.isAdmin ? 'admin' : actor.role || 'user';

  if (role === 'admin' && actorRole !== 'admin') {
    return forbiddenResponse(res, 'Insufficient permissions');
  }
  if (actorRole === 'agency_manager') {
    if (role === 'admin') {
      return forbiddenResponse(res, 'Insufficient permissions');
    }
    if (!Array.isArray(branchIds) || branchIds.length === 0) {
      return badRequestResponse(res, 'Agency manager can only invite to assigned branches');
    }
    const actorBranches = (actor.branchIds || []).map((id) => String(id));
    const allAssigned = branchIds.every((id) => actorBranches.includes(String(id)));
    if (!allAssigned) {
      return forbiddenResponse(res, 'Cannot assign branches outside your scope');
    }
  }

  // Check if email already exists
  const existingUser = await User.findOne({ email });
  if (existingUser) {
    return conflictResponse(res, 'A user with this email already exists');
  }

  // Validate branchIds
  if (branchIds.length > 0) {
    const validBranches = await Branch.find({ _id: { $in: branchIds } }).select('_id');
    if (validBranches.length !== branchIds.length) {
      return badRequestResponse(res, 'One or more branches are invalid');
    }
  }

  // Generate random temporary password
  const tempPassword = crypto.randomBytes(12).toString('hex');
  const saltRounds = parseInt(process.env.BCRYPT_ROUNDS, 10) || 12;
  const hashedPassword = await bcrypt.hash(tempPassword, saltRounds);

  // Create user
  const user = await User.create({
    name,
    email,
    password: hashedPassword,
    role,
    branchIds,
    isActive: true
  });

  // The raw token is handed to the configured mail/webhook adapter in the
  // deployment layer. Only its hash is persisted, so a database leak cannot
  // be used to activate an account.
  const inviteToken = crypto.randomBytes(32).toString('hex');
  user.invitationTokenHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
  user.invitationExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  user.isActive = false;
  if (typeof user.save === 'function') await user.save();

  // An email adapter can consume this event without exposing the token in the
  // API response. Until configured, the invitation remains safely unusable.
  if (process.env.INVITATION_WEBHOOK_URL) {
    const axios = require('axios');
    await axios.post(process.env.INVITATION_WEBHOOK_URL, {
      email, name, role, token: inviteToken,
      expiresAt: user.invitationExpiresAt.toISOString()
    }, { timeout: 5000 });
  }

  return createdResponse(res, {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    branchIds: user.branchIds
  }, 'User invited successfully');
});

module.exports = {
  listUsers,
  getUserById,
  updateUser,
  deleteUser,
  inviteUser
};
