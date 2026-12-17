const test = require("node:test");
const assert = require("node:assert");
const h = require("./social_helpers");

test("Instagram needs an image", () => {
      assert.ok(h.check_post("instagram", { text: "hi" }));
      assert.strictEqual(h.check_post("instagram", { text: "hi", media: [{ type: "image" }] }), null);
});

test("X counts links as 23 characters", () => {
      assert.strictEqual(h.length_for("x", `a https://example.com/${"b".repeat(400)}`), 25);
      assert.ok(h.check_post("x", { text: "a".repeat(281) }));
});

test("empty post is refused", () => assert.ok(h.check_post("facebook", { text: "" })));

test("LinkedIn text is escaped but hashtags stay", () => {
      assert.strictEqual(h.linkedin_text("(a) #tag"), "\\(a\\) #tag");
});

test("only our own Cloudinary images are accepted", () => {
      assert.ok(h.own_media("image", "https://res.cloudinary.com/demo/image/upload/v1/a.jpg", "demo"));
      assert.ok(!h.own_media("image", "https://res.cloudinary.com/other/image/upload/a.jpg", "demo"));
      assert.ok(!h.own_media("image", "http://localhost/a.jpg", "demo"));
      assert.ok(!h.own_media("image", "https://res.cloudinary.com.evil.test/demo/image/upload/a.jpg", "demo"));
});

require("node:test")("X counts emoji and CJK as 2, links as 23, Bangla as 1", () => {
      const { length_for } = require("./social_helpers");
      const assert = require("node:assert");
      assert.strictEqual(length_for("x", "a👨‍👩‍👧🇧🇩"), 5);
      assert.strictEqual(length_for("x", "日本"), 4);
      assert.strictEqual(length_for("x", "বাংলা"), 5);
      assert.strictEqual(length_for("x", "https://brightfuturesoft.com/a/very/long/path"), 23);
});

require("node:test")("media rules for several files", () => {
      const { check_post } = require("./social_helpers");
      const assert = require("node:assert");
      const image = { type: "image" }, video = { type: "video" };
      assert.strictEqual(check_post("instagram", { text: "", media: [image, video] }), null);
      assert.match(check_post("facebook", { text: "", media: [image, video] }), /one video/);
      assert.match(check_post("x", { text: "", media: Array(5).fill(image) }), /4 photos/);
      assert.match(check_post("threads", { text: "", media: Array(11).fill(image) }), /10 files/);
});
