// Social Handle: link the company's social pages and publish one post to several of them.
require("dotenv").config();
const crypto = require("crypto");
const fetch = require("node-fetch");
const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const cloudinary = require("cloudinary").v2;
const sharp = require("sharp");
const { social_accounts_collection, social_posts_collection, social_settings_collection } = require("../Collection/all_collection");
const { JWT_SECRET, CEO_DESIGNATION } = require("../Middleware/admin_only");
const { encrypt, decrypt } = require("./gmail_helpers");
const h = require("./social_helpers");

// App keys: what an admin saved in Settings, else .env. Reloaded per request by load_keys().
const env = { ...process.env };
const SETTING_KEYS = ["META_APP_ID", "META_APP_SECRET", "FACEBOOK_PAGE_ID", "THREADS_APP_ID", "THREADS_APP_SECRET", "LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_ORG_ID", "X_CLIENT_ID", "X_CLIENT_SECRET"];
const is_secret = (key) => key.endsWith("_SECRET");
const IS_PROD = env.NODE_ENV === "production" || Boolean(env.VERCEL);
const SERVER = env.SOCIAL_SERVER_URL || (IS_PROD ? "https://sever.brightfuturesoft.com" : "http://localhost:5010");
const FRONTEND = IS_PROD ? "https://brightfuturesoft.com" : "http://localhost:5173";
const ENC_KEY = env.SOCIAL_ENC_KEY || env.GMAIL_ENC_KEY;
const META = `https://graph.facebook.com/${env.META_GRAPH_VERSION || "v23.0"}`;
const THREADS = "https://graph.threads.net";
const LINKEDIN_VERSION = env.LINKEDIN_VERSION || "202611";
const DAY = 24 * 60 * 60 * 1000;

const http_error = (status, message) => Object.assign(new Error(message), { status });
const ok = (res, data) => res.send({ success: true, request_time: new Date().getTime(), data });
const redirect_uri = (provider) => `${SERVER}/api/v1/social/callback/${provider}`;

