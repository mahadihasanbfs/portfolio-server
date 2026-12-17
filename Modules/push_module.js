// Announcements the CEO pushes to staff. Website: Web Push. Android app: its own service asks /inbox (no Firebase).
const webpush = require("web-push");
const crypto = require("crypto");
const { ObjectId } = require("mongodb");
const { effective, can } = require("../Middleware/access");
const { push_devices_collection: devices, push_messages_collection: sent, user_collection } = require("../Collection/all_collection");

const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env;
if (publicKey && privateKey) webpush.setVapidDetails("mailto:no-reply@brightfuturesoft.com", publicKey, privateKey);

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
// An app's secret token is kept only as a hash.
const hash = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const APP_TOKEN = /^[0-9a-f]{64}$/;
const device_key = (body) => (body?.kind === "android" ? APP_TOKEN.test(body.token || "") && hash(body.token) : web_subscription(body?.subscription || {})?.endpoint);

const config = (req, res) => ok(res, { publicKey: publicKey || null, ceo: req.user.designation === CEO });

const register = async (req, res, next) => {
      try {
            const kind = req.body?.kind === "android" ? "android" : "web";
            const key = device_key(req.body);
            if (!key || key.length > 1000) return bad(res, "Invalid device");
            const subscription = kind === "web" ? web_subscription(req.body.subscription) : undefined;
            // One record per device: signing in as someone else moves the device to them.
            await devices.updateOne({ key }, { $set: { key, kind, userId: String(req.user._id), ...(subscription ? { subscription } : {}), updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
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
      // The app collects it from /inbox on its next check.
      if (device.kind === "android") return true;
      try {
            if (!publicKey) return false;
            await webpush.sendNotification(device.subscription, JSON.stringify(message), { TTL: 24 * 3600 });
            return true;
      } catch (e) {
            // The browser no longer exists: forget it.
            if (e.statusCode === 404 || e.statusCode === 410) await devices.deleteOne({ _id: device._id });
            else console.error("Push failed:", e.message);
            return false;
      }
};

// Called by the Android service with its device token: announcements for that person it has not shown yet.
const inbox = async (req, res, next) => {
      try {
            const token = req.header("x-device-token") || "";
            const device = APP_TOKEN.test(token) ? await devices.findOne({ key: hash(token) }) : null;
            const user = device && (await user_collection.findOne({ _id: new ObjectId(device.userId) }, { projection: { active: 1 } }));
            if (!user || user.active === false) return bad(res, "Sign in again", 401);
            const asked = new Date(String(req.query.since || ""));
            const since = asked > device.createdAt ? asked : device.createdAt;
            const list = await sent.find({ at: { $gt: since }, targets: device.userId }).sort({ at: 1 }).limit(20).toArray();
            ok(res, { messages: list.map((m) => ({ id: String(m._id), title: m.title, body: m.body, url: m.url, at: m.at.toISOString() })) });
      } catch (e) { next(e); }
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
            const record = { title, body, url, everyone: !ids, recipients: targets.length, devices: list.length, delivered: results.filter(Boolean).length, targets, by: req.user.name || req.user.email, at: new Date() };
            await sent.insertOne(record);
            ok(res, record);
      } catch (e) { next(e); }
};

// Automatic alerts (a new meeting). Saved with the announcements so the Android app collects them too.
// Never throws: a failed alert must not fail the booking, task or message that caused it.
const notify = async (userIds, { title, body, url }) => {
      try {
      userIds = [...new Set(userIds.map(String))];
      if (!userIds.length) return;
      const message = { title: String(title).slice(0, 80), body: String(body).slice(0, 500), url };
      const list = await devices.find({ userId: { $in: userIds } }).toArray();
      const results = await Promise.all(list.map((d) => deliver(d, message)));
      await sent.insertOne({ ...message, system: true, recipients: userIds.length, devices: list.length, delivered: results.filter(Boolean).length, targets: userIds, by: "System", at: new Date() });
      } catch (e) { console.error("Notification failed:", e.message); }
};

const active_users = () => user_collection.find({ active: { $ne: false } }).toArray();
const without = (ids, except) => ids.filter((id) => id !== String(except || ""));

// Everyone who may open that dashboard page.
const notify_page = async (page, message, except) => {
      try {
            const users = await active_users();
            const allowed = await Promise.all(users.map(async (u) => can((await effective(u)).permissions, page)));
            await notify(without(users.filter((u, i) => allowed[i]).map((u) => String(u._id)), except), message);
      } catch (e) { console.error("Notification failed:", e.message); }
};

// People named by id, email or username (older tasks used all three).
const notify_people = async (names, message, except) => {
      try {
            const wanted = new Set((names || []).filter(Boolean).map(String));
            const users = (await active_users()).filter((u) => [String(u._id), u.email, u.username].some((v) => v && wanted.has(String(v))));
            await notify(without(users.map((u) => String(u._id)), except), message);
      } catch (e) { console.error("Notification failed:", e.message); }
};

const notify_all = async (message, except) => {
      try { await notify(without((await active_users()).map((u) => String(u._id)), except), message); }
      catch (e) { console.error("Notification failed:", e.message); }
};

// The signed-in person's own notification list.
const mine = async (req, res, next) => {
      try {
            const me = String(req.user._id);
            const [list, unread] = await Promise.all([
                  sent.find({ targets: me }).sort({ at: -1 }).limit(50).toArray(),
                  sent.countDocuments({ targets: me, readBy: { $ne: me } }),
            ]);
            ok(res, { unread, items: list.map((m) => ({ id: String(m._id), title: m.title, body: m.body, url: m.url, at: m.at, read: Boolean(m.readBy?.includes(me)) })) });
      } catch (e) { next(e); }
};

// Marks one (id), everything pointing at a page (url), or all as read, for this person only.
const read = async (req, res, next) => {
      try {
            const me = String(req.user._id);
            const { id, url } = req.body || {};
            const filter = { targets: me };
            if (id !== undefined) {
                  if (!ObjectId.isValid(id)) return bad(res, "Invalid id");
                  filter._id = new ObjectId(id);
            } else if (url !== undefined) filter.url = String(url);
            await sent.updateMany(filter, { $addToSet: { readBy: me } });
            ok(res, {});
      } catch (e) { next(e); }
};

const history = async (req, res, next) => {
      try { ok(res, await sent.find({ system: { $ne: true } }, { projection: { readBy: 0 } }).sort({ at: -1 }).limit(30).toArray()); } catch (e) { next(e); }
};

module.exports = { inbox, config, register, unregister, ceo_only, people, send, history, notify, notify_page, notify_people, notify_all, mine, read };
