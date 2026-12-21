const jwt = require('jsonwebtoken');
const buildRepository = require('../repositories/buildRepository');

/**
 * Wires Redis Pub/Sub log/status fan-out and JWT-authenticated Socket.IO rooms.
 * Scopes `build-log` and `build-status` events to authorized build rooms instead of global broadcasts.
 */
function attachRealtimeBridge({ io, logBridgeClient, config, logger }) {
  if (typeof io.use === 'function') {
    io.use((socket, next) => {
      const token = socket.handshake?.auth?.token;
      if (!token) {
        return next(new Error('Authentication required'));
      }
      try {
        const decoded = jwt.verify(token, config.JWT_SECRET);
        socket.data = socket.data || {};
        socket.data.user = { id: decoded.id };
        return next();
      } catch {
        return next(new Error('Invalid or expired token'));
      }
    });
  }

  io.on('connection', (socket) => {
    logger.info(`WebSocket client connected: ${socket.id}`);
    const userId = socket.data?.user?.id;
    if (userId) {
      socket.join(`user-${userId}`);
    }

    socket.on('join-build', async (buildId) => {
      if (!buildId) return;
      if (userId) {
        try {
          const ownedBuild = await buildRepository.findByIdAndUserId(buildId, userId);
          if (!ownedBuild) {
            logger.warn(`Unauthorized join-build attempt for build ${buildId} by user ${userId}`);
            return;
          }
        } catch {
          return;
        }
      }
      const room = `build-${buildId}`;
      socket.join(room);
      logger.info(`Socket ${socket.id} joined room ${room}`);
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

  logBridgeClient.connect().then(() => {
    logBridgeClient.subscribe('magnus:build-log', (message) => {
      try {
        const data = JSON.parse(message);
        if (data && data.buildId) {
          io.to(`build-${data.buildId}`).emit('build-log', data);
        }
      } catch {}
    });

    logBridgeClient.subscribe('magnus:build-status', (message) => {
      try {
        const data = JSON.parse(message);
        if (data && data.buildId) {
          io.to(`build-${data.buildId}`).emit('build-status', data);
        }
      } catch {}
    });

    logger.info('✅ Redis build-log and build-status bridge subscriptions active');
  }).catch((err) => {
    logger.error('Failed to initialize local Redis log bridge:', err);
  });
}

module.exports = { attachRealtimeBridge };
