// Linha de um sensor dentro do cartão de uma divisão.
import { SENSOR_TYPES } from "../config/constants.js";
import { formatValue, formatTime, escapeHtml } from "../utils/format.js";

/** Só a parte que muda com o tempo: o valor (ou o badge, nos sensores sim/não). */
export function sensorValue(sensor) {
  const type = SENSOR_TYPES[sensor.type] ?? { unit: "" };

  // Sensor de um ESP32 que deixou de comunicar: o último valor já não é fiável
  if (sensor.offline) return `<span class="badge text-bg-secondary" title="O dispositivo não comunica há mais de 30 s">offline</span>`;

  if (type.boolean) {
    const active = sensor.value === true;
    return `<span class="badge text-bg-${active ? "warning" : "secondary"}">${active ? type.on : type.off}</span>`;
  }
  return `<strong>${formatValue(sensor.value, sensor.unit ?? type.unit)}</strong>`;
}

export function sensorItem(id, sensor) {
  const type = SENSOR_TYPES[sensor.type] ?? { icon: "fa-circle-question", unit: "" };

  return `
    <div class="device-row" data-sensor-id="${id}">
      <div class="device-name">
        <i class="fa-solid ${type.icon}"></i> ${escapeHtml(sensor.name)}
        ${sensor.simulated === false ? `<span class="badge text-bg-info badge-real ms-1">real</span>` : ""}
        <div class="updated-at js-time">${formatTime(sensor.updatedAt)}</div>
      </div>
      <div class="js-value">${sensorValue(sensor)}</div>
    </div>`;
}