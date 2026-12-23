// ============================================================
// SMART HOME — Unidade A (ESP32)
// Lê os sensores, controla os atuadores e comunica com a
// Firebase Realtime Database por Wi-Fi (ficha 8 de DAM).
// Os dados ficam em houses/<uid da conta da casa>/...
// ============================================================

// --- Firebase (biblioteca FirebaseClient, de mobizt) ---
// Estas duas linhas têm de vir ANTES do #include <FirebaseClient.h>
#define ENABLE_USER_AUTH   // login com email + password
#define ENABLE_DATABASE    // Realtime Database
#include <FirebaseClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>    // para ler o JSON que chega da Firebase

#include <Arduino.h>
#include "common.h"
#include "secrets.h"        // Wi-Fi, API key, email e password (não vai para o Git)
#include <SPI.h>
#include <MFRC522.h>        // Leitor de cartões RFID/NFC
#include <DHT.h>            // Sensor de temperatura e humidade
#include <WiFi.h>
#include <time.h>           // hora certa (NTP) para os campos "updatedAt"

// --- FREERTOS ---
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"

// ==========================================
// 1. DEFINIÇÃO DE PINOS (HARDWARE)
// ==========================================

// --- Entradas (Sensores) ---
#define PIN_PIR_EXT 27   // PIR da rua
#define PIN_PIR_INT 26   // PIR interior (alarme)
#define PIN_LDR     35   // LDR (dia/noite)
#define PIN_DHT     4    // DHT22
#define PIN_MQ9     34   // Gás (analógico)

// --- Saídas (Atuadores) ---
#define PIN_RELAY_LUZ 32 // Relé da luz da rua
#define PIN_BUZZER    14 // Buzzer (sirene)
#define PIN_RELE      2  // Relé da fechadura (HIGH = porta aberta)

// --- LEDs ---
#define PIN_LED_1     12
#define PIN_LED_2     13
#define PIN_LED_3     15
#define PIN_LED_4     25

// --- NFC (RC522, SPI) --- ver guia de ligações no projeto de SCE
#define PIN_SS      5
#define PIN_RST     22
#define PIN_NFC_IRQ 33

// ==========================================
// 2. CONFIGURAÇÃO GERAL
// ==========================================
#define BUZZER_CHANNEL 0
#define BUZZER_RES     8
#define LIMIAR_NOITE   2000 // LDR abaixo disto = escuro
#define DHTTYPE        DHT22

#define PERIODO_ENVIO_MS 5000 // de quanto em quanto tempo as leituras vão para a Firebase

// IDs dos Cartões Autorizados
byte UID_CHAPA[]  = {0x73, 0x1A, 0x9A, 0x36}; // Chapa: Armar/Desarmar Alarme
byte UID_CARTAO[] = {0x71, 0x1F, 0xCF, 0x17}; // Cartão: Abrir/Fechar Porta

MFRC522 mfrc522(PIN_SS, PIN_RST);
DHT dht(PIN_DHT, DHTTYPE);

// --- HANDLES DO FREERTOS ---
QueueHandle_t xQueueBrain;   // O "Cérebro" recebe aqui mensagens de todos
QueueHandle_t xQueueCloud;   // O que entra aqui vai para a Firebase (Task_Firebase)
QueueHandle_t xQueueLeds;    // Comandos para os LEDs

SemaphoreHandle_t sem_movimento;
SemaphoreHandle_t sem_alarme;
SemaphoreHandle_t sem_buzzer;
SemaphoreHandle_t sem_led_rua;
SemaphoreHandle_t sem_rele_porta;
SemaphoreHandle_t sem_nfc_irq;
SemaphoreHandle_t mutex_serial;

// Estados partilhados entre o Brain e as tarefas dos atuadores
volatile bool g_portaTrancada = true;  // lido pela Task_Rele_Porta
volatile uint8_t g_luzRuaCmd = ACT_DESLIGAR; // lido pela Task_Atuador_Luz

