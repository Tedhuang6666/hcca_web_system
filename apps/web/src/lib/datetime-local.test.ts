import { describe, expect, it } from "vitest";

import { fromDateTimeLocalValue, toDateTimeLocalValue } from "./datetime-local";

describe("datetime-local conversions", () => {
  it("round-trips a local datetime through an ISO timestamp", () => {
    const value = "2026-11-30T14:35";
    const iso = fromDateTimeLocalValue(value);

    expect(iso).not.toBeNull();
    expect(toDateTimeLocalValue(iso)).toBe(value);
  });

  it("returns null or an empty value for missing or invalid input", () => {
    expect(fromDateTimeLocalValue("")).toBeNull();
    expect(toDateTimeLocalValue(null)).toBe("");
    expect(toDateTimeLocalValue("invalid timestamp")).toBe("");
  });
});
