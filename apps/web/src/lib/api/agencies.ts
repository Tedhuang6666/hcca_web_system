import type {
  AgencyCalendarTopicCreate, AgencyCalendarTopicOut, AgencyEntryCreate, AgencyEntryOut, AgencyEntryUpdate, AgencyManageOut, AgencyProfileAdminUpdate,
  AgencyProfileCreate, AgencyProfileOut, AgencyProfileUpdate, CalendarEventOut, GoogleCalendarEventOut, GoogleCalendarEventReference, GoogleCalendarEventUpdate,
} from "../types";
import { get, post, patch, put, del } from "./core";

// ── 自治機關專頁維護 ─────────────────────────────────────────────────────────

const manage = (id: string) => `/agencies/manage/${encodeURIComponent(id)}`;

export const agenciesApi = {
  manageable: () => get<AgencyManageOut[]>("/agencies/manage"),
  calendar: (start: string, end: string) => get<CalendarEventOut[]>(`/agencies/calendar?${new URLSearchParams({ start, end }).toString()}`),
  calendarAudience: () => get<string[]>("/agencies/calendar/audience"),
  googleCalendarStatus: () => get<{ connected: boolean; email: string | null }>("/agencies/google-calendar/status"),
  disconnectGoogleCalendar: () => del<void>("/agencies/google-calendar/connection"),
  readGoogleCalendarEvent: (id: string, body: GoogleCalendarEventReference) => post<GoogleCalendarEventOut>(`${manage(id)}/google-calendar/event/read`, body),
  updateGoogleCalendarEvent: (id: string, body: GoogleCalendarEventUpdate) => post<void>(`${manage(id)}/google-calendar/event`, body),
  create: (body: AgencyProfileCreate) => post<AgencyProfileOut>("/agencies/manage", body),
  update: (id: string, body: AgencyProfileUpdate) => patch<AgencyProfileOut>(manage(id), body),
  adminUpdate: (id: string, body: AgencyProfileAdminUpdate) =>
    patch<AgencyProfileOut>(`${manage(id)}/admin`, body),
  remove: (id: string) => del<void>(manage(id)),
  entries: (id: string) => get<AgencyEntryOut[]>(`${manage(id)}/entries`),
  calendarTopics: (id: string) => get<AgencyCalendarTopicOut[]>(`${manage(id)}/calendar-topics`),
  createCalendarTopic: (id: string, body: AgencyCalendarTopicCreate) => post<AgencyCalendarTopicOut>(`${manage(id)}/calendar-topics`, body),
  updateCalendarTopic: (id: string, topicId: string, body: AgencyCalendarTopicCreate) => put<AgencyCalendarTopicOut>(`${manage(id)}/calendar-topics/${encodeURIComponent(topicId)}`, body),
  createEntry: (id: string, body: AgencyEntryCreate) =>
    post<AgencyEntryOut>(`${manage(id)}/entries`, body),
  updateEntry: (id: string, entryId: string, body: AgencyEntryUpdate) =>
    patch<AgencyEntryOut>(`${manage(id)}/entries/${encodeURIComponent(entryId)}`, body),
  updateEntryOccurrence: (id: string, entryId: string, day: string, body: AgencyEntryUpdate) =>
    post<AgencyEntryOut>(`${manage(id)}/entries/${encodeURIComponent(entryId)}/occurrences/${encodeURIComponent(day)}`, body),
  deleteEntry: (id: string, entryId: string) =>
    del<void>(`${manage(id)}/entries/${encodeURIComponent(entryId)}`),
};
