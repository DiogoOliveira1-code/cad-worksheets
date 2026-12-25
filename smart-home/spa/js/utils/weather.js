// Traduz os códigos das APIs externas para palavras (os números vêm da iot-app, em external/).

// Códigos meteorológicos WMO usados pela Open-Meteo: [até este código, texto, ícone]
const WEATHER = [
  [0,  "Céu limpo",           "fa-sun"],
  [1,  "Quase limpo",         "fa-sun"],
  [2,  "Parcialmente nublado", "fa-cloud-sun"],
  [3,  "Nublado",             "fa-cloud"],
  [48, "Nevoeiro",            "fa-smog"],
  [57, "Chuvisco",            "fa-cloud-rain"],
  [67, "Chuva",               "fa-cloud-rain"],
  [77, "Neve",                "fa-snowflake"],
  [82, "Aguaceiros",          "fa-cloud-showers-heavy"],
  [86, "Aguaceiros de neve",  "fa-snowflake"],
  [99, "Trovoada",            "fa-cloud-bolt"]
];

export function weatherText(code) {
  const w = typeof code === "number" ? WEATHER.find(([max]) => code <= max) : null;
  return { text: w?.[1] ?? "", icon: w?.[2] ?? "fa-cloud-sun" };
}

// Índice europeu de qualidade do ar (EAQI): [até este valor, texto]
const AIR = [[20, "bom"], [40, "razoável"], [60, "moderado"], [80, "fraco"], [100, "muito fraco"], [Infinity, "péssimo"]];

export function airQualityText(eaqi) {
  return typeof eaqi === "number" ? AIR.find(([max]) => eaqi <= max)[1] : "";
}
