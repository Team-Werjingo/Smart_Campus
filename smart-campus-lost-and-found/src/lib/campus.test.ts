import { describe, expect, it } from "vitest";
import { CAMPUS_LOCATIONS, CAMPUS_LOCATIONS_BY_CAMPUS, formatCampusLocation } from "@/lib/campus";

describe("campus reporting locations", () => {
  it("keeps the existing locations for Main Campus", () => {
    expect(CAMPUS_LOCATIONS_BY_CAMPUS["Main Campus"]).toEqual(CAMPUS_LOCATIONS);
  });

  it("offers the City Campus locations", () => {
    expect(CAMPUS_LOCATIONS_BY_CAMPUS["City Campus"]).toEqual([
      "Amman Tower",
      "Faisal Academic Block",
      "HBL Academic Center",
      "Pepsi Cafe",
    ]);
  });

  it("stores the campus in City Campus report locations without changing Main Campus values", () => {
    expect(formatCampusLocation("City Campus", "Amman Tower")).toBe("City Campus - Amman Tower");
    expect(formatCampusLocation("Main Campus", "Tabba Academic Block")).toBe(
      "Tabba Academic Block",
    );
  });
});
