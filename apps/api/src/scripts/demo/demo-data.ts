import type {
  ApplicationStatus,
  CreatePetInput,
  PetHandoverOption,
  PetLocationInput,
  PetReportReason,
  PetSpecies,
  UserReportReason,
} from '@pet-adoption/models';

/**
 * The demo dataset (users, pets, applications) that seed-demo loads. The
 * manual QA cases refer to these records by name; demo-data.spec.ts checks
 * the facts they rely on.
 */

// `example.com` is reserved for examples, so these can't be real addresses.
export const USERS = {
  ana: { name: 'Ana Petrović', email: 'ana@demo.example.com' },
  marko: { name: 'Marko Jovanović', email: 'marko@demo.example.com' },
  jelena: { name: 'Jelena Nikolić', email: 'jelena@demo.example.com' },
  luka: { name: 'Luka Ilić', email: 'luka@demo.example.com' },
} as const;

export type UserKey = keyof typeof USERS;

/**
 * A demo pet: the create input (profile facts included) plus its owner. The
 * location and handover are required here, though the API still accepts pets
 * without them while older web clients are being replaced.
 */
export type PetSpec = CreatePetInput & {
  owner: UserKey;
  species: PetSpecies;
  location: PetLocationInput;
  handover: PetHandoverOption[];
};