// One request to a platform API; their error text is passed on so the admin can see what was refused.
const call = async (url, { method = "GET", headers = {}, body, form, json } = {}) => {
      const r = await fetch(url, {
            method,
            headers: { ...headers, ...(json ? { "content-type": "application/json" } : {}) },
            body: json ? JSON.stringify(json) : form ? new URLSearchParams(form) : body,
            timeout: 30000,
      });
      const raw = await r.text();
      let data = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
      if (!r.ok || data.error) {
            const message = data.error?.message || data.error_description || data.detail || data.message || data.error || `HTTP ${r.status}`;
            throw http_error(502, String(message).slice(0, 300));
      }
      return { data, headers: r.headers };
};

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const linkedin_headers = (token) => ({ ...bearer(token), "LinkedIn-Version": LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0" });
const expires_at = (seconds) => (seconds ? new Date(Date.now() + seconds * 1000) : null);

const save = async (platform, { name, externalId, token, refreshToken, expiresAt }, user) => {
      await social_accounts_collection.updateOne(
            { platform },
            {
                  $set: {
                        platform, name, externalId: String(externalId),
                        token: encrypt(token, ENC_KEY),
                        refreshToken: refreshToken ? encrypt(refreshToken, ENC_KEY) : null,
                        expiresAt: expiresAt || null,
                        connectedBy: user, connectedAt: new Date(),
                  },
            },
            { upsert: true },
      );
};

// Picks the page named in .env, or the only one available.
const choose = (items, wanted, label, variable) => {
      if (!items.length) throw http_error(400, `No ${label} found for this login. Sign in with an account that is an admin of it.`);
      const found = wanted ? items.find((i) => String(i.id) === String(wanted)) : items.length === 1 ? items[0] : null;
      if (found) return found;
      throw http_error(400, `Set ${variable} in Settings to one of: ${items.map((i) => `${i.id} (${i.name})`).join(", ")}`);
};

const load_keys = async () => {
      const rows = await social_settings_collection.find().toArray();
      for (const key of SETTING_KEYS) {
            const row = rows.find((r) => r.key === key);
            env[key] = row ? decrypt(row.value, ENC_KEY) : process.env[key];
      }
};

/* ---------- providers: sign-in URL and code exchange ---------- */

// PKCE verifier for X, rebuilt from the signed state so nothing has to be stored.
const verifier_for = (nonce) => crypto.createHmac("sha256", JWT_SECRET).update(`x-pkce:${nonce}`).digest("base64url");

const PROVIDERS = {
      // One Facebook login links the Page and the Instagram business account attached to it.
      meta: {
            platforms: ["facebook", "instagram"],
            keys: ["META_APP_ID", "META_APP_SECRET"],
            url: (state) => `https://www.facebook.com/${env.META_GRAPH_VERSION || "v23.0"}/dialog/oauth?${new URLSearchParams({
                  client_id: env.META_APP_ID, redirect_uri: redirect_uri("meta"), state, response_type: "code",
                  scope: "pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish,business_management",
            })}`,
            connect: async (code, claims) => {
                  const app = { client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET };
                  const short = (await call(`${META}/oauth/access_token?${new URLSearchParams({ ...app, redirect_uri: redirect_uri("meta"), code })}`)).data;
                  const long = (await call(`${META}/oauth/access_token?${new URLSearchParams({ ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token })}`)).data;
                  const pages = (await call(`${META}/me/accounts?${new URLSearchParams({ fields: "id,name,access_token,instagram_business_account{id,username}", limit: "100", access_token: long.access_token })}`)).data.data || [];
                  const page = choose(pages, env.FACEBOOK_PAGE_ID, "Facebook Page", "FACEBOOK_PAGE_ID");
                  await save("facebook", { name: page.name, externalId: page.id, token: page.access_token }, claims.name);
                  const ig = page.instagram_business_account;
                  if (ig) await save("instagram", { name: ig.username, externalId: ig.id, token: page.access_token }, claims.name);
                  else await social_accounts_collection.deleteOne({ platform: "instagram" });
            },
      },
      threads: {
            platforms: ["threads"],
            keys: ["THREADS_APP_ID", "THREADS_APP_SECRET"],
            url: (state) => `https://threads.net/oauth/authorize?${new URLSearchParams({
                  client_id: env.THREADS_APP_ID, redirect_uri: redirect_uri("threads"), state, response_type: "code",
                  scope: "threads_basic,threads_content_publish",
            })}`,
            connect: async (code, claims) => {
                  const short = (await call(`${THREADS}/oauth/access_token`, { method: "POST", form: { client_id: env.THREADS_APP_ID, client_secret: env.THREADS_APP_SECRET, grant_type: "authorization_code", redirect_uri: redirect_uri("threads"), code } })).data;
                  const long = (await call(`${THREADS}/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: env.THREADS_APP_SECRET, access_token: short.access_token })}`)).data;
                  const me = (await call(`${THREADS}/v1.0/me?${new URLSearchParams({ fields: "id,username", access_token: long.access_token })}`)).data;
                  await save("threads", { name: me.username, externalId: me.id, token: long.access_token, expiresAt: expires_at(long.expires_in) }, claims.name);
            },
      },
      linkedin: {
            platforms: ["linkedin"],
            keys: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
            url: (state) => `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
                  client_id: env.LINKEDIN_CLIENT_ID, redirect_uri: redirect_uri("linkedin"), state, response_type: "code",
                  scope: "w_organization_social r_organization_social rw_organization_admin",
            })}`,
            connect: async (code, claims) => {
                  const t = (await call("https://www.linkedin.com/oauth/v2/accessToken", { method: "POST", form: { grant_type: "authorization_code", code, redirect_uri: redirect_uri("linkedin"), client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET } })).data;
                  const headers = linkedin_headers(t.access_token);
                  const acls = (await call("https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED", { headers })).data.elements || [];
                  const orgs = await Promise.all(acls.map(async (a) => {
                        const id = a.organization.split(":").pop();
                        const org = (await call(`https://api.linkedin.com/rest/organizations/${id}`, { headers })).data;
                        return { id, name: org.localizedName || id };
                  }));
                  const org = choose(orgs, env.LINKEDIN_ORG_ID, "LinkedIn company page", "LINKEDIN_ORG_ID");
                  await save("linkedin", { name: org.name, externalId: org.id, token: t.access_token, refreshToken: t.refresh_token, expiresAt: expires_at(t.expires_in) }, claims.name);
            },
      },
      x: {
            platforms: ["x"],
            keys: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
            url: (state, nonce) => `https://x.com/i/oauth2/authorize?${new URLSearchParams({
                  client_id: env.X_CLIENT_ID, redirect_uri: redirect_uri("x"), state, response_type: "code",
                  scope: "tweet.read tweet.write users.read media.write offline.access",
                  code_challenge: crypto.createHash("sha256").update(verifier_for(nonce)).digest("base64url"),
                  code_challenge_method: "S256",
            })}`,
            connect: async (code, claims) => {
                  const t = await x_token({ grant_type: "authorization_code", code, redirect_uri: redirect_uri("x"), code_verifier: verifier_for(claims.nonce) });
                  const me = (await call("https://api.x.com/2/users/me", { headers: bearer(t.access_token) })).data.data;
                  await save("x", { name: me.username, externalId: me.id, token: t.access_token, refreshToken: t.refresh_token, expiresAt: expires_at(t.expires_in) }, claims.name);
            },
      },
};

const x_token = async (form) => (await call("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${env.X_CLIENT_ID}:${env.X_CLIENT_SECRET}`).toString("base64")}` },
      form: { ...form, client_id: env.X_CLIENT_ID },
})).data;

const missing_keys = (provider) => [...PROVIDERS[provider].keys, ...(ENC_KEY ? [] : ["SOCIAL_ENC_KEY"])].filter((k) => k === "SOCIAL_ENC_KEY" || !env[k]);

/* ---------- token upkeep ---------- */

// The account with a usable access token, refreshed first when it is about to expire.
const usable = async (platform) => {
      const row = await social_accounts_collection.findOne({ platform });
      if (!row) throw http_error(400, `${h.LABELS[platform]} is not connected`);
      let token = decrypt(row.token, ENC_KEY);
      const left = row.expiresAt ? new Date(row.expiresAt).getTime() - Date.now() : Infinity;
      const update = async (next, refreshToken, seconds) => {
            token = next;
            await social_accounts_collection.updateOne({ platform }, {
                  $set: { token: encrypt(next, ENC_KEY), expiresAt: expires_at(seconds), ...(refreshToken ? { refreshToken: encrypt(refreshToken, ENC_KEY) } : {}) },
            });
      };
      if (platform === "threads" && left > 0 && left < 10 * DAY) {
            const t = (await call(`${THREADS}/refresh_access_token?${new URLSearchParams({ grant_type: "th_refresh_token", access_token: token })}`)).data;
            await update(t.access_token, null, t.expires_in);
      } else if (left < 5 * 60 * 1000) {
            if (!row.refreshToken) throw http_error(401, `${h.LABELS[platform]} login expired. Connect it again.`);
            const refresh = decrypt(row.refreshToken, ENC_KEY);
            if (platform === "x") {
                  const t = await x_token({ grant_type: "refresh_token", refresh_token: refresh });
                  await update(t.access_token, t.refresh_token, t.expires_in);
            } else if (platform === "linkedin") {
                  const t = (await call("https://www.linkedin.com/oauth/v2/accessToken", { method: "POST", form: { grant_type: "refresh_token", refresh_token: refresh, client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET } })).data;
                  await update(t.access_token, t.refresh_token, t.expires_in);
            } else throw http_error(401, `${h.LABELS[platform]} login expired. Connect it again.`);
      }
      return { ...row, token };
};

/* ---------- publishing ---------- */

const MAX_VIDEO = 100 * 1024 * 1024;
const download = async (url, size = 8 * 1024 * 1024) => {
      const r = await fetch(url, { timeout: 120000, redirect: "error", size });
      if (!r.ok) throw http_error(502, "Could not read the uploaded file");
      return r.buffer();
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Platforms process media before it can be published; video takes far longer than a photo.
const wait_ready = async (check, tries = 15) => {
      for (let i = 0; i < tries; i += 1) {
            const status = await check();
            if (["FINISHED", "AVAILABLE", "succeeded"].includes(status)) return;
            if (["ERROR", "EXPIRED", "PROCESSING_FAILED", "failed"].includes(status)) throw http_error(502, "The platform could not process the file");
            await sleep(3000);
      }
      throw http_error(504, "The platform took too long to process the file");
};
const VIDEO_TRIES = 80;

// LinkedIn takes a video in the parts it asks for, then needs time to process it.
const linkedin_video = async (account, headers, author, url) => {
      const file = await download(url, MAX_VIDEO);
      const up = (await call("https://api.linkedin.com/rest/videos?action=initializeUpload", { method: "POST", headers, json: { initializeUploadRequest: { owner: author, fileSizeBytes: file.length, uploadCaptions: false, uploadThumbnail: false } } })).data.value;
      const uploadedPartIds = [];
      for (const part of up.uploadInstructions) {
            const r = await call(part.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: file.subarray(part.firstByte, part.lastByte + 1) });
            uploadedPartIds.push(r.headers.get("etag"));
      }
      await call("https://api.linkedin.com/rest/videos?action=finalizeUpload", { method: "POST", headers, json: { finalizeUploadRequest: { video: up.video, uploadToken: up.uploadToken, uploadedPartIds } } });
      await wait_ready(async () => (await call(`https://api.linkedin.com/rest/videos/${encodeURIComponent(up.video)}`, { headers })).data.status, VIDEO_TRIES);
      return up.video;
};

// X takes a video in chunks.
const x_video = async (headers, url) => {
      const file = await download(url, MAX_VIDEO);
      const base = "https://api.x.com/2/media/upload";
      const media_type = /\.mov$/i.test(url) ? "video/quicktime" : "video/mp4";
      const id = (await call(`${base}/initialize`, { method: "POST", headers, json: { media_type, total_bytes: file.length, media_category: "tweet_video" } })).data.data.id;
      const CHUNK = 2 * 1024 * 1024;
      for (let i = 0; i * CHUNK < file.length; i += 1) {
            await call(`${base}/${id}/append`, { method: "POST", headers, json: { media: file.subarray(i * CHUNK, (i + 1) * CHUNK).toString("base64"), segment_index: i } });
      }
      const done = (await call(`${base}/${id}/finalize`, { method: "POST", headers })).data.data;
      if (done.processing_info) await wait_ready(async () => (await call(`${base}?${new URLSearchParams({ command: "STATUS", media_id: id })}`, { headers })).data.data.processing_info?.state || "succeeded", VIDEO_TRIES);
      return id;
};

// Posts made before several files were allowed stored one imageUrl or videoUrl.
const media_of = (post) => post.media || [
      ...(post.imageUrl ? [{ type: "image", url: post.imageUrl }] : []),
      ...(post.videoUrl ? [{ type: "video", url: post.videoUrl }] : []),
];

// One after another: it keeps the order and stays inside the platforms' rate limits.
const in_order = async (items, task) => {
      const done = [];
      for (const item of items) done.push(await task(item));
      return done;
};

// Instagram and Threads build a post from "containers": one per file, plus a carousel around several.
const container_post = async ({ base, publishPath, statusField, account, media, textField, text, single }) => {
      const create = async (form) => (await call(`${base}/${account.externalId}/${single}`, { method: "POST", form: { ...form, access_token: account.token } })).data.id;
      const ready = (id, video) => wait_ready(async () => (await call(`${base}/${id}?${new URLSearchParams({ fields: statusField, access_token: account.token })}`)).data[statusField], video ? VIDEO_TRIES : undefined);
      const instagram = textField === "caption";
      const source = (m, inCarousel) => (m.type === "video"
            ? { media_type: instagram && !inCarousel ? "REELS" : "VIDEO", video_url: m.url }
            : { image_url: m.url, ...(instagram ? {} : { media_type: "IMAGE" }) });

      let id;
      if (media.length > 1) {
            const children = await in_order(media, async (m) => {
                  const child = await create({ ...source(m, true), is_carousel_item: "true" });
                  await ready(child, m.type === "video");
                  return child;
            });
            id = await create({ media_type: "CAROUSEL", children: children.join(","), [textField]: text });
            await ready(id);
      } else {
            id = await create({ ...(media[0] ? source(media[0]) : { media_type: "TEXT" }), [textField]: text });
            if (media[0]) await ready(id, media[0].type === "video");
      }
      return (await call(`${base}/${account.externalId}/${publishPath}`, { method: "POST", form: { creation_id: id, access_token: account.token } })).data.id;
};

const PUBLISH = {
      facebook: async (account, { text, media }) => {
            const page = `${META}/${account.externalId}`;
            const post = async (path, form) => (await call(`${page}/${path}`, { method: "POST", form: { ...form, access_token: account.token } })).data;
            if (media[0]?.type === "video") return (await post("videos", { file_url: media[0].url, description: text })).id;
            if (media.length === 1) { const r = await post("photos", { url: media[0].url, caption: text }); return r.post_id || r.id; }
            // Several photos: upload each unpublished, then attach them all to one feed post.
            const ids = await in_order(media, async (m) => (await post("photos", { url: m.url, published: "false" })).id);
            return (await post("feed", { message: text, ...Object.fromEntries(ids.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })])) })).id;
      },
      instagram: (account, { text, media }) => container_post({ base: META, single: "media", publishPath: "media_publish", statusField: "status_code", textField: "caption", account, media, text }),
      threads: (account, { text, media }) => container_post({ base: `${THREADS}/v1.0`, single: "threads", publishPath: "threads_publish", statusField: "status", textField: "text", account, media, text }),
      linkedin: async (account, { text, media }) => {
            const headers = linkedin_headers(account.token);
            const author = `urn:li:organization:${account.externalId}`;
            const image = async (m) => {
                  const up = (await call("https://api.linkedin.com/rest/images?action=initializeUpload", { method: "POST", headers, json: { initializeUploadRequest: { owner: author } } })).data.value;
                  await call(up.uploadUrl, { method: "PUT", headers: bearer(account.token), body: await download(m.url) });
                  return up.image;
            };
            let content;
            if (media[0]?.type === "video") content = { media: { id: await linkedin_video(account, headers, author, media[0].url) } };
            else if (media.length === 1) content = { media: { id: await image(media[0]) } };
            else if (media.length) content = { multiImage: { images: (await in_order(media, image)).map((id) => ({ id })) } };
            const r = await call("https://api.linkedin.com/rest/posts", {
                  method: "POST", headers,
                  json: {
                        author, commentary: h.linkedin_text(text), visibility: "PUBLIC", lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
                        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
                        ...(content ? { content } : {}),
                  },
            });
            return r.headers.get("x-restli-id");
      },
      x: async (account, { text, media }) => {
            const headers = bearer(account.token);
            const ids = await in_order(media, async (m) => (m.type === "video"
                  ? x_video(headers, m.url)
                  : (await call("https://api.x.com/2/media/upload", { method: "POST", headers, json: { media: (await download(m.url)).toString("base64"), media_category: "tweet_image", media_type: "image/jpeg" } })).data.data.id));
            return (await call("https://api.x.com/2/tweets", { method: "POST", headers, json: { text, ...(ids.length ? { media: { media_ids: ids } } : {}) } })).data.data.id;
      },
};

