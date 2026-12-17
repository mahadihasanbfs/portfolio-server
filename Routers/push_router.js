const express = require("express");
const router = express.Router();
const { authenticate } = require("../Middleware/admin_only");
const p = require("../Modules/push_module");

router.get("/inbox", p.inbox); // the Android service signs in with its own device token
router.use(authenticate);
router.get("/config", p.config);
router.get("/mine", p.mine);
router.post("/read", p.read);
router.post("/devices", p.register);
router.delete("/devices", p.unregister);
router.get("/people", p.ceo_only, p.people);
router.get("/history", p.ceo_only, p.history);
router.post("/send", p.ceo_only, p.send);

module.exports = router;
