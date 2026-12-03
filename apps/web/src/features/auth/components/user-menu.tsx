import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ChevronDown,
  ClipboardList,
  LogOut,
  MessagesSquare,
  PawPrint,
  Plus,
  ShieldCheck,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import type { User } from '@pet-adoption/models';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { PendingApplicationsBadge } from '../../applications/components/pending-applications-badge';
import { usePendingApplicationCount } from '../../applications/hooks/use-pending-application-count';
import { logout } from '../api/logout';
import { useCurrentUser } from '../hooks/use-current-user';
import { setCurrentUser } from '../utils/set-current-user';

// Taller rows on small (touch) screens.
const itemClassName =
  'flex w-full items-center gap-2 rounded-sm px-3 py-3 text-left text-sm font-medium hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground sm:py-2';

type MenuLink = {
  to: string;
  label: string;
  icon: LucideIcon;
  badge?: ReactNode;
};

/**
 * The signed-in user's account menu: a button that shows and hides a list of
 * links (the disclosure pattern for site navigation, so the links stay plain
 * links). Closes on Escape (focus returns to the button), on a click or tap
 * outside, when focus leaves it, and after navigating or signing out.
 */
const AccountMenu = ({ user }: { user: User }) => {
  const { t } = useTranslation('auth');
  const queryClient = useQueryClient();
  const location = useLocation();
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // The path the menu was opened on: navigating anywhere closes it, without
  // an effect that resets state.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const isOpen = openedOn === location.pathname;
  const close = () => setOpenedOn(null);
  // Outstanding work as an owner: shown on the menu button (visible while
  // the menu is closed) and on the link that leads to it.
  const pendingCount = usePendingApplicationCount();
  const pendingBadge = <PendingApplicationsBadge count={pendingCount} />;

  // Errors are shown by the global mutation toast.
  const logoutMutation = useMutation({
    mutationFn: () => logout(),
    onSuccess: () => {
      setCurrentUser(queryClient, null);
      toast.success(t('logout.success'));
    },
  });

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpenedOn(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenedOn(null);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Tabbing out of the menu closes it, so it never hides the page behind.
  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      close();
    }
  };

  const links: MenuLink[] = [
    { to: '/my-pets', label: t('menu.myPets'), icon: PawPrint },
    { to: '/pets/new', label: t('menu.addPet'), icon: Plus },
    {
      to: '/applications',
      label: t('menu.applications'),
      icon: ClipboardList,
      badge: pendingBadge,
    },
    { to: '/messages', label: t('menu.messages'), icon: MessagesSquare },
    { to: `/users/${user._id}`, label: t('menu.profile'), icon: UserRound },
    // Shown to admins only for convenience; the API decides access.
    ...(user.role === 'admin'
      ? [{ to: '/admin', label: t('adminLink'), icon: ShieldCheck }]
      : []),
  ];

  return (
    // Small screens: the panel is positioned against the header row (not
    // this container) and spans its width, so it never leaves the viewport
    // wherever the button ends up. From `sm`, a dropdown under the button.
    <div ref={containerRef} className="sm:relative" onBlur={handleBlur}>
      <Button
        ref={buttonRef}
        variant="ghost"
        size="sm"
        aria-expanded={isOpen}
        aria-controls={menuId}
        onClick={() => setOpenedOn(isOpen ? null : location.pathname)}
        className="max-w-56"
      >
        <UserRound aria-hidden="true" />
        <span className="sr-only">{t('menu.label')}: </span>
        {/* Still part of the button's name on small screens. */}
        <span className="truncate max-sm:sr-only">{user.name}</span>
        {pendingBadge}
        <ChevronDown
          aria-hidden="true"
          className={cn('transition-transform', isOpen && 'rotate-180')}
        />
      </Button>

      <div
        id={menuId}
        hidden={!isOpen}
        className="absolute inset-x-4 top-full z-40 mt-2 rounded-md border bg-card p-1 shadow-raised sm:left-auto sm:right-0 sm:w-60"
      >
        {/* The button shows only an icon on small screens. */}
        <p className="break-words border-b px-3 pb-2 pt-1 text-sm text-muted-foreground sm:hidden">
          {t('menu.signedInAs', { name: user.name })}
        </p>
        <nav aria-label={t('menu.label')}>
          <ul>
            {links.map(({ to, label, icon: Icon, badge }) => (
              <li key={to}>
                <NavLink to={to} end className={itemClassName} onClick={close}>
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  {label}
                  {badge && <span className="ml-auto">{badge}</span>}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="my-1 border-t" />
        <button
          type="button"
          className={itemClassName}
          disabled={logoutMutation.isPending}
          onClick={() => {
            close();
            logoutMutation.mutate();
          }}
        >
          <LogOut aria-hidden="true" className="size-4 shrink-0" />
          {t('logout.button')}
        </button>
      </div>
    </div>
  );
};

const UserMenu = () => {
  const { t } = useTranslation('auth');
  const { data: currentUser, isPending } = useCurrentUser();

  // Avoid flashing "Sign in" while the session is being checked.
  if (isPending) {
    return null;
  }

  if (!currentUser) {
    return (
      <nav className="flex items-center gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link to="/login">{t('login.link')}</Link>
        </Button>
        <Button asChild size="sm">
          <Link to="/register">{t('register.link')}</Link>
        </Button>
      </nav>
    );
  }

  return <AccountMenu user={currentUser} />;
};

export { UserMenu };
