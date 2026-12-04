import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
} from '@playwright/test';

import {
  applyForPet,
  createPet,
  makeUser,
  registerUser,
  uniqueId,
} from './support/api';
import { E2E_API_URL, E2E_WEB_URL } from './support/config';

const sendAboutPet = async (
  request: APIRequestContext,
  petId: string,
  body: string,
): Promise<string> => {
  const response = await request.post(
    `${E2E_API_URL}/pets/${petId}/conversations`,
    { data: { body } },
  );
  expect([200, 201], 'message the owner').toContain(response.status());
  return (await response.json())._id;
};

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error('The element is not visible.');
  }

  return box;
};

const reply = async (
  request: APIRequestContext,
  conversationId: string,
  body: string,
) => {
  const response = await request.post(
    `${E2E_API_URL}/conversations/${conversationId}/messages`,
    { data: { body } },
  );
  expect(response.status(), 'reply').toBe(201);
};

test('application notifications lead to the right page and are marked read', async ({
  browser,
  page,
}) => {
  // Two registrations (production Argon2 parameters) and two browsers.
  test.slow();

  const ownerContext = await browser.newContext({ baseURL: E2E_WEB_URL });
  const ownerPage = await ownerContext.newPage();
  const owner = makeUser('Owner');
  await registerUser(ownerPage.request, owner);
  const pet = await createPet(ownerPage.request, {
    name: `Juno ${uniqueId()}`,
  });

  const adopter = makeUser('Adopter');
  await registerUser(page.request, adopter);
  await applyForPet(page.request, pet._id, 'We have a big garden.');

  // The owner sees one unread notification; opening the panel reads nothing.
  await ownerPage.goto('/pets');
  const ownerBell = ownerPage.getByRole('button', { name: /^Notifications/ });
  await expect(ownerBell).toHaveAccessibleName('Notifications, 1 unread');
  await ownerBell.click();
  await expect(ownerBell).toHaveAccessibleName('Notifications, 1 unread');

  await ownerPage
    .getByRole('link', {
      name: `${adopter.name} applied to adopt ${pet.name}.`,
    })
    .click();
  await expect(ownerPage).toHaveURL(/\/applications$/);
  await expect(ownerBell).toHaveAccessibleName('Notifications');

  // Accepting notifies the applicant, whose notification opens the pet page
  // with the decision.
  await ownerPage.getByRole('button', { name: 'Accept' }).click();
  await ownerPage.getByRole('button', { name: 'Yes, accept' }).click();
  await expect(ownerPage.getByText('Accepted', { exact: true })).toBeVisible();

  await page.goto('/pets');
  const bell = page.getByRole('button', { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName('Notifications, 1 unread');
  await bell.click();
  await page
    .getByRole('link', {
      name: `${owner.name} accepted your application for ${pet.name}.`,
    })
    .click();
  await expect(page).toHaveURL(new RegExp(`/pets/${pet._id}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: pet.name }),
  ).toBeVisible();
  await expect(bell).toHaveAccessibleName('Notifications');

  // Still listed, now as read.
  await bell.click();
  await expect(
    page.getByRole('link', { name: /accepted your application/ }),
  ).not.toContainText('Unread');

  await ownerContext.close();
});

test('the unanswered-message limit is explained, and a reply frees it', async ({
  browser,
  page,
}) => {
  test.slow();

  const ownerContext = await browser.newContext({ baseURL: E2E_WEB_URL });
  const ownerPage = await ownerContext.newPage();
  await registerUser(ownerPage.request, makeUser('Owner'));
  const pet = await createPet(ownerPage.request, {
    name: `Pixel ${uniqueId()}`,
  });

  const adopter = makeUser('Adopter');
  await registerUser(page.request, adopter);
  // Five messages without an answer: the limit.
  const conversationId = await sendAboutPet(page.request, pet._id, 'Hello?');
  for (let index = 2; index <= 5; index += 1) {
    await sendAboutPet(page.request, pet._id, `Message ${index}`);
  }

  await page.goto(`/messages/${conversationId}`);
  const field = page.getByLabel(/^Reply to/);
  await field.fill('Are you there?');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'You have 5 messages still waiting for a reply.',
  );
  await expect(field).toHaveValue('Are you there?');

  // The owner gets one notification for the whole conversation, and answers.
  await ownerPage.goto('/pets');
  const ownerBell = ownerPage.getByRole('button', { name: /^Notifications/ });
  await expect(ownerBell).toHaveAccessibleName('Notifications, 1 unread');
  await ownerBell.click();
  await ownerPage
    .getByRole('link', {
      name: `${adopter.name} sent you a message about ${pet.name}.`,
    })
    .click();
  await expect(ownerPage).toHaveURL(new RegExp(`/messages/${conversationId}$`));
  await ownerPage.getByLabel(/^Reply to/).fill('Yes, sorry for the wait!');
  await ownerPage.getByRole('button', { name: 'Send message' }).click();
  await expect(ownerPage.getByText('Message sent.')).toBeVisible();

  // The adopter can write again.
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Message sent.')).toBeVisible();
  await expect(field).toHaveValue('');

  await ownerContext.close();
});

test('the notification panel fits a phone screen and works by touch', async ({
  browser,
  page,
}) => {
  test.slow();

  const ownerContext = await browser.newContext({ baseURL: E2E_WEB_URL });
  const ownerPage = await ownerContext.newPage();
  await registerUser(ownerPage.request, makeUser('Owner'));
  const pet = await createPet(ownerPage.request, {
    name: `A pet with a rather long name ${uniqueId()}`,
  });

  await page.setViewportSize({ width: 390, height: 800 });
  await registerUser(page.request, makeUser('Adopter'));
  const conversationId = await sendAboutPet(page.request, pet._id, 'Hi!');
  await reply(ownerPage.request, conversationId, 'Hello, how can I help?');

  await page.goto('/pets');
  const bell = page.getByRole('button', { name: /^Notifications/ });
  const box = await boxOf(bell);
  // A comfortable touch target.
  expect(box.width).toBeGreaterThanOrEqual(40);
  expect(box.height).toBeGreaterThanOrEqual(40);

  await bell.click();
  const panel = page.getByRole('region', {
    name: 'Notifications',
    exact: true,
  });
  await expect(panel).toBeVisible();
  const rect = await boxOf(panel);
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(390);
  expect(
    await page.evaluate<number>(
      'document.documentElement.scrollWidth - document.documentElement.clientWidth',
    ),
  ).toBeLessThanOrEqual(0);

  // Escape closes it and returns focus to the bell.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(bell).toBeFocused();

  await bell.click();
  await panel.getByRole('link', { name: /sent you a message about/ }).click();
  await expect(page).toHaveURL(new RegExp(`/messages/${conversationId}$`));
  await expect(panel).toBeHidden();

  await ownerContext.close();
});