/* ---------- handlers ---------- */

// Secrets are write-only: the panel learns only that one is saved.
const settings = async (req, res, next) => {
      try {
            await load_keys();
            ok(res, SETTING_KEYS.map((key) => ({ key, secret: is_secret(key), saved: Boolean(env[key]), value: is_secret(key) ? "" : env[key] || "" })));
      } catch (e) { next(e); }
};

// Blank fields are left as they are; `remove` lists keys to delete.
const save_settings = async (req, res, next) => {
      try {
            if (!ENC_KEY) throw http_error(503, "Add SOCIAL_ENC_KEY to the server .env first");
            const values = req.body?.values || {};
            const remove = Array.isArray(req.body?.remove) ? req.body.remove.filter((k) => SETTING_KEYS.includes(k)) : [];
            for (const key of SETTING_KEYS) {
                  const value = typeof values[key] === "string" ? values[key].trim().slice(0, 500) : "";
                  if (value) await social_settings_collection.updateOne({ key }, { $set: { key, value: encrypt(value, ENC_KEY), by: req.user.name || req.user.email, at: new Date() } }, { upsert: true });
            }
            if (remove.length) await social_settings_collection.deleteMany({ key: { $in: remove } });
            ok(res, {});
      } catch (e) { next(e); }
};

const accounts = async (req, res, next) => {
      try {
            await load_keys();
            const ceo = req.user.designation === CEO_DESIGNATION;
            const rows = await social_accounts_collection.find().toArray();
            ok(res, { ceo, accounts: h.PLATFORMS.map((platform) => {
                  const provider = Object.keys(PROVIDERS).find((p) => PROVIDERS[p].platforms.includes(platform));
                  const row = rows.find((r) => r.platform === platform);
                  return {
                        platform, provider, label: h.LABELS[platform], limit: h.TEXT_LIMITS[platform],
                        missing: missing_keys(provider),
                        connected: Boolean(row), name: row?.name || null, connectedBy: row?.connectedBy || null, expiresAt: row?.expiresAt || null,
                        redirectUri: redirect_uri(provider),
                  };
            }) });
      } catch (e) { next(e); }
};