// 14 pets: more than one page of the pet list (12 per page). Similar names
// (Max/Maxi, Bella/Bello) make search easy to show.
//
// The order is the display order, reversed: the seed creates the pets one by
// one in this order and the default list is newest first, so the LAST 10 are
// what a visitor sees first. Those must be dogs or cats with a photo
// (demo-listing.spec.ts), so add other pets at the start. Bello, Daisy, Mila
// and Oscar lead the list: the README screenshots use them.
export const PETS: PetSpec[] = [
  {
    owner: 'marko',
    name: 'Pip',
    location: { country: 'RS', locality: 'Niš' },
    handover: ['pickup'],
    species: 'rodent',
    age: 0,
    description: 'Young hamster, active in the evenings.',
    sex: 'unknown',
    breed: 'Syrian hamster',
    compatibility: { children: 'no', dogs: 'no', cats: 'no' },
    aloneTime: 'full-day',
  },
  {
    owner: 'marko',
    name: 'Coco',
    location: { country: 'RS', locality: 'Niš' },
    handover: ['pickup', 'meet'],
    species: 'rabbit',
    age: 1,
    description: 'Gentle rabbit who likes fresh greens.',
    sex: 'female',
    breed: 'Netherland Dwarf',
    compatibility: { children: 'yes', dogs: 'no', cats: 'unknown' },
    aloneTime: 'part-day',
  },
  {
    owner: 'ana',
    name: 'Kiki',
    location: { country: 'BA', locality: 'Banja Luka' },
    handover: ['meet'],
    species: 'bird',
    age: 2,
    description: 'Talkative budgie who whistles in the morning.',
    sex: 'male',
    breed: 'Budgie',
    compatibility: { children: 'yes', dogs: 'unknown', cats: 'no' },
    aloneTime: 'full-day',
  },
  {
    owner: 'ana',
    name: 'Maxi',
    location: { country: 'RS', locality: 'Beograd' },
    handover: ['pickup', 'meet'],
    species: 'dog',
    age: 0,
    description:
      'Maxi is a bright Jack Russell puppy who is learning to walk on a leash in his red harness. He is quick, curious and ready for a family that enjoys training and outdoor games.',
    sex: 'male',
    breed: 'Jack Russell terrier',
    compatibility: { children: 'yes', dogs: 'yes', cats: 'no' },
    aloneTime: 'short',
  },
  {
    owner: 'ana',
    name: 'Toby',
    location: { country: 'HR', locality: 'Zagreb' },
    handover: ['meet', 'delivery'],
    species: 'dog',
    age: 10,
    description:
      'Toby is a senior beagle with soft ears and a kind look. He still follows every interesting scent on his walks, then wants a comfortable bed in a quiet home.',
    sex: 'male',
    breed: 'Beagle',
    compatibility: { children: 'yes', dogs: 'yes', cats: 'yes' },
    aloneTime: 'part-day',
  },
  {
    owner: 'ana',
    name: 'Nala',
    location: { country: 'RS', locality: 'Beograd' },
    handover: ['pickup'],
    species: 'cat',
    age: 0,
    description:
      'Nala is a sleepy tabby kitten with white paws. She plays hard, naps harder and likes to curl up against something warm, so a patient home with company during the day suits her best.',
    sex: 'female',
    breed: 'Tabby',
    compatibility: { children: 'yes', dogs: 'unknown', cats: 'yes' },
    aloneTime: 'short',
  },
  {
    owner: 'ana',
    name: 'Max',
    location: { country: 'RS', locality: 'Novi Sad' },
    handover: ['pickup', 'meet', 'delivery'],
    species: 'dog',
    age: 3,
    description:
      'Max is an energetic Labrador mix who lives for fetch and long walks. He knows how to sit and wait, at least until the ball leaves your hand, and would thrive with an active family.',
    sex: 'male',
    breed: 'Labrador mix',
    compatibility: { children: 'yes', dogs: 'yes', cats: 'unknown' },
    aloneTime: 'part-day',
  },
  {
    owner: 'ana',
    name: 'Luna',
    location: { country: 'RS', locality: 'Beograd' },
    handover: ['meet'],
    species: 'cat',
    age: 1,
    description:
      'Luna is a sleek black young cat with amber eyes. She is shy at first and needs a quiet home without dogs or small children, but she is very affectionate once she knows you.',
    sex: 'female',
    compatibility: { children: 'no', dogs: 'no', cats: 'yes' },
    aloneTime: 'full-day',
  },
  {
    owner: 'ana',
    name: 'Rex',
    location: { country: 'RS', locality: 'Pančevo' },
    handover: ['pickup', 'delivery'],
    species: 'dog',
    age: 7,
    description:
      'Rex is a gentle German Shepherd mix with big ears and an easy smile. He is patient with children, walks well on a leash and likes to know where his people are.',
    sex: 'male',
    breed: 'German Shepherd mix',
    compatibility: { children: 'yes', dogs: 'yes', cats: 'no' },
    aloneTime: 'part-day',
  },
  {
    owner: 'ana',
    name: 'Bella',
    location: { country: 'RS', locality: 'Beograd' },
    handover: ['pickup', 'meet'],
    species: 'cat',
    age: 2,
    description:
      'Bella is a calm tabby who follows the sun from one windowsill to the next. She is happy to keep you company while you work and asks only for a warm spot with a good view.',
    sex: 'female',
    breed: 'Tabby',
    compatibility: { children: 'yes', dogs: 'unknown', cats: 'yes' },
    aloneTime: 'full-day',
  },
  {
    owner: 'marko',
    name: 'Oscar',
    location: { country: 'RS', locality: 'Kragujevac' },
    handover: ['meet'],
    species: 'cat',
    age: 12,
    description:
      'Oscar is a dignified senior Persian who takes his naps seriously. He likes a soft blanket, a quiet room and a daily brush to keep his long silver coat in shape.',
    sex: 'male',
    breed: 'Persian',
    compatibility: { children: 'yes', dogs: 'unknown', cats: 'yes' },
    aloneTime: 'full-day',
  },
  {
    owner: 'ana',
    name: 'Mila',
    location: { country: 'RS', locality: 'Novi Sad' },
    handover: ['pickup', 'delivery'],
    species: 'cat',
    age: 0,
    description:
      'Mila is a blue-eyed tabby kitten who has to investigate everything. She already uses her litter tray, and after a busy round of play she falls asleep on the nearest lap.',
    sex: 'female',
    compatibility: { children: 'yes', dogs: 'unknown', cats: 'yes' },
    aloneTime: 'short',
  },
  {
    owner: 'marko',
    name: 'Daisy',
    location: { country: 'RS', locality: 'Niš' },
    handover: ['pickup', 'meet'],
    species: 'dog',
    age: 0,
    description:
      'Daisy is a fluffy apricot puppy with a permanent bed-head and a lot of energy for her size. She enjoys short walks, squeaky toys and company, so she suits someone who is home for most of the day.',
    sex: 'female',
    breed: 'Poodle mix',
    compatibility: { children: 'unknown', dogs: 'yes', cats: 'unknown' },
    aloneTime: 'short',
  },
  {
    owner: 'marko',
    name: 'Bello',
    location: { country: 'RS', locality: 'Kragujevac' },
    handover: ['pickup', 'meet', 'delivery'],
    species: 'dog',
    age: 0,
    description:
      'Bello is a floppy-eared, brown and white puppy who greets everyone like an old friend. He is learning the basics of house-training and would love a family with time for play and gentle training.',
    sex: 'male',
    breed: 'Mixed breed',
    compatibility: { children: 'yes', dogs: 'yes', cats: 'unknown' },
    aloneTime: 'short',
  },
];

/** `autoRejected`: ends rejected because another application was accepted. */
export type Outcome = ApplicationStatus | 'autoRejected';

/** A demo application: who applies for which pet, and how it ends. */
export type ApplicationSpec = {
  pet: string;
  applicant: UserKey;
  outcome: Outcome;
};

