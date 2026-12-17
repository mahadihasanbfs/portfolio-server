const express = require("express");
const router = express.Router();
const { page_only, admin_only } = require("../Middleware/admin_only");
const w = require("../Modules/whatsapp_module");
const multer = require("multer");
const fs = require("fs");
const os = require("os");
const path = require("path");

// WhatsApp's own ceiling is 2 GB. The file waits in a temporary folder until it is sent, then is deleted.
const MAX_MB = 2000;
const TMP = path.join(os.tmpdir(), "wa-uploads");
fs.rmSync(TMP, { recursive: true, force: true }); // anything left over from a crash
const storage = multer.diskStorage({ destination: (req, file, done) => fs.mkdir(TMP, { recursive: true }, (e) => done(e, TMP)) });
const receive = multer({ storage, limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } }).single("file");
const upload = (req, res, next) => receive(req, res, (e) => (e
      ? res.status(400).send({ success: false, message: e.code === "LIMIT_FILE_SIZE" ? "File is larger than 2 GB, the WhatsApp limit" : "Upload failed" })
      : next()));

const staff = page_only("/dashboard/whatsapp"); // shared inbox: whoever has the page
router.get("/status", staff, w.status);
router.get("/chats", staff, w.list_chats);
router.get("/search", staff, w.search);
router.get("/chats/:jid/messages", staff, w.list_messages);
router.post("/chats/:jid/messages", staff, upload, w.send);
router.put("/chats/:jid/messages/:id/reaction", staff, w.react);
router.post("/chats/:jid/older", staff, w.older);
router.patch("/chats/:jid", staff, w.archive);
router.get("/chats/:jid/photo", staff, w.photo);
router.get("/chats/:jid/shared", staff, w.shared);
router.get("/chats/:jid/members", staff, w.members);
router.get("/media/:id", staff, w.media);
router.get("/thumb/:id", staff, w.poster);
router.get("/link-preview", staff, w.unfurl);
router.post("/connect", admin_only, w.connect); // only CEO / manager link or unlink the number
router.post("/logout", admin_only, w.logout);

module.exports = router;
