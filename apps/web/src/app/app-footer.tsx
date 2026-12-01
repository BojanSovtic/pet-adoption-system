import { useTranslation } from 'react-i18next';

const REPOSITORY_URL = 'https://github.com/BojanSovtic/pet-adoption-system';

const AppFooter = () => {
  const { t } = useTranslation('common');

  return (
    <footer className="border-t bg-card text-sm text-muted-foreground">
      <div className="page-container flex flex-col gap-x-6 gap-y-2 py-5 sm:flex-row sm:items-center sm:justify-between">
        <p>{t('footer.demoNotice')}</p>

        <a
          href={REPOSITORY_URL}
          className="self-start rounded-sm py-1 underline underline-offset-4 hover:text-foreground sm:shrink-0 sm:self-auto"
        >
          {t('footer.sourceCode')}
        </a>
      </div>
    </footer>
  );
};

export { AppFooter };
