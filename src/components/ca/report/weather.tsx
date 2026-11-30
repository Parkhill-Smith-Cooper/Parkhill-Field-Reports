"use client";

import { useEffect, useEffectEvent, useState } from "react";
import {
  LuCloud,
  LuCloudFog,
  LuCloudLightning,
  LuCloudRain,
  LuCloudSnow,
  LuCloudSun,
  LuLoaderCircle,
  LuLocateFixed,
  LuSun,
  LuThermometer,
  LuWind,
} from "react-icons/lu";

import { visitTime, weatherIcon, type CaWeatherIcon } from "@/lib/ca/reportWeather";
import { getCaWeather } from "@/services/ca/weatherService";
import type { CaWeatherReading } from "@/types/ca";

import { Editable } from "./editing";

const ICONS: Record<CaWeatherIcon, typeof LuSun> = {
  storm: LuCloudLightning,
  snow: LuCloudSnow,
  rain: LuCloudRain,
  fog: LuCloudFog,
  wind: LuWind,
  partly: LuCloudSun,
  cloudy: LuCloud,
  clear: LuSun,
  none: LuThermometer,
};

/** NWS keeps about seven days of observations; older visits are typed in. */
const HISTORY_MS = 7 * 24 * 3_600_000;

function devicePosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      // A city block is plenty for weather; coarse is faster and kinder to the battery.
      enableHighAccuracy: false,
      timeout: 15_000,
      maximumAge: 10 * 60_000,
    }),
  );
}

function lookupMessage(error: unknown): string {
  if (typeof GeolocationPositionError !== "undefined" && error instanceof GeolocationPositionError) {
    return error.code === error.PERMISSION_DENIED
      ? "Location is blocked for this site. Allow it to fill the weather, or type it in."
      : "Could not find this device's location. Try again, or type the weather in.";
  }
  return error instanceof Error && error.message ? error.message : "Could not get the weather. Type it in.";
}

/**
 * The report's weather line: an icon, the temperature and the conditions,
 * e.g. "☁ 102°F · Scattered clouds". Both values are plain text.
 *
 * While editing, both are typed in place, and "Fill from weather" asks the
 * device for its location ONCE and fills both from the National Weather
 * Service for the visit's date and time. The location is used for that one
 * lookup and never stored. A fresh draft with no weather fills itself when
 * the browser already allows location; otherwise it waits for the tap.
 */
export function WeatherLine({
  temperature,
  conditions,
  editing,
}: {
  temperature: string;
  conditions: string;
  editing?: {
    dateVisited: string;
    timeVisited: string;
    /** Fill on open (a draft with no weather yet). */
    autoFill: boolean;
    onTemperature: (value: string) => void;
    onConditions: (value: string) => void;
    /** `auto`: fill only fields that are still empty. */
    onReading: (reading: CaWeatherReading, auto: boolean) => void;
  };
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const Icon = ICONS[weatherIcon(conditions)];
  const both = !!temperature && !!conditions;
  const any = !!temperature || !!conditions;

  async function fill(auto: boolean) {
    if (!editing) return;
    const at = visitTime(editing.dateVisited, editing.timeVisited) ?? new Date();
    if (Date.now() - at.getTime() > HISTORY_MS) {
      if (!auto) setNote("Weather history only goes back 7 days. Type the weather in.");
      return;
    }
    if (!("geolocation" in navigator)) {
      if (!auto) setNote("This device cannot share its location. Type the weather in.");
      return;
    }
    if (!navigator.onLine) {
      if (!auto) setNote("Weather needs a connection. Try again when online, or type it in.");
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const { coords } = await devicePosition();
      const reading = await getCaWeather(coords.latitude, coords.longitude, at);
      editing.onReading(reading, auto);
      setNote(`From ${reading.station}, ${new Date(reading.observedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`);
    } catch (error) {
      if (!auto) setNote(lookupMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const autoFill = useEffectEvent(() => {
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then((status) => {
        if (status.state === "granted") return fill(true);
      })
      .catch(() => undefined);
  });
  const eligible = !!editing?.autoFill;
  useEffect(() => {
    if (eligible) autoFill();
  }, [eligible]);

  if (!editing) {
    if (!any) return null;
    return (
      <span className="wx" data-testid="ca-weather">
        <Icon className="wx-icon" aria-hidden />
        {temperature && <b className="wx-temp">{temperature}</b>}
        {both && <span className="wx-sep">·</span>}
        {conditions && <span className="wx-cond">{conditions}</span>}
      </span>
    );
  }

  return (
    <span className="wx" data-testid="ca-weather">
      <Icon className={`wx-icon${any ? "" : " screen-only"}`} aria-hidden />
      <b className="wx-temp">
        <Editable value={temperature} onChange={editing.onTemperature} label="Temperature" placeholder="Temp" />
      </b>
      <span className={`wx-sep${both ? "" : " screen-only"}`}>·</span>
      <span className="wx-cond">
        <Editable value={conditions} onChange={editing.onConditions} label="Weather conditions" placeholder="Conditions" />
      </span>
      <button
        type="button"
        className="wx-fill tap screen-only"
        onClick={() => void fill(false)}
        disabled={busy}
        data-testid="ca-weather-fill"
      >
        {busy ? <LuLoaderCircle className="wx-spin" aria-hidden /> : <LuLocateFixed aria-hidden />}
        {busy ? "Getting weather…" : "Fill from weather"}
      </button>
      {note && (
        <span className="wx-note screen-only" role="status">
          {note}
        </span>
      )}
    </span>
  );
}
