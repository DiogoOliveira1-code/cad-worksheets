// Ecrã 1 — Visão geral da casa + cartões das divisões + painel lateral da divisão.
// Requisitos: a) infos gerais, b) divisões, g) tempo real.
import { listen, patch } from "../services/firebase.js";
import { listenHouse } from "../services/house.js";
import { DB } from "../config/constants.js";
import { infoCard } from "../components/info-card.js";
import { zoneCard } from "../components/zone-card.js";
import { sensorValue } from "../components/sensor-item.js";
import { actuatorControls } from "../components/actuator-item.js";
import { createRoomPanel } from "../components/room-panel.js";
import { formatValue, formatTime, toast, zonesSignature } from "../utils/format.js";
let zones = {};
let external = {};
let panel = null;
let zonesSig = "";
const expanded = {}; // divisões com a lista aberta, ex.: { sala: true } // assinatura da estrutura desenhada (que divisões e dispositivos existem)

/** Escrita comum aos controlos: a SPA só escreve na BD; o IoT ouve e atua. */
async function setActuator(path, fields) {
  try {
    await patch(path, { ...fields, updatedAt: new Date().toISOString() });
  } catch (err) {
    toast("Erro ao alterar atuador: " + err.message, "danger");
  }
}

/** Calcula os indicadores gerais a partir de todas as divisões. */
function computeSummary() {
  const temps = [];
  const hums = [];
  let power = 0;
  let openContacts = 0;
  let motion = 0;

  for (const zone of Object.values(zones)) {
    for (const s of Object.values(zone.sensors ?? {})) {
      if (s.offline) continue; // ESP32 desligado: o último valor já não conta
      if (s.type === "temperature" && typeof s.value === "number") temps.push(s.value);
      if (s.type === "humidity" && typeof s.value === "number") hums.push(s.value);
      if (s.type === "power" && typeof s.value === "number") power += s.value;
      if (s.type === "contact" && s.value === true) openContacts++;
      if ((s.type === "motion" || s.type === "ir_barrier") && s.value === true) motion++;
    }
  }

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  return { avgTemp: avg(temps), avgHum: avg(hums), power, openContacts, motion };
}

function renderGeneralInfo() {
  const s = computeSummary();
  const w = external.weather ?? {};
  const aq = external.airQuality ?? {};
  const sun = external.sun ?? {};

  const secure = s.openContacts === 0;

  $("#general-info").html([
    infoCard({ icon: "fa-temperature-half", label: "Temperatura interior", value: formatValue(s.avgTemp, "°C"), detail: `Humidade ${formatValue(s.avgHum, "%")}` }),
    infoCard({ icon: "fa-bolt", label: "Consumo atual", value: formatValue(s.power, "W"), color: "warning" }),
    infoCard({
      icon: secure ? "fa-shield-halved" : "fa-triangle-exclamation",
      label: "Segurança",
      value: secure ? "Tudo fechado" : `${s.openContacts} aberta(s)`,
      detail: `${s.motion} divisão(ões) com movimento`,
      color: secure ? "success" : "danger"
    }),
    infoCard({
      icon: "fa-cloud-sun",
      label: "Exterior",
      value: formatValue(w.temperature, "°C"),
      detail: `AQI ${formatValue(aq.europeanAqi)} · ☀ ${formatTime(sun.sunrise)} – ${formatTime(sun.sunset)}`,
      color: "info"
    })
  ].join(""));
}

function renderZones() {
  const sorted = Object.entries(zones).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));
  $("#zones-container").html(
    sorted.length
      ? sorted.map(([id, z]) => zoneCard(id, z)).join("")
      : `<p class="text-muted">Ainda não existem divisões. Adicione no ecrã Dispositivos.</p>`
  );

  // Os cartões foram recriados: volta a abrir, sem animação, os que estavam abertos
  for (const zoneId in expanded) {
    if (expanded[zoneId]) openZone(zoneId, false);
  }
}

// ---- Abrir e fechar a lista de uma divisão (GSAP) ---------------------------
const COVER_OPEN = 70;    // altura da imagem com a lista aberta (px)
const COVER_CLOSED = 160; // altura da imagem com a lista fechada (px)

