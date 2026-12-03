import { describe, expect, it } from "vitest";
import { excludeDismissedMatches } from "@/lib/items";

describe("dismissed matches", () => {
  it("filters closed lost/found pairs without hiding other matches for the same report", () => {
    const matches = [
      { lost_id: "lost-1", found_id: "found-1", score: 0.9 },
      { lost_id: "lost-1", found_id: "found-2", score: 0.8 },
      { lost_id: "lost-2", found_id: "found-1", score: 0.7 },
    ];
    const dismissed = [{ lost_id: "lost-1", found_id: "found-1" }];

    expect(excludeDismissedMatches(matches, dismissed)).toEqual([
      { lost_id: "lost-1", found_id: "found-2", score: 0.8 },
      { lost_id: "lost-2", found_id: "found-1", score: 0.7 },
    ]);
  });
});
