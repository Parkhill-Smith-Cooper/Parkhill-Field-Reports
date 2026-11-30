/** Weather helpers shared by the report editor and its tests. */

/** The visit as a time (device-local), never in the future; null when the date is missing. */
export function visitTime(dateVisited: string, timeVisited: string, now: Date = new Date()): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVisited)) return null;
  const at = new Date(`${dateVisited}T${/^\d{2}:\d{2}$/.test(timeVisited) ? timeVisited : "12:00"}`);
  if (Number.isNaN(at.getTime())) return null;
  return at > now ? now : at;
}

/**
 * The icon for a weather description. Derived from the text, not stored, so
 * an engineer who edits "Sunny" to "Light rain" gets the rain icon.
 */
export type CaWeatherIcon = "storm" | "snow" | "rain" | "fog" | "wind" | "partly" | "cloudy" | "clear" | "none";

const RULES: [CaWeatherIcon, RegExp][] = [
  ["storm", /thunder|storm|lightning/],
  ["snow", /snow|sleet|flurr|ice|freezing|hail|wintry/],
  ["rain", /rain|shower|drizzle/],
  ["fog", /fog|mist|haze|smoke|dust/],
  ["wind", /wind|breez|gust/],
  ["partly", /partly|scattered|few|mostly sunny|mostly clear|some sun|intervals/],
  ["cloudy", /cloud|overcast/],
  ["clear", /clear|sun|fair/],
];

export function weatherIcon(conditions: string): CaWeatherIcon {
  const text = conditions.toLowerCase();
  return RULES.find(([, re]) => re.test(text))?.[0] ?? "none";
}
