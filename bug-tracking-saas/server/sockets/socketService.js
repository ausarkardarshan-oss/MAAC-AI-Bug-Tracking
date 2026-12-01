let io = null;

const initSocket = (server) => {
  const { Server } = require('socket.io');
  const jwt = require('jsonwebtoken');
  const logger = require('../utils/logger');

  io = new Server(server, {
    cors: {
      origin: (origin, callback) => callback(null, true),
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Authentication middleware for sockets
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.split(' ')[1];
      if (!token) return next(new Error('Authentication required'));

      const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
      socket.userId = decoded.userId;
      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    logger.info(`Socket connected: ${socket.id} user: ${socket.userId}`);

    // Join personal room
    socket.join(`user:${socket.userId}`);

    // Join org rooms
    // Only active members may join an organization room (tenant isolation for real-time events)
    socket.on('join:org', async (orgId) => {
      try {
        if (!/^[a-f0-9]{24}$/i.test(String(orgId))) return;
        const Membership = require('../models/Membership');
        const User = require('../models/User');
        const [member, user] = await Promise.all([
          Membership.exists({ organization: orgId, user: socket.userId, status: 'active' }),
          User.findById(socket.userId).select('role').lean(),
        ]);
        if (!member && user?.role !== 'super_admin') return;
        socket.join(`org:${orgId}`);
        logger.debug(`Socket ${socket.id} joined org:${orgId}`);
      } catch { /* ignore */ }
    });

    // Join issue room for real-time updates
    socket.on('join:issue', (issueId) => {
      socket.join(`issue:${issueId}`);
    });

    socket.on('leave:issue', (issueId) => {
      socket.leave(`issue:${issueId}`);
    });

    socket.on('disconnect', () => {
      logger.info(`Socket disconnected: ${socket.id}`);
    });
  });

  return io;
};

const getIO = () => io;

const emitToOrg = (orgId, event, data) => {
  if (io) io.to(`org:${orgId}`).emit(event, data);
};

const emitToUser = (userId, event, data) => {
  if (io) io.to(`user:${userId}`).emit(event, data);
};

const emitToIssue = (issueId, event, data) => {
  if (io) io.to(`issue:${issueId}`).emit(event, data);
};

module.exports = { initSocket, getIO, emitToOrg, emitToUser, emitToIssue };

