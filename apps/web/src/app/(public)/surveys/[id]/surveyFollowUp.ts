import type {
  EmailMessageCreate,
  EmailRecipientVariableInput,
  PositionSummary,
  SurveyAnswerOut,
  SurveyQuestionOut,
  SurveyResponseAdminItem,
} from "@/lib/types";
import { clip, emailDraft, escapeHtml } from "@/lib/email-drafts";

const DISPLAY_TYPES = new Set(["section_text", "page_break", "image", "video"]);
const MAX_KEY_LENGTH = 60;
const MAX_RANK_KEYS = 10;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SurveyVariable = {
  key: string;
  questionId: string;
  /** 排序題的第 N 順位（1 起算）；undefined 代表整題答案。 */
  rank?: number;
};

export type SurveyAnswerFilter = { questionId: string; value: string } | null;

export type FollowUpRecipient = EmailRecipientVariableInput & { responseId: string };

export type PositionAssignmentRow = {
  responseId: string;
  userId: string;
  name: string;
  answer: string;
  positionId: string;
  include: boolean;
};

export function answerableQuestions(questions: SurveyQuestionOut[]): SurveyQuestionOut[] {
  return questions.filter(question => !DISPLAY_TYPES.has(question.question_type));
}

/** 每一題對應一個信件變數（以題目文字為名）；排序題另提供各順位變數。 */
export function surveyVariables(questions: SurveyQuestionOut[]): SurveyVariable[] {
  const used = new Set<string>(["姓名", "電子郵件"]);
  const unique = (base: string) => {
    const trimmed = base.replace(/\s+/g, " ").trim().slice(0, MAX_KEY_LENGTH) || "題目";
    let key = trimmed;
    for (let index = 2; used.has(key); index += 1) key = `${trimmed.slice(0, MAX_KEY_LENGTH - 3)}_${index}`;
    used.add(key);
    return key;
  };
  return answerableQuestions(questions).flatMap(question => {
    const whole: SurveyVariable = { key: unique(question.question_text), questionId: question.id };
    if (question.question_type !== "ranking") return [whole];
    const rankCount = Math.min(question.options?.length ?? 0, MAX_RANK_KEYS);
    const ranks = Array.from({ length: rankCount }, (_, index): SurveyVariable => ({
      key: unique(`${whole.key}第${index + 1}順位`),
      questionId: question.id,
      rank: index + 1,
    }));
    return [whole, ...ranks];
  });
}

export function answerText(question: SurveyQuestionOut | undefined, answer: SurveyAnswerOut | undefined): string {
  if (!answer) return "";
  const values = answer.answer_options ?? [];
  if (question?.question_type === "multi_text" || question?.question_type === "single_grid") {
    return (question.options ?? [])
      .map((label, index) => values[index]?.trim() ? `${label}：${values[index]}` : "")
      .filter(Boolean)
      .join("\n") || answer.answer_text || "";
  }
  const joined = values.length ? values.join("、") : answer.answer_text ?? "";
  return answer.other_text ? `${joined}（${answer.other_text}）` : joined;
}

function variableValue(variable: SurveyVariable, question: SurveyQuestionOut | undefined, answer?: SurveyAnswerOut) {
  if (variable.rank !== undefined) return answer?.answer_options?.[variable.rank - 1] ?? "";
  return answerText(question, answer);
}

function matchesFilter(response: SurveyResponseAdminItem, filter: SurveyAnswerFilter): boolean {
  if (!filter || !filter.value) return true;
  const answer = response.answers?.find(item => item.question_id === filter.questionId);
  if (!answer) return false;
  return (answer.answer_options ?? []).includes(filter.value) || answer.answer_text?.trim() === filter.value;
}

/**
 * 填答內容由外部填寫：寄信時會先代入再轉 Markdown，因此跳脫能組成連結、
 * 圖片或 HTML 的字元，讓「[點我](網址)」只會顯示成文字。
 */
