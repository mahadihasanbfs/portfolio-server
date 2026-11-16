const express = require("express");
const router = express.Router();
const { authenticate } = require("../Middleware/admin_only");
const { effective, can } = require("../Middleware/access");
const m = require("../Modules/bank_module");

router.get("/me", authenticate, m.get_mine);
router.put("/me", authenticate, m.save_mine);
// Admins, or staff whose role has the Employees or Invoice (accounts) page.
const accounts_or_admin = (req, res, next) =>
      authenticate(req, res, async () => {
            try {
                  const { permissions } = await effective(req.user);
                  if (can(permissions, "/dashboard/employee-management") || can(permissions, "/dashboard/invoice")) return next();
                  res.status(403).send({ success: false, message: "You do not have access to this page", request_time: new Date().getTime() });
            } catch (e) { next(e); }
      });
router.get("/user/:userId", accounts_or_admin, m.get_one);

module.exports = router;
