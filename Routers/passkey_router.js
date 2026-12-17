const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { authenticate } = require('../Middleware/admin_only');
const p = require('../Modules/passkey_module');
const router = express.Router();

// Sign-in attempts and password checks get the same tight limit as password sign-in.
const limit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts. Try again in 15 minutes.' } });

router.post('/login-options', limit, p.login_options);
router.post('/login', limit, p.login);
router.post('/register-options', limit, authenticate, p.register_options);
router.post('/register', limit, authenticate, p.register);
router.get('/', authenticate, p.list);
router.delete('/:id', authenticate, p.remove);

module.exports = router;