function zoneParts(zoneId) {
  const $card = $(`[data-zone-card="${zoneId}"]`);
  return {
    cover: $card.find(".zone-cover")[0],
    details: $card.find(".zone-details")[0],
    items: $card.find(".zone-details h6, .zone-details .device-row").toArray()
  };
}

/** Abre a lista. animate = false põe logo no estado final (usado depois de recriar os cartões). */
function openZone(zoneId, animate = true) {
  const { cover, details, items } = zoneParts(zoneId);
  if (!cover) return;
  gsap.killTweensOf([cover, details, ...items]); // pára uma animação que ainda esteja a correr

  if (!animate) {
    gsap.set(cover, { height: COVER_OPEN });
    gsap.set(details, { height: "auto" });
    gsap.set(items, { opacity: 1, y: 0 });
    return;
  }

  gsap.timeline()
    .to(cover, { height: COVER_OPEN, duration: 0.35, ease: "power2.out" })
    .to(details, { height: "auto", duration: 0.4, ease: "power2.out" }, "<")
    .fromTo(items, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.25, stagger: 0.04 }, "-=0.2");
}

function closeZone(zoneId) {
  const { cover, details, items } = zoneParts(zoneId);
  if (!cover) return;
  gsap.killTweensOf([cover, details, ...items]);

  gsap.timeline()
    .to(details, { height: 0, duration: 0.3, ease: "power2.in" })
    .to(cover, { height: COVER_CLOSED, duration: 0.3, ease: "power2.out" }, "<");
}
/**
 * Atualiza só os valores dos cartões que já estão no ecrã, sem os recriar.
 * Usado quando a estrutura não mudou (só mudaram leituras ou estados).
 */
function refreshZones() {
  for (const [zoneId, zone] of Object.entries(zones)) {
    const $card = $(`[data-zone-card="${zoneId}"]`);

    for (const [id, s] of Object.entries(zone.sensors ?? {})) {
      const $row = $card.find(`[data-sensor-id="${id}"]`);
      $row.find(".js-value").html(sensorValue(s));
      $row.find(".js-time").text(formatTime(s.updatedAt));
    }

    for (const [id, a] of Object.entries(zone.actuators ?? {})) {
      $card.find(`[data-actuator-id="${id}"] .js-controls`).html(actuatorControls(zoneId, id, a));
    }
  }
}
export function initDashboard() {
  panel = createRoomPanel({
    onToggle: (path, state) => setActuator(path, { state }),
    onLevel: (path, level) => setActuator(path, { level })
  });

  listen(DB.HOME, (home) => home?.name && $("#home-name").text(home.name));

  // Divisões + sensores/atuadores dos ESP32 atribuídos a cada divisão (services/house.js)
  listenHouse((merged) => {
    zones = merged;

    // Estrutura nova (divisão ou dispositivo criado/apagado) → redesenha tudo.
    // Só valores novos → atualiza os textos e mantém os cartões.
    const sig = zonesSignature(zones);
    if (sig !== zonesSig) {
      zonesSig = sig;
      renderZones();
    } else {
      refreshZones();
    }

    renderGeneralInfo();
    panel.update(zones);
  });

  listen(DB.EXTERNAL, (data) => {
    external = data ?? {};
    renderGeneralInfo();
  });

  // Ao sair do ecrã principal, fecha o painel lateral
  window.addEventListener("hashchange", () => {
    if (!location.hash.startsWith("#dashboard") && location.hash !== "") panel.close();
  });

  // Clicar na imagem da divisão: abre ou fecha a lista
  $("#zones-container").on("click", ".js-toggle-zone", function () {
    const zoneId = $(this).data("zone");
    expanded[zoneId] = !expanded[zoneId];
    if (expanded[zoneId]) openZone(zoneId);
    else closeZone(zoneId);
  });

  // Botão "Detalhes" de cada cartão: abre o painel lateral da divisão
  $("#zones-container").on("click", ".js-open-room", function () {
    const zoneId = $(this).data("zone");
    panel.open(zoneId, zones[zoneId]);
  });

  // Botões dos cartões
  $("#zones-container").on("click", ".js-toggle-actuator", function () {
    setActuator($(this).data("path"), { state: !($(this).data("state") === true) });
  });
}
