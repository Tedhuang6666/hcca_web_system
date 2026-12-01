import Link from "next/link";
import { ArrowRight, ShoppingBag } from "lucide-react";

import PublicLoadFailure from "@/components/site/PublicLoadFailure";
import HomeCalendar from "./HomeCalendar";
import HomeTicker, { type HomeTickerItem } from "./HomeTicker";
import { calendarDateRange, shiftDateByMonths, taipeiDate } from "@/lib/calendar";
import ShopImage from "@/components/shop/ShopImage";
import { uploadUrl } from "@/lib/config";
import { isAnnouncementCutOff, isAnnouncementExpired } from "@/lib/announcement-expiration";
import { publicPageHref, resolvePublicNav } from "@/lib/publicNav";
import type {
  AnnouncementListItem,
  CalendarEventOut,
  AnnouncementOut,
  CatalogCategoryOut,
  PublicSiteBundleOut,
  SurveyListItem,
} from "@/lib/types";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

export function HomeEntrySection({ bundle }: { bundle: PublicSiteBundleOut | null }) {
  const navItems = resolvePublicNav(bundle?.settings?.theme_config);
  const services = ["petitions", "shop", "public-db", "articles"].flatMap((key) => {
    const item = navItems.find((entry) => entry.key === key);
    if (!item || item.hidden) return [];
    return [{
      ...item,
      href: key === "petitions" ? "/petitions" : item.href,
      label: key === "petitions" ? "學生陳情"
        : key === "public-db" && item.label === "公開資料庫" ? "公開資料" : item.label,
    }];
  });

  if (services.length === 0) return null;

  return (
    <section className="campus-services" aria-labelledby="campus-services-title">
      <div className="campus-section-heading">
        <h2 id="campus-services-title">常用服務</h2>
      </div>
      <nav aria-label="校園常用服務">
        {services.map((item) => (
          <Link key={item.key} href={item.href}>
            <span>{item.label}</span><ArrowRight size={22} aria-hidden />
          </Link>
        ))}
      </nav>
    </section>
  );
}

