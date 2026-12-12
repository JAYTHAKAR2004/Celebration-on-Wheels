import { prisma } from '../../config/database';
import { ConflictError, NotFoundError } from '../../utils/errors';
import { sanitizeUser } from '../auth/auth.service';
import type {
  CreateAddressInput,
  UpdateAddressInput,
  UpdateProfileInput,
} from '../../validators/user.validator';

export async function getUserProfile(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      addresses: {
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      },
    },
  });

  if (!user) {
    throw new NotFoundError('User');
  }

  return sanitizeUser(user);
}

export async function updateUserProfile(userId: string, input: UpdateProfileInput) {
  if (input.email) {
    const existingEmail = await prisma.user.findFirst({
      where: { email: input.email.toLowerCase(), id: { not: userId } },
    });
    if (existingEmail) {
      throw new ConflictError('Email is already in use by another account');
    }
  }

  if (input.phone) {
    const existingPhone = await prisma.user.findFirst({
      where: { phone: input.phone, id: { not: userId } },
    });
    if (existingPhone) {
      throw new ConflictError('Phone number is already in use by another account');
    }
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.email !== undefined
        ? { email: input.email.trim().toLowerCase(), isVerified: false }
        : {}),
    },
  });

  return sanitizeUser(updated);
}

export async function listUserAddresses(userId: string) {
  return prisma.userAddress.findMany({
    where: { userId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });
}

export async function createUserAddress(userId: string, input: CreateAddressInput) {
  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.userAddress.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.userAddress.create({
      data: {
        userId,
        label: input.label.trim(),
        fullAddress: input.fullAddress.trim(),
        landmark: input.landmark?.trim() ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        isDefault: input.isDefault,
      },
    });
  });
}

export async function updateUserAddress(
  userId: string,
  addressId: string,
  input: UpdateAddressInput
) {
  const existing = await prisma.userAddress.findFirst({
    where: { id: addressId, userId },
  });
  if (!existing) {
    throw new NotFoundError('Address');
  }

  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.userAddress.updateMany({
        where: { userId, isDefault: true, id: { not: addressId } },
        data: { isDefault: false },
      });
    }

    return tx.userAddress.update({
      where: { id: addressId },
      data: {
        ...(input.label !== undefined ? { label: input.label.trim() } : {}),
        ...(input.fullAddress !== undefined ? { fullAddress: input.fullAddress.trim() } : {}),
        ...(input.landmark !== undefined ? { landmark: input.landmark.trim() } : {}),
        ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
        ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
      },
    });
  });
}

export async function deleteUserAddress(userId: string, addressId: string) {
  const existing = await prisma.userAddress.findFirst({
    where: { id: addressId, userId },
  });
  if (!existing) {
    throw new NotFoundError('Address');
  }

  await prisma.userAddress.delete({ where: { id: addressId } });
}
