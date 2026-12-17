// Company WhatsApp: one number linked by QR code (unofficial WhatsApp Web protocol, via Baileys).
// Needs a long-running process, so it only runs where WHATSAPP_ENABLED=1. Run it in ONE place only:
// two servers sharing a number keep disconnecting each other. It cannot run on Vercel.
const path = require("path");
const fs = require("fs/promises");
const QRCode = require("qrcode");
const pino = require("pino");
const { ObjectId } = require("mongodb");
const { chats, messages } = require("./wa_store"); // memory only: no message is saved anywhere
const { ADMIN_DESIGNATIONS } = require("../Middleware/access");
const { preview } = require("./link_preview");
const thumbnail = require("./thumbnail");

const ENABLED = process.env.WHATSAPP_ENABLED === "1" && !process.env.VERCEL;
const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR || path.join(__dirname, "..", "wa_session");

let lib, sock = null, state = "disconnected", qr = null, number = null, starting = false;

const ok = (res, data, message = "OK") => res.send({ success: true, message, data });
const bad = (res, message, status = 400) => res.status(status).send({ success: false, message });

const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage"];
const unwrap = (content) => {
      for (const k of WRAPPERS) if (content?.[k]?.message) return unwrap(content[k].message);
      return content;
};

const URL_RE = /https?:\/\/[^\s<>"']+/i;
// Shared contact card: name and phone numbers out of the vCard.
const card = (c) => ({
      name: c.displayName || "Contact",
      phones: [...new Set([...(c.vcard || "").matchAll(/^(?:item\d+\.)?TEL[^:\n]*:(.+)$/gim)].map((m) => m[1].trim()))].slice(0, 5),
});
// The preview the sender's phone already built. The server never opens the link itself.
const link_preview = (e) => {
      const url = (e.matchedText || e.text || "").match(URL_RE)?.[0];
      if (!url || !(e.title || e.description)) return null;
      return { url, title: e.title || "", description: e.description || "", ...(e.jpegThumbnail?.length ? { thumb: Buffer.from(e.jpegThumbnail).toString("base64") } : {}) };
};

// One WhatsApp message -> what the dashboard shows. Returns null for protocol noise.
const describe = (content) => {
      const c = unwrap(content);
      if (!c) return null;
      if (c.conversation) return { type: "text", text: c.conversation };
      if (c.extendedTextMessage) {
            const link = link_preview(c.extendedTextMessage);
            return { type: "text", text: c.extendedTextMessage.text || "", ...(link ? { link } : {}) };
      }
      if (c.imageMessage) return { type: "image", text: c.imageMessage.caption || "", mime: c.imageMessage.mimetype };
      if (c.videoMessage) return { type: "video", text: c.videoMessage.caption || "", mime: c.videoMessage.mimetype };
      if (c.audioMessage) return { type: "audio", text: "", mime: c.audioMessage.mimetype };
      if (c.documentMessage) return { type: "document", text: c.documentMessage.caption || "", mime: c.documentMessage.mimetype, fileName: c.documentMessage.fileName || "document" };
      if (c.stickerMessage) return { type: "sticker", text: "", mime: c.stickerMessage.mimetype };
      if (c.locationMessage) return { type: "location", text: c.locationMessage.name || "", lat: c.locationMessage.degreesLatitude, lng: c.locationMessage.degreesLongitude };
      if (c.contactMessage) return { type: "contact", text: "", contacts: [card(c.contactMessage)] };
      if (c.contactsArrayMessage) return { type: "contact", text: "", contacts: (c.contactsArrayMessage.contacts || []).slice(0, 20).map(card) };
      if (c.reactionMessage) return { type: "reaction", text: c.reactionMessage.text || "" };
      const poll = c.pollCreationMessage || c.pollCreationMessageV2 || c.pollCreationMessageV3;
      if (poll) return { type: "poll", text: [poll.name, ...(poll.options || []).map((o) => `• ${o.optionName}`)].join("\n") };
      if (c.protocolMessage || c.senderKeyDistributionMessage) return null;
      return { type: "other", text: "" };
};

const bare = (jid) => String(jid || "").split("@")[0].split(":")[0];

// What a reply points at: enough to show the quoted strip above it.
const quote_of = (content) => {
      const c = unwrap(content);
      const context = Object.values(c || {}).find((v) => v?.contextInfo?.stanzaId)?.contextInfo;
      if (!context) return null;
      const info = describe(context.quotedMessage) || { type: "other", text: "" };
      return { id: context.stanzaId, type: info.type, text: (info.text || info.fileName || info.contacts?.[0]?.name || "").slice(0, 160), participant: context.participant || "" };
};

// One reaction per person on a message; an empty emoji takes it back.
const react_to = async (jid, id, by, emoji) => {
      await messages.updateOne({ jid, id }, { $pull: { reactions: { by } } });
      if (emoji) await messages.updateOne({ jid, id }, { $push: { reactions: { by, emoji } } });
};
const reactor = (key) => (key?.fromMe ? "me" : key?.participant || key?.remoteJid || "them");

const save = async (msg, live) => {
      const jid = msg.key?.remoteJid;
      if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter")) return;
      const info = describe(msg.message);
      if (!info) return;
      if (info.type === "reaction") {
            const target = unwrap(msg.message).reactionMessage.key?.id;
            if (target) await react_to(jid, target, reactor(msg.key), info.text);
            return;
      }
      const quoted = quote_of(msg.message);
      const reactions = (msg.reactions || []).filter((r) => r.text).map((r) => ({ by: reactor(r.key), emoji: r.text }));
      const at = new Date(Number(msg.messageTimestamp || 0) * 1000);
      const fromMe = Boolean(msg.key.fromMe);
      const hasMedia = ["image", "video", "audio", "document", "sticker"].includes(info.type);
      const r = await messages.updateOne(
            { jid, id: msg.key.id },
            { $setOnInsert: { jid, id: msg.key.id, fromMe, at, sender: msg.pushName || "", ...(msg.key.participant ? { participant: msg.key.participant } : {}), ...(quoted ? { quoted } : {}), ...(reactions.length ? { reactions } : {}), ...info, ...(hasMedia ? { raw: JSON.stringify(msg, lib.BufferJSON.replacer) } : {}) }, ...(fromMe && msg.status != null ? { $max: { status: Number(msg.status) } } : {}) },
            { upsert: true }
      );
      if (!r.upsertedCount) return;

      const isGroup = jid.endsWith("@g.us");
      const phone = (msg.key.remoteJidAlt || jid).endsWith("@s.whatsapp.net") ? (msg.key.remoteJidAlt || jid).split("@")[0].split(":")[0] : null;
      const set = { isGroup, ...(phone ? { phone } : {}) };
      if (!isGroup && !fromMe && msg.pushName) set.name = msg.pushName;
      if (isGroup) {
            const known = await chats.findOne({ _id: jid }, { projection: { name: 1 } });
            if (!known?.name) set.name = (await sock?.groupMetadata(jid).catch(() => null))?.subject || "Group";
      }
      await chats.updateOne({ _id: jid }, { $set: set, $max: { lastAt: at }, ...(live && !fromMe ? { $inc: { unread: 1 } } : {}) }, { upsert: true });
      await chats.updateOne({ _id: jid, lastAt: at }, { $set: { preview: (info.text || `[${info.type}]`).slice(0, 80) } });
};

const save_all = async (list, live) => {
      for (const m of list || []) await save(m, live).catch((e) => console.error("WhatsApp save failed:", e.message));
};

// Saved contact names and group subjects, for chats that would otherwise show only a number.
const save_names = async (list) => {
      for (const c of list || []) {
            const name = c.name || c.subject || c.notify;
            if (!c.id || !name) continue;
            await chats.updateOne({ _id: c.id }, { $set: { name } }).catch((e) => console.error("WhatsApp name failed:", e.message));
      }
};

// Ticks only move forward: a late "delivered" must not undo "read".
const save_status = async (updates) => {
      for (const { key, update } of updates || []) {
            if (!key?.fromMe || update?.status == null) continue;
            await messages.updateOne({ id: key.id, fromMe: true }, { $max: { status: Number(update.status) } }).catch((e) => console.error("WhatsApp status failed:", e.message));
      }
};
// Group messages report one receipt per member.
const save_receipts = async (updates) => {
      for (const { key, receipt } of updates || []) {
            const who = receipt?.userJid;
            if (!key?.fromMe || !who) continue;
            const read = receipt.readTimestamp || receipt.playedTimestamp;
            await messages.updateOne(
                  { id: key.id, fromMe: true },
                  { $addToSet: { [read ? "readBy" : "deliveredTo"]: who }, $max: { status: 3 } }
            ).catch((e) => console.error("WhatsApp receipt failed:", e.message));
      }
};

// The chat list itself, so chats show even before (or without) any of their messages.
const save_chats = async (list) => {
      for (const c of list || []) {
            const jid = c.id;
            if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter")) continue;
            const at = Number(c.conversationTimestamp || c.lastMessageRecvTimestamp || 0) * 1000;
            const phone = (c.pnJid || jid).endsWith("@s.whatsapp.net") ? bare(c.pnJid || jid) : null;
            await chats.updateOne(
                  { _id: jid },
                  { $set: { isGroup: jid.endsWith("@g.us"), ...(c.name ? { name: c.name } : {}), ...(phone ? { phone } : {}), ...(c.archived != null ? { archived: Boolean(c.archived) } : {}), ...(c.unreadCount > 0 ? { unread: Number(c.unreadCount) } : {}) }, ...(at ? { $max: { lastAt: new Date(at) } } : {}) },
                  { upsert: true }
            ).catch((e) => console.error("WhatsApp chat failed:", e.message));
      }
};

// Every group the number belongs to. Unlike old messages, WhatsApp gives this again on each connect.
const fetch_groups = async (s) => {
      const groups = Object.values(await s.groupFetchAllParticipating());
      await save_chats(groups.map((g) => ({ id: g.id, name: g.subject })));
};

const start = async () => {
      if (!ENABLED || sock || starting) return;
      starting = true;
      try {
            lib = lib || (await import("baileys"));
            const { state: auth, saveCreds } = await lib.useMultiFileAuthState(SESSION_DIR);
            const version = (await lib.fetchLatestBaileysVersion().catch(() => ({}))).version;
            state = "connecting";
            const s = lib.default({ auth, ...(version ? { version } : {}), logger: pino({ level: "silent" }), markOnlineOnConnect: false,
                  // Linking as a desktop app makes the phone send the most history it will give.
                  browser: lib.Browsers.macOS("Desktop"), syncFullHistory: true });
            sock = s;
            s.ev.on("creds.update", saveCreds);
            s.ev.on("messages.upsert", ({ messages: list, type }) => save_all(list, type === "notify"));
            s.ev.on("messaging-history.set", async ({ messages: list, contacts, chats: known }) => { await save_chats(known); await save_all(list, false); await save_names(known); await save_names(contacts); });
            s.ev.on("messages.update", save_status);
            s.ev.on("message-receipt.update", save_receipts);
            s.ev.on("contacts.upsert", save_names);
            s.ev.on("contacts.update", save_names);
            s.ev.on("connection.update", async (u) => {
                  if (sock !== s) return;
                  if (u.qr) { qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 300 }); state = "qr"; }
                  if (u.connection === "open") {
                        state = "connected"; qr = null; number = s.user?.id?.split(":")[0].split("@")[0] || null;
                        fetch_groups(s).catch((e) => console.error("WhatsApp groups failed:", e.message));
                  }
                  if (u.connection === "close") {
                        const code = u.lastDisconnect?.error?.output?.statusCode;
                        sock = null; qr = null; number = null; state = "disconnected";
                        if (code === lib.DisconnectReason.loggedOut) { chats.clear(); messages.clear(); photos.clear(); await fs.rm(SESSION_DIR, { recursive: true, force: true }); }
                        // Retry on network drops and the restart that follows a QR scan; stop if unlinked, replaced, or never scanned.
                        else if (code !== lib.DisconnectReason.connectionReplaced && code !== lib.DisconnectReason.timedOut) setTimeout(() => start().catch((e) => console.error("WhatsApp:", e.message)), 3000);
                  }
            });
      } finally { starting = false; }
};

