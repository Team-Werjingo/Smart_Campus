import { beforeEach, describe, expect, it } from "vitest";
import { dismissMatchForUser, getDismissedMatchKeys } from "@/lib/items";

describe("dismissed matches", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("remembers a dismissed match for the current user", () => {
    dismissMatchForUser("user-1", "lost-1", "found-1");

    expect(getDismissedMatchKeys("user-1")).toEqual(["lost-1:found-1"]);
  });

  it("does not duplicate dismissed matches", () => {
    dismissMatchForUser("user-1", "lost-1", "found-1");
    dismissMatchForUser("user-1", "lost-1", "found-1");

    expect(getDismissedMatchKeys("user-1")).toEqual(["lost-1:found-1"]);
  });

  it("keeps dismissed matches scoped to each account", () => {
    dismissMatchForUser("user-1", "lost-1", "found-1");

    expect(getDismissedMatchKeys("user-2")).toEqual([]);
  });
});
