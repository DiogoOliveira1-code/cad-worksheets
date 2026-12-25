// Ecrã 1 — Painel: estado da casa, resumo e divisões.
// Requisitos: a) infos gerais, b) divisões, g) tempo real.
import { listen, listenLast, patch } from "../services/firebase.js";
import { listenHouse, unassignedEntities, isOnline } from "../services/house.js";
import { DB } from "../config/constants.js";
import { allEntities, securityState, houseSummary } from "../utils/house-state.js";
import { weatherText, airQualityText } from "../utils/weather.js";
import { houseStatus } from "../components/house-status.js";
import { summaryItem } from "../components/summary-item.js";
import { zoneCard, zoneSummary } from "../components/zone-card.js";
import { sensorValue, sensorNote } from "../components/sensor-item.js";
import { refreshActuator } from "../components/actuator-item.js";
import { formatValue, formatTime, timeAgo, plural, toast, zonesSignature } from "../utils/format.js";

const INTRUSION_RECENT_MS = 24 * 60 * 60 * 1000; // um alerta de intrusão fica no topo durante 24 h
const EXTERNAL_STALE_MS = 30 * 60 * 1000; // a iot-app atualiza de 10 em 10 min

let zones = {};
let entities = [];  // todos os sensores e atuadores, também os que estão por atribuir
let external = {};
let intrusion = null; // último alerta de nível "danger"
let zonesSig = "";  // assinatura da estrutura desenhada (que divisões e dispositivos existem)
const expanded = {}; // divisões com a lista aberta, ex.: { sala: true }

/** Escrita comum aos controlos: a SPA só escreve na BD; o ESP32 ouve e atua. */
async function setActuator(path, fields) {
  try {
    await patch(path, { ...fields, updatedAt: new Date().toISOString() });
  } catch (err) {
    toast("Não foi possível mudar o estado: " + err.message, "danger");
  }
}

/**
 * Desliga vários atuadores com UMA escrita por placa (ou divisão), em vez de uma por atuador:
 * chega tudo junto ao ESP32 e, no ecrã, mudam todos ao mesmo tempo.
 */
async function turnOff(actuators) {
  const updatedAt = new Date().toISOString();
  const updates = {}; // "devices/esp32-.../actuators" -> { "led1/state": false, "led1/updatedAt": ... }
  for (const { path } of actuators) {
    const cut = path.lastIndexOf("/");
    const parent = path.slice(0, cut), id = path.slice(cut + 1);
    updates[parent] = { ...updates[parent], [`${id}/state`]: false, [`${id}/updatedAt`]: updatedAt };
  }
  try {
    await Promise.all(Object.entries(updates).map(([parent, fields]) => patch(parent, fields)));
  } catch (err) {
    toast("Não foi possível apagar as luzes: " + err.message, "danger");
  }
}

// ---- Topo: estado da casa ----------------------------------------------------------

/** Só mexe na página se o conteúdo mudou (senão um botão podia ser trocado a meio de um clique). */
function setHtml($el, html) {
  if ($el.data("html") !== html) $el.data("html", html).html(html);
}

function renderStatus() {
  const state = securityState(entities);
  const $band = $("#house-status").attr("data-level", state.level);
  const recent = intrusion && Date.now() - Date.parse(intrusion.createdAt) < INTRUSION_RECENT_MS;
  setHtml($band, houseStatus(state, recent ? intrusion : null));
}

// ---- Resumo ------------------------------------------------------------------------

function outdoorItem() {
  const { weather, airQuality, sun, updatedAt } = external;
  if (!weather) {
    return summaryItem({ label: "Exterior", icon: "fa-cloud-sun", value: "—", detail: "Sem dados. Inicie a iot-app para os receber." });
  }
  const w = weatherText(weather.weatherCode);
  const stale = Date.now() - Date.parse(updatedAt) > EXTERNAL_STALE_MS;
  const now = Date.now();
  const nextSun = !sun ? "" : now < Date.parse(sun.sunrise) ? `Nascer do sol às ${formatTime(sun.sunrise)}`
    : now < Date.parse(sun.sunset) ? `Pôr do sol às ${formatTime(sun.sunset)}` : `O sol pôs-se às ${formatTime(sun.sunset)}`;
  const air = airQualityText(airQuality?.europeanAqi);

  return summaryItem({
    label: "Exterior",
    icon: w.icon,
    value: formatValue(weather.temperature, "°C"),
    detail: stale
      ? `<span class="value-warn">Dados de ${timeAgo(updatedAt)}. A iot-app está parada.</span>`
      : [w.text && air ? `${w.text}, ar ${air}` : w.text, nextSun].filter(Boolean).join("<br>")
  });
}

function renderSummary() {
  const s = houseSummary(entities);
  const items = [];

  if (s.temperature !== null) {
    items.push(summaryItem({
      label: "Interior",
      icon: "fa-temperature-half",
      value: formatValue(s.temperature, "°C"),
      detail: [
        s.humidity !== null ? `${formatValue(s.humidity, "%")} de humidade` : "",
        s.temperatureSensors > 1 ? `Média de ${s.temperatureSensors} sensores` : ""
      ].filter(Boolean).join("<br>")
    }));
  }

  items.push(outdoorItem());

  if (s.lights.length) {
    items.push(summaryItem({
      label: "Luzes",
      icon: "fa-lightbulb",
      value: s.lightsOn.length ? plural(s.lightsOn.length, "ligada", "ligadas") : "Apagadas",
      detail: `${plural(s.lights.length, "luz", "luzes")} no total`,
      action: s.lightsOn.length ? `<button type="button" class="btn btn-link js-lights-off">Apagar todas</button>` : ""
    }));
  }

  // Só aparece se houver um sensor de consumo: "0 W" sem sensor não quer dizer nada
  if (s.power !== null) {
    items.push(summaryItem({ label: "Consumo", icon: "fa-bolt", value: formatValue(Math.round(s.power), "W"), detail: "Neste momento" }));
  }

  setHtml($("#summary"), items.join(""));
}

