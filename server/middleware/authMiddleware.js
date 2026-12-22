
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { logFailure } = require('./operationalErrors');

function getPatientTokenVersion(user) {
  const { patientTokenVersion = 0 } = user;

  // Mongoose can leave a malformed stored value unset and record a cast error.
  if (
    user.errors?.patientTokenVersion ||
    !Number.isSafeInteger(patientTokenVersion) ||
    patientTokenVersion < 0
  ) {
    return undefined;
  }

  return patientTokenVersion;
}

function getAuthTokenVersion(user) {
  const { authTokenVersion = 0 } = user;
  if (user.errors?.authTokenVersion || !Number.isSafeInteger(authTokenVersion) || authTokenVersion < 0) return undefined;
  return authTokenVersion;
}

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

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
    }

    let user;
    try {
      user = await User.findById(decoded.sub);
    } catch {
      logFailure(req, res, 'authentication_lookup_failed', 'database_unavailable', 503);
      return res.status(503).json({ success: false, message: 'Authentication is temporarily unavailable. Please try again.' });
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account not found.',
      });
    }

    if (
      user.isActive === false ||
      (user.role === 'patient' && user.patientArchiveSuspended === true)
    ) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Please contact the hospital administrator.',
      });
    }

    const currentAuthVersion = getAuthTokenVersion(user);
    const tokenAuthVersion = decoded.authTokenVersion === undefined ? 0 : decoded.authTokenVersion;
    if (currentAuthVersion === undefined || tokenAuthVersion !== currentAuthVersion) {
      return res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
    }

    if (user.role === 'patient') {
      const currentVersion = getPatientTokenVersion(user);
      const { patientTokenVersion: tokenVersion = 0 } = decoded;

      if (currentVersion === undefined || tokenVersion !== currentVersion) {
        return res.status(401).json({
          success: false,
          message: 'Invalid or expired authentication token.',
        });
      }
    }

    req.user = user;

    next();
  } catch {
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

module.exports = { protect, authorize, getPatientTokenVersion, getAuthTokenVersion };
