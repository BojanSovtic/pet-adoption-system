import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  PET_IMAGE_MAX_COUNT,
  type Pet,
  type PetImageType,
} from '@pet-adoption/models';

/**
 * Demo photo files, which seed-demo uploads. Only the seed reads the folder;
 * the API itself never does.
 *
 * Naming rule, in apps/api/src/scripts/demo/demo-images/:
 *   <pet>.<ext>    the pet's first (main) photo, e.g. max.jpg
 *   <pet>-N.<ext>  further photos, N = 2..5, e.g. max-2.webp
 * <pet> is the pet's name in lowercase letters only, and the whole name must
 * match: "maxi-2.jpg" belongs to Maxi, never to Max.
 */
export const DEMO_IMAGE_DIR = path.resolve(
  'apps/api/src/scripts/demo/demo-images',
);

/** Extensions in order of precedence when one photo exists in several. */
const DEMO_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
type DemoImageExtension = (typeof DEMO_IMAGE_EXTENSIONS)[number];

const TYPE_BY_EXTENSION: Record<DemoImageExtension, PetImageType> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const NAME_PATTERN = /^([a-z]+)(?:-([2-5]))?\.(jpg|jpeg|png|webp)$/;

export type DemoImageName = {
  pet: string;
  /** 1 for "<pet>.<ext>", N for "<pet>-N.<ext>". */
  position: number;
  extension: DemoImageExtension;
};

/** Parses a prepared file name, or returns `null` for anything else. */
export const parseDemoImageName = (fileName: string): DemoImageName | null => {
  const match = NAME_PATTERN.exec(fileName);

  if (!match) {
    return null;
  }

  return {
    pet: match[1],
    position: match[2] ? Number(match[2]) : 1,
    extension: `.${match[3]}` as DemoImageExtension,
  };
};

export const demoImageType = (fileName: string): PetImageType =>
  TYPE_BY_EXTENSION[path.extname(fileName).toLowerCase() as DemoImageExtension];

/**
 * The prepared photos of one pet in display order (at most
 * PET_IMAGE_MAX_COUNT). If one position exists with several extensions, the
 * first in DEMO_IMAGE_EXTENSIONS wins. Returns file names, not paths.
 */
export const findDemoImages = (
  directory: string,
  petName: string,
): string[] => {
  if (!existsSync(directory)) {
    return [];
  }

  const byPosition = new Map<number, string>();
  const rank = (fileName: string) =>
    DEMO_IMAGE_EXTENSIONS.indexOf(path.extname(fileName) as DemoImageExtension);

  for (const fileName of readdirSync(directory)) {
    const parsed = parseDemoImageName(fileName);

    if (!parsed || parsed.pet !== petName.toLowerCase()) {
      continue;
    }

    const existing = byPosition.get(parsed.position);

    if (!existing || rank(fileName) < rank(existing)) {
      byPosition.set(parsed.position, fileName);
    }
  }

  return [...byPosition.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, fileName]) => fileName)
    .slice(0, PET_IMAGE_MAX_COUNT);
};

/**
 * The seed's rule for reruns: photos are added only to a pet that has none,
 * so rerunning never duplicates or replaces photos. To refresh a demo pet's
 * photos, remove them in the edit form (or reset the demo) and seed again.
 */
export const demoImagesToUpload = (
  pet: Pick<Pet, 'images'>,
  files: string[],
): string[] => (pet.images.length > 0 ? [] : files);
