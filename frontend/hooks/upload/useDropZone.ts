"use client";

import { useCallback, useRef, useState } from "react";

/**
 * A file drop target: drag-and-drop, click-to-browse, one file.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A HOOK AND NOT `react-dnd`.
 *
 * `react-dnd` is built for dragging elements WITHIN a page — sortable lists,
 * kanban columns — and carries a backend abstraction, a context provider and a
 * monitor API to do it. Accepting a file from the operating system needs four
 * native events and a hidden `<input type="file">`; none of that library's
 * surface applies, and pulling it in would add a dependency whose fraction we
 * use is roughly zero.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `dragCounter` is the part worth understanding. `dragleave` fires when the
 * pointer crosses onto a CHILD element, so tracking a boolean makes the
 * highlight flicker as the cursor moves over the icon and the label inside the
 * zone. Counting enter/leave pairs instead means the state only clears when the
 * pointer has genuinely left the target.
 */
export function useDropZone(onFile: (file: File) => void): {
  /** Spread onto the drop target. */
  dropProps: {
    onDragEnter: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDragOver: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
  /** Spread onto the hidden file input. */
  inputProps: {
    ref: React.RefObject<HTMLInputElement | null>;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  };
  /** Opens the system file picker. */
  browse: () => void;
  /** True while a file is being dragged over the target. */
  isOver: boolean;
} {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragCounter = useRef(0);
  const [isOver, setIsOver] = useState(false);

  const take = useCallback(
    (files: FileList | null) => {
      const file = files?.[0];
      // ONE file. The proof is a photo of one payment screen, and silently
      // taking the first of several dropped would attach something the operator
      // did not choose.
      if (file) onFile(file);
    },
    [onFile],
  );

  return {
    dropProps: {
      onDragEnter: (e) => {
        e.preventDefault();
        dragCounter.current += 1;
        setIsOver(true);
      },
      onDragLeave: (e) => {
        e.preventDefault();
        dragCounter.current -= 1;
        if (dragCounter.current <= 0) {
          dragCounter.current = 0;
          setIsOver(false);
        }
      },
      // Both preventDefaults are REQUIRED and neither is decoration: without
      // them the browser navigates away to display the dropped file, losing
      // the half-finished sale.
      onDragOver: (e) => e.preventDefault(),
      onDrop: (e) => {
        e.preventDefault();
        dragCounter.current = 0;
        setIsOver(false);
        take(e.dataTransfer?.files ?? null);
      },
    },
    inputProps: {
      ref: inputRef,
      onChange: (e) => {
        take(e.target.files);
        // Cleared so choosing the SAME file twice fires `change` again — after
        // a rejected file the operator's likeliest next action is to pick it
        // again having fixed it, and without this nothing would happen.
        e.target.value = "";
      },
    },
    browse: () => inputRef.current?.click(),
    isOver,
  };
}
