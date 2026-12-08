import { expect, test } from '@playwright/test';

import { createPet, makeUser, registerUser, uniqueId } from './support/api';

test('visitors can shortlist pets across pages and compare them', async ({
  page,
  request,
}) => {
  const tag = `Zed${uniqueId()}`;
  await registerUser(request, makeUser('Owner'));
  const ada = await createPet(request, { name: `${tag} Ada`, species: 'dog' });
  const bo = await createPet(request, { name: `${tag} Bo`, species: 'cat' });
  await createPet(request, { name: `${tag} Cy` });
  const tray = page.getByRole('region', { name: 'Pets to compare' });

  await page.goto(`/pets?search=${tag}`);
  await expect(tray).toHaveCount(0);

  await page
    .getByRole('button', { name: `Add to compare: ${tag} Ada` })
    .click();
  await page.getByRole('button', { name: `Add to compare: ${tag} Bo` }).click();
  await expect(tray.getByText('2 of 3 selected')).toBeVisible();

  // The shortlist survives a route change; the pet page shows the same state.
  await page
    .getByRole('link', { name: `${tag} Ada` })
    .first()
    .click();
  // Scoped to the page: the tray has a remove button with the same name.
  await expect(
    page
      .getByRole('main')
      .getByRole('button', { name: `Remove from compare: ${tag} Ada` }),
  ).toBeVisible();
  await expect(tray.getByText('2 of 3 selected')).toBeVisible();

  await tray.getByRole('link', { name: 'Compare' }).click();
  await expect(page).toHaveURL(`/compare?ids=${ada._id},${bo._id}`);
  await expect(page.getByRole('columnheader')).toHaveText([
    `${tag} Ada`,
    `${tag} Bo`,
  ]);

  await page
    .getByRole('button', { name: `Remove from compare: ${tag} Ada` })
    .click();
  await expect(page).toHaveURL(`/compare?ids=${bo._id}`);
  await expect(page.getByRole('columnheader')).toHaveText([`${tag} Bo`]);

  // The removal reached the shortlist too.
  await page.getByRole('link', { name: 'Browse pets' }).click();
  await expect(tray.getByText('1 of 3 selected')).toBeVisible();

  // A reload keeps the comparison (it is in the URL) but not the shortlist
  // (it is only in memory).
  await page.goto(`/compare?ids=${bo._id}`);
  await expect(page.getByRole('columnheader')).toHaveText([`${tag} Bo`]);
  await page.getByRole('link', { name: 'Browse pets' }).click();
  await expect(page.getByRole('heading', { name: 'Pets' })).toBeVisible();
  await expect(tray).toHaveCount(0);
});
