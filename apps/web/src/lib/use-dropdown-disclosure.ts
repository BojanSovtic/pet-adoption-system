import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type RefObject,
} from 'react';
import { useLocation } from 'react-router-dom';

type DropdownDisclosure = {
  isOpen: boolean;
  toggle: () => void;
  close: () => void;
  /** On the element that holds the button and the panel. */
  containerRef: RefObject<HTMLDivElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** `onBlur` of the container. */
  handleBlur: (event: FocusEvent<HTMLDivElement>) => void;
};

/**
 * A toolbar button that shows and hides a panel (the disclosure pattern, so
 * the panel's links and buttons stay ordinary ones). Closes on Escape (focus
 * returns to the button), on a click or tap outside, when focus leaves it,
 * and after navigating.
 */
export const useDropdownDisclosure = (): DropdownDisclosure => {
  const location = useLocation();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // The path it was opened on: navigating anywhere closes it, without an
  // effect that resets state.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const isOpen = openedOn === location.pathname;
  const close = () => setOpenedOn(null);
  const toggle = () => setOpenedOn(isOpen ? null : location.pathname);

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

  // Tabbing out closes it, so it never hides the page behind.
  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      close();
    }
  };

  return { isOpen, toggle, close, containerRef, buttonRef, handleBlur };
};
