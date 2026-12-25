// Resume a casa toda para o topo do Painel: segurança, clima interior, luzes e consumo.
// Só faz contas (não mexe no ecrã), por isso é fácil de testar.
import { ROOM_TYPES } from "../config/constants.js";
import { shortName } from "./format.js";

/**
 * Lista única com todos os sensores e atuadores: os das divisões e os que ainda estão por atribuir.
 * @param merged      divisões já com os dispositivos do ESP32 (services/house.js)
 * @param unassigned  dispositivos sem divisão, com offline calculado
 */
export function allEntities(merged, unassigned) {
  const list = [];
  for (const zone of Object.values(merged)) {
    for (const kind of ["sensors", "actuators"]) {
      for (const [id, e] of Object.entries(zone[kind] ?? {})) {
        list.push({ ...e, id, kind, zoneName: zone.name, outdoor: ROOM_TYPES[zone.roomType]?.outdoor === true });
      }
    }
  }
  return [...list, ...unassigned].map((e) => ({ ...e, outdoor: e.outdoor || /_ext$/.test(e.id) }));
}

const SECURITY = ["lock", "alarm", "buzzer", "contact", "motion", "ir_barrier"];
const names = (list) => list.map((e) => shortName(e.name)).join(", ");

/**
 * Estado de segurança, do mais grave para o menos grave.
 * level: "danger" | "open" | "armed" | "closed" | "offline" | "none"
 */
export function securityState(entities) {
  const all = entities.filter((e) => SECURITY.includes(e.type));
  const live = all.filter((e) => !e.offline);
  const of = (...types) => live.filter((e) => types.includes(e.type));

  const locks = of("lock"), alarms = of("alarm"), contacts = of("contact");
  const movement = of("motion", "ir_barrier");
  const unlocked = locks.filter((e) => e.state !== true);
  const open = contacts.filter((e) => e.value === true);
  const moving = movement.filter((e) => e.value === true);
  const inside = moving.filter((e) => !e.outdoor);
  const siren = of("buzzer").some((e) => e.state === true);
  const armed = alarms.some((e) => e.state === true);

  const result = { locks, alarms, contacts, open, movement, moving };

  if (!all.length) {
    return { ...result, level: "none", title: "Segurança por configurar",
             text: "Ligue o ESP32 ou crie uma fechadura, um alarme ou um sensor de movimento em Dispositivos." };
  }
  if (!live.length) {
    return { ...result, level: "offline", title: "Sem ligação à casa",
             text: "O ESP32 deixou de comunicar. Verifique a alimentação e o Wi-Fi da placa." };
  }
  if (siren || (armed && inside.length)) {
    return { ...result, level: "danger", title: "Intrusão detetada",
             text: inside.length ? `Movimento com o alarme armado: ${names(inside)}.` : "A sirene está a tocar." };
  }
  if (unlocked.length || open.length) {
    const reasons = [];
    if (unlocked.length) reasons.push(`${names(unlocked)} por trancar.`);
    if (open.length) reasons.push(`${names(open)} por fechar.`);
    return { ...result, level: "open", title: "Casa aberta", text: reasons.join(" ") };
  }
  if (armed) {
    return { ...result, level: "armed", title: "Casa protegida",
             text: locks.length || contacts.length ? "Tudo fechado e alarme armado." : "Alarme armado." };
  }
  if (locks.length || contacts.length) {
    return { ...result, level: "closed", title: "Casa fechada",
             text: alarms.length ? "O alarme está desarmado." : "Não há alarme configurado." };
  }
  return { ...result, level: "closed", title: moving.length ? "Movimento detetado" : "Sem movimento",
           text: alarms.length ? "O alarme está desarmado." : "" };
}

const average = (list) => (list.length ? list.reduce((sum, v) => sum + v, 0) / list.length : null);

/** Médias, luzes ligadas e consumo. Ignora os dispositivos offline. */
export function houseSummary(entities) {
  const live = entities.filter((e) => !e.offline);
  const values = (type) => live.filter((e) => e.type === type && typeof e.value === "number").map((e) => e.value);
  const indoorTemps = live.filter((e) => e.type === "temperature" && !e.outdoor && typeof e.value === "number").map((e) => e.value);
  const lights = live.filter((e) => e.type === "light");
  const power = values("power");

  return {
    temperature: average(indoorTemps),
    temperatureSensors: indoorTemps.length,
    humidity: average(values("humidity")),
    lights,
    lightsOn: lights.filter((e) => e.state === true),
    power: power.length ? power.reduce((sum, v) => sum + v, 0) : null
  };
}
