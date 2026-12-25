// Sensores simulados: acompanha houses/<uid>/zones e gera as leituras.
//  - um sensor criado/apagado no ecrã Dispositivos entra/sai da simulação sozinho
//  - os valores vão para a BD todos juntos, de sensorPublishInterval em sensorPublishInterval
// (Os atuadores simulados são só um estado na BD; os reais estão em devices/, no ESP32.)
const { ref, now } = require("../firebase");
const config = require("../config");
const { createSensor } = require("./sensor-factory");

let zones = {};             // último snapshot de zones/
const sensors = new Map();  // "zoneId/sensorId" -> { type, instance }

function reconcile() {
  const seen = new Set();

  for (const [zoneId, zone] of Object.entries(zones)) {
    for (const [id, def] of Object.entries(zone.sensors ?? {})) {
      const k = `${zoneId}/${id}`;
      seen.add(k);
      if (sensors.get(k)?.type === def.type) continue;

      sensors.set(k, { type: def.type, instance: createSensor(def, () => zones[zoneId]?.actuators) });
      console.log(`[devices] sensor simulado ${k} (${def.type})`);
    }
  }

  // Remover os que desapareceram da BD
  for (const k of sensors.keys()) if (!seen.has(k)) sensors.delete(k);
}

/** Lê todos os sensores e envia tudo numa única escrita (multi-path update). */
async function publishReadings() {
  const updates = {};
  const timestamp = now();

  for (const [k, { instance }] of sensors) {
    const [zoneId, id] = k.split("/");
    updates[`zones/${zoneId}/sensors/${id}/value`] = instance.read();
    updates[`zones/${zoneId}/sensors/${id}/updatedAt`] = timestamp;
  }

  if (Object.keys(updates).length) {
    await ref().update(updates); // raiz da casa (houses/<uid>)
  }
}

function start() {
  ref("zones").on("value", (snapshot) => {
    zones = snapshot.val() ?? {};
    reconcile();
  });

  setInterval(() => {
    publishReadings().catch((err) => console.error("[devices] erro ao publicar:", err.message));
  }, config.sensorPublishInterval);

  console.log(`[devices] a publicar leituras a cada ${config.sensorPublishInterval / 1000}s`);
}

module.exports = { start };