// All applications are submitted before any decision, so the order here
// doesn't matter; an accept auto-rejects the other applications for its pet.
// Ana receives 11 applications: more than one page (10 per page).
export const APPLICATIONS: ApplicationSpec[] = [
  { pet: 'Max', applicant: 'jelena', outcome: 'pending' },
  { pet: 'Maxi', applicant: 'jelena', outcome: 'accepted' },
  { pet: 'Maxi', applicant: 'luka', outcome: 'autoRejected' },
  { pet: 'Bella', applicant: 'luka', outcome: 'rejected' },
  { pet: 'Luna', applicant: 'jelena', outcome: 'withdrawn' },
  { pet: 'Rex', applicant: 'luka', outcome: 'pending' },
  { pet: 'Rex', applicant: 'marko', outcome: 'pending' },
  { pet: 'Mila', applicant: 'marko', outcome: 'pending' },
  { pet: 'Kiki', applicant: 'jelena', outcome: 'pending' },
  { pet: 'Toby', applicant: 'luka', outcome: 'pending' },
  { pet: 'Nala', applicant: 'jelena', outcome: 'pending' },
  { pet: 'Oscar', applicant: 'luka', outcome: 'accepted' },
  { pet: 'Pip', applicant: 'jelena', outcome: 'pending' },
];

/** The message every demo application is sent with. */
export const applicationMessage = (petName: string): string =>
  `Hello! I would love to give ${petName} a loving home. I have experience with pets and time to care for them.`;

/** The owner's reason for every demo rejection (a reason is required). */
export const rejectionReason = (petName: string): string =>
  `Thank you for your interest in ${petName}. We are looking for a home with more experience with this kind of pet.`;

/** A demo conversation: who writes to whom about which pet, in order. */
export type ConversationSpec = {
  pet: string;
  /** Starts the conversation (only an adopter can), so writes first. */
  adopter: UserKey;
  messages: ReadonlyArray<{ from: 'adopter' | 'owner'; body: string }>;
};

// Few on purpose: each shows one state of the messaging workflow without
// making the inbox look busy. Seen as Ana: a back-and-forth (Max, her answer
// last), a question waiting for her answer (Rex) and her own question
// waiting for Marko's (Daisy). None of these pets ends adopted.
export const CONVERSATIONS: ConversationSpec[] = [
  {
    pet: 'Max',
    adopter: 'jelena',
    messages: [
      {
        from: 'adopter',
        body: 'Hi Ana! I have applied for Max. Is he used to other dogs? My parents have a calm older retriever we visit often.',
      },
      {
        from: 'owner',
        body: 'Hi Jelena, yes, Max gets on well with other dogs, especially calm ones. He is excited for the first few minutes, then settles.',
      },
      {
        from: 'adopter',
        body: 'That sounds perfect. Could I come and meet him this Saturday morning?',
      },
      {
        from: 'owner',
        body: 'Saturday at 11 works. We are in Novi Sad, near the Danube park; I will send you the exact address on Friday.',
      },
    ],
  },
  {
    pet: 'Rex',
    adopter: 'luka',
    messages: [
      {
        from: 'adopter',
        body: 'Hello! I applied for Rex yesterday. I live in a flat with a small garden. Would that be enough for him, or does he need a bigger yard?',
      },
    ],
  },
  {
    pet: 'Daisy',
    adopter: 'ana',
    messages: [
      {
        from: 'adopter',
        body: 'Hi Marko, is Daisy still available? I work from home, so she would rarely be alone. How does she cope with car rides?',
      },
    ],
  },
];

/**
 * A demo rating: one party of an accepted application rates the other.
 * `by: 'owner'` is the pet's owner rating the adopter; `'adopter'` the reverse.
 */
export type RatingSpec = {
  /** The adopted pet; its accepted application is the one rated. */
  pet: string;
  by: 'owner' | 'adopter';
  score: number;
  comment?: string;
};

// Both sides of Maxi's adoption (Ana and Jelena) rated each other; for
// Oscar's, only Luka rated Marko, so Marko still sees "Rate adopter".
export const RATINGS: RatingSpec[] = [
  {
    pet: 'Maxi',
    by: 'owner',
    score: 5,
    comment:
      'Jelena asked thoughtful questions and was well prepared for a puppy. The whole process was easy.',
  },
  {
    pet: 'Maxi',
    by: 'adopter',
    score: 5,
    comment:
      'Ana answered everything quickly and shared Maxi’s routine and vet records. Very kind.',
  },
  {
    pet: 'Oscar',
    by: 'adopter',
    score: 4,
    comment:
      'Friendly and honest about Oscar’s habits. Took a while to reply at first.',
  },
];

/**
 * A demo report, so the admin reports page has something to decide: about
 * another demo account's listing (`pet`) or profile (`user`). Only admins
 * see reports, and demo accounts are never admins.
 */
export type ReportSpec = { by: UserKey; comment?: string } & (
  | { pet: string; reason: PetReportReason }
  | { user: UserKey; reason: UserReportReason }
);

// One of each kind, both open. Jelena's application for Pip is still
// pending, and Luka applied for four of Ana's pets (APPLICATIONS): an admin
// would probably dismiss both. "other" shows its required comment.
export const REPORTS: ReportSpec[] = [
  {
    by: 'jelena',
    pet: 'Pip',
    reason: 'other',
    comment:
      'I applied for Pip a while ago and haven’t heard back. Is this listing still active?',
  },
  {
    by: 'ana',
    user: 'luka',
    reason: 'spam',
    comment:
      'Applied for four of my pets with almost the same message. Maybe just keen, but worth a look.',
  },
];
