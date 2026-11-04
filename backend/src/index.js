const express = require('express');
const cors = require('cors');
const path = require('path');
const config = require('./config/env');
const logger = require('./utils/logger');
const pool = require('./db');
const errorHandler = require('./middleware/errorHandler');

// Route Imports
const healthRoutes = require('./routes/health');
const repositoryRoutes = require('./routes/repositories');
const buildRoutes = require('./routes/builds');
const webhookRoutes = require('./routes/webhooks');
const authRoutes = require('./routes/auth');

const previewRoutes = require('./routes/previews');

const app = express();

// Security & Middleware
const allowLocalOrigin = (origin, callback) => {
  if (!origin) return callback(null, true);
  try {
    const url = new URL(origin);
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      return callback(null, true);
    }
  } catch { /* Invalid origins are rejected below. */ }
  callback(new Error('Only localhost browser origins are allowed.'));
};
app.use(cors({ origin: allowLocalOrigin }));

// Static artifact serving
app.use('/artifacts', express.static(config.ARTIFACTS_DIR || path.join(__dirname, '../public/artifacts')));

// Configure JSON parser to preserve rawBody for timing-safe HMAC signature verification
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Route Mountings
app.use(['/api/health', '/ci/api/health'], healthRoutes);
app.use(['/api/repositories', '/ci/api/repositories'], repositoryRoutes);
app.use(['/api/builds', '/ci/api/builds'], buildRoutes);
app.use(['/api/webhooks', '/ci/api/webhooks'], webhookRoutes);
app.use(['/api/auth', '/ci/api/auth'], authRoutes);
app.use(previewRoutes);

// Root redirect to ensure SPA basename matching
app.get('/', (req, res) => res.redirect('/ci/'));

// Static frontend serving for the local dashboard
const frontendDistPath = path.join(__dirname, '../../frontend/dist');
const fallbackDistPath = path.join(__dirname, '../public/dist');
const distPath = require('fs').existsSync(frontendDistPath) ? frontendDistPath : fallbackDistPath;

// Reload the current local bundle on each demo run.
const staticCacheOptions = { maxAge: 0, etag: true };

// Retire the service worker from earlier local builds. Existing registrations
// receive this update even when they still control an old dashboard tab.
app.get(['/ci/sw.js', '/sw.js'], (_req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-store').send(`
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith('magnus-') || name.startsWith('workbox-precache'))
    .map(name => caches.delete(name)));
  await self.registration.unregister();
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    if (new URL(client.url).pathname.startsWith('/ci')) await client.navigate(client.url);
  }
})()));
  `);
});

app.use('/ci', express.static(distPath, staticCacheOptions));
app.use(express.static(distPath, staticCacheOptions));

// SPA Client-side routing fallback
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  if (req.path.startsWith('/api') || req.path.startsWith('/socket.io') || req.path.startsWith('/artifacts')) {
    return next();
  }
  const indexPath = path.join(distPath, 'index.html');
  if (require('fs').existsSync(indexPath)) {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    return res.sendFile(indexPath);
  }
  next();
});

// Global Centralized Error Handler
app.use(errorHandler);

const initDB = require('./dbInit');

// Bootstrap Server & DB Check
const server = app.listen(config.PORT, config.HOST, () => {
  logger.info(`MagnusCI API Gateway active on http://localhost:${config.PORT}`);
  
  initDB()
    .then(() => {
      logger.info('PostgreSQL Database connection & schema verified.');
    })
    .catch(error => {
      logger.error('PostgreSQL Database initialization failed:', error);
    });
});

// Local worker-to-gateway log/status bridge; one gateway process.
const { Server } = require('socket.io');
const { createClient } = require('redis');

const io = new Server(server, {
  cors: { origin: allowLocalOrigin }
});

const logBridgeClient = createClient({ url: `redis://${config.REDIS_HOST}:${config.REDIS_PORT}` });
logBridgeClient.on('error', err => logger.error('Local Redis log bridge error:', err));

logBridgeClient.connect().then(() => {
  // Subscribe to the channel the worker publishes live log chunks on
  logBridgeClient.subscribe('magnus:build-log', (message) => {
    try {
      const data = JSON.parse(message);
      if (data && data.buildId) {
        io.to(`build-${data.buildId}`).emit('build-log', data);
      }
    } catch (e) {
      // Malformed message — ignore
    }
  });

  // Forward worker status updates; the UI also keeps a polling fallback.
  logBridgeClient.subscribe('magnus:build-status', (message) => {
    try {
      const data = JSON.parse(message);
      if (data && data.buildId) {
        io.to(`build-${data.buildId}`).emit('build-status', data);
        // Also broadcast globally so the build list refreshes
        io.emit('build-status', data);
      }
    } catch (e) {
      // Malformed message — ignore
    }
  });

  logger.info('✅ Redis build-log and build-status bridge subscriptions active');
}).catch(err => {
  logger.error('Failed to initialize local Redis log bridge:', err);
});

// Socket.io Room Lifecycle for Real-Time Streaming
io.on('connection', (socket) => {
  logger.info(`WebSocket client connected: ${socket.id}`);

  socket.on('join-build', (buildId) => {
    if (buildId) {
      const room = `build-${buildId}`;
      socket.join(room);
      logger.info(`Socket ${socket.id} joined room ${room}`);
    }
  });

  socket.on('leave-build', (buildId) => {
    if (buildId) {
      const room = `build-${buildId}`;
      socket.leave(room);
      logger.info(`Socket ${socket.id} left room ${room}`);
    }
  });

  socket.on('disconnect', () => {
    logger.info(`WebSocket client disconnected: ${socket.id}`);
  });
});

// Expose io instance to Express app
app.set('io', io);

// Graceful Shutdown Listener
let shuttingDown = false;
const gracefulShutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.warn(`Received ${signal}. Stopping the local gateway...`);
  const deadline = setTimeout(() => process.exit(1), 5000);
  deadline.unref();
  io.close();
  if (logBridgeClient.isOpen) logBridgeClient.destroy();
  try {
    await pool.end();
    process.exit(0);
  } catch (error) {
    logger.error('Local gateway shutdown failed:', error);
    process.exit(1);
  }
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = app;
