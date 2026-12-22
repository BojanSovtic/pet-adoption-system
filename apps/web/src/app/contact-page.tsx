import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { REPOSITORY_URL } from './app-footer';
import { INFO_LINK_CLASS, InfoPage } from './info-page';
import { PRIVACY_CONTACT_EMAIL } from './privacy-page';

export const ISSUES_URL = `${REPOSITORY_URL}/issues`;

const SECTION_KEYS = [
  'reports',
  'bugs',
  'privacy',
  'email',
  'emergencies',
] as const;

const ContactPage = () => {
  const { t } = useTranslation('info');

  const renderSectionExtra = (key: string) => {
    if (key === 'bugs') {
      return (
        <p>
          <a href={ISSUES_URL} className={INFO_LINK_CLASS}>
            {t('contact.issuesLink')}
          </a>
        </p>
      );
    }

    if (key === 'privacy') {
      return (
        <p>
          <Link to="/privacy" className={INFO_LINK_CLASS}>
            {t('privacy:link')}
          </Link>
        </p>
      );
    }

    if (key === 'email') {
      return (
        <p>
          <a
            href={`mailto:${PRIVACY_CONTACT_EMAIL}`}
            className={INFO_LINK_CLASS}
          >
            {PRIVACY_CONTACT_EMAIL}
          </a>
        </p>
      );
    }

    return null;
  };

  return (
    <InfoPage
      page="contact"
      sectionKeys={SECTION_KEYS}
      renderSectionExtra={renderSectionExtra}
    />
  );
};

export { ContactPage };
