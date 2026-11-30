import { describe, expect, it } from "vitest";
import { safeReturnPath } from "./safe-return";

describe("safeReturnPath", () => {
  it("keeps plain internal paths", () => {
    expect(safeReturnPath("/projects/9f1c-ab")).toBe("/projects/9f1c-ab");
    expect(safeReturnPath("/surveys/abc")).toBe("/surveys/abc");
  });

  it.each(["//evil.com", "/\\evil.com", "https://evil.com", "/projects/x?next=//evil", "/projects/../admin", "/login", "", null])(
    "rejects %s",
    (value) => expect(safeReturnPath(value)).toBeNull(),
  );
});
