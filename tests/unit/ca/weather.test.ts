import { describe, expect, it, vi } from "vitest";

import { visitTime, weatherIcon } from "@/lib/ca/reportWeather";
import { validateWeatherQuery } from "@/lib/ca/validation";
import { fahrenheit, nwsWeather, sentenceCase } from "@/lib/ca/weather";

const NOW = new Date("2026-07-14T20:00:00.000Z");
const UA = "(test)";

/** A fake api.weather.gov: answers by URL prefix, records every call. Nothing leaves the test. */
function fakeNws(routes: Record<string, { status?: number; body?: unknown }>) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((k) => url.startsWith(k));
    const route = key ? routes[key] : { status: 404 };
    return new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const POINT = "https://api.weather.gov/points/30.2672,-97.7431";
const STATIONS = "https://api.weather.gov/gridpoints/EWX/156,91/stations";
const base = {
  [POINT]: { body: { properties: { observationStations: STATIONS } } },
  [STATIONS]: {
    body: {
      features: [
        { properties: { stationIdentifier: "KATT", name: "Austin City, Austin Camp Mabry" } },
        { properties: { stationIdentifier: "KAUS", name: "Austin-Bergstrom International Airport" } },
      ],
    },
  },
};

describe("weather from the National Weather Service", () => {
  it("uses the nearest station's latest observation for now, in °F with sentence-case conditions", async () => {
    const { fetchImpl, calls } = fakeNws({
      ...base,
      "https://api.weather.gov/stations/KATT/observations/latest": {
        body: {
          properties: {
            timestamp: "2026-07-14T19:51:00+00:00",
            textDescription: "Partly Cloudy",
            temperature: { unitCode: "wmoUnit:degC", value: 38.9 },
          },
        },
      },
    });
    const reading = await nwsWeather({ lat: 30.26715, lon: -97.74306, now: NOW, fetchImpl, userAgent: UA });
    expect(reading).toEqual({
      temperature: "102°F",
      conditions: "Partly cloudy",
      observedAt: "2026-07-14T19:51:00.000Z",
      station: "Austin City, Austin Camp Mabry",
    });
    expect(calls[0]).toBe(POINT); // four decimals
    expect(vi.mocked(fetchImpl).mock.calls[0][1]?.headers).toMatchObject({ "User-Agent": UA });
  });

  it("falls back to the next station when the nearest has no temperature", async () => {
    const { fetchImpl } = fakeNws({
      ...base,
      "https://api.weather.gov/stations/KATT/observations/latest": {
        body: { properties: { timestamp: "2026-07-14T19:51:00Z", textDescription: "Clear", temperature: { value: null } } },
      },
      "https://api.weather.gov/stations/KAUS/observations/latest": {
        body: { properties: { timestamp: "2026-07-14T19:53:00Z", textDescription: "Clear", temperature: { unitCode: "wmoUnit:degC", value: 37 } } },
      },
    });
    const reading = await nwsWeather({ lat: 30.2672, lon: -97.7431, now: NOW, fetchImpl, userAgent: UA });
    expect(reading).toMatchObject({ temperature: "99°F", station: "Austin-Bergstrom International Airport" });
  });

  it("picks the observation nearest a past visit time", async () => {
    const at = new Date("2026-07-12T15:00:00.000Z");
    const obs = (timestamp: string, text: string, value: number) => ({
      properties: { timestamp, textDescription: text, temperature: { unitCode: "wmoUnit:degC", value } },
    });
    const { fetchImpl, calls } = fakeNws({
      ...base,
      "https://api.weather.gov/stations/KATT/observations?": {
        body: {
          features: [
            obs("2026-07-12T16:20:00Z", "Mostly Cloudy", 30),
            obs("2026-07-12T14:55:00Z", "", 25), // archived without a description
            obs("2026-07-12T15:20:00Z", "Light Rain", 26),
            obs("2026-07-12T13:40:00Z", "Fog", 22),
          ],
        },
      },
    });
    const reading = await nwsWeather({ lat: 30.2672, lon: -97.7431, at, now: NOW, fetchImpl, userAgent: UA });
    expect(reading).toMatchObject({ temperature: "77°F", conditions: "Light rain" });
    const window = new URL(calls[2]).searchParams;
    expect(window.get("start")).toBe("2026-07-12T13:30:00.000Z");
    expect(window.get("end")).toBe("2026-07-12T16:30:00.000Z");
  });

  it("says when a place or time can't be answered", async () => {
    const outside = fakeNws({ "https://api.weather.gov/points/": { status: 404 } });
    await expect(
      nwsWeather({ lat: 51.5074, lon: -0.1278, now: NOW, fetchImpl: outside.fetchImpl, userAgent: UA }),
    ).rejects.toMatchObject({ name: "WeatherUnavailableError", message: expect.stringMatching(/US locations/) });

    const old = fakeNws(base);
    await expect(
      nwsWeather({ lat: 30.2672, lon: -97.7431, at: new Date("2026-07-01T12:00:00Z"), now: NOW, fetchImpl: old.fetchImpl, userAgent: UA }),
    ).rejects.toMatchObject({ name: "WeatherUnavailableError", message: expect.stringMatching(/7 days/) });
    expect(old.calls).toEqual([]); // nothing asked of NWS

    const none = fakeNws(base);
    await expect(
      nwsWeather({ lat: 30.2672, lon: -97.7431, now: NOW, fetchImpl: none.fetchImpl, userAgent: UA }),
    ).rejects.toMatchObject({ name: "WeatherUnavailableError" });
  });

  it("converts and formats", () => {
    expect(fahrenheit({ unitCode: "wmoUnit:degC", value: 0 })).toBe("32°F");
    expect(fahrenheit({ unitCode: "wmoUnit:degF", value: 71.6 })).toBe("72°F");
    expect(fahrenheit({ value: null })).toBeNull();
    expect(sentenceCase("  SCATTERED CLOUDS ")).toBe("Scattered clouds");
    expect(sentenceCase("")).toBe("");
  });
});

