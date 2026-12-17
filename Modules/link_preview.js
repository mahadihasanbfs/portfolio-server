// Social-style preview for a link in a chat: reads the page's Open Graph tags.
// The links come from strangers, so only public web addresses are ever opened (no SSRF into our own network).
const http = require("http");
const https = require("https");
const dns = require("dns");
const net = require("net");
const zlib = require("zlib");

const MAX_BYTES = 1.5 * 1024 * 1024;

const private_v4 = new net.BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) private_v4.addSubnet(ip, bits, "ipv4");
const global_v6 = new net.BlockList();
global_v6.addSubnet("2000::", 3, "ipv6");
const tunnel_v6 = new net.BlockList();
tunnel_v6.addSubnet("2001::", 32, "ipv6");
tunnel_v6.addSubnet("2002::", 16, "ipv6");

const is_public = (ip) => {
      const family = net.isIP(ip);
      if (family === 4) return !private_v4.check(ip, "ipv4");
      return family === 6 && global_v6.check(ip, "ipv6") && !tunnel_v6.check(ip, "ipv6");
};

// Checked at connect time, so a name cannot resolve to one address for the check and another for the request.
const safe_lookup = (host, options, done) => dns.lookup(host, { ...options, all: true }, (err, list) => {
      if (err) return done(err);
      if (!list.length || list.some((a) => !is_public(a.address))) return done(new Error("Address not allowed"));
      return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

const allowed_url = (value) => {
      const url = new URL(value);
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password) throw new Error("Link not allowed");
      if (net.isIP(host) && !is_public(host)) throw new Error("Address not allowed");
      return url;
};

const get = (value, hops = 0) => new Promise((resolve, reject) => {
      const url = allowed_url(value);
      const req = (url.protocol === "https:" ? https : http).get(url, {
            agent: false, lookup: safe_lookup, signal: AbortSignal.timeout(6000),
            headers: { "user-agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)", accept: "text/html,image/*;q=0.8", "accept-encoding": "gzip, br" },
      }, (res) => {
            const type = String(res.headers["content-type"] || "");
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                  res.destroy();
                  return hops >= 4 ? reject(new Error("Too many redirects")) : resolve(get(new URL(res.headers.location, url).href, hops + 1));
            }
            if (res.statusCode !== 200) { res.destroy(); return reject(new Error("Page not available")); }
            if (/^image\//.test(type)) { res.destroy(); return resolve({ url, type, html: "" }); }
            if (!/html/.test(type)) { res.destroy(); return reject(new Error("Not a web page")); }
            const encoding = res.headers["content-encoding"];
            const body = encoding === "gzip" ? res.pipe(zlib.createGunzip()) : encoding === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
            const parts = [];
            let size = 0, done = false;
            const finish = () => {
                  if (done) return;
                  done = true;
                  res.destroy();
                  const charset = type.match(/charset=([\w-]+)/i)?.[1] || "utf-8";
                  let html;
                  try { html = new TextDecoder(charset).decode(Buffer.concat(parts)); } catch { html = Buffer.concat(parts).toString("utf8"); }
                  resolve({ url, type, html });
            };
            body.on("data", (c) => { parts.push(c); size += c.length; if (size >= MAX_BYTES) finish(); });
            body.on("end", finish);
            body.on("error", reject);
      });
      req.on("error", reject);
});

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s = "") => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? all;
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
}).trim();

const parse = (html, base) => {
      const meta = {};
      for (const [tag] of html.matchAll(/<meta\s[^>]*>/gi)) {
            const attr = {};
            for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attr[m[1].toLowerCase()] = m[2] ?? m[3];
            const key = (attr.property || attr.name || "").toLowerCase();
            if (key && attr.content && !meta[key]) meta[key] = attr.content;
      }
      let image = "";
      try {
            const src = decode(meta["og:image"] || meta["twitter:image"] || "");
            if (src) image = allowed_url(new URL(src, base).href).href;
      } catch { /* unusable image address */ }
      return {
            title: decode(meta["og:title"] || meta["twitter:title"] || html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]).slice(0, 200),
            description: decode(meta["og:description"] || meta["twitter:description"] || meta.description).slice(0, 300),
            site: decode(meta["og:site_name"]).slice(0, 80),
            image,
      };
};

const cache = new Map();
const preview = async (value) => {
      const hit = cache.get(value);
      if (hit && hit.until > Date.now()) return hit.data;
      let data = null;
      try {
            const page = await get(value);
            const found = page.html ? parse(page.html, page.url) : { title: "", description: "", site: "", image: page.url.href };
            if (found.title || found.image) data = found;
      } catch { /* no preview */ }
      if (cache.size >= 500) cache.delete(cache.keys().next().value);
      cache.set(value, { data, until: Date.now() + (data ? 6 * 3600 : 300) * 1000 });
      return data;
};

module.exports = { preview, parse, is_public, allowed_url };
