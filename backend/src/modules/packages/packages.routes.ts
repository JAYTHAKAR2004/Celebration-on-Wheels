import { Router } from 'express';
import * as packagesController from './packages.controller';

export function createPackagesRouter(): Router {
  const router = Router();
  router.get('/', packagesController.getPackagesController);
  return router;
}
