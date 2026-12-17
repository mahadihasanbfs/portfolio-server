// Announcements the CEO pushes to staff: website (Web Push) and the Android app (Firebase Cloud Messaging).
const webpush = require("web-push");
const { ObjectId } = require("mongodb");
const { push_devices_collection: devices, push_messages_collection: sent, user_collection } = require("../Collection/all_collection");

const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, FIREBASE_SERVICE_ACCOUNT: firebaseJson } = process.env;
if (publicKey && privateKey) webpush.setVapidDetails("mailto:no-reply@brightfuturesoft.com", publicKey, privateKey);

let fcm = null;
if (firebaseJson) {
      try {
            const { initializeApp, cert } = require("firebase-admin/app");
            const { getMessaging } = require("firebase-admin/messaging");
            fcm = getMessaging(initializeApp({ credential: cert(JSON.parse(firebaseJson)) }, "push"));
      } catch (e) { console.error("Firebase push is not set up:", e.message); }
}

const ok = (res, data) => res.send({ success: true, data });
const bad = (res, message, status = 400) => res.status(status).send({ success: false, message });
const CEO = "Chief Executive Officer";

// The server posts to this address, so it must be one of the browsers' own push services.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const web_subscription = (s) => {
      try {
            const url = new URL(s.endpoint);
            if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname) || !s.keys?.p256dh || !s.keys?.auth) return null;
            return { endpoint: url.href, keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) } };
      } catch { return null; }
};
const device_key = (body) => (body?.kind === "android" ? String(body.token || "") : web_subscription(body?.subscription || {})?.endpoint);

const config = (req, res) => ok(res, { publicKey: publicKey || null, ceo: req.user.designation === CEO, phoneReady: Boolean(fcm) });

const register = async (req, res, next) => {
      try {
            const kind = req.body?.kind === "android" ? "android" : "web";
            const key = device_key(req.body);
            if (!key || key.length > 1000) return bad(res, "Invalid device");
            const subscription = kind === "web" ? web_subscription(req.body.subscription) : undefined;
            // One record per device: signing in as someone else moves the device to them.
            await devices.updateOne({ key }, { $set: { key, kind, userId: String(req.user._id), ...(subscription ? { subscription } : {}), updatedAt: new Date() } }, { upsert: true });
            ok(res, {});
      } catch (e) { next(e); }
};

const unregister = async (req, res, next) => {
      try {
            const key = device_key(req.body);
            if (key) await devices.deleteOne({ key, userId: String(req.user._id) });
            ok(res, {});
      } catch (e) { next(e); }
};

const ceo_only = (req, res, next) => (req.user.designation === CEO ? next() : bad(res, "Only the CEO can send notifications", 403));

const people = async (req, res, next) => {
      try {
            const [users, registered] = await Promise.all([
                  user_collection.find({ active: { $ne: false } }, { projection: { name: 1, email: 1, designation: 1 } }).toArray(),
                  devices.find({}, { projection: { userId: 1 } }).toArray(),
            ]);
            const on = new Set(registered.map((d) => d.userId));
            ok(res, users.map((u) => ({ id: String(u._id), name: u.name || u.email, designation: u.designation || "", enabled: on.has(String(u._id)) })));
      } catch (e) { next(e); }
};

const deliver = async (device, message) => {
      try {
            if (device.kind === "web") {
                  if (!publicKey) return false;
                  await webpush.sendNotification(device.subscription, JSON.stringify(message), { TTL: 24 * 3600 });
            } else {
                  if (!fcm) return false;
                  await fcm.send({ token: device.key, notification: { title: message.title, body: message.body }, data: { url: message.url }, android: { priority: "high" } });
            }
            return true;
      } catch (e) {
            // The browser or app no longer exists: forget it.
            if (e.statusCode === 404 || e.statusCode === 410 || e.code === "messaging/registration-token-not-registered") await devices.deleteOne({ _id: device._id });
            else console.error("Push failed:", e.message);
            return false;
      }
};

const send = async (req, res, next) => {
      try {
            const title = String(req.body?.title || "").trim().slice(0, 80);
            const body = String(req.body?.body || "").trim().slice(0, 500);
            if (!title || !body) return bad(res, "Title and message are required");
            // Only a page inside the dashboard can be opened from a notification.
            const url = /^\/dashboard\/[\w\-/]{0,80}$/.test(req.body?.url || "") ? req.body.url : "/dashboard/home";
            const ids = Array.isArray(req.body?.userIds) ? req.body.userIds.filter((id) => ObjectId.isValid(id)).map(String) : null;
            if (ids && !ids.length) return bad(res, "Choose at least one person");
            const active = await user_collection.find({ active: { $ne: false } }, { projection: { _id: 1 } }).toArray();
            const targets = active.map((u) => String(u._id)).filter((id) => !ids || ids.includes(id));
            const list = await devices.find({ userId: { $in: targets } }).toArray();
            const results = await Promise.all(list.map((d) => deliver(d, { title, body, url })));
            const record = { title, body, url, everyone: !ids, recipients: targets.length, devices: list.length, delivered: results.filter(Boolean).length, by: req.user.name || req.user.email, at: new Date() };
            await sent.insertOne(record);
            ok(res, record);
      } catch (e) { next(e); }
};

const history = async (req, res, next) => {
      try { ok(res, await sent.find().sort({ at: -1 }).limit(30).toArray()); } catch (e) { next(e); }
};

module.exports = { config, register, unregister, ceo_only, people, send, history };
