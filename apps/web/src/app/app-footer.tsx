import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

export const REPOSITORY_URL =
  'https://github.com/BojanSovtic/pet-adoption-system';

const LINK_CLASS =
  'rounded-sm py-1 underline underline-offset-4 hover:text-foreground';

const AppFooter = () => {
  const { t } = useTranslation('common');

  return (
    <footer className="border-t bg-card text-sm text-muted-foreground">
      <div className="page-container flex flex-col gap-x-6 gap-y-2 py-5 lg:flex-row lg:items-center lg:justify-between">
        <p>{t('footer.demoNotice')}</p>

        <nav
          aria-label={t('footer.navLabel')}
          className="flex flex-wrap items-center gap-x-6 gap-y-1 self-start lg:shrink-0 lg:self-auto"
        >
          <Link to="/about" className={LINK_CLASS}>
            {t('info:links.about')}
          </Link>

          <Link to="/terms" className={LINK_CLASS}>
            {t('info:links.terms')}
          </Link>

          <Link to="/privacy" className={LINK_CLASS}>
            {t('privacy:link')}
          </Link>

          <Link to="/contact" className={LINK_CLASS}>
            {t('info:links.contact')}
          </Link>

          <a href={REPOSITORY_URL} className={LINK_CLASS}>
            {t('footer.sourceCode')}
          </a>
        </nav>
      </div>
    </footer>
  );
};

export { AppFooter };
