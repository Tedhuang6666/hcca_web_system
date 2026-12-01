import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AnnouncementOut, CalendarEventOut, CatalogCategoryOut, CatalogProductOut, PublicSiteBundleOut } from "@/lib/types";
import { shiftDateByMonths, taipeiDate } from "@/lib/calendar";
import HomeContent, { HomeEntrySection } from "./HomeContent";


const urgent: AnnouncementOut = {
  id: "notice-1", title: "校園活動預購公告", audience_type: "all", author_id: "author",
  author_name: "班聯會", created_at: "2026-11-01T08:00:00Z", updated_at: "2026-11-01T08:00:00Z",
  published_at: "2026-11-01T08:00:00Z", is_published: true, is_urgent: true,
  urgent_until: null, org_id: null, content: {}, media: [], audience_members: [], audience_orgs: [],
  link_label: "前往預購", link_url: "/shop", show_on_every_visit: false,
};
const product: CatalogProductOut = {
  id: "bag", name: "活動紀念袋", price: 100, status: "active", stock_quantity: 10,
  is_unlimited: false, purchase_allowed: true, has_variants: false,
  has_option_surcharge: false,};
const category: CatalogCategoryOut = {
  id: "event", name: "校園活動", sort_order: 0, products: [product],
  series: [{ id: "series", name: "紀念品", sort_order: 0, products: [product] }],
};
const props = {
  bundle: null, announcements: [], urgentAnnouncement: null, openSurveys: [],
  catalog: [], shopUnavailable: false,
};

it("shows an urgent announcement once and keeps its configured destination", () => {
  render(<HomeContent {...props} urgentAnnouncement={urgent} announcements={[urgent]} />);
  expect(screen.getAllByRole("link", { name: urgent.title })).toHaveLength(1);
  expect(screen.getByRole("link", { name: urgent.title })).toHaveAttribute("href", "/shop");
});

it("does not promote an announcement whose urgent deadline has passed", () => {
  const expired = { ...urgent, urgent_until: "2000-01-01T00:00:00Z" };
  render(<HomeContent {...props} urgentAnnouncement={expired} announcements={[expired]} />);
  expect(screen.queryByText(urgent.title)).not.toBeInTheDocument();
  expect(screen.getByText("目前沒有新公告")).toBeVisible();
});

it("features the newest regular announcement once when there is no urgent notice", () => {
  const older = { ...urgent, id: "older", title: "較早的公告", is_urgent: false, link_url: null };
  const newer = { ...older, id: "newer", title: "較新的公告", published_at: "2026-11-02T08:00:00Z" };
  render(<HomeContent {...props} announcements={[older, newer]} />);
  expect(screen.getByRole("heading", { name: newer.title })).toBeVisible();
  expect(screen.getAllByRole("link", { name: newer.title })).toHaveLength(1);
  expect(screen.getByRole("link", { name: newer.title })).toHaveAttribute("href", "/news/newer");
  expect(screen.getByRole("link", { name: /較早的公告/ })).toHaveAttribute("href", "/news/older");
});

it("lists only upcoming calendar events in the ticker, never announcements", () => {
  const event = (id: string, date: string, title: string) =>
    ({ id, date, end_date: null, title, source: "agency", source_name: "學生議會", url: null }) as CalendarEventOut;
  const today = taipeiDate(new Date());
  const addDays = (day: string, amount: number) => {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return date.toISOString().slice(0, 10);
  };
  const cutoff = shiftDateByMonths(today, 1);
  const internal = { ...event("internal", addDays(today, 1), "幹部會議"), show_in_ticker: false };
  const ranged = { ...event("range", addDays(today, 5), "校慶活動"), end_date: addDays(today, 8) };
  render(<HomeContent {...props} announcements={[urgent]} calendarEvents={[
    event("past", "2000-01-01", "已結束的常會"),
    event("next", addDays(today, 2), "下一次常會"),
    event("cutoff", cutoff, "一個月內最後一天"),
    event("outside", addDays(cutoff, 1), "超出一個月的行程"),
    ranged, internal,
  ]} />);
  const ticker = screen.getByRole("region", { name: "近期日程" });
  expect(within(ticker).getAllByText("下一次常會").length).toBeGreaterThan(0);
  expect(within(ticker).getAllByText("一個月內最後一天").length).toBeGreaterThan(0);
  expect(within(ticker).queryByText("已結束的常會")).not.toBeInTheDocument();
  expect(within(ticker).queryByText("超出一個月的行程")).not.toBeInTheDocument();
  expect(within(ticker).queryByText("幹部會議")).not.toBeInTheDocument();
  expect(within(ticker).getAllByText("校慶活動").length).toBeGreaterThan(0);
  expect(within(ticker).queryByText(urgent.title)).not.toBeInTheDocument();
});

it("distinguishes an unavailable announcement service from an empty list", () => {
  render(<HomeContent {...props} announcementsAvailable={false} />);
  expect(screen.getByRole("alert")).toHaveTextContent("無法取得最新公告");
  expect(screen.getByRole("button", { name: "重新載入" })).toBeVisible();
  expect(screen.queryByText("目前沒有新公告")).not.toBeInTheDocument();
});

describe("activity products", () => {
  it("lists a product once even when it belongs to a category and series", () => {
    render(<HomeContent {...props} catalog={[category]} />);
    expect(screen.getAllByRole("link", { name: /活動紀念袋/ })).toHaveLength(1);
  });
  it("provides four distinct products for the mobile grid", () => {
    const products = Array.from({ length: 5 }, (_, index) => ({
      ...product, id: `product-${index}`, name: `商品 ${index + 1}`,
    }));
    render(<HomeContent {...props} catalog={[{
      ...category, products,
      series: [{ ...category.series[0], products: [products[0], products[1]] }],
    }]} />);
    const destinations = screen.getAllByRole("link")
      .map((link) => link.getAttribute("href"))
      .filter((href) => href?.startsWith("/shop?product="));
    expect(destinations).toEqual(products.slice(0, 4).map((item) => `/shop?product=${item.id}`));
  });
  it("hides the product section when the shop is unavailable", () => {
    render(<HomeContent {...props} catalog={[category]} shopUnavailable />);
    expect(screen.queryByRole("heading", { name: "活動商品" })).not.toBeInTheDocument();
  });
});

it("honors hidden and renamed common services from the site configuration", () => {
  const bundle: PublicSiteBundleOut = {
    featured_officers: [], link_categories: [], links: [], nav_pages: [],
    settings: {
      id: "site", created_at: "2026-11-01T08:00:00Z", updated_at: "2026-11-01T08:00:00Z",
      site_title: "班聯會", hero_title: "班聯會", about_title: "關於班聯會", about_body_md: "",
      cta_href: "/news", cta_label: "公告", public_database_label: "公開資料",
      theme_config: { nav: { items: { petitions: { hidden: true }, "public-db": { label: "自治資料" } } } },
    },
  };
  render(<HomeEntrySection bundle={bundle} />);
  expect(screen.queryByRole("link", { name: "陳情中心" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "自治資料" })).toHaveAttribute("href", "/public");
});

it("shows the requested common services in order with the petition center destination", () => {
  render(<HomeEntrySection bundle={null} />);
  expect(screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]))
    .toEqual([
      ["學生陳情", "/petitions"],
      ["商品訂購", "/shop"],
      ["公開資料", "/public"],
      ["文章專欄", "/articles"],
    ]);
});
