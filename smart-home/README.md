# Smart Home — Controlo e Monitorização Inteligente

Projeto DAM 2026/2027. Todas as partes comunicam **apenas** através da Firebase Realtime
Database: o site nunca fala diretamente com o ESP32.

```
 [Site / SPA] <------->  [Firebase RTDB]  <------->  [ESP32 Unidade A]  sensores + atuadores reais
                          ^           ^
                          |           |
        [iot-app no PC]---+           +---[ESP32 Unidade TFT]  ecrã + botões dos LEDs
        regras, APIs externas,
        sensores simulados
```

## Pastas

| Pasta | O que é |
|---|---|
| `spa/` | Site: painel, regras, dispositivos e login (Bootstrap, jQuery, módulos ES) |
| `iot-app/` | Programa Node.js que corre no PC: motor de regras, APIs externas e valores dos sensores simulados |
| `esp32-smart-home/` | Firmware da Unidade A (PlatformIO): sensores e atuadores reais |
| `esp32-unidade-TFT/` | Firmware do ecrã TFT (PlatformIO): mostra os dados e comanda os LEDs 1 a 4 |
| `firebase/` | Regras de acesso da base de dados |

## Modelo de dados

Cada conta só acede à sua casa: `houses/<uid>/`.

```
home        { name }
zones/{zoneId}
    name, roomType, icon, order
    sensors/{id}     { type, name, value, unit, simulated, source, updatedAt }   simulados
    actuators/{id}   { type, name, state, level?, simulated, source, updatedAt } simulados
devices/esp32-<MAC>/                                                             reais
    name, type, online, lastSeen
    sensors/{id}     { type, name, value, unit, updatedAt, zone }
    actuators/{id}   { type, name, state, updatedAt, zone }
rules/{id}
    name, enabled, logic: "AND"|"OR"
    conditions: [ { source: "sensor"|"external", path, operator, value } ]
    actions:    [ { type: "actuator", path, state } | { type: "alert", message, level } ]
alerts/{id}  { message, level, ruleId?, createdAt }
external     { weather, airQuality, sun, updatedAt }
```

O ESP32 não sabe nada de divisões: regista-se sozinho em `devices/` e é o site que atribui cada
sensor ou atuador a uma divisão, no campo `zone`.

## Decisões principais

- **As regras correm na iot-app**: a automação funciona mesmo sem nenhum browser aberto.
- **As APIs externas são chamadas pela iot-app** e gravadas em `external/`: as regras podem usar
  a temperatura exterior e o site só precisa de ler a base de dados.
- **Reais e simulados coexistem**: os reais vêm do ESP32, os simulados criam-se no site.

## Correr

**Firebase**: Realtime Database (europe-west1), Authentication com email/password, e as regras de
`firebase/database.rules.json`. As contas criam-se na consola.

**Site**: servir a pasta `spa/` com um servidor HTTP (ex.: UniServer). Os módulos ES não funcionam
abertos com `file://`.

**iot-app** (Node.js 18 ou superior):
1. Guardar a chave da service account em `iot-app/serviceAccountKey.json` (não vai para o Git).
2. Pôr em `iot-app/src/config.js` o `HOUSE_ID` (User UID da conta da casa).
3. Arrancar, e deixar a janela aberta:
```
cd iot-app
npm install
npm start
```

**ESP32**: em cada pasta, copiar `include/secrets.example.h` para `include/secrets.h`, preencher
(Wi-Fi de 2,4 GHz) e fazer Upload no PlatformIO. Na Unidade TFT, o `DEVICE_A_ID` no topo do
`main.cpp` tem de ser o id da Unidade A.

## Mapa requisitos → ficheiros

| Req. | Onde |
|---|---|
| a) infos gerais | `spa/js/views/dashboard.js` |
| b) divisões | `spa/js/views/devices.js`, `spa/js/components/zone-card.js` |
| c) sensores | `spa/js/config/constants.js`, `esp32-smart-home/`, `iot-app/src/devices/` |
| d) atuadores | `spa/js/config/constants.js`, `esp32-smart-home/` |
| e) regras | `spa/js/views/rules.js`, `iot-app/src/rules/rules-engine.js` |
| f) APIs externas | `iot-app/src/services/` |
| g) tempo real | `spa/js/services/firebase.js` (`onValue`), stream no ESP32 |
| h) Firebase | `spa/js/services/`, `iot-app/src/firebase.js`, firmware dos ESP32 |
