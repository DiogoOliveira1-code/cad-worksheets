// Ecrã 3 — Divisões e dispositivos.
//   - criar e remover divisões (adenda da Época Normal)
//   - adicionar e remover sensores e atuadores em cada divisão (enunciado, 3.º ecrã)
//   - dispositivos reais (ESP32): estado online/offline, lista "Por atribuir",
//     atribuir a uma divisão e tirar de uma divisão (campo "zone" em devices/...)
import { write, patch, removePath } from "../services/firebase.js";
import { listenHouse, unassignedEntities, isOnline } from "../services/house.js";
import { DB, SENSOR_TYPES, ACTUATOR_TYPES, ROOM_TYPES, DEVICE_SOURCES } from "../config/constants.js";
import { escapeHtml, slugify, toast, formatValue, formatDateTime, zonesSignature } from "../utils/format.js";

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

  // Do ESP32: não se apaga (o hardware continua lá), só se tira da divisão
  const button = d.deviceId
    ? `<button type="button" class="btn btn-sm btn-outline-secondary js-unassign" data-path="${d.path}"
               data-name="${escapeHtml(d.name)}" title="Tirar da divisão (volta a Por atribuir)">
         <i class="fa-solid fa-link-slash"></i>
       </button>`
    : `<button type="button" class="btn btn-sm btn-outline-danger js-remove-device"
               data-path="${DB.ZONES}/${zoneId}/${kind}/${id}" data-name="${escapeHtml(d.name)}" title="Remover">
         <i class="fa-solid fa-trash"></i>
       </button>`;

  return `
    <li class="list-group-item d-flex justify-content-between align-items-center">
      <div>
        <i class="fa-solid ${type.icon} text-secondary me-2"></i>${escapeHtml(d.name)}
        <div class="small text-muted">${type.label} · ${DEVICE_SOURCES[d.source] ?? "Simulado"}</div>
      </div>
      ${button}
    </li>`;
}

/** Cartão com os ESP32 que já comunicaram e se estão online. */
function renderDeviceStatus() {
  const list = Object.entries(devices);
  if (!list.length) {
    $("#esp-list").html(`<div class="list-group-item text-muted small">
      <i class="fa-solid fa-circle-info fa-fw me-1"></i>Nenhum ESP32 ligado ainda. Quando um ESP32 entrar com a conta da casa, aparece aqui.</div>`);
    return;
  }
  $("#esp-list").html(list.map(([id, d]) => {
    const online = isOnline(d);
    // Só se pode remover um ESP32 offline: um ligado voltava a aparecer logo, e incompleto
    const removeButton = online ? "" : `
          <button type="button" class="btn btn-sm btn-outline-danger js-remove-esp"
                  data-device="${escapeHtml(id)}" title="Remover este ESP32">
            <i class="fa-solid fa-trash"></i>
          </button>`;
    const n = Object.keys(d.sensors ?? {}).length + Object.keys(d.actuators ?? {}).length;
    return `
      <div class="list-group-item d-flex justify-content-between align-items-center">
        <div>
          <i class="fa-solid fa-microchip fa-fw me-1"></i><strong>${escapeHtml(d.name ?? id)}</strong>
          <div class="small text-muted">${escapeHtml(id)} · ${n} dispositivos · visto ${formatDateTime(d.lastSeen)}</div>
        </div>
        <div class="d-flex align-items-center gap-2">
          <span class="badge text-bg-${online ? "success" : "secondary"}">${online ? "online" : "offline"}</span>${removeButton}
        </div>
      </div>`;
  }).join(""));
}

/** Texto do valor/estado atual de uma entidade (para a reconhecer: "qual destes PIR é este?"). */
function currentText(e) {
  const type = typesOf(e.kind)[e.type] ?? { unit: "" };
  const v = e.kind === "sensors"
    ? (type.boolean ? (e.value ? type.on : type.off) : formatValue(e.value, e.unit ?? type.unit))
    : (e.state ? (type.on ?? "ON") : (type.off ?? "OFF"));
  return String(v ?? "—");
}

// A lista só é redesenhada quando muda O QUE lá está (não quando mudam valores),
// senão o menu de escolha da divisão fechava a cada leitura do ESP32.
let unassignedSig = "";

