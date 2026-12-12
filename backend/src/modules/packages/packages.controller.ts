import type { NextFunction, Request, Response } from 'express';
import { successResponse } from '../../utils/response';
import * as packagesService from './packages.service';

export async function getPackagesController(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const catalog = await packagesService.getCatalog();
    res.status(200).json(successResponse(catalog));
  } catch (err) {
    next(err);
  }
}
