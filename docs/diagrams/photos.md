# Pet photos

How photos are uploaded, replaced and deleted, and in which order files and database records change. The rules are in [requirements.md "Posting and managing pets"](../requirements.md#posting-and-managing-pets); the implementation notes in [architecture.md §1](../architecture.md#1-system-architecture) ("Photos are files, not database data").

Back to the [diagram index](README.md).

## Adding photos

- **Kind:** Implementation. The storage step differs by environment; see [Storage drivers](#storage-drivers).
- **Question:** In what order are uploaded photos checked, processed, stored and recorded, and what is cleaned up when a step fails?
- **Code:** [pet.routes.ts](../../apps/api/src/features/pets/pet.routes.ts), [pet.controller.ts](../../apps/api/src/features/pets/pet.controller.ts) (`requirePetOwner`, `requirePetImageCapacity`, `addPetImagesController`), [pet-image.ts](../../apps/api/src/features/pets/pet-image.ts) (upload parsing, `processPetImage`), [pet.service.ts](../../apps/api/src/features/pets/pet.service.ts) (`addPetImages`), [core/storage](../../apps/api/src/core/storage/index.ts)
- **Rules:** [requirements.md "Posting and managing pets"](../requirements.md#posting-and-managing-pets)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Adding photos
  accDescr: The route checks sign-in, the upload rate limit, ownership and free photo slots before reading the upload. Each file is checked by its content and re-encoded. The service writes the new files to storage first, then adds their keys to the pet in one conditional update. If the update matches nothing, the new files are deleted again.

  autonumber
  participant W as PetFormPage
  participant R as pet.routes<br/>pet.controller
  participant P as processPetImage
  participant S as pet.service
  participant F as FileStorage
  participant DB as MongoDB

  W->>R: POST /api/pets/:id/images
  Note over R: requireAuth,<br/>upload rate limit
  R->>DB: requirePetOwner: own pet, not adopted?
  alt not editable
    R-->>W: 404, 403 or 409
  else editable
    R->>DB: requirePetImageCapacity: room left?
    R->>R: parse the upload<br/>in memory
    loop each file, at most 2 at once
      R->>P: processPetImage(bytes)
      P-->>R: re-encoded image
    end
    R->>S: addPetImages(id, owner, files)
    S->>F: save each file<br/>under a new key
    Note over S,F: a failed save deletes<br/>the files already saved
    S->>DB: one conditional update:<br/>own pet, not adopted, room for all,<br/>push the keys
    alt nothing matched
      S->>F: delete the new files
      S-->>W: 409 TOO_MANY_IMAGES<br/>or the not-editable error
    else updated
      R-->>W: 200 pet with photo URLs
    end
  end
```

Errors by step:

| Step                               | Responses                                                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `requirePetOwner`                  | 404 `PET_NOT_FOUND`, 403 `NOT_PET_OWNER`, 409 `PET_ADOPTED`, in that order, so only the owner learns the reason                                 |
| `requirePetImageCapacity`, parsing | 409 `TOO_MANY_IMAGES`, 413 `IMAGE_TOO_LARGE` (over 5 MB), 400 `INVALID_IMAGE_UPLOAD` or `IMAGE_REQUIRED`; at most 5 files in the field `images` |
| `processPetImage`                  | 400 `UNSUPPORTED_IMAGE_TYPE` (not JPEG, PNG or WebP by its bytes), `IMAGE_DIMENSIONS_TOO_LARGE`, `INVALID_IMAGE`                                |

- **Checks before reading:** sign-in, the rate limit, ownership and free slots are checked before `multer` reads the body, so a refused upload isn't parsed.
- **Only re-encoded files are stored.** `processPetImage` (sharp) identifies the type by the file's bytes, refuses images over 40 megapixels or animated ones, applies the EXIF rotation, scales to at most 2000 px and drops all metadata (location included).
- **Not a transaction:** the database step is one atomic `findOneAndUpdate`. The 5-photo limit is part of that update's filter, so two simultaneous uploads can't exceed it together.
- **Files first, database second:** the database never points to a missing file. The cost: a crash between the two steps can leave an unreferenced file (a known limitation, [progress.md](../progress.md)).

## Replacing and deleting photos

These follow one rule, so they need no diagram of their own: **change the database first, then delete the files it no longer points to.**

| Request                                                                  | Database step                                                                      | Files                                           |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------- |
| `PUT /api/pets/:id/image` (replace all with one, kept for older clients) | Store the new file first, then one update replaces `images`                        | The previous files are deleted after the update |
| `DELETE /api/pets/:id/images/:imageId`                                   | One update removes that photo (404 `IMAGE_NOT_FOUND` if the pet has no such photo) | The file is deleted after the update            |
| `DELETE /api/pets/:id/image`                                             | One update removes all photos                                                      | Deleted after the update                        |
| `POST /api/pets/:id/images/:imageId/main`                                | Moves that photo to the front                                                      | None                                            |
| `DELETE /api/pets/:id`                                                   | The pet and its related data, in a transaction                                     | All its photos, after the commit                |

A failed file deletion is logged and doesn't fail the request; the database no longer references the file.

## Storage drivers

`STORAGE_DRIVER` picks the `FileStorage` implementation at startup ([core/storage](../../apps/api/src/core/storage/index.ts)). The sequence above is the same for both; only the storage step differs.

|                           | `local` (development, Docker QA, E2E)                                          | `cloudinary` (hosted demo)                                                               |
| ------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Save                      | Written as a hidden temporary file, then renamed, under `UPLOADS_DIR`          | Signed upload to Cloudinary's REST API                                                   |
| Browsers load photos from | The API at `/uploads/...`                                                      | Cloudinary's CDN                                                                         |
| Code                      | [local-file-storage.ts](../../apps/api/src/core/storage/local-file-storage.ts) | [cloudinary-file-storage.ts](../../apps/api/src/core/storage/cloudinary-file-storage.ts) |
