import type { EmailMessage } from '../../core/email';

type VerificationEmailInput = {
  to: string;
  token: string;
  /** The web app's origin, e.g. `https://pets.example.org`. */
  webOrigin: string;
  expiresInHours: number;
};

/**
 * The email with the confirmation link, in both of the app's languages: the
 * API doesn't know which one the recipient uses. It contains nothing the
 * user typed (no name): anyone can register with someone else's address, and
 * must not be able to send that person text of their choice.
 *
 * The token is in the URL fragment, which browsers never send to a server, so
 * it can't end up in access logs or a Referer header. The link needs no HTML
 * escaping: it is our own origin plus base64url characters.
 */
export const createVerificationEmail = ({
  to,
  token,
  webOrigin,
  expiresInHours,
}: VerificationEmailInput): EmailMessage => {
  const link = new URL(`/verify-email#token=${token}`, webOrigin).href;
  const en = {
    reason:
      'You received this email because this address was used to create a Pet Adoption account.',
    action: 'Confirm your email address',
    expiry: `The link works once and expires in ${expiresInHours} hours.`,
    ignore: "If you didn't create the account, ignore this email.",
  };
  const sr = {
    reason:
      'Ovu poruku dobijaš jer je ova adresa upotrebljena za otvaranje naloga na sajtu Pet Adoption.',
    action: 'Potvrdi svoju email adresu',
    expiry: `Link važi samo jednom i ističe za ${expiresInHours} sata.`,
    ignore: 'Ako nalog nije tvoj, zanemari ovu poruku.',
  };

  return {
    to,
    subject: `${en.action} / ${sr.action}`,
    text: [en, sr]
      .map(({ reason, action, expiry, ignore }) =>
        [reason, `${action}:\n${link}`, expiry, ignore].join('\n\n'),
      )
      .join('\n\n---\n\n'),
    html: [en, sr]
      .map(
        ({ reason, action, expiry, ignore }) =>
          `<p>${reason}</p><p><a href="${link}">${action}</a></p><p>${expiry}</p><p>${ignore}</p>`,
      )
      .join('<hr>'),
  };
};
