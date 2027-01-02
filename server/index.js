import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';
import crypto from 'crypto';
import { registerUploadRoutes, deleteGridFile } from './uploads.js'; import { registerStickerRoutes } from './stickers.js';

dotenv.config();
const isProd = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || (isProd ? '' : 'dev-only-secret-change-me');
if (!JWT_SECRET) { console.error('JWT_SECRET is required'); process.exit(1); }
const app = express(); app.use((req, res, next) => { const csp = process.env.CONTENT_SECURITY_POLICY || "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"; res.setHeader('Content-Security-Policy', csp); next(); });
const httpServer = createServer(app);
app.set('trust proxy', 1);
app.disable('x-powered-by');
const allowedOrigins = new Set((process.env.CLIENT_URL || 'http://localhost:5173').split(',').map(s => s.trim()).filter(Boolean));
if (!isProd) { allowedOrigins.add('http://localhost:5173'); allowedOrigins.add('http://localhost:3000'); }
const corsOptions = { origin(origin, cb) { if (!origin || allowedOrigins.has(origin)) return cb(null, true); return cb(new Error('Origin not allowed by CORS')); }, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], credentials: false };
const io = new Server(httpServer, { cors: corsOptions, maxHttpBufferSize: 16 * 1024 });
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'", "https://challenges.cloudflare.com"],styleSrc:["'self'",'https://fonts.googleapis.com'],styleSrcAttr:["'unsafe-inline'"],scriptSrcAttr:["'none'"],workerSrc:["'self'",'blob:'],frameSrc:["https://challenges.cloudflare.com"],manifestSrc:["'self'"],fontSrc:["'self'",'https://fonts.gstatic.com','data:'],imgSrc:["'self'",'data:','blob:'],mediaSrc:["'self'",'blob:'],connectSrc:["'self'", "https://challenges.cloudflare.com",'https://chat-frontend-t5gp.onrender.com','http://localhost:3002','http://localhost:5173'],objectSrc:["'none'"],baseUri:["'self'"],formAction:["'self'"],frameAncestors:["'none'"]}},crossOriginResourcePolicy:{policy:'cross-origin'},referrerPolicy:{policy:'no-referrer'}}));
app.use(cors(corsOptions));
app.use(express.json({ limit: '16kb' }));
function sanitize(value) { if (Array.isArray(value)) return value.map(sanitize); if (value && typeof value === 'object') { const out = {}; for (const [k, v] of Object.entries(value)) { if (k.startsWith('$') || k.includes('.') || k === '__proto__') continue; out[k] = sanitize(v); } return out; } return value; }
app.use((req, res, next) => { if (req.body) req.body = sanitize(req.body); next(); });
const limiter = (max, windowMs = 15 * 60 * 1000) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests, please try again later.' } });
app.use('/api', limiter(300));
const authLimiter = limiter(20); const verifyTurnstile = async (req, res, next) => { const secret = process.env.TURNSTILE_SECRET_KEY; const fail = (status, msg) => res.status(status).json({ ok: false, error: msg, message: msg }); if (!secret) { if (process.env.NODE_ENV === 'production') return fail(503, 'Captcha verification is unavailable. Please try again later.'); return next(); } const token = req.body && req.body.turnstileToken; if (!token || typeof token !== 'string') return fail(400, 'Please complete the captcha verification.'); try { const body = new URLSearchParams({ secret, response: token }); if (req.ip) body.set('remoteip', req.ip); const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(5000) }); const data = await r.json().catch(() => null); if (!r.ok || !data || data.success !== true) return fail(403, 'Captcha verification failed. Please retry.'); if (data.action && data.action !== 'auth') return fail(403, 'Captcha verification failed. Please retry.'); const allowedHosts = ['chat-frontend-t5gp.onrender.com']; if (process.env.NODE_ENV !== 'production') allowedHosts.push('localhost', '127.0.0.1'); if (data.hostname && !allowedHosts.includes(data.hostname)) return fail(403, 'Captcha verification failed. Please retry.'); return next(); } catch { return fail(503, 'Captcha verification is unavailable. Please try again later.'); } };
const otpLimiter = limiter(5);
const joinLimiter = limiter(20);
const isStr = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const cleanText = (v, max) => String(v).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 72;
const isObjectId = (id) => typeof id === 'string' && mongoose.isValidObjectId(id);

