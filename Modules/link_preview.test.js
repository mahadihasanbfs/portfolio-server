const test = require("node:test");
const assert = require("node:assert");
const { parse, is_public, allowed_url } = require("./link_preview");

test("only public addresses are reachable", () => {
      for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "64:ff9b::7f00:1"]) assert.equal(is_public(ip), false, ip);
      for (const ip of ["8.8.8.8", "2606:4700:4700::1111"]) assert.equal(is_public(ip), true, ip);
      for (const url of ["file:///etc/passwd", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://example.com:5010/", "http://a@example.com/"]) assert.throws(() => allowed_url(url), url);
});

test("reads Open Graph tags", () => {
      const html = `<title>Plain</title><meta property="og:title" content="A &amp; B"><meta content='Text' name='description'><meta property="og:image" content="/p.png">`;
      assert.deepEqual(parse(html, new URL("https://example.com/x")), { title: "A & B", description: "Text", site: "", image: "https://example.com/p.png" });
});
