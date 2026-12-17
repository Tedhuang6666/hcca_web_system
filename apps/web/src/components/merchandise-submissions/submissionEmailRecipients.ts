import { emailApi } from "@/lib/api";
import type { EmailComposePayload, EmailRecipientVariableInput } from "@/lib/types";
import type { VotingSubmission } from "./SubmissionAdminParts";

export async function resolveSubmissionEmailRecipients({
  isApproved,
  isModelTryout,
  itemId,
  search,
  filteredSubmissions,
}: {
  isApproved: boolean;
  isModelTryout: boolean;
  itemId: string;
  search: string;
  filteredSubmissions: VotingSubmission[];
}): Promise<{
  isWinnerList: boolean;
  variableKey: string;
  recipients: EmailRecipientVariableInput[];
}> {
  const isWinnerList = isApproved || isModelTryout;
  const recipients = isWinnerList
    ? await emailApi.recipientSources("merchandise_winners", {
        item_id: itemId || undefined,
        search: search || undefined,
      })
    : (() => {
        const seen = new Set<string>();
        return filteredSubmissions.flatMap((submission) => {
          const email = submission.submitter_email.trim().toLowerCase();
          if (!email || seen.has(email)) return [];
          seen.add(email);
          const sameSubmitter = filteredSubmissions.filter(
            (item) => item.submitter_email.trim().toLowerCase() === email,
          );
          return [{
            user_id: null,
            email: submission.submitter_email,
            name: submission.submitter_name,
            variables: {
              投稿品項: [...new Set(sameSubmitter.map((item) => item.item_name))].join("、"),
            },
          }];
        });
      })();
  return {
    isWinnerList,
    recipients,
    variableKey: isModelTryout ? "投稿品項" : isWinnerList ? "中選品項" : "投稿品項",
  };
}

export function attachSubmissionRecipients(
  draft: EmailComposePayload,
  recipients: EmailRecipientVariableInput[],
  sourceSubmission: VotingSubmission | undefined,
): void {
  draft.recipients = {
    user_ids: recipients.flatMap((recipient) => recipient.user_id ? [recipient.user_id] : []),
    position_ids: [],
    org_ids: [],
    external_emails: recipients.flatMap(
      (recipient) => !recipient.user_id && recipient.email ? [recipient.email] : [],
    ),
    include_all: false,
    include_school: false,
  };
  if (sourceSubmission) {
    draft.source_ref = {
      kind: "merchandise_winners",
      id: sourceSubmission.id,
      label: "校商投稿篩選結果",
    };
  }
}
