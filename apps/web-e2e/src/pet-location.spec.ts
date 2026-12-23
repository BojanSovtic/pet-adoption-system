import { expect, test } from '@playwright/test';

import { makeUser, registerUser, uniqueId } from './support/api';

test('an owner lists a pet in a locality of their own with several handover options, then changes them', async ({
  page,
}) => {
  await registerUser(page.request, makeUser('Owner'));
  const name = `Lark ${uniqueId()}`;
  const locality = page.getByLabel('Town, village or neighbourhood');
  const addressWarning = page.getByText(
    'This may contain a street address or house number.',
  );
  const fact = (label: string) =>
    page.locator('dt', { hasText: label }).locator('+ dd');

  await page.goto('/pets/new');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Age (years)').fill('4');
  await page.getByLabel('Description').fill('Quiet and gentle.');

  // Nothing is chosen for the owner.
  await expect(page.getByLabel('Country')).toHaveValue('');
  for (const option of ['Pickup', 'Meet nearby', 'Delivery']) {
    await expect(page.getByLabel(option)).not.toBeChecked();
  }

  await page.getByLabel('Country').selectOption({ label: 'Serbia' });
  // A street address gets a warning (never a block); a village does not.
  await locality.fill('Glavna ulica 5');
  await expect(addressWarning).toBeVisible();
  await locality.fill('Kovilj, Novi Sad');
  await expect(addressWarning).toBeHidden();
  await expect(
    page.getByText(
      'The adopter collects the pet in Kovilj, Novi Sad, at a safe meeting place you agree on.',
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Agree on the time and a public meeting place in messages. Never share a home address.',
    ),
  ).toBeVisible();

  await page.getByLabel('Pickup').check();
  await page.getByLabel('Delivery').check();
  await page.getByRole('button', { name: 'Create pet' }).click();

  await expect(
    page.getByRole('heading', { name, exact: true, level: 1 }),
  ).toBeVisible();
  await expect(fact('Place')).toHaveText('Kovilj, Novi Sad');
  await expect(fact('Country')).toHaveText('Serbia');
  await expect(fact('Handover')).toHaveText('Pickup, Delivery');
  await expect(
    page.getByText(
      'Agree on the time and a public meeting place in messages. Never share a home address.',
    ),
  ).toBeVisible();

  // The list card shows the place and that the owner can bring the pet.
  await page.goto(`/pets?search=${encodeURIComponent(name)}`);
  const card = page.locator('[data-slot="card"]', { hasText: name });
  await expect(
    card.getByText('Location: Kovilj, Novi Sad, Serbia'),
  ).toBeVisible();
  await expect(card.getByText('Can bring to you')).toBeVisible();

  // Editing loads the saved choices and replaces them.
  await card.getByRole('link', { name }).click();
  await page.getByRole('link', { name: 'Edit pet' }).click();
  await expect(locality).toHaveValue('Kovilj, Novi Sad');
  await expect(page.getByLabel('Delivery')).toBeChecked();

  await page.getByLabel('Country').selectOption({ label: 'Kosovo' });
  await locality.fill('Prizren');
  await page.getByLabel('Delivery').uncheck();
  await page.getByLabel('Meet nearby').check();
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByText('Pet updated successfully.')).toBeVisible();
  await expect(fact('Place')).toHaveText('Prizren');
  await expect(fact('Country')).toHaveText('Kosovo');
  await expect(fact('Handover')).toHaveText('Pickup, Meet nearby');

  await page.goto(`/pets?search=${encodeURIComponent(name)}`);
  await expect(card.getByText('Can bring to you')).toBeHidden();
});

test('the pet form asks for a country, a locality and a handover option', async ({
  page,
}) => {
  await registerUser(page.request, makeUser('Owner'));
  await page.goto('/pets/new');

  await page.getByLabel('Name', { exact: true }).fill('Rex');
  await page.getByLabel('Age (years)').fill('2');
  await page.getByLabel('Description').fill('Calm.');
  await page.getByRole('button', { name: 'Create pet' }).click();

  await expect(
    page.getByText('Choose the country where the pet is.'),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Enter the town, village or neighbourhood where the pet is.',
    ),
  ).toBeVisible();
  await expect(
    page.getByText('Choose at least one handover option.'),
  ).toBeVisible();
  await expect(page.getByLabel('Country')).toBeFocused();
  await expect(page).toHaveURL(/\/pets\/new$/);
});
