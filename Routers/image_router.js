const express = require("express");
const multer = require("multer");
const { get_image_by_id, upload_image, get_blurred_image_by_id } = require("../Modules/image_module");
const router = express.Router();

const storage = multer.memoryStorage();
const ALLOWED = /^(image\/(jpeg|png|webp|gif)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))$/;
const upload = multer({
    storage: storage,
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => (ALLOWED.test(file.mimetype) ? cb(null, true) : cb(Object.assign(new Error('Only images, PDF or Word files are allowed'), { status: 400 }))),
});


router.get('/:id', get_image_by_id);
router.get('/blur/:id', get_blurred_image_by_id);

router.post('/upload-image', upload.single('image'), upload_image);

module.exports = router