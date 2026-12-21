// Known IoT sensor metrics: name, unit, valid range, icon and colour. Used by the readings API (range checks) and the
// dashboard (labels). A sensor may also send metrics that are not listed here: they are stored and shown with their
// own name and no unit.
import type { IconName } from "@/components/ui/Icon";

export type Metric = { en: string; gu: string; unit: string; range: [number, number]; dp: number; icon: IconName; color: string };

export const METRICS: Record<string, Metric> = {
  temperature: { en: "Temperature", gu: "તાપમાન", unit: "°C", range: [-40, 125], dp: 1, icon: "thermometer", color: "var(--series-2)" },
  humidity:    { en: "Humidity", gu: "ભેજ", unit: "%", range: [0, 100], dp: 0, icon: "droplet", color: "var(--series-1)" },
  co2:         { en: "CO₂", gu: "CO₂", unit: "ppm", range: [0, 10000], dp: 0, icon: "wind", color: "var(--series-3)" },
  pm25:        { en: "PM2.5", gu: "PM2.5", unit: "µg/m³", range: [0, 1000], dp: 0, icon: "wind", color: "var(--series-4)" },
  pm10:        { en: "PM10", gu: "PM10", unit: "µg/m³", range: [0, 2000], dp: 0, icon: "wind", color: "var(--series-5)" },
  tvoc:        { en: "TVOC", gu: "TVOC", unit: "ppb", range: [0, 60000], dp: 0, icon: "wind", color: "var(--series-5)" },
  aqi:         { en: "Air quality index", gu: "હવાની ગુણવત્તા સૂચકાંક", unit: "", range: [0, 1000], dp: 0, icon: "wind", color: "var(--series-3)" },
  pressure:    { en: "Air pressure", gu: "હવાનું દબાણ", unit: "hPa", range: [300, 1100], dp: 0, icon: "gauge", color: "var(--series-1)" },
  noise:       { en: "Noise", gu: "અવાજ", unit: "dB", range: [0, 150], dp: 0, icon: "volume", color: "var(--series-4)" },
  light:       { en: "Light", gu: "પ્રકાશ", unit: "lux", range: [0, 200000], dp: 0, icon: "sun", color: "var(--series-4)" },
  motion:      { en: "Motion", gu: "હલનચલન", unit: "", range: [0, 1], dp: 0, icon: "activity", color: "var(--series-2)" },
  power:       { en: "Power", gu: "વીજ વપરાશ", unit: "W", range: [0, 1e6], dp: 0, icon: "zap", color: "var(--series-2)" },
  energy:      { en: "Energy", gu: "ઊર્જા", unit: "kWh", range: [0, 1e9], dp: 2, icon: "zap", color: "var(--series-3)" },
  battery:     { en: "Battery", gu: "બેટરી", unit: "%", range: [0, 100], dp: 0, icon: "battery", color: "var(--series-neutral)" },
};

/** Other names devices often use for the same thing. */
export const METRIC_ALIASES: Record<string, string> = {
  temp: "temperature", temp_c: "temperature", temperature_c: "temperature", t: "temperature",
  hum: "humidity", humidity_pct: "humidity", rh: "humidity", h: "humidity",
  co2_ppm: "co2", eco2: "co2", "pm2.5": "pm25", pm2_5: "pm25", voc: "tvoc",
  pressure_hpa: "pressure", noise_db: "noise", lux: "light", watts: "power", battery_pct: "battery",
};

/** Display order: known metrics first (in the order above), then the rest by name. */
export const metricOrder = (keys: string[]) => {
  const known = Object.keys(METRICS);
  return [...keys].sort((a, b) => {
    const i = known.indexOf(a), j = known.indexOf(b);
    return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b);
  });
};

/** Label, unit, icon, colour and decimals of a metric (unknown ones: their own name, no unit). */
export function metricInfo(key: string, lang: "en" | "gu" = "en") {
  const m = METRICS[key];
  if (m) return { label: m[lang], unit: m.unit, dp: m.dp, icon: m.icon, color: m.color };
  const label = key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  return { label, unit: "", dp: 2, icon: "gauge" as IconName, color: "var(--series-neutral)" };
}

/** "24.5 °C", "820 ppm", "1" ... */
export function formatMetric(key: string, v: number | null | undefined, lang: "en" | "gu" = "en") {
  if (v === null || v === undefined) return "—";
  const { unit, dp } = metricInfo(key, lang);
  const n = METRICS[key] ? v.toFixed(dp) : String(v);                  // unknown metrics: as sent
  return unit ? `${n}${unit === "%" || unit === "°C" ? "" : " "}${unit}` : n;
}
