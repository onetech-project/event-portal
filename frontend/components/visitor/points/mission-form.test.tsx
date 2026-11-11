import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const replace = vi.hoisted(() => vi.fn());
const uploadStoryProofs = vi.hoisted(() => vi.fn());
const submitStory = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/events/manjo-2026/leaderboard/mission",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/points/upload-story-proofs", () => ({
  uploadStoryProofs: (...args: unknown[]) => uploadStoryProofs(...args),
  STORY_UPLOAD_FAILED:
    "The photos did not upload. Check the connection and try again.",
}));
vi.mock("@/services/points/visitor/submit-story", () => ({
  submitStory: (...args: unknown[]) => submitStory(...args),
}));

const { MissionForm } = await import("./mission-form");

const LANDED = {
  proofs: {
    uploads: { follow_event: "up-0", follow_platform: "up-1", story: "up-2" },
    sizes: { follow_event: 1, follow_platform: 1, story: 1 },
  },
};

function show(
  state:
    | "open"
    | "not_admitted"
    | "ended"
    | "limit_reached"
    | "off"
    | "not_started" = "open",
) {
  render(
    <>
      <MissionForm
        eventId="ev-1"
        slug="manjo-2026"
        state={state}
        pointsPerUpload="100"
        eventName="MANJO 2026"
        accounts={{
          follow_event: "manjo.expo",
          follow_platform: "manjoindonesia",
          platform_name: "Manjo",
        }}
      />
      <Toaster />
    </>,
  );
}

function attachAll() {
  const inputs = document.querySelectorAll('input[type="file"]');
  expect(inputs).toHaveLength(3);
  inputs.forEach((input, index) => {
    const file = new File(["x"], `proof-${index}.png`, { type: "image/png" });
    Object.defineProperty(file, "size", { value: 1024 });
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    fireEvent.change(input);
  });
}

/**
 * The link every claim now needs (FR-045, tightened 2026-09-22).
 *
 * It used to be optional, so most of the tests below reached a submittable form
 * with three proofs and nothing else. They call this as well now — a claim that
 * names no story is refused before any of them gets to the thing it is about.
 */
function fillLink(value = "https://instagram.com/stories/manjo.expo/1") {
  fireEvent.change(screen.getByPlaceholderText(/instagram.com\/stories/), {
    target: { value },
  });
}

const submitButton = () =>
  screen.getByRole("button", { name: "SUBMIT YOUR DATA" });

