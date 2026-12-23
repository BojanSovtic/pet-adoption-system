import { useId, useState, type FocusEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';
import { z } from 'zod';
import {
  RATING_COMMENT_MAX_LENGTH,
  RATING_SCORE_MAX,
  RATING_SCORE_MIN,
} from '@pet-adoption/models';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { FieldError } from '@/components/field-error';
import { RequiredFieldsNote } from '@/components/required-fields-note';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import { useFormValidation } from '../../../lib/use-form-validation';
import { FormApiError } from '../../auth/components/form-api-error';
import { useRateApplication } from '../hooks/use-rate-application';

const SCORES = Array.from(
  { length: RATING_SCORE_MAX - RATING_SCORE_MIN + 1 },
  (_, index) => RATING_SCORE_MIN + index,
);

// The same rules as the API: a whole score from 1 to 5, and an optional
// comment that is trimmed before the length check.
const ratingFormSchema = z.object({
  score: z
    .number('rating.scoreRequired')
    .int('rating.scoreRequired')
    .min(RATING_SCORE_MIN, 'rating.scoreRequired')
    .max(RATING_SCORE_MAX, 'rating.scoreRequired'),
  comment: z
    .string()
    .trim()
    .max(RATING_COMMENT_MAX_LENGTH, 'rating.commentTooLong'),
});

type RatingFormValues = { score: number | null; comment: string };

const EMPTY: RatingFormValues = { score: null, comment: '' };

type RateApplicationDialogProps = {
  trigger: ReactElement;
  applicationId: string;
  title: string;
  description: string;
};

/**
 * The rating form for one accepted application: a required 1–5 star score
 * (native radio buttons, so arrow keys move between stars) and an optional
 * comment. Ratings are final, so this is a confirmation dialog that says so
 * before sending. A failed request keeps the dialog open with what was
 * typed and the error, unless the rating already exists.
 */
const RateApplicationDialog = ({
  trigger,
  applicationId,
  title,
  description,
}: RateApplicationDialogProps) => {
  const { t } = useTranslation('applications');
  const id = useId();
  const mutation = useRateApplication();
  const [values, setValues] = useState<RatingFormValues>(EMPTY);

  const validation = useFormValidation({
    schema: ratingFormSchema,
    values,
    serverError: mutation.error,
    translate: (key) => t(key),
  });
  const scoreError = validation.getError('score');
  const commentError = validation.getError('comment');
  const scoreLabelId = `${id}-score-label`;
  const scoreErrorId = `${id}-score-error`;
  const commentHintId = `${id}-comment-hint`;
  const commentErrorId = `${id}-comment-error`;

  const change = (next: RatingFormValues, field: keyof RatingFormValues) => {
    setValues(next);
    validation.fieldChanged(field, next);
  };

  // The group counts as left only when focus moves outside all its stars.
  const leaveScore = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      validation.fieldBlurred('score');
    }
  };

  return (
    <ConfirmDialog
      trigger={trigger}
      title={title}
      description={description}
      confirmLabel={t('rating.submit')}
      pendingLabel={t('rating.submitting')}
      cancelLabel={t('rating.cancel')}
      destructive={false}
      closeOnError={false}
      beforeConfirm={() => validation.validateForSubmit() !== null}
      // Runs only after `beforeConfirm` accepted these same values.
      onConfirm={() => {
        const comment = values.comment.trim();

        return mutation.mutateAsync({
          applicationId,
          input: {
            score: values.score ?? 0,
            ...(comment ? { comment } : {}),
          },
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

        <div className="space-y-1.5" onBlur={leaveScore}>
          <p id={scoreLabelId} className="text-sm font-medium">
            {t('rating.scoreLabel')}
            <span aria-hidden="true" className="text-destructive">
              {' '}
              *
            </span>
          </p>
          {/* The group carries the invalid state (radios can't), and can take
              focus, so a failed submit moves focus to it like to any field. */}
          <div
            role="radiogroup"
            aria-labelledby={scoreLabelId}
            aria-required="true"
            aria-invalid={Boolean(scoreError)}
            aria-describedby={scoreError ? scoreErrorId : undefined}
            tabIndex={-1}
            className="flex w-fit gap-1 rounded-sm"
          >
            {SCORES.map((score) => (
              <label
                key={score}
                className="cursor-pointer rounded-sm p-0.5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
              >
                <input
                  type="radio"
                  name={`${id}-score`}
                  value={score}
                  checked={values.score === score}
                  onChange={() => change({ ...values, score }, 'score')}
                  required
                  className="sr-only"
                />
                <Star
                  aria-hidden="true"
                  className={cn(
                    'size-8',
                    values.score !== null && score <= values.score
                      ? 'fill-warning text-warning'
                      : 'fill-none text-muted-foreground',
                  )}
                />
                <span className="sr-only">
                  {t('rating.star', { count: score })}
                </span>
              </label>
            ))}
          </div>
          {scoreError && <FieldError id={scoreErrorId} message={scoreError} />}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-comment`}>{t('rating.commentLabel')}</Label>
          <p id={commentHintId} className="text-sm text-muted-foreground">
            {t('rating.hint')}
          </p>
          <Textarea
            id={`${id}-comment`}
            value={values.comment}
            onChange={(event) =>
              change({ ...values, comment: event.target.value }, 'comment')
            }
            onBlur={() => validation.fieldBlurred('comment')}
            maxLength={RATING_COMMENT_MAX_LENGTH}
            rows={3}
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
              {values.comment.length} / {RATING_COMMENT_MAX_LENGTH}
            </span>
          </div>
        </div>

        <FormApiError error={mutation.error} fallback={t('rating.error')} />
      </form>
    </ConfirmDialog>
  );
};

export { RateApplicationDialog };