const auth_url = async (req, res, next) => {
      try {
            await load_keys();
            const provider = req.params.provider;
            if (!Object.hasOwn(PROVIDERS, provider)) throw http_error(404, "Unknown platform");
            const missing = missing_keys(provider);
            if (missing.length) throw http_error(503, `Add ${missing.join(", ")} in Settings first`);
            const nonce = crypto.randomBytes(16).toString("hex");
            // No `userId` claim on purpose: this value passes through other sites and must never work as a sign-in token.
            const state = jwt.sign({ purpose: "social", provider, nonce, name: req.user.name || req.user.email }, JWT_SECRET, { expiresIn: "10m" });
            ok(res, { url: PROVIDERS[provider].url(state, nonce) });
      } catch (e) { next(e); }
};

// The platform redirects the browser here without our Authorization header; the signed `state` proves who started it.
const callback = async (req, res) => {
      const back = (query) => res.redirect(`${FRONTEND}/dashboard/social-handle?${new URLSearchParams(query)}`);
      try {
            const provider = req.params.provider;
            const { code, state, error, error_description, error_message } = req.query;
            // Facebook reports a refused sign-in as error_code + error_message, without `state`.
            const reason = error_description || error_message;
            // Without `state` there is no proof of who started this: say what did arrive (names only, never values).
            if (!state) {
                  const got = Object.keys(req.query).join(", ") || "nothing";
                  return back({ error: String(reason || `The sign-in came back without its security code (received: ${got}). Start again with the Connect button.`).slice(0, 300) });
            }
            const claims = jwt.verify(String(state), JWT_SECRET);
            if (claims.purpose !== "social" || claims.provider !== provider || !Object.hasOwn(PROVIDERS, provider)) throw new Error("Invalid sign-in state");
            if (error || !code) return back({ error: String(reason || error || "Sign-in was cancelled").slice(0, 300) });
            await load_keys();
            await PROVIDERS[provider].connect(String(code), claims);
            back({ connected: provider });
      } catch (e) {
            console.error("Social connect failed:", e.message);
            back({ error: e.message.slice(0, 400) });
      }
};

