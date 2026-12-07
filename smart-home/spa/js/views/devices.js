// Ecrã 3 — Divisões e dispositivos.
//   - criar e remover divisões (adenda da Época Normal)
//   - adicionar e remover sensores e atuadores em cada divisão (enunciado, 3.º ecrã)
import { listen, write, removePath } from "../services/data.js";
import { DB, SENSOR_TYPES, ACTUATOR_TYPES, ROOM_TYPES, DEVICE_SOURCES } from "../config/constants.js";
import { escapeHtml, slugify, toast } from "../utils/format.js";

let zones = {};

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
  return `
    <li class="list-group-item d-flex justify-content-between align-items-center">
      <div>
        <i class="fa-solid ${type.icon} text-secondary me-2"></i>${escapeHtml(d.name)}
        <div class="small text-muted">${type.label} · ${DEVICE_SOURCES[d.source] ?? "Simulado"}</div>
      </div>
      <button type="button" class="btn btn-sm btn-outline-danger js-remove-device"
              data-path="${DB.ZONES}/${zoneId}/${kind}/${id}" data-name="${escapeHtml(d.name)}" title="Remover">
        <i class="fa-solid fa-trash"></i>
      </button>
    </li>`;
}

function renderList() {
  const sorted = Object.entries(zones).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));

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
  const source = $("#device-source").val();
  const t = typesOf(kind)[type];

  // Se não houver nome, usa o nome do tipo (ex.: "Temperatura", "Temperatura 2")
  const count = Object.values(zones[zoneId][kind] ?? {}).filter((d) => d.type === type).length;
  const name = $("#device-name").val().trim() || (count ? `${t.label} ${count + 1}` : t.label);

  const id = `${zoneId}_${type}_${Date.now().toString(36)}`;
  const base = { type, name, source, simulated: source === "sim", updatedAt: now() };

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
    if (!confirm(`Remover a divisão "${zones[zoneId]?.name}" e todos os seus dispositivos?`)) return;
    await removePath(`${DB.ZONES}/${zoneId}`);
    toast("Divisão removida");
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
  $("#device-source").html(options(DEVICE_SOURCES)).val("sim");
  renderTypeSelect();
  bindEvents();

  listen(DB.ZONES, (data) => {
    zones = data ?? {};
    renderZoneSelect();
    renderList();
  });
}
