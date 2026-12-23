import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { grantAdmin } from './support/admin';
import {
  confirmEmail,
  createPet,
  currentUserId,
  makeUser,
  registerUnverifiedUser,
  registerUser,
  uniqueId,
  type TestUser,
} from './support/api';
import { E2E_API_URL } from './support/config';

// Reports from both sides: members file them in the report dialog, admins
// decide them on /admin/reports. Every test makes its own users, so the
// rows are found by unique names and emails; other tests' reports may be in
// the same queue. API rules are covered in detail by the API specs.

/** Opens the report dialog from the "Report member" / "Report listing" button. */
const openReportDialog = async (
  page: Page,
  action: 'Report member' | 'Report listing',
): Promise<Locator> => {
  await page.getByRole('button', { name: action }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();

  return dialog;
};

const fillReport = async (
  dialog: Locator,
  reason: string,
  details?: string,
): Promise<void> => {
  await dialog.getByLabel('Reason').selectOption({ label: reason });
  if (details) {
    await dialog.getByRole('textbox', { name: /^Details/ }).fill(details);
  }
};

/** The admin queue's row for a report, found by a unique text in it. */
const reportRow = (page: Page, text: string): Locator =>
  page.getByRole('listitem').filter({ hasText: text });

/** The row's type and status badges. */
const badges = (row: Locator): Locator => row.locator('[data-slot="badge"]');

const showStatus = async (page: Page, status: string): Promise<void> => {
  await page.getByLabel('Filter by status').selectOption({ label: status });
};

/** Deciding a report changes nothing else: the member can still post. */
const expectNotSuspended = async (
  request: APIRequestContext,
): Promise<void> => {
  const response = await request.post(`${E2E_API_URL}/pets`, {
    data: {
      name: `Still here ${uniqueId()}`,
      species: 'cat',
      age: 2,
      description: 'Posted after the report was decided.',
      location: { country: 'RS', locality: 'Beograd' },
      handover: ['meet'],
    },
  });

  expect(response.status(), 'member can still post').toBe(201);
};

const person = (user: TestUser): string => `${user.name} (${user.email})`;

test('a member reports another member, and an admin resolves the report', async ({
  page,
  browser,
}) => {
  // Three registrations with production Argon2 parameters, an admin:grant
  // run and two browsers.
  test.slow();

  const admin = makeUser('Admin');
  await registerUser(page.request, admin);
  grantAdmin(admin.email);

  const reportedContext = await browser.newContext();
  const reported = makeUser('Reported');
  await registerUser(reportedContext.request, reported);
  const reportedId = await currentUserId(reportedContext.request);

  const reporterContext = await browser.newContext();
  const reporterPage = await reporterContext.newPage();
  const reporter = makeUser('Reporter');
  await registerUser(reporterPage.request, reporter);

  // The member reports the profile.
  await reporterPage.goto(`/users/${reportedId}`);
  await expect(
    reporterPage.getByRole('heading', { level: 1, name: reported.name }),
  ).toBeVisible();
  let dialog = await openReportDialog(reporterPage, 'Report member');
  await expect(
    dialog.getByRole('heading', { name: `Report ${reported.name}` }),
  ).toBeVisible();
  await fillReport(dialog, 'Spam', 'Sends the same message to everyone.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(
    reporterPage.getByText('Report sent. An administrator will review it.'),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // A second report while the first is open is refused, and the dialog
  // keeps what was typed.
  dialog = await openReportDialog(reporterPage, 'Report member');
  await fillReport(dialog, 'Scam or fraud', 'Asked me for money.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    "You have already reported this, and an admin hasn't reviewed it yet.",
  );
  await expect(dialog.getByRole('textbox', { name: /^Details/ })).toHaveValue(
    'Asked me for money.',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Nobody is offered a report of their own profile, and the API refuses it.
  const reporterId = await currentUserId(reporterPage.request);
  await reporterPage.goto(`/users/${reporterId}`);
  await expect(
    reporterPage.getByRole('heading', { level: 1, name: reporter.name }),
  ).toBeVisible();
  await expect(
    reporterPage.getByRole('button', { name: 'Report member' }),
  ).toHaveCount(0);
  const selfReport = await reporterPage.request.post(
    `${E2E_API_URL}/users/${reporterId}/reports`,
    { data: { reason: 'spam' } },
  );
  expect(selfReport.status()).toBe(409);
  expect(await selfReport.json()).toEqual({ code: 'CANNOT_REPORT_SELF' });
  await reporterContext.close();

  // The admin finds it in the open queue, from the admin navigation.
  await page.goto('/admin');
  const sections = page.getByRole('navigation', {
    name: 'Administration sections',
  });
  await sections.getByRole('link', { name: 'Reports' }).click();
  await expect(page).toHaveURL(/\/admin\/reports$/);
  await expect(sections.getByRole('link', { name: 'Reports' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  const row = reportRow(page, reporter.email);
  await expect(row).toHaveCount(1);
  await expect(badges(row)).toHaveText(['Member', 'Open']);
  await expect(row.getByText('Spam', { exact: true })).toBeVisible();
  await expect(row.getByRole('link', { name: person(reported) })).toBeVisible();
  await expect(row.getByRole('link', { name: person(reporter) })).toBeVisible();
  await expect(
    row.getByText('Sends the same message to everyone.'),
  ).toBeVisible();

  await row
    .getByRole('button', {
      name: `Resolve: report about ${reported.name} (Spam)`,
    })
    .click();
  dialog = page.getByRole('alertdialog');
  await dialog
    .getByLabel('Internal note (optional, only administrators see it)')
    .fill('Warned the member by email.');
  await dialog.getByRole('button', { name: 'Yes, resolve' }).click();
  await expect(page.getByText('The report is resolved.')).toBeVisible();
  await expect(row).toHaveCount(0);
  // The row left with its buttons; focus stays on the page (the updated
  // count, or the status filter when the queue is empty), not the body.
  await expect(page.locator('p:focus, select:focus')).toHaveCount(1);

  // Closed reports show the decision and offer no actions.
  await showStatus(page, 'Resolved');
  await expect(page).toHaveURL(/status=resolved/);
  await expect(row).toHaveCount(1);
  await expect(badges(row)).toHaveText(['Member', 'Resolved']);
  await expect(row.getByText('Resolved by')).toBeVisible();
  await expect(row.getByRole('link', { name: person(admin) })).toBeVisible();
  await expect(row.getByText('Warned the member by email.')).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);

  // Resolving changed nothing else: the reported member isn't suspended.
  await expectNotSuspended(reportedContext.request);
  await reportedContext.close();

  // The decision is in the audit log, without the note.
  await sections.getByRole('link', { name: 'Audit log' }).click();
  await expect(
    page.getByText(
      `${admin.name} resolved a report concerning ${reported.name}`,
    ),
  ).toBeVisible();
  await expect(page.getByText('Warned the member by email.')).toHaveCount(0);
});

test('a member reports a listing, and an admin dismisses the report', async ({
  page,
  browser,
}) => {
  // Three registrations with production Argon2 parameters, an admin:grant
  // run and two browsers.
  test.slow();

  const admin = makeUser('Admin');
  await registerUser(page.request, admin);
  grantAdmin(admin.email);

  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  const owner = makeUser('Owner');
  await registerUser(ownerPage.request, owner);
  const pet = await createPet(ownerPage.request, {
    name: `Patch ${uniqueId()}`,
  });

  const reporterContext = await browser.newContext();
  const reporterPage = await reporterContext.newPage();
  const reporter = makeUser('Reporter');
  await registerUser(reporterPage.request, reporter);

  // "Other" needs details; the form says so before anything is sent.
  await reporterPage.goto(`/pets/${pet._id}`);
  const dialog = await openReportDialog(reporterPage, 'Report listing');
  await expect(
    dialog.getByRole('heading', {
      name: `Report the listing for ${pet.name}`,
    }),
  ).toBeVisible();
  await fillReport(dialog, 'Other');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(
    dialog.getByText('Describe the problem when you choose "Other".'),
  ).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Details' })).toBeFocused();

  await fillReport(
    dialog,
    'Animal welfare concern',
    'The photos show a very small cage.',
  );
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(
    reporterPage.getByText('Report sent. An administrator will review it.'),
  ).toBeVisible();
  await reporterContext.close();

  // The owner isn't offered a report of their own listing.
  await ownerPage.goto(`/pets/${pet._id}`);
  await expect(
    ownerPage.getByRole('heading', { level: 1, name: pet.name }),
  ).toBeVisible();
  await expect(
    ownerPage.getByRole('button', { name: 'Report listing' }),
  ).toHaveCount(0);
  const selfReport = await ownerPage.request.post(
    `${E2E_API_URL}/pets/${pet._id}/reports`,
    { data: { reason: 'spam' } },
  );
  expect(selfReport.status()).toBe(409);
  expect(await selfReport.json()).toEqual({ code: 'CANNOT_REPORT_SELF' });

  // The admin sees the listing and its owner, filtered to listings.
  await page.goto('/admin/reports');
  await page.getByLabel('Filter by type').selectOption({ label: 'Listings' });
  await expect(page).toHaveURL(/targetType=pet/);
  const row = reportRow(page, reporter.email);
  await expect(row).toHaveCount(1);
  await expect(badges(row)).toHaveText(['Listing', 'Open']);
  await expect(
    row.getByText('Animal welfare concern', { exact: true }),
  ).toBeVisible();
  await expect(row.getByRole('link', { name: pet.name })).toHaveAttribute(
    'href',
    `/pets/${pet._id}`,
  );
  await expect(row.getByRole('link', { name: person(owner) })).toBeVisible();

  await row
    .getByRole('button', {
      name: `Dismiss: report about ${pet.name} (Animal welfare concern)`,
    })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Yes, dismiss' })
    .click();
  await expect(page.getByText('The report is dismissed.')).toBeVisible();
  await expect(row).toHaveCount(0);

  await showStatus(page, 'Dismissed');
  await expect(row).toHaveCount(1);
  await expect(badges(row)).toHaveText(['Listing', 'Dismissed']);
  await expect(row.getByText('Dismissed by')).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);

  // Dismissing changed nothing else: the listing is still public and its
  // owner isn't suspended.
  const anonymous = await browser.newContext();
  const visitorView = await anonymous.request.get(
    `${E2E_API_URL}/pets/${pet._id}`,
  );
  expect(visitorView.status()).toBe(200);
  await anonymous.close();
  await expectNotSuspended(ownerPage.request);
  await ownerContext.close();
});

test('a report about an admin can be decided only by another admin', async ({
  page,
  browser,
}) => {
  // Three registrations with production Argon2 parameters, two admin:grant
  // runs and two browsers.
  test.slow();

  const admin = makeUser('Admin');
  await registerUser(page.request, admin);
  grantAdmin(admin.email);
  const adminId = await currentUserId(page.request);

  const colleagueContext = await browser.newContext();
  const colleaguePage = await colleagueContext.newPage();
  const colleague = makeUser('Colleague');
  await registerUser(colleaguePage.request, colleague);
  grantAdmin(colleague.email);

  // A member reports the admin (the dialog itself is covered above).
  const memberContext = await browser.newContext();
  const member = makeUser('Member');
  await registerUser(memberContext.request, member);
  const report = await memberContext.request.post(
    `${E2E_API_URL}/users/${adminId}/reports`,
    { data: { reason: 'inappropriate', comment: 'Rude in messages.' } },
  );
  expect(report.status()).toBe(201);
  await memberContext.close();

  // The admin sees the report about themselves, but can't decide it.
  await page.goto('/admin/reports');
  const row = reportRow(page, member.email);
  await expect(row.getByRole('link', { name: person(admin) })).toBeVisible();
  await expect(
    row.getByText(
      'This report is about you or your listing, so another administrator has to decide it.',
    ),
  ).toBeVisible();
  await row
    .getByRole('button', {
      name: `Dismiss: report about ${admin.name} (Inappropriate content)`,
    })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Yes, dismiss' })
    .click();
  await expect(
    page.getByText(
      "You can't decide a report about yourself or your own listing. Another administrator has to.",
    ),
  ).toBeVisible();
  await page.reload();
  await expect(badges(row)).toHaveText(['Member', 'Open']);

  // Another admin can.
  await colleaguePage.goto('/admin/reports');
  const colleagueRow = reportRow(colleaguePage, member.email);
  await expect(
    colleagueRow.getByText('This report is about you', { exact: false }),
  ).toHaveCount(0);
  await colleagueRow
    .getByRole('button', {
      name: `Resolve: report about ${admin.name} (Inappropriate content)`,
    })
    .click();
  await colleaguePage
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Yes, resolve' })
    .click();
  await expect(
    colleaguePage.getByText('The report is resolved.'),
  ).toBeVisible();
  await colleagueContext.close();

  // The reported admin sees the decision, with no actions left.
  await page.goto('/admin/reports?status=resolved');
  await expect(
    row.getByRole('link', { name: person(colleague) }),
  ).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('an unverified member is asked to confirm their email before reporting', async ({
  page,
  browser,
}) => {
  // Two registrations with production Argon2 parameters and two browsers.
  test.slow();

  const ownerContext = await browser.newContext();
  await registerUser(ownerContext.request, makeUser('Owner'));
  const pet = await createPet(ownerContext.request, {
    name: `Pebble ${uniqueId()}`,
  });
  await ownerContext.close();

  const member = makeUser('Unverified');
  await registerUnverifiedUser(page.request, member);

  await page.goto(`/pets/${pet._id}`);
  const dialog = await openReportDialog(page, 'Report listing');
  await fillReport(dialog, 'Misleading information', 'Wrong age, I think.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Confirm your email address first: open the link we emailed you, or request a new one.',
  );

  // A new link from inside the dialog, which keeps what was typed.
  await dialog.getByRole('button', { name: 'Send a new link' }).click();
  await expect(
    dialog.getByText('We sent you a new link. Earlier links no longer work.'),
  ).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: /^Details/ })).toHaveValue(
    'Wrong age, I think.',
  );

  // Once the address is confirmed (with the new link), the same report goes
  // through.
  await confirmEmail(page.request, member.email);
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(
    page.getByText('Report sent. An administrator will review it.'),
  ).toBeVisible();
});
