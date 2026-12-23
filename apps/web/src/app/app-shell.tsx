import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PawPrint } from 'lucide-react';

import { EmailVerificationNotice } from '../features/auth/components/email-verification-notice';
import { UserMenu } from '../features/auth/components/user-menu';
import { NotificationMenu } from '../features/notifications/components/notification-menu';
import { PetShortlistTray } from '../features/pets/components/pet-shortlist-tray';
import { AppFooter } from './app-footer';
import { LanguageSelect } from './language-select';

type AppShellProps = {
  children: ReactNode;
};

const AppShell = ({ children }: AppShellProps) => {
  const { t } = useTranslation('common');

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only rounded-md bg-card px-4 py-2 font-semibold shadow-raised focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50"
      >
        {t('skipToContent')}
      </a>

      <header className="border-b bg-card">
        {/*
         * `relative`: the account menu opens below this row on small screens.
         * The logo's flex basis is 0, so the row wraps only when the title's
         * longest word no longer fits beside the controls; until then the
         * title wraps instead (Serbian is much longer than English). If the
         * controls do wrap, `ml-auto` keeps them on the right.
         */}
        <div className="page-container relative flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 py-3 sm:gap-x-6">
          <div className="flex flex-1 basis-0">
            <Link
              to="/pets"
              className="flex items-center gap-2 rounded-md text-lg font-bold leading-tight tracking-tight"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <PawPrint aria-hidden="true" className="size-5" />
              </span>
              <span>{t('appTitle')}</span>
            </Link>
          </div>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            <NotificationMenu />
            <UserMenu />
            <LanguageSelect />
          </div>
        </div>
      </header>

      <EmailVerificationNotice />

      <main
        id="main-content"
        tabIndex={-1}
        className="page-container flex-1 py-8 outline-none sm:py-10"
      >
        {children}
      </main>

      {/* After <main> in the flow: sticky while scrolling, but it never
          covers the end of the page or the footer. */}
      <PetShortlistTray />

      <AppFooter />
    </div>
  );
};

export { AppShell };
