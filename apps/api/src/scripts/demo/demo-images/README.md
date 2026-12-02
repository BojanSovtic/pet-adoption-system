# Demo photos

The seed (`pnpm dev:seed` or `pnpm qa:seed`) gives each demo pet up to 5 photos from this folder.

## Naming rule

| File                       | Meaning                             |
| -------------------------- | ----------------------------------- |
| `max.jpg`                  | Max's first (main) photo            |
| `max-2.webp` … `max-5.png` | Max's further photos, in this order |

- **Pet names:** the pet's name in lowercase. The whole name must match: `maxi-2.jpg` belongs to Maxi, never to Max.
- **Formats:** JPEG (`.jpg`, `.jpeg`), PNG or WebP, at most 5 MB each. The server checks the actual content, as for any upload.
- **Same position, several formats:** if one position exists in more than one format, the first in this order is used: `.jpg`, `.jpeg`, `.png`, `.webp`.
- **No file, no photo:** a pet without matching files gets no photo.
- **Other names are ignored:** files that don't follow the rule are ignored by the seed.

## Sources

The photos come from Pexels. [sources.json](sources.json) lists each one's page, photographer and animal; `demo-data.spec.ts` fails if a photo has no entry or an entry has no photo. To change a photo, replace its file here and update its entry.

## Seeding and reruns

The seed uploads all of a pet's photos in one request, through the normal authenticated API (`POST /api/pets/:id/images`). It only does so for pets that have **no** photos yet, so rerunning never duplicates or replaces photos.

**To refresh a demo pet's photos:** remove its photos in the edit form (as its owner, e.g. `ana@demo.example.com`), then seed again. To refresh all of them in QA, run `pnpm qa:reset --yes` (deletes all QA data) and `pnpm qa:seed`.

## Before adding your own photos

- Use your own photos or ones you're allowed to reuse, and check the licence before committing them.
- Remove the metadata: the app stores photos as uploaded, and phone photos often contain the GPS location where they were taken.
- Keep them small (about 1200 px wide, under 300 KB).
