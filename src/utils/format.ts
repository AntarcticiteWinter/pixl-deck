export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateTime(timestamp: number): string {
  if (!timestamp) return '—';
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const REGION_LABELS: Record<string, string> = {
  na: '北美',
  jp: '日本',
  eu: '欧洲',
  au: '澳洲',
};

export function formatRelease(release: Record<string, string>): { date: string; region: string } | null {
  for (const region of ['na', 'jp', 'eu', 'au']) {
    const date = release[region];
    if (date) return { date, region: REGION_LABELS[region] ?? region.toUpperCase() };
  }
  const first = Object.entries(release)[0];
  return first ? { date: first[1], region: first[0].toUpperCase() } : null;
}

export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}
