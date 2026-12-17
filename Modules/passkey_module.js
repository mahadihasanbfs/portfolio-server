// Passkey (WebAuthn) sign-in. The phone or computer keeps the private key; we store only the public key.
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { ObjectId, Binary } = require('mongodb');
const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } = require('@simplewebauthn/server');
const { user_collection, passkey_collection, passkey_challenge_collection } = require('../Collection/all_collection');
const { JWT_SECRET } = require('../Middleware/admin_only');

const MINUTES_5 = 5 * 60 * 1000;
const MAX_PASSKEYS = 10;
const LIVE_ORIGINS = ['https://brightfuturesoft.com', 'https://www.brightfuturesoft.com'];
const LOCAL_ORIGINS = ['http://localhost:5173', 'http://localhost:5010'];

// The Android app signs as its release certificate, not as a web address. The phone only allows this because
// brightfuturesoft.com/.well-known/assetlinks.json names the app; the origin is inside the signed answer.
const APP_SITE = { origin: 'android:apk-key-hash:Z4zzeaXYP9Rgq0NfFqoj0OwCOEreymgm0PRcaFKmZsA', rpID: 'brightfuturesoft.com' };

// Which website is asking. A passkey belongs to one domain, and other sites are refused.
const site_of = (origin, env = process.env) => {
      const allowed = env.VERCEL || env.NODE_ENV === 'production' ? LIVE_ORIGINS : [...LIVE_ORIGINS, ...LOCAL_ORIGINS];
      if (!allowed.includes(origin)) return null;
      return { origin, rpID: new URL(origin).hostname.replace(/^www\./, '') };
};

const http_error = (status, message) => Object.assign(new Error(message), { status });
const need_site = (req) => {
      const site = req.header('x-passkey-app') === 'android' ? APP_SITE : site_of(req.header('origin'));
      if (!site) throw http_error(400, 'Passkeys do not work on this address');
      return site;
};
const ok = (res, data) => res.send({ success: true, data, request_time: Date.now() });
const handle = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { next(e); } };

// Challenges are stored and deleted on use, so a captured answer cannot be replayed.
const save_challenge = async (kind, challenge, userId) => {
      await passkey_challenge_collection.deleteMany({ createdAt: { $lt: new Date(Date.now() - MINUTES_5) } });
      const { insertedId } = await passkey_challenge_collection.insertOne({ kind, challenge, userId, createdAt: new Date() });
      return String(insertedId);
};
const take_challenge = async (kind, id) => {
      if (!ObjectId.isValid(id)) throw http_error(400, 'Please try again');
      const found = await passkey_challenge_collection.findOneAndDelete({ _id: new ObjectId(id), kind });
      const row = found && 'value' in found ? found.value : found;
      if (!row || Date.now() - row.createdAt.getTime() > MINUTES_5) throw http_error(400, 'That took too long. Please try again');
      return row;
};

const register_options = handle(async (req, res) => {
      const { rpID } = need_site(req);
      // Ask for the password again: a borrowed open session must not be able to add its own passkey.
      const user = await user_collection.findOne({ _id: new ObjectId(req.user._id) });
      if (!(await bcrypt.compare(String(req.body.password || ''), user.password))) throw http_error(400, 'That password is not correct');
      const mine = await passkey_collection.find({ userId: String(user._id) }).toArray();
      if (mine.length >= MAX_PASSKEYS) throw http_error(400, `You can keep up to ${MAX_PASSKEYS} passkeys. Remove one first`);
      const options = await generateRegistrationOptions({
            rpName: 'Bright Future Soft',
            rpID,
            userName: user.email,
            userDisplayName: user.name || user.email,
            userID: new TextEncoder().encode(String(user._id)),
            excludeCredentials: mine.map((p) => ({ id: p.credentialId, transports: p.transports })),
            authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      ok(res, { options, challengeId: await save_challenge('register', options.challenge, String(user._id)) });
});

const register = handle(async (req, res) => {
      const { origin, rpID } = need_site(req);
      const saved = await take_challenge('register', req.body.challengeId);
      if (saved.userId !== String(req.user._id)) throw http_error(400, 'Please try again');
      const result = await verifyRegistrationResponse({ response: req.body.response, expectedChallenge: saved.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true })
            .catch(() => { throw http_error(400, 'This passkey could not be verified'); });
      if (!result.verified) throw http_error(400, 'This passkey could not be verified');
      const { credential } = result.registrationInfo;
      await passkey_collection.insertOne({
            userId: saved.userId, rpID, credentialId: credential.id, publicKey: new Binary(Buffer.from(credential.publicKey)),
            counter: credential.counter, transports: credential.transports || [],
            name: String(req.body.name || 'Passkey').trim().slice(0, 60) || 'Passkey', createdAt: new Date(), lastUsedAt: null,
      });
      ok(res, {});
});

const login_options = handle(async (req, res) => {
      const { rpID } = need_site(req);
      // No email needed: the device offers the passkeys it holds for this domain.
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      ok(res, { options, challengeId: await save_challenge('login', options.challenge) });
});

const login = handle(async (req, res) => {
      const { origin, rpID } = need_site(req);
      const saved = await take_challenge('login', req.body.challengeId);
      const passkey = await passkey_collection.findOne({ credentialId: String(req.body.response?.id || '') });
      if (!passkey) throw http_error(401, 'This passkey is not registered. Sign in with your password');
      const result = await verifyAuthenticationResponse({
            response: req.body.response, expectedChallenge: saved.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
            credential: { id: passkey.credentialId, publicKey: new Uint8Array(passkey.publicKey.buffer), counter: passkey.counter, transports: passkey.transports },
      }).catch(() => { throw http_error(401, 'This passkey could not be verified'); });
      if (!result.verified) throw http_error(401, 'This passkey could not be verified');

      const user = await user_collection.findOne({ _id: new ObjectId(passkey.userId) });
      if (!user || user.active === false) throw http_error(403, 'This account has been deactivated. Contact an admin.');
      await passkey_collection.updateOne({ _id: passkey._id }, { $set: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() } });
      const token = jwt.sign({ userId: user._id, email: user.email }, JWT_SECRET, { expiresIn: '30d' });
      const { password, ...safe } = user;
      res.send({ success: true, message: 'User signed in successfully', token, user: safe, request_time: Date.now() });
});

const list = handle(async (req, res) => {
      ok(res, await passkey_collection.find({ userId: String(req.user._id) }, { projection: { name: 1, rpID: 1, createdAt: 1, lastUsedAt: 1 } }).sort({ createdAt: -1 }).toArray());
});

const remove = handle(async (req, res) => {
      if (!ObjectId.isValid(req.params.id)) throw http_error(404, 'Passkey not found');
      const { deletedCount } = await passkey_collection.deleteOne({ _id: new ObjectId(req.params.id), userId: String(req.user._id) });
      if (!deletedCount) throw http_error(404, 'Passkey not found');
      ok(res, {});
});

module.exports = { site_of, register_options, register, login_options, login, list, remove };
