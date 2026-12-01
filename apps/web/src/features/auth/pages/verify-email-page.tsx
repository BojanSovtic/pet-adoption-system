import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CircleCheck, Link2, MailCheck, TriangleAlert } from 'lucide-react';

import { StateMessage } from '@/components/state-message';
import { Button } from '@/components/ui/button';

import { ApiError } from '../../../lib/api-client';
import { getErrorMessage } from '../../../lib/get-error-message';
import { confirmEmail } from '../api/email-verification';
import { currentUserQueryKey } from '../api/get-current-user';
import { ResendVerificationEmail } from '../components/resend-verification-email';
import { useCurrentUser } from '../hooks/use-current-user';

/** The token in `#token=…`, or `null`. */
const readToken = (hash: string): string | null =>
  new URLSearchParams(hash.replace(/^#/, '')).get('token') || null;

// The API's answers for a link that will never work (again).
const DEAD_LINK_CODES = [
  'VERIFICATION_TOKEN_INVALID',
  'VERIFICATION_TOKEN_EXPIRED',
];

/** What to do now: depends on who is signed in here, if anyone. */
const NextStep = () => {
  const { t } = useTranslation('auth');
  const { data: currentUser, isPending } = useCurrentUser();

  if (isPending) {
    return null;
  }

  if (!currentUser) {
    return (
      <Button asChild>
        <Link to="/login" state={{ from: '/verify-email' }}>
          {t('login.link')}
        </Link>
      </Button>
    );
  }

  return currentUser.emailVerified === false ? (
    <ResendVerificationEmail />
  ) : (
    <Button asChild>
      <Link to="/pets">{t('verification.page.continue')}</Link>
    </Button>
  );
};

/**
 * The page the emailed link opens (`/verify-email#token=…`). Confirming takes
 * a click: mail scanners open links, and one that runs scripts must not be
 * able to confirm an address for its owner. So nothing is sent on load, and
 * nothing can be sent twice by a re-render or Strict Mode either.
 */
const VerifyEmailPage = () => {
  const { t } = useTranslation('auth');
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();

  // Only in this component's memory: never in storage, and (below) not left
  // in the address bar.
  const [token, setToken] = useState(() => readToken(hash));

  const mutation = useMutation({
    meta: { skipGlobalErrorToast: true },
    mutationFn: (value: string) => confirmEmail({ token: value }),
    // Whoever is signed in here may be the confirmed user; also after an
    // error, because a used link often means "already confirmed".
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
    },
  });
  const { reset } = mutation;

  useEffect(() => {
    const newToken = readToken(hash);

    if (!newToken) {
      return;
    }

    // Already set on the first render; changes when another link is opened
    // while this page is shown.
    setToken(newToken);
    reset();
    navigate({ pathname, search }, { replace: true });
  }, [hash, navigate, pathname, reset, search]);

  const isDeadLink =
    mutation.error instanceof ApiError &&
    DEAD_LINK_CODES.includes(mutation.error.code);
  const needsNewLink = isDeadLink || !token;

  let content: ReactNode;

  if (mutation.isSuccess) {
    content = (
      <StateMessage
        icon={CircleCheck}
        title={t('verification.page.successTitle')}
        description={t('verification.page.successDescription')}
        action={
          <Button asChild>
            <Link to={currentUser ? '/pets' : '/login'}>
              {currentUser ? t('verification.page.continue') : t('login.link')}
            </Link>
          </Button>
        }
      />
    );
  } else if (needsNewLink && currentUser?.emailVerified) {
    content = (
      <StateMessage
        icon={CircleCheck}
        title={t('verification.page.alreadyTitle')}
        description={t('verification.page.alreadyDescription')}
        action={<NextStep />}
      />
    );
  } else if (isDeadLink) {
    content = (
      <StateMessage
        tone="error"
        icon={TriangleAlert}
        title={getErrorMessage(mutation.error)}
        description={
          currentUser
            ? t('verification.page.requestNew')
            : t('verification.page.signInForNew')
        }
        action={<NextStep />}
      />
    );
  } else if (!token) {
    content = (
      <StateMessage
        icon={Link2}
        title={t('verification.page.missingTitle')}
        description={
          currentUser
            ? t('verification.page.missingDescription')
            : t('verification.page.missingSignedOut')
        }
        action={<NextStep />}
      />
    );
  } else {
    content = (
      <StateMessage
        icon={MailCheck}
        title={t('verification.page.confirmTitle')}
        description={t('verification.page.confirmDescription')}
        action={
          <div className="space-y-3">
            <Button
              disabled={mutation.isPending}
              onClick={() => mutation.mutate(token)}
            >
              {mutation.isPending
                ? t('verification.page.confirming')
                : t('verification.page.confirm')}
            </Button>
            {/* The link may still work: the button tries again. */}
            {mutation.error && (
              <p role="alert" className="text-sm text-destructive">
                {getErrorMessage(mutation.error, t('verification.page.error'))}
              </p>
            )}
          </div>
        }
      />
    );
  }

  return (
    <section className="mx-auto w-full max-w-xl space-y-8">
      <h1 className="text-3xl font-semibold tracking-tight">
        {t('verification.page.title')}
      </h1>
      <div aria-live="polite">{content}</div>
    </section>
  );
};

export { VerifyEmailPage };
