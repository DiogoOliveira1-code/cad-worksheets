// Cartão de uma divisão: imagem com o essencial (nome, temperatura, o que está ligado) e, por baixo,
// a lista de sensores e atuadores, que começa fechada.
// A animação de abrir/fechar está em views/dashboard.js (GSAP).
import { sensorItem } from "./sensor-item.js";
import { actuatorItem, stateLabel } from "./actuator-item.js";
import { ROOM_TYPES } from "../config/constants.js";
import { escapeHtml, formatValue, plural } from "../utils/format.js";

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Resumo da divisão que se lê sem abrir o cartão. */
export function zoneSummary(zone) {
  const sensors = Object.values(zone.sensors ?? {}).filter((s) => !s.offline);
  const actuators = Object.values(zone.actuators ?? {}).filter((a) => !a.offline);
  const first = (type) => sensors.find((s) => s.type === type && typeof s.value === "number");

  const temperature = first("temperature");
  const humidity = first("humidity");
  const lights = actuators.filter((a) => a.type === "light" && a.state === true).length;
  const others = actuators.filter((a) => !["light", "lock", "alarm"].includes(a.type) && a.state === true).length;
  const lock = actuators.find((a) => a.type === "lock");
  const alarm = actuators.find((a) => a.type === "alarm");
  const moving = sensors.some((s) => ["motion", "ir_barrier"].includes(s.type) && s.value === true);

  const facts = [];
  if (moving) facts.push("Movimento");
  if (lock) facts.push(stateLabel(lock).toLowerCase());
  if (alarm) facts.push(`alarme ${stateLabel(alarm).toLowerCase()}`);
  if (lights) facts.push(plural(lights, "luz ligada", "luzes ligadas"));
  if (others) facts.push(plural(others, "aparelho ligado", "aparelhos ligados"));

  return {
    main: temperature ? formatValue(temperature.value, "°C") : "",
    extra: humidity ? `${formatValue(humidity.value, "%")} de humidade` : "",
    facts: capitalize(facts.join(", ")) || (sensors.length || actuators.length ? "Tudo desligado" : "Sem dispositivos")
  };
}

export function zoneCard(zoneId, zone) {
  const sensors = Object.entries(zone.sensors ?? {});
  const actuators = Object.entries(zone.actuators ?? {});
  const image = ROOM_TYPES[zone.roomType]?.image ?? "";
  const s = zoneSummary(zone);

  return `
    <article class="zone-card" data-zone-card="${zoneId}">
      <button type="button" class="zone-cover js-toggle-zone" data-zone="${zoneId}" aria-expanded="false"
              style="background-image: linear-gradient(to top, rgb(10 16 28 / .78), rgb(10 16 28 / .08) 70%), url('${image}')">
        <span class="zone-title">
          <span class="zone-name">${escapeHtml(zone.name)}</span>
          <span class="zone-facts js-zone-facts">${s.facts}</span>
        </span>
        <span class="zone-climate">
          <span class="zone-main js-zone-main">${s.main}</span>
          <span class="js-zone-extra">${s.extra}</span>
        </span>
        <i class="fa-solid fa-chevron-down zone-chevron"></i>
      </button>

      <!-- Começa fechado (height: 0 no CSS); o GSAP abre-o -->
      <div class="zone-details" inert>
        <div class="zone-details-inner">
          ${actuators.map(([id, a]) => actuatorItem(id, a)).join("")}
          ${sensors.map(([id, x]) => sensorItem(id, x)).join("")}
          ${!sensors.length && !actuators.length
            ? `<p class="empty">Atribua um dispositivo a esta divisão em <a href="#dispositivos">Dispositivos</a>.</p>` : ""}
        </div>
      </div>
    </article>`;
}
