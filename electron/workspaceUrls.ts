export function splitWorkspaceUrls(value: string): string[] {
  return value.split(/\r?\n|,\s*(?=https?:\/\/)/i).map((item) => item.trim()).filter(Boolean);
}

export function isWorkspaceUrl(value: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(value)) return false;
  const url = URL.parse(value);
  return Boolean(url?.hostname);
}
