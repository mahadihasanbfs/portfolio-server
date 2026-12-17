const express = require("express");
const multer = require("multer");
const router = express.Router();
const { page_only, ceo_only } = require("../Middleware/admin_only");
const s = require("../Modules/social_module");

// The platforms redirect the browser here, so it cannot carry our Authorization header.
router.get("/callback/:provider", s.callback);

router.get("/cron", s.cron); // secured by CRON_SECRET

// Publishing as the company needs the Social Handle page: admins, or people an admin grants it to.
const social = page_only("/dashboard/social-handle");
const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024, files: 1 },
      fileFilter: (req, file, cb) => (/^image\/(jpeg|png|webp)$/.test(file.mimetype) ? cb(null, true) : cb(Object.assign(new Error("Only JPG, PNG or WebP images"), { status: 400 }))),
});

router.get("/accounts", social, s.accounts);
// App keys and account linking: CEO only.
router.get("/settings", ceo_only, s.settings);
router.put("/settings", ceo_only, s.save_settings);
router.get("/auth-url/:provider", ceo_only, s.auth_url);
router.delete("/accounts/:platform", ceo_only, s.disconnect);
router.post("/upload", social, upload.single("image"), s.upload);
router.get("/video-signature", social, s.video_signature);
router.post("/publish", social, s.publish);
router.get("/posts", social, s.posts);
router.delete("/posts/:id", social, s.cancel);

module.exports = router;
