import { useCallback, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import { focusFirstInvalidField } from './focus-first-invalid-field';
import { getFieldErrors } from './get-error-message';

type FormValues = Record<string, unknown>;

type UseFormValidationOptions<TValues extends FormValues, TOutput> = {
  /** Messages are translation keys, translated on render with `translate`. */
  schema: z.ZodType<TOutput, TValues>;
  /** The form's current values (the form keeps its own state). */
  values: TValues;
  /**
   * The submit mutation's error. Field-level `VALIDATION_FAILED` details are
   * shown on their fields; other errors stay with the form.
   */
  serverError?: unknown;
  /**
   * Fields to re-check when another one changes or loses focus, e.g.
   * `{ password: ['confirmPassword'] }`.
   */
  dependentFields?: Partial<
    Record<keyof TValues & string, (keyof TValues & string)[]>
  >;
  translate: (key: string) => string;
};

type ServerErrorState = {
  /** The last `serverError` seen, to notice a new one. */
  seen: unknown;
  /** The error whose field details are shown. Kept when the mutation resets. */
  error: unknown;
  /** Fields edited since `error` arrived; their server message is hidden. */
  dismissed: string[];
};

/** First issue's message (a translation key) per top-level field. */
const getIssueKeys = <TField extends string>(
  error: z.ZodError,
): Partial<Record<TField, string>> => {
  const keys: Partial<Record<string, string>> = {};

  for (const issue of error.issues) {
    const field = String(issue.path[0]);

    if (!keys[field]) {
      keys[field] = issue.message;
    }
  }

  return keys;
};

/**
 * Shared validation timing for forms (see "Form validation and errors" in
 * docs/design-system.md):
 *
 * - Untouched fields show no errors. Leaving a field (blur) checks it.
 * - Submit validates every field and focuses the first invalid one.
 * - A shown error clears as soon as its field is valid (on change); a new
 *   error shows on blur or on submit, never while typing.
 * - A server field error stays until its own field is edited or the form is
 *   submitted again; a server `VALIDATION_FAILED` also focuses the field.
 *
 * Attach `formRef` to the `<form>`, call `fieldChanged` / `fieldBlurred` from
 * the controls, and `validateForSubmit` from the submit handler.
 */
export const useFormValidation = <TValues extends FormValues, TOutput>({
  schema,
  values,
  serverError,
  dependentFields,
  translate,
}: UseFormValidationOptions<TValues, TOutput>) => {
  const latestServerError = serverError ?? null;

  type Field = keyof TValues & string;

  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  // Refs, not state: they only decide what the handlers check, never what
  // renders, and the deferred blur check below reads them outside a render.
  const hasSubmitted = useRef(false);
  /** Fields the user has left at least once. */
  const touched = useRef(new Set<Field>());
  const latestValues = useRef(values);
  /** Fields left while a pointer was pressed, checked once it is released. */
  const pendingBlurs = useRef(new Set<Field>());
  const isPointerDown = useRef(false);
  // Bumped whenever the first invalid field should get focus. The effect
  // below runs after the render that shows the errors, so they are in the
  // DOM when it looks for them.
  const [focusRequest, setFocusRequest] = useState(0);
  const [server, setServer] = useState<ServerErrorState>({
    seen: latestServerError,
    error: latestServerError,
    dismissed: [],
  });

  // A new server error replaces the previous one (adjusting state while
  // rendering, so there is no extra render with stale errors). A reset
  // mutation (error back to null) keeps the field errors on screen.
  if (latestServerError !== server.seen) {
    if (latestServerError) {
      setServer({
        seen: latestServerError,
        error: latestServerError,
        dismissed: [],
      });

      if (Object.keys(getFieldErrors(latestServerError)).length > 0) {
        setFocusRequest((count) => count + 1);
      }
    } else {
      setServer({ ...server, seen: null });
    }
  }

  useEffect(() => {
    if (focusRequest > 0) {
      focusFirstInvalidField(formRef.current);
    }
  }, [focusRequest]);

  useEffect(() => {
    latestValues.current = values;
  });

  const getIssues = (candidate: TValues): Partial<Record<Field, string>> => {
    const result = schema.safeParse(candidate);

    return result.success ? {} : getIssueKeys<Field>(result.error);
  };

  const withDependents = (field: Field): Field[] => [
    field,
    ...(dependentFields?.[field] ?? []),
  ];

  /**
   * Shows or clears the error of a field the user has left, and of its
   * dependent fields once those are touched too (or the form was submitted),
   * so an untouched confirmation stays clean.
   */
  const checkLeftField = (field: Field) => {
    touched.current.add(field);

    const fields = withDependents(field).filter(
      (name) =>
        name === field || hasSubmitted.current || touched.current.has(name),
    );
    const issues = getIssues(latestValues.current);

    setErrors((current) => {
      const next = { ...current };

      for (const name of fields) {
        if (issues[name]) {
          next[name] = issues[name];
        } else {
          delete next[name];
        }
      }

      return next;
    });
  };

  // Pressing a button or link right after leaving an invalid field: an error
  // shown on that blur (which fires on press) moves the layout under the
  // pointer, the release misses the target and the click is lost. So a blur
  // during a press is checked only after the click has run.
  const latestCheckLeftField = useRef(checkLeftField);

  useEffect(() => {
    latestCheckLeftField.current = checkLeftField;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const pressed = () => {
      isPointerDown.current = true;
    };

    const released = () => {
      isPointerDown.current = false;

      if (pendingBlurs.current.size === 0) {
        return;
      }

      // The click follows the release in the same task.
      timer = setTimeout(() => {
        const fields = [...pendingBlurs.current];
        pendingBlurs.current.clear();
        fields.forEach((field) => latestCheckLeftField.current(field));
      });
    };

    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('pointerup', released, true);
    document.addEventListener('pointercancel', released, true);

    return () => {
      document.removeEventListener('pointerdown', pressed, true);
      document.removeEventListener('pointerup', released, true);
      document.removeEventListener('pointercancel', released, true);
      clearTimeout(timer);
    };
  }, []);

  /** Call on every change, with the values after the change. */
  const fieldChanged = (field: Field, nextValues: TValues) => {
    setServer((current) =>
      current.dismissed.includes(field)
        ? current
        : { ...current, dismissed: [...current.dismissed, field] },
    );

    // Only shown errors are re-checked, and only cleared: a new or different
    // message waits for blur or submit, never appears while typing.
    const shown = withDependents(field).filter((name) => errors[name]);

    if (shown.length === 0) {
      return;
    }

    const issues = getIssues(nextValues);

    setErrors((current) => {
      const next = { ...current };

      for (const name of shown) {
        if (!issues[name]) {
          delete next[name];
        }
      }

      return next;
    });
  };

  const fieldBlurred = (field: Field) => {
    if (isPointerDown.current) {
      pendingBlurs.current.add(field);
      return;
    }

    checkLeftField(field);
  };

  /**
   * Validates every field. Returns the parsed values, or `null` after showing
   * the errors and focusing the first invalid field.
   */
  const validateForSubmit = (): TOutput | null => {
    hasSubmitted.current = true;
    setServer((current) => ({ ...current, error: null, dismissed: [] }));

    const result = schema.safeParse(values);

    if (result.success) {
      setErrors({});
      return result.data;
    }

    setErrors(getIssueKeys<Field>(result.error));
    setFocusRequest((count) => count + 1);
    return null;
  };

  /** Back to the untouched state, e.g. after new values are loaded or sent. */
  const reset = useCallback(() => {
    setErrors({});
    hasSubmitted.current = false;
    touched.current.clear();
    pendingBlurs.current.clear();
    setServer((current) => ({ ...current, error: null, dismissed: [] }));
  }, []);

  const serverFieldErrors = getFieldErrors(server.error);

  /** The field's message to show: the client error first, then the server's. */
  const getError = (field: Field): string | undefined => {
    const key = errors[field];

    if (key) {
      return translate(key);
    }

    return server.dismissed.includes(field)
      ? undefined
      : serverFieldErrors[field];
  };

  return {
    formRef,
    getError,
    fieldChanged,
    fieldBlurred,
    validateForSubmit,
    reset,
  };
};
