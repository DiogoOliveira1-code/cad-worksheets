// Calcula o estado visual de um sensor: "ok" | "warn" | "danger" | "unknown".
// Os limites estão em config/constants.js (THRESHOLDS).
import { THRESHOLDS } from "../config/constants.js";

export function sensorStatus(sensor) {
  const t = THRESHOLDS[sensor?.type];
  const v = sensor?.value;
  if (v === null || v === undefined) return "unknown";
  if (!t) return "ok";

  if (typeof v === "boolean") {
    return v && t.whenTrue ? t.whenTrue : "ok";
  }
  if (typeof v !== "number") return "ok";

  if (t.above) {
    if (v >= t.above.danger) return "danger";
    if (v >= t.above.warn) return "warn";
  }
  if (t.below) {
    if (v <= t.below.danger) return "danger";
    if (v <= t.below.warn) return "warn";
  }
  return "ok";
}