// Reconnect after a server restart if a number is already linked.
if (ENABLED) fs.access(path.join(SESSION_DIR, "creds.json")).then(start).catch(() => {});

const status = (req, res) => {
      const admin = ADMIN_DESIGNATIONS.includes(req.user.designation);
      ok(res, { enabled: ENABLED, state, number, admin, qr: admin ? qr : null });
};

const connect = async (req, res, next) => {
      try {
            if (!ENABLED) return bad(res, "WhatsApp is not enabled on this server", 409);
            await start();
            ok(res, { state });
      } catch (e) { next(e); }
};

const logout = async (req, res, next) => {
      try {
            const s = sock;
            sock = null; qr = null; number = null; state = "disconnected";
            await s?.logout().catch(() => {});
            await fs.rm(SESSION_DIR, { recursive: true, force: true });
            chats.clear(); messages.clear(); photos.clear();
            ok(res, {});
      } catch (e) { next(e); }
};

// Adds the poster, length and size of a video. They are read from the stored message, so older videos get them too.
const present = ({ raw, ...doc }) => {
      // Voice messages: length and the loudness bars WhatsApp sends with them.
      if (doc.type === "audio" && raw) {
            try {
                  const a = unwrap(JSON.parse(raw).message)?.audioMessage;
                  const wave = a?.waveform?.data ?? a?.waveform;
                  return { ...doc, seconds: Number(a?.seconds) || 0, voice: Boolean(a?.ptt), ...(typeof wave === "string" && wave ? { wave } : {}) };
            } catch { return doc; }
      }
      if (!["image", "video"].includes(doc.type) || !raw) return doc;
      try {
            const v = unwrap(JSON.parse(raw).message)?.[`${doc.type}Message`];
            const thumb = v?.jpegThumbnail?.data ?? v?.jpegThumbnail;
            return { ...doc, width: Number(v?.width) || 0, height: Number(v?.height) || 0, seconds: Number(v?.seconds) || 0, size: Number(v?.fileLength?.low ?? v?.fileLength) || 0, ...(doc.poster ? {} : typeof thumb === "string" && thumb ? { blur: thumb } : {}) };
      } catch { return doc; }
};

