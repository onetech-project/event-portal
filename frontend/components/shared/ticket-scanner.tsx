"use client";

import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToastSlot } from "@/hooks/useToastSlot";

/**
 * One ticket identifier, entered either way.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE KEYBOARD IS NOT A FALLBACK HERE (spec 027 FR-075, FR-096).
 *
 * This was `components/super-admin/ticket/qr-scanner.tsx`, which owned a camera
 * and nothing else — the door's manual field lived in `TicketGate` beside it,
 * and the two reached the API by separate calls. Three workspaces now need the
 * same pairing, and copying that arrangement twice more is how they drift: the
 * camera path picks up a trim the typed path lacks, or one of them starts
 * upper-casing.
 *
 * So both paths converge on a single `submit`, and the decoded text is written
 * into the same input a person would have typed into. That is what makes the
 * two equal rather than merely both present, and it is what the test asserts —
 * a scan and a keystroke must produce byte-identical calls.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * This component never talks to the API. It hands a code to its caller, which
 * owns the lookup, the pending state and the refusal — because what a code
 * MEANS differs per workspace (the door admits, the till credits) and only the
 * caller knows.
 */
export type TicketScannerProps = {
  /** Receives the trimmed code. Called for a scan and for a keystroke alike. */
  onSubmit: (code: string) => void;
  /** Accessible name for the form, so a caller's tests can address it. */
  formLabel: string;
  /** The keyboard path's submit button. */
  submitLabel: string;
  /**
   * The camera control's label. FR-075 fixes the till's wording at
   * "SCAN TICKET NOW"; the door's reads "Scan QR code". Hence a prop.
   */
  scanLabel: string;
  fieldLabel?: string;
  placeholder?: string;
  stopLabel?: string;
  /** Shown on the submit button while the caller is busy. */
  pendingLabel?: string;
  /** The caller's in-flight state; disables both paths. */
  pending?: boolean;
  /** The caller's objection to the last code, shown against the field. */
  error?: string | null;
  autoFocus?: boolean;
};

export function TicketScanner({
  onSubmit,
  formLabel,
  submitLabel,
  scanLabel,
  fieldLabel = "Ticket code",
  placeholder = "ABC234DEFG",
  stopLabel = "Stop camera",
  pendingLabel,
  pending = false,
  error = null,
  autoFocus = false,
}: Readonly<TicketScannerProps>) {
  const [code, setCode] = useState("");
  const [active, setActive] = useState(false);
  // A camera that would not start is TOASTED (spec 026 FR-016b, amended
  // 2026-09-24): a line under the scan button pushed the result card below it
  // down the page. One per scanner, so a second failure replaces the first.
  const cameraToast = useToastSlot();

  // The one way out of this component. Both paths call it, and neither does
  // anything to the code the other does not.
  const submit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || pending) return;
    setCode(trimmed);
    onSubmit(trimmed);
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(code);
        }}
        aria-label={formLabel}
        className="space-y-4"
      >
        <Field label={fieldLabel} error={error ?? undefined}>
          <Input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder={placeholder}
            autoFocus={autoFocus}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className="font-mono tracking-widest"
          />
        </Field>

        <Button type="submit" disabled={pending || code.trim() === ""}>
          {pending && pendingLabel ? pendingLabel : submitLabel}
        </Button>
      </form>

      <CameraCapture
        active={active}
        label={scanLabel}
        stopLabel={stopLabel}
        disabled={pending}
        onToggle={() => {
          cameraToast.dismiss();
          setActive((on) => !on);
        }}
        onDecode={(text) => {
          setActive(false);
          submit(text);
        }}
        onFailure={() => {
          toast.error(
            "Could not start the camera. Check the browser's camera permission, or type the code instead.",
            { id: cameraToast.next() },
          );
          setActive(false);
        }}
      />
    </div>
  );
}

/**
 * The camera half, kept unexported.
 *
 * It is a separate component because its effect has a lifecycle the form does
 * not — start, decode once, stop — and folding that into the parent would
 * re-run it on every keystroke. It stays in this file because
 * `one-component-per-file` counts EXPORTS, and because a camera with no way to
 * type is precisely the arrangement this module exists to abolish.
 */
function CameraCapture({
  active,
  label,
  stopLabel,
  disabled,
  onToggle,
  onDecode,
  onFailure,
}: Readonly<{
  active: boolean;
  label: string;
  stopLabel: string;
  disabled: boolean;
  onToggle: () => void;
  onDecode: (text: string) => void;
  onFailure: () => void;
}>) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);

  // The effect must depend on `active` alone — a camera that restarted on every
  // keystroke in the field above would be unusable — but it must still call the
  // CURRENT callbacks, not the ones captured when the camera started. A ref
  // separates the two: the effect's identity is stable, its behaviour is fresh.
  const handlers = useRef({ onDecode, onFailure });
  // Written in an effect, not during render: `react-hooks/refs` refuses the
  // latter, and it is right to — a ref mutated while rendering is invisible to
  // React's own scheduling. No dependency array, so it runs after every render
  // and the camera's async callbacks always see the current pair.
  useEffect(() => {
    handlers.current = { onDecode, onFailure };
  });

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    const reader = new BrowserQRCodeReader();

    void reader
      .decodeFromVideoDevice(
        undefined,
        videoRef.current ?? undefined,
        (result) => {
          if (!result) return;
          // Stop immediately: without this the same badge decodes repeatedly
          // and fires a burst of identical lookups.
          controlsRef.current?.stop();
          handlers.current.onDecode(result.getText());
        },
      )
      .then((controls) => {
        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
      })
      .catch(() => {
        handlers.current.onFailure();
      });

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [active]);

  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={onToggle}
      >
        {active ? stopLabel : label}
      </Button>

      {active ? (
        <video
          ref={videoRef}
          className="w-full rounded-lg border bg-black"
          muted
          playsInline
        >
          <track kind="captions" />
        </video>
      ) : null}
    </div>
  );
}
