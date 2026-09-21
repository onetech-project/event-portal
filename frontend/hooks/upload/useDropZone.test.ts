import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useDropZone } from "./useDropZone";

function dragEvent(files: File[] = []) {
  return {
    preventDefault: vi.fn(),
    dataTransfer: { files: files as unknown as FileList },
  } as unknown as React.DragEvent;
}

const png = () => new File(["x"], "proof.png", { type: "image/png" });

describe("useDropZone", () => {
  it("hands over a dropped file", () => {
    const onFile = vi.fn();
    const { result } = renderHook(() => useDropZone(onFile));

    act(() => result.current.dropProps.onDrop(dragEvent([png()])));

    expect(onFile).toHaveBeenCalledTimes(1);
    expect((onFile.mock.calls[0][0] as File).name).toBe("proof.png");
  });

  /**
   * Without preventDefault the browser navigates away to display the dropped
   * file, and the half-finished sale goes with it.
   */
  it("stops the browser from opening the file instead", () => {
    const { result } = renderHook(() => useDropZone(vi.fn()));
    const over = dragEvent();
    const drop = dragEvent([png()]);

    act(() => result.current.dropProps.onDragOver(over));
    act(() => result.current.dropProps.onDrop(drop));

    expect(over.preventDefault).toHaveBeenCalled();
    expect(drop.preventDefault).toHaveBeenCalled();
  });

  /**
   * `dragleave` fires when the pointer crosses onto a CHILD, so a boolean makes
   * the highlight flicker as the cursor passes over the icon and the label
   * inside the zone. Counting enter/leave pairs is what stops that.
   */
  it("stays highlighted while the pointer moves over its own children", () => {
    const { result } = renderHook(() => useDropZone(vi.fn()));

    act(() => result.current.dropProps.onDragEnter(dragEvent()));
    expect(result.current.isOver).toBe(true);

    // Entering a child fires enter-then-leave in that order.
    act(() => result.current.dropProps.onDragEnter(dragEvent()));
    act(() => result.current.dropProps.onDragLeave(dragEvent()));
    expect(result.current.isOver).toBe(true);

    act(() => result.current.dropProps.onDragLeave(dragEvent()));
    expect(result.current.isOver).toBe(false);
  });

  it("takes only the first of several dropped files", () => {
    const onFile = vi.fn();
    const { result } = renderHook(() => useDropZone(onFile));

    act(() =>
      result.current.dropProps.onDrop(dragEvent([png(), png(), png()])),
    );

    expect(onFile).toHaveBeenCalledTimes(1);
  });

  it("ignores a drop carrying nothing", () => {
    const onFile = vi.fn();
    const { result } = renderHook(() => useDropZone(onFile));

    act(() => result.current.dropProps.onDrop(dragEvent([])));

    expect(onFile).not.toHaveBeenCalled();
  });

  /**
   * After a rejected file the operator's likeliest next action is to choose the
   * same one again having fixed it. Without clearing the input, `change` never
   * fires a second time and the click appears to do nothing.
   */
  it("lets the same file be chosen twice", () => {
    const onFile = vi.fn();
    const { result } = renderHook(() => useDropZone(onFile));
    const target = { files: [png()] as unknown as FileList, value: "C:\\fake" };

    act(() =>
      result.current.inputProps.onChange({
        target,
      } as unknown as React.ChangeEvent<HTMLInputElement>),
    );

    expect(onFile).toHaveBeenCalledTimes(1);
    expect(target.value).toBe("");
  });
});
