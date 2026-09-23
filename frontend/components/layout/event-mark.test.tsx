import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EventMark } from "./event-mark";

afterEach(cleanup);

describe("EventMark", () => {
  it("shows the event's logo, named for the event", () => {
    render(<EventMark name="JIVE 2026" logoUrl="https://cdn.example/l.png" />);

    expect(screen.getByRole("img", { name: "JIVE 2026" })).toHaveAttribute(
      "src",
      "https://cdn.example/l.png",
    );
  });

  /*
    THE FALLBACK IS A MARK PLUS A NAME, NOT A NAME (spec 031 FR-007).

    The leaderboard used to render the event's name as bare text here, and the
    guest header rendered the platform's mark regardless. Neither said "this
    event has no logo" — one looked like a styling lapse, the other like the
    wrong event.
  */
  it("falls back to the icon mark and the event's name", () => {
    render(<EventMark name="JIVE 2026" logoUrl={null} />);

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("JIVE 2026")).toBeInTheDocument();
  });

  /*
    An empty string, not just null. `EventRef.LogoURL` is a Go string that
    serialises as "" when the event has none, so the leaderboard's payload
    already delivers this shape — treating only null as absent would render an
    <img src=""> that resolves to the current page.
  */
  it("treats an empty logo address as no logo", () => {
    render(<EventMark name="JIVE 2026" logoUrl="" />);

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("JIVE 2026")).toBeInTheDocument();
  });

  // For a surface that names the event elsewhere — SidebarShell's own test
  // caught the ambiguous query that showing it twice produced.
  it("can suppress the name beside the icon", () => {
    render(<EventMark name="JIVE 2026" logoUrl={null} showName={false} />);

    expect(screen.queryByText("JIVE 2026")).toBeNull();
  });

  it("applies the caller's sizing to the logo", () => {
    render(
      <EventMark
        name="JIVE 2026"
        logoUrl="https://cdn.example/l.png"
        className="h-12"
      />,
    );

    expect(screen.getByRole("img", { name: "JIVE 2026" })).toHaveClass("h-12");
  });
});
