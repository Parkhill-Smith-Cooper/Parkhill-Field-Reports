import { apiError } from "@/lib/apiResponse";
import { caRoute } from "@/lib/ca/apiRoute";
import { validateWeatherQuery } from "@/lib/ca/validation";
import { getWeather } from "@/lib/ca/weather";

/**
 * `GET /api/ca/weather?lat=…&lon=…&at=…` - the weather for a report: the
 * observation nearest `at` (ISO 8601; default now) at the stations nearest
 * the point. The point comes from the device, once, and is not stored.
 *
 * 422 when the place or time cannot be answered (outside the US, older than
 * NWS keeps); 502 when the weather service does not answer.
 */
export async function GET(request: Request) {
  return caRoute("weather", async () => {
    const query = validateWeatherQuery(new URL(request.url).searchParams);
    if (typeof query === "string") return apiError(query, 400);
    try {
      return Response.json(await getWeather(query));
    } catch (error) {
      // By name, not instanceof - route bundles have separate class copies.
      if (error instanceof Error && error.name === "WeatherUnavailableError") return apiError(error.message, 422);
      if (error instanceof Error && error.name === "CaNotConfiguredError") throw error;
      console.error("[CA] weather lookup failed", error);
      return apiError("The weather service did not answer. Try again, or type the weather in.", 502);
    }
  });
}
