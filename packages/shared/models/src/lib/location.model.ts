/**
 * Where a pet can be handed over: a country from a fixed list and a locality
 * (town, village or neighbourhood) in the owner's own words. The owner's text
 * is authoritative: no gazetteer decides whether a place exists, so a village
 * missing from every database can still be listed. Never a street address.
 */

/** The officially assigned ISO 3166-1 alpha-2 codes (249). */
// prettier-ignore
export const ISO_COUNTRY_CODES = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT',
  'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI',
  'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY',
  'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN',
  'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM',
  'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK',
  'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL',
  'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM',
  'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR',
  'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN',
  'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS',
  'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
  'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW',
  'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP',
  'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM',
  'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM',
  'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF',
  'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW',
  'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
  'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
] as const;

/**
 * The countries a pet can be listed in: the ISO codes plus `XK`. `XK` is not
 * an assigned ISO 3166-1 code but a user-assigned one, used for Kosovo by
 * CLDR (so browsers can name it) and the EU. It is an application-level
 * exception, not a claim that ISO assigned it.
 */
export const COUNTRY_CODES = [...ISO_COUNTRY_CODES, 'XK'] as const;
export type CountryCode = (typeof COUNTRY_CODES)[number];

export const isCountryCode = (value: unknown): value is CountryCode =>
  (COUNTRY_CODES as readonly unknown[]).includes(value);

export const PET_LOCALITY_MIN_LENGTH = 2;
export const PET_LOCALITY_MAX_LENGTH = 80;

/** At most this many suggestions from `GET /api/pets/localities`. */
export const LOCALITY_SUGGESTION_LIMIT = 10;

/**
 * How the owner can hand the pet over; at least one, in this order. None of
 * them happens at someone's home, and nobody shares a home address: the time
 * and a safe, public meeting place are agreed in messages.
 *
 * - `pickup`: the adopter collects the pet in the listed locality, at a safe
 *   meeting place they agree on.
 * - `meet`: the owner meets the adopter at a public place nearby.
 * - `delivery`: the owner brings the pet to the adopter's area, to a public
 *   meeting place. It never changes the listing's locality or makes it match
 *   other places in the filters.
 */
export const PET_HANDOVER_OPTIONS = ['pickup', 'meet', 'delivery'] as const;
export type PetHandoverOption = (typeof PET_HANDOVER_OPTIONS)[number];

/** What a client sends: the country and the locality as the owner wrote it. */
export type PetLocationInput = {
  country: CountryCode;
  locality: string;
};

/**
 * A stored location. `locality` is shown as written; `localityKey` is derived
 * from it on the server (see `toLocalityKey`) and only used for filtering and
 * suggestions, never accepted from clients.
 */
export type PetLocation = PetLocationInput & {
  localityKey: string;
};

/**
 * The owner's text as stored and shown: Unicode NFC (so visually identical
 * spellings are the same string), outer whitespace removed and inner runs of
 * whitespace, line breaks included, collapsed to one space.
 */
export const normalizeLocalityText = (text: string): string =>
  text.normalize('NFC').replace(/\s+/gu, ' ').trim();

// Serbian Cyrillic to the unaccented Latin form `toLocalityKey` produces
// anyway (ж → ž → z), so "Чачак", "Čačak" and "Cacak" share a key. Cyrillic
// letters Serbian doesn't use (й, щ, ы, …) are kept as they are.
// prettier-ignore
const SERBIAN_CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'dj', е: 'e', ж: 'z', з: 'z',
  и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c',
  ч: 'c', џ: 'dz', ш: 's',
};

// Latin letters that Unicode doesn't decompose into a base letter plus a
// mark, so removing marks alone would keep them. đ becomes "dj", the usual
// Serbian spelling without diacritics ("Djurdjevo").
// prettier-ignore
const LATIN_WITHOUT_DECOMPOSITION: Record<string, string> = {
  đ: 'dj', ł: 'l', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i',
};

// Marks are removed only after a Latin letter. Removing every mark would
// destroy other scripts: Devanagari vowel signs are marks ("दिल्ली" would
// become "दलल"), and й would turn into и, a different Russian letter.
const MARKS_AFTER_LATIN = /(\p{Script=Latin})\p{M}+/gu;
const APOSTROPHES = /['’ʼ`]/gu;
const SEPARATORS = /[^\p{L}\p{N}\p{M}]+/gu;

/**
 * The filter key of a locality: spellings that differ only in case, Latin
 * diacritics, Serbian script, spacing or punctuation get the same key, e.g.
 * "Čačak", "čačak", "Cacak" and "Чачак" all become "cacak", and "Novi  Sad"
 * becomes "novi-sad". Other scripts are kept (lowercased where they have
 * case). Different places with the same name in one country share a key;
 * owners can add the municipality ("Brestovac (Bor)") to tell them apart.
 *
 * Stored keys depend on these rules: changing them needs a one-off script
 * that recomputes every stored `localityKey`. Text without letters or digits
 * gives "".
 */
export const toLocalityKey = (text: string): string =>
  text
    // Composed first: a decomposed й (и + breve) would otherwise map to "i".
    .normalize('NFC')
    .toLowerCase()
    .replace(/[Ѐ-ӿ]/gu, (letter) => SERBIAN_CYRILLIC_TO_LATIN[letter] ?? letter)
    .normalize('NFKD')
    .replace(MARKS_AFTER_LATIN, '$1')
    .normalize('NFC')
    .replace(/[đłøßæœı]/gu, (letter) => LATIN_WITHOUT_DECOMPOSITION[letter])
    .replace(APOSTROPHES, '')
    .replace(SEPARATORS, '-')
    .replace(/^-+|-+$/gu, '');
