import { describe, expect, it } from "vitest";
import { isCanadianLocation } from "../src/canada";

describe("isCanadianLocation", () => {
  it.each([
    "Toronto, ON",
    "Vancouver, BC, Canada",
    "Remote - Canada",
    "Montréal, QC",
    "Ottawa",
    "Calgary, AB",
    "Waterloo",
  ])("accepts %s", (location) => {
    expect(isCanadianLocation(location)).toBe(true);
  });

  it.each([
    "San Francisco, CA",
    "London, UK",
    "Remote",
    "On-site in Berlin",
    "",
  ])("rejects %s", (location) => {
    expect(isCanadianLocation(location)).toBe(false);
  });

  it("does not read the word 'on' in 'on-site' as Ontario", () => {
    expect(isCanadianLocation("Hybrid, on-site")).toBe(false);
  });
});
