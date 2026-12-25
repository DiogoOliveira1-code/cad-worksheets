// Ponto de entrada da iot-app (npm start). Corre no PC e faz três coisas:
//   - gera os valores dos sensores simulados (criados no ecrã Dispositivos)
//   - vai buscar os dados às APIs externas (meteorologia, qualidade do ar, sol)
//   - avalia as regras de automação
// Os sensores e atuadores reais são do ESP32, que fala diretamente com a Firebase.
const deviceManager = require("./devices/device-manager");
const externalData = require("./services/external-data");
const rulesEngine = require("./rules/rules-engine");

console.log("=== Smart Home iot-app a arrancar (Ctrl+C para terminar) ===");

deviceManager.start();
externalData.start();
rulesEngine.start();
