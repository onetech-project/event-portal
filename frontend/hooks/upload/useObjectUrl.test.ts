import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { useObjectUrl } from "./useObjectUrl";

const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;
afterEach(() => {
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
});

function fileOf(name = "a.jpg"): File {
  return new File(["x"], name, { type: "image/jpeg" });
}

describe("useObjectUrl", () => {
  /*
   * Every scenario hoists its File out of the render callback.
   *
   * `renderHook(() => useObjectUrl(fileOf()))` mints a NEW File on every
   * render, so the effect's `[file]` dependency changes every time, which sets
   * state, which renders, which mints another File. That is an infinite loop,
   * and it presents as the test runner hanging rather than as a failure.
   */
  it("hands back a URL for the file", () => {
    const file = fileOf();
    const { result } = renderHook(() => useObjectUrl(file));

    expect(result.current).toMatch(/^blob:/);
  });

  it("has nothing to show when there is no file", () => {
    const { result } = renderHook(() => useObjectUrl(null));

    expect(result.current).toBeNull();
  });

  /**
   * The leak this hook exists to prevent. `createObjectURL` pins the file in
   * memory until the handle is revoked, so a preview of a 5 MB photo that is
   * never released is 5 MB held for the life of the tab.
   */
  it("releases the URL when the component goes", () => {
    const revoke = mock();
    URL.revokeObjectURL = revoke as unknown as typeof URL.revokeObjectURL;

    const file = fileOf();
    const { result, unmount } = renderHook(() => useObjectUrl(file));
    const url = result.current;
    unmount();

    expect(revoke).toHaveBeenCalledWith(url);
  });

  it("releases the old URL when the file is replaced", () => {
    const revoke = mock();
    URL.revokeObjectURL = revoke as unknown as typeof URL.revokeObjectURL;

    const { result, rerender } = renderHook(
      ({ file }: { file: File }) => useObjectUrl(file),
      { initialProps: { file: fileOf("first.jpg") } },
    );
    const first = result.current;

    rerender({ file: fileOf("second.jpg") });

    expect(revoke).toHaveBeenCalledWith(first);
    expect(result.current).not.toBe(first);
  });
});