const list_chats = async (req, res, next) => {
      try {
            const list = await chats.find().sort({ lastAt: -1 }).limit(300).toArray();
            // The newest message of each chat, so the list can show ticks on the ones we sent.
            const latest = await Promise.all(list.map((c) => messages.find({ jid: c._id }).sort({ at: -1 }).limit(1).toArray()));
            ok(res, list.map((c, i) => ({ ...c, last: latest[i][0] && { fromMe: latest[i][0].fromMe, status: latest[i][0].status, readBy: latest[i][0].readBy } })));
      } catch (e) { next(e); }
};

const list_messages = async (req, res, next) => {
      try {
            const jid = String(req.params.jid);
            const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 5000);
            const list = await messages.find({ jid }).sort({ at: -1 }).limit(limit).toArray();
            // Clears the dashboard badge only; no read receipt is sent to the customer.
            await chats.updateOne({ _id: jid }, { $set: { unread: 0 } });
            // Group messages stored without a sender name take it from that person's own chat, else show their number.
            if (jid.endsWith("@g.us")) {
                  const unnamed = list.filter((m) => !m.fromMe && !m.sender && m.participant);
                  if (unnamed.length) {
                        const known = await chats.find({ _id: { $in: unnamed.map((m) => m.participant) }, name: { $exists: true } }, { projection: { name: 1 } }).toArray();
                        const names = new Map(known.map((c) => [c._id, c.name]));
                        for (const m of unnamed) m.sender = names.get(m.participant) || (m.participant.endsWith("@s.whatsapp.net") ? `+${m.participant.split("@")[0].split(":")[0]}` : "");
                  }
            }
            ok(res, list.reverse().map(present));
      } catch (e) { next(e); }
};

