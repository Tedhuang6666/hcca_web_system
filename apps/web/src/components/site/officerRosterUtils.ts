export function isLeadershipTitle(title: string): boolean {
  return /(?:長|主席|召集人)$/.test(title.trim());
}
