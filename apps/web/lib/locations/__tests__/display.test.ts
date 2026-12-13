import { describe, expect, it } from "vitest";
import { withoutSingleLocationName } from "../display";

const appts = [
  { id: "a", locationName: "Main Location" },
  { id: "b", locationName: null },
];

describe("withoutSingleLocationName", () => {
  it("drops the name when the practice has one location", () => {
    expect(withoutSingleLocationName(appts, 1).map((a) => a.locationName)).toEqual([
      null,
      null,
    ]);
  });

  it("keeps names with several locations or before locations load", () => {
    expect(withoutSingleLocationName(appts, 2)).toBe(appts);
    expect(withoutSingleLocationName(appts, undefined)).toBe(appts);
    expect(withoutSingleLocationName(appts, 0)).toBe(appts);
  });
});