const disconnect = async (req, res, next) => {
      try {
            if (!h.PLATFORMS.includes(req.params.platform)) throw http_error(404, "Unknown platform");
            await social_accounts_collection.deleteOne({ platform: req.params.platform });
            ok(res, { platform: req.params.platform });
      } catch (e) { next(e); }
};

// Every platform accepts JPEG, so uploads are converted once.
const upload = async (req, res, next) => {
      try {
            if (!req.file) throw http_error(400, "Choose an image");
            const jpeg = await sharp(req.file.buffer).rotate().resize({ width: 1440, height: 1440, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer();
            const r = await cloudinary.uploader.upload(`data:image/jpeg;base64,${jpeg.toString("base64")}`, { folder: "bright_future_soft/social" });
            ok(res, { imageUrl: r.secure_url });
      } catch (e) { next(e); }
};

// Videos go from the browser straight to Cloudinary: the server host limits request size.
const video_signature = async (req, res, next) => {
      try {
            const { cloud_name, api_key, api_secret } = cloudinary.config();
            if (!api_secret) throw http_error(503, "Video upload is not set up on the server");
            const params = { folder: "bright_future_soft/social", allowed_formats: "mp4,mov", timestamp: Math.floor(Date.now() / 1000) };
            ok(res, { url: `https://api.cloudinary.com/v1_1/${cloud_name}/video/upload`, fields: { ...params, api_key, signature: cloudinary.utils.api_sign_request(params, api_secret) } });
      } catch (e) { next(e); }
};

// One platform failing must not stop the others.
const send_all = async (post) => {
      const { text, platforms } = post;
      const media = media_of(post);
      await load_keys();
      return Promise.all(platforms.map(async (platform) => {
            try {
                  const account = await usable(platform);
                  const id = await PUBLISH[platform](account, { text, media });
                  return { platform, ok: true, id: id || null };
            } catch (e) {
                  return { platform, ok: false, error: e.message };
            }
      }));
};

// Sends every scheduled post that is due. Each one is claimed first, so two runs cannot post it twice.
// A post cut off by a restart stays "publishing" and is not retried, for the same reason.
const run_due = async () => {
      for (;;) {
            const found = await social_posts_collection.findOneAndUpdate({ status: "scheduled", scheduledAt: { $lte: new Date() } }, { $set: { status: "publishing" } });
            const post = found && "value" in found ? found.value : found;
            if (!post) return;
            const results = await send_all(post);
            await social_posts_collection.updateOne({ _id: post._id }, { $set: { status: "published", results, publishedAt: new Date() } });
      }
};

// Called by a scheduler on serverless hosting (Authorization: Bearer $CRON_SECRET).
const cron = async (req, res, next) => {
      try {
            const secret = process.env.CRON_SECRET;
            if (!secret || req.header("Authorization") !== `Bearer ${secret}`) throw http_error(401, "Not allowed");
            await run_due();
            ok(res, {});
      } catch (e) { next(e); }
};

const cancel = async (req, res, next) => {
      try {
            if (!ObjectId.isValid(req.params.id)) throw http_error(404, "Post not found");
            const { deletedCount } = await social_posts_collection.deleteOne({ _id: new ObjectId(req.params.id), status: "scheduled" });
            if (!deletedCount) throw http_error(409, "This post is already being published or was removed");
            ok(res, {});
      } catch (e) { next(e); }
};

const publish = async (req, res, next) => {
      try {
            const text = String(req.body?.text || "").trim();
            const media = (Array.isArray(req.body?.media) ? req.body.media : []).map((m) => ({ type: m?.type === "video" ? "video" : "image", url: String(m?.url || "") }));
            const platforms = [...new Set(Array.isArray(req.body?.platforms) ? req.body.platforms : [])];
            if (!platforms.length || !platforms.every((p) => h.PLATFORMS.includes(p))) throw http_error(400, "Choose at least one platform");
            if (!media.every((m) => h.own_media(m.type, m.url, env.CLOUDINARY_CLOUD_NAME))) throw http_error(400, "Upload the files here first");
            const problems = platforms.map((p) => h.check_post(p, { text, media })).filter(Boolean);
            if (problems.length) throw http_error(400, [...new Set(problems)].join(". "));

            const post = { text, media, platforms, by: req.user.name || req.user.email, byId: new ObjectId(req.user._id), createdAt: new Date() };

            if (req.body?.scheduledAt) {
                  const scheduledAt = new Date(req.body.scheduledAt);
                  const wait = scheduledAt.getTime() - Date.now();
                  if (!(wait > 0 && wait <= 90 * DAY)) throw http_error(400, "Choose a time between now and 90 days ahead");
                  await social_posts_collection.insertOne({ ...post, status: "scheduled", scheduledAt, results: [] });
                  return ok(res, { scheduledAt, results: [] });
            }

            const results = await send_all(post);
            await social_posts_collection.insertOne({ ...post, status: "published", results });
            ok(res, { results });
      } catch (e) { next(e); }
};

const posts = async (req, res, next) => {
      try {
            const find = (query, sort, limit) => social_posts_collection.find(query, { projection: { byId: 0 } }).sort(sort).limit(limit).toArray();
            const [waiting, sent] = await Promise.all([
                  find({ status: "scheduled" }, { scheduledAt: 1 }, 100),
                  find({ status: { $ne: "scheduled" } }, { createdAt: -1 }, 30),
            ]);
            ok(res, [...waiting, ...sent]);
      } catch (e) { next(e); }
};

module.exports = { settings, save_settings, accounts, auth_url, callback, disconnect, upload, video_signature, publish, posts, cancel, cron, run_due };
