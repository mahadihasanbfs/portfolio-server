const jwt = require('jsonwebtoken');
const { ObjectId } = require('mongodb');
const { user_collection } = require('../Collection/all_collection');

const { ADMIN_DESIGNATIONS, effective, can } = require('./access');

require('dotenv').config();
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be set to a random string of at least 32 characters');
const JWT_SECRET = process.env.JWT_SECRET;

const fail = (res, status, message) =>
      res.status(status).send({ success: false, message, request_time: new Date().getTime() });

// Verifies the JWT issued by /auth/sign-in and loads the user into req.user.
const authenticate = async (req, res, next) => {
      try {
            const header = req.header('Authorization') || '';
            const token = header.startsWith('Bearer ') ? header.slice(7) : null;
            if (!token) return fail(res, 401, 'Sign in required');

            const decoded = jwt.verify(token, JWT_SECRET);
            const user = await user_collection.findOne({ _id: new ObjectId(decoded.userId) });
            if (!user) return fail(res, 401, 'User not found');
            if (user.active === false) return fail(res, 401, 'This account has been deactivated');

            const { password, ...safe } = user;
            req.user = safe;
            next();
      } catch (error) {
            return fail(res, 401, 'Invalid or expired token');
      }
};

const admin_only = (req, res, next) =>
      authenticate(req, res, () => {
            if (!ADMIN_DESIGNATIONS.includes(req.user.designation)) {
                  return fail(res, 403, 'Admin access required');
            }
            next();
      });

const CEO_DESIGNATION = 'Chief Executive Officer';

const ceo_only = (req, res, next) =>
      authenticate(req, res, () => {
            if (req.user.designation !== CEO_DESIGNATION) return fail(res, 403, 'Only the CEO can do this');
            next();
      });

// Signed-in user who may open this dashboard page: full admins, or a role/custom list that includes the page.
const page_only = (key) => (req, res, next) =>
      authenticate(req, res, async () => {
            try {
                  const access = await effective(req.user);
                  if (!can(access.permissions, key)) return fail(res, 403, 'You do not have access to this page');
                  req.access = access;
                  next();
            } catch (error) {
                  next(error);
            }
      });

// Like authenticate, but a missing or bad token is fine: req.user is only set when the token is valid.
const optional_auth = async (req, res, next) => {
      try {
            const header = req.header('Authorization') || '';
            if (header.startsWith('Bearer ')) {
                  const decoded = jwt.verify(header.slice(7), JWT_SECRET);
                  const user = await user_collection.findOne({ _id: new ObjectId(decoded.userId) });
                  if (user && user.active !== false) { const { password, ...safe } = user; req.user = safe; }
            }
      } catch (error) { /* treated as signed out */ }
      next();
};

module.exports = { authenticate, optional_auth, admin_only, ceo_only, page_only, CEO_DESIGNATION, JWT_SECRET, ADMIN_DESIGNATIONS };