// The stored message as WhatsApp needs it for quoting and reacting. Group messages need their author.
const original = async (jid, _id) => {
      if (!ObjectId.isValid(_id)) return null;
      const doc = await messages.findOne({ _id: new ObjectId(_id), jid });
      if (!doc) return null;
      if (jid.endsWith("@g.us") && !doc.fromMe && !doc.participant) return null;
      const stored = doc.raw ? JSON.parse(doc.raw, lib.BufferJSON.reviver).message : { conversation: doc.text || `[${doc.type}]` };
      return { key: { remoteJid: jid, id: doc.id, fromMe: doc.fromMe, ...(doc.participant ? { participant: doc.participant } : {}) }, message: stored };
};

const EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const react = async (req, res, next) => {
      try {
            const jid = String(req.params.jid);
            const emoji = String(req.body?.emoji || "");
            if (emoji && !EMOJIS.includes(emoji)) return bad(res, "Unknown reaction");
            if (state !== "connected") return bad(res, "WhatsApp is not connected", 409);
            const target = await original(jid, req.params.id);
            if (!target) return bad(res, "This message is too old to react to from here", 409);
            await sock.sendMessage(jid, { react: { text: emoji, key: target.key } });
            await react_to(jid, target.key.id, "me", emoji);
            ok(res, {});
      } catch (e) { next(e); }
};

