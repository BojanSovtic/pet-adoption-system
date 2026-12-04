import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

const REPOSITORY_URL = 'https://github.com/BojanSovtic/pet-adoption-system';

const LINK_CLASS =
  'rounded-sm py-1 underline underline-offset-4 hover:text-foreground';

const AppFooter = () => {
  const { t } = useTranslation('common');

  return (
    <footer className="border-t bg-card text-sm text-muted-foreground">
      <div className="page-container flex flex-col gap-x-6 gap-y-2 py-5 sm:flex-row sm:items-center sm:justify-between">
        <p>{t('footer.demoNotice')}</p>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 self-start sm:shrink-0 sm:self-auto">
          <Link to="/privacy" className={LINK_CLASS}>
            {t('privacy:link')}
          </Link>

          <a href={REPOSITORY_URL} className={LINK_CLASS}>
            {t('footer.sourceCode')}
          </a>
        </div>
      </div>
    </footer>
  );
};

export { AppFooter };
