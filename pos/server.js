require('dotenv').config();

const dns = require('dns');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const { HttpError, TIMEZONE } = require('./lib');
const auth = require('./auth');
const register = require('./routes/register');
const owner = require('./routes/owner');

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/pos';
const STORE_NAME = process.env.STORE_NAME || 'BonAmi POS';

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
});
app.get('/api/info', (req, res) => res.json({ storeName: STORE_NAME, timezone: TIMEZONE }));

app.use('/api', auth.loadUser);
app.use('/api/auth', auth.router);
app.use('/api/users', auth.usersRouter);
app.use('/api', register.router);
app.use('/api', owner.router);

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Photo is too large (max 5 MB).' : err.message;
    return res.status(400).json({ error: msg });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.code === 11000) return res.status(409).json({ error: 'That record already exists.' });
  if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

// Public DNS servers used when the computer's own DNS (often the home router)
// refuses the SRV lookups that "mongodb+srv://" connection strings need.
// Override with DNS_SERVERS=1.2.3.4,5.6.7.8 in .env.
const FALLBACK_DNS = (process.env.DNS_SERVERS || '8.8.8.8,1.1.1.1')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

async function connectDb() {
  if (process.env.DNS_SERVERS) dns.setServers(FALLBACK_DNS);
  try {
    await mongoose.connect(MONGODB_URI);
  } catch (err) {
    const srvLookupFailed = /querySrv|queryTxt/.test(err.message) && MONGODB_URI.startsWith('mongodb+srv://');
    if (!srvLookupFailed || process.env.DNS_SERVERS) throw err;
    console.warn(`DNS lookup for MongoDB failed (${err.message}). Retrying with public DNS ${FALLBACK_DNS.join(', ')}...`);
    dns.setServers(FALLBACK_DNS);
    await mongoose.connect(MONGODB_URI);
  }
}

async function start() {
  await connectDb();
  console.log('Connected to MongoDB');
  app.listen(PORT, () => console.log(`POS running at http://localhost:${PORT} (timezone ${TIMEZONE})`));
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start:', err.message);
    process.exit(1);
  });
}

module.exports = { app };
