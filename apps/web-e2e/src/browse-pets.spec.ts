import { expect, test } from '@playwright/test';

import { createPet, makeUser, registerUser, uniqueId } from './support/api';

test('visitors can browse, search and filter pets', async ({
  page,
  request,
}) => {
  // A unique word in every name keeps this test's pets apart from pets
  // created by other tests running at the same time.
  const tag = `Zed${uniqueId()}`;
  await registerUser(request, makeUser('Owner'));
  await createPet(request, { name: `${tag} Rex`, species: 'dog' });
  await createPet(request, { name: `${tag} Luna`, species: 'cat' });
  await createPet(request, { name: `${tag} Max`, species: 'dog' });

  // Browsing is public: this page is not signed in.
  await page.goto('/pets');

  for (const name of ['Rex', 'Luna', 'Max']) {
    await expect(
      page.getByRole('heading', { name: `${tag} ${name}` }),
    ).toBeVisible();
  }

  await page.getByRole('searchbox').fill(tag.toLowerCase());

  await expect(page).toHaveURL(new RegExp(`search=${tag.toLowerCase()}`));
  await expect(page.getByText('3 pets found')).toBeVisible();

  await page.getByLabel('Filter by species').selectOption({ label: 'Cat' });

  await expect(page.getByText('1 pet found')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: `${tag} Luna` }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: `${tag} Rex` })).toHaveCount(
    0,
  );
  await expect(page.getByRole('heading', { name: `${tag} Max` })).toHaveCount(
    0,
  );
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('visitors can filter by profile facts, sort by age and remove filters', async ({
    page,
    request,
  }) => {
    const tag = `Zed${uniqueId()}`;
    const kids = { children: 'yes' };
    await registerUser(request, makeUser('Owner'));
    await createPet(request, {
      name: `${tag} Ada`,
      age: 2,
      compatibility: kids,
    });
    await createPet(request, {
      name: `${tag} Bo`,
      age: 6,
      compatibility: kids,
    });
    await createPet(request, { name: `${tag} Cy`, age: 4 });
    const petNames = page.getByRole('heading', { name: tag });

    await page.goto(`/pets?search=${tag}`);
    await expect(page.getByText('3 pets found')).toBeVisible();
    await expect(page.getByText(/^Listed /).first()).toBeVisible();

    // The extra filters are collapsed until asked for; keyboard works.
    const more = page.getByRole('button', { name: 'More filters' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await page.getByRole('checkbox', { name: 'Children' }).focus();
    await page.keyboard.press('Space');

    await expect(page.getByText('2 pets found')).toBeVisible();
    await expect(page).toHaveURL(/goodWith=children/);

    await page
      .getByLabel('Sort by')
      .selectOption({ label: 'Age: oldest first' });

    await expect(petNames).toHaveText([`${tag} Bo`, `${tag} Ada`]);
    await expect(page).toHaveURL(/sort=age-desc/);

    await page
      .getByRole('button', { name: 'Remove filter: Good with children' })
      .click();

    await expect(page.getByText('3 pets found')).toBeVisible();
    await expect(petNames).toHaveText([`${tag} Bo`, `${tag} Cy`, `${tag} Ada`]);
    // The sort survives removing a filter.
    await expect(page).toHaveURL(/sort=age-desc/);
  });

  test('visitors filter by country and a typed locality in any spelling, combined with species and sort, and go back to it', async ({
    page,
    request,
  }) => {
    const tag = `Zed${uniqueId()}`;
    const serbia = (locality: string) => ({ country: 'RS', locality });
    await registerUser(request, makeUser('Owner'));
    // Three spellings of one place: they share the locality key "cacak".
    await createPet(request, {
      name: `${tag} Ada`,
      location: serbia('Čačak'),
      age: 5,
    });
    await createPet(request, {
      name: `${tag} Bo`,
      location: serbia('čačak'),
      age: 1,
    });
    await createPet(request, {
      name: `${tag} Cy`,
      location: serbia('Cacak'),
      species: 'cat',
    });
    await createPet(request, {
      name: `${tag} Dan`,
      location: serbia('Beograd'),
    });
    await createPet(request, {
      name: `${tag} Eve`,
      location: { country: 'HR', locality: 'Zagreb' },
    });
    const petNames = page.getByRole('heading', { name: tag });
    const country = page.getByLabel('Filter by country');
    const locality = page.getByLabel('Filter by town or village');

    await page.goto(`/pets?search=${tag}`);
    await expect(page.getByText('5 pets found')).toBeVisible();
    // A locality needs a country first.
    await expect(locality).toBeDisabled();

    await country.selectOption({ label: 'Serbia' });
    await expect(page.getByText('4 pets found')).toBeVisible();
    await expect(page).toHaveURL(/country=RS/);

    // Serbian Cyrillic finds the Latin spellings, without picking a suggestion.
    await locality.fill('Чачак');
    await expect(page.getByText('3 pets found')).toBeVisible();
    await expect(page).toHaveURL(/locality=/);
    // The three spellings are suggested once, as one place.
    await expect(page.locator('datalist option')).toHaveCount(1);

    await page.getByLabel('Filter by species').selectOption({ label: 'Dog' });
    await page
      .getByLabel('Sort by')
      .selectOption({ label: 'Age: youngest first' });

    await expect(petNames).toHaveText([`${tag} Bo`, `${tag} Ada`]);
    // Each card shows the place as its owner wrote it.
    await expect(
      page.getByText('Location: čačak, Serbia', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Location: Čačak, Serbia', { exact: true }),
    ).toBeVisible();

    // Opening a pet and going back keeps the country and the typed locality.
    await page.getByRole('link', { name: `${tag} Bo` }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      `${tag} Bo`,
    );
    await page.goBack();
    await expect(country).toHaveValue('RS');
    await expect(locality).toHaveValue('Чачак');
    await expect(petNames).toHaveText([`${tag} Bo`, `${tag} Ada`]);

    // Without diacritics, the same pets.
    await locality.fill('cacak');
    await expect(page).toHaveURL(/locality=cacak/);
    await expect(petNames).toHaveText([`${tag} Bo`, `${tag} Ada`]);

    // Removing the country removes the locality too.
    await page.getByRole('button', { name: 'Remove filter: Serbia' }).click();

    await expect(country).toHaveValue('');
    await expect(locality).toHaveValue('');
    await expect(locality).toBeDisabled();
    // The dogs in every country: Ada, Bo, Dan and Eve.
    await expect(page.getByText('4 pets found')).toBeVisible();
    await expect(page).not.toHaveURL(/locality=/);
  });
});