// Protótipos das Tarefas
void Task_Iluminacao_ext(void *pvParameters);
void Task_Brain(void *pvParameters);
void Task_Alarme(void *pvParameters);
void Task_Buzzer(void *pvParameters);
void Task_Atuador_Luz(void *pvParameters);
void Task_Rele_Porta(void *pvParameters);
void Task_NFC(void *pvParameters);
void Task_Sensores(void *pvParameters);
void Task_Leds(void *pvParameters);
void Task_Firebase(void *pvParameters);

// Escrita no Serial protegida pelo mutex (várias tarefas escrevem ao mesmo tempo)
void logln(const String &texto) {
    if (xSemaphoreTake(mutex_serial, portMAX_DELAY)) {
        Serial.println(texto);
        xSemaphoreGive(mutex_serial);
    }
}

// Envia um comando para o Brain (usado pelo NFC, pela luz da rua e pela Firebase)
void enviarComando(uint8_t dispositivo, uint8_t acao) {
    EspNowMessage msg;
    msg.type = MSG_COMMAND;
    msg.payload.cmd.target_device = dispositivo;
    msg.payload.cmd.action = acao;
    xQueueSend(xQueueBrain, &msg, pdMS_TO_TICKS(100));
}

// ==========================================
// 3. INTERRUPÇÕES (ISRs)
// ==========================================
void IRAM_ATTR isr_pir_detectado() {
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    xSemaphoreGiveFromISR(sem_movimento, &xHigherPriorityTaskWoken);
    if (xHigherPriorityTaskWoken) portYIELD_FROM_ISR();
}
void IRAM_ATTR isr_pir_alarme() {
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    xSemaphoreGiveFromISR(sem_alarme, &xHigherPriorityTaskWoken);
    if (xHigherPriorityTaskWoken) portYIELD_FROM_ISR();
}
void IRAM_ATTR isr_nfc() {
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    xSemaphoreGiveFromISR(sem_nfc_irq, &xHigherPriorityTaskWoken);
    if (xHigherPriorityTaskWoken) portYIELD_FROM_ISR();
}

// ==========================================
// 4. SETUP (INICIALIZAÇÃO)
// ==========================================
void setup() {
    Serial.begin(115200);
    vTaskDelay(pdMS_TO_TICKS(100));
    mutex_serial = xSemaphoreCreateMutex();

    // Hardware
    SPI.begin();
    mfrc522.PCD_Init();
    dht.begin();
    ledcSetup(BUZZER_CHANNEL, 2000, BUZZER_RES);
    ledcAttachPin(PIN_BUZZER, BUZZER_CHANNEL);

    pinMode(PIN_PIR_EXT, INPUT_PULLDOWN);
    pinMode(PIN_PIR_INT, INPUT_PULLDOWN);
    pinMode(PIN_LDR, INPUT);
    pinMode(PIN_MQ9, INPUT);
    pinMode(PIN_NFC_IRQ, INPUT_PULLUP);

    pinMode(PIN_RELAY_LUZ, OUTPUT);
    pinMode(PIN_RELE, OUTPUT);
    pinMode(PIN_LED_1, OUTPUT);
    pinMode(PIN_LED_2, OUTPUT);
    pinMode(PIN_LED_3, OUTPUT);
    pinMode(PIN_LED_4, OUTPUT);

    digitalWrite(PIN_RELAY_LUZ, LOW);
    digitalWrite(PIN_RELE, LOW);
    digitalWrite(PIN_LED_1, LOW);
    digitalWrite(PIN_LED_2, LOW);
    digitalWrite(PIN_LED_3, LOW);
    digitalWrite(PIN_LED_4, LOW);

    // Objetos do FreeRTOS
    xQueueBrain = xQueueCreate(20, sizeof(EspNowMessage));
    xQueueCloud = xQueueCreate(10, sizeof(CloudMsg));
    xQueueLeds  = xQueueCreate(10, sizeof(LedControlMsg));

    sem_movimento  = xSemaphoreCreateBinary();
    sem_alarme     = xSemaphoreCreateBinary();
    sem_buzzer     = xSemaphoreCreateBinary();
    sem_led_rua    = xSemaphoreCreateBinary();
    sem_rele_porta = xSemaphoreCreateBinary();
    sem_nfc_irq    = xSemaphoreCreateBinary();

    attachInterrupt(digitalPinToInterrupt(PIN_PIR_EXT), isr_pir_detectado, RISING);
    attachInterrupt(digitalPinToInterrupt(PIN_PIR_INT), isr_pir_alarme, RISING);
    attachInterrupt(digitalPinToInterrupt(PIN_NFC_IRQ), isr_nfc, FALLING);

    // Core 0: Wi-Fi + Firebase (a rede não pode bloquear a lógica da casa)
    xTaskCreatePinnedToCore(Task_Firebase, "Firebase", 16384, NULL, 2, NULL, 0);

    // Core 1: lógica da aplicação (prioridades do projeto de SCE)
    xTaskCreatePinnedToCore(Task_Alarme, "Alarme", 4096, NULL, 5, NULL, 1);
    xTaskCreatePinnedToCore(Task_NFC,    "NFC",    4096, NULL, 5, NULL, 1);
    xTaskCreatePinnedToCore(Task_Brain,  "Brain",  4096, NULL, 4, NULL, 1);
    xTaskCreatePinnedToCore(Task_Buzzer,        "Buzzer", 2048, NULL, 3, NULL, 1);
    xTaskCreatePinnedToCore(Task_Rele_Porta,    "Porta",  2048, NULL, 3, NULL, 1);
    xTaskCreatePinnedToCore(Task_Iluminacao_ext,"Luz",    4096, NULL, 3, NULL, 1);
    xTaskCreatePinnedToCore(Task_Atuador_Luz,   "Relay",  2048, NULL, 3, NULL, 1);
    xTaskCreatePinnedToCore(Task_Leds,          "Leds",   2048, NULL, 2, NULL, 1);
    xTaskCreatePinnedToCore(Task_Sensores,      "Sens",   4096, NULL, 1, NULL, 1);

    logln("--- SISTEMA PRONTO ---");
    ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0);
}