// ---- Divisões ----------------------------------------------------------------------

function renderZones() {
  const sorted = Object.entries(zones).sort(([, a], [, b]) => (a.order ?? 99) - (b.order ?? 99));
  $("#zones-container").html(
    sorted.length
      ? sorted.map(([id, z]) => zoneCard(id, z)).join("")
      : `<p class="empty">Ainda não há divisões. Crie a primeira em <a href="#dispositivos">Dispositivos</a>.</p>`
  );

  // Os cartões foram recriados: volta a abrir, sem animação, os que estavam abertos
  for (const zoneId in expanded) {
    if (expanded[zoneId]) openZone(zoneId, false);
  }
}

/**
 * Atualiza só os valores dos cartões que já estão no ecrã, sem os recriar.
 * Usado quando a estrutura não mudou (só mudaram leituras ou estados).
 */
function refreshZones() {
  for (const [zoneId, zone] of Object.entries(zones)) {
    const $card = $(`[data-zone-card="${zoneId}"]`);
    const s = zoneSummary(zone);
    $card.find(".js-zone-main").text(s.main);
    $card.find(".js-zone-extra").text(s.extra);
    $card.find(".js-zone-facts").text(s.facts);

    for (const [id, x] of Object.entries(zone.sensors ?? {})) {
      const $row = $card.find(`[data-sensor-id="${id}"]`);
      $row.find(".js-value").html(sensorValue(x));
      $row.find(".js-note").text(sensorNote(x));
    }
    for (const [id, a] of Object.entries(zone.actuators ?? {})) {
      refreshActuator($card.find(`[data-actuator-id="${id}"]`), a);
    }
  }
}

// ---- Abrir e fechar a lista de uma divisão (GSAP) ---------------------------

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Abre ou fecha. animate = false põe logo no estado final (usado depois de recriar os cartões). */
function setZoneOpen(zoneId, open, animate) {
  const $card = $(`[data-zone-card="${zoneId}"]`);
  const details = $card.find(".zone-details")[0];
  if (!details) return;

  $card.toggleClass("is-open", open).find(".js-toggle-zone").attr("aria-expanded", open);
  details.inert = !open; // fechado: os controlos escondidos não apanham o foco do teclado
  gsap.killTweensOf(details);
  gsap.to(details, { height: open ? "auto" : 0, duration: animate && !reducedMotion ? 0.3 : 0, ease: "power2.inOut" });
}

const openZone = (zoneId, animate = true) => setZoneOpen(zoneId, true, animate);
const closeZone = (zoneId) => setZoneOpen(zoneId, false, true);

// ---- Arranque ----------------------------------------------------------------------

export function initDashboard() {
  listen(DB.HOME, (home) => home?.name && $("#home-name").text(home.name));

  // Divisões + sensores/atuadores dos ESP32 (services/house.js)
  listenHouse((merged, rawZones, devices) => {
    zones = merged;
    const unassigned = unassignedEntities(rawZones, devices)
      .map((e) => ({ ...e, offline: !isOnline(devices[e.deviceId]) }));
    entities = allEntities(merged, unassigned);

    // Estrutura nova (divisão ou dispositivo criado/apagado) → redesenha tudo.
    // Só valores novos → atualiza os textos e mantém os cartões.
    const sig = zonesSignature(zones);
    if (sig !== zonesSig) {
      zonesSig = sig;
      renderZones();
    } else {
      refreshZones();
    }

    renderStatus();
    renderSummary();
  });

  listen(DB.EXTERNAL, (data) => {
    external = data ?? {};
    renderSummary();
  });

  listenLast(DB.ALERTS, 10, (alerts) => {
    intrusion = Object.values(alerts).filter((a) => a.level === "danger").at(-1) ?? null;
    renderStatus();
  });

  // Faixa do topo: trancar, armar...
  $("#house-status").on("click", ".js-set-actuator", function () {
    setActuator($(this).attr("data-path"), { state: $(this).attr("data-state") === "true" });
  });

  $("#summary").on("click", ".js-lights-off", () => turnOff(houseSummary(entities).lightsOn));

  // Divisões: abrir/fechar, interruptores e níveis
  $("#zones-container")
    .on("click", ".js-toggle-zone", function () {
      const zoneId = $(this).attr("data-zone");
      expanded[zoneId] = !expanded[zoneId];
      if (expanded[zoneId]) openZone(zoneId);
      else closeZone(zoneId);
    })
    .on("change", ".js-switch", function () {
      setActuator($(this).attr("data-path"), { state: this.checked });
    })
    .on("input", ".js-level", function () {
      $(this).siblings(".js-level-text").text(`${this.value} %`);
    })
    .on("change", ".js-level", function () {
      setActuator($(this).attr("data-path"), { level: Number(this.value) });
    });
}
