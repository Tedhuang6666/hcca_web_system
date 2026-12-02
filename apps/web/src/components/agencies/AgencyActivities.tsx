import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { dateRange, dayParts } from "@/components/agencies/AgencySchedule";
import { STATUS_META, TYPE_META } from "@/components/projects/projectMeta";
import { taipeiTime } from "@/lib/calendar";
import type { AgencyActivityItem } from "@/lib/types";

export function activityHref(slug: string, id: string): string {
  return `/agencies/${encodeURIComponent(slug)}/activities/${encodeURIComponent(id)}`;
}

export function isEnded(activity: AgencyActivityItem, today: string): boolean {
  if (activity.next_on) return false;
  return ["completed", "canceled"].includes(activity.status) || Boolean(activity.ends_on && activity.ends_on < today);
}

export function ActivityStatus({ status }: { status: string }) {
  return (
    <span className={status === "active" ? "agency-status" : status === "canceled" ? "agency-status is-muted" : undefined}>
      {STATUS_META[status]?.label ?? status}
    </span>
  );
}

/** 機關底下的活動：進行中的列出下一個日程，已結束的收成精簡清單。 */
export default function AgencyActivities({ activities, slug, today }: {
  activities: AgencyActivityItem[]; slug: string; today: string;
}) {
  const current = activities
    .filter((activity) => !isEnded(activity, today))
    .sort((a, b) => (a.next_on ?? "9999").localeCompare(b.next_on ?? "9999") || a.title.localeCompare(b.title, "zh-TW"));
  const ended = activities
    .filter((activity) => isEnded(activity, today))
    .sort((a, b) => (b.ends_on ?? "").localeCompare(a.ends_on ?? ""));

  return (
    <>
      {current.length > 0 ? (
        <ul className="agency-activities">
          {current.map((activity) => {
            const day = activity.next_on ? dayParts(activity.next_on) : null;
            const later = activity.upcoming_count - 1;
            return (
              <li key={activity.id}>
                <Link href={activityHref(slug, activity.id)} className="agency-activity">
                  {day ? (
                    <time className="agency-activity-date" dateTime={activity.next_on ?? undefined}>
                      <span className="agency-day-num">{day.month}/{day.date}</span>
                      <span className="agency-day-weekday">週{day.weekday}</span>
                    </time>
                  ) : (
                    <span className="agency-activity-date agency-day-weekday">日期未定</span>
                  )}
                  <span className="agency-activity-body">
                    <span className="agency-activity-title">{activity.title}</span>
                    <span className="agency-meta">
                      <span>{TYPE_META[activity.project_type]?.label ?? activity.project_type}</span>
                      <ActivityStatus status={activity.status} />
                      {activity.starts_on && <span>{dateRange(activity.starts_on, activity.ends_on, today)}</span>}
                    </span>
                    {activity.next_title && (
                      <span className="agency-activity-next">
                        下一個：{activity.next_title}
                        {activity.next_starts_at ? ` ${taipeiTime(activity.next_starts_at)}` : ""}
                        {later > 0 ? `，之後還有 ${later} 個日程` : ""}
                      </span>
                    )}
                  </span>
                  <ArrowRight size={20} aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="agency-empty">目前沒有進行中的活動</p>
      )}
      {ended.length > 0 && (
        <>
          <h3 className="agency-subhead">已結束</h3>
          <ul className="agency-ended">
            {ended.map((activity) => (
              <li key={activity.id}>
                <Link href={activityHref(slug, activity.id)}>
                  <span className="agency-ended-title">{activity.title}</span>
                  <span className="agency-meta">
                    {activity.status === "canceled" && <ActivityStatus status="canceled" />}
                    {activity.starts_on && <span>{dateRange(activity.starts_on, activity.ends_on, today)}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
