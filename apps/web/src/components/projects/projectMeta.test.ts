import { describe, expect, it } from "vitest";
import { fromLocalInput, nameMatches, relativeTime, toLocalInput } from "./projectMeta";

describe("projectMeta", () => {
  it("describes dates relative to Taipei days", () => {
    const now = new Date("2026-11-30T16:30:00Z"); // 台北 12/1 00:30
    expect(relativeTime("2026-12-01T01:00:00Z", now)).toBe("今天 09:00");
    expect(relativeTime("2026-12-02T01:00:00Z", now)).toBe("明天 09:00");
    expect(relativeTime("2026-12-05T01:00:00Z", now)).toBe("4 天後");
    expect(relativeTime("2026-11-28T01:00:00Z", now)).toBe("已過 3 天");
  });

  it("round-trips datetime-local values in Taipei time", () => {
    expect(toLocalInput("2026-09-03T04:15:00.000Z")).toBe("2026-09-03T12:15");
    expect(fromLocalInput("2026-09-03T12:15")).toBe("2026-09-03T04:15:00.000Z");
    expect(fromLocalInput("")).toBeNull();
  });

  it("matches related records by contained names, ignoring punctuation", () => {
    expect(nameMatches("聖誕傳情", "【聖誕傳情】預購問卷")).toBe(true);
    expect(nameMatches("第104屆校慶商品", "校慶商品")).toBe(true);
    expect(nameMatches("聖誕傳情", "校慶商品")).toBe(false);
    expect(nameMatches("會", "會議")).toBe(false);
  });
});
