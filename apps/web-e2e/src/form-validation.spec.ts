import { expect, test } from '@playwright/test';

import { makeUser, registerUser } from './support/api';

// A phone-sized screen, where the pet form is much taller than the viewport.
test.use({ viewport: { width: 375, height: 667 } });

test('a failed submit of the long pet form focuses and shows the first invalid field', async ({
  page,
}) => {
  await registerUser(page.request, makeUser('Owner'));
  await page.goto('/pets/new');

  const name = page.getByLabel('Name', { exact: true });
  // Name stays empty; the other required fields are valid.
  await page.getByLabel('Age (years)').fill('3');
  await page.getByLabel('Description').fill('Calm and friendly.');
  await page.getByLabel('Country').selectOption({ label: 'Serbia' });
  await page.getByLabel('Town, village or neighbourhood').fill('Niš');
  await page.getByLabel('Meet nearby').check();

  const submit = page.getByRole('button', { name: 'Create pet' });
  await submit.scrollIntoViewIfNeeded();
  await expect(name).not.toBeInViewport();

  await submit.click();

  await expect(page.getByText('Name is required.')).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveURL(/\/pets\/new$/);
});

test('leaving a field checks it, and leaves untouched fields clean', async ({
  page,
}) => {
  await page.goto('/login');
  const email = page.getByLabel('Email');

  await expect(page.getByText('Email is required.')).toBeHidden();
  await email.focus();
  await page.keyboard.press('Tab');

  await expect(page.getByText('Email is required.')).toBeVisible();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Password is required.')).toBeHidden();
});

test('clicking submit straight from an invalid field still submits', async ({
  page,
}) => {
  await page.goto('/login');
  const email = page.getByLabel('Email');

  // Pressing the button blurs the email field, whose new error moves the
  // button down; the click must not be lost. "Password is required." comes
  // only from the submit.
  await email.fill('milo');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  await expect(page.getByText('Password is required.')).toBeVisible();
  await expect(email).toBeFocused();
});
