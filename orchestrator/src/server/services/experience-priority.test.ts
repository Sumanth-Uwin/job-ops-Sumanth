import { describe, expect, it } from "vitest";
import {
  computeStoredExperiencePriority,
  detectExperiencePriorityFromText,
} from "./experience-priority";

const detect = (title: string, jobDescription?: string, jobLevel?: string) =>
  detectExperiencePriorityFromText({ title, jobDescription, jobLevel });

describe("detectExperiencePriorityFromText", () => {
  it.each([
    ["New Grad Software Engineer"],
    ["Software Engineer, New Graduate 2027"],
    ["Graduate Program - Data Analyst"],
    ["Junior Developer"],
    ["Software Engineering Intern"],
    ["Entry-Level Analyst"],
  ])("treats %s as entry level", (title) => {
    expect(detect(title)).toBe("entry_level");
  });

  it("uses an entry-level job level", () => {
    expect(detect("Software Engineer", "Build things.", "Internship")).toBe(
      "entry_level",
    );
  });

  it.each([
    "A graduate degree is required.",
    "Graduate studies in Computer Science required.",
    "Bachelor's or graduate degree in a related field.",
  ])("does not treat '%s' as entry level", (description) => {
    expect(detect("Software Engineer", description)).toBeNull();
  });

  it("does not match intern inside other words", () => {
    expect(
      detect("International Sales Manager", "Internal tooling."),
    ).toBeNull();
  });

  it("chooses the minimum years when several requirements appear", () => {
    expect(
      detect(
        "Backend Engineer",
        "3+ years of experience required. 5+ years preferred.",
      ),
    ).toBe("3_plus_years");
    expect(
      detect("Engineer", "8+ years leading teams, or 5+ years in Go."),
    ).toBe("5_plus_years");
  });

  it("uses the lower bound of a range", () => {
    expect(detect("Engineer", "4-5 years of experience")).toBe("4_5_years");
    expect(detect("Engineer", "1 to 2 years of experience")).toBe("1_2_years");
  });

  it.each([
    ["5 or more years of experience", "5_plus_years"],
    ["10+ years of experience", "8_plus_years"],
    ["0-1 years of experience", "entry_level"],
  ])("maps '%s' to %s", (description, expected) => {
    expect(detect("Engineer", description)).toBe(expected);
  });

  it("ignores years that are not requirements", () => {
    expect(
      detect("Engineer", "Founded 30 years ago, our company is 150 years old."),
    ).toBeNull();
  });

  it("prefers explicit years over entry phrasing in the description", () => {
    expect(
      detect("Senior Engineer", "6+ years. You will mentor junior engineers."),
    ).toBe("5_plus_years");
  });

  it("returns null for empty input", () => {
    expect(detect("")).toBeNull();
  });
});

describe("computeStoredExperiencePriority", () => {
  it("returns unknown when nothing is detected", () => {
    expect(
      computeStoredExperiencePriority({
        title: "Engineer",
        jobDescription: "Build things.",
      }),
    ).toBe("unknown");
  });

  it("returns the detected category", () => {
    expect(computeStoredExperiencePriority({ title: "Junior Engineer" })).toBe(
      "entry_level",
    );
  });
});
