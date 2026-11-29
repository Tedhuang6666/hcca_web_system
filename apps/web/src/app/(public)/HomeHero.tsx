import type { CSSProperties } from "react";
import { headers } from "next/headers";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import ActivityImage from "@/components/gallery/ActivityImage";
import { BRANDING } from "@/lib/branding";
import { galleryDate, readActivityAlbums } from "@/lib/public-activity-albums";
import { sanitizeCustomCss } from "@/lib/sanitize";
import type { PublicSiteBundleOut } from "@/lib/types";
import HomeHeroScene from "./HomeHeroScene";

const LEGACY_SUBTITLES = new Set([
  "連結學生、整理公共資訊，讓資訊能被更多人看見",
  "查看正在發生的事件，並表達你的意見！",
  "學生自治 / 校園活動 / 公開資訊",
  BRANDING.platformName,
]);

export default async function HomeHero({ bundle }: { bundle: PublicSiteBundleOut | null }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const settings = bundle?.settings;
  const configuredTitle = settings?.hero_title?.trim();
  const title = configuredTitle && configuredTitle !== BRANDING.platformName && configuredTitle !== BRANDING.orgName
    ? configuredTitle
    : BRANDING.orgShortName;
  const configuredSubtitle = settings?.hero_subtitle?.trim();
  const subtitle = configuredSubtitle && !LEGACY_SUBTITLES.has(configuredSubtitle)
    ? configuredSubtitle
    : "";
  const activity = readActivityAlbums(settings ? settings.homepage_blocks : null).find((album) => album.photos.length > 0);
  const photos = activity ? [...activity.photos.filter((photo) => photo.featured), ...activity.photos.filter((photo) => !photo.featured)] : [];
  // The built-in album opens on the closer action shot; edited albums retain their order.
  if (settings && settings.homepage_blocks?.activity_gallery === undefined) {
    const actionIndex = photos.findIndex((photo) => photo.src === "/images/activities/welcome/team-games.webp");
    if (actionIndex > 0) photos.unshift(...photos.splice(actionIndex, 1));
  }

  return (
    <>
      {settings?.custom_css && (
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: sanitizeCustomCss(settings.custom_css) }} />
      )}
      <section className="public-home-hero" aria-labelledby="campus-title">
        <HomeHeroScene>
          <div className="campus-folio">
            <span>HCCA</span>
            <span>{BRANDING.orgName}</span>
          </div>
          <div className="campus-masthead-copy">
            <h1 id="campus-title" className={title === BRANDING.orgShortName ? "campus-title-single-line" : undefined}>
              <span className="sr-only">{title}</span>
              {/* 逐字植字：每個字依序落入行內，讀屏只讀上方完整標題。 */}
              <span className="campus-title-set" aria-hidden="true">
                {Array.from(title).map((char, index) => (
                  <span key={index} style={{ "--char": Math.min(index, 16) } as CSSProperties}>{char}</span>
                ))}
              </span>
            </h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {activity && photos.length > 0 && (
            <Link href={"/gallery/" + activity.id} className="campus-hero-activity" aria-label={activity.title + "活動紀錄與攝影集"}>
              <span className="campus-hero-photo">
                <ActivityImage photos={photos} sizes="(min-width: 1232px) 1200px, 100vw" preload />
              </span>
              <span className="campus-hero-activity-caption">
                {activity.date && (
                  <span className="campus-event-meta">
                    <time dateTime={activity.date}>{galleryDate(activity.date)}</time>
                  </span>
                )}
                <strong className="campus-event-title">{activity.title}</strong>
                <span className="campus-event-link">活動紀錄 / 攝影集<ArrowRight size={18} aria-hidden /></span>
              </span>
            </Link>
          )}
        </HomeHeroScene>
      </section>
    </>
  );
}
