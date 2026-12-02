import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';

import { useCurrentUser } from '../hooks/use-current-user';
import { ResendVerificationEmail } from './resend-verification-email';

/**
 * Below the header for a signed-in user whose email address isn't confirmed:
 * what they can't do yet and how to fix it, before they fill in a form. Not
 * on the confirmation page, which explains the same.
 */
const EmailVerificationNotice = () => {
  const { t } = useTranslation('auth');
  const { pathname } = useLocation();
  const { data: currentUser } = useCurrentUser();

  // `=== false`: an API from before email confirmation sends no such field.
  if (currentUser?.emailVerified !== false || pathname === '/verify-email') {
    return null;
  }

  return (
    <section
      aria-labelledby="email-verification-title"
      className="border-b bg-warning-subtle"
    >
      <div className="page-container flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="space-y-1">
          <h2 id="email-verification-title" className="text-base">
            {t('verification.notice.title')}
          </h2>
          <p className="text-sm">{t('verification.notice.description')}</p>
        </div>
        <div className="shrink-0 sm:max-w-xs">
          <ResendVerificationEmail />
        </div>
      </div>
    </section>
  );
};

export { EmailVerificationNotice };
