const dateKey = value => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
};

const shiftDate = (key, days) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

const periodStart = (period, today) => {
  if (period === 'day') return today;
  if (period === 'week') {
    const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
    return shiftDate(today, -(weekday === 0 ? 6 : weekday - 1));
  }
  if (period === 'month') return today.slice(0, 7) + '-01';
  if (period === 'year') return today.slice(0, 4) + '-01-01';
  return '';
};

/**
 * Filters route history using Warsaw calendar dates.
 * Stops carry the driver/shift assignment of the first qualifying stationary GPS fix.
 */
export function filterTripHistory({
  trips = [],
  warehouseStops = [],
  period = 'all',
  driver = '',
  shift = '',
  now = Date.now()
} = {}) {
  const today = dateKey(now);
  if (!today) return {trips: [], warehouseStops: []};
  const from = periodStart(period, today);
  const inPeriod = item => {
    const day = dateKey(item?.startedAt);
    return !!day && (!from || day >= from) && day <= today;
  };
  const matchesAssignment = item => {
    const driverKey = String(item?.driverKey || '').toUpperCase();
    if (driver && driverKey !== String(driver).toUpperCase()) return false;
    if (shift && String(item?.shiftNumber ?? '') !== String(shift)) return false;
    return true;
  };
  return {
    trips: (Array.isArray(trips) ? trips : []).filter(item => inPeriod(item) && matchesAssignment(item)),
    warehouseStops: (Array.isArray(warehouseStops) ? warehouseStops : []).filter(item => inPeriod(item) && matchesAssignment(item))
  };
}
