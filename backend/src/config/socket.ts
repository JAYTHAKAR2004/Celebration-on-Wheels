import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { getSocketCorsOrigins, isOriginAllowed } from './env';
import { verifyAccessToken } from '../utils/jwt';
import { prisma } from './database';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  userRole?: string;
}

let io: Server | null = null;

export function initializeSocket(server: HttpServer): Server {
  const allowedOrigins = getSocketCorsOrigins();

  io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        callback(null, isOriginAllowed(origin, allowedOrigins));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  // Authentication middleware for Socket.IO
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.split(' ')[1];

      if (!token) {
        return next(new Error('Authentication required'));
      }

      const decoded = verifyAccessToken(token);
      if (!decoded) {
        return next(new Error('Invalid token'));
      }

      // Verify user exists and is active
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, role: true, isActive: true },
      });

      if (!user || !user.isActive) {
        return next(new Error('User not found or inactive'));
      }

      socket.userId = user.id;
      socket.userRole = user.role;
      next();
    } catch (error) {
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket: AuthenticatedSocket) => {
    console.log(`🔌 Client connected: ${socket.id} (User: ${socket.userId}, Role: ${socket.userRole})`);

    // Join user-specific room for targeted notifications
    socket.join(`user:${socket.userId}`);

    // Admin room for admin notifications
    if (socket.userRole === 'ADMIN') {
      socket.join('admin:notifications');
    }

    socket.on('disconnect', (reason) => {
      console.log(`🔌 Client disconnected: ${socket.id} (Reason: ${reason})`);
    });

    socket.on('error', (error) => {
      console.error(`🔌 Socket error for ${socket.id}:`, error);
    });
  });

  console.log('✅ Socket.IO initialized');
  return io;
}

export function getIO(): Server {
  if (!io) {
    throw new Error('Socket.IO not initialized. Call initializeSocket() first.');
  }
  return io;
}

export async function closeSocket(): Promise<void> {
  if (!io) return;
  const activeIo = io;
  io = null;
  await new Promise<void>((resolve) => {
    activeIo.close(() => resolve());
  });
}

// Helper functions for emitting events
export function emitToUser(userId: string, event: string, data: unknown): void {
  if (io) {
    io.to(`user:${userId}`).emit(event, data);
  }
}

export function emitToAdmin(event: string, data: unknown): void {
  if (io) {
    io.to('admin:notifications').emit(event, data);
  }
}

export function emitToAll(event: string, data: unknown): void {
  if (io) {
    io.emit(event, data);
  }
}

// Notification-specific emitters
export function emitNotificationCreated(userId: string, notification: unknown): void {
  emitToUser(userId, 'notification:created', notification);
}

export function emitNotificationRead(userId: string, notificationId: string): void {
  emitToUser(userId, 'notification:read', { notificationId });
}

export function emitNotificationDeleted(userId: string, notificationId: string): void {
  emitToUser(userId, 'notification:deleted', { notificationId });
}

export function emitAdminNotification(notification: unknown): void {
  emitToAdmin('notification:created', notification);
}

export function emitBookingStatusUpdate(
  bookingId: string,
  status: string,
  data?: Record<string, unknown>
): void {
  if (io) {
    io.to(`booking:${bookingId}`).emit('booking:status_update', {
      bookingId,
      status,
      ...(data ?? {}),
    });
  }
}

export function joinBookingRoom(socket: AuthenticatedSocket, bookingId: string): void {
  socket.join(`booking:${bookingId}`);
}

export function leaveBookingRoom(socket: AuthenticatedSocket, bookingId: string): void {
  socket.leave(`booking:${bookingId}`);
}