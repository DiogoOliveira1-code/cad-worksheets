// Ecrã 2 — Regras de automação + alertas.
// Requisito e). A SPA só guarda as regras na BD; quem as executa é a iot-app (rules-engine.js).
import { listen, listenLast, add, patch, removePath } from "../services/firebase.js";
import { listenHouse, unassignedEntities } from "../services/house.js";
import { DB, OPERATORS, EXTERNAL_FIELDS, SENSOR_TYPES, ACTUATOR_TYPES } from "../config/constants.js";
import { allEntities } from "../utils/house-state.js";
import { ruleItem } from "../components/rule-item.js";
import { confirmDialog } from "../utils/dialog.js";
import { escapeHtml, timeAgo, toast, zonesSignature } from "../utils/format.js";

const IOT_APP_STOPPED_MS = 30 * 60 * 1000; // a iot-app grava external/ de 10 em 10 min

let zones = {};
let entities = [];
let rules = {};

/** O que se pode escolher numa condição, por caminho: sensores das divisões + dados externos. */
function conditionSource(path) {
  if (EXTERNAL_FIELDS[path]) return EXTERNAL_FIELDS[path];
  const e = entities.find((x) => `${x.path}/value` === path);
  const type = SENSOR_TYPES[e?.type] ?? {};
  return { unit: e?.unit ?? type.unit ?? "", boolean: type.boolean, on: type.on, off: type.off };
}

function groupedOptions(kind, value) {
  return Object.values(zones).map((z) => {
    const list = Object.values(z[kind] ?? {});
    return list.length
      ? `<optgroup label="${escapeHtml(z.name)}">${list.map((e) => `<option value="${value(e)}">${escapeHtml(e.name)}</option>`).join("")}</optgroup>`
      : "";
  }).join("");
}

function conditionSourceOptions() {
  const external = Object.entries(EXTERNAL_FIELDS)
    .map(([path, f]) => `<option value="external|${path}">${escapeHtml(f.label)}</option>`).join("");
  return `${groupedOptions("sensors", (s) => `sensor|${s.path}/value`)}<optgroup label="Exterior">${external}</optgroup>`;
}

function actionTargetOptions() {
  return `${groupedOptions("actuators", (a) => `actuator|${a.path}/state`)}
    <optgroup label="Avisos"><option value="alert|">Criar um alerta</option></optgroup>`;
}

const removeButton = `<button type="button" class="btn btn-icon js-remove-row" title="Retirar"><i class="fa-solid fa-xmark"></i></button>`;

const conditionRow = () => `
  <div class="rule-row condition-row">
    <select class="form-select js-cond-source" aria-label="Sensor">${conditionSourceOptions()}</select>
    ${removeButton}
    <div class="rule-row-value js-cond-test"></div>
  </div>`;

const actionRow = () => `
  <div class="rule-row action-row">
    <select class="form-select js-act-target" aria-label="Ação">${actionTargetOptions()}</select>
    ${removeButton}
    <div class="rule-row-value js-act-value"></div>
  </div>`;

/** O resto da condição depende do sensor: "Detetado / Sem movimento" ou "é maior que 25 °C". */
function renderConditionTest($row) {
  const path = $row.find(".js-cond-source").val().split("|")[1];
  const source = conditionSource(path);
  $row.find(".js-cond-test").html(source.boolean
    ? `<select class="form-select js-cond-bool" aria-label="Estado">
         <option value="true">${source.on}</option><option value="false">${source.off}</option>
       </select>`
    : `<select class="form-select js-cond-op" aria-label="Comparação">
         ${Object.entries(OPERATORS).map(([op, text]) => `<option value="${escapeHtml(op)}">${text}</option>`).join("")}
       </select>
       <div class="input-group">
         <input type="number" step="any" class="form-control js-cond-value" aria-label="Valor" required>
         ${source.unit ? `<span class="input-group-text">${escapeHtml(source.unit)}</span>` : ""}
       </div>`);
}

function renderActionValue($row) {
  const [type, path] = $row.find(".js-act-target").val().split("|");
  if (type === "alert") {
    $row.find(".js-act-value").html(`<input class="form-control js-act-message" placeholder="Texto do alerta" aria-label="Texto do alerta" required>`);
    return;
  }
  const e = entities.find((x) => `${x.path}/state` === path);
  const t = ACTUATOR_TYPES[e?.type] ?? {};
  $row.find(".js-act-value").html(`
    <select class="form-select js-act-state" aria-label="Estado">
      <option value="true">${t.on ?? "Ligado"}</option><option value="false">${t.off ?? "Desligado"}</option>
    </select>`);
}

function addRow(container, html, render) {
  const $row = $(html).appendTo(container);
  render($row);
}
const addCondition = () => addRow("#conditions", conditionRow(), renderConditionTest);
const addAction = () => addRow("#actions", actionRow(), renderActionValue);

