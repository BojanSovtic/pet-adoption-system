import { ApiError } from '../../../lib/api-client';
import { getErrorMessage } from '../../../lib/get-error-message';
import { ResendVerificationEmail } from './resend-verification-email';

type FormApiErrorProps = {
  error: Error | null;
  /** For errors without a translated code. */
  fallback: string;
};

/**
 * The API error of a form whose action needs a confirmed email address. When
 * that is what's missing, it offers a new link right there, so the user
 * doesn't have to leave the form and lose what they typed.
 */
const FormApiError = ({ error, fallback }: FormApiErrorProps) => {
  if (!error) {
    return null;
  }

  return (
    <div className="space-y-3">
      <p role="alert" className="text-sm text-destructive">
        {getErrorMessage(error, fallback)}
      </p>
      {error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED' && (
        <ResendVerificationEmail />
      )}
    </div>
  );
};

export { FormApiError };
