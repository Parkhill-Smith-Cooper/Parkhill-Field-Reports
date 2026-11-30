import "server-only";

import { caConfig } from "@/lib/ca/config";
import { CaNotConfiguredError } from "@/lib/ca/contracts";
import type { CaWeatherReading } from "@/types/ca";

/**
 * A report's weather, from the US National Weather Service (api.weather.gov).
 *
 * The device sends one location, once, when the engineer asks for (or has
 * already allowed) a weather fill; it is used for this lookup and not kept.
 * The flow is NWS's own: the point's observation stations (nearest first),
 * then that station's observation nearest the visit time.
 *
 * NWS keeps about a week of observations and covers the US only. Outside
 * either, the lookup says so and the engineer types the weather in.
 */

/** A weather lookup that cannot be answered for this place or time (a sentence for the engineer). */
export class WeatherUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeatherUnavailableError";
  }
}

const NWS = "https://api.weather.gov";
/** Observations at least this recent count as "now": use the station's latest. */
const LATEST_WINDOW_MS = 90 * 60_000;
/** How far either side of a past visit time to look for an observation. */
const PAST_WINDOW_MS = 90 * 60_000;
/** NWS keeps about seven days of observations. */
const HISTORY_MS = 7 * 24 * 3_600_000;
/** Stations to try, nearest first, when one has no usable observation. */
const MAX_STATIONS = 3;
const TIMEOUT_MS = 8_000;

type Fetch = typeof fetch;

type NwsObservation = {
  timestamp?: string;
  textDescription?: string;
  temperature?: { unitCode?: string; value?: number | null };
};

/** "PARTLY CLOUDY" / "Partly Cloudy" → "Partly cloudy". */
export function sentenceCase(text: string): string {
  const t = text.trim().toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

/** An NWS temperature (°C, sometimes °F) as whole degrees Fahrenheit, e.g. "102°F". */
export function fahrenheit(temperature: NwsObservation["temperature"]): string | null {
  const value = temperature?.value;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const f = temperature?.unitCode?.endsWith("degF") ? value : (value * 9) / 5 + 32;
  return `${Math.round(f)}°F`;
}

async function nwsGet<T>(url: string, fetchImpl: Fetch, userAgent: string): Promise<{ status: number; body: T | null }> {
  const res = await fetchImpl(url, {
    headers: { Accept: "application/geo+json", "User-Agent": userAgent },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) return { status: res.status, body: null };
  return { status: res.status, body: (await res.json()) as T };
}

function usable(o: NwsObservation | undefined): o is NwsObservation & { timestamp: string } {
  return !!o?.timestamp && fahrenheit(o.temperature) !== null;
}

/**
 * The observation nearest `at` (or the latest, for "now") at the stations
 * nearest `lat`/`lon`. `now` and `fetchImpl` are injectable for tests.
 */
export async function nwsWeather(input: {
  lat: number;
  lon: number;
  at?: Date;
  now?: Date;
  fetchImpl?: Fetch;
  userAgent: string;
}): Promise<CaWeatherReading> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? new Date();
  const at = input.at ?? now;
  const ago = now.getTime() - at.getTime();
  if (ago > HISTORY_MS) {
    throw new WeatherUnavailableError("Weather history only goes back 7 days. Type the weather in.");
  }
  // NWS wants at most four decimals (about 11 m).
  const point = `${input.lat.toFixed(4)},${input.lon.toFixed(4)}`;
  const points = await nwsGet<{ properties?: { observationStations?: string } }>(
    `${NWS}/points/${point}`,
    fetchImpl,
    input.userAgent,
  );
  if (points.status === 404) {
    throw new WeatherUnavailableError("Weather is only available for US locations. Type the weather in.");
  }
  const stationsUrl = points.body?.properties?.observationStations;
  if (!stationsUrl?.startsWith(`${NWS}/`)) throw new Error(`NWS points lookup failed (${points.status}).`);

  const stations = await nwsGet<{ features?: { properties?: { stationIdentifier?: string; name?: string } }[] }>(
    stationsUrl,
    fetchImpl,
    input.userAgent,
  );
  const nearest = (stations.body?.features ?? [])
    .map((f) => f.properties)
    .filter((p): p is { stationIdentifier: string; name?: string } => !!p?.stationIdentifier)
    .slice(0, MAX_STATIONS);
  if (!nearest.length) throw new WeatherUnavailableError("No weather station reports near here. Type the weather in.");

  const latest = ago <= LATEST_WINDOW_MS;
  for (const station of nearest) {
    const id = encodeURIComponent(station.stationIdentifier);
    let observation: (NwsObservation & { timestamp: string }) | undefined;
    let text = "";
    if (latest) {
      const res = await nwsGet<{ properties?: NwsObservation }>(`${NWS}/stations/${id}/observations/latest`, fetchImpl, input.userAgent);
      if (usable(res.body?.properties)) observation = res.body.properties;
      text = observation?.textDescription ?? "";
    } else {
      const start = new Date(at.getTime() - PAST_WINDOW_MS).toISOString();
      const end = new Date(at.getTime() + PAST_WINDOW_MS).toISOString();
      const res = await nwsGet<{ features?: { properties?: NwsObservation }[] }>(
        `${NWS}/stations/${id}/observations?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
        fetchImpl,
        input.userAgent,
      );
      const nearestFirst = (res.body?.features ?? [])
        .map((f) => f.properties)
        .filter(usable)
        .sort((a, b) => Math.abs(Date.parse(a.timestamp) - at.getTime()) - Math.abs(Date.parse(b.timestamp) - at.getTime()));
      observation = nearestFirst[0];
      // Archived observations sometimes have no description; use the nearest that does.
      text = nearestFirst.find((o) => o.textDescription?.trim())?.textDescription ?? "";
    }
    if (observation) {
      return {
        temperature: fahrenheit(observation.temperature)!,
        conditions: sentenceCase(text),
        observedAt: new Date(observation.timestamp).toISOString(),
        station: station.name?.trim() || station.stationIdentifier,
      };
    }
  }
  throw new WeatherUnavailableError("No weather was reported near here at that time. Type the weather in.");
}

/** The weather at `lat`/`lon` around `at`, from the configured source. */
export async function getWeather(input: { lat: number; lon: number; at?: Date }): Promise<CaWeatherReading> {
  switch (caConfig.weatherSource) {
    case "none":
      throw new CaNotConfiguredError("Weather lookup is turned off. Type the weather in.");
    case "mock":
      // Fixed and obviously fake; nothing leaves the server.
      return {
        temperature: "72°F",
        conditions: "Partly cloudy",
        observedAt: (input.at ?? new Date()).toISOString(),
        station: "Mock weather station",
      };
    case "nws":
      return nwsWeather({ ...input, userAgent: caConfig.weatherUserAgent });
  }
}