function renderForm() {
  $("#rule-form").html(`
    <div class="mb-3">
      <label class="form-label" for="rule-name">Nome</label>
      <input id="rule-name" class="form-control" placeholder="Luz quando escurece" required>
    </div>
    <div class="rule-heading">
      <span>Se</span>
      <select id="rule-logic" class="form-select form-select-sm w-auto" aria-label="Juntar condições">
        <option value="AND">todas acontecerem</option>
        <option value="OR">alguma acontecer</option>
      </select>
    </div>
    <div id="conditions"></div>
    <button type="button" id="add-condition" class="btn btn-link">Juntar condição</button>
    <div class="rule-heading"><span>Então</span></div>
    <div id="actions"></div>
    <button type="button" id="add-action" class="btn btn-link">Juntar ação</button>
    <button class="btn btn-primary w-100 mt-3" type="submit">Guardar regra</button>
  `);
  addCondition();
  addAction();
}

function readForm() {
  const conditions = $("#conditions .condition-row").map(function () {
    const [source, path] = $(this).find(".js-cond-source").val().split("|");
    const $bool = $(this).find(".js-cond-bool");
    return $bool.length
      ? { source, path, operator: "==", value: $bool.val() === "true" }
      : { source, path, operator: $(this).find(".js-cond-op").val(), value: Number($(this).find(".js-cond-value").val()) };
  }).get();

  const actions = $("#actions .action-row").map(function () {
    const [type, path] = $(this).find(".js-act-target").val().split("|");
    return type === "alert"
      ? { type, message: $(this).find(".js-act-message").val().trim(), level: "warning" }
      : { type, path, state: $(this).find(".js-act-state").val() === "true" };
  }).get();

  return {
    name: $("#rule-name").val().trim(),
    enabled: true,
    logic: $("#rule-logic").val(),
    conditions,
    actions,
    createdAt: new Date().toISOString()
  };
}

function renderRules() {
  const list = Object.entries(rules);
  $("#rules-list").html(list.length
    ? list.map(([id, r]) => ruleItem(id, r, entities)).join("")
    : `<p class="empty">Ainda não há regras. Crie a primeira no formulário: por exemplo, ligar uma luz quando há movimento.</p>`);
}

const ALERT_ICON = { danger: "fa-triangle-exclamation", warning: "fa-circle-exclamation", info: "fa-circle-info" };

function renderAlerts(alerts) {
  const list = Object.values(alerts).reverse();
  $("#alerts-list").html(list.length
    ? list.map((a) => `
        <div class="list-row alert-${ALERT_ICON[a.level] ? a.level : "warning"}">
          <i class="fa-solid ${ALERT_ICON[a.level] ?? ALERT_ICON.warning} fa-fw"></i>
          <div class="list-main">${escapeHtml(a.message)}</div>
          <time class="list-time" datetime="${escapeHtml(a.createdAt)}">${timeAgo(a.createdAt)}</time>
        </div>`).join("")
    : `<p class="empty">Sem alertas.</p>`);
}

function bindEvents() {
  const $form = $("#rule-form");
  $form
    .on("click", "#add-condition", addCondition)
    .on("click", "#add-action", addAction)
    .on("click", ".js-remove-row", function () {
      const $row = $(this).closest(".rule-row");
      if ($row.siblings().length) $row.remove(); // mantém pelo menos uma linha
    })
    .on("change", ".js-cond-source", function () { renderConditionTest($(this).closest(".rule-row")); })
    .on("change", ".js-act-target", function () { renderActionValue($(this).closest(".rule-row")); })
    .on("submit", async (e) => {
      e.preventDefault();
      const rule = readForm();
      if (!rule.name) return toast("Dê um nome à regra", "warning");
      try {
        await add(DB.RULES, rule);
        toast("Regra guardada");
        renderForm();
      } catch (err) {
        toast("Não foi possível guardar a regra: " + err.message, "danger");
      }
    });

  $("#rules-list")
    .on("change", ".js-toggle-rule", function () {
      patch(`${DB.RULES}/${$(this).attr("data-id")}`, { enabled: this.checked });
    })
    .on("click", ".js-delete-rule", async function () {
      const { id, name } = this.dataset;
      if (!await confirmDialog({ title: `Apagar “${name}”?`, text: "A regra deixa de ser avaliada.", action: "Apagar regra" })) return;
      await removePath(`${DB.RULES}/${id}`);
      toast("Regra apagada");
    });
}

export function initRules() {
  bindEvents();

  // O formulário e as frases das regras dependem dos dispositivos existentes
  let signature = null;
  listenHouse((merged, rawZones, devices) => {
    zones = merged;
    entities = allEntities(merged, unassignedEntities(rawZones, devices));
    const sig = zonesSignature(zones);
    if (sig !== signature) {
      signature = sig;
      renderForm();
      renderRules();
    }
  });

  listen(DB.RULES, (data) => { rules = data ?? {}; renderRules(); });
  listenLast(DB.ALERTS, 10, renderAlerts);

  // Sem a iot-app a correr as regras ficam guardadas mas não fazem nada: avisa
  listen(DB.EXTERNAL, (external) => {
    const stopped = !(Date.now() - Date.parse(external?.updatedAt) < IOT_APP_STOPPED_MS);
    $("#rules-stopped").toggleClass("d-none", !stopped);
  });
}
