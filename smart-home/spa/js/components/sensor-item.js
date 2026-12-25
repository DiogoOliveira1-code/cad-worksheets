// Linha de um sensor dentro do cartão de uma divisão.
import { SENSOR_TYPES } from "../config/constants.js";
import { formatValue, timeAgo, shortName, escapeHtml } from "../utils/format.js";
import { sensorStatus } from "../utils/status.js";

/** Valor em texto: "20,1 °C", "Detetado"... */
export function sensorText(sensor) {
  const type = SENSOR_TYPES[sensor.type] ?? { unit: "" };
  if (type.boolean) return sensor.value === true ? type.on : type.off;
  return formatValue(sensor.value, sensor.unit ?? type.unit);
}

/** Só a parte que muda com o tempo. A cor só aparece quando o valor pede atenção (THRESHOLDS). */
export function sensorValue(sensor) {
  if (sensor.offline) return `<span class="value-muted">Sem ligação</span>`;
  if (sensor.value === null || sensor.value === undefined) return `<span class="value-muted">À espera</span>`;
  return `<span class="value-${sensorStatus(sensor)}">${escapeHtml(sensorText(sensor))}</span>`;
}

/** Nota por baixo do nome: se é simulado e, só quando o valor é antigo, de quando é. */
export function sensorNote(sensor) {
  const notes = [];
  if (sensor.source !== "esp32") notes.push("Simulado");
  const ago = timeAgo(sensor.updatedAt);
  if (ago && ago !== "agora") notes.push(ago);
  return notes.join(", ");
}

export function sensorItem(id, sensor) {
  const type = SENSOR_TYPES[sensor.type] ?? { icon: "fa-circle-question" };

  return `
    <div class="device-row" data-sensor-id="${id}">
      <i class="fa-solid ${type.icon} fa-fw device-icon"></i>
      <div class="device-name">${escapeHtml(shortName(sensor.name))}<div class="device-note js-note">${sensorNote(sensor)}</div></div>
      <div class="device-value js-value">${sensorValue(sensor)}</div>
    </div>`;
}
