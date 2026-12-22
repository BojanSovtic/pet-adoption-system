import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { REPOSITORY_URL } from './app-footer';
import { INFO_LINK_CLASS, InfoPage } from './info-page';

const SECTION_KEYS = ['whatItIs', 'audience', 'howItWorks', 'project'] as const;

const AboutPage = () => {
  const { t } = useTranslation('info');

  const renderSectionExtra = (key: string) => {
    if (key === 'howItWorks') {
      return (
        <p>
          <Link to="/pets" className={INFO_LINK_CLASS}>
            {t('about.browseLink')}
          </Link>
        </p>
      );
    }

    if (key === 'project') {
      return (
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <a href={REPOSITORY_URL} className={INFO_LINK_CLASS}>
              {t('about.sourceLink')}
            </a>
          </li>
          <li>
            <Link to="/terms" className={INFO_LINK_CLASS}>
              {t('links.terms')}
            </Link>
          </li>
          <li>
            <Link to="/privacy" className={INFO_LINK_CLASS}>
              {t('privacy:link')}
            </Link>
          </li>
          <li>
            <Link to="/contact" className={INFO_LINK_CLASS}>
              {t('links.contact')}
            </Link>
          </li>
        </ul>
      );
    }

    return null;
  };

  return (
    <InfoPage
      page="about"
      sectionKeys={SECTION_KEYS}
      renderSectionExtra={renderSectionExtra}
    />
  );
};

export { AboutPage };
