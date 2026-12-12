import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import {
  addressIdParamSchema,
  createAddressSchema,
  updateAddressSchema,
  updateProfileSchema,
} from '../../validators/user.validator';
import * as usersController from './users.controller';

export function createUsersRouter(): Router {
  const router = Router();
  router.use(authenticate);

  router.get('/me', usersController.getMeController);
  router.patch('/me', validate(updateProfileSchema), usersController.updateMeController);

  router.get('/addresses', usersController.listAddressesController);
  router.post(
    '/addresses',
    validate(createAddressSchema),
    usersController.createAddressController
  );
  router.patch(
    '/addresses/:id',
    validate(updateAddressSchema),
    usersController.updateAddressController
  );
  router.delete(
    '/addresses/:id',
    validate(addressIdParamSchema),
    usersController.deleteAddressController
  );

  return router;
}