// Email OTP delivery. Preferred: Brevo HTTPS API (BREVO_API_KEY) because
// Render free web services block outbound SMTP ports 25/465/587.
// Fallback: SMTP via SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM.
const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_FROM, BREVO_API_KEY } = process.env;
const SMTP_PASS = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
const smtpConfigured = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS && SMTP_FROM);
const emailConfigured = Boolean(BREVO_API_KEY && SMTP_FROM) || smtpConfigured;
let transporter = null;
if (smtpConfigured) { const port = Number(SMTP_PORT || 587); transporter = nodemailer.createTransport({ host: SMTP_HOST, port, secure: port === 465, auth: { user: SMTP_USER, pass: SMTP_PASS }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 }); }
if (!emailConfigured) console.warn('Email not configured: set BREVO_API_KEY + SMTP_FROM (recommended on Render free) or SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM.');
async function sendOtpEmail(email, username, otp) {
  const subject = 'Your chat app verification code';
  const text = `Hi ${username}, your verification code is ${otp}. It expires in 10 minutes.`;
  const html = `<p>Hi ${escapeHtml(username)},</p><p>Your verification code is <strong>${otp}</strong>. It expires in 10 minutes.</p>`;
  if (BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ sender: { email: SMTP_FROM, name: 'Chat App' }, to: [{ email }], subject, textContent: text, htmlContent: html }), signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Brevo API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  await transporter.sendMail({ from: SMTP_FROM, to: email, subject, text, html });
}
app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/chatapp';
mongoose.connect(MONGO_URI, { tls: process.env.MONGO_TLS ? process.env.MONGO_TLS === 'true' : MONGO_URI.startsWith('mongodb+srv://') }).then(() => console.log('MongoDB connected')).catch(err => console.error('MongoDB error:', err.message));
const userSchema = new mongoose.Schema({ username: { type: String, required: true, unique: true, trim: true, maxlength: 30 }, email: { type: String, unique: true, sparse: true, lowercase: true, trim: true }, emailVerified: { type: Boolean, default: false }, password: { type: String, required: true }, createdAt: { type: Date, default: Date.now } });
userSchema.add({ publicKey: { type: Object, default: null } }); userSchema.add({ googleId: { type: String, default: null, index: true }, authProviders: { type: [String], default: [] }, avatar: { type: String, default: '' } }); const User = mongoose.model('User', userSchema);
const pendingSchema = new mongoose.Schema({ username: { type: String, required: true, unique: true }, email: { type: String, required: true, unique: true, lowercase: true }, passwordHash: { type: String, required: true }, otpHash: { type: String, required: true }, attempts: { type: Number, default: 0 }, lastSentAt: { type: Date, default: Date.now }, expiresAt: { type: Date, required: true, index: { expires: 0 } } });
const PendingRegistration = mongoose.model('PendingRegistration', pendingSchema);
const roomSchema = new mongoose.Schema({ name: { type: String, required: true, trim: true, maxlength: 60 }, description: { type: String, default: '', maxlength: 200 }, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, passwordHash: { type: String, default: null, select: false }, members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], createdAt: { type: Date, default: Date.now } });
roomSchema.add({ e2eeKeyId: { type: String, default: null }, wrappedKeys: [{ userId:{type:String,maxlength:64}, wrappedKey:{type:String,maxlength:200}, iv:{type:String,maxlength:40}, wrapperId:{type:String,maxlength:64}, wrapperPublicKey:Object, recipientFingerprint:{type:String,maxlength:60}, keyId:{type:String,maxlength:80}, v:{type:Number,enum:[1,2],default:1}, wrappedBy:{type:String,maxlength:64}, senderFingerprint:{type:String,maxlength:60} }], e2eeHistory: [{ keyId:{type:String,maxlength:80}, wrappedKeys:[{ userId:{type:String,maxlength:64}, wrappedKey:{type:String,maxlength:200}, iv:{type:String,maxlength:40}, wrapperId:{type:String,maxlength:64}, wrapperPublicKey:{type:Object}, recipientFingerprint:{type:String,maxlength:60}, v:{type:Number,enum:[1,2],default:1}, wrappedBy:{type:String,maxlength:64}, senderFingerprint:{type:String,maxlength:60} }] }], keyRotationRequired:{type:Boolean,default:false}, }); const Room = mongoose.model('Room', roomSchema);
const messageSchema = new mongoose.Schema({ room: { type: String, required: true, index: true }, sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, senderName: String, content: { type: String, default: '', maxlength: 2000 }, attachment: { fileId: { type: mongoose.Schema.Types.ObjectId }, filename: {type:String,maxlength:255}, mimeType: {type:String,maxlength:127}, size: Number, kind: { type: String, enum: ['image','file'] } }, createdAt: { type: Date, default: Date.now } });
messageSchema.add({ encrypted: { type: Object, default: null }, editedAt: { type: Date, default: null } }); const Message = mongoose.model('Message', messageSchema);
const signToken = (user) => jwt.sign({ id: user._id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
const publicUser = (u) => ({ id: u._id, username: u.username, email: u.email || null });
const auth = (req, res, next) => { const token = req.headers.authorization?.split(' ')[1]; if (!token) return res.status(401).json({ error: 'No token' }); try { req.user = jwt.verify(token, JWT_SECRET); next(); } catch { return res.status(401).json({ error: 'Invalid or expired token' }); } };
const isMember = (room, userId) => (room.members || []).some(m => String(m) === String(userId)) || String(room.createdBy || '') === String(userId);
function publicRoom(room, userId) { const r = room.toObject ? room.toObject() : { ...room }; const hasPassword = Boolean(r.passwordHash); delete r.passwordHash; delete r.wrappedKeys; return { ...r, hasPassword, isMember: isMember(room, userId), isOwner: String(room.createdBy || '') === String(userId || ''), memberCount: (r.members || []).length }; }
app.post('/api/auth/register', otpLimiter, verifyTurnstile, async (req, res) => {
  try {
    const { username, email, password } = req.body || {};
    if (!isStr(username, 3, 30) || !USERNAME_RE.test(username.trim())) return res.status(400).json({ error: 'Username must be 3-30 letters, numbers, _ . or -' });
    if (!isStr(email, 5, 254) || !EMAIL_RE.test(email.trim())) return res.status(400).json({ error: 'A valid email is required' });
    if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 8-72 characters' });
    if (!emailConfigured) return res.status(503).json({ error: 'Email verification is not configured on the server yet. Please try again later.', code: 'SMTP_NOT_CONFIGURED' });
    const uname = username.trim(); const mail = email.trim().toLowerCase();
    if (await User.findOne({ $or: [{ username: uname }, { email: mail }] })) return res.status(409).json({ error: 'Username or email already exists' });
    const existing = await PendingRegistration.findOne({ $or: [{ username: uname }, { email: mail }] });
    if (existing && Date.now() - new Date(existing.lastSentAt).getTime() < 60 * 1000) return res.status(429).json({ error: 'Please wait a minute before requesting another code.' });
    const otp = String(crypto.randomInt(100000, 1000000));
    const [passwordHash, otpHash] = await Promise.all([bcrypt.hash(password, 12), bcrypt.hash(otp, 10)]);
    await PendingRegistration.findOneAndUpdate({ email: mail }, { username: uname, email: mail, passwordHash, otpHash, attempts: 0, lastSentAt: new Date(), expiresAt: new Date(Date.now() + 10 * 60 * 1000) }, { upsert: true, new: true });
    try { await sendOtpEmail(mail, uname, otp); } catch (e) { await PendingRegistration.deleteOne({ email: mail }); console.error('OTP email failed:', e.message); return res.status(502).json({ error: 'Could not send verification email. Please try again.' }); }
    res.status(202).json({ otpRequired: true, email: mail, expiresInSeconds: 600, message: 'Verification code sent to your email.' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Registration failed' }); }
});
app.post('/api/auth/verify-otp', authLimiter, verifyTurnstile, async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (!isStr(email, 5, 254) || !/^\d{6}$/.test(String(otp || ''))) return res.status(400).json({ error: 'Enter the 6-digit code sent to your email.' });
    const pending = await PendingRegistration.findOne({ email: email.trim().toLowerCase() });
    if (!pending || pending.expiresAt < new Date()) return res.status(400).json({ error: 'Code expired. Please register again.' });
    if (pending.attempts >= 5) { await pending.deleteOne(); return res.status(429).json({ error: 'Too many incorrect codes. Please register again.' }); }
    if (!(await bcrypt.compare(String(otp), pending.otpHash))) { pending.attempts += 1; await pending.save(); return res.status(400).json({ error: 'Incorrect code.' }); }
    const user = await User.create({ username: pending.username, email: pending.email, emailVerified: true, password: pending.passwordHash });
    await pending.deleteOne();
    res.status(201).json({ token: signToken(user), refreshToken: await issueRefresh(user), user: publicUser(user) });
  } catch (e) { if (e.code === 11000) return res.status(409).json({ error: 'Username or email already exists' }); console.error(e); res.status(500).json({ error: 'Verification failed' }); }
});
app.post('/api/auth/resend-otp', otpLimiter, verifyTurnstile, async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isStr(email, 5, 254) || !EMAIL_RE.test(email.trim())) return res.status(400).json({ error: 'A valid email is required' });
    if (!emailConfigured) return res.status(503).json({ error: 'Email verification is not configured on the server yet.', code: 'SMTP_NOT_CONFIGURED' });
    const mail = email.trim().toLowerCase();
    const pending = await PendingRegistration.findOne({ email: mail });
    if (pending) {
      if (Date.now() - new Date(pending.lastSentAt).getTime() < 60 * 1000) return res.status(429).json({ error: 'Please wait a minute before requesting another code.' });
      const otp = String(crypto.randomInt(100000, 1000000));
      pending.otpHash = await bcrypt.hash(otp, 10); pending.attempts = 0; pending.lastSentAt = new Date(); pending.expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      await pending.save(); await sendOtpEmail(mail, pending.username, otp);
    }
    res.status(202).json({ message: 'If a registration is pending for that email, a new code has been sent.' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not resend code' }); }
});
const DUMMY_HASH = '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva';
// Continue with Google (Google Identity Services ID token).
// E2EE identity keys remain generated and stored on the device; Google
// only proves control of the verified email used to create/link the account.
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
let googleJwks = { keys: [], expires: 0 };
const googleError = (message, status) => Object.assign(new Error(message), { status });
async function fetchGoogleJwks() { const res = await fetch('https://www.googleapis.com/oauth2/v3/certs'); if (!res.ok) throw googleError('Could not verify Google sign-in', 502); const data = await res.json(); const match = (res.headers.get('cache-control') || '').match(/max-age=([0-9]+)/); googleJwks = { keys: data.keys || [], expires: Date.now() + Number(match ? match[1] : 3600) * 1000 }; }
async function verifyGoogleIdToken(credential) {
  if (!GOOGLE_CLIENT_ID) throw googleError('Google sign-in is not configured', 503);
  if (typeof credential !== 'string' || credential.length < 20 || credential.length > 4096) throw googleError('Invalid Google credential', 400);
  const parts = credential.split('.'); if (parts.length !== 3) throw googleError('Invalid Google credential', 400);
  let header; let payload; try { header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { throw googleError('Invalid Google credential', 400); }
  if (header.alg !== 'RS256' || !header.kid) throw googleError('Invalid Google credential', 400);
  if (Date.now() > googleJwks.expires) await fetchGoogleJwks();
  let jwk = googleJwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) { await fetchGoogleJwks(); jwk = googleJwks.keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw googleError('Invalid Google credential', 400);
  const valid = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  const now = Math.floor(Date.now() / 1000);
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (!valid || !['https://accounts.google.com', 'accounts.google.com'].includes(payload.iss) || payload.aud !== GOOGLE_CLIENT_ID || !payload.sub || !payload.email || !emailVerified || !(payload.exp > now) || (payload.iat && payload.iat > now + 300)) throw googleError('Invalid Google credential', 401);
  return payload;
}
async function uniqueGoogleUsername(email) { let base = (email.split('@')[0] || 'user').toLowerCase().replace(/[^a-z0-9_.-]/g, '_').replace(/^[^a-z0-9]+/, '').slice(0, 24); if (base.length < 3) base = ('user_' + base).slice(0, 24); for (let i = 0; i < 100; i += 1) { const candidate = i === 0 ? base : base.slice(0, 24) + '_' + i; if (!(await User.exists({ username: candidate }))) return candidate; } return base.slice(0, 20) + '_' + crypto.randomBytes(3).toString('hex'); }
app.get('/api/auth/config', (req, res) => { res.json({ googleClientId: GOOGLE_CLIENT_ID || null }); });
app.use('/api/auth/login', (req, res, next) => { if (req.body && !req.body.username) req.body.username = req.body.identifier || req.body.email; next(); });
app.post('/api/auth/google', authLimiter, async (req, res) => {
  try {
    const payload = await verifyGoogleIdToken(req.body?.credential);
    const email = String(payload.email).trim().toLowerCase();
    let user = await User.findOne({ googleId: payload.sub });
    if (!user) user = await User.findOne({ email });
    if (user && user.googleId && user.googleId !== payload.sub) return res.status(409).json({ error: 'This email is already linked to a different Google account' });
    if (!user) {
      const username = await uniqueGoogleUsername(email);
      const displayName = cleanText(payload.name || username, 50) || username;
      user = await User.create({ username, email, displayName, password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12), googleId: payload.sub, authProviders: ['google'], avatar: typeof payload.picture === 'string' ? payload.picture.slice(0, 500) : '' });
    } else {
      user.googleId = payload.sub;
      if (!user.authProviders?.includes('google')) user.authProviders = [...(user.authProviders || []), 'google'];
      if (!user.avatar && typeof payload.picture === 'string') user.avatar = payload.picture.slice(0, 500);
      await user.save();
    }
    res.json({ token: signToken(user), refreshToken: await issueRefresh(user), user: publicUser(user) });
  } catch (e) { console.error(e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not sign in with Google' }); }
});
app.post('/api/auth/login', authLimiter, verifyTurnstile, async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!isStr(username, 3, 254) || typeof password !== 'string' || password.length > 72) return res.status(400).json({ error: 'Invalid username or password' });
    const id = username.trim();
    const user = await User.findOne(id.includes('@') ? { email: id.toLowerCase() } : { username: id });
    const ok = await bcrypt.compare(password, user ? user.password : DUMMY_HASH).catch(() => false);
    if (!user || !ok) return res.status(401).json({ error: 'Invalid username or password' });
    res.json({ token: signToken(user), refreshToken: await issueRefresh(user), user: publicUser(user) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Login failed' }); }
});
app.get('/api/rooms', auth, async (req, res) => { const rooms = await Room.find().select('+passwordHash').sort({ createdAt: -1 }).limit(200); res.json(rooms.map(r => publicRoom(r, req.user.id))); });
app.post('/api/rooms', auth, async (req, res) => {
  try {
    const { name, description, password } = req.body || {};
    if (!isStr(name, 1, 60)) return res.status(400).json({ error: 'Room name is required (max 60 characters)' });
    if (description !== undefined && !isStr(description, 0, 200)) return res.status(400).json({ error: 'Description is too long' });
    if (password !== undefined && password !== '' && !(typeof password === 'string' && password.length >= 4 && password.length <= 72)) return res.status(400).json({ error: 'Room password must be 4-72 characters' });
    const room = await Room.create({ name: cleanText(name, 60), description: cleanText(description || '', 200), createdBy: req.user.id, members: [req.user.id], passwordHash: password ? await bcrypt.hash(password, 12) : null });
    const saved = await Room.findById(room._id).select('+passwordHash');
    res.status(201).json(publicRoom(saved, req.user.id));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not create room' }); }
});
app.post('/api/rooms/:id/join', auth, joinLimiter, async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Room not found' });
    const room = await Room.findById(req.params.id).select('+passwordHash');
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!isMember(room, req.user.id)) {
      if (room.passwordHash) { const { password } = req.body || {}; if (typeof password !== 'string' || !(await bcrypt.compare(password, room.passwordHash))) return res.status(403).json({ error: 'Incorrect room password', code: 'ROOM_PASSWORD_REQUIRED' }); }
      room.members = [...new Set([...(room.members || []).map(String), String(req.user.id)])]; await room.save();
    }
    res.json(publicRoom(room, req.user.id));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not join room' }); }
});
app.delete('/api/rooms/:id', auth, async (req, res) => { try { if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Room not found' }); const room = await Room.findById(req.params.id); if (!room) return res.status(404).json({ error: 'Room not found' }); if (String(room.createdBy || '') !== String(req.user.id)) return res.status(403).json({ error: 'Only the room creator can delete this room' }); if (!req.body || req.body.confirmName !== room.name) return res.status(400).json({ error: 'Type the room name to confirm deletion' }); const memberIds = (room.members || []).map((m) => String(m)); const msgs = await Message.find({ room: room._id }).select('attachment.fileId').lean(); const fileIds = msgs.map((m) => m.attachment && m.attachment.fileId).filter((id) => id && mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)); try { const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'uploads' }); const files = await bucket.find({ $or: [{ _id: { $in: fileIds } }, { 'metadata.room': room._id }, { 'metadata.room': String(room._id) }] }).toArray(); for (const f of files) { try { await bucket.delete(f._id); } catch {} } } catch (e) { console.error('GridFS cleanup failed', e); } await Message.deleteMany({ room: room._id }); /* members and wrappedKeys live on the room document, so deleting it erases memberships and wrapped keys too */ await Room.deleteOne({ _id: room._id }); const payload = { roomId: String(room._id), name: room.name }; io.to(String(room._id)).emit('room-deleted', payload); for (const mid of memberIds) io.to('user:' + mid).emit('room-deleted', payload); return res.json({ ok: true, deletedRoomId: String(room._id) }); } catch (e) { console.error(e); return res.status(500).json({ error: 'Could not delete room' }); } }); app.post('/api/rooms/:id/leave', auth, async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Room not found' });
    const room = await Room.findById(req.params.id).select('+passwordHash');
    if (!room) return res.status(404).json({ error: 'Room not found' });
    room.members = (room.members || []).filter(m => String(m) !== String(req.user.id));     room.wrappedKeys = (room.wrappedKeys || []).filter(w => String(w.userId) !== String(req.user.id));
    if (String(room.createdBy || '') === String(req.user.id)) { room.createdBy = (room.members || [])[0] || null; securityLog('room_ownership_transferred', { roomId: String(room._id), from: String(req.user.id), to: room.createdBy ? String(room.createdBy) : null }); }
    await room.save(); io.to(String(room._id)).emit('user-left', { userId: req.user.id, username: req.user.username, roomId: String(room._id) }); room.keyRotationRequired=true; room.wrappedKeys=(room.wrappedKeys||[]).filter(w=>String(w.userId)!==String(req.user.id)); room.e2eeHistory=(room.e2eeHistory||[]).map(h=>({keyId:h.keyId,wrappedKeys:(h.wrappedKeys||[]).filter(w=>String(w.userId)!==String(req.user.id))})); await room.save(); io.to(String(room._id)).emit('room-key-rotation-required',{roomId:String(room._id),reason:'member-left'}); securityLog('room_left', { roomId: String(room._id), userId: String(req.user.id) }); res.json(publicRoom(room, req.user.id));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not leave room' }); }
});
app.get('/api/messages/:roomId', auth, async (req, res) => {
  try {
    if (!isObjectId(req.params.roomId)) return res.status(404).json({ error: 'Room not found' });
    const room = await Room.findById(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!isMember(room, req.user.id)) return res.status(403).json({ error: 'Join this room first', code: 'ROOM_PASSWORD_REQUIRED' });
    res.json(await Message.find({ room: req.params.roomId }).sort({ createdAt: 1 }).limit(100));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load messages' }); }
});
const B64URL_RE = /^[A-Za-z0-9_-]+$/; const validPublicKey = (k) => k && k.kty === 'EC' && k.crv === 'P-256' && isStr(k.x, 20, 80) && isStr(k.y, 20, 80) && B64URL_RE.test(k.x) && B64URL_RE.test(k.y); const validEncrypted = (e) => e && (e.v === 1 || e.v === 2) && e.alg === 'AES-GCM' && isStr(e.keyId,8,80) && isStr(e.iv,16,16) && isStr(e.ciphertext, 4, 12000) && B64URL_RE.test(e.iv) && B64URL_RE.test(e.ciphertext); const roomMemberIds = (room) => [...new Set([...(room.members || []).map(String), ...(room.createdBy ? [String(room.createdBy)] : [])])]; app.put('/api/users/me/public-key', auth, limiter(30, 60000), async (req, res) => {   try {     const { publicKey } = req.body || {};     if (!validPublicKey(publicKey)) return res.status(400).json({ error: 'Invalid public key' });     await User.findByIdAndUpdate(req.user.id, { publicKey: { kty: 'EC', crv: 'P-256', x: publicKey.x, y: publicKey.y } });     res.json({ ok: true });   } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save public key' }); } }); 
app.delete('/api/rooms/:id/members/:userId', auth, async (req,res)=>{ try{ const room=await Room.findById(req.params.id); if(!room) return res.status(404).json({error:'Room not found'}); if(String(room.createdBy)!==String(req.user.id)) return res.status(403).json({error:'Only the room creator can remove members'}); const target=String(req.params.userId); if(target===String(req.user.id)) return res.status(400).json({error:'Use leave to remove yourself'}); room.members=(room.members||[]).filter(m=>String(m)!==target); room.keyRotationRequired=true; room.wrappedKeys=(room.wrappedKeys||[]).filter(w=>String(w.userId)!==target); room.e2eeHistory=(room.e2eeHistory||[]).map(h=>({keyId:h.keyId,wrappedKeys:(h.wrappedKeys||[]).filter(w=>String(w.userId)!==target)})); await room.save(); io.to(String(room._id)).emit('room-key-rotation-required',{roomId:String(room._id),reason:'member-removed'}); io.to(String(room._id)).emit('user-left',{userId:target,roomId:String(room._id)}); securityLog('room_member_removed',req,{roomId:String(room._id),target}); res.json({message:'Member removed; room key rotation required',keyRotationRequired:true}); }catch(e){ res.status(500).json({error:'Failed to remove member'}); } });
app.get('/api/rooms/:id/keys', auth, async (req, res) => {   try {     if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Room not found' });     const room = await Room.findById(req.params.id);     if (!room) return res.status(404).json({ error: 'Room not found' });     if (!isMember(room, req.user.id)) return res.status(403).json({ error: 'Join this room first' });     const users = await User.find({ _id: { $in: roomMemberIds(room) } }).select('username publicKey');     const wrapped = (room.wrappedKeys || []).filter(w => w.keyId === room.e2eeKeyId);     const mine = wrapped.find(w => String(w.userId) === String(req.user.id));     res.json({       keyId: room.e2eeKeyId || null,       members: users.map(u => ({ _id: u._id, username: u.username, publicKey: u.publicKey || null })),       wrappedFor: wrapped.map(w => ({ userId: w.userId, recipientFingerprint: w.recipientFingerprint, v: w.v===2?2:1, wrappedBy: String(req.user.id), senderFingerprint: isStr(w.senderFingerprint,8,60)?w.senderFingerprint:undefined })),       myWrappedKey: mine ? { wrappedKey: mine.wrappedKey, ciphertext: mine.wrappedKey, iv: mine.iv, wrapperPublicKey: mine.wrapperPublicKey, senderPublicKey: mine.wrapperPublicKey, v: mine.v||1, wrappedBy: mine.wrappedBy||mine.wrapperId, wrapperId: mine.wrapperId, recipientFingerprint: mine.recipientFingerprint, senderFingerprint: mine.senderFingerprint } : null, myWrappedKeys: [...(room.e2eeHistory||[]).map(h=>{const w=(h.wrappedKeys||[]).find(x=>String(x.userId)===String(req.user.id));return w?{keyId:h.keyId,wrapped:{wrappedKey:w.wrappedKey,ciphertext:w.wrappedKey,iv:w.iv,wrapperPublicKey:w.wrapperPublicKey,senderPublicKey:w.wrapperPublicKey,v:w.v||1,wrappedBy:w.wrappedBy||w.wrapperId,wrapperId:w.wrapperId,recipientFingerprint:w.recipientFingerprint,senderFingerprint:w.senderFingerprint}}:null;}).filter(Boolean), ...(mine?[{keyId:room.e2eeKeyId,wrapped:{wrappedKey:mine.wrappedKey,ciphertext:mine.wrappedKey,iv:mine.iv,wrapperPublicKey:mine.wrapperPublicKey,senderPublicKey:mine.wrapperPublicKey,v:mine.v||1,wrappedBy:mine.wrappedBy||mine.wrapperId,wrapperId:mine.wrapperId,recipientFingerprint:mine.recipientFingerprint,senderFingerprint:mine.senderFingerprint}}]:[])], keyRotationRequired: !!room.keyRotationRequired,     });   } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load room keys' }); } }); app.post('/api/rooms/:id/keys', auth, limiter(60, 60000), async (req, res) => {   try {     if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Room not found' });     const { keyId, wrappedKeys } = req.body || {};     if (!isStr(keyId, 8, 80) || !Array.isArray(wrappedKeys) || !wrappedKeys.length || wrappedKeys.length > 500) return res.status(400).json({ error: 'Invalid wrapped keys' });     const room = await Room.findById(req.params.id);     if (!room) return res.status(404).json({ error: 'Room not found' });     if (!isMember(room, req.user.id)) return res.status(403).json({ error: 'Join this room first' });     const memberIds = new Set(roomMemberIds(room)); if (wrappedKeys.length > Math.max(1,memberIds.size)) return res.status(400).json({error:'Too many wrapped keys'});     for (const w of wrappedKeys) {       if (!memberIds.has(String(w.userId)) || !isStr(w.wrappedKey, 20, 200) || !B64URL_RE.test(w.wrappedKey) || !isStr(w.iv, 8, 40) || !B64URL_RE.test(w.iv) || !isStr(w.recipientFingerprint, 8, 60)) return res.status(400).json({ error: 'Invalid wrapped key' });     }     const wrapper = await User.findById(req.user.id).select('publicKey');     if (!validPublicKey(wrapper?.publicKey)) return res.status(400).json({ error: 'Upload your public key first' });     if (req.body.rotate && room.e2eeKeyId && keyId !== room.e2eeKeyId) { if (req.body.baseKeyId && req.body.baseKeyId !== room.e2eeKeyId) return res.status(409).json({ error: 'Room key already rotated', code:'KEY_ROTATED' }); room.e2eeHistory=[...(room.e2eeHistory||[]),{keyId:room.e2eeKeyId,wrappedKeys:(room.wrappedKeys||[]).filter(w=>memberIds.has(String(w.userId)))}].slice(-20); room.e2eeKeyId=keyId; room.wrappedKeys=[]; room.keyRotationRequired=false; await room.save(); } else if (room.e2eeKeyId && keyId !== room.e2eeKeyId && !req.body.rotate) return res.status(409).json({ error: 'Room already has an E2EE key' }); const claim = await Room.updateOne({ _id: room._id, $or: [{ e2eeKeyId: null }, { e2eeKeyId: { $exists: false } }, { e2eeKeyId: keyId }] }, { $set: { e2eeKeyId: keyId } });     if (!claim.matchedCount) return res.status(409).json({ error: 'Room already has an E2EE key' });     const fresh = await Room.findById(req.params.id);     fresh.wrappedKeys = (fresh.wrappedKeys || []).filter(w => w.keyId === keyId);     for (const w of wrappedKeys) {       const idx = fresh.wrappedKeys.findIndex(x => String(x.userId) === String(w.userId));       if (idx >= 0 && fresh.wrappedKeys[idx].recipientFingerprint === w.recipientFingerprint) continue;       const record = { userId: String(w.userId), wrappedKey: w.wrappedKey, iv: w.iv, wrapperId: String(req.user.id), wrapperPublicKey: wrapper.publicKey, recipientFingerprint: w.recipientFingerprint, keyId };       if (idx >= 0) fresh.wrappedKeys[idx] = record; else fresh.wrappedKeys.push(record);     }     await fresh.save();     io.to(String(room._id)).emit('room-keys-updated', { roomId: String(room._id) });     res.json({ ok: true, keyId });   } catch (e) { console.error(e); res.status(500).json({ error: 'Could not share room key' }); } }); app.post('/api/rooms/:id/keys/request', auth, limiter(10, 60000), async (req, res) => {   try {     if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Room not found' });     const room = await Room.findById(req.params.id);     if (!room || !isMember(room, req.user.id)) return res.status(403).json({ error: 'Join this room first' });     io.to(String(room._id)).emit('room-key-request', { roomId: String(room._id) });     res.json({ ok: true });   } catch (e) { console.error(e); res.status(500).json({ error: 'Could not request room key' }); } }); app.patch('/api/messages/:id', auth, limiter(30, 60000), async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Message not found' });
    const { encrypted } = req.body || {};
    if (!validEncrypted(encrypted)) return res.status(400).json({ error: 'Messages must be end-to-end encrypted' });
    const existing = await Message.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Message not found' });
    if (String(existing.sender) !== String(req.user.id)) return res.status(403).json({ error: 'You can only edit your own messages' });
    if (existing.attachment?.fileId) return res.status(400).json({ error: 'Attachments cannot be edited' });
    const room = await Room.findById(existing.room);
    if (room?.e2eeKeyId && encrypted.keyId !== room.e2eeKeyId) return res.status(400).json({ error: 'E2EE key mismatch' });
    const cutoff = new Date(Date.now() - 5 * 60 * 1000);
    const updated = await Message.findOneAndUpdate({ _id: existing._id, sender: req.user.id, createdAt: { $gte: cutoff } }, { $set: { content: '', encrypted: { v: 1, alg: 'AES-GCM', keyId: encrypted.keyId, iv: encrypted.iv, ciphertext: encrypted.ciphertext }, editedAt: new Date() } }, { new: true });
    if (!updated) return res.status(403).json({ error: 'Messages can only be edited within 5 minutes of sending' });
    io.to(String(updated.room)).emit('message-edited', updated);
    res.json(updated);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not edit message' }); }
});
app.delete('/api/messages/:id', auth, limiter(30, 60000), async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Message not found' });
    const existing = await Message.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Message not found' });
    if (String(existing.sender) !== String(req.user.id)) return res.status(403).json({ error: 'You can only unsend your own messages' });
    await deleteGridFile(existing.attachment?.fileId);
    await Message.deleteOne({ _id: existing._id, sender: req.user.id });
    io.to(String(existing.room)).emit('message-deleted', { messageId: String(existing._id), roomId: String(existing.room) });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not unsend message' }); }
});
registerStickerRoutes(app, { auth, limiter }); registerUploadRoutes(app, { auth, Room, Message, isMember, cleanText, validEncrypted, emitToRoom: (roomId, msg) => io.to(String(roomId)).emit('new-message', msg) });
function securityLog(event, details = {}) { console.warn(JSON.stringify({ ts: new Date().toISOString(), event, ...details })); } const socketHits = new Map(); function socketRate(userId, kind, max, windowMs) { const key = `${userId}:${kind}`; const now = Date.now(); const hits = (socketHits.get(key) || []).filter((t) => now - t < windowMs); if (hits.length >= max) { securityLog('socket_rate_limited', { userId: String(userId), kind }); return false; } hits.push(now); socketHits.set(key, hits); return true; } const refreshTokenSchema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true }, tokenHash: { type: String, unique: true, index: true }, expiresAt: { type: Date, index: { expires: 0 } } }, { timestamps: true }); const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema); const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex'); async function issueRefresh(user) { const raw = crypto.randomBytes(48).toString('base64url'); await RefreshToken.create({ userId: user._id, tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000) }); return raw; } app.post('/api/auth/refresh', authLimiter, async (req, res) => { try { const raw = req.body?.refreshToken; if (!isStr(raw, 20, 200)) return res.status(401).json({ error: 'Invalid refresh token' }); const record = await RefreshToken.findOneAndDelete({ tokenHash: hashToken(raw) }); if (!record || record.expiresAt < new Date()) { securityLog('refresh_rejected', {}); return res.status(401).json({ error: 'Invalid refresh token' }); } const user = await User.findById(record.userId); if (!user) return res.status(401).json({ error: 'Invalid refresh token' }); res.json({ token: signToken(user), refreshToken: await issueRefresh(user), user: publicUser(user) }); } catch (e) { console.error(e); res.status(500).json({ error: 'Could not refresh session' }); } }); app.post('/api/auth/logout', auth, async (req, res) => { try { if (isStr(req.body?.refreshToken, 20, 200)) await RefreshToken.deleteOne({ tokenHash: hashToken(req.body.refreshToken), userId: req.user.id }); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ error: 'Could not log out' }); } }); const passwordResetSchema = new mongoose.Schema({ email: { type: String, unique: true, index: true }, otpHash: String, expiresAt: Date, attempts: { type: Number, default: 0 }, lastSentAt: Date }, { timestamps: true }); const PasswordReset = mongoose.model('PasswordReset', passwordResetSchema); app.post('/api/auth/forgot-password', otpLimiter, verifyTurnstile, async (req, res) => { const email = String(req.body?.email || '').trim().toLowerCase(); securityLog('password_reset_requested', { email }); try { const user = EMAIL_RE.test(email) ? await User.findOne({ email }) : null; if (user && emailConfigured) { const existing = await PasswordReset.findOne({ email }); if (!existing?.lastSentAt || Date.now() - existing.lastSentAt.getTime() > 60000) { const otp = String(crypto.randomInt(100000, 1000000)); await PasswordReset.findOneAndUpdate({ email }, { otpHash: await bcrypt.hash(otp, 10), expiresAt: new Date(Date.now() + 10 * 60 * 1000), attempts: 0, lastSentAt: new Date() }, { upsert: true }); await sendOtpEmail(email, user.username, otp); } } } catch (e) { console.error(e); } res.json({ ok: true, message: 'If that email exists, a reset code has been sent.' }); }); app.post('/api/auth/reset-password', authLimiter, verifyTurnstile, async (req, res) => { try { const email = String(req.body?.email || '').trim().toLowerCase(); const { code, password } = req.body || {}; if (!EMAIL_RE.test(email) || !isStr(code, 6, 6) || !validPassword(password)) return res.status(400).json({ error: 'Invalid reset details' }); const record = await PasswordReset.findOne({ email }); if (!record || record.expiresAt < new Date() || record.attempts >= 5) { securityLog('password_reset_rejected', { email }); return res.status(400).json({ error: 'Invalid or expired reset code' }); } if (!(await bcrypt.compare(code, record.otpHash))) { record.attempts += 1; await record.save(); securityLog('password_reset_bad_code', { email }); return res.status(400).json({ error: 'Invalid or expired reset code' }); } const user = await User.findOne({ email }); if (!user) return res.status(400).json({ error: 'Invalid or expired reset code' }); user.password = await bcrypt.hash(password, 12); if (!user.authProviders?.includes('password')) user.authProviders = [...(user.authProviders || []), 'password']; await user.save(); await PasswordReset.deleteOne({ email }); await RefreshToken.deleteMany({ userId: user._id }); securityLog('password_reset_completed', { userId: String(user._id) }); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ error: 'Could not reset password' }); } }); const keyBackupSchema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, index: true }, blob: { type: Object, required: true } }, { timestamps: true }); const KeyBackup = mongoose.model('KeyBackup', keyBackupSchema); const validBackupBlob = (b) => b && b.v === 1 && isStr(b.salt, 8, 80) && isStr(b.iv, 8, 40) && isStr(b.ciphertext, 20, 100000) && /^[A-Za-z0-9_-]+$/.test(b.salt) && /^[A-Za-z0-9_-]+$/.test(b.iv) && /^[A-Za-z0-9_-]+$/.test(b.ciphertext); app.put('/api/users/me/key-backup', auth, limiter(20, 60000), async (req, res) => { try { const blob = req.body?.blob; if (!validBackupBlob(blob)) return res.status(400).json({ error: 'Invalid key backup' }); await KeyBackup.findOneAndUpdate({ userId: req.user.id }, { blob: { v: 1, salt: blob.salt, iv: blob.iv, ciphertext: blob.ciphertext } }, { upsert: true }); securityLog('key_backup_saved', { userId: String(req.user.id) }); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save key backup' }); } }); app.get('/api/users/me/key-backup', auth, limiter(20, 60000), async (req, res) => { try { const record = await KeyBackup.findOne({ userId: req.user.id }); res.json({ blob: record?.blob || null }); } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load key backup' }); } }); app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => { if (err.message === 'Origin not allowed by CORS') return res.status(403).json({ error: err.message }); if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' }); console.error(err); res.status(500).json({ error: 'Server error' }); });
io.use((socket, next) => { try { const decoded = jwt.verify(socket.handshake.auth?.token || '', JWT_SECRET); socket.userId = decoded.id; socket.username = decoded.username; next(); } catch { next(new Error('Authentication error')); } });
io.on('connection', (socket) => { socket.join('user:' + socket.userId);
  if (!socketRate(socket.userId, 'connect', 30, 60000)) { socket.disconnect(true); return; }
  socket.on('join-room', async (roomId) => { if (!socketRate(socket.userId, 'join', 30, 60000)) return socket.emit('room-error', { error: 'Too many requests' });
    try {
      if (!isObjectId(roomId)) return socket.emit('room-error', { error: 'Room not found' });
      const room = await Room.findById(roomId);
      if (!room || !isMember(room, socket.userId)) return socket.emit('room-error', { error: 'Join this room first', code: 'ROOM_PASSWORD_REQUIRED', roomId });
      socket.join(roomId); socket.currentRoom = roomId;
      socket.emit('room-messages', await Message.find({ room: roomId }).sort({ createdAt: 1 }).limit(100));
      socket.to(roomId).emit('user-joined', { username: socket.username });       socket.to(roomId).emit('room-key-request', { roomId });
    } catch (e) { console.error(e); socket.emit('room-error', { error: 'Could not join room' }); }
  });
  socket.on('leave-room', (roomId) => { if (typeof roomId === 'string') { socket.to(roomId).emit('user-left', { userId: socket.userId, username: socket.username, roomId }); socket.leave(roomId); if (socket.currentRoom === roomId) socket.currentRoom = null; } }); socket.on('disconnect', () => { if (socket.currentRoom) socket.to(socket.currentRoom).emit('user-left', { userId: socket.userId, username: socket.username, roomId: socket.currentRoom }); });
  socket.on('send-message', async (data) => {
    try {
      let { roomId, content, encrypted } = data || {}; roomId = roomId || socket.currentRoom;
      if (!isObjectId(roomId) || content || !validEncrypted(encrypted)) return socket.emit('room-error', { error: 'Messages must be end-to-end encrypted' });
      if (!socketRate(socket.userId, 'message', 20, 60000)) return socket.emit('room-error', { error: 'You are sending messages too quickly.' });
      
      const room = await Room.findById(roomId);
      if (!room || !isMember(room, socket.userId) || !socket.rooms.has(roomId)) return socket.emit('room-error', { error: 'Join this room first', code: 'ROOM_PASSWORD_REQUIRED', roomId });
      if (!room.e2eeKeyId || encrypted.keyId !== room.e2eeKeyId) return socket.emit('room-error', { error: 'E2EE key mismatch' });       
      const message = await Message.create({ room: roomId, sender: socket.userId, senderName: socket.username, content: '', encrypted: { v: 1, alg: 'AES-GCM', keyId: encrypted.keyId, iv: encrypted.iv, ciphertext: encrypted.ciphertext } });
      io.to(roomId).emit('new-message', message);
    } catch (e) { console.error(e); socket.emit('room-error', { error: 'Could not send message' }); }
  });
  socket.on('typing', (data) => { if (!socketRate(socket.userId, 'typing', 60, 60000)) return; const roomId = data?.roomId || socket.currentRoom; if (typeof roomId === 'string' && socket.rooms.has(roomId)) socket.to(roomId).emit('user-typing', { userId: socket.userId, username: socket.username, isTyping: true, roomId }); });
  socket.on('stop-typing', (data) => { const roomId = data?.roomId || socket.currentRoom; if (typeof roomId === 'string' && socket.rooms.has(roomId)) socket.to(roomId).emit('user-typing', { userId: socket.userId, username: socket.username, isTyping: false, roomId }); });
});
const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => console.log(`Server running on port ${PORT}`));
