// Ecrã 3 — Divisões e dispositivos.
//   - criar e remover divisões (adenda da Época Normal)
//   - adicionar e remover sensores e atuadores em cada divisão (enunciado, 3.º ecrã)
//   - dispositivos reais (ESP32): estado online/offline, lista "Por atribuir",
//     atribuir a uma divisão e tirar de uma divisão (campo "zone" em devices/...)
import { write, patch, removePath } from "../services/firebase.js";
import { listenHouse, unassignedEntities, isOnline } from "../services/house.js";
import { DB, SENSOR_TYPES, ACTUATOR_TYPES, ROOM_TYPES } from "../config/constants.js";
import { sensorText } from "../components/sensor-item.js";
import { stateLabel } from "../components/actuator-item.js";
import { confirmDialog } from "../utils/dialog.js";
import { escapeHtml, slugify, toast, timeAgo, plural, zonesSignature } from "../utils/format.js";

let zones = {};    // divisões como estão na BD (só o que foi criado no site)
let merged = {};   // divisões + sensores/atuadores dos ESP32 atribuídos (services/house.js)
let devices = {};  // devices/: o que cada ESP32 publicou

const now = () => new Date().toISOString();
const typesOf = (kind) => (kind === "sensors" ? SENSOR_TYPES : ACTUATOR_TYPES);

/** Devolve as opções <option> de um objeto { chave: { label } } ou { chave: "texto" }. */
function options(obj) {
  return Object.entries(obj)
    .map(([key, v]) => `<option value="${key}">${escapeHtml(v.label ?? v)}</option>`)
    .join("");
}

// ---- Desenho ------------------------------------------------------------------

/** Lista de divisões do formulário "Novo dispositivo". */
function renderZoneSelect() {
  const selected = $("#device-zone").val();
  const sorted = Object.entries(zones).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));
  $("#device-zone").html(sorted.map(([id, z]) => `<option value="${id}">${escapeHtml(z.name)}</option>`).join(""));
  if (zones[selected]) $("#device-zone").val(selected);
}

/** Tipos de sensor ou de atuador, conforme a categoria escolhida. */
function renderTypeSelect() {
  $("#device-type").html(options(typesOf($("#device-kind").val())));
}

function deviceRow(zoneId, kind, id, d) {
  const type = typesOf(kind)[d.type] ?? { icon: "fa-circle-question", label: d.type };
  const name = escapeHtml(d.name);

  // Do ESP32: não se apaga (o hardware continua lá), só se tira da divisão
  const button = d.deviceId
    ? `<button type="button" class="btn btn-icon js-unassign" data-path="${d.path}" data-name="${name}" title="Tirar da divisão">
         <i class="fa-solid fa-link-slash"></i></button>`
    : `<button type="button" class="btn btn-icon js-remove-device" data-path="${DB.ZONES}/${zoneId}/${kind}/${id}" data-name="${name}" title="Apagar">
         <i class="fa-solid fa-trash-can"></i></button>`;

  return `
    <div class="list-row">
      <i class="fa-solid ${type.icon} fa-fw device-icon"></i>
      <div class="list-main">${name}<div class="list-text">${type.label}${d.deviceId ? "" : ", simulado"}</div></div>
      ${button}
    </div>`;
}

/** Placas ESP32 que já comunicaram e se estão ligadas. */
function renderDeviceStatus() {
  const list = Object.entries(devices);
  if (!list.length) {
    $("#esp-list").html(`<p class="empty">Nenhuma placa ligada. Quando um ESP32 entrar com a conta da casa, aparece aqui sozinho.</p>`);
    return;
  }
  $("#esp-list").html(list.map(([id, d]) => {
    const online = isOnline(d);
    // Só se pode remover um ESP32 offline: um ligado voltava a aparecer logo, e incompleto
    const removeButton = online ? "" : `
      <button type="button" class="btn btn-icon js-remove-esp" data-device="${escapeHtml(id)}" title="Remover esta placa">
        <i class="fa-solid fa-trash-can"></i></button>`;
    const count = [
      plural(Object.keys(d.sensors ?? {}).length, "sensor", "sensores"),
      plural(Object.keys(d.actuators ?? {}).length, "atuador", "atuadores")
    ].join(" e ");
    return `
      <div class="list-row">
        <i class="fa-solid fa-microchip fa-fw device-icon"></i>
        <div class="list-main">${escapeHtml(d.name ?? id)}<div class="list-text">${count}, ${escapeHtml(id)}</div></div>
        <span class="${online ? "value-good" : "value-muted"}">${online ? "Ligada" : `Desligada, vista ${timeAgo(d.lastSeen)}`}</span>
        ${removeButton}
      </div>`;
  }).join(""));
}

/** Valor/estado atual de um dispositivo (para o reconhecer: "qual destes PIR é este?"). */
const currentText = (e) => (e.kind === "sensors" ? sensorText(e) : stateLabel(e));

// A lista só é redesenhada quando muda O QUE lá está (não quando mudam valores),
// senão o menu de escolha da divisão fechava a cada leitura do ESP32.
let unassignedSig = "";

/** Sensores e atuadores dos ESP32 que ainda não estão numa divisão. */
function renderUnassigned() {
  const list = unassignedEntities(zones, devices);
  $("#unassigned-count").text(list.length);
  $("#unassigned-section").toggleClass("d-none", !list.length);

  const sig = JSON.stringify([list.map((e) => [e.path, e.name]), Object.entries(zones).map(([id, z]) => [id, z.name])]);
  if (sig === unassignedSig) {
    // Mesma lista: só atualiza os valores
    for (const e of list) $(`#unassigned-list [data-now="${e.path}"]`).text(currentText(e));
    return;
  }
  unassignedSig = sig;

  const sortedZones = Object.entries(zones).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));
  const zoneOptions = sortedZones.map(([id, z]) => `<option value="${id}">${escapeHtml(z.name)}</option>`).join("");
  const severalBoards = Object.keys(devices).length > 1; // só diz de que placa é se houver mais do que uma

  $("#unassigned-list").html(list.map((e) => {
    const type = typesOf(e.kind)[e.type] ?? { icon: "fa-circle-question", label: e.type };
    const name = escapeHtml(e.name ?? e.id);
    return `
      <div class="list-row">
        <i class="fa-solid ${type.icon} fa-fw device-icon"></i>
        <div class="list-main">${name}<div class="list-text">${severalBoards ? escapeHtml(e.deviceName) : type.label}</div></div>
        <span class="list-now" data-now="${e.path}">${escapeHtml(currentText(e))}</span>
        ${sortedZones.length ? `
          <div class="assign">
            <select class="form-select form-select-sm js-assign-zone" aria-label="Divisão para ${name}">
              <option value="">Escolher divisão</option>${zoneOptions}
            </select>
          </div>` : ""}
      </div>`;
  }).join("") + (sortedZones.length ? "" : `<p class="empty">Crie primeiro uma divisão para os poder atribuir.</p>`));

  // Guarda o caminho em cada menu (o caminho identifica o sensor/atuador na BD)
  $("#unassigned-list .js-assign-zone").each(function (i) { $(this).attr("data-path", list[i].path); });
}

let listSig = "";

function renderList() {
  // Só redesenha se mudarem as divisões ou os dispositivos (não os valores)
  const sig = zonesSignature(merged);
  if (sig === listSig) return;
  listSig = sig;

  const sorted = Object.entries(merged).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));

  if (!sorted.length) {
    $("#devices-list").html(`<div class="list"><p class="empty">Ainda não há divisões. Comece por <a href="#dispositivos" data-bs-toggle="modal" data-bs-target="#zone-modal">criar a primeira</a>.</p></div>`);
    return;
  }

  $("#devices-list").html(`<div class="rooms-grid">${sorted.map(([zoneId, z]) => {
    const sensors = Object.entries(z.sensors ?? {});
    const actuators = Object.entries(z.actuators ?? {});
    return `
      <section class="list">
        <header class="list-head">
          <h3><i class="fa-solid ${z.icon ?? "fa-house"} fa-fw"></i>${escapeHtml(z.name)}</h3>
          <button type="button" class="btn btn-icon js-remove-zone" data-zone="${zoneId}" title="Apagar divisão">
            <i class="fa-solid fa-trash-can"></i></button>
        </header>
        ${sensors.map(([id, s]) => deviceRow(zoneId, "sensors", id, s)).join("")}
        ${actuators.map(([id, a]) => deviceRow(zoneId, "actuators", id, a)).join("")}
        ${!sensors.length && !actuators.length ? `<p class="empty">Sem dispositivos.</p>` : ""}
      </section>`;
  }).join("")}</div>`);
}

// ---- Criar ----------------------------------------------------------------------

/** Gera um id a partir do nome, sem repetir ids que já existem (ex.: "sala", "sala_2"). */
function uniqueZoneId(name) {
  const base = slugify(name) || "divisao";
  let id = base;
  for (let i = 2; zones[id]; i++) id = `${base}_${i}`;
  return id;
}

async function createZone() {
  const name = $("#zone-name").val().trim();
  if (!name) return;
  const roomType = $("#zone-type").val();
  const id = uniqueZoneId(name);
  const order = Object.keys(zones).length + 1;

  await write(`${DB.ZONES}/${id}`, { name, roomType, icon: ROOM_TYPES[roomType].icon, order });
  $("#zone-form")[0].reset();
  bootstrap.Modal.getInstance("#zone-modal")?.hide();
  toast(`${name} criada`);
}

