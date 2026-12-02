import { unstable_cache } from "next/cache";

import type {
  AnnouncementListItem,
  AnnouncementOut,
  DocumentListItem,
  PublicSiteBundleOut,
  PublicSitePageOut,
  PartnerTagOut,
  RegulationListItem,
  SurveyOut,
  SurveyListItem,
} from "./types";
import type { PartnerBusinessDirectoryItem } from "./api/partner-map";
import type { UnifiedMapItem } from "./partner-map-types";
import type { ModuleStatusPublic } from "./api/system";
import { serverApiUrl } from "./config";
import { isAnnouncementCutOff, isAnnouncementExpired } from "./announcement-expiration";

export const PUBLIC_REVALIDATE_SECONDS = 300;
const PUBLIC_FETCH_TIMEOUT_MS = 5_000;

export type PublicFetchResult<T> = {
  data: T | null;
  status: number | null;
};

async function fetchPublicApi(input: string): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PUBLIC_FETCH_TIMEOUT_MS);

  try {
    return await fetch(input, { cache: "no-store", signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

// Root layouts are dynamic because the CSP nonce is generated per request. Keep
// public API data cacheable independently so dynamic HTML does not force a cold
// backend request on every page view.
const fetchCachedPublicJson = unstable_cache(
  async (path: string): Promise<unknown> => {
    const response = await fetchPublicApi(serverApiUrl(path));
    if (!response.ok) throw new Error(`Public API request failed: ${response.status}`);
    return response.json();
  },
  ["hcca-public-api-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS },
);
const fetchCachedLivePublicJson = unstable_cache(
  async (path: string): Promise<unknown> => {
    const response = await fetchPublicApi(serverApiUrl(path));
    if (!response.ok) throw new Error(`Public API request failed: ${response.status}`);
    return response.json();
  },
  ["hcca-public-live-api-v1"],
  { revalidate: 15 },
);
const fetchCachedPublicRegulations = unstable_cache(
  async (): Promise<RegulationListItem[]> => {
    const response = await fetchPublicApi(serverApiUrl("/regulations"));
    if (!response.ok) throw new Error(`Public API request failed: ${response.status}`);
    return response.json() as Promise<RegulationListItem[]>;
  },
  ["hcca-public-regulations-v2"],
  { revalidate: 15, tags: ["public-regulations"] },
);

async function getCachedPublicJson<T>(path: string, live = false): Promise<T | null> {
  try {
    const fetcher = live ? fetchCachedLivePublicJson : fetchCachedPublicJson;
    return (await fetcher(path)) as T;
  } catch {
    return null;
  }
}

export function fetchPublicJson<T>(
  path: string,
  options: { revalidate?: number } = {},
): Promise<T | null> {
  return getCachedPublicJson<T>(path, options.revalidate === 15);
}

// A cached public read intentionally degrades to null so most index pages can
// keep rendering. Detail routes need to distinguish a confirmed 404 from a
// transient cache/API failure before they choose a 404 response.
export async function fetchPublicJsonResult<T>(path: string): Promise<PublicFetchResult<T>> {
  try {
    const response = await fetchPublicApi(serverApiUrl(path));
    if (!response.ok) return { data: null, status: response.status };
    return { data: await response.json() as T, status: response.status };
  } catch {
    return { data: null, status: null };
  }
}

export async function fetchPublicBundle(): Promise<PublicSiteBundleOut | null> {
  return getCachedPublicJson<PublicSiteBundleOut>("/site/public");
}

export async function fetchLivePublicLinkTree(): Promise<
  Pick<PublicSiteBundleOut, "links" | "link_categories"> | null
> {
  const { data } = await fetchPublicJsonResult<PublicSiteBundleOut>("/site/public");
  return data ? { links: data.links, link_categories: data.link_categories } : null;
}

export async function fetchAnnouncements(limit = 100): Promise<AnnouncementListItem[]> {
  return (await getCachedPublicJson<AnnouncementListItem[]>(`/announcements?limit=${limit}`)) ?? [];
}

export async function fetchPublicDocuments(
  params: { limit?: number; offset?: number } = {},
): Promise<DocumentListItem[] | null> {
  const search = new URLSearchParams();
  if (params.limit !== undefined) search.set("limit", String(params.limit));
  if (params.offset !== undefined) search.set("offset", String(params.offset));

  // 公文摘要可在建立後編輯；使用短快取避免公開列表長時間停留在舊資料。
  return fetchPublicJson<DocumentListItem[]>(`/documents?${search.toString()}`, { revalidate: 15 });
}

export async function fetchPublicRegulations(): Promise<RegulationListItem[]> {
  try {
    return await fetchCachedPublicRegulations();
  } catch {
    return [];
  }
}

export async function fetchPublicSurveys(status?: string): Promise<SurveyListItem[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";

  return (await getCachedPublicJson<SurveyListItem[]>(`/surveys/public${query}`)) ?? [];
}

export async function fetchPublicSurveysResult(
  status?: string,
): Promise<PublicFetchResult<SurveyListItem[]>> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const path = `/surveys/public${query}`;
  const cached = await getCachedPublicJson<SurveyListItem[]>(path);
  if (cached !== null) return { data: cached, status: 200 };
  return fetchPublicJsonResult<SurveyListItem[]>(path);
}

export async function fetchPublicSurvey(id: string): Promise<SurveyOut | null> {
  return getCachedPublicJson<SurveyOut>(`/surveys/public/${encodeURIComponent(id)}`);
}

export async function fetchPublicPartnerMapData(): Promise<{
  initialItems: UnifiedMapItem[];
  initialContactBusinesses: PartnerBusinessDirectoryItem[];
  initialTags: PartnerTagOut[];
}> {
  const fetchJson = async <T>(path: string): Promise<T> => {
    return (await getCachedPublicJson<T>(path)) ?? ([] as T);
  };

  const [initialItems, initialContactBusinesses, initialTags] = await Promise.all([
    fetchJson<UnifiedMapItem[]>("/partner-map?limit=300"),
    fetchJson<PartnerBusinessDirectoryItem[]>("/partner-map/directory"),
    fetchJson<PartnerTagOut[]>("/partner-map/tags"),
  ]);

  return { initialItems, initialContactBusinesses, initialTags };
}

export async function fetchActiveUrgentAnnouncement(): Promise<AnnouncementOut | null> {
  const item = await getCachedPublicJson<AnnouncementOut | null>("/announcements/active-urgent");
  return item && (isAnnouncementCutOff(item) || isAnnouncementExpired(item)) ? null : item;
}

export async function fetchPublicShellData(): Promise<{
  bundle: PublicSiteBundleOut | null;
  urgentAnnouncement: AnnouncementOut | null;
}> {
  const [bundle, urgentAnnouncement] = await Promise.all([
    fetchPublicBundle(),
    fetchActiveUrgentAnnouncement(),
  ]);
  return { bundle, urgentAnnouncement };
}

export async function fetchPublicModuleStatuses(): Promise<ModuleStatusPublic[]> {
  return (await getCachedPublicJson<ModuleStatusPublic[]>("/system/module-status", true)) ?? [];
}

export async function fetchPublicAgencies(): Promise<import("./types").AgencyListItem[]> {
  return (await fetchPublicJson<import("./types").AgencyListItem[]>("/agencies", { revalidate: 30 })) ?? [];
}

export async function fetchPublicAgency(slug: string): Promise<import("./types").AgencyPublicOut | null> {
  return fetchPublicJson<import("./types").AgencyPublicOut>(`/agencies/${encodeURIComponent(slug)}`, { revalidate: 30 });
}

export async function fetchPublicActivity(slug: string, id: string): Promise<import("./types").AgencyActivityOut | null> {
  return fetchPublicJson<import("./types").AgencyActivityOut>(
    `/agencies/${encodeURIComponent(slug)}/activities/${encodeURIComponent(id)}`, { revalidate: 30 },
  );
}

export async function fetchPublicCalendar(start: string, end: string): Promise<import("./types").CalendarEventOut[] | null> {
  const search = new URLSearchParams({ start, end });
  return fetchPublicJson<import("./types").CalendarEventOut[]>(`/agencies/calendar?${search.toString()}`, { revalidate: 300 });
}

export async function fetchPublicProposal(id: string): Promise<import("./types").CouncilProposalPublicOut | null> {
  return fetchPublicJson<import("./types").CouncilProposalPublicOut>(`/agencies/council-proposals/${encodeURIComponent(id)}`, { revalidate: 30 });
}

export async function fetchPublicPage(slug: string): Promise<PublicSitePageOut | null> {
  return fetchPublicJson<PublicSitePageOut>(`/site/pages/${encodeURIComponent(slug)}`, { revalidate: 15 });
}

export async function fetchAnnouncement(id: string): Promise<import("./types").AnnouncementOut | null> {
  const item = await getCachedPublicJson<import("./types").AnnouncementOut>(
    `/announcements/${encodeURIComponent(id)}`,
  );
  return item && isAnnouncementCutOff(item) ? null : item;
}
