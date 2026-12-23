import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/components/page-header';

export type InfoPageKey = 'about' | 'terms' | 'contact';

/** A list entry: plain text, or a bold term followed by its explanation. */
type Item = string | { term: string; text: string };

type InfoPageProps = {
  page: InfoPageKey;
  sectionKeys: readonly string[];
  /** Links or other markup shown at the end of a section. */
  renderSectionExtra?: (sectionKey: string) => ReactNode;
};

export const INFO_LINK_CLASS = 'font-medium underline underline-offset-4';

// A missing key comes back as the key itself (a string), so it renders nothing.
const asArray = <T,>(value: unknown): T[] =>
  Array.isArray(value) ? (value as T[]) : [];

/**
 * The public text pages (about, terms, contact): a title, an intro and
 * sections of paragraphs and lists, all from the `info` namespace.
 */
const InfoPage = ({ page, sectionKeys, renderSectionExtra }: InfoPageProps) => {
  const { t, i18n } = useTranslation('info');

  const strings = (key: string) =>
    asArray<string>(t(key, { returnObjects: true }));
  const updatedKey = `${page}.updated`;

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

  const renderSection = (key: string) => {
    const base = `${page}.sections.${key}`;
    const headingId = `${page}-${key}`;

    return (
      <section key={key} aria-labelledby={headingId} className="space-y-3">
        <h2 id={headingId} className="text-xl">
          {t(`${base}.title`)}
        </h2>

        {strings(`${base}.paragraphs`).map((text) => (
          <p key={text}>{text}</p>
        ))}

        {renderItems(`${base}.items`)}

        {renderSectionExtra?.(key)}
      </section>
    );
  };

  return (
    <article className="mx-auto w-full max-w-3xl space-y-8 break-words">
      <div className="space-y-3">
        <PageHeader
          title={t(`${page}.title`)}
          description={t(`${page}.intro`)}
        />
        {i18n.exists(updatedKey, { ns: 'info' }) && (
          <p className="text-sm text-muted-foreground">{t(updatedKey)}</p>
        )}
      </div>

      {sectionKeys.map(renderSection)}
    </article>
  );
};

export { InfoPage };
