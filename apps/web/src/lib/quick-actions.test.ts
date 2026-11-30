import { describe, expect, it } from "vitest";
import { visibleQuickActions } from "./quick-actions";

describe("visibleQuickActions", () => {
  it("only offers actions the viewer may perform", () => {
    const can = (code: string) => code === "email:send";
    expect(visibleQuickActions(can).map(action => action.id)).toEqual(["newEmail", "emailUnopened"]);
  });

  it("matches colloquial keywords, not only labels", () => {
    const ids = visibleQuickActions(() => true, "催款").map(action => action.id);
    expect(ids).toEqual(["paymentReminder"]);
    expect(visibleQuickActions(() => true, "開會").map(action => action.id)).toContain("newMeetingNotice");
  });
});
