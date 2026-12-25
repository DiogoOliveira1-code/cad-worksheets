// Item da lista de regras, escrito como uma frase: "Se … então …".
import { OPERATORS, SENSOR_TYPES, EXTERNAL_FIELDS } from "../config/constants.js";
import { escapeHtml, formatValue, shortName } from "../utils/format.js";
import { stateLabel } from "./actuator-item.js";

/** Procura, pelo caminho na BD, o dispositivo a que uma condição ou ação se refere. */
function findEntity(entities, path, field) {
  return entities.find((e) => `${e.path}/${field}` === path);
}

const label = (e) => `${e.zoneName ? `${e.zoneName}, ` : ""}${shortName(e.name)}`;
const missing = `<span class="value-warn">dispositivo removido</span>`;

function describeCondition(c, entities) {
  const external = EXTERNAL_FIELDS[c.path];
  if (external) {
    if (external.boolean) return `<strong>${(c.value ? external.on : external.off).toLowerCase()}</strong>`;
    return `${escapeHtml(external.label)} ${OPERATORS[c.operator] ?? c.operator} <strong>${formatValue(c.value, external.unit)}</strong>`;
  }

  const e = findEntity(entities, c.path, "value");
  if (!e) return missing;
  const type = SENSOR_TYPES[e.type] ?? {};
  if (type.boolean) return `${escapeHtml(label(e))}: <strong>${c.value ? type.on : type.off}</strong>`;
  return `${escapeHtml(label(e))} ${OPERATORS[c.operator] ?? c.operator} <strong>${escapeHtml(formatValue(c.value, e.unit ?? type.unit))}</strong>`;
}

function describeAction(a, entities) {
  if (a.type === "alert") return `alertar <strong>“${escapeHtml(a.message)}”</strong>`;
  const e = findEntity(entities, a.path, "state");
  return e ? `${escapeHtml(label(e))}: <strong>${stateLabel({ ...e, state: a.state })}</strong>` : missing;
}

export function ruleItem(id, rule, entities) {
  const joiner = rule.logic === "OR" ? " ou " : " e ";
  const conditions = (rule.conditions ?? []).map((c) => describeCondition(c, entities)).join(joiner);
  const actions = (rule.actions ?? []).map((a) => describeAction(a, entities)).join(" e ");

  return `
    <div class="list-row ${rule.enabled ? "" : "is-off"}" data-rule-id="${id}">
      <div class="list-main">
        <div class="list-title">${escapeHtml(rule.name)}</div>
        <div class="list-text">Se ${conditions}, então ${actions}.</div>
      </div>
      <div class="form-check form-switch m-0">
        <input class="form-check-input js-toggle-rule" type="checkbox" role="switch" data-id="${id}"
               aria-label="Regra ${escapeHtml(rule.name)} ativa" ${rule.enabled ? "checked" : ""}>
      </div>
      <button type="button" class="btn btn-icon js-delete-rule" data-id="${id}" data-name="${escapeHtml(rule.name)}" title="Apagar regra">
        <i class="fa-solid fa-trash-can"></i>
      </button>
    </div>`;
}
