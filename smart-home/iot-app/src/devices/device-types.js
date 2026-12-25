// Comportamento de cada tipo de dispositivo na simulação.
// Os nomes dos tipos são os mesmos de spa/js/config/constants.js.

// Sensores numéricos: gama, variação aleatória por ciclo e valor inicial
const SENSOR_TYPES = {
  temperature:   { min: 10, max: 40,    noise: 0.2, initial: 21 },   // °C
  humidity:      { min: 20, max: 95,    noise: 0.5, initial: 55 },   // %
  air_quality:   { min: 400, max: 2000, noise: 15,  initial: 600 },  // ppm
  luminosity:    { min: 0, max: 1000,   noise: 10,  initial: 300 },  // lx
  power:         { min: 0, max: 5000,   noise: 5,   initial: 50 },   // W
  soil_moisture: { min: 0, max: 100,    noise: 0.3, initial: 40 },   // %
  pressure:      { min: 980, max: 1040, noise: 0.3, initial: 1015 }, // hPa
  gas_resistance:{ min: 5, max: 500,    noise: 2,   initial: 85 },   // kΩ
  eco2:          { min: 400, max: 5000, noise: 15,  initial: 600 },  // ppm
  tvoc:          { min: 0, max: 1000,   noise: 5,   initial: 80 },   // ppb
  sound:         { min: 25, max: 100,   noise: 2,   initial: 40 },   // dB
  gas:           { min: 0, max: 100,    noise: 0.5, initial: 10 },   // %
  // Sensores sim/não. event: volta a "não" no ciclo seguinte (alguém passou)
  motion:        { boolean: true, toggleChance: 0.1,  event: true },
  ir_barrier:    { boolean: true, toggleChance: 0.05, event: true },
  contact:       { boolean: true, toggleChance: 0.02 }
};

// Efeito dos atuadores LIGADOS sobre os sensores simulados da MESMA divisão (por ciclo)
const ACTUATOR_EFFECTS = {
  hvac:       { temperature: -0.4, humidity: -0.3 },
  fan:        { temperature: -0.15, eco2: -30, tvoc: -10, gas: -1 },
  irrigation: { soil_moisture: +2, humidity: +0.3 },
  light:      { luminosity: +40 },
  blinds:     { luminosity: -30, temperature: -0.1 } // estores fechados
};

// Consumo (W) de cada atuador quando ligado — alimenta o sensor "power" da divisão
const ACTUATOR_POWER = {
  hvac: 1200,
  irrigation: 300,
  socket: 150,
  tv: 100,
  light: 60,
  relay: 60,
  fan: 45,
  lock: 5,
  alarm: 5,
  buzzer: 2,
  blinds: 0
};

module.exports = { SENSOR_TYPES, ACTUATOR_EFFECTS, ACTUATOR_POWER };
