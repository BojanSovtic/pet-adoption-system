import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { z } from 'zod';
import {
  PET_REPORT_REASONS,
  REPORT_COMMENT_MAX_LENGTH,
  USER_REPORT_REASONS,
  type ReportReason,
} from '@pet-adoption/models';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { FieldError } from '@/components/field-error';
import { RequiredFieldsNote } from '@/components/required-fields-note';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';

import { useFormValidation } from '../../../lib/use-form-validation';
import { FormApiError } from '../../auth/components/form-api-error';
import { type ReportTarget, useSubmitReport } from '../hooks/use-submit-report';

// The same rules as the API: a reason offered for this kind of target, and a
// comment that is trimmed before the checks and is required for "other".
const createReportFormSchema = (reasons: readonly ReportReason[]) =>
  z
    .object({
      reason: z
        .string()
        .refine(
          (reason) => (reasons as readonly string[]).includes(reason),
          'form.reasonRequired',
        ),
      comment: z
        .string()
        .trim()
        .max(REPORT_COMMENT_MAX_LENGTH, 'form.commentTooLong'),
    })
    .superRefine(({ reason, comment }, context) => {
      if (reason === 'other' && !comment) {
        context.addIssue({
          code: 'custom',
          path: ['comment'],
          message: 'form.commentRequired',
        });
      }
    });

type ReportFormValues = { reason: string; comment: string };

const EMPTY: ReportFormValues = { reason: '', comment: '' };

type ReportDialogProps = {
  target: ReportTarget;
};

/**
 * "Report listing" / "Report member" and its form: a reason and a comment
 * (required for "Other"). Only administrators read reports, and the reported
 * member is not told. A failed request keeps the dialog open with what was
 * typed and the error, including "already reported" and the confirm-your-
 * email link.
 */
const ReportDialog = ({ target }: ReportDialogProps) => {
  const { t } = useTranslation('reports');
  const id = useId();
  const mutation = useSubmitReport(target);
  const [values, setValues] = useState<ReportFormValues>(EMPTY);
  const reasons =
    target.type === 'pet' ? PET_REPORT_REASONS : USER_REPORT_REASONS;

  const validation = useFormValidation({
    schema: createReportFormSchema(reasons),
    values,
    serverError: mutation.error,
    // Choosing another reason can make a missing comment fine, or required.
    dependentFields: { reason: ['comment'] },
    translate: (key) => t(key),
  });
  const reasonError = validation.getError('reason');
  const commentError = validation.getError('comment');
  const commentRequired = values.reason === 'other';
  const reasonErrorId = `${id}-reason-error`;
  const commentHintId = `${id}-comment-hint`;
  const commentErrorId = `${id}-comment-error`;

  const change = (next: ReportFormValues, field: keyof ReportFormValues) => {
    setValues(next);
    validation.fieldChanged(field, next);
  };

  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" className="text-muted-foreground">
          <Flag aria-hidden="true" />
          {t(`action.${target.type}`)}
        </Button>
      }
      title={t(`dialog.title.${target.type}`, { name: target.name })}
      description={t(`dialog.description.${target.type}`, {
        name: target.name,
      })}
      confirmLabel={t('form.submit')}
      pendingLabel={t('form.submitting')}
      cancelLabel={t('form.cancel')}
      destructive={false}
      closeOnError={false}
      beforeConfirm={() => validation.validateForSubmit() !== null}
      // Runs only after `beforeConfirm` accepted these same values.
      onConfirm={() => {
        const comment = values.comment.trim();

        return mutation.mutateAsync({
          reason: values.reason as ReportReason,
          ...(comment ? { comment } : {}),
        });
      }}
      onClose={() => {
        setValues(EMPTY);
        validation.reset();
        mutation.reset();
      }}
    >
      <form
        ref={validation.formRef}
        noValidate
        onSubmit={(event) => event.preventDefault()}
        className="space-y-4"
      >
        <RequiredFieldsNote />

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-reason`} required>
            {t('form.reasonLabel')}
          </Label>
          <NativeSelect
            id={`${id}-reason`}
            value={values.reason}
            onChange={(event) =>
              change({ ...values, reason: event.target.value }, 'reason')
            }
            onBlur={() => validation.fieldBlurred('reason')}
            required
            aria-invalid={Boolean(reasonError)}
            aria-describedby={reasonError ? reasonErrorId : undefined}
          >
            <option value="" disabled>
              {t('form.reasonPlaceholder')}
            </option>
            {reasons.map((reason) => (
              <option key={reason} value={reason}>
                {t(`reasons.${reason}`)}
              </option>
            ))}
          </NativeSelect>
          {reasonError && (
            <FieldError id={reasonErrorId} message={reasonError} />
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-comment`} required={commentRequired}>
            {commentRequired
              ? t('form.commentLabelRequired')
              : t('form.commentLabel')}
          </Label>
          <p id={commentHintId} className="text-sm text-muted-foreground">
            {t('form.commentHint')}
          </p>
          <Textarea
            id={`${id}-comment`}
            value={values.comment}
            onChange={(event) =>
              change({ ...values, comment: event.target.value }, 'comment')
            }
            onBlur={() => validation.fieldBlurred('comment')}
            maxLength={REPORT_COMMENT_MAX_LENGTH}
            rows={4}
            required={commentRequired}
            aria-invalid={Boolean(commentError)}
            aria-describedby={
              commentError
                ? `${commentHintId} ${commentErrorId}`
                : commentHintId
            }
          />
          <div className="flex items-start justify-between gap-3">
            {commentError ? (
              <FieldError id={commentErrorId} message={commentError} />
            ) : (
              <span />
            )}
            <span
              aria-hidden="true"
              className="shrink-0 text-xs tabular-nums text-muted-foreground"
            >
              {values.comment.length} / {REPORT_COMMENT_MAX_LENGTH}
            </span>
          </div>
        </div>

        <FormApiError error={mutation.error} fallback={t('form.error')} />
      </form>
    </ConfirmDialog>
  );
};

export { ReportDialog };
