import { useIsMutating, useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

import { ApiError } from '../../../lib/api-client';
import { getErrorMessage } from '../../../lib/get-error-message';
import { resendVerificationEmail } from '../api/email-verification';

const MUTATION_KEY = ['auth', 'resend-verification-email'] as const;

const hasCode = (error: unknown, code: string): boolean =>
  error instanceof ApiError && error.code === code;

/**
 * A button that emails the signed-in user a new confirmation link, with the
 * outcome below it. Several can be on a page (the notice and a form error),
 * so all of them are disabled while one is sending.
 */
const ResendVerificationEmail = () => {
  const { t } = useTranslation('auth');
  const isSending = useIsMutating({ mutationKey: MUTATION_KEY }) > 0;

  const mutation = useMutation({
    mutationKey: MUTATION_KEY,
    meta: { skipGlobalErrorToast: true },
    mutationFn: resendVerificationEmail,
    onError: (error) => {
      // Confirmed meanwhile (another tab or device). The query client
      // refreshes the user, which removes this button, so a toast says why.
      if (hasCode(error, 'EMAIL_ALREADY_VERIFIED')) {
        toast.success(getErrorMessage(error));
      }
    },
  });

  let errorMessage: string | null = null;

  if (mutation.error && !hasCode(mutation.error, 'EMAIL_ALREADY_VERIFIED')) {
    // The general rate-limit text says "a few minutes", but the daily limit
    // can take longer.
    errorMessage = hasCode(mutation.error, 'RATE_LIMITED')
      ? t('verification.resend.rateLimited')
      : getErrorMessage(mutation.error, t('verification.resend.error'));
  }

  return (
    <div className="space-y-2">
      <Button
        // Also used inside forms.
        type="button"
        variant="outline"
        size="sm"
        disabled={isSending}
        onClick={() => mutation.mutate()}
      >
        {mutation.isPending
          ? t('verification.resend.sending')
          : t('verification.resend.button')}
      </Button>

      {/* Always present, so screen readers announce the text when it appears. */}
      <p role="status" className="text-sm">
        {mutation.isSuccess ? t('verification.resend.sent') : null}
      </p>

      {errorMessage && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}
    </div>
  );
};

export { ResendVerificationEmail };
