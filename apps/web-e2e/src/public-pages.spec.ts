import { expect, test, type Page } from '@playwright/test';

import { expectNoAccessibilityViolations } from './support/accessibility';

// The about, terms, privacy and contact pages are public: they must open by
// URL without an account and be reachable from the footer on every width.

const PAGES = [
  { path: '/about', link: 'About', title: 'About Pet Adoption' },
  { path: '/terms', link: 'Terms of use', title: 'Terms of use' },
  { path: '/privacy', link: 'Privacy notice', title: 'Privacy notice' },
  { path: '/contact', link: 'Contact', title: 'Contact and feedback' },
];

const footerNav = (page: Page) =>
  page.getByRole('contentinfo').getByRole('navigation', {
    name: 'Site information',
  });

/** Fails when the page scrolls sideways (content wider than the viewport). */
const expectNoHorizontalScroll = async (page: Page) => {
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 375, height: 740 },
]) {
  test.describe(`public information pages, ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('open by URL when signed out, and the footer links between them', async ({
      page,
    }) => {
      for (const { path, title } of PAGES) {
        await page.goto(path);
        await expect(
          page.getByRole('heading', { level: 1, name: title }),
        ).toBeVisible();
        await expectNoHorizontalScroll(page);
      }

      await page.goto('/pets');
      for (const { path, link, title } of PAGES) {
        const footerLink = footerNav(page).getByRole('link', {
          name: link,
          exact: true,
        });
        await footerLink.scrollIntoViewIfNeeded();
        await footerLink.click();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expect(
          page.getByRole('heading', { level: 1, name: title }),
        ).toBeVisible();
      }
    });
  });
}

test('the public information pages have no automatic accessibility violations @a11y', async ({
  page,
}) => {
  for (const { path, title } of PAGES) {
    await page.goto(path);
    await expect(
      page.getByRole('heading', { level: 1, name: title }),
    ).toBeVisible();
    await expectNoAccessibilityViolations(page, title);
  }
});
