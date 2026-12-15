export function addOneCalendarMonth(value: Date): Date {
  if (Number.isNaN(value.getTime())) throw new Error('Invalid billing period date.');
  const year = value.getUTCFullYear();
  const month = value.getUTCMonth();
  const day = value.getUTCDate();
  const hour = value.getUTCHours();
  const minute = value.getUTCMinutes();
  const second = value.getUTCSeconds();
  const millisecond = value.getUTCMilliseconds();
  const targetMonth = month + 1;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, targetMonth, Math.min(day, lastDay), hour, minute, second, millisecond));
}

export function makeWorkspaceRenewalReference(id: string): string {
  const safe = id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
  if (!safe) throw new Error('A renewal identifier is required.');
  return `DSP-WS-RENEW-${safe}-${Date.now().toString(36)}`;
}
