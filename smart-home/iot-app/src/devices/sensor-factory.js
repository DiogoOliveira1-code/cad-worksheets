// Cria sensores simulados a partir da definição guardada na BD.
const { SENSOR_TYPES, ACTUATOR_EFFECTS, ACTUATOR_POWER } = require("./device-types");

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round1 = (v) => Math.round(v * 10) / 10;

// Atuadores com nível (ex.: ventoinha a 40 %) contam só nessa proporção
const factor = (a) => (typeof a.level === "number" ? a.level / 100 : 1);

/**
 * @param {object} def                 definição do sensor (type, name, value)
 * @param {function} getZoneActuators  devolve os atuadores atuais da divisão
 * @returns {{ read: function }}       read() devolve o próximo valor
 */
function createSensor(def, getZoneActuators) {
  const type = SENSOR_TYPES[def.type];
  if (!type) {
    console.warn(`[sensor] tipo desconhecido: ${def.type}`);
    return { read: () => def.value ?? null };
  }

  if (type.boolean) {
    let value = def.value === true;
    return {
      read() {
        if (type.event && value) value = false;
        else if (Math.random() < type.toggleChance) value = !value;
        return value;
      }
    };
  }

  let value = typeof def.value === "number" ? def.value : type.initial;

  return {
    read() {
      const on = Object.values(getZoneActuators() ?? {}).filter((a) => a.state);

      if (def.type === "power") {
        // Consumo = base + soma dos atuadores ligados na divisão
        const load = on.reduce((sum, a) => sum + (ACTUATOR_POWER[a.type] ?? 0) * factor(a), 0);
        value = 40 + load + (Math.random() - 0.5) * type.noise * 2;
        return round1(clamp(value, type.min, type.max));
      }

      let delta = (Math.random() - 0.5) * type.noise * 2;
      for (const a of on) delta += (ACTUATOR_EFFECTS[a.type]?.[def.type] ?? 0) * factor(a);
      // Sem atuadores ligados, tende a voltar ao valor inicial
      delta += (type.initial - value) * 0.02;

      value = clamp(value + delta, type.min, type.max);
      return round1(value);
    }
  };
}

module.exports = { createSensor };