describe("weather in the report", () => {
  it("picks an icon from the (editable) conditions text", () => {
    expect(weatherIcon("Scattered clouds")).toBe("partly");
    expect(weatherIcon("Overcast")).toBe("cloudy");
    expect(weatherIcon("Light rain and fog")).toBe("rain");
    expect(weatherIcon("Thunderstorms and rain")).toBe("storm");
    expect(weatherIcon("Snow showers")).toBe("snow");
    expect(weatherIcon("Sunny")).toBe("clear");
    expect(weatherIcon("Breezy")).toBe("wind");
    expect(weatherIcon("")).toBe("none");
  });

  it("turns the visit date and time into a lookup time, never in the future", () => {
    const now = new Date(2026, 6, 14, 15, 0);
    expect(visitTime("2026-07-13", "09:30", now)).toEqual(new Date(2026, 6, 13, 9, 30));
    expect(visitTime("2026-07-13", "", now)).toEqual(new Date(2026, 6, 13, 12, 0));
    expect(visitTime("2026-07-14", "23:00", now)).toEqual(now);
    expect(visitTime("", "09:30", now)).toBeNull();
  });

  it("validates the lookup query", () => {
    const q = (s: string) => validateWeatherQuery(new URLSearchParams(s));
    expect(q("lat=30.2672&lon=-97.7431")).toEqual({ lat: 30.2672, lon: -97.7431 });
    expect(q("lat=30.2672&lon=-97.7431&at=2026-07-12T15:00:00.000Z")).toMatchObject({ at: new Date("2026-07-12T15:00:00.000Z") });
    expect(q("lat=91&lon=0")).toBe("Invalid location.");
    expect(q("lat=abc&lon=0")).toBe("Invalid location.");
    expect(q("lon=0")).toBe("Invalid location.");
    expect(q("lat=1&lon=1&at=nope")).toBe("Invalid time.");
    expect(q("lat=1&lon=1&at=2999-01-01T00:00:00Z")).toBe("That time is in the future.");
  });
});
