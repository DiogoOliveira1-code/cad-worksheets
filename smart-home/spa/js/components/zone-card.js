// Cartão de uma divisão: imagem no topo (clicável) e, escondidos por baixo, os sensores e atuadores.
// A animação de abrir/fechar está em views/dashboard.js (GSAP).
import { sensorItem } from "./sensor-item.js";
import { actuatorItem } from "./actuator-item.js";
import { ROOM_TYPES } from "../config/constants.js";
import { escapeHtml } from "../utils/format.js";

export function zoneCard(zoneId, zone) {
  const sensors = Object.entries(zone.sensors ?? {});
  const actuators = Object.entries(zone.actuators ?? {});
  const image = ROOM_TYPES[zone.roomType]?.image ?? "";

  return `
    <div class="col-md-6 col-xl-4">
      <div class="card zone-card" data-zone-card="${zoneId}">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span><i class="fa-solid ${zone.icon ?? "fa-house"} me-2"></i>${escapeHtml(zone.name)}</span>
          <button type="button" class="btn btn-sm btn-outline-secondary js-open-room" data-zone="${zoneId}">
            <i class="fa-solid fa-sliders me-1"></i>Detalhes
          </button>
        </div>

        <!-- Imagem da divisão: clicar abre/fecha a lista. Se a imagem não existir, fica só o gradiente. -->
        <button type="button" class="zone-cover js-toggle-zone" data-zone="${zoneId}"
                style="background-image: url('${image}'), linear-gradient(135deg, #3f4bff, #1b1f2a);">
          <i class="fa-solid ${zone.icon ?? "fa-house"}"></i>
          <span class="zone-hint">${sensors.length} sensores · ${actuators.length} atuadores</span>
        </button>

        <!-- Começa fechado (height: 0 no CSS); o GSAP abre-o -->
        <div class="zone-details">
          <div class="card-body">
            <h6 class="text-muted small text-uppercase">Sensores</h6>
            ${sensors.length ? sensors.map(([id, s]) => sensorItem(id, s)).join("") : `<p class="small text-muted">Sem sensores</p>`}

            <h6 class="text-muted small text-uppercase mt-3">Atuadores</h6>
            ${actuators.length ? actuators.map(([id, a]) => actuatorItem(zoneId, id, a)).join("") : `<p class="small text-muted">Sem atuadores</p>`}
          </div>
        </div>
      </div>
    </div>`;
}
