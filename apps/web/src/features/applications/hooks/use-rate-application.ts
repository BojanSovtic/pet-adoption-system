import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CreateRatingInput } from '@pet-adoption/models';

import { ApiError } from '../../../lib/api-client';
import { getErrorMessage } from '../../../lib/get-error-message';
import { userQueryKeys } from '../../users/api/users';
import { applicationQueryKeys, rateApplication } from '../api/applications';

/**
 * Rates the other party of an accepted application. The dialog shows errors
 * itself and keeps what was typed, so there is no global toast. Afterwards
 * the application lists (their `ratedByMe`) and the cached profiles are
 * refreshed.
 *
 * `ALREADY_RATED` (e.g. rated in another tab) is the exception: there is
 * nothing to retry, so it is a toast, and the refreshed list replaces the
 * rating action (and its dialog) with the rated state.
 */
export const useRateApplication = () => {
  const { t } = useTranslation('applications');
  const queryClient = useQueryClient();

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: applicationQueryKeys.all }),
      queryClient.invalidateQueries({ queryKey: userQueryKeys.all }),
    ]);

  return useMutation({
    mutationFn: ({
      applicationId,
      input,
    }: {
      applicationId: string;
      input: CreateRatingInput;
    }) => rateApplication(applicationId, input),
    meta: { skipGlobalErrorToast: true },
    onSuccess: async () => {
      await refresh();
      toast.success(t('rating.success'));
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'ALREADY_RATED') {
        toast.error(getErrorMessage(error));
        await refresh();
      }
    },
  });
};