void loop() { vTaskDelete(NULL); } // As Tasks assumem o controlo.

// ==========================================
// 5. TAREFA: CÉREBRO (LÓGICA CENTRAL)
// ==========================================
void Task_Brain(void *pvParameters) {
    EspNowMessage msg_recebida;
    bool alarmeArmado = true;
    bool portaTrancada = true;
    CloudMsg cloud;
    memset(&cloud, 0, sizeof(cloud));
    LedControlMsg ledMsg;

    for (;;) {
        if (xQueueReceive(xQueueBrain, &msg_recebida, portMAX_DELAY) != pdTRUE) continue;

        cloud.alarmeAtivo = alarmeArmado;
        cloud.portaTrancada = portaTrancada;

        // --- TIPO 1: DADOS DE SENSORES ---
        if (msg_recebida.type == MSG_SENSOR_DATA) {
            if (!msg_recebida.payload.sensors.motion_in) {
                // Leitura periódica -> Firebase
                cloud.evento = EV_LEITURAS;
                cloud.temperatura = msg_recebida.payload.sensors.temp;
                cloud.humidade = msg_recebida.payload.sensors.hum;
                cloud.gas = msg_recebida.payload.sensors.gas;
                cloud.ldr = msg_recebida.payload.sensors.ldr;
                xQueueSend(xQueueCloud, &cloud, 0);
            } else if (alarmeArmado) {
                // Movimento dentro de casa com o alarme armado
                logln("🚨 INTRUSÃO!");
                xSemaphoreGive(sem_buzzer);
                cloud.evento = EV_INTRUSAO;
                xQueueSend(xQueueCloud, &cloud, 0);
            }
        }
        // --- TIPO 2: COMANDOS (NFC, luz da rua ou Firebase) ---
        else if (msg_recebida.type == MSG_COMMAND) {
            uint8_t target = msg_recebida.payload.cmd.target_device;
            uint8_t action = msg_recebida.payload.cmd.action;

            switch (target) {
                case DEV_LUZ_RUA:
                    g_luzRuaCmd = action; // ACT_LIGAR, ACT_DESLIGAR ou ACT_PULSO
                    xSemaphoreGive(sem_led_rua);
                    break;

                case DEV_LED_1:
                case DEV_LED_2:
                case DEV_LED_3:
                case DEV_LED_4:
                    ledMsg.led_index = target;
                    ledMsg.estado = (action == ACT_LIGAR);
                    xQueueSend(xQueueLeds, &ledMsg, 0);
                    break;

                case DEV_PORTA: {
                    // Cartão NFC -> inverte; site/regra -> estado pedido
                    bool novo = (action == ACT_TOGGLE) ? !portaTrancada : (action == ACT_LIGAR);
                    if (novo == portaTrancada) break; // já está assim (ex.: eco da Firebase)
                    portaTrancada = novo;
                    g_portaTrancada = novo;
                    xSemaphoreGive(sem_rele_porta);
                    if (action == ACT_TOGGLE) { // mudou no local -> avisa a Firebase
                        cloud.evento = EV_ESTADO;
                        cloud.portaTrancada = portaTrancada;
                        xQueueSend(xQueueCloud, &cloud, 0);
                    }
                    break;
                }

                case DEV_GESTAO_ALARME: {
                    // Chapa NFC -> inverte; site/regra -> estado pedido
                    bool novo = (action == ACT_TOGGLE) ? !alarmeArmado : (action == ACT_LIGAR);
                    if (novo == alarmeArmado) break;
                    alarmeArmado = novo;
                    if (alarmeArmado) {
                        logln("🛡 ARMADO");
                        ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(200)); ledcWriteTone(BUZZER_CHANNEL, 0);
                    } else {
                        logln("🔓 DESARMADO");
                        ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0); vTaskDelay(pdMS_TO_TICKS(100));
                        ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0);
                    }
                    if (action == ACT_TOGGLE) {
                        cloud.evento = EV_ESTADO;
                        cloud.alarmeAtivo = alarmeArmado;
                        xQueueSend(xQueueCloud, &cloud, 0);
                    }
                    break;
                }

                case DEV_BUZZER:
                    if (action == ACT_LIGAR) xSemaphoreGive(sem_buzzer);
                    break;
            }
        }
    }
}

// ============================================================
// 6. TAREFA: ATUADOR LUZ DA RUA
// ============================================================
void Task_Atuador_Luz(void *pvParameters) {
    bool ligadaManual = false; // ligada a partir do site/regra
    for (;;) {
        if (xSemaphoreTake(sem_led_rua, portMAX_DELAY) != pdTRUE) continue;

        uint8_t cmd = g_luzRuaCmd;
        if (cmd == ACT_LIGAR) {
            ligadaManual = true;
            digitalWrite(PIN_RELAY_LUZ, HIGH);
            logln("💡 [LUZ RUA] Ligada (site)");
        } else if (cmd == ACT_DESLIGAR) {
            ligadaManual = false;
            digitalWrite(PIN_RELAY_LUZ, LOW);
            logln("⚫ [LUZ RUA] Desligada (site)");
        } else if (cmd == ACT_PULSO && !ligadaManual) {
            // PIR exterior + escuro: 5 segundos
            logln("💡 [LUZ RUA] Movimento -> 5 s");
            digitalWrite(PIN_RELAY_LUZ, HIGH);
            vTaskDelay(pdMS_TO_TICKS(5000));
            if (!ligadaManual) digitalWrite(PIN_RELAY_LUZ, LOW);
        }
    }
}

// ============================================================
// 7. TAREFA: LEDS
// ============================================================
void Task_Leds(void *pvParameters) {
    LedControlMsg req;
    for (;;) {
        if (xQueueReceive(xQueueLeds, &req, portMAX_DELAY) != pdTRUE) continue;
        int pino = -1;
        switch (req.led_index) {
            case DEV_LED_1: pino = PIN_LED_1; break;
            case DEV_LED_2: pino = PIN_LED_2; break;
            case DEV_LED_3: pino = PIN_LED_3; break;
            case DEV_LED_4: pino = PIN_LED_4; break;
        }
        if (pino != -1) {
            digitalWrite(pino, req.estado ? HIGH : LOW);
            logln(String("🌈 LED ") + (req.led_index - 9) + " -> " + (req.estado ? "ON" : "OFF"));
        }
    }
}

// ============================================================
// 8. TAREFA: SENSORES LENTOS (2 s)
// ============================================================
void Task_Sensores(void *pvParameters) {
    EspNowMessage msg;
    TickType_t xLastWakeTime = xTaskGetTickCount();
    const TickType_t xFrequency = pdMS_TO_TICKS(2000);

    for (;;) {
        vTaskDelayUntil(&xLastWakeTime, xFrequency);

        float t = dht.readTemperature();
        float h = dht.readHumidity();
        int gas = analogRead(PIN_MQ9);
        int ldr = analogRead(PIN_LDR);
        if (isnan(t) || isnan(h)) { t = NAN; h = NAN; } // a Task_Firebase não envia valores inválidos

        msg.type = MSG_SENSOR_DATA;
        msg.payload.sensors.temp = t;
        msg.payload.sensors.hum = h;
        msg.payload.sensors.gas = gas;
        msg.payload.sensors.ldr = ldr;
        msg.payload.sensors.motion_in = false;
        xQueueSend(xQueueBrain, &msg, 0);
    }
}

// ============================================================
// 9. TAREFA: LEITOR NFC
// ============================================================
void Task_NFC(void *pvParameters) {
    mfrc522.PCD_WriteRegister(mfrc522.ComIEnReg, 0xA0);
    mfrc522.PCD_WriteRegister(mfrc522.DivIEnReg, 0x80);

    for (;;) {
        xSemaphoreTake(sem_nfc_irq, pdMS_TO_TICKS(100));

        if (mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
            bool isChapa = true;  for (int i = 0; i < 4; i++) if (mfrc522.uid.uidByte[i] != UID_CHAPA[i])  isChapa = false;
            bool isCartao = true; for (int i = 0; i < 4; i++) if (mfrc522.uid.uidByte[i] != UID_CARTAO[i]) isCartao = false;

            if (isChapa)       enviarComando(DEV_GESTAO_ALARME, ACT_TOGGLE);
            else if (isCartao) enviarComando(DEV_PORTA, ACT_TOGGLE);
            else { ledcWriteTone(BUZZER_CHANNEL, 500); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0); }

            mfrc522.PICC_HaltA(); mfrc522.PCD_StopCrypto1();
            mfrc522.PCD_WriteRegister(mfrc522.ComIrqReg, 0x7F);
            vTaskDelay(pdMS_TO_TICKS(2000));
        } else {
            mfrc522.PCD_WriteRegister(mfrc522.ComIrqReg, 0x7F);
        }
    }
}

// ============================================================
// 10. TAREFA: ALARME (PIR INTERIOR)
// ============================================================
void Task_Alarme(void *pvParameters) {
    EspNowMessage msg;
    vTaskDelay(pdMS_TO_TICKS(500));
    for (;;) {
        if (xSemaphoreTake(sem_alarme, portMAX_DELAY) != pdTRUE) continue;
        logln("🏃 [ALARM] Movimento!");
        msg.type = MSG_SENSOR_DATA;
        msg.payload.sensors.motion_in = true;
        xQueueSendToFront(xQueueBrain, &msg, 0);
        vTaskDelay(pdMS_TO_TICKS(4000)); xSemaphoreTake(sem_alarme, 0);
    }
}

// ============================================================
// 11. TAREFA: ILUMINAÇÃO RUA (PIR EXT + LDR)
// ============================================================
void Task_Iluminacao_ext(void *pvParameters) {
    vTaskDelay(pdMS_TO_TICKS(500));
    for (;;) {
        if (xSemaphoreTake(sem_movimento, portMAX_DELAY) != pdTRUE) continue;
        if (analogRead(PIN_LDR) < LIMIAR_NOITE) {
            logln("🌑 [LUZ] Escuro + movimento");
            enviarComando(DEV_LUZ_RUA, ACT_PULSO);
        } else {
            logln("☀️ [LUZ] Dia -> Ignorar");
        }
        vTaskDelay(pdMS_TO_TICKS(4000)); xSemaphoreTake(sem_movimento, 0);
    }
}

