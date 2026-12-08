import { useTranslation } from 'react-i18next';
import { CircleCheck } from 'lucide-react';
import type { MyApplication, ReceivedApplication } from '@pet-adoption/models';

import { Button } from '@/components/ui/button';

import { RateApplicationDialog } from './rate-application-dialog';

type ApplicationRatingProps = {
  application: MyApplication | ReceivedApplication;
  actor: 'owner' | 'applicant';
};

/**
 * On an accepted application: the action to rate the other party, or that
 * the user already did. The API sends `ratedByMe` only for accepted
 * applications, and decides again on submit.
 */
const ApplicationRating = ({ application, actor }: ApplicationRatingProps) => {
  const { t } = useTranslation('applications');

  if (
    application.status !== 'accepted' ||
    application.ratedByMe === undefined
  ) {
    return null;
  }

  if (application.ratedByMe) {
    return (
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-4" />
        {t('rating.rated')}
      </p>
    );
  }

  const isOwner = actor === 'owner' && 'applicant' in application;

  return (
    <RateApplicationDialog
      applicationId={application._id}
      trigger={
        <Button size="sm" variant="outline">
          {isOwner ? t('rating.rateAdopter') : t('rating.rateOwner')}
        </Button>
      }
      title={
        isOwner
          ? t('rating.titleAdopter', { name: application.applicant.name })
          : t('rating.titleOwner', { pet: application.pet.name })
      }
      description={t('rating.description')}
    />
  );
};

export { ApplicationRating };
