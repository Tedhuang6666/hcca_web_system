import { shiftMonth, taipeiDate } from "@/lib/calendar";
import {
  fetchPublicCalendar,
  fetchPublicJson,
  fetchPublicModuleStatuses,
} from "@/lib/serverFetch";
import type {
  AnnouncementOut,
  AnnouncementListItem,
  CatalogCategoryOut,
  PublicSiteBundleOut,
  SurveyListItem,
} from "@/lib/types";
import HomeContent from "./HomeContent";

export default async function DeferredHomeContent({
  bundle,
  urgentAnnouncement,
  openSurveys,
}: {
  bundle: PublicSiteBundleOut | null;
  urgentAnnouncement: AnnouncementOut | null;
  openSurveys: SurveyListItem[];
}) {
  // 本月起三個月；最後一天取第四個月的前一天。
  const calendarMonth = taipeiDate(new Date()).slice(0, 7);
  const calendarEnd = new Date(`${shiftMonth(calendarMonth, 3)}-01T00:00:00Z`);
  calendarEnd.setUTCDate(0);
  const [announcements, catalog, moduleStatuses, calendarEvents] = await Promise.all([
    fetchPublicJson<AnnouncementListItem[]>("/announcements?limit=6"),
    fetchPublicJson<CatalogCategoryOut[]>("/shop/catalog", { revalidate: 15 }),
    fetchPublicModuleStatuses(),
    fetchPublicCalendar(`${calendarMonth}-01`, calendarEnd.toISOString().slice(0, 10)),
  ]);
  const shopUnavailable = moduleStatuses.some((module) => module.id === "shop" && module.on);

  return (
    <HomeContent
      bundle={bundle}
      announcements={announcements ?? []}
      announcementsAvailable={announcements !== null}
      urgentAnnouncement={urgentAnnouncement}
      openSurveys={openSurveys}
      catalog={catalog}
      shopUnavailable={shopUnavailable}
      calendarEvents={calendarEvents}
      calendarMonth={calendarMonth}
    />
  );
}
