import { Router } from 'express';

import { requireAuth, requireVerifiedEmail } from '../auth/require-auth';
import { validateBody } from '../../core/middleware/validate';
import { asyncHandler } from '../../core/middleware/async-handler';
import {
  localitySearchRateLimit,
  otherWriteRateLimit,
  petCreateRateLimit,
  photoUploadRateLimit,
} from '../../core/middleware/rate-limit';
import { createPetSchema, updatePetSchema } from './pet.schema';
import { parsePetImagesUpload, parsePetImageUpload } from './pet-image';
import {
  addPetImagesController,
  createPetController,
  deletePetController,
  deletePetImageByIdController,
  setMainPetImageController,
  deletePetImageController,
  getLocalitySuggestionsController,
  getMyPetsController,
  getPetByIdController,
  getPetCountriesController,
  getPetsController,
  requirePetImageCapacity,
  requirePetOwner,
  updatePetController,
  uploadPetImageController,
} from './pet.controller';

export const petRouter: Router = Router();

// Browsing is public.
petRouter.get('/', asyncHandler(getPetsController));
// The fixed paths below come before '/:id', which would read them as an id.
// The signed-in user's own pets.
petRouter.get('/mine', requireAuth, asyncHandler(getMyPetsController));
// Public filter helpers: countries with listings, and locality suggestions.
petRouter.get('/countries', asyncHandler(getPetCountriesController));
petRouter.get(
  '/localities',
  localitySearchRateLimit,
  asyncHandler(getLocalitySuggestionsController),
);
petRouter.get('/:id', asyncHandler(getPetByIdController));

// Changes require a signed-in user (checked before validation, so anonymous
// requests get 401 regardless of the body), then pass the per-user rate
// limits (429 RATE_LIMITED, see middleware/rate-limit.ts); ownership is
// checked in the service queries. Only a new listing needs a confirmed email
// address: owners can always manage the listings they have.
petRouter.post(
  '/',
  requireAuth,
  petCreateRateLimit,
  requireVerifiedEmail,
  validateBody(createPetSchema),
  asyncHandler(createPetController),
);

petRouter.put(
  '/:id',
  requireAuth,
  otherWriteRateLimit,
  validateBody(updatePetSchema),
  asyncHandler(updatePetController),
);

petRouter.delete(
  '/:id',
  requireAuth,
  otherWriteRateLimit,
  asyncHandler(deletePetController),
);

// Single photo (kept for existing clients): PUT replaces all photos with one
// file in the field "image"; DELETE removes all photos. Sign-in, the upload
// rate limit and ownership are checked before the upload is read, so refused
// requests are never buffered or decoded.
petRouter.put(
  '/:id/image',
  requireAuth,
  photoUploadRateLimit,
  asyncHandler(requirePetOwner),
  parsePetImageUpload,
  asyncHandler(uploadPetImageController),
);

petRouter.delete(
  '/:id/image',
  requireAuth,
  otherWriteRateLimit,
  asyncHandler(deletePetImageController),
);

// Photo gallery: POST adds 1-5 files in the field "images" (at most 5 photos
// per pet); DELETE removes one photo by id; POST .../main moves one photo to
// the front, which makes it the main photo.
petRouter.post(
  '/:id/images',
  requireAuth,
  photoUploadRateLimit,
  asyncHandler(requirePetOwner),
  asyncHandler(requirePetImageCapacity),
  parsePetImagesUpload,
  asyncHandler(addPetImagesController),
);

petRouter.delete(
  '/:id/images/:imageId',
  requireAuth,
  otherWriteRateLimit,
  asyncHandler(deletePetImageByIdController),
);

petRouter.post(
  '/:id/images/:imageId/main',
  requireAuth,
  otherWriteRateLimit,
  asyncHandler(setMainPetImageController),
);
