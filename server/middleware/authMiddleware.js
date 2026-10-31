
const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Verify JWT and authenticate the user
async function protect(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in.',
      });
    }

    const token = authHeader.split(' ')[1];

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.sub);

    if (!user) {
  return res.status(401).json({
    success: false,
    message: 'User account not found.',
  });
}

if (user.isActive === false) {
  return res.status(403).json({
    success: false,
    message: 'Your account has been deactivated. Please contact the hospital administrator.',
  });
}

    req.user = user;

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token.',
    });
  }
}

// Check whether the authenticated user has an allowed role
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to access this resource.',
      });
    }

    next();
  };
}

module.exports = { protect, authorize };
