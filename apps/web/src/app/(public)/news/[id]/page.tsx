import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";

import AnnouncementMarkdown from "@/components/announcements/AnnouncementMarkdown";
import PublicSiteShell from "@/components/site/PublicSiteShell";
import { BRANDING } from "@/lib/branding";
import { fetchAnnouncement, fetchPublicShellData } from "@/lib/serverFetch";
import { contentOgImagePath } from "@/lib/social-metadata";
import { breadcrumbJsonLd, organizationJsonLd } from "@/lib/structured-data";
import { absoluteUrl, excerpt, pageMetadata } from "@/lib/seo";
import { JsonLd } from "@/lib/seo-jsonld";

function markdownFromContent(content: Record<string, unknown> | null | undefined) {
  if (!content) return "";
  if (typeof content.markdown === "string") return content.markdown;
  if (typeof content.text === "string") return content.text;
  return "";
}

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> },
): Promise<Metadata> {
  const { id } = await params;
  const item = await fetchAnnouncement(id);
  const title = item?.title ?? "公告";
  const description = excerpt(markdownFromContent(item?.content), "新竹高中班聯會公開公告。");
  const path = "/news/" + encodeURIComponent(id);

  return pageMetadata({ title, description, path, imagePath: contentOgImagePath(path) });
}

export default async function PublicNewsDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [bundle, item] = await Promise.all([
    fetchPublicShellData(),
    fetchAnnouncement(id),
  ]);

  if (!item) notFound();

  const path = "/news/" + encodeURIComponent(id);
  const canonical = absoluteUrl(path);
  const description = excerpt(markdownFromContent(item.content), "新竹高中班聯會公開公告。");

  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "NewsArticle",
          "@id": canonical,
          headline: item.title,
          description,
          articleSection: item.is_urgent ? "重要公告" : "公告",
          datePublished: item.published_at ?? item.created_at,
          dateModified: item.updated_at,
          author: { "@type": "Person", name: item.author_name || BRANDING.orgShortName },
          publisher: organizationJsonLd(),
          mainEntityOfPage: canonical,
          image: absoluteUrl(contentOgImagePath(path)),
        }}
      />
      <JsonLd data={breadcrumbJsonLd([
        { name: "首頁", url: absoluteUrl("/") },
        { name: "最新公告", url: absoluteUrl("/news") },
        { name: item.title, url: canonical },
      ])} />
      <PublicSiteShell
        navPages={bundle.bundle?.nav_pages ?? []}
        settings={bundle.bundle?.settings}
        urgentAnnouncement={bundle.urgentAnnouncement}
      >
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <article className="space-y-5">
          <header className="public-page-head space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              {item.is_urgent && (
                <span className="badge" style={{ color: "var(--warning)", background: "var(--warning-dim)", borderColor: "var(--warning-border)" }}>
                  重要公告
                </span>
              )}
              <time dateTime={item.published_at ?? item.created_at}>
                {new Date(item.published_at ?? item.created_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
              </time>
              <span>{item.org_name || "全站公告"}</span>
            </div>
            <h1 className="text-3xl font-bold leading-tight">{item.title}</h1>
            {item.expires_at && (
              <p className="text-sm text-[var(--text-muted)]">
                公告截止：{new Date(item.expires_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
              </p>
            )}
            {item.author_name && <p className="text-sm text-[var(--text-muted)]">公告人：{item.author_name}</p>}
          </header>
          <div className="card p-5 md:p-7" data-reveal style={{ "--reveal-delay": "120ms" } as React.CSSProperties}>
            <AnnouncementMarkdown content={item.content} />
            {item.link_url && (
              (() => {
                const opensExternal = /^https?:\/\//.test(item.link_url);
                return (
                  <a
                    href={item.link_url}
                    className="btn btn-primary mt-6"
                    target={opensExternal ? "_blank" : undefined}
                    rel={opensExternal ? "noreferrer" : undefined}
                  >
                    {item.link_label || "前往連結"}
                    {opensExternal && <><ExternalLink size={14} aria-hidden="true" className="ml-1 inline-block align-text-top" /><span className="sr-only">（另開分頁）</span></>}
                  </a>
                );
              })()
            )}
          </div>
        </article>
      </div>
      </PublicSiteShell>
    </>
  );
}
