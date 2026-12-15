/**
 * Descriptive global market-session clock (Sydney, Tokyo, London,
 * New York) computed with the native Intl time-zone database, so DST
 * shifts are handled by the platform. Crypto trades 24/7; these equity
 * sessions only describe when traditional-market liquidity is usually
 * active. Public holidays are NOT modelled — a session shown open may
 * still be closed for a holiday. Nothing here is a trading signal.
 */

export interface MarketSessionDef {
  id: 'sydney' | 'tokyo' | 'london' | 'new-york';
  labelAr: string;
  timeZone: string;
  /** Local open/close as minutes after local midnight, Mon-Fri. */
  openMinutes: number;
  closeMinutes: number;
}

export const MARKET_SESSIONS: readonly MarketSessionDef[] = [
  { id: 'sydney', labelAr: 'سيدني', timeZone: 'Australia/Sydney', openMinutes: 10 * 60, closeMinutes: 16 * 60 },
  { id: 'tokyo', labelAr: 'طوكيو', timeZone: 'Asia/Tokyo', openMinutes: 9 * 60, closeMinutes: 15 * 60 },
  { id: 'london', labelAr: 'لندن', timeZone: 'Europe/London', openMinutes: 8 * 60, closeMinutes: 16 * 60 + 30 },
  { id: 'new-york', labelAr: 'نيويورك', timeZone: 'America/New_York', openMinutes: 9 * 60 + 30, closeMinutes: 16 * 60 },
];

export interface MarketSessionStatus {
  id: MarketSessionDef['id'];
  labelAr: string;
  timeZone: string;
  /** Local wall-clock time in the session zone, "HH:MM". */
  localTime: string;
  /** Local weekday in the session zone, 1=Mon .. 7=Sun. */
  localWeekday: number;
  open: boolean;
  /** Minutes until close when open, until next open when closed. */
  minutesToChange: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7,
};

function zonedParts(date: Date, timeZone: string): { weekday: number; minutes: number; label: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return {
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 1,
    minutes: hour * 60 + minute,
    label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

/**
 * Minutes from (weekday, minutes) until the next session open, scanning
 * forward day by day in local wall-clock terms. DST transitions can
 * shift the real elapsed time by an hour on two days a year; this is a
 * descriptive clock, so wall-clock arithmetic is acceptable and noted.
 */
function minutesUntilOpen(def: MarketSessionDef, weekday: number, minutes: number): number {
  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const day = ((weekday - 1 + dayOffset) % 7) + 1;
    if (day >= 6) continue; // weekend in the session zone
    const wait = dayOffset * 1440 + def.openMinutes - minutes;
    if (wait > 0) return wait;
  }
  return 7 * 1440;
}

export function marketSessionStatuses(now: Date): MarketSessionStatus[] {
  return MARKET_SESSIONS.map((def) => {
    const { weekday, minutes, label } = zonedParts(now, def.timeZone);
    const open = weekday <= 5 && minutes >= def.openMinutes && minutes < def.closeMinutes;
    return {
      id: def.id,
      labelAr: def.labelAr,
      timeZone: def.timeZone,
      localTime: label,
      localWeekday: weekday,
      open,
      minutesToChange: open
        ? def.closeMinutes - minutes
        : minutesUntilOpen(def, weekday, minutes),
    };
  });
}

export function formatSessionWait(minutes: number): string {
  if (minutes < 60) return `${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} ساعة و${rest} دقيقة` : `${hours} ساعة`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `${days} يوم و${restHours} ساعة` : `${days} يوم`;
}
