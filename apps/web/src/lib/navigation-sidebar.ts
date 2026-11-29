import type { NavEntry, NavSection } from "./navigation";

function isSection(entry: NavEntry): entry is NavSection {
  return "heading" in entry;
}

export function filterSidebarNavEntries(
  entries: NavEntry[],
  adminCatalogIds: ReadonlySet<string>,
  adminSection: NavSection,
): NavEntry[] {
  const visibleEntries: NavEntry[] = [];
  let placedAdminSection = false;
  let collapsedAdminTool = false;
  for (const entry of entries) {
    const items = isSection(entry) ? entry.items : [entry];
    const kept = items.filter((item) => item.id !== "adminDashboard" && !adminCatalogIds.has(item.id));
    if (kept.length < items.length) collapsedAdminTool = true;
    if (kept.length > 0) visibleEntries.push(isSection(entry) ? { ...entry, items: kept } : entry);
    if (!placedAdminSection && items.some((item) => item.id === "adminDashboard")) {
      visibleEntries.push(adminSection);
      placedAdminSection = true;
    }
  }
  if (collapsedAdminTool && !placedAdminSection) visibleEntries.push(adminSection);
  return visibleEntries;
}
