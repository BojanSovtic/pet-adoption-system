import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  CreatePetReportInput,
  CreateUserReportInput,
  ReportTargetType,
} from '@pet-adoption/models';

import { reportPet, reportUser } from '../api/reports';

/** What is being reported; `name` is only for display. */
export type ReportTarget = {
  type: ReportTargetType;
  id: string;
  name: string;
};

export type ReportInput = CreatePetReportInput;

/**
 * Sends a report. The dialog shows every error itself (inline, keeping what
 * was typed), so there is no global toast. Nothing on screen depends on
 * reports, so there is nothing to refresh afterwards.
 */
export const useSubmitReport = (target: ReportTarget) => {
  const { t } = useTranslation('reports');

  return useMutation({
    mutationFn: (input: ReportInput) =>
      target.type === 'pet'
        ? reportPet(target.id, input)
        : // The dialog offers a member only the member reasons.
          reportUser(target.id, input as CreateUserReportInput),
    meta: { skipGlobalErrorToast: true },
    onSuccess: () => {
      toast.success(t('success'));
    },
  });
};