// ============================================================
// 12. TAREFA: BUZZER (SIRENE)
// ============================================================
void Task_Buzzer(void *pvParameters) {
    for (;;) {
        if (xSemaphoreTake(sem_buzzer, portMAX_DELAY) != pdTRUE) continue;
        logln("🔊 [BUZZER] SIRENE!");
        for (int i = 0; i < 3; i++) {
            ledcWriteTone(BUZZER_CHANNEL, 3000); vTaskDelay(pdMS_TO_TICKS(200));
            ledcWriteTone(BUZZER_CHANNEL, 1500); vTaskDelay(pdMS_TO_TICKS(200));
        }
        ledcWriteTone(BUZZER_CHANNEL, 0);
    }
}

// ============================================================
// 13. TAREFA: FECHADURA (PORTA)
// ============================================================
void Task_Rele_Porta(void *pvParameters) {
    for (;;) {
        if (xSemaphoreTake(sem_rele_porta, portMAX_DELAY) != pdTRUE) continue;
        bool trancada = g_portaTrancada;
        digitalWrite(PIN_RELE, trancada ? LOW : HIGH); // HIGH = aberta
        logln(trancada ? "🚪 [PORTA] TRANCADA" : "🚪 [PORTA] ABERTA");
        ledcWriteTone(BUZZER_CHANNEL, 1000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0);
    }
}

// ============================================================
// 14. FIREBASE (Wi-Fi + login + leituras + comandos)
// ============================================================

// --- Objetos da biblioteca (como nos exemplos oficiais) ---
WiFiClientSecure ssl_client, stream_ssl_client;
using AsyncClient = AsyncClientClass;
AsyncClient aClient(ssl_client);          // escritas (leituras, estados, alertas)
AsyncClient streamClient(stream_ssl_client); // só para ouvir os atuadores (stream)
UserAuth user_auth(API_KEY, USER_EMAIL, USER_PASSWORD, 3000);
FirebaseApp app;
RealtimeDatabase Database;

String basePath; // "/houses/<uid>" (o uid vem do login)

// Ids fixos na Firebase (iguais aos do seed-data.json)
struct Alvo { const char *caminho; uint8_t dispositivo; };
const Alvo ALVOS[] = {
    { "/sala/actuators/sala_led1",            DEV_LED_1 },
    { "/sala/actuators/sala_led2",            DEV_LED_2 },
    { "/cozinha/actuators/cozinha_led3",      DEV_LED_3 },
    { "/cozinha/actuators/cozinha_led4",      DEV_LED_4 },
    { "/exterior/actuators/exterior_luz",     DEV_LUZ_RUA },
    { "/entrada/actuators/entrada_porta",     DEV_PORTA },
    { "/entrada/actuators/entrada_alarme",    DEV_GESTAO_ALARME },
    { "/entrada/actuators/entrada_sirene",    DEV_BUZZER },
};
const int N_ALVOS = sizeof(ALVOS) / sizeof(ALVOS[0]);

unsigned long sireneResetEm = 0; // para pôr a sirene do site outra vez a OFF

// Hora atual em ISO 8601 (o site mostra-a com new Date(...))
String agoraISO() {
    time_t t = time(nullptr);
    if (t < 1700000000) return ""; // ainda sem hora do NTP
    char buf[25];
    strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", gmtime(&t));
    return String(buf);
}

// Mostra erros da biblioteca no Serial
void resultadoFirebase(AsyncResult &r) {
    if (r.isError()) {
        logln(String("❌ Firebase [") + r.uid() + "]: " + r.error().message() + " (" + r.error().code() + ")");
    }
}

