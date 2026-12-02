import "../../../agencies.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import ActivityPage from "@/components/agencies/ActivityPage";
import PublicSiteShell from "@/components/site/PublicSiteShell";
import { pageMetadata } from "@/lib/seo";
import { fetchPublicActivity, fetchPublicShellData } from "@/lib/serverFetch";

type Params = { params: Promise<{ slug: string; id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, id } = await params;
  const data = await fetchPublicActivity(slug, id);
  if (!data) return {};
  return pageMetadata({
    title: `${data.activity.title}｜${data.agency.name}`,
    description: data.description || `${data.agency.name}「${data.activity.title}」的日程與說明。`,
    path: `/agencies/${encodeURIComponent(slug)}/activities/${encodeURIComponent(id)}`,
    type: "website",
  });
}

export default async function AgencyActivityPage({ params }: Params) {
  const { slug, id } = await params;
  const [{ bundle, urgentAnnouncement }, data] = await Promise.all([
    fetchPublicShellData(),
    fetchPublicActivity(slug, id),
  ]);
  if (!data) notFound();

  return (
    <PublicSiteShell
      navPages={bundle?.nav_pages ?? []}
      settings={bundle?.settings}
      urgentAnnouncement={urgentAnnouncement}
    >
      <ActivityPage data={data} />
    </PublicSiteShell>
  );
}
