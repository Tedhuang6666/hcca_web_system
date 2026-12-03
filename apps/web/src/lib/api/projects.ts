import type {
  ProjectCalendarSyncOut,
  ProjectCreate,
  ProjectFlowApply,
  ProjectLinkCreate,
  ProjectListItem,
  ProjectMilestoneIn,
  ProjectOut,
  ProjectStepIn,
  ProjectTemplateOut,
  ProjectUpdate,
} from "../types";
import { del, get, patch, post, put } from "./core";

const base = (id: string) => `/projects/${encodeURIComponent(id)}`;

export const projectsApi = {
  list: (includeClosed = false) =>
    get<ProjectListItem[]>(`/projects${includeClosed ? "?include_closed=true" : ""}`),
  templates: () => get<ProjectTemplateOut[]>("/projects/templates"),
  get: (id: string) => get<ProjectOut>(base(id)),
  create: (body: ProjectCreate) => post<ProjectOut>("/projects", body),
  update: (id: string, body: ProjectUpdate) => patch<ProjectOut>(base(id), body),
  remove: (id: string) => del<void>(base(id)),
  setMilestones: (id: string, body: ProjectMilestoneIn[]) => put<ProjectOut>(`${base(id)}/milestones`, body),
  setSteps: (id: string, body: ProjectStepIn[]) => put<ProjectOut>(`${base(id)}/steps`, body),
  setStepDone: (id: string, stepId: string, done: boolean) =>
    patch<ProjectOut>(`${base(id)}/steps/${encodeURIComponent(stepId)}`, { done }),
  addLink: (id: string, body: ProjectLinkCreate) => post<ProjectOut>(`${base(id)}/links`, body),
  removeLink: (id: string, linkId: string) =>
    del<ProjectOut>(`${base(id)}/links/${encodeURIComponent(linkId)}`),
  applyFlow: (id: string, body: ProjectFlowApply) => post<ProjectOut>(`${base(id)}/flow`, body),
  adoptCalendar: (id: string) => post<ProjectOut>(`${base(id)}/adopt-calendar`, {}),
  adoptCalendarEntry: (id: string, entryId: string) =>
    post<ProjectOut>(`${base(id)}/calendar-entries/${encodeURIComponent(entryId)}`, {}),
  discover: (id: string) => post<ProjectOut>(`${base(id)}/discover`, {}),
  syncCalendar: (id: string, publish = false) =>
    post<ProjectCalendarSyncOut>(`${base(id)}/calendar-sync${publish ? "?publish=true" : ""}`, {}),
};
