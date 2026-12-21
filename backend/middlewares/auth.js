const jwtHelpers = require('../utils/jwtHelpers');
const mongoose = require('mongoose');
const logger = require('../utils/logger');
const User = require('../models/user');
const { unauthorizedResponse } = require('../utils/apiResponse');
const { asyncHandler } = require('./asyncHandler');
const { effectiveRole } = require('./role');

exports.check = asyncHandler(async (req, res, next) => {
  const authorization = req.get('authorization')?.trim();
  const [scheme, token] = authorization?.split(/\s+/) || [];

  if (scheme !== 'Bearer' || !token) {
    logger.warn('Unauthorized access attempt', {
      ip: req.ip,
      path: req.path
    });
    return unauthorizedResponse(res, 'Unauthorized');
  }

  const payload = jwtHelpers.verify(token);

  if (payload?.sub && mongoose.isValidObjectId(payload.sub)) {
    const user = await User.findById(payload.sub).select('isActive').lean();
    if (!user || user.isActive === false) {
      logger.warn('Unauthorized access attempt', {
        ip: req.ip,
        path: req.path
      });
      return unauthorizedResponse(res, 'Account is disabled');
    }
    req.userId = payload.sub;
    return next();
  }

  logger.warn('Unauthorized access attempt', {
    ip: req.ip,
    path: req.path
  });

  return unauthorizedResponse(res, 'Unauthorized');
});

/**
 * Optional authentication for public routes: when a valid Bearer token of an
 * active account is present, sets req.userId and req.currentUser (same shape as
 * authorize()); otherwise the request continues anonymously. Never responds 401.
 */
exports.optional = async (req, res, next) => {
  const authorization = req.get('authorization')?.trim();
  if (!authorization) return next();

  const [scheme, token] = authorization.split(/\s+/);
  const payload = scheme === 'Bearer' && token ? jwtHelpers.verify(token) : null;
  if (!payload?.sub || !mongoose.isValidObjectId(payload.sub)) return next();

  try {
    const user = await User.findById(payload.sub)
      .select('_id role isAdmin isActive branchIds')
      .lean();
    if (user && user.isActive !== false) {
      req.userId = payload.sub;
      req.currentUser = { ...user, role: effectiveRole(user) };
    }
  } catch (error) {
    logger.warn('Optional authentication failed, continuing anonymously', {
      path: req.path,
      error: error.message
    });
  }
  return next();
};