/** Sensores e atuadores dos ESP32 que ainda não estão numa divisão. */
function renderUnassigned() {
  const list = unassignedEntities(zones, devices);
  $("#unassigned-count").text(list.length);

  const sig = JSON.stringify([list.map((e) => [e.path, e.name]), Object.entries(zones).map(([id, z]) => [id, z.name])]);
  if (sig === unassignedSig) {
    // Mesma lista: só atualiza os valores
    for (const e of list) $(`#unassigned-list [data-now="${e.path}"]`).text(currentText(e));
    return;
  }
  unassignedSig = sig;

  if (!list.length) {
    $("#unassigned-list").html(`<div class="list-group-item text-muted small">
      <i class="fa-solid fa-check fa-fw me-1"></i>Todos os dispositivos estão atribuídos a uma divisão.</div>`);
    return;
  }

  const sortedZones = Object.entries(zones).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));
  const zoneOptions = sortedZones.map(([id, z]) => `<option value="${id}">${escapeHtml(z.name)}</option>`).join("");

  $("#unassigned-list").html(list.map((e) => {
    const type = typesOf(e.kind)[e.type] ?? { icon: "fa-circle-question", label: e.type, unit: "" };
    return `
      <div class="list-group-item">
        <div class="d-flex justify-content-between align-items-center mb-2">
          <div>
            <i class="fa-solid ${type.icon} fa-fw text-secondary me-1"></i>${escapeHtml(e.name ?? e.id)}
            <div class="small text-muted">${type.label} · ${escapeHtml(e.deviceName)} · agora: <span data-now="${e.path}">${escapeHtml(currentText(e))}</span></div>
          </div>
        </div>
        ${sortedZones.length ? `
          <div class="input-group input-group-sm">
            <select class="form-select js-assign-zone">${zoneOptions}</select>
            <button type="button" class="btn btn-primary js-assign" data-path="${e.path}">
              <i class="fa-solid fa-link me-1"></i>Atribuir
            </button>
          </div>` : `<div class="small text-muted">Crie primeiro uma divisão para lhe atribuir este dispositivo.</div>`}
      </div>`;
  }).join(""));
}

let listSig = "";

function renderList() {
  // Só redesenha se mudarem as divisões ou os dispositivos (não os valores)
  const sig = zonesSignature(merged);
  if (sig === listSig) return;
  listSig = sig;

  const sorted = Object.entries(merged).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));

  if (!sorted.length) {
    $("#devices-list").html(`<p class="text-muted">Ainda não existem divisões. Crie a primeira no formulário ao lado.</p>`);
    return;
  }

  $("#devices-list").html(sorted.map(([zoneId, z]) => {
    const sensors = Object.entries(z.sensors ?? {});
    const actuators = Object.entries(z.actuators ?? {});
    return `
      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span><i class="fa-solid ${z.icon ?? "fa-house"} me-2"></i><strong>${escapeHtml(z.name)}</strong>
            <span class="text-muted small ms-1">${ROOM_TYPES[z.roomType]?.label ?? ""}</span></span>
          <button type="button" class="btn btn-sm btn-outline-danger js-remove-zone" data-zone="${zoneId}">
            <i class="fa-solid fa-trash me-1"></i>Apagar divisão
          </button>
        </div>
        <ul class="list-group list-group-flush">
          ${sensors.map(([id, s]) => deviceRow(zoneId, "sensors", id, s)).join("")}
          ${actuators.map(([id, a]) => deviceRow(zoneId, "actuators", id, a)).join("")}
          ${!sensors.length && !actuators.length ? `<li class="list-group-item text-muted small">Sem dispositivos</li>` : ""}
        </ul>
      </div>`;
  }).join(""));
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
  toast(`Divisão "${name}" criada`);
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
  toast(`"${name}" adicionado a ${zones[zoneId].name}`);
}

// ---- Eventos ----------------------------------------------------------------------
function bindEvents() {
  $("#zone-form").on("submit", (e) => { e.preventDefault(); createZone(); });
  $("#device-form").on("submit", (e) => { e.preventDefault(); createDevice(); });
  $("#device-kind").on("change", renderTypeSelect);

  $("#devices-list").on("click", ".js-remove-zone", async function () {
    const zoneId = $(this).data("zone");
    if (!confirm(`Remover a divisão "${zones[zoneId]?.name}"? Os dispositivos criados no site são apagados; os do ESP32 voltam a "Por atribuir".`)) return;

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
    toast("Divisão removida");
  });

  // ESP32 que já não se usa (ex.: placa trocada): apaga o registo e tudo o que ele tinha
  $("#esp-list").on("click", ".js-remove-esp", async function () {
    const id = String($(this).data("device"));
    const name = devices[id]?.name ?? id;
    if (!confirm(`Remover "${name}" (${id})? Os sensores e atuadores desta placa desaparecem do site. Se a voltar a ligar, ela regista-se outra vez.`)) return;
    if (isOnline(devices[id])) return toast("Este ESP32 voltou a ligar-se, por isso não foi removido", "warning");
    await removePath(`${DB.DEVICES}/${id}`);
    toast(`"${name}" removido`);
  });

  // ESP32: tirar de uma divisão (não apaga, volta a "Por atribuir")
  $("#devices-list").on("click", ".js-unassign", async function () {
    await patch($(this).data("path"), { zone: null });
    toast(`"${$(this).data("name")}" voltou a "Por atribuir"`);
  });

  // ESP32: atribuir a uma divisão
  $("#unassigned-list").on("click", ".js-assign", async function () {
    const zoneId = $(this).closest(".input-group").find(".js-assign-zone").val();
    await patch($(this).data("path"), { zone: zoneId });
    toast(`Atribuído a ${zones[zoneId]?.name ?? zoneId}`);
  });

  $("#devices-list").on("click", ".js-remove-device", async function () {
    if (!confirm(`Remover "${$(this).data("name")}"?`)) return;
    await removePath($(this).data("path"));
    toast("Dispositivo removido");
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
