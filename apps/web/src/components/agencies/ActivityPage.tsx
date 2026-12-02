import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { ActivityStatus } from "@/components/agencies/AgencyActivities";
import AgencySchedule, { dateRange, entryTime, lastDay, relativeDay, shortDate, sortEntries } from "@/components/agencies/AgencySchedule";
import { TYPE_META } from "@/components/projects/projectMeta";
import { taipeiDate } from "@/lib/calendar";
import type { AgencyActivityOut } from "@/lib/types";

// 已結束的日程超過這個數量就收起，讓接下來的日程排在前面
const PAST_COLLAPSE = 3;

export default function ActivityPage({ data }: { data: AgencyActivityOut }) {
  const { agency, activity } = data;
  const today = taipeiDate(new Date());
  const entries = sortEntries(data.entries);
  const next = entries.find((entry) => lastDay(entry) >= today);
  const past = entries.filter((entry) => lastDay(entry) < today);
  const upcoming = entries.filter((entry) => lastDay(entry) >= today);
  const agencyHref = `/agencies/${encodeURIComponent(agency.slug)}`;
  const period = dateRange(activity.starts_on, activity.ends_on, today);

  return (
    <div className="agency agency-activity-page" data-branch={agency.branch}>
      <header className="public-page-head agency-head">
        <Link href={agencyHref} className="agency-back"><ArrowLeft size={16} aria-hidden />{agency.name}</Link>
        <h1 className="agency-title">{activity.title}</h1>
        <p className="agency-meta">
          <span>{TYPE_META[activity.project_type]?.label ?? activity.project_type}</span>
          <ActivityStatus status={activity.status} />
        </p>
      </header>

      <dl className="agency-facts">
        <div>
          <dt>下一個日程</dt>
          <dd>
            {next?.occurred_on ? (
              <>
                <span>{shortDate(next.occurred_on)} {next.title}</span>
                <span className="agency-meta">{[entryTime(next), relativeDay(next.occurred_on, today)].filter(Boolean).join("・")}</span>
              </>
            ) : (
              <span className="agency-meta">{entries.length > 0 ? "日程都已結束" : "尚未排定"}</span>
            )}
          </dd>
        </div>
        {period && <div><dt>期間</dt><dd>{period}</dd></div>}
        {data.location && <div><dt>地點</dt><dd>{data.location}</dd></div>}
      </dl>

      {data.description && (
        <section className="agency-section" aria-labelledby="about-title">
          <h2 id="about-title" className="agency-section-title">活動說明</h2>
          <p className="agency-prose">{data.description}</p>
        </section>
      )}

      <section id="schedule" className="agency-section" aria-labelledby="schedule-title">
        <h2 id="schedule-title" className="agency-section-title">日程</h2>
        {entries.length === 0 && <p className="agency-empty">尚未排定日程</p>}
        {past.length >= PAST_COLLAPSE ? (
          <details className="agency-more agency-past">
            <summary>已結束的 {past.length} 個日程</summary>
            <AgencySchedule entries={past} today={today} />
          </details>
        ) : past.length > 0 && <AgencySchedule entries={past} today={today} />}
        {upcoming.length > 0 && <AgencySchedule entries={upcoming} today={today} nextId={next?.id} />}
      </section>
    </div>
  );
}
