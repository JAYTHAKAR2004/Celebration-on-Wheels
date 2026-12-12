import crypto from 'crypto';
import { prisma } from '../../config/database';
import { getEnvConfig } from '../../config/env';
import {
  sendPasswordResetEmail,
  sendVerificationEmail,
} from '../../services/email.service';
import {
  AuthenticationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from '../../utils/jwt';
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from '../../utils/password';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseExpiryToMs(expiry: string): number {
  const match = expiry.match(/^(\d+)([smhd])$/);
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const num = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return num * multipliers[unit];
}

export function sanitizeUser<T extends { passwordHash?: string | null; emailVerificationTokenHash?: string | null; passwordResetTokenHash?: string | null }>(
  user: T
) {
  const {
    passwordHash: _p,
    emailVerificationTokenHash: _e,
    passwordResetTokenHash: _r,
    ...safe
  } = user;
  return safe;
}

async function issueAuthTokens(user: {
  id: string;
  email: string;
  role: string;
}) {
  const config = getEnvConfig();
  const tokenId = crypto.randomUUID();

  const accessToken = generateAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  const refreshToken = generateRefreshToken({
    userId: user.id,
    tokenId,
  });

  const expiresAt = new Date(Date.now() + parseExpiryToMs(config.JWT_REFRESH_EXPIRY));

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      token: sha256(refreshToken),
      expiresAt,
    },
  });

  return { accessToken, refreshToken };
}

export async function signup(input: {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}) {
  const strength = validatePasswordStrength(input.password);
  if (!strength.valid) {
    throw new ValidationError('Password does not meet security requirements', {
      password: strength.errors,
    });
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const normalizedPhone = input.phone.trim();

  const existing = await prisma.user.findFirst({
    where: {
      OR: [{ email: normalizedEmail }, { phone: normalizedPhone }],
    },
  });
  if (existing) {
    throw new ConflictError(
      existing.email === normalizedEmail
        ? 'An account with this email already exists'
        : 'An account with this phone number already exists'
    );
  }

  const passwordHash = await hashPassword(input.password);
  const rawVerifyToken = crypto.randomBytes(32).toString('hex');

  const user = await prisma.user.create({
    data: {
      fullName: input.fullName.trim(),
      email: normalizedEmail,
      phone: normalizedPhone,
      passwordHash,
      role: 'CUSTOMER',
      isVerified: false,
      isActive: true,
      emailVerificationTokenHash: sha256(rawVerifyToken),
      emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  const emailResult = await sendVerificationEmail(
    user.email,
    user.fullName,
    rawVerifyToken
  );

  const tokens = await issueAuthTokens(user);

  return {
    user: sanitizeUser(user),
    ...tokens,
    emailVerification: emailResult,
  };
}

export async function login(input: { identifier: string; password: string }) {
  const trimmed = input.identifier.trim();
  const isEmail = trimmed.includes('@');

  const user = await prisma.user.findFirst({
    where: isEmail ? { email: trimmed.toLowerCase() } : { phone: trimmed },
  });

  if (!user) {
    throw new AuthenticationError('Invalid credentials');
  }
  if (!user.isActive) {
    throw new AuthenticationError('Your account has been deactivated');
  }

  const matches = await verifyPassword(input.password, user.passwordHash);
  if (!matches) {
    throw new AuthenticationError('Invalid credentials');
  }

  const tokens = await issueAuthTokens(user);

  return {
    user: sanitizeUser(user),
    ...tokens,
  };
}

export async function rotateRefreshToken(rawRefreshToken: string) {
  const decoded = verifyRefreshToken(rawRefreshToken);
  if (!decoded) {
    throw new AuthenticationError('Invalid or expired refresh token');
  }

  const tokenHash = sha256(rawRefreshToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { token: tokenHash },
    include: { user: true },
  });

  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    if (stored && stored.revokedAt) {
      // Possible token reuse detected: revoke all active tokens for this user
      await prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    throw new AuthenticationError('Refresh token is invalid or revoked');
  }

  if (!stored.user.isActive) {
    throw new AuthenticationError('Account is deactivated');
  }

  const newTokens = await issueAuthTokens(stored.user);

  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: {
      revokedAt: new Date(),
      replacedByToken: sha256(newTokens.refreshToken),
    },
  });

  return {
    user: sanitizeUser(stored.user),
    ...newTokens,
  };
}

export async function logout(rawRefreshToken?: string) {
  if (!rawRefreshToken) return;
  const tokenHash = sha256(rawRefreshToken);
  await prisma.refreshToken.updateMany({
    where: { token: tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function verifyEmailToken(rawToken: string) {
  const tokenHash = sha256(rawToken);
  const user = await prisma.user.findFirst({
    where: {
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpires: { gt: new Date() },
    },
  });

  if (!user) {
    throw new ValidationError('Verification token is invalid or expired');
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      isVerified: true,
      emailVerificationTokenHash: null,
      emailVerificationExpires: null,
    },
  });

  return sanitizeUser(updated);
}

export async function resendVerification(email: string) {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
  });
  if (!user || user.isVerified) {
    return { sent: false, reason: 'No pending verification for this email' };
  }

  const rawVerifyToken = crypto.randomBytes(32).toString('hex');
  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerificationTokenHash: sha256(rawVerifyToken),
      emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  return sendVerificationEmail(user.email, user.fullName, rawVerifyToken);
}

export async function forgotPassword(email: string) {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
  });
  if (!user) {
    return {
      accepted: true,
      emailDelivery: { sent: false, reason: 'If account exists, reset instructions were processed' },
    };
  }

  const rawResetToken = crypto.randomBytes(32).toString('hex');
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordResetTokenHash: sha256(rawResetToken),
      passwordResetExpires: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const emailDelivery = await sendPasswordResetEmail(
    user.email,
    user.fullName,
    rawResetToken
  );

  return {
    accepted: true,
    emailDelivery,
  };
}

export async function resetPassword(rawToken: string, newPassword: string) {
  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    throw new ValidationError('Password does not meet security requirements', {
      password: strength.errors,
    });
  }

  const tokenHash = sha256(rawToken);
  const user = await prisma.user.findFirst({
    where: {
      passwordResetTokenHash: tokenHash,
      passwordResetExpires: { gt: new Date() },
    },
  });

  if (!user) {
    throw new ValidationError('Reset token is invalid or expired');
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordResetTokenHash: null,
        passwordResetExpires: null,
      },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError('User');
  }

  const matches = await verifyPassword(currentPassword, user.passwordHash);
  if (!matches) {
    throw new AuthenticationError('Current password is incorrect');
  }

  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    throw new ValidationError('New password does not meet security requirements', {
      newPassword: strength.errors,
    });
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
}
