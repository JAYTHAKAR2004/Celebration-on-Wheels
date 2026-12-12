import type { NextFunction, Request, Response } from 'express';
import { successResponse } from '../../utils/response';
import * as usersService from './users.service';

export async function getMeController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await usersService.getUserProfile(req.user!.userId);
    res.status(200).json(successResponse({ user }));
  } catch (err) {
    next(err);
  }
}

export async function updateMeController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await usersService.updateUserProfile(req.user!.userId, req.body);
    res.status(200).json(successResponse({ user }));
  } catch (err) {
    next(err);
  }
}

export async function listAddressesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const addresses = await usersService.listUserAddresses(req.user!.userId);
    res.status(200).json(successResponse({ addresses }));
  } catch (err) {
    next(err);
  }
}

export async function createAddressController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const address = await usersService.createUserAddress(req.user!.userId, req.body);
    res.status(201).json(successResponse({ address }));
  } catch (err) {
    next(err);
  }
}

export async function updateAddressController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const address = await usersService.updateUserAddress(
      req.user!.userId,
      req.params.id,
      req.body
    );
    res.status(200).json(successResponse({ address }));
  } catch (err) {
    next(err);
  }
}

export async function deleteAddressController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await usersService.deleteUserAddress(req.user!.userId, req.params.id);
    res.status(200).json(successResponse({ deleted: true }));
  } catch (err) {
    next(err);
  }
}