// Procura o "state" de um atuador dentro de um evento do stream.
// path = sítio do evento (ex.: "/", "/sala/actuators/sala_led1"); doc = dados do evento.
// (JsonVariantConst: só lê; um JsonVariant "normal" escreveria no documento ao fazer v = ...)
bool procurarEstado(const String &path, JsonVariantConst doc, const String &alvo, bool &estado) {
    // 1) Evento exatamente no atuador: {"state": true, "updatedAt": ...}
    if (path == alvo) {
        if (doc["state"].is<bool>()) { estado = doc["state"].as<bool>(); return true; }
        return false;
    }
    // 2) Evento no próprio campo: .../state -> true
    if (path == alvo + "/state") {
        if (doc.is<bool>()) { estado = doc.as<bool>(); return true; }
        return false;
    }
    // 3) Evento num "antepassado" (ex.: "/" no arranque, ou "/sala")
    String prefixo = (path == "/") ? "/" : path + "/";
    if (!alvo.startsWith(prefixo)) return false;
    String resto = alvo.substring(prefixo.length()); // ex.: "sala/actuators/sala_led1"

    // 3a) Chave "plana" (escritas em vários caminhos de uma vez)
    String chave = resto + "/state";
    if (doc[chave].is<bool>()) { estado = doc[chave].as<bool>(); return true; }
    if (doc[resto]["state"].is<bool>()) { estado = doc[resto]["state"].as<bool>(); return true; }

    // 3b) Objetos encaixados: doc["sala"]["actuators"]["sala_led1"]["state"]
    JsonVariantConst v = doc;
    int inicio = 0;
    while (inicio < (int)resto.length()) {
        int barra = resto.indexOf('/', inicio);
        if (barra < 0) barra = resto.length();
        v = v[resto.substring(inicio, barra)];
        if (v.isNull()) return false;
        inicio = barra + 1;
    }
    if (v["state"].is<bool>()) { estado = v["state"].as<bool>(); return true; }
    return false;
}

// Chamado sempre que algo muda em houses/<uid>/zones (site, regras ou o próprio ESP32)
void onStream(AsyncResult &r) {
    resultadoFirebase(r);
    if (!r.available()) return;

    RealtimeDatabaseResult &s = r.to<RealtimeDatabaseResult>();
    if (!s.isStream()) return;
    String evento = s.event();
    if (evento != "put" && evento != "patch") return; // ignora keep-alive, etc.

    JsonDocument doc;
    if (deserializeJson(doc, s.data())) return; // JSON inválido

    String path = s.dataPath();
    for (int i = 0; i < N_ALVOS; i++) {
        bool estado;
        if (!procurarEstado(path, doc.as<JsonVariantConst>(), ALVOS[i].caminho, estado)) continue;

        if (ALVOS[i].dispositivo == DEV_BUZZER) {
            if (!estado) continue; // só reage a "ligar"
            sireneResetEm = millis() + 3000; // volta a OFF no site daqui a 3 s
        }
        enviarComando(ALVOS[i].dispositivo, estado ? ACT_LIGAR : ACT_DESLIGAR);
    }
}

// Envia as leituras dos sensores (todas num único "update").
// Cada chave aponta para .../value e .../updatedAt, para não apagar o type, o name, etc. do sensor.
void enviarLeituras(const CloudMsg &m) {
    String t = agoraISO();
    String json = "{";
    auto campo = [&](const char *sensor, const String &valor) {
        json += String("\"") + sensor + "/value\":" + valor + ",";
        if (t.length()) json += String("\"") + sensor + "/updatedAt\":\"" + t + "\",";
    };

    if (!isnan(m.temperatura)) campo("sala/sensors/sala_temp", String(m.temperatura, 1));
    if (!isnan(m.humidade))    campo("sala/sensors/sala_hum",  String(m.humidade, 1));
    campo("cozinha/sensors/cozinha_gas",   String(m.gas * 100.0 / 4095.0, 1)); // 0–100 %
    campo("exterior/sensors/exterior_ldr", String(m.ldr * 100.0 / 4095.0, 1)); // 0–100 %
    campo("entrada/sensors/entrada_pir",   digitalRead(PIN_PIR_INT) ? "true" : "false");
    campo("exterior/sensors/exterior_pir", digitalRead(PIN_PIR_EXT) ? "true" : "false");

    json.remove(json.length() - 1); // tira a última vírgula
    json += "}";
    Database.update(aClient, basePath + "/zones", object_t(json), resultadoFirebase, "leituras");
}

