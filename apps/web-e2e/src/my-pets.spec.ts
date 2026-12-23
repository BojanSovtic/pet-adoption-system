import { expect, test } from '@playwright/test';

import { createPet, makeUser, registerUser, uniqueId } from './support/api';
import { E2E_API_URL } from './support/config';

test('an owner adds a pet from the account menu and manages it on My pets', async ({
  page,
  request,
}) => {
  // Someone else's pet, which must never show on this user's page.
  await registerUser(request, makeUser('Other'));
  const otherPet = await createPet(request, { name: `Other ${uniqueId()}` });

  await registerUser(page.request, makeUser('Owner'));
  await page.goto('/pets');
  const menuButton = page.getByRole('button', { name: /Account menu/ });
  const menu = page.getByRole('navigation', { name: 'Account menu' });

  // Empty state first.
  await menuButton.click();
  await menu.getByRole('link', { name: 'My pets' }).click();
  await expect(page).toHaveURL(/\/my-pets$/);
  await expect(page.getByText("You haven't added any pets yet")).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');

  // "Add a pet" from the menu opens the existing form, which lands on the pet.
  const name = `Pickle ${uniqueId()}`;
  await menuButton.click();
  await menu.getByRole('link', { name: 'Add a pet' }).click();
  await expect(page).toHaveURL(/\/pets\/new$/);
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Age (years)').fill('2');
  await page.getByLabel('Description').fill('Loves naps in the sun.');
  await page.getByLabel('Country').selectOption({ label: 'Serbia' });
  await page.getByLabel('Town, village or neighbourhood').fill('Pančevo');
  await page.getByLabel('Pickup').check();
  await page.getByRole('button', { name: 'Create pet' }).click();
  await expect(
    page.getByRole('heading', { name, exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByText('Pančevo', { exact: true })).toBeVisible();

  // My pets lists only this user's pet, and deleting it keeps the user there.
  await menuButton.click();
  await menu.getByRole('link', { name: 'My pets' }).click();
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  await expect(
    page.getByRole('link', { name: otherPet.name, exact: true }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page.getByText(`${name} was deleted.`)).toBeVisible();
  await expect(page).toHaveURL(/\/my-pets$/);
  await expect(page.getByText("You haven't added any pets yet")).toBeVisible();
});

test('My pets requires sign-in, in the app and in the API', async ({
  page,
}) => {
  await page.goto('/my-pets');
  await expect(page).toHaveURL(/\/login$/);

  const response = await page.request.get(`${E2E_API_URL}/pets/mine`);
  expect(response.status()).toBe(401);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('an owner searches, filters and sorts My pets; an adopted pet is read-only', async ({
    page,
    request,
  }) => {
    const applicant = makeUser('Applicant');
    await registerUser(request, applicant);
    await registerUser(page.request, makeUser('Owner'));

    const tag = uniqueId();
    const names = [`Biscuit ${tag}`, `Pepper ${tag}`, `Bean ${tag}`];
    const [, pepper] = await Promise.all(
      names.map((name) => createPet(page.request, { name })),
    );

    // Pepper is adopted through the real workflow.
    const application = await request.post(
      `${E2E_API_URL}/pets/${pepper._id}/applications`,
      { data: { message: 'We have a big garden and time for walks.' } },
    );
    expect(application.status()).toBe(201);
    const accept = await page.request.post(
      `${E2E_API_URL}/applications/${(await application.json())._id}/accept`,
    );
    expect(accept.status()).toBe(200);

    await page.goto('/my-pets');
    const results = page.getByRole('list').filter({ hasText: tag });
    // Card links only, not the "Edit: <name>" links.
    const petLinks = results.getByRole('link', {
      name: new RegExp(`^\\w+ ${tag}$`),
    });
    await expect(petLinks).toHaveCount(3);

    // Search: case-insensitive, part of the name.
    await page.getByRole('searchbox').fill('PEP');
    await expect(page).toHaveURL(/\/my-pets\?search=PEP$/);
    await expect(petLinks).toHaveCount(1);
    await expect(petLinks).toHaveText(pepper.name);

    // Search and status combine; nothing matches, and clearing restores all.
    await page
      .getByRole('combobox', { name: 'Filter by status' })
      .selectOption('available');
    await expect(
      page.getByText('None of your pets match your search and filters.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(/\/my-pets$/);
    await expect(page.getByRole('searchbox')).toHaveValue('');
    await expect(petLinks).toHaveCount(3);

    // Sorting by name, then only adopted pets.
    await page.getByRole('combobox', { name: 'Sort by' }).selectOption('name');
    await expect(petLinks).toHaveText([...names].sort());
    await page
      .getByRole('combobox', { name: 'Filter by status' })
      .selectOption('adopted');
    await expect(page).toHaveURL(/\/my-pets\?status=adopted&sort=name$/);
    await expect(petLinks).toHaveText([pepper.name]);

    // The adopted pet can't be edited or deleted, and the page says why.
    const adoptedHint = page.getByText(
      "Adopted: an application was accepted, so this listing can't be edited or deleted.",
    );
    const edit = page.getByRole('button', {
      name: new RegExp(`^Edit\\W*${pepper.name}$`),
    });
    await expect(edit).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Delete' })).toBeDisabled();
    await expect(adoptedHint).toBeVisible();

    // The pet page applies the same rule; the filters survive coming back.
    await petLinks.first().click();
    await expect(
      page.getByRole('heading', { name: pepper.name, level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit pet' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Delete' })).toBeDisabled();
    await expect(adoptedHint).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/my-pets\?status=adopted&sort=name$/);
    await expect(petLinks).toHaveText([pepper.name]);

    // A direct link to the edit page shows no form, and the API refuses too.
    await page.goto(`/pets/${pepper._id}/edit`);
    await expect(
      page.getByText(
        "Adopted pets can't be edited: the listing stays as the applicants saw it.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Save changes' }),
    ).toHaveCount(0);
    const update = await page.request.put(`${E2E_API_URL}/pets/${pepper._id}`, {
      data: {
        name: 'Renamed',
        species: 'dog',
        age: 3,
        description: 'Changed after the adoption.',
        location: { country: 'RS', locality: 'Beograd' },
        handover: ['meet'],
      },
    });
    expect(update.status()).toBe(409);
    expect(await update.json()).toEqual({ code: 'PET_ADOPTED' });
  });
});
