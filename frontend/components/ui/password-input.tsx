"use client";

import { Eye, EyeOff } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * A password input that can show what was typed (spec 028 FR-276).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE INPUT, NOT THE FIELD — AND DO NOT PUT IT INSIDE `Field`.
 *
 * What is shared is the entry behaviour: the masked box and the eye button at
 * its right edge. The label, the leading icon and the error belong to the
 * caller, as they do for `CurrencyInput`. A caller must label it by `htmlFor`
 * (as the sign-in form's `SignInField` does), never by nesting: `Field` wraps
 * its children in a `<label>`, and a label around the eye BUTTON mislabels it
 * and makes the whole row a click target for it (research Decision 35).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## It hides itself again on submit, and nothing else hides it
 *
 * The moment that matters is a REFUSED sign-in: the form stays on screen with the
 * password in it, on a device the next person may pick up. So the component
 * subscribes to its own form's NATIVE `submit` event and returns to masked —
 * whether the attempt succeeds or not. React's `onSubmit` and react-hook-form's
 * `handleSubmit` call `preventDefault`, which does not stop the native event
 * reaching this listener, and an Enter-key submit fires it too. Any form that
 * adopts the component therefore gets the rule without wiring it.
 *
 * No timer: one would hide the password while it is still being checked, which
 * is the only thing showing it is for.
 *
 * ## The phone keyboard must not edit a revealed password
 *
 * Switched to `type="text"`, Android and iOS keyboards capitalise the first
 * letter and autocorrect the rest — and a twelve-character password from an
 * unambiguous alphabet (FR-036a) is exactly what autocorrect "fixes". So
 * `autoCapitalize`, `autoCorrect` and `spellCheck` are set ALWAYS, after the
 * caller's props, where no caller can undo them.
 *
 * `autoComplete` passes through, so a password manager keeps working whichever
 * way the field is showing.
 */
export function PasswordInput({
  className,
  ref,
  ...props
}: React.ComponentProps<"input">) {
  const [revealed, setRevealed] = React.useState(false);
  const inner = React.useRef<HTMLInputElement | null>(null);

  /*
    Both refs: react-hook-form's `register` hands a callback ref, and this
    component needs the element to find its form. React 19 passes `ref` as an
    ordinary prop, so the two are merged here rather than through a helper.
  */
  const merged = React.useCallback(
    (node: HTMLInputElement | null) => {
      inner.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  React.useEffect(() => {
    const form = inner.current?.form;
    if (!form) return;
    const hide = () => setRevealed(false);
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  return (
    <span className="relative flex w-full items-center">
      <input
        {...props}
        ref={merged}
        type={revealed ? "text" : "password"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={cn(className, "pr-11")}
      />
      <button
        // A button inside a form submits unless told otherwise — and pressing
        // the eye must never sign anyone in.
        type="button"
        aria-label={revealed ? "Hide password" : "Show password"}
        onClick={() => setRevealed((shown) => !shown)}
        className="absolute right-4 text-[#9ca3af] transition-colors hover:text-white"
      >
        {revealed ? (
          <EyeOff aria-hidden className="size-4" />
        ) : (
          <Eye aria-hidden className="size-4" />
        )}
      </button>
    </span>
  );
}
