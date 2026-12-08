import { expect, test, type Page } from '@playwright/test';

import {
  applyForPet,
  createPet,
  makeUser,
  registerUser,
  uniqueId,
} from './support/api';
import { E2E_API_URL } from './support/config';

const currentUserId = async (page: Page): Promise<string> => {
  const response = await page.request.get(`${E2E_API_URL}/auth/me`);

  expect(response.status(), 'current user').toBe(200);

  return (await response.json())._id;
};

/**
 * Rates from the Applications page. The radio buttons are visually hidden
 * behind their stars, so a mouse user clicks the star (the radio's label)
 * and a keyboard user focuses a radio and moves with the arrow keys.
 */
const rate = async (
  page: Page,
  action: 'Rate the adopter' | 'Rate the owner',
  {
    using,
    star,
    arrowRights = 0,
    comment,
  }: {
    using: 'mouse' | 'keyboard';
    star: string;
    arrowRights?: number;
    comment: string;
  },
) => {
  await page.goto('/applications');
  await page.getByRole('button', { name: action }).click();

  const dialog = page.getByRole('alertdialog');
  await expect(
    dialog.getByText(
      "Ratings can't be changed. Don't include contact details or personal information.",
    ),
  ).toBeVisible();

  const radio = dialog.getByRole('radio', { name: star });
  if (using === 'mouse') {
    await dialog
      .locator('label')
      .filter({ has: page.getByRole('radio', { name: star }) })
      .click();
  } else {
    await radio.focus();
    await page.keyboard.press('Space');
    // Native radio buttons: arrow keys move the choice between the stars.
    for (let step = 0; step < arrowRights; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
  }
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(1);
  await dialog
    .getByRole('textbox', { name: 'Comment (optional)' })
    .fill(comment);
  await dialog.getByRole('button', { name: 'Submit rating' }).click();

  await expect(page.getByText('Your rating was saved.')).toBeVisible();
  await expect(page.getByText('You rated this adoption.')).toBeVisible();
  await expect(page.getByRole('button', { name: action })).toHaveCount(0);
};

test('both sides of an accepted adoption rate each other, and the profiles show it', async ({
  page,
  browser,
}) => {
  // Two registrations with production Argon2 parameters and several pages.
  test.slow();

  const owner = makeUser('Owner');
  await registerUser(page.request, owner);
  const pet = await createPet(page.request, { name: `Biscuit ${uniqueId()}` });

  const adopterContext = await browser.newContext();
  const adopterPage = await adopterContext.newPage();
  const adopter = makeUser('Adopter');
  await registerUser(adopterPage.request, adopter);
  await applyForPet(adopterPage.request, pet._id, 'We have a quiet home.');

  // Before acceptance, neither side can rate.
  await adopterPage.goto('/applications');
  await expect(adopterPage.getByText('Pending', { exact: true })).toBeVisible();
  await expect(
    adopterPage.getByRole('button', { name: 'Rate the owner' }),
  ).toHaveCount(0);

  // The owner accepts.
  await page.goto('/applications');
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('button', { name: 'Yes, accept' }).click();
  await expect(page.getByText('Accepted', { exact: true })).toBeVisible();

  // Each side rates the other once.
  await rate(page, 'Rate the adopter', {
    using: 'mouse',
    star: '4 stars',
    comment: 'Well prepared and asked good questions.',
  });
  await rate(adopterPage, 'Rate the owner', {
    using: 'keyboard',
    star: '4 stars',
    arrowRights: 1,
    comment: 'Honest about everything.',
  });

  // The owner's profile, as the adopter sees it.
  const ownerId = await currentUserId(page);
  await adopterPage.goto(`/users/${ownerId}`);
  await expect(
    adopterPage.getByRole('heading', { name: owner.name }),
  ).toBeVisible();
  await expect(adopterPage.getByText('5.0 out of 5')).toBeAttached();
  await expect(
    adopterPage.getByText('1 rating', { exact: true }),
  ).toBeVisible();

  const ownerRatings = adopterPage.getByRole('region', { name: 'Ratings' });
  await expect(ownerRatings.getByRole('listitem')).toHaveCount(1);
  await expect(
    ownerRatings.getByRole('link', { name: adopter.name }),
  ).toBeVisible();
  await expect(ownerRatings.getByText('as adopter')).toBeVisible();
  await expect(
    ownerRatings.getByText('Honest about everything.'),
  ).toBeVisible();
  // The rating never says which pet was adopted.
  await expect(ownerRatings.getByText(pet.name)).toHaveCount(0);

  // The adopter's profile, reached from that rating, as the owner sees it.
  const adopterId = await currentUserId(adopterPage);
  await page.goto(`/users/${adopterId}`);
  await expect(page.getByText('4.0 out of 5')).toBeAttached();
  const adopterRatings = page.getByRole('region', { name: 'Ratings' });
  await expect(adopterRatings.getByText('as owner')).toBeVisible();
  await expect(
    adopterRatings.getByText('Well prepared and asked good questions.'),
  ).toBeVisible();

  // After a reload, the rated application still offers no rating action.
  await adopterPage.goto('/applications');
  await expect(adopterPage.getByText('You rated this adoption.')).toBeVisible();
  await expect(
    adopterPage.getByRole('button', { name: 'Rate the owner' }),
  ).toHaveCount(0);

  await adopterContext.close();
});
