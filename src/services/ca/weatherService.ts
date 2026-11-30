"use client";

import { apiGet } from "@/services/apiClient";
import type { CaWeatherReading } from "@/types/ca";

/** The weather near `lat`/`lon` around `at` (default now). */
export async function getCaWeather(lat: number, lon: number, at?: Date): Promise<CaWeatherReading> {
  const params = new URLSearchParams({ lat: lat.toFixed(4), lon: lon.toFixed(4) });
  if (at) params.set("at", at.toISOString());
  return apiGet(`/api/ca/weather?${params}`);
}
