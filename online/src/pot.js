// Weekly pot schedule: the draw happens every Friday at 16:00, Paris time (summer and winter time handled).
const WEEK = 7 * 86400_000;

function parisParts(ms) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short", hourCycle: "h23" });
  return Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
}

// Paris wall-clock time minus UTC, in ms, at the given instant
function offset(ms) {
  const p = parisParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

// deposits close one hour before the draw (Friday 15:00, Paris)
export const CLOSE_MS = 3600_000;
export const depositsOpen = (nowMs, drawMs) => drawMs - nowMs > CLOSE_MS;

export function nextDraw(nowMs) {
  const p = parisParts(nowMs);
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  // Friday 16:00 written as if it were UTC, then shifted by the Paris offset of that moment
  let local = Date.UTC(+p.year, +p.month - 1, +p.day + ((5 - dow + 7) % 7), 16, 0, 0);
  const toUtc = l => l - offset(l - offset(nowMs));
  if (toUtc(local) <= nowMs) local += WEEK;
  return toUtc(local);
}