// Porta ou alarme mudaram por causa de um cartão NFC
void enviarEstado(const CloudMsg &m) {
    String t = agoraISO();
    String json = "{\"entrada/actuators/entrada_porta/state\":" + String(m.portaTrancada ? "true" : "false") +
                  ",\"entrada/actuators/entrada_alarme/state\":" + String(m.alarmeAtivo ? "true" : "false");
    if (t.length()) json += ",\"entrada/actuators/entrada_porta/updatedAt\":\"" + t + "\"" +
                            ",\"entrada/actuators/entrada_alarme/updatedAt\":\"" + t + "\"";
    json += "}";
    Database.update(aClient, basePath + "/zones", object_t(json), resultadoFirebase, "estado");
}

// Cria um alerta (aparece em "Alertas recentes" no site)
void enviarAlerta(const String &mensagem, const char *nivel) {
    String json = "{\"message\":\"" + mensagem + "\",\"level\":\"" + nivel + "\"";
    String t = agoraISO();
    if (t.length()) json += ",\"createdAt\":\"" + t + "\"";
    json += "}";
    Database.push<object_t>(aClient, basePath + "/alerts", object_t(json), resultadoFirebase, "alerta");
}

void Task_Firebase(void *pvParameters) {
    // 1) Wi-Fi
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    logln("📶 A ligar ao Wi-Fi...");
    while (WiFi.status() != WL_CONNECTED) vTaskDelay(pdMS_TO_TICKS(300));
    logln("📶 Wi-Fi ligado: " + WiFi.localIP().toString());

    // 2) Hora certa (NTP) para os "updatedAt"
    configTime(0, 0, "pool.ntp.org", "time.google.com");

    // 3) Firebase: login com a conta da casa (ficha 8)
    ssl_client.setInsecure();
    stream_ssl_client.setInsecure();
    initializeApp(aClient, app, getAuth(user_auth), resultadoFirebase, "auth");
    app.getApp<RealtimeDatabase>(Database);
    Database.url(DATABASE_URL);

    bool streamIniciado = false;
    unsigned long ultimoEnvio = 0;
    CloudMsg m, ultimaLeitura;
    bool temLeitura = false;

    for (;;) {
        app.loop(); // mantém o login e as tarefas da biblioteca

        if (app.ready()) {
            // Primeira vez com sessão: guarda o caminho da casa e começa a ouvir os atuadores
            if (!streamIniciado) {
                basePath = "/houses/" + app.getUid();
                logln("🔐 Sessão iniciada. Casa: " + basePath);
                streamClient.setSSEFilters("get,put,patch,keep-alive,cancel,auth_revoked");
                Database.get(streamClient, basePath + "/zones", onStream, true /* stream */, "stream");
                streamIniciado = true;
            }

            // Mensagens do Brain
            while (xQueueReceive(xQueueCloud, &m, 0) == pdTRUE) {
                if (m.evento == EV_LEITURAS) {
                    ultimaLeitura = m; temLeitura = true; // envia-se de PERIODO_ENVIO_MS em PERIODO_ENVIO_MS
                } else if (m.evento == EV_INTRUSAO) {
                    enviarAlerta("Intrusão detetada na entrada (alarme armado)", "danger");
                } else if (m.evento == EV_ESTADO) {
                    enviarEstado(m);
                    enviarAlerta(String("Cartão NFC: porta ") + (m.portaTrancada ? "trancada" : "aberta") +
                                 ", alarme " + (m.alarmeAtivo ? "armado" : "desarmado"), "info");
                }
            }

            if (temLeitura && millis() - ultimoEnvio >= PERIODO_ENVIO_MS) {
                ultimoEnvio = millis();
                enviarLeituras(ultimaLeitura);
            }

            // A sirene pedida no site volta a OFF
            if (sireneResetEm && (long)(millis() - sireneResetEm) >= 0) {
                sireneResetEm = 0;
                Database.set<bool>(aClient, basePath + "/zones/entrada/actuators/entrada_sirene/state", false, resultadoFirebase, "sirene");
            }
        }

        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