export function plainText(value: string): string {
  return value.replace(/[\\`[\]<>]/g, char => `\\${char}`);
}

function contactEmail(response: SurveyResponseAdminItem, emailQuestionIds: Set<string>): string | null {
  if (response.respondent_email) return response.respondent_email;
  for (const answer of response.answers ?? []) {
    const value = answer.answer_text?.trim() ?? "";
    if (emailQuestionIds.has(answer.question_id) && EMAIL_PATTERN.test(value)) return value;
  }
  return null;
}

/** 每位填答者只取最新一份；沒有帳號時改用填答 email。 */
export function buildFollowUpRecipients(
  responses: SurveyResponseAdminItem[],
  questions: SurveyQuestionOut[],
  selected: SurveyVariable[],
  filter: SurveyAnswerFilter,
): { recipients: FollowUpRecipient[]; unreachable: number } {
  const questionsById = new Map(questions.map(question => [question.id, question]));
  const emailQuestionIds = new Set(
    questions.filter(question => question.validation_rule === "email").map(question => question.id),
  );
  const latestFirst = [...responses].sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  const seen = new Set<string>();
  const recipients: FollowUpRecipient[] = [];
  let unreachable = 0;
  for (const response of latestFirst) {
    if (!matchesFilter(response, filter)) continue;
    const email = response.respondent_id ? null : contactEmail(response, emailQuestionIds);
    const identity = response.respondent_id ?? email?.toLowerCase();
    if (!identity) {
      unreachable += 1;
      continue;
    }
    if (seen.has(identity)) continue;
    seen.add(identity);
    const answers = new Map((response.answers ?? []).map(answer => [answer.question_id, answer]));
    const variables = Object.fromEntries(selected.map(variable => [
      variable.key,
      plainText(variableValue(variable, questionsById.get(variable.questionId), answers.get(variable.questionId))),
    ]));
    recipients.push({
      responseId: response.id,
      user_id: response.respondent_id ?? null,
      email: response.respondent_id ? null : email,
      name: response.respondent_name ?? null,
      variables,
    });
  }
  return { recipients, unreachable };
}

export function buildSurveyEmailDraft(
  surveyTitle: string,
  recipients: EmailRecipientVariableInput[],
  selected: SurveyVariable[],
  extraVariables: { key: string; label: string }[] = [],
  intro = `感謝您填寫「${surveyTitle}」。`,
): EmailMessageCreate {
  const recipientInputs: EmailRecipientVariableInput[] = recipients.map(recipient => ({
    user_id: recipient.user_id,
    email: recipient.email,
    name: recipient.name,
    variables: recipient.variables,
  }));
  const definitions = [
    ...extraVariables.map(item => ({ key: item.key, label: item.label, required: false, default_value: "" })),
    ...selected.map(variable => ({ key: variable.key, label: variable.key, required: false, default_value: "" })),
  ];
  const lines = definitions.map(definition => `<p>${escapeHtml(definition.label)}：{{ ${definition.key} }}</p>`);
  return emailDraft({
    subject: clip(`【${surveyTitle}】`, 255),
    heading: clip(surveyTitle, 200),
    body: [`<p>{{ 姓名 }} 您好：</p>`, `<p>${escapeHtml(intro)}</p>`, ...lines].join(""),
    recipients: {
      user_ids: recipientInputs.flatMap(recipient => recipient.user_id ? [recipient.user_id] : []),
      position_ids: [],
      org_ids: [],
      external_emails: [],
      include_all: false,
      include_school: false,
    },
    variable_definitions: definitions,
    recipient_variables: recipientInputs,
    preview_variables: recipientInputs[0]?.variables ?? {},
    preview_recipient: recipientInputs[0] ?? null,
  });
}

const normalize = (value: string) => value.replace(/\s+/g, "").toLowerCase();

/** 依答案預選職位：答案與職位名或「組織＋職位」相符者優先，其次為答案包含組織名的唯一職位。 */
export function suggestPositionAssignments(
  responses: SurveyResponseAdminItem[],
  questions: SurveyQuestionOut[],
  questionId: string,
  positions: PositionSummary[],
): PositionAssignmentRow[] {
  const question = questions.find(item => item.id === questionId);
  const active = positions.filter(position => position.org_is_active !== false);
  const suggest = (answer: string): string => {
    const target = normalize(answer);
    if (!target) return "";
    const exact = active.find(position =>
      normalize(position.name) === target || normalize(`${position.org_name}${position.name}`) === target);
    if (exact) return exact.id;
    const byOrg = active.filter(position =>
      normalize(position.org_name) && target.includes(normalize(position.org_name)));
    return byOrg.length === 1 ? byOrg[0].id : "";
  };
  const latestFirst = [...responses].sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  const seen = new Set<string>();
  const rows: PositionAssignmentRow[] = [];
  for (const response of latestFirst) {
    if (!response.respondent_id || seen.has(response.respondent_id)) continue;
    seen.add(response.respondent_id);
    const answer = response.answers?.find(item => item.question_id === questionId);
    const display = question?.question_type === "ranking"
      ? answer?.answer_options?.[0] ?? ""
      : answerText(question, answer);
    const positionId = suggest(display);
    rows.push({
      responseId: response.id,
      userId: response.respondent_id,
      name: response.respondent_name || response.respondent_email || "未命名填答者",
      answer: display,
      positionId,
      include: Boolean(positionId),
    });
  }
  return rows;
}
