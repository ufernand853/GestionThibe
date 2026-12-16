const jwt = require('jsonwebtoken');
const config = require('../config');
const asyncHandler = require('../utils/asyncHandler');
const { HttpError } = require('../utils/errors');
const User = require('../models/User');

const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next();
  }
  const token = header.substring('Bearer '.length);
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const user = await User.findById(payload.sub).populate('role');
    if (!user || user.status !== 'active') {
      return next();
    }
    req.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role ? user.role.name : null,
      roleId: user.role ? user.role.id : null,
      permissions: user.role ? user.role.permissions : [],
      canEditItems: Boolean(user.canEditItems),
      canViewDepositRequestHistory: user.canViewDepositRequestHistory === true,
      canModifyQuantities: user.canModifyQuantities !== false,
      lastLoginAt: user.lastLoginAt,
      preferences:
        user.preferences && typeof user.preferences.toObject === 'function'
          ? user.preferences.toObject()
          : user.preferences || {}
    };
  } catch (error) {
    // Ignore invalid tokens to allow public routes to respond 401 when required
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) {
    throw new HttpError(401, 'No autorizado');
  }
  next();
}

function requirePermission(permission) {
  return function permissionMiddleware(req, res, next) {
    requireAuth(req, res, () => {
      const permissions = req.user?.permissions || [];
      if (!permissions.includes(permission)) {
        throw new HttpError(403, 'Permiso denegado');
      }
      next();
    });
  };
}

function requireQuantityModification(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user?.canModifyQuantities === false) {
      throw new HttpError(403, 'Este usuario no tiene permiso para modificar cantidades de stock');
    }
    next();
  });
}

function requireItemEditing(req, res, next) {
  requireAuth(req, res, () => {
    const permissions = req.user?.permissions || [];
    if (!permissions.includes('items.write') && !req.user?.canEditItems) {
      throw new HttpError(403, 'Este usuario no tiene permiso para editar artículos');
    }
    next();
  });
}

function restrictSellerAccess(req, res, next) {
  const sellerRouteAllowed = /^\/api\/(auth|local-sales)(?:\/|$)/.test(req.path);
  if (req.user?.role === 'Vendedor' && !sellerRouteAllowed) {
    throw new HttpError(403, 'El perfil Vendedor solo puede acceder a Venta desde Local');
  }
  next();
}

module.exports = {
  authenticate,
  requireAuth,
  requirePermission,
  requireQuantityModification,
  requireItemEditing,
  restrictSellerAccess
};
