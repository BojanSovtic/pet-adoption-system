import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { INFO_LINK_CLASS, InfoPage } from './info-page';

const SECTION_KEYS = [
  'demo',
  'account',
  'content',
  'conduct',
  'moderation',
  'availability',
  'noGuarantees',
  'leaving',
  'changes',
] as const;

const TermsPage = () => {
  const { t } = useTranslation('info');

  const renderSectionExtra = (key: string) => {
    if (key === 'moderation') {
      return (
        <p>
          <Link to="/contact" className={INFO_LINK_CLASS}>
            {t('links.contact')}
          </Link>
        </p>
      );
    }

    if (key === 'leaving') {
      return (
        <p>
          <Link to="/privacy" className={INFO_LINK_CLASS}>
            {t('privacy:link')}
          </Link>
        </p>
      );
    }

    return null;
  };

  return (
    <InfoPage
      page="terms"
      sectionKeys={SECTION_KEYS}
      renderSectionExtra={renderSectionExtra}
    />
  );
};

export { TermsPage };
