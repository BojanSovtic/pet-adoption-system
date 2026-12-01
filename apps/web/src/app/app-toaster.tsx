import type { CSSProperties, MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Toaster } from 'sonner';

// Sonner's own styles are unlayered, so overriding them needs `!`. The button
// sits after the message instead of over the toast's corner, with a 32px
// target; the negative margins keep the toast's height. The icon ignores
// pointer events because Sonner starts a swipe on anything but the button.
// Toasts stacked behind the front one are transparent, so their buttons must
// not take focus until the stack expands.
const closeButtonClassName =
  'static! order-last -my-1.5 -mr-1.5 size-8! shrink-0 transform-none! rounded-md! border-transparent! bg-transparent! hover:bg-current/10! [&_svg]:pointer-events-none [[data-front=false][data-expanded=false]_&]:invisible';

// Sonner's variables for the text, icon and close button of these toasts. Only
// the types the app uses: Sonner's info and warning text also miss 4.5:1.
const toasterStyle = {
  '--success-text': 'var(--toast-success)',
  '--error-text': 'var(--toast-error)',
} as CSSProperties;

// Sonner returns focus to where it was when focus leaves the toasts, but not
// when the focused button is removed, so the button gives focus up first.
const releaseFocus = ({ target }: MouseEvent) => {
  if (target instanceof Element) {
    target.closest<HTMLElement>('[data-close-button]')?.blur();
  }
};

const AppToaster = () => {
  const { t } = useTranslation('common');

  return (
    <div onClick={releaseFocus}>
      <Toaster
        position="top-right"
        richColors
        closeButton
        style={toasterStyle}
        icons={{ close: <X aria-hidden="true" className="size-4" /> }}
        toastOptions={{
          closeButtonAriaLabel: t('closeNotification'),
          classNames: { closeButton: closeButtonClassName },
        }}
      />
    </div>
  );
};

export { AppToaster };
