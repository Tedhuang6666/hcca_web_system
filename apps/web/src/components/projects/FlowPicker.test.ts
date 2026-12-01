import { describe, expect, it } from "vitest";
import { flowDate } from "./FlowPicker";

describe("flowDate", () => {
  it("counts days back from the key date and shows ranges", () => {
    expect(flowDate("2026-12-19", 0, 1)).toBe("12/19（六）");
    expect(flowDate("2026-12-19", -47, 10)).toBe("11/2（一）–11/11（三）");
  });
});
