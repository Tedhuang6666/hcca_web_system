import { describe, expect, it } from "vitest";
import type { PositionSummary, SurveyQuestionOut, SurveyResponseAdminItem } from "@/lib/types";
import {
  buildFollowUpRecipients,
  buildSurveyEmailDraft,
  suggestPositionAssignments,
  surveyVariables,
} from "./surveyFollowUp";

const question = (id: string, text: string, extra: Partial<SurveyQuestionOut> = {}) => ({
  id,
  survey_id: "s",
  question_text: text,
  question_type: "text",
  is_required: false,
  order_index: 0,
  max_value: null,
  min_value: null,
  placeholder: null,
  ...extra,
}) as SurveyQuestionOut;

const questions = [
  question("intro", "說明", { question_type: "section_text" }),
  question("class", "班級"),
  question("wish", "部門志願", { question_type: "ranking", options: ["活動部", "學權部", "設計部"] }),
  question("mail", "聯絡信箱", { validation_rule: "email" }),
];

const response = (id: string, at: string, extra: Partial<SurveyResponseAdminItem>) => ({
  id,
  submitted_at: at,
  answers: [],
  ...extra,
}) as SurveyResponseAdminItem;

const responses = [
  response("old", "2026-09-01T00:00:00Z", {
    respondent_id: "u1",
    respondent_name: "甲",
    answers: [{ id: "a0", question_id: "class", answer_text: "舊班", answer_options: [] }],
  }),
  response("new", "2026-09-02T00:00:00Z", {
    respondent_id: "u1",
    respondent_name: "甲",
    answers: [
      { id: "a1", question_id: "class", answer_text: "219", answer_options: [] },
      { id: "a2", question_id: "wish", answer_text: null, answer_options: ["學權部", "活動部"] },
    ],
  }),
  response("guest", "2026-09-03T00:00:00Z", {
    answers: [
      { id: "a3", question_id: "mail", answer_text: "guest@example.com", answer_options: [] },
      { id: "a4", question_id: "wish", answer_text: null, answer_options: ["設計部"] },
    ],
  }),
  response("anon", "2026-09-04T00:00:00Z", {}),
];

describe("surveyVariables", () => {
  it("skips display blocks and adds rank keys for ranking questions", () => {
    expect(surveyVariables(questions).map(variable => variable.key)).toEqual([
      "班級", "部門志願", "部門志願第1順位", "部門志願第2順位", "部門志願第3順位", "聯絡信箱",
    ]);
  });
});

describe("buildFollowUpRecipients", () => {
  const variables = surveyVariables(questions).filter(v => ["班級", "部門志願第1順位"].includes(v.key));

  it("keeps the latest response per respondent and falls back to the answered email", () => {
    const { recipients, unreachable } = buildFollowUpRecipients(responses, questions, variables, null);
    expect(unreachable).toBe(1);
    expect(recipients).toEqual([
      expect.objectContaining({ email: "guest@example.com", user_id: null, variables: { 班級: "", 部門志願第1順位: "設計部" } }),
      expect.objectContaining({ user_id: "u1", email: null, variables: { 班級: "219", 部門志願第1順位: "學權部" } }),
    ]);
  });

  it("filters by an answer option", () => {
    const { recipients } = buildFollowUpRecipients(
      responses, questions, variables, { questionId: "wish", value: "設計部" },
    );
    expect(recipients.map(recipient => recipient.responseId)).toEqual(["guest"]);
  });

  it("builds an editable draft that only addresses account holders through user_ids", () => {
    const { recipients } = buildFollowUpRecipients(responses, questions, variables, null);
    const draft = buildSurveyEmailDraft("儲幹<徵選>", recipients, variables, [{ key: "錄取職位", label: "錄取職位" }]);
    expect(draft.action).toBe("draft");
    expect(draft.recipients?.user_ids).toEqual(["u1"]);
    expect(draft.recipient_variables).toHaveLength(2);
    expect(draft.recipient_variables?.[0]).not.toHaveProperty("responseId");
    expect(draft.variable_definitions?.map(definition => definition.key)).toEqual(["錄取職位", "班級", "部門志願第1順位"]);
    expect(draft.body).toContain("儲幹&lt;徵選&gt;");
    expect(draft.body).toContain("{{ 部門志願第1順位 }}");
  });
});

describe("suggestPositionAssignments", () => {
  const position = (id: string, name: string, org: string) => ({
    id, name, org_name: org, org_id: org, org_is_active: true,
  }) as PositionSummary;

  it("preselects positions matched from the first choice and leaves unmatched rows for review", () => {
    const rows = suggestPositionAssignments(
      [...responses, response("u2", "2026-09-05T00:00:00Z", {
        respondent_id: "u2",
        respondent_name: "乙",
        answers: [{ id: "a5", question_id: "wish", answer_text: null, answer_options: ["外交部"] }],
      })],
      questions,
      "wish",
      [position("p1", "儲備幹部", "學權部"), position("p2", "部員", "活動部")],
    );
    expect(rows).toEqual([
      expect.objectContaining({ userId: "u2", answer: "外交部", positionId: "", include: false }),
      expect.objectContaining({ userId: "u1", answer: "學權部", positionId: "p1", include: true }),
    ]);
  });
});

describe("plainText", () => {
  it("neutralises links, images and HTML from respondents", async () => {
    const { plainText } = await import("./surveyFollowUp");
    expect(plainText("[點我](https://evil.example)")).toBe("\\[點我\\](https://evil.example)");
    expect(plainText("![x](y) <b>hi</b>")).toBe("!\\[x\\](y) \\<b\\>hi\\</b\\>");
    expect(plainText("219（高二）")).toBe("219（高二）");
  });
});