const send = async (req, res, next) => {
      try {
            const jid = String(req.params.jid);
            const text = String(req.body?.text || "").trim().slice(0, 4000);
            const file = req.file;
            if (!text && !file) return bad(res, "Message is empty");
            if (state !== "connected") return bad(res, "WhatsApp is not connected", 409);
            if (!(await chats.findOne({ _id: jid }))) return bad(res, "Chat not found", 404);
            let content = { text };
            if (file) {
                  // multer reads the file name as latin1; WhatsApp needs UTF-8 (Bangla names).
                  const fileName = Buffer.from(file.originalname, "latin1").toString("utf8");
                  const caption = text || undefined;
                  if (req.body?.voice === "1") {
                        const note = await fs.readFile(file.path).then((b) => thumbnail.voice(b, file.mimetype)).catch((e) => { console.error("WhatsApp voice failed:", e.message); return null; });
                        if (!note) return bad(res, "Could not process the recording. The server needs ffmpeg.", 422);
                        content = { ...note, mimetype: "audio/ogg; codecs=opus", ptt: true };
                  } else if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) content = { image: { url: file.path }, caption };
                  else if (file.mimetype === "video/mp4") content = { video: { url: file.path }, mimetype: "video/mp4", caption };
                  else content = { document: { url: file.path }, mimetype: file.mimetype || "application/octet-stream", fileName, caption };
            }
            let options;
            if (req.body?.replyTo) {
                  const target = await original(jid, String(req.body.replyTo));
                  if (!target) return bad(res, "This message is too old to reply to from here", 409);
                  options = { quoted: target };
            }
            const sent = await sock.sendMessage(jid, content, options);
            await save(sent, false);
            await messages.updateOne({ jid, id: sent.key.id }, { $set: { sentBy: req.user.name || req.user.email } });
            ok(res, {});
      } catch (e) { next(e); }
      finally { if (req.file?.path) fs.rm(req.file.path, { force: true }).catch(() => {}); }
};

// Asks the phone for messages from before the oldest one held here. They arrive a few seconds later
// through the history event, and only if the phone is online.
const older = async (req, res, next) => {
      try {
            const jid = String(req.params.jid);
            if (state !== "connected") return bad(res, "WhatsApp is not connected", 409);
            const [oldest] = await messages.find({ jid }).sort({ at: 1 }).limit(1).toArray();
            if (!oldest) return bad(res, "Older messages can be loaded once this chat has at least one message here", 409);
            await sock.fetchMessageHistory(50, { remoteJid: jid, id: oldest.id, fromMe: oldest.fromMe, ...(oldest.participant ? { participant: oldest.participant } : {}) }, Math.floor(oldest.at.getTime() / 1000));
            ok(res, {});
      } catch (e) { next(e); }
};

// Looks for text in every chat held here: message text, captions and file names. Newest first.
const search = async (req, res, next) => {
      try {
            const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
            if (q.length < 2) return ok(res, []);
            const all = await messages.find().sort({ at: -1 }).toArray();
            const found = [];
            for (const m of all) {
                  if (![m.text, m.fileName].some((v) => v?.toLowerCase().includes(q))) continue;
                  found.push({ _id: m._id, id: m.id, jid: m.jid, at: m.at, fromMe: m.fromMe, sender: m.sender, text: m.text || m.fileName });
                  if (found.length === 100) break;
            }
            ok(res, found);
      } catch (e) { next(e); }
};

// Hides a chat from the main list for everyone on the dashboard. The phone is not changed.
const archive = async (req, res, next) => {
      try {
            const r = await chats.updateOne({ _id: String(req.params.jid) }, { $set: { archived: req.body?.archived === true } });
            if (!r.matchedCount) return bad(res, "Chat not found", 404);
            ok(res, {});
      } catch (e) { next(e); }
};

// Profile photo links come from WhatsApp and expire, so they are cached for a few hours only.
const photos = new Map();
const photo = async (req, res, next) => {
      try {
            const jid = String(req.params.jid);
            const hit = photos.get(jid);
            if (hit && hit.until > Date.now()) return ok(res, { url: hit.url });
            if (state !== "connected" || !/@(s\.whatsapp\.net|lid|g\.us)$/.test(jid)) return ok(res, { url: null });
            const url = (await sock.profilePictureUrl(jid, "image", 8000).catch(() => null)) || null;
            photos.set(jid, { url, until: Date.now() + 3 * 3600 * 1000 });
            ok(res, { url });
      } catch (e) { next(e); }
};

