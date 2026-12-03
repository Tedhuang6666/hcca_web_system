import type {
  SecurityReportCreate,
  SecurityReportFormOut,
  SecurityReportOut,
  SecurityReportStatus,
  SecurityReportUpdate,
} from "../types";
import { get, patch, post } from "./core";

export const securityReportsApi = {
  form: () => get<SecurityReportFormOut>("/security-reports/form"),
  submit: (body: SecurityReportCreate) =>
    post<SecurityReportOut>("/security-reports/submit", body),
  adminList: (status?: SecurityReportStatus | "") =>
    get<SecurityReportOut[]>(
      `/security-reports/admin${status ? `?status=${encodeURIComponent(status)}` : ""}`,
    ),
  adminUpdate: (id: string, body: SecurityReportUpdate) =>
    patch<SecurityReportOut>(`/security-reports/admin/${encodeURIComponent(id)}`, body),
};
