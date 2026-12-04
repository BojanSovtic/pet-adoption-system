import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/components/page-header';

export const PRIVACY_CONTACT_EMAIL = 'bojansovtic92@gmail.com';

const SECTION_KEYS = [
  'operator',
  'demo',
  'data',
  'access',
  'cookies',
  'providers',
  'retention',
  'requests',
  'changes',
] as const;

type SectionKey = (typeof SECTION_KEYS)[number];

/** A list entry: plain text, or a bold term followed by its explanation. */
type Item = string | { term: string; text: string };

// A missing key comes back as the key itself (a string), so it renders nothing.
const asArray = <T,>(value: unknown): T[] =>
  Array.isArray(value) ? (value as T[]) : [];

const PrivacyPage = () => {
  const { t } = useTranslation('privacy');

  const strings = (key: string) =>
    asArray<string>(t(key, { returnObjects: true }));

  const renderItems = (key: string) => {
    const items = asArray<Item>(t(key, { returnObjects: true }));

    if (items.length === 0) {
      return null;
    }

    return (
      <ul className="list-disc space-y-2 pl-5">
        {items.map((item) =>
          typeof item === 'string' ? (
            <li key={item}>{item}</li>
          ) : (
            <li key={item.term}>
              <span className="font-semibold">{item.term}</span>: {item.text}
            </li>
          ),
        )}
      </ul>
    );
  };

  const renderSection = (key: SectionKey) => {
    const base = `sections.${key}`;
    const headingId = `privacy-${key}`;

    return (
      <section key={key} aria-labelledby={headingId} className="space-y-3">
        <h2 id={headingId} className="text-xl">
          {t(`${base}.title`)}
        </h2>

        {strings(`${base}.paragraphs`).map((text) => (
          <p key={text}>{text}</p>
        ))}

        {key === 'operator' && (
          <p>
            {t(`${base}.contact`)}{' '}
            <a
              href={`mailto:${PRIVACY_CONTACT_EMAIL}`}
              className="font-medium underline underline-offset-4"
            >
              {PRIVACY_CONTACT_EMAIL}
            </a>
          </p>
        )}

        {renderItems(`${base}.items`)}

        {strings(`${base}.after`).map((text) => (
          <p key={text}>{text}</p>
        ))}
      </section>
    );
  };

  return (
    <article className="mx-auto w-full max-w-3xl space-y-8 break-words">
      <div className="space-y-3">
        <PageHeader title={t('title')} description={t('intro')} />
        <p className="text-sm text-muted-foreground">{t('updated')}</p>
      </div>

      {SECTION_KEYS.map(renderSection)}
    </article>
  );
};

export { PrivacyPage };
