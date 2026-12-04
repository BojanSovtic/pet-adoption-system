import { expect, test, type Locator, type Page } from '@playwright/test';

import { makeUser, registerUser } from './support/api';

// Layout checks for the header (logo, account menu, language selector) in
// both languages: the account menu stays inside the viewport, and the
// controls keep their place when the language changes (the Serbian title is
// much longer than the English one).

const boxOf = async (locator: Locator) => {
  const rect = await locator.boundingBox();

  expect(rect).not.toBeNull();

  return rect!;
};

const expectNoHorizontalOverflow = async (page: Page) => {
  // A string: this project has no DOM types.
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );

  expect(overflow).toBeLessThanOrEqual(0);
};

test('the header and account menu fit narrow and wide screens in both languages', async ({
  page,
}) => {
  // A registration with the production Argon2 parameters, then many
  // viewport and language combinations.
  test.slow();

  await registerUser(page.request, makeUser('Toolbar'));
  await page.goto('/pets');

  const menuButton = page.getByRole('button', {
    name: /Account menu|Meni naloga/,
  });
  const menu = page.getByRole('navigation', {
    name: /Account menu|Meni naloga/,
  });
  const panel = page.locator(
    `[id="${await menuButton.getAttribute('aria-controls')}"]`,
  );
  const language = page.getByRole('combobox', { name: /Language|Jezik/ });

  for (const width of [390, 430, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });

    await language.selectOption('en');
    await expect(menuButton).toHaveAccessibleName(/^Account menu/);
    const englishButton = await boxOf(menuButton);
    await language.selectOption('sr');
    await expect(menuButton).toHaveAccessibleName(/^Meni naloga/);
    const serbianButton = await boxOf(menuButton);
    expect(serbianButton.x, `menu button at ${width}px`).toBe(englishButton.x);

    for (const lang of ['en', 'sr']) {
      await language.selectOption(lang);
      await menuButton.click();
      await expect(menu).toBeVisible();

      const rect = await boxOf(panel);
      expect(rect.x, `menu at ${width}px (${lang})`).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(width);
      await expectNoHorizontalOverflow(page);

      if (width >= 768) {
        // A dropdown under the button, right-aligned with it.
        const button = await boxOf(menuButton);
        expect(Math.round(rect.x + rect.width)).toBe(
          Math.round(button.x + button.width),
        );
      }

      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(menuButton).toBeFocused();
    }
  }
});
