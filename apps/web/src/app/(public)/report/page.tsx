import PublicSiteShell from "@/components/site/PublicSiteShell";
import { fetchPublicShellData } from "@/lib/serverFetch";
import { pageMetadata } from "@/lib/seo";

import ReportForm from "./ReportForm";

export const metadata = pageMetadata({
  title: "問題回報",
  description: "回報新竹高中班聯會數位整合系統的網站漏洞或功能錯誤。",
  path: "/report",
  type: "website",
});

export default async function ReportPage() {
  const { bundle, urgentAnnouncement } = await fetchPublicShellData();

  return (
    <PublicSiteShell
      navPages={bundle?.nav_pages ?? []}
      settings={bundle?.settings}
      urgentAnnouncement={urgentAnnouncement}
    >
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-10 sm:px-6 lg:pt-12">
        <header className="public-page-head mb-8">
          <h1 className="text-3xl font-bold">問題回報</h1>
        </header>

        <ReportForm />
      </div>
    </PublicSiteShell>
  );
}
