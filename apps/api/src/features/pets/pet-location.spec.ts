import {
  COUNTRY_CODES,
  ISO_COUNTRY_CODES,
  isCountryCode,
  normalizeLocalityText,
  toLocalityKey,
} from '@pet-adoption/models';

// The shared library has no test runner; its rules are tested where the API
// relies on them (like the adoption state machines).

describe('toLocalityKey', () => {
  it.each([
    ['Čačak', 'cacak'],
    ['čačak', 'cacak'],
    ['CACAK', 'cacak'],
    ['Cacak', 'cacak'],
    ['Чачак', 'cacak'],
    ['ЧАЧАК', 'cacak'],
  ])(
    'gives Serbian Latin, Cyrillic and unaccented spellings one key: %s',
    (text, key) => {
      expect(toLocalityKey(text)).toBe(key);
    },
  );

  it.each([
    ['Đurđevo', 'djurdjevo'],
    ['Djurdjevo', 'djurdjevo'],
    ['Ђурђево', 'djurdjevo'],
    ['Šabac', 'sabac'],
    ['Шабац', 'sabac'],
    ['Užice', 'uzice'],
    ['Ужице', 'uzice'],
    ['Ćuprija', 'cuprija'],
    ['Ћуприја', 'cuprija'],
    ['Ljig', 'ljig'],
    ['Љиг', 'ljig'],
    ['Njegoševo', 'njegosevo'],
    ['Његошево', 'njegosevo'],
    ['Džep', 'dzep'],
    ['Џеп', 'dzep'],
    ['Хоргош', 'horgos'],
  ])('maps every Serbian letter: %s → %s', (text, key) => {
    expect(toLocalityKey(text)).toBe(key);
  });

  it.each([
    ['Novi Sad', 'novi-sad'],
    ['  Novi   Sad ', 'novi-sad'],
    ['Novi-Sad', 'novi-sad'],
    ['Novi\tSad\n', 'novi-sad'],
    ['Brestovac (Bor)', 'brestovac-bor'],
    ['Sremska Mitrovica, Srbija', 'sremska-mitrovica-srbija'],
    ["L'Aquila", 'laquila'],
    ['L’Aquila', 'laquila'],
    ['Blok 45', 'blok-45'],
  ])('treats spacing and punctuation alike: %j → %s', (text, key) => {
    expect(toLocalityKey(text)).toBe(key);
  });

  it.each([
    ['München', 'munchen'],
    ['Łódź', 'lodz'],
    ['Ørsta', 'orsta'],
    ['Straße', 'strasse'],
    ['Ærøskøbing', 'aeroskobing'],
    ['İzmir', 'izmir'],
    ['Diyarbakır', 'diyarbakir'],
    ['ﬁnale', 'finale'],
  ])(
    'removes Latin diacritics and maps letters without a decomposition: %s',
    (text, key) => {
      expect(toLocalityKey(text)).toBe(key);
    },
  );

  it.each([
    // Devanagari vowel signs are combining marks: removing every mark would
    // turn this into "दलल".
    ['दिल्ली', 'दिल्ली'],
    ['القاهرة', 'القاهرة'],
    ['東京', '東京'],
    ['서울', '서울'],
    ['Αθήνα', 'αθήνα'],
  ])('keeps other scripts, marks included: %s', (text, key) => {
    expect(toLocalityKey(text)).toBe(key);
  });

  it('keeps Cyrillic letters Serbian lacks, so й and и stay different', () => {
    expect(toLocalityKey('Йошкар-Ола')).toBe('йoskar-ola');
    expect(toLocalityKey('Йошкар-Ола')).not.toBe(toLocalityKey('Иошкар-Ола'));
    expect(toLocalityKey('Щёлково')).toBe('щёlkovo');
  });

  it('gives the composed and decomposed forms of a letter the same key', () => {
    const composed = 'Čačak'.normalize('NFC');
    const decomposed = 'Čačak'.normalize('NFD');

    expect(decomposed).not.toBe(composed);
    expect(toLocalityKey(decomposed)).toBe(toLocalityKey(composed));
    // и + combining breve must not become "i" through the Serbian mapping.
    expect(toLocalityKey('Йошкар'.normalize('NFD'))).toBe('йoskar');
  });

  it('keeps names that differ by more than diacritics apart', () => {
    expect(toLocalityKey('Novi Sad')).not.toBe(toLocalityKey('Novi Beograd'));
    expect(toLocalityKey('Beograd')).not.toBe(toLocalityKey('Belgrade'));
  });

  it.each(['', '   ', '---', '!?', '()'])(
    'gives text without letters or digits an empty key: %j',
    (text) => {
      expect(toLocalityKey(text)).toBe('');
    },
  );
});

describe('normalizeLocalityText', () => {
  it('trims, collapses whitespace and line breaks, and keeps the spelling', () => {
    expect(normalizeLocalityText('  Novi \n\t Sad  ')).toBe('Novi Sad');
    expect(normalizeLocalityText('Чачак')).toBe('Чачак');
  });

  it('stores the composed (NFC) form', () => {
    expect(normalizeLocalityText('Čačak'.normalize('NFD'))).toBe(
      'Čačak'.normalize('NFC'),
    );
  });
});

describe('country codes', () => {
  it('lists the 249 assigned ISO codes once each, in order', () => {
    expect(ISO_COUNTRY_CODES).toHaveLength(249);
    expect(new Set(ISO_COUNTRY_CODES).size).toBe(249);
    expect([...ISO_COUNTRY_CODES]).toEqual([...ISO_COUNTRY_CODES].sort());
  });

  it('accepts XK only as the application-level addition', () => {
    expect(ISO_COUNTRY_CODES).not.toContain('XK');
    expect(COUNTRY_CODES).toContain('XK');
    expect(isCountryCode('XK')).toBe(true);
  });

  it.each(['rs', 'UK', 'EU', 'ZZ', 'SRB', '', null, 7])(
    'rejects %j',
    (value) => {
      expect(isCountryCode(value)).toBe(false);
    },
  );
});
