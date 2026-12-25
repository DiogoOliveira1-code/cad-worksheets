// Junta as divisões (zones/) com os dispositivos reais (devices/).
//
//   devices/<id do ESP32>/sensors/<id>   { type, name, unit, value, updatedAt, zone }
//   devices/<id do ESP32>/actuators/<id> { type, name, state, updatedAt, zone }
//
// O ESP32 publica os seus sensores e atuadores em devices/ e não sabe nada de divisões.
// O utilizador atribui cada um a uma divisão no ecrã Dispositivos (campo "zone").
// Este módulo junta tudo, para os ecrãs verem cada divisão como antes:
//   zones.sala.sensors  = sensores criados no site + sensores do ESP32 com zone = "sala"
//
// Cada sensor/atuador ganha o campo "path": o caminho onde está guardado na BD.
// É por esse caminho que os ecrãs escrevem (ON/OFF) e que as regras leem os valores.
import { listen } from "./firebase.js";
import { DB } from "../config/constants.js";

// Um dispositivo é considerado offline se não enviar nada há mais de 30 s
export const OFFLINE_AFTER_MS = 30 * 1000;

export function isOnline(device) {
  const t = Date.parse(device?.lastSeen ?? "");
  return !isNaN(t) && Date.now() - t < OFFLINE_AFTER_MS;
}

/** Id usado nos ecrãs para uma entidade de um dispositivo (único em toda a casa). */
export const entityKey = (deviceId, id) => `${deviceId}__${id}`;

/**
 * Devolve uma cópia das divisões com os sensores/atuadores dos dispositivos lá dentro.
 * Entidades sem divisão (ou com uma divisão que já não existe) ficam de fora:
 * são as que aparecem em "Por atribuir" (ver unassignedEntities).
 */
export function mergeHouse(zones, devices) {
  const merged = {};

  for (const [zoneId, zone] of Object.entries(zones ?? {})) {
    merged[zoneId] = { ...zone, sensors: {}, actuators: {} };
    for (const [id, s] of Object.entries(zone.sensors ?? {})) {
      merged[zoneId].sensors[id] = { ...s, path: `${DB.ZONES}/${zoneId}/sensors/${id}` };
    }
    for (const [id, a] of Object.entries(zone.actuators ?? {})) {
      merged[zoneId].actuators[id] = { ...a, path: `${DB.ZONES}/${zoneId}/actuators/${id}` };
    }
  }

  for (const [deviceId, device] of Object.entries(devices ?? {})) {
    const offline = !isOnline(device);
    for (const kind of ["sensors", "actuators"]) {
      for (const [id, e] of Object.entries(device[kind] ?? {})) {
        if (!e.zone || !merged[e.zone]) continue; // por atribuir
        merged[e.zone][kind][entityKey(deviceId, id)] = {
          ...e,
          source: "esp32",
          simulated: false,
          offline,
          deviceId,
          path: `${DB.DEVICES}/${deviceId}/${kind}/${id}`
        };
      }
    }
  }

  return merged;
}

/** Sensores e atuadores dos dispositivos que ainda não estão numa divisão. */
export function unassignedEntities(zones, devices) {
  const list = [];
  for (const [deviceId, device] of Object.entries(devices ?? {})) {
    for (const kind of ["sensors", "actuators"]) {
      for (const [id, e] of Object.entries(device[kind] ?? {})) {
        if (e.zone && zones?.[e.zone]) continue;
        list.push({ ...e, kind, id, deviceId, deviceName: device.name ?? deviceId,
                    path: `${DB.DEVICES}/${deviceId}/${kind}/${id}` });
      }
    }
  }
  return list;
}

/**
 * Ouve as divisões e os dispositivos ao mesmo tempo.
 * callback(mergedZones, zones, devices) é chamado sempre que algum dos dois muda.
 */
export function listenHouse(callback) {
  let zones = null, devices = null;
  let gotZones = false, gotDevices = false;
  const emit = () => {
    if (gotZones && gotDevices) callback(mergeHouse(zones, devices), zones ?? {}, devices ?? {});
  };
  const offZones = listen(DB.ZONES, (z) => { zones = z; gotZones = true; emit(); });
  const offDevices = listen(DB.DEVICES, (d) => { devices = d; gotDevices = true; emit(); });

  // O estado online/offline depende do relógio: reavalia a cada 10 s
  const timer = setInterval(emit, 10 * 1000);
  return () => { offZones(); offDevices(); clearInterval(timer); };
}
