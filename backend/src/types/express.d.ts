import type { UserRole } from '@prisma/client';

export interface AuthUserContext {
  userId: string;
  email: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserContext;
    }
  }
}
