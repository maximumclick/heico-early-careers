// HEICO Early Careers server: receives questionnaire submissions and serves the Admin site.
// Run: ADMIN_PASSWORD="choose-a-long-password" ALLOWED_ORIGIN="https://careers.yourdomain.com" node server.js
const express = require('express');
const multer = require('multer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SECURE_COOKIE = process.env.INSECURE_COOKIE ? '' : '; Secure';

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('Set ADMIN_PASSWORD to a password of at least 12 characters.');
  process.exit(1);
}

fs.mkdirSync(path.join(DATA_DIR, 'resumes'), { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'early-careers.db'));
db.exec(`CREATE TABLE IF NOT EXISTS submissions(
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, linkedin TEXT,
  query TEXT, answers TEXT, match_name TEXT, also_match TEXT,
  resume_file TEXT, resume_name TEXT)`);

const SESSION_SECRET = crypto.randomBytes(32);
const sessions = new Map(); // token -> expiry
function newSession() {
  const t = crypto.randomBytes(32).toString('hex');
  sessions.set(t, Date.now() + 8 * 3600 * 1000);
  return t;
}
function getCookie(req, n) {
  const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(n + '='));
  return m ? m.slice(n.length + 1) : '';
}
function requireAdmin(req, res, next) {
  const t = getCookie(req, 'admin');
  const exp = sessions.get(t);
  if (!exp || exp < Date.now()) { sessions.delete(t); return res.status(401).json({ error: 'Sign in required.' }); }
  next();
}
function safeEqual(a, b) {
  const ha = crypto.createHmac('sha256', SESSION_SECRET).update(a).digest();
  const hb = crypto.createHmac('sha256', SESSION_SECRET).update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Simple in-memory rate limiter: max hits per window per IP
function limiter(max, windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const k = req.ip, now = Date.now();
    const arr = (hits.get(k) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    arr.push(now); hits.set(k, arr); next();
  };
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});

// CORS for the public questionnaire page only
app.use('/api/submissions', (req, res, next) => {
  if (ALLOWED_ORIGIN && req.headers.origin === ALLOWED_ORIGIN) {
    res.set('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20 }
});
const MAGIC = {
  '.pdf': b => b.slice(0, 5).toString() === '%PDF-',
  '.docx': b => b[0] === 0x50 && b[1] === 0x4b,
  '.doc': b => b[0] === 0xd0 && b[1] === 0xcf
};

app.post('/api/submissions', limiter(10, 3600 * 1000), upload.single('resume'), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 100);
  const email = String(b.email || '').trim().slice(0, 150);
  const phone = String(b.phone || '').trim().slice(0, 30);
  const linkedin = String(b.linkedin || '').trim().slice(0, 200);
  const q = String(b.query || '').trim().slice(0, 400);
  const digits = phone.replace(/\D/g, '');
  if (!name) return res.status(400).json({ error: 'Name is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
  if (digits.length < 10 || digits.length > 15) return res.status(400).json({ error: 'A valid phone number is required.' });
  if (linkedin && !/^https:\/\/([a-z]{2,3}\.)?linkedin\.com\//i.test(linkedin)) return res.status(400).json({ error: 'Invalid LinkedIn link.' });
  if (b.consent !== 'true') return res.status(400).json({ error: 'Consent is required.' });
  let answers = '[]';
  try { answers = JSON.stringify(JSON.parse(String(b.answers || '[]')).slice(0, 10)); } catch { return res.status(400).json({ error: 'Invalid answers.' }); }

  const id = crypto.randomUUID();
  let resumeFile = null, resumeName = null;
  if (req.file) {
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!MAGIC[ext] || !MAGIC[ext](req.file.buffer)) return res.status(400).json({ error: 'Resume must be a PDF, DOC or DOCX file.' });
    resumeFile = id + ext;
    resumeName = path.basename(req.file.originalname).replace(/[^\w.\- ]/g, '_').slice(0, 100);
    fs.writeFileSync(path.join(DATA_DIR, 'resumes', resumeFile), req.file.buffer);
  }
  db.prepare(`INSERT INTO submissions(id,created_at,name,email,phone,linkedin,query,answers,match_name,also_match,resume_file,resume_name)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, new Date().toISOString(), name, email, phone, linkedin, q, answers,
    String(b.match || '').slice(0, 100), String(b.alsoMatch || '').slice(0, 100), resumeFile, resumeName);
  res.status(201).json({ ok: true });
});

// ---- Admin ----
app.post('/api/admin/login', limiter(8, 15 * 60 * 1000), express.json({ limit: '2kb' }), (req, res) => {
  const pw = String((req.body && req.body.password) || '');
  if (!safeEqual(pw, ADMIN_PASSWORD)) return res.status(401).json({ error: 'Incorrect password.' });
  res.set('Set-Cookie', `admin=${newSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${SECURE_COOKIE}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  sessions.delete(getCookie(req, 'admin'));
  res.set('Set-Cookie', `admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${SECURE_COOKIE}`);
  res.json({ ok: true });
});
app.get('/api/admin/submissions', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM submissions ORDER BY created_at DESC').all().map(r => ({
    id: r.id, createdAt: r.created_at, name: r.name, email: r.email, phone: r.phone, linkedin: r.linkedin,
    query: r.query, answers: JSON.parse(r.answers || '[]'), match: r.match_name, alsoMatch: r.also_match,
    resumeName: r.resume_name, hasResume: !!r.resume_file
  }));
  res.json(rows);
});
app.get('/api/admin/submissions/:id/resume', requireAdmin, (req, res) => {
  const r = db.prepare('SELECT resume_file, resume_name FROM submissions WHERE id=?').get(req.params.id);
  if (!r || !r.resume_file) return res.sendStatus(404);
  res.download(path.join(DATA_DIR, 'resumes', r.resume_file), r.resume_name || r.resume_file);
});
app.delete('/api/admin/submissions/:id', requireAdmin, (req, res) => {
  const r = db.prepare('SELECT resume_file FROM submissions WHERE id=?').get(req.params.id);
  if (!r) return res.sendStatus(404);
  if (r.resume_file) fs.rmSync(path.join(DATA_DIR, 'resumes', r.resume_file), { force: true });
  db.prepare('DELETE FROM submissions WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.use('/admin', express.static(path.join(__dirname, 'admin'), { index: 'index.html' }));
app.get('/', (req, res) => res.redirect('/admin/'));

app.listen(PORT, () => console.log('HEICO Early Careers server on port ' + PORT));