// Who is in a group. Names come from saved chats and from messages they have sent here.
const members = async (req, res, next) => {
      try {
            const jid = String(req.params.jid);
            if (!jid.endsWith("@g.us") || !(await chats.findOne({ _id: jid }, { projection: { _id: 1 } }))) return bad(res, "Group not found", 404);
            if (state !== "connected") return bad(res, "WhatsApp is not connected", 409);
            const group = await sock.groupMetadata(jid).catch(() => null);
            if (!group) return bad(res, "Members are not available for this group", 410);
            const people = group.participants.map((p) => ({ p, ids: [p.id, p.phoneNumber, p.lid].filter(Boolean) }));
            const all = people.flatMap((x) => x.ids);
            const [known, spoke] = await Promise.all([
                  chats.find({ _id: { $in: all }, name: { $exists: true } }, { projection: { name: 1 } }).toArray(),
                  messages.find({ jid, participant: { $in: all }, sender: { $ne: "" } }, { projection: { participant: 1, sender: 1 } }).sort({ at: 1 }).toArray(),
            ]);
            const names = new Map([...spoke.map((m) => [m.participant, m.sender]), ...known.map((c) => [c._id, c.name])]);
            ok(res, people.map(({ p, ids }) => {
                  const phone = ids.find((i) => i.endsWith("@s.whatsapp.net"));
                  return { id: phone || p.id, phone: phone ? phone.split("@")[0].split(":")[0] : null, name: p.name || ids.map((i) => names.get(i)).find(Boolean) || p.notify || "", admin: Boolean(p.admin) };
            }).sort((a, b) => b.admin - a.admin || (a.name || "~").localeCompare(b.name || "~")));
      } catch (e) { next(e); }
};

const unfurl = async (req, res, next) => {
      try { ok(res, await preview(String(req.query.url || "").slice(0, 2000))); } catch (e) { next(e); }
};

// Everything shared in one chat, for the profile panel.
const shared = async (req, res, next) => {
      try {
            const list = await messages.find(
                  { jid: String(req.params.jid), $or: [{ type: { $in: ["image", "video", "document"] } }, { text: { $regex: "https?://" } }] }
            ).sort({ at: -1 }).limit(60).toArray();
            ok(res, list.map(present));
      } catch (e) { next(e); }
};

const download = (doc) => lib.downloadMediaMessage(JSON.parse(doc.raw, lib.BufferJSON.reviver), "buffer", {}, { logger: pino({ level: "silent" }), reuploadRequest: sock.updateMediaMessage });

// Posters are made one at a time and kept with the message, so each file is downloaded for this only once.
let queue = Promise.resolve();
const poster = async (req, res, next) => {
      try {
            if (!ObjectId.isValid(req.params.id)) return bad(res, "Invalid id");
            const _id = new ObjectId(req.params.id);
            const job = queue.then(async () => {
                  const doc = await messages.findOne({ _id });
                  if (doc?.poster) return doc.poster;
                  if (!doc?.raw || !["image", "video"].includes(doc.type) || state !== "connected") return null;
                  if (present(doc).size > 200 * 1024 * 1024) return null;
                  const made = await thumbnail.make(doc.type, await download(doc));
                  await messages.updateOne({ _id }, { $set: { poster: made } });
                  return made;
            }).catch((e) => { console.error("WhatsApp thumbnail failed:", e.message); return null; });
            queue = job;
            ok(res, { poster: await job });
      } catch (e) { next(e); }
};

const media = async (req, res, next) => {
      try {
            if (!ObjectId.isValid(req.params.id)) return bad(res, "Invalid id");
            const doc = await messages.findOne({ _id: new ObjectId(req.params.id) });
            if (!doc?.raw) return bad(res, "No file on this message", 404);
            if (state !== "connected") return bad(res, "WhatsApp is not connected", 409);
            const buffer = await download(doc);
            // Files come from strangers: only passive media keeps its type, everything else downloads as bytes.
            const safe = /^(image\/(jpeg|png|webp|gif)|video\/mp4|audio\/(ogg|mpeg|mp4))/.test(doc.mime || "");
            res.set({ "Content-Type": safe ? doc.mime : "application/octet-stream", "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff" });
            res.send(buffer);
      } catch (e) {
            console.error("WhatsApp media failed:", e.message);
            bad(res, "This file is no longer available from WhatsApp", 410);
      }
};

module.exports = { status, connect, logout, list_chats, list_messages, send, react, older, search, archive, photo, members, shared, media, poster, unfurl };