beforeEach(() => {
  replace.mockClear();
  uploadStoryProofs.mockReset().mockResolvedValue(LANDED);
  submitStory.mockReset().mockResolvedValue({
    status: "success",
    submission: { submission_id: "s1", points_awarded: "100", points: "1100" },
  });
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

afterEach(() => {
  // Real timers FIRST: `cleanup()` unmounts, and an unmount that runs while the
  // clock is still faked leaves the confirmation's pending timer behind — which
  // surfaces as the NEXT test timing out, three tests away from the cause.
  vi.useRealTimers();
  cleanup();
});

describe("MissionForm", () => {
  it("states the mission, the award and the four objectives", () => {
    show();

    /*
      THE TITLE IS THE PAGE'S NOW, not the form's (design node 548-2006,
      2026-09-16): it sits beside the back button above the card, so it is
      asserted where it is rendered — `story-mission.spec.ts` reads it in the
      browser — and this file asserts what the card itself says.
    */
    expect(
      screen.getByText(/Complete this mission to earn \+100 Points!/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("OBJECTIVE 01: FOLLOW ACCOUNTS"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("1. Proof of Following @manjo.expo"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2. Proof of Following @manjoindonesia"),
    ).toBeInTheDocument();
    expect(screen.getByText("OBJECTIVE 02: UPLOAD STORY")).toBeInTheDocument();
    expect(screen.getByText("3. Proof of Uploading Story")).toBeInTheDocument();
    expect(screen.getByText("4. Your Story Link")).toBeInTheDocument();
    // TWICE: the story proof and the link both carry the condition (FR-043),
    // and each sits inside its own parentheses, so the match is on the words.
    // THE EVENT NAMES ITSELF (FR-080): "Jive" was a literal here until
    // 2026-09-16 and is now the event's own name, with Manjo's half from the
    // environment — so this product can be sold to a second event.
    expect(screen.getAllByText(/Must tag MANJO 2026 and Manjo/)).toHaveLength(
      2,
    );
    // The hints derived from the labels (clarified 2026-09-16): a visitor is
    // never pointed at an account the line above does not name.
    expect(
      screen.getByText(
        "Screenshot showing you have followed Instagram @manjo.expo.",
      ),
    ).toBeInTheDocument();
  });

  it("asks for OUR Instagram when the event has marked no account", () => {
    /*
      The ordinary state of a new event (clarified 2026-09-16). The mission
      still asks for its three proofs — FR-043, FR-044 and FR-046 all count
      three, and so do the allowance and the API's refusal — so an unfilled
      field costs a sentence rather than a requirement. It must NOT fall back to
      Manjo's account, which would spend a proof on the same follow twice.
    */
    render(
      <MissionForm
        eventId="ev-1"
        slug="manjo-2026"
        state="open"
        pointsPerUpload="100"
        eventName="MANJO 2026"
        accounts={{
          follow_event: "",
          follow_platform: "manjoindonesia",
          platform_name: "Manjo",
        }}
      />,
    );

    expect(
      screen.getByText("1. Proof of Following our Instagram"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Screenshot showing you have followed our Instagram."),
    ).toBeInTheDocument();
    // Still three proofs, and the second still names Manjo.
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(3);
    expect(
      screen.getByText("2. Proof of Following @manjoindonesia"),
    ).toBeInTheDocument();
  });

  it("names the accounts it was given, not accounts written into the page", () => {
    // The same form for a different event: every account on screen moves.
    render(
      <MissionForm
        eventId="ev-2"
        slug="another-expo"
        state="open"
        pointsPerUpload="100"
        eventName="Another Expo"
        accounts={{
          follow_event: "another.expo",
          follow_platform: "someplatform",
          platform_name: "SomePlatform",
        }}
      />,
    );

    expect(
      screen.getByText("1. Proof of Following @another.expo"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2. Proof of Following @someplatform"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/Must tag Another Expo and SomePlatform/),
    ).toHaveLength(2);
    expect(screen.queryByText(/manjo/i)).toBeNull();
  });

  it("will not submit until all three proofs are attached", () => {
    show();
    fillLink();
    expect(submitButton()).toBeDisabled();

    attachAll();

    expect(submitButton()).not.toBeDisabled();
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE LINK IS REQUIRED (FR-045, tightened 2026-09-22).
   *
   * It was optional, and the duplicate rule is what could not survive that: one
   * story may be claimed once (FR-062), and the rule compares a key derived
   * from the link — so a claim naming no story collided with nothing, and a
   * visitor could spend a whole day's allowance on a single post by leaving
   * this box empty.
   *
   * Three proofs and no link must therefore NOT be submittable, which is the
   * exact state this asserts: it is the one a visitor reaches by following the
   * screen top to bottom and stopping at the last field.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("will not submit until the story link is given", () => {
    show();
    attachAll();

    expect(submitButton()).toBeDisabled();

    fillLink();

    expect(submitButton()).not.toBeDisabled();
  });

  /**
   * A box TYPED IN AND THEN CLEARED says why, rather than only going dead.
   *
   * A visitor with three proofs attached and an unpressable button has no way
   * to learn that the field below is the reason. An UNTOUCHED box still says
   * nothing — scolding a field nobody has reached is how a form teaches
   * somebody to ignore what it says.
   */
  it("names an emptied link box, and stays quiet about an untouched one", () => {
    show();
    attachAll();

    expect(screen.queryByText("Please enter your story link.")).toBeNull();

    fillLink();
    fillLink("");

    expect(
      screen.getByText("Please enter your story link."),
    ).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });

  it("refuses text that is not a link before anything is uploaded", async () => {
    show();
    attachAll();
    fireEvent.change(screen.getByPlaceholderText(/instagram.com\/stories/), {
      target: { value: "not a link" },
    });

    expect(submitButton()).toBeDisabled();
    expect(uploadStoryProofs).not.toHaveBeenCalled();
  });

  it("takes a link on any host (clarified 2026-09-16)", () => {
    /*
      The rule was "an Instagram Story address" and is now "a link". A visitor
      pastes what their phone's share sheet gives them — a shortlink, a
      profile, a story on another platform — and nothing is verified from it
      (FR-050), so refusing the SHAPE turned away claims for nothing.
    */
    show();
    attachAll();
    fireEvent.change(screen.getByPlaceholderText(/instagram.com\/stories/), {
      target: { value: "https://l.instagram.com/?u=abc" },
    });

    expect(submitButton()).not.toBeDisabled();
  });

  it("uploads, then submits, then confirms — and returns to the board", async () => {
    // shouldAdvanceTime: testing-library's `waitFor` polls with a real
    // setInterval; without this, fake timers never let that polling tick and
    // the wait for `submitStory` to have been called hangs until the test
    // timeout.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show();
    attachAll();
    fillLink();

    fireEvent.click(submitButton());

    await waitFor(() => expect(submitStory).toHaveBeenCalled());
    expect(uploadStoryProofs.mock.calls[0][0]).toBe("ev-1");
    expect(submitStory.mock.calls[0][1]).toMatchObject({
      follow_event: "up-0",
      follow_platform: "up-1",
      story: "up-2",
    });

    expect(await screen.findByText("Mission Completed!")).toBeInTheDocument();
    expect(screen.getByText("+100 Points")).toBeInTheDocument();
    // Nothing to press: the confirmation leaves by itself (FR-048).
    expect(screen.queryAllByRole("button")).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(replace).toHaveBeenCalledWith(
      "/events/manjo-2026/leaderboard?view=board",
    );
  });

  it("shows the API's refusal in its own words", async () => {
    submitStory.mockResolvedValue({
      status: "error",
      message: "Daily submission limit reached. You can submit again tomorrow.",
    });
    show();
    attachAll();
    fillLink();

    fireEvent.click(submitButton());

    expect(
      await screen.findByText(
        "Daily submission limit reached. You can submit again tomorrow.",
      ),
    ).toBeInTheDocument();
  });

  /*
    Spec 026 FR-016b, amended 2026-09-24. The link is the only thing with a
    place of its own — it still renders under the box. A refusal naming a
    PROOF, which has no error slot, is toasted instead of vanishing as
    "Something went wrong".
  */
  it("puts the link's refusal under the box and toasts the rest", async () => {
    submitStory.mockResolvedValue({
      status: "error",
      fieldErrors: {
        story_link: "This Instagram Story has already been submitted.",
        follow_event: "Please upload the required proof.",
      },
    });
    show();
    attachAll();
    fillLink();

    fireEvent.click(submitButton());

    const under = await screen.findByText(
      "This Instagram Story has already been submitted.",
    );
    expect(under).toHaveAttribute("role", "alert");
    expect(
      await screen.findByText("Please upload the required proof."),
    ).toBeInTheDocument();
    expect(under).not.toHaveTextContent(/required proof/);
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
  });

  // FR-054: the store is optional, and a visitor must be told that rather than
  // left with a button that does nothing. Toasted now (FR-016b, amended
  // 2026-09-24) rather than shown inline.
  it("says when uploads are unavailable", async () => {
    uploadStoryProofs.mockResolvedValue({
      error:
        "Uploads are unavailable right now. Please try again in a few minutes.",
    });
    show();
    attachAll();
    fillLink();

    fireEvent.click(submitButton());

    expect(
      await screen.findByText(
        "Uploads are unavailable right now. Please try again in a few minutes.",
      ),
    ).toBeInTheDocument();
    expect(submitStory).not.toHaveBeenCalled();
  });

  it("sends a visitor whose token expired back to identify themselves", async () => {
    uploadStoryProofs.mockResolvedValue({ error: "x", identify: true });
    show();
    attachAll();
    fillLink();

    fireEvent.click(submitButton());

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/events/manjo-2026/leaderboard?view=board&identify=1",
      ),
    );
  });

  /*
    Research R25: each state names the visitor's next step, or says plainly
    there is none — and submission is closed for all of them.
  */
  it.each([
    [
      "not_admitted",
      "This mission opens once your ticket has been scanned at the entrance.",
    ],
    ["ended", "The challenge has ended. Submissions are closed."],
    ["not_started", "The challenge hasn't started yet."],
    [
      "limit_reached",
      "Daily submission limit reached. You can submit again tomorrow.",
    ],
    ["off", "This event is not accepting story submissions."],
  ] as const)("explains %p and refuses to submit", (state, notice) => {
    show(state);

    expect(screen.getByText(notice)).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });
});
