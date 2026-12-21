const Branch = require('../models/branch');
const Vehicle = require('../models/vehicle');
const Booking = require('../models/booking');
const User = require('../models/user');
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
const { escapeRegex } = require('../utils/search');

const CITY_SEARCH_MAX_LENGTH = 60;

/**
 * Create a new branch
 * POST /api/branches
 */
const createBranch = asyncHandler(async (req, res) => {
  const { name, code, address, phone, email } = req.body;

  // Check code uniqueness
  const existing = await Branch.findOne({ code: code.toUpperCase() });
  if (existing) {
    return badRequestResponse(res, `Branch code "${code}" already exists`);
  }

  const branch = await Branch.create({
    name,
    code: code.toUpperCase(),
    address,
    phone,
    email
  });

  return createdResponse(res, branch, 'Branch created successfully');
});

/**
 * Paginated list of branches
 * GET /api/branches
 */
const getBranches = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);

  // Optional filter by city: matched literally (metacharacters escaped), case-insensitive
  const filter = {};
  const city = typeof req.query.city === 'string'
    ? req.query.city.trim().slice(0, CITY_SEARCH_MAX_LENGTH)
    : '';
  if (city) filter['address.city'] = new RegExp(escapeRegex(city), 'i');
  // Inactive branches are hidden unless staff explicitly ask for them: an admin
  // then sees every branch, a manager only the inactive branches it manages.
  const role = req.currentUser?.role;
  const includeInactive = req.query.includeInactive === 'true';
  if (includeInactive && role === 'admin') {
    // no isActive filter
  } else if (includeInactive && role === 'agency_manager') {
    filter.$or = [
      { isActive: { $ne: false } },
      { _id: { $in: req.currentUser.branchIds || [] } }
    ];
  } else {
    filter.isActive = { $ne: false };
  }

  const [branches, total] = await Promise.all([
    Branch.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Branch.countDocuments(filter)
  ]);

  return paginatedResponse(res, branches, getPaginationMeta(page, limit, total), 'Branches retrieved successfully');
});

/**
 * Get branch details by ID
 * GET /api/branches/:id
 */
const getBranchById = asyncHandler(async (req, res) => {
  const branch = await Branch.findById(req.params.id).lean();
  if (!branch) {
    return notFoundResponse(res, 'Branch');
  }
  return successResponse(res, branch, 'Branch retrieved successfully');
});

/**
 * Update a branch
 * PATCH /api/branches/:id
 *
 * Admins may update any branch; an agency_manager only the branches listed in
 * its branchIds. The scope check runs before the lookup so a manager cannot
 * probe which branch IDs exist.
 */
const updateBranch = asyncHandler(async (req, res) => {
  const { name, code, address, phone, email } = req.body;

  if (req.currentUser?.role !== 'admin') {
    const branchIds = req.currentUser?.branchIds || [];
    if (!branchIds.some((id) => String(id) === String(req.params.id))) {
      return forbiddenResponse(res, 'Branch is outside your scope');
    }
  }

  const branch = await Branch.findById(req.params.id);
  if (!branch) {
    return notFoundResponse(res, 'Branch');
  }

  // Check code uniqueness if changed
  if (code && code.toUpperCase() !== branch.code) {
    const existing = await Branch.findOne({ code: code.toUpperCase() });
    if (existing) {
      return badRequestResponse(res, `Branch code "${code}" already exists`);
    }
    branch.code = code.toUpperCase();
  }

  // Update provided fields
  if (name !== undefined) branch.name = name;
  if (address !== undefined) branch.address = { ...branch.address, ...address };
  if (phone !== undefined) branch.phone = phone;
  if (email !== undefined) branch.email = email;

  await branch.save();
  return successResponse(res, branch, 'Branch updated successfully');
});

/**
 * Delete a branch
 * DELETE /api/branches/:id
 *
 * Deletion is blocked while the branch is still referenced by vehicles or
 * bookings, to avoid dangling references. Users referencing the branch are
 * detached automatically.
 */
const deleteBranch = asyncHandler(async (req, res) => {
  const branch = await Branch.findById(req.params.id);
  if (!branch) {
    return notFoundResponse(res, 'Branch');
  }

  // Block deletion while the branch is still referenced
  const [vehicleCount, bookingCount] = await Promise.all([
    Vehicle.countDocuments({ branch: branch._id, isDeleted: false }),
    Booking.countDocuments({
      $or: [{ pickupBranch: branch._id }, { returnBranch: branch._id }]
    })
  ]);

  if (vehicleCount > 0 || bookingCount > 0) {
    return conflictResponse(
      res,
      'Cannot delete: branch is still referenced by vehicles or bookings'
    );
  }

  // Detach the branch from any users
  await User.updateMany({ branchIds: branch._id }, { $pull: { branchIds: branch._id } });

  await Branch.findByIdAndDelete(branch._id);

  return successResponse(res, null, 'Branch deleted successfully');
});

module.exports = {
  createBranch,
  getBranches,
  getBranchById,
  updateBranch,
  deleteBranch
};