export default function HomeContent({
  bundle,
  announcements,
  announcementsAvailable = true,
  urgentAnnouncement,
  openSurveys,
  catalog,
  shopUnavailable,
  calendarEvents = null,
  calendarMonth,
}: {
  bundle: PublicSiteBundleOut | null;
  announcements: AnnouncementListItem[];
  announcementsAvailable?: boolean;
  urgentAnnouncement: AnnouncementOut | null;
  openSurveys: SurveyListItem[];
  catalog: CatalogCategoryOut[] | null;
  shopUnavailable: boolean;
  calendarEvents?: CalendarEventOut[] | null;
  calendarMonth?: string;
}) {
  const urgent = urgentAnnouncement && !isAnnouncementCutOff(urgentAnnouncement) && !isAnnouncementExpired(urgentAnnouncement)
    ? urgentAnnouncement
    : null;
  const activeAnnouncements = announcements
    .filter((item) => item.id !== urgent?.id && !isAnnouncementCutOff(item) && !isAnnouncementExpired(item))
    .sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at));
  const featuredAnnouncement = urgent ?? activeAnnouncements[0] ?? null;
  const latestAnnouncements = activeAnnouncements
    .filter((item) => item.id !== featuredAnnouncement?.id)
    .slice(0, 3);
  const articles = (bundle?.nav_pages ?? [])
    .filter((page) => page.page_kind === "article")
    .slice()
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 3);
  const featuredProducts = Array.from(new Map((catalog ?? [])
    .flatMap((category) => [
      ...category.products,
      ...category.series.flatMap((series) => series.products),
    ].map((product) => ({ ...product, categoryName: category.name })))
    .filter((product) => product.status === "active")
    .map((product) => [product.id, product])).values()).slice(0, 4);

  const today = taipeiDate(new Date());
  const tickerLastDate = shiftDateByMonths(today, 1);
  // 快訊列只列近期日程；公告只在「最新消息」出現一次。
  const tickerItems: HomeTickerItem[] = [
    ...(calendarEvents ?? [])
      .filter((event) => event.show_in_ticker !== false
        && (event.end_date ?? event.date) >= today
        && event.date <= tickerLastDate)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 8)
      .map((event) => ({
        key: `event-${event.id}`,
        date: calendarDateRange(event.date, event.end_date ?? event.date),
        label: event.title,
        href: event.url ?? undefined,
      })),
  ];

  return (
    <div className="campus-content">
      <HomeTicker items={tickerItems} />
      <section className="campus-news" aria-labelledby="campus-news-title">
        <div className="campus-section-heading">
          <h2 id="campus-news-title">最新消息</h2>
          <Link href="/news">全部公告<ArrowRight size={16} aria-hidden /></Link>
        </div>
        <div className="campus-news-layout">
          {featuredAnnouncement && (
            <article className="campus-news-lead">
              <div className="campus-meta">
                {featuredAnnouncement.is_urgent && <span className="campus-status">重要</span>}
                <time dateTime={featuredAnnouncement.published_at ?? featuredAnnouncement.created_at}>
                  {formatDate(featuredAnnouncement.published_at ?? featuredAnnouncement.created_at)}
                </time>
                <span>{featuredAnnouncement.org_name || "全站公告"}</span>
              </div>
              <h3><Link href={urgent?.link_url?.trim() || `/news/${featuredAnnouncement.id}`}>
                {featuredAnnouncement.title}
              </Link></h3>
            </article>
          )}
          <div className="campus-news-side">
            {latestAnnouncements.length > 0 ? (
              <ul className="campus-news-list">
                {latestAnnouncements.map((item) => (
                  <li key={item.id}>
                    <Link href={`/news/${item.id}`}>
                      <time dateTime={item.published_at ?? item.created_at}>
                        {formatDate(item.published_at ?? item.created_at)}
                      </time>
                      <span>{item.org_name || "全站公告"}</span>
                      <span>{item.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : announcementsAvailable && !featuredAnnouncement && <p className="campus-empty">目前沒有新公告</p>}
            {!announcementsAvailable && <PublicLoadFailure message="無法取得最新公告" />}
            {openSurveys.length > 0 && (
              <aside className="campus-participation" aria-label="校園參與">
                {openSurveys.slice(0, 2).map((survey) => (
                  <Link key={survey.id} href={`/surveys/${encodeURIComponent(survey.title)}`} className="campus-survey">
                    <span className="campus-meta">
                      {survey.closes_at ? `填答至 ${formatDate(survey.closes_at)}` : "開放填答"}
                    </span>
                    <strong>{survey.title}</strong>
                  </Link>
                ))}
              </aside>
            )}
          </div>
        </div>
      </section>

      {calendarMonth && <HomeCalendar events={calendarEvents} firstMonth={calendarMonth} />}

      <HomeEntrySection bundle={bundle} />

      {articles.length > 0 && (
        <section className="campus-stories" aria-labelledby="campus-stories-title">
          <div className="campus-section-heading">
            <h2 id="campus-stories-title">文章專欄</h2>
            <Link href="/articles">全部文章<ArrowRight size={16} aria-hidden /></Link>
          </div>
          <div className="campus-stories-layout">
            {articles.map((article, index) => {
              const coverUrl = index === 0 ? uploadUrl(article.cover_image_url) : "";
              return (
                <article key={article.id} className={`campus-story${index === 0 ? " campus-story-lead" : ""}${coverUrl ? " has-cover" : ""}`}>
                  {coverUrl && <div className="campus-story-media">
                    <ShopImage src={coverUrl} alt={article.cover_image_alt || ""} width={960} height={640}
                      sizes="(max-width: 767px) 100vw, (max-width: 1232px) 58vw, 720px" loading="lazy" />
                  </div>}
                  <div className="campus-story-copy">
                    <time className="campus-meta" dateTime={article.updated_at}>
                      更新 {formatDate(article.updated_at)}
                    </time>
                    <h3><Link href={publicPageHref(article)}>{article.title}</Link></h3>
                    {index === 0 && article.summary && <p>{article.summary}</p>}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {!shopUnavailable && featuredProducts.length > 0 && (
        <section className="campus-shop" aria-labelledby="campus-shop-title">
          <div className="campus-section-heading">
            <h2 id="campus-shop-title">活動商品</h2>
            <Link href="/shop">商品目錄<ArrowRight size={16} aria-hidden /></Link>
          </div>
          <div className="campus-product-grid">
            {featuredProducts.map((product) => {
              const imageUrl = uploadUrl(product.image_url);
              return (
                <Link key={product.id} href={`/shop?product=${product.id}`} className="campus-product">
                  <span className="campus-product-image">
                    {imageUrl ? <ShopImage src={imageUrl} alt="" width={640} height={800}
                      sizes="(max-width: 639px) 44vw, (max-width: 1023px) 30vw, 300px" loading="lazy" />
                      : <ShoppingBag size={32} aria-hidden />}
                  </span>
                  <span className="campus-meta">{product.categoryName}</span>
                  <span className="campus-product-line">
                    <strong>{product.name}</strong>
                    <span className="campus-product-price">NT$ {product.price.toLocaleString("zh-TW")}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
