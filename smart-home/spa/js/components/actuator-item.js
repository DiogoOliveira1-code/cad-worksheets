// Linha de um atuador dentro do cartão de uma divisão: interruptor e, se tiver, nível (0–100 %).
// Os controlos têm data-path para a view saber onde escrever na BD.
import { ACTUATOR_TYPES } from "../config/constants.js";
import { shortName, escapeHtml } from "../utils/format.js";

/** Estado em texto: "Trancada", "Armado", "Ligado"... */
export function stateLabel(actuator) {
  const type = ACTUATOR_TYPES[actuator.type] ?? {};
  return actuator.state === true ? (type.on ?? "Ligado") : (type.off ?? "Desligado");
}

export function actuatorItem(id, actuator) {
  const type = ACTUATOR_TYPES[actuator.type] ?? { icon: "fa-circle-question" };
  const level = typeof actuator.level === "number" ? actuator.level : 100;
  const disabled = actuator.offline ? "disabled" : "";

  return `
    <div class="device-row" data-actuator-id="${id}">
      <i class="fa-solid ${type.icon} fa-fw device-icon"></i>
      <div class="device-name">${escapeHtml(shortName(actuator.name))}<div class="device-note">${actuator.source === "esp32" ? "" : "Simulado"}</div></div>
      <label class="device-switch form-check form-switch form-check-reverse">
        <span class="js-state">${actuator.offline ? "Sem ligação" : stateLabel(actuator)}</span>
        <input class="form-check-input js-switch" type="checkbox" role="switch" aria-label="${escapeHtml(shortName(actuator.name))}"
               data-path="${actuator.path}" ${actuator.state === true ? "checked" : ""} ${disabled}>
      </label>
      ${type.hasLevel ? `
        <div class="device-level">
          <input type="range" class="form-range js-level" min="0" max="100" step="5" value="${level}"
                 aria-label="Nível de ${escapeHtml(shortName(actuator.name))}" data-path="${actuator.path}">
          <span class="js-level-text">${level} %</span>
        </div>` : ""}
    </div>`;
}

/** Atualiza uma linha já desenhada, sem recriar os controlos (não interrompe quem está a mexer). */
export function refreshActuator($row, actuator) {
  $row.find(".js-state").text(actuator.offline ? "Sem ligação" : stateLabel(actuator));
  $row.find(".js-switch").prop({ checked: actuator.state === true, disabled: actuator.offline === true });
  const $level = $row.find(".js-level");
  if ($level.length && !$level.is(":active") && typeof actuator.level === "number") {
    $level.val(actuator.level);
    $row.find(".js-level-text").text(`${actuator.level} %`);
  }
}