async function createDevice() {
  const zoneId = $("#device-zone").val();
  if (!zoneId) return toast("Crie primeiro uma divisão", "warning");

  const kind = $("#device-kind").val();
  const type = $("#device-type").val();
  const t = typesOf(kind)[type];

  // Se não houver nome, usa o nome do tipo (ex.: "Temperatura", "Temperatura 2")
  const count = Object.values(zones[zoneId][kind] ?? {}).filter((d) => d.type === type).length;
  const name = $("#device-name").val().trim() || (count ? `${t.label} ${count + 1}` : t.label);

  const id = `${zoneId}_${type}_${Date.now().toString(36)}`;
  const base = { type, name, source: "sim", simulated: true, updatedAt: now() };

  if (kind === "sensors") {
    await write(`${DB.ZONES}/${zoneId}/sensors/${id}`, { ...base, unit: t.unit, value: t.boolean ? false : null });
  } else {
    await write(`${DB.ZONES}/${zoneId}/actuators/${id}`, { ...base, state: false, ...(t.hasLevel ? { level: 50 } : {}) });
  }
  $("#device-name").val("");
  bootstrap.Modal.getInstance("#device-modal")?.hide();
  toast(`${name} adicionado a ${zones[zoneId].name}`);
}

// ---- Eventos ----------------------------------------------------------------------
function bindEvents() {
  $("#zone-form").on("submit", (e) => { e.preventDefault(); createZone(); });
  $("#device-form").on("submit", (e) => { e.preventDefault(); createDevice(); });
  $("#device-kind").on("change", renderTypeSelect);

  $("#devices-list").on("click", ".js-remove-zone", async function () {
    const zoneId = $(this).attr("data-zone");
    const ok = await confirmDialog({
      title: `Apagar “${zones[zoneId]?.name}”?`,
      text: "Os dispositivos simulados desta divisão são apagados. Os do ESP32 voltam a Por atribuir.",
      action: "Apagar divisão"
    });
    if (!ok) return;

    // Os sensores/atuadores do ESP32 desta divisão ficam sem divisão (voltam à lista)
    const pending = [];
    for (const [deviceId, d] of Object.entries(devices)) {
      for (const kind of ["sensors", "actuators"]) {
        for (const [id, e] of Object.entries(d[kind] ?? {})) {
          if (e.zone === zoneId) pending.push(patch(`${DB.DEVICES}/${deviceId}/${kind}/${id}`, { zone: null }));
        }
      }
    }
    await Promise.all(pending);
    await removePath(`${DB.ZONES}/${zoneId}`);
    toast("Divisão apagada");
  });

  // ESP32 que já não se usa (ex.: placa trocada): apaga o registo e tudo o que ele tinha
  $("#esp-list").on("click", ".js-remove-esp", async function () {
    const id = $(this).attr("data-device");
    const name = devices[id]?.name ?? id;
    const ok = await confirmDialog({
      title: `Remover “${name}”?`,
      text: `A placa ${id} e os seus sensores e atuadores saem do site. Se a voltar a ligar, ela regista-se outra vez.`,
      action: "Remover placa"
    });
    if (!ok) return;
    if (isOnline(devices[id])) return toast("A placa voltou a ligar-se, por isso não foi removida", "warning");
    await removePath(`${DB.DEVICES}/${id}`);
    toast("Placa removida");
  });

  // ESP32: tirar de uma divisão (não apaga, volta a "Por atribuir")
  $("#devices-list").on("click", ".js-unassign", async function () {
    await patch($(this).attr("data-path"), { zone: null });
    toast(`${$(this).attr("data-name")} voltou a Por atribuir`);
  });

  // ESP32: escolher a divisão atribui logo
  $("#unassigned-list").on("change", ".js-assign-zone", async function () {
    const zoneId = this.value;
    if (!zoneId) return;
    await patch($(this).attr("data-path"), { zone: zoneId });
    toast(`Atribuído a ${zones[zoneId]?.name ?? zoneId}`);
  });

  $("#devices-list").on("click", ".js-remove-device", async function () {
    const { name, path } = this.dataset;
    if (!await confirmDialog({ title: `Apagar “${name}”?`, text: "As regras que o usam deixam de funcionar.", action: "Apagar dispositivo" })) return;
    await removePath(path);
    toast("Dispositivo apagado");
  });
}

// ---- Arranque ----------------------------------------------------------------------
export function initDevices() {
  $("#zone-type").html(options(ROOM_TYPES));
  renderTypeSelect();
  bindEvents();

  listenHouse((mergedZones, rawZones, rawDevices) => {
    merged = mergedZones;
    zones = rawZones;
    devices = rawDevices;
    renderZoneSelect();
    renderDeviceStatus();
    renderUnassigned();
    renderList();
  });
}
