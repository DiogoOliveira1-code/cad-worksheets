// ============================================================
// SMART HOME — Unidade A (ESP32)  —  VERSÃO DE DEBUG
// Lê os sensores, controla os atuadores e (quando ativa) comunica
// com a Firebase Realtime Database por Wi-Fi.
// O ESP32 NÃO sabe nada de divisões: regista-se em
// houses/<uid>/devices/esp32-<MAC>/ e é o site que atribui a divisão.
//
// >>> DEBUG <<<
//  - USAR_FIREBASE 0  -> tudo o que é Wi-Fi/Firebase fica desligado
//  - DEBUG_SENSORES 1 -> mostra as leituras a cada 2 s
//  - Comandos pelo Serial Monitor (escreve e carrega Enter):
//      led1 on | led1 off   (led1..led4)
//      luz on | luz off | luz pulso
//      porta on | porta off  (on = trancada)
//      alarme on | alarme off
//      sirene
//      estado   (mostra os pinos e a memória)
//      ajuda
// ============================================================

#define USAR_FIREBASE   1   // 0 = Firebase desligada | 1 = ligada
#define DEBUG_SENSORES  1   // 1 = imprime as leituras dos sensores

#include <Arduino.h>
#include "common.h"
#include <SPI.h>
#include <MFRC522.h>        // Leitor de cartões RFID/NFC
#include <DHT.h>            // Sensor de temperatura e humidade
#include <esp_system.h>     // esp_reset_reason()

#if USAR_FIREBASE
// --- Firebase (biblioteca FirebaseClient, de mobizt) ---
#define ENABLE_USER_AUTH
#define ENABLE_DATABASE
#include <FirebaseClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include "secrets.h"        // Wi-Fi, API key, email e password (não vai para o Git)
#include <WiFi.h>
#include <time.h>
#endif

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

// --- NFC (RC522, SPI) ---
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

#define PERIODO_ENVIO_MS 5000
#define PIR_MIN_ATIVO_MS 5000 // o site mostra "Detetado" pelo menos este tempo

// IDs dos Cartões Autorizados
byte UID_CHAPA[]  = {0x73, 0x1A, 0x9A, 0x36}; // Chapa: Armar/Desarmar Alarme
byte UID_CARTAO[] = {0x71, 0x1F, 0xCF, 0x17}; // Cartão: Abrir/Fechar Porta

MFRC522 mfrc522(PIN_SS, PIN_RST);
DHT dht(PIN_DHT, DHTTYPE);

// --- HANDLES DO FREERTOS ---
QueueHandle_t xQueueBrain;
QueueHandle_t xQueueCloud;
QueueHandle_t xQueueLeds;

SemaphoreHandle_t sem_movimento;
SemaphoreHandle_t sem_alarme;
SemaphoreHandle_t sem_buzzer;
SemaphoreHandle_t sem_led_rua;
SemaphoreHandle_t sem_rele_porta;
SemaphoreHandle_t sem_nfc_irq;
SemaphoreHandle_t mutex_serial;

volatile bool g_portaTrancada = true;
volatile uint8_t g_luzRuaCmd = ACT_DESLIGAR;

// Contadores das interrupções (para ver se os PIR/NFC estão a disparar)
volatile uint32_t g_isrPirExt = 0;
volatile uint32_t g_isrPirInt = 0;
volatile uint32_t g_isrNfc    = 0;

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
void Task_Consola(void *pvParameters);
#if USAR_FIREBASE
void Task_Firebase(void *pvParameters);
#endif

// ==========================================
// FUNÇÕES DE DEBUG
// ==========================================

// Escrita no Serial protegida pelo mutex, com o tempo desde o arranque
void logln(const String &texto) {
    if (mutex_serial == NULL) { Serial.println(texto); return; }
    if (xSemaphoreTake(mutex_serial, portMAX_DELAY)) {
        Serial.printf("[%7lu ms] ", millis());
        Serial.println(texto);
        xSemaphoreGive(mutex_serial);
    }
}

const char *motivoReset() {
    switch (esp_reset_reason()) {
        case ESP_RST_POWERON:  return "POWERON (ligado à corrente)";
        case ESP_RST_SW:       return "SW (reinício por software)";
        case ESP_RST_PANIC:    return "PANIC (o programa rebentou!)";
        case ESP_RST_INT_WDT:  return "INT_WDT (watchdog de interrupção)";
        case ESP_RST_TASK_WDT: return "TASK_WDT (uma tarefa bloqueou o CPU)";
        case ESP_RST_WDT:      return "WDT (outro watchdog)";
        case ESP_RST_BROWNOUT: return "BROWNOUT (falta de corrente!)";
        case ESP_RST_EXT:      return "EXT (botão EN/RST)";
        case ESP_RST_DEEPSLEEP:return "DEEPSLEEP";
        default:               return "DESCONHECIDO";
    }
}

const char *nomeDispositivo(uint8_t d) {
    switch (d) {
        case DEV_LUZ_RUA:       return "LUZ_RUA";
        case DEV_PORTA:         return "PORTA";
        case DEV_GESTAO_ALARME: return "ALARME";
        case DEV_BUZZER:        return "BUZZER";
        case DEV_LED_1:         return "LED_1";
        case DEV_LED_2:         return "LED_2";
        case DEV_LED_3:         return "LED_3";
        case DEV_LED_4:         return "LED_4";
        default:                return "???";
    }
}

const char *nomeAcao(uint8_t a) {
    switch (a) {
        case ACT_DESLIGAR: return "DESLIGAR";
        case ACT_LIGAR:    return "LIGAR";
        case ACT_TOGGLE:   return "TOGGLE";
        case ACT_PULSO:    return "PULSO";
        default:           return "???";
    }
}

// Cria uma tarefa e diz no Serial se correu bem
void criarTarefa(TaskFunction_t f, const char *nome, uint32_t stack, UBaseType_t prio, BaseType_t core) {
    BaseType_t ok = xTaskCreatePinnedToCore(f, nome, stack, NULL, prio, NULL, core);
    logln(String(ok == pdPASS ? "  ✅ Tarefa " : "  ❌ FALHOU tarefa ") + nome +
          " (stack " + stack + ", prio " + prio + ", core " + core + ")");
}

// Envia um comando para o Brain (NFC, luz da rua, consola ou Firebase)
void enviarComando(uint8_t dispositivo, uint8_t acao) {
    EspNowMessage msg;
    msg.type = MSG_COMMAND;
    msg.payload.cmd.target_device = dispositivo;
    msg.payload.cmd.action = acao;
    BaseType_t ok = xQueueSend(xQueueBrain, &msg, pdMS_TO_TICKS(100));
    logln(String("📨 [CMD] ") + nomeDispositivo(dispositivo) + " <- " + nomeAcao(acao) +
          (ok == pdTRUE ? "" : "  ❌ fila do Brain cheia!"));
}

// Envia para a fila da Firebase (só se estiver ativa)
void enviarCloud(const CloudMsg &c) {
#if USAR_FIREBASE
    if (xQueueSend(xQueueCloud, &c, 0) != pdTRUE) logln("⚠️ [CLOUD] fila cheia, mensagem perdida");
#else
    if (c.evento != EV_LEITURAS) logln(String("☁️ [CLOUD desligada] evento ") + c.evento + " não enviado");
#endif
}

// ==========================================
// 3. INTERRUPÇÕES (ISRs)
// ==========================================
void IRAM_ATTR isr_pir_detectado() {
    g_isrPirExt++;
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    xSemaphoreGiveFromISR(sem_movimento, &xHigherPriorityTaskWoken);
    if (xHigherPriorityTaskWoken) portYIELD_FROM_ISR();
}
void IRAM_ATTR isr_pir_alarme() {
    g_isrPirInt++;
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    xSemaphoreGiveFromISR(sem_alarme, &xHigherPriorityTaskWoken);
    if (xHigherPriorityTaskWoken) portYIELD_FROM_ISR();
}
void IRAM_ATTR isr_nfc() {
    g_isrNfc++;
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    xSemaphoreGiveFromISR(sem_nfc_irq, &xHigherPriorityTaskWoken);
    if (xHigherPriorityTaskWoken) portYIELD_FROM_ISR();
}

// ==========================================
// 4. SETUP (INICIALIZAÇÃO)
// ==========================================
void setup() {
    Serial.begin(115200);
    vTaskDelay(pdMS_TO_TICKS(500)); // dá tempo ao Serial Monitor
    Serial.println();
    Serial.println("==============================================");
    Serial.println("   SMART HOME - ARRANQUE (versao DEBUG)");
    Serial.println("==============================================");
    Serial.printf("Motivo do reset : %s\n", motivoReset());
    Serial.printf("Chip            : %s rev %d, %d cores, %d MHz\n",
                  ESP.getChipModel(), ESP.getChipRevision(), ESP.getChipCores(), ESP.getCpuFreqMHz());
    Serial.printf("Memoria livre   : %u bytes\n", ESP.getFreeHeap());
    Serial.printf("Firebase        : %s\n", USAR_FIREBASE ? "LIGADA" : "DESLIGADA");

    mutex_serial = xSemaphoreCreateMutex();
    logln("[SETUP] 1/6 Mutex do Serial criado");

    // --- NFC ---
    SPI.begin();
    mfrc522.PCD_Init();
    vTaskDelay(pdMS_TO_TICKS(50));
    byte versao = mfrc522.PCD_ReadRegister(mfrc522.VersionReg);
    logln(String("[SETUP] 2/6 NFC RC522 versão: 0x") + String(versao, HEX) +
          ((versao != 0x00 && versao != 0xFF) ? "  ✅ OK"
                                                                                : "  ❌ NÃO RESPONDE (ver fios SPI/3.3V)"));

    // --- DHT ---
    dht.begin();
    logln("[SETUP] 3/6 DHT22 iniciado (1.ª leitura daqui a 2 s)");

    // --- Buzzer (PWM) ---
    ledcSetup(BUZZER_CHANNEL, 2000, BUZZER_RES);
    ledcAttachPin(PIN_BUZZER, BUZZER_CHANNEL);
    logln("[SETUP] 4/6 Buzzer no canal PWM 0");

    // --- Pinos ---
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
    logln(String("[SETUP] 5/6 Pinos configurados | PIR_EXT=") + digitalRead(PIN_PIR_EXT) +
          " PIR_INT=" + digitalRead(PIN_PIR_INT) + " NFC_IRQ=" + digitalRead(PIN_NFC_IRQ));

    // --- Objetos do FreeRTOS ---
    xQueueBrain = xQueueCreate(20, sizeof(EspNowMessage));
    xQueueCloud = xQueueCreate(10, sizeof(CloudMsg));
    xQueueLeds  = xQueueCreate(10, sizeof(LedControlMsg));

    sem_movimento  = xSemaphoreCreateBinary();
    sem_alarme     = xSemaphoreCreateBinary();
    sem_buzzer     = xSemaphoreCreateBinary();
    sem_led_rua    = xSemaphoreCreateBinary();
    sem_rele_porta = xSemaphoreCreateBinary();
    sem_nfc_irq    = xSemaphoreCreateBinary();

    if (!xQueueBrain || !xQueueCloud || !xQueueLeds || !sem_movimento || !sem_alarme ||
        !sem_buzzer || !sem_led_rua || !sem_rele_porta || !sem_nfc_irq) {
        logln("❌ [SETUP] Falhou a criação de filas/semáforos (memória?)");
    }

    attachInterrupt(digitalPinToInterrupt(PIN_PIR_EXT), isr_pir_detectado, RISING);
    attachInterrupt(digitalPinToInterrupt(PIN_PIR_INT), isr_pir_alarme, RISING);
    attachInterrupt(digitalPinToInterrupt(PIN_NFC_IRQ), isr_nfc, FALLING);
    logln("[SETUP] 6/6 Filas, semáforos e interrupções prontos. A criar tarefas:");

#if USAR_FIREBASE
    criarTarefa(Task_Firebase, "Firebase", 16384, 2, 0);
#endif
    criarTarefa(Task_Alarme,         "Alarme", 4096, 5, 1);
    criarTarefa(Task_NFC,            "NFC",    4096, 5, 1);
    criarTarefa(Task_Brain,          "Brain",  4096, 4, 1);
    criarTarefa(Task_Buzzer,         "Buzzer", 2048, 3, 1);
    criarTarefa(Task_Rele_Porta,     "Porta",  2048, 3, 1);
    criarTarefa(Task_Iluminacao_ext, "Luz",    4096, 3, 1);
    criarTarefa(Task_Atuador_Luz,    "Relay",  2048, 3, 1);
    criarTarefa(Task_Leds,           "Leds",   2048, 2, 1);
    criarTarefa(Task_Sensores,       "Sens",   4096, 1, 1);
    criarTarefa(Task_Consola,        "Consola",4096, 1, 0);

    logln(String("--- SISTEMA PRONTO --- memória livre: ") + ESP.getFreeHeap() + " bytes");
    logln("Escreve 'ajuda' no Serial Monitor para ver os comandos.");
    ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0);
}

void loop() { vTaskDelete(NULL); }

// ==========================================
// 5. TAREFA: CÉREBRO (LÓGICA CENTRAL)
// ==========================================
void Task_Brain(void *pvParameters) {
    logln("🧠 [BRAIN] tarefa a correr");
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
                cloud.evento = EV_LEITURAS;
                cloud.temperatura = msg_recebida.payload.sensors.temp;
                cloud.humidade = msg_recebida.payload.sensors.hum;
                cloud.gas = msg_recebida.payload.sensors.gas;
                cloud.ldr = msg_recebida.payload.sensors.ldr;
                enviarCloud(cloud);
            } else if (alarmeArmado) {
                logln("🚨 [BRAIN] INTRUSÃO! (alarme armado + movimento interior)");
                xSemaphoreGive(sem_buzzer);
                cloud.evento = EV_INTRUSAO;
                enviarCloud(cloud);
            } else {
                logln("🧠 [BRAIN] Movimento interior ignorado (alarme desarmado)");
            }
        }
        // --- TIPO 2: COMANDOS ---
        else if (msg_recebida.type == MSG_COMMAND) {
            uint8_t target = msg_recebida.payload.cmd.target_device;
            uint8_t action = msg_recebida.payload.cmd.action;
            logln(String("🧠 [BRAIN] comando ") + nomeDispositivo(target) + " / " + nomeAcao(action));

            switch (target) {
                case DEV_LUZ_RUA:
                    g_luzRuaCmd = action;
                    xSemaphoreGive(sem_led_rua);
                    break;

                case DEV_LED_1:
                case DEV_LED_2:
                case DEV_LED_3:
                case DEV_LED_4:
                    ledMsg.led_index = target;
                    ledMsg.estado = (action == ACT_LIGAR);
                    if (xQueueSend(xQueueLeds, &ledMsg, 0) != pdTRUE) logln("❌ [BRAIN] fila dos LEDs cheia");
                    break;

                case DEV_PORTA: {
                    bool novo = (action == ACT_TOGGLE) ? !portaTrancada : (action == ACT_LIGAR);
                    if (novo == portaTrancada) { logln("🧠 [BRAIN] porta já estava assim, nada a fazer"); break; }
                    portaTrancada = novo;
                    g_portaTrancada = novo;
                    xSemaphoreGive(sem_rele_porta);
                    if (action == ACT_TOGGLE) {
                        cloud.evento = EV_ESTADO;
                        cloud.portaTrancada = portaTrancada;
                        enviarCloud(cloud);
                    }
                    break;
                }

                case DEV_GESTAO_ALARME: {
                    bool novo = (action == ACT_TOGGLE) ? !alarmeArmado : (action == ACT_LIGAR);
                    if (novo == alarmeArmado) { logln("🧠 [BRAIN] alarme já estava assim, nada a fazer"); break; }
                    alarmeArmado = novo;
                    if (alarmeArmado) {
                        logln("🛡 [BRAIN] ALARME ARMADO");
                        ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(200)); ledcWriteTone(BUZZER_CHANNEL, 0);
                    } else {
                        logln("🔓 [BRAIN] ALARME DESARMADO");
                        ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0); vTaskDelay(pdMS_TO_TICKS(100));
                        ledcWriteTone(BUZZER_CHANNEL, 2000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0);
                    }
                    if (action == ACT_TOGGLE) {
                        cloud.evento = EV_ESTADO;
                        cloud.alarmeAtivo = alarmeArmado;
                        enviarCloud(cloud);
                    }
                    break;
                }

                case DEV_BUZZER:
                    if (action == ACT_LIGAR) xSemaphoreGive(sem_buzzer);
                    break;

                default:
                    logln(String("❌ [BRAIN] dispositivo desconhecido: ") + target);
            }
        }
    }
}

// ============================================================
// 6. TAREFA: ATUADOR LUZ DA RUA
// ============================================================
void Task_Atuador_Luz(void *pvParameters) {
    logln("💡 [RELAY] tarefa a correr");
    bool ligadaManual = false;
    for (;;) {
        if (xSemaphoreTake(sem_led_rua, portMAX_DELAY) != pdTRUE) continue;

        uint8_t cmd = g_luzRuaCmd;
        if (cmd == ACT_LIGAR) {
            ligadaManual = true;
            digitalWrite(PIN_RELAY_LUZ, HIGH);
            logln("💡 [LUZ RUA] Ligada | pino 32 = " + String(digitalRead(PIN_RELAY_LUZ)));
        } else if (cmd == ACT_DESLIGAR) {
            ligadaManual = false;
            digitalWrite(PIN_RELAY_LUZ, LOW);
            logln("⚫ [LUZ RUA] Desligada | pino 32 = " + String(digitalRead(PIN_RELAY_LUZ)));
        } else if (cmd == ACT_PULSO && !ligadaManual) {
            logln("💡 [LUZ RUA] Movimento -> 5 s");
            digitalWrite(PIN_RELAY_LUZ, HIGH);
            vTaskDelay(pdMS_TO_TICKS(5000));
            if (!ligadaManual) digitalWrite(PIN_RELAY_LUZ, LOW);
            logln("⚫ [LUZ RUA] Fim do pulso");
        } else if (cmd == ACT_PULSO) {
            logln("💡 [LUZ RUA] Pulso ignorado (já está ligada manualmente)");
        }
    }
}

// ============================================================
// 7. TAREFA: LEDS
// ============================================================
void Task_Leds(void *pvParameters) {
    logln("🌈 [LEDS] tarefa a correr");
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
            logln(String("🌈 [LEDS] LED ") + (req.led_index - 9) + " (pino " + pino + ") -> " +
                  (req.estado ? "ON" : "OFF") + " | leitura do pino = " + digitalRead(pino));
        } else {
            logln(String("❌ [LEDS] índice inválido: ") + req.led_index);
        }
    }
}

// ============================================================
// 8. TAREFA: SENSORES LENTOS (2 s)
// ============================================================
void Task_Sensores(void *pvParameters) {
    logln("🌡 [SENS] tarefa a correr");
    EspNowMessage msg;
    TickType_t xLastWakeTime = xTaskGetTickCount();
    const TickType_t xFrequency = pdMS_TO_TICKS(2000);
    uint32_t falhasDht = 0;

    for (;;) {
        vTaskDelayUntil(&xLastWakeTime, xFrequency);

        float t = dht.readTemperature();
        float h = dht.readHumidity();
        int gas = analogRead(PIN_MQ9);
        int ldr = analogRead(PIN_LDR);
        if (isnan(t) || isnan(h)) { t = NAN; h = NAN; falhasDht++; }

#if DEBUG_SENSORES
        String linha = "🌡 [SENS] ";
        if (isnan(t)) linha += "DHT22 ❌ sem leitura (falhas: " + String(falhasDht) + ")";
        else          linha += "T=" + String(t, 1) + "°C H=" + String(h, 1) + "%";
        linha += " | Gás=" + String(gas) + " (" + String(gas * 100.0 / 4095.0, 0) + "%)";
        linha += " | LDR=" + String(ldr) + (ldr < LIMIAR_NOITE ? " (noite)" : " (dia)");
        linha += " | PIR_INT=" + String(digitalRead(PIN_PIR_INT)) + " (isr " + g_isrPirInt + ")";
        linha += " | PIR_EXT=" + String(digitalRead(PIN_PIR_EXT)) + " (isr " + g_isrPirExt + ")";
        linha += " | NFC isr " + String(g_isrNfc);
        logln(linha);
#endif

        msg.type = MSG_SENSOR_DATA;
        msg.payload.sensors.temp = t;
        msg.payload.sensors.hum = h;
        msg.payload.sensors.gas = gas;
        msg.payload.sensors.ldr = ldr;
        msg.payload.sensors.motion_in = false;
        if (xQueueSend(xQueueBrain, &msg, 0) != pdTRUE) logln("⚠️ [SENS] fila do Brain cheia");
    }
}

// ============================================================
// 9. TAREFA: LEITOR NFC
// ============================================================
void Task_NFC(void *pvParameters) {
    logln("🪪 [NFC] tarefa a correr");
    mfrc522.PCD_WriteRegister(mfrc522.ComIEnReg, 0xA0);
    mfrc522.PCD_WriteRegister(mfrc522.DivIEnReg, 0x80);

    for (;;) {
        xSemaphoreTake(sem_nfc_irq, pdMS_TO_TICKS(100));

        if (mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
            String uid = "";
            for (byte i = 0; i < mfrc522.uid.size; i++) {
                if (mfrc522.uid.uidByte[i] < 0x10) uid += "0";
                uid += String(mfrc522.uid.uidByte[i], HEX);
                if (i + 1 < mfrc522.uid.size) uid += ":";
            }
            uid.toUpperCase();

            bool isChapa = true;  for (int i = 0; i < 4; i++) if (mfrc522.uid.uidByte[i] != UID_CHAPA[i])  isChapa = false;
            bool isCartao = true; for (int i = 0; i < 4; i++) if (mfrc522.uid.uidByte[i] != UID_CARTAO[i]) isCartao = false;

            logln("🪪 [NFC] Cartão lido UID=" + uid + " -> " +
                  (isChapa ? "CHAPA (alarme)" : isCartao ? "CARTÃO (porta)" : "DESCONHECIDO"));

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
    logln("🏃 [ALARM] tarefa a correr (aquecimento 500 ms)");
    EspNowMessage msg;
    vTaskDelay(pdMS_TO_TICKS(500));
    for (;;) {
        if (xSemaphoreTake(sem_alarme, portMAX_DELAY) != pdTRUE) continue;
        logln("🏃 [ALARM] Movimento interior! (pino 26 = " + String(digitalRead(PIN_PIR_INT)) + ")");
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
    logln("🌑 [LUZ] tarefa a correr");
    vTaskDelay(pdMS_TO_TICKS(500));
    for (;;) {
        if (xSemaphoreTake(sem_movimento, portMAX_DELAY) != pdTRUE) continue;
        int ldr = analogRead(PIN_LDR);
        if (ldr < LIMIAR_NOITE) {
            logln("🌑 [LUZ] Escuro (LDR=" + String(ldr) + ") + movimento exterior");
            enviarComando(DEV_LUZ_RUA, ACT_PULSO);
        } else {
            logln("☀️ [LUZ] Dia (LDR=" + String(ldr) + ") -> Ignorar movimento");
        }
        vTaskDelay(pdMS_TO_TICKS(4000)); xSemaphoreTake(sem_movimento, 0);
    }
}

// ============================================================
// 12. TAREFA: BUZZER (SIRENE)
// ============================================================
void Task_Buzzer(void *pvParameters) {
    logln("🔊 [BUZZER] tarefa a correr");
    for (;;) {
        if (xSemaphoreTake(sem_buzzer, portMAX_DELAY) != pdTRUE) continue;
        logln("🔊 [BUZZER] SIRENE!");
        for (int i = 0; i < 3; i++) {
            ledcWriteTone(BUZZER_CHANNEL, 3000); vTaskDelay(pdMS_TO_TICKS(200));
            ledcWriteTone(BUZZER_CHANNEL, 1500); vTaskDelay(pdMS_TO_TICKS(200));
        }
        ledcWriteTone(BUZZER_CHANNEL, 0);
        logln("🔇 [BUZZER] fim da sirene");
    }
}

// ============================================================
// 13. TAREFA: FECHADURA (PORTA)
// ============================================================
void Task_Rele_Porta(void *pvParameters) {
    logln("🚪 [PORTA] tarefa a correr");
    for (;;) {
        if (xSemaphoreTake(sem_rele_porta, portMAX_DELAY) != pdTRUE) continue;
        bool trancada = g_portaTrancada;
        digitalWrite(PIN_RELE, trancada ? LOW : HIGH); // HIGH = aberta
        logln(String(trancada ? "🚪 [PORTA] TRANCADA" : "🚪 [PORTA] ABERTA") +
              " | pino 2 = " + digitalRead(PIN_RELE));
        ledcWriteTone(BUZZER_CHANNEL, 1000); vTaskDelay(pdMS_TO_TICKS(100)); ledcWriteTone(BUZZER_CHANNEL, 0);
    }
}

// ============================================================
// 14. TAREFA: CONSOLA (comandos pelo Serial Monitor)
// ============================================================
void mostrarAjuda() {
    logln("---- COMANDOS ----");
    logln("led1 on | led1 off   (led1..led4)");
    logln("luz on | luz off | luz pulso");
    logln("porta on | porta off   (on = trancada)");
    logln("alarme on | alarme off");
    logln("sirene");
    logln("estado");
}

void mostrarEstado() {
    logln("---- ESTADO ----");
    logln(String("LED1(12)=") + digitalRead(PIN_LED_1) + " LED2(13)=" + digitalRead(PIN_LED_2) +
          " LED3(15)=" + digitalRead(PIN_LED_3) + " LED4(25)=" + digitalRead(PIN_LED_4));
    logln(String("LUZ_RUA(32)=") + digitalRead(PIN_RELAY_LUZ) + " PORTA(2)=" + digitalRead(PIN_RELE) +
          (g_portaTrancada ? " (trancada)" : " (aberta)"));
    logln(String("PIR_INT(26)=") + digitalRead(PIN_PIR_INT) + " PIR_EXT(27)=" + digitalRead(PIN_PIR_EXT) +
          " NFC_IRQ(33)=" + digitalRead(PIN_NFC_IRQ));
    logln(String("Interrupções: PIR_INT=") + g_isrPirInt + " PIR_EXT=" + g_isrPirExt + " NFC=" + g_isrNfc);
    logln(String("Memória livre: ") + ESP.getFreeHeap() + " bytes (mínimo: " + ESP.getMinFreeHeap() + ")");
    logln(String("Ligado há: ") + (millis() / 1000) + " s");
}

void Task_Consola(void *pvParameters) {
    logln("⌨️ [CONSOLA] tarefa a correr");
    String linha = "";
    for (;;) {
        while (Serial.available()) {
            char c = Serial.read();
            if (c == '\n' || c == '\r') {
                linha.trim();
                linha.toLowerCase();
                if (linha.length()) {
                    logln("⌨️ [CONSOLA] > " + linha);
                    bool on = linha.endsWith(" on");
                    bool off = linha.endsWith(" off");

                    if (linha.startsWith("led") && linha.length() >= 4 && (on || off)) {
                        int n = linha.charAt(3) - '0';
                        if (n >= 1 && n <= 4) enviarComando(DEV_LED_1 + (n - 1), on ? ACT_LIGAR : ACT_DESLIGAR);
                        else logln("❌ usa led1..led4");
                    }
                    else if (linha == "luz pulso")             enviarComando(DEV_LUZ_RUA, ACT_PULSO);
                    else if (linha.startsWith("luz ") && (on || off))    enviarComando(DEV_LUZ_RUA, on ? ACT_LIGAR : ACT_DESLIGAR);
                    else if (linha.startsWith("porta ") && (on || off))  enviarComando(DEV_PORTA, on ? ACT_LIGAR : ACT_DESLIGAR);
                    else if (linha.startsWith("alarme ") && (on || off)) enviarComando(DEV_GESTAO_ALARME, on ? ACT_LIGAR : ACT_DESLIGAR);
                    else if (linha == "sirene")                enviarComando(DEV_BUZZER, ACT_LIGAR);
                    else if (linha == "estado")                mostrarEstado();
                    else if (linha == "ajuda" || linha == "help") mostrarAjuda();
                    else logln("❓ comando desconhecido (escreve 'ajuda')");
                }
                linha = "";
            } else if (linha.length() < 40) {
                linha += c;
            }
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

// ============================================================
// 15. FIREBASE (Wi-Fi + login + registo do dispositivo + comandos)
//     USAR_FIREBASE 0 desliga esta parte toda
// ============================================================
#if USAR_FIREBASE

// --- Objetos da biblioteca (como nos exemplos oficiais) ---
WiFiClientSecure ssl_client, stream_ssl_client;
using AsyncClient = AsyncClientClass;
AsyncClient aClient(ssl_client);          // escritas (leituras, estados, alertas)
AsyncClient streamClient(stream_ssl_client); // só para ouvir os atuadores (stream)
UserAuth user_auth(API_KEY, USER_EMAIL, USER_PASSWORD, 3000);
FirebaseApp app;
RealtimeDatabase Database;

String basePath; // "/houses/<uid>" (o uid vem do login)

// ------------------------------------------------------------
// O QUE ESTE ESP32 TEM (a única lista a mudar quando se junta hardware)
// O ESP32 publica isto em houses/<uid>/devices/<id do ESP32>/ e NÃO sabe nada
// de divisões: é o utilizador que atribui cada um a uma divisão no site.
// ------------------------------------------------------------
struct SensorDef   { const char *id; const char *tipo; const char *nome; const char *unidade; };
struct AtuadorDef  { const char *id; const char *tipo; const char *nome; uint8_t dispositivo; bool estadoInicial; };

const SensorDef SENSORES[] = {
    // id         tipo (SENSOR_TYPES)  nome no site            unidade
    { "temp",    "temperature",       "DHT22 · Temperatura",  "°C" },
    { "hum",     "humidity",          "DHT22 · Humidade",     "%"  },
    { "gas",     "gas",               "MQ-9 · Gás",           "%"  },
    { "ldr",     "luminosity",        "LDR · Luminosidade",   "%"  },
    { "pir_int", "motion",            "PIR interior",         ""   },
    { "pir_ext", "motion",            "PIR exterior",         ""   },
};
const AtuadorDef ATUADORES[] = {
    // id         tipo (ACTUATOR_TYPES) nome no site           dispositivo no Brain   estado ao arrancar
    { "led1",    "light",              "LED 1",               DEV_LED_1,             false },
    { "led2",    "light",              "LED 2",               DEV_LED_2,             false },
    { "led3",    "light",              "LED 3",               DEV_LED_3,             false },
    { "led4",    "light",              "LED 4",               DEV_LED_4,             false },
    { "luz_rua", "light",              "Luz da rua (relé)",   DEV_LUZ_RUA,           false },
    { "porta",   "lock",               "Fechadura (relé)",    DEV_PORTA,             true  },
    { "alarme",  "alarm",              "Alarme",              DEV_GESTAO_ALARME,     true  },
    { "sirene",  "buzzer",             "Sirene",              DEV_BUZZER,            false },
};
const int N_SENSORES = sizeof(SENSORES) / sizeof(SENSORES[0]);
const int N_ATUADORES = sizeof(ATUADORES) / sizeof(ATUADORES[0]);

String deviceId;    // "esp32-<MAC>" (único por placa)
String devicePath;  // "/houses/<uid>/devices/<deviceId>"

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
// path = sítio do evento dentro de .../actuators (ex.: "/", "/led1"); doc = dados do evento.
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
    // 3) Evento num "antepassado" (ex.: "/" no arranque)
    String prefixo = (path == "/") ? "/" : path + "/";
    if (!alvo.startsWith(prefixo)) return false;
    String resto = alvo.substring(prefixo.length()); // ex.: "led1"

    // 3a) Chave "plana" (escritas em vários caminhos de uma vez)
    String chave = resto + "/state";
    if (doc[chave].is<bool>()) { estado = doc[chave].as<bool>(); return true; }
    if (doc[resto]["state"].is<bool>()) { estado = doc[resto]["state"].as<bool>(); return true; }

    // 3b) Objetos encaixados: doc["led1"]["state"]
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

// Trata UMA mudança nos atuadores. dados = {"path": "/led1", "data": {"state": true, ...}}
void tratarMudanca(const String &evento, const String &dados) {
    if (evento != "put" && evento != "patch") return; // ignora keep-alive, etc.

    JsonDocument doc;
    if (deserializeJson(doc, dados)) return; // JSON inválido

    JsonVariantConst raiz = doc.as<JsonVariantConst>();
    String path = raiz["path"] | "/";
    logln("📥 [STREAM] " + evento + " " + dados.substring(0, 160));
    for (int i = 0; i < N_ATUADORES; i++) {
        bool estado;
        String alvo = String("/") + ATUADORES[i].id; // o stream está em .../devices/<id>/actuators
        if (!procurarEstado(path, raiz["data"], alvo, estado)) continue;

        if (ATUADORES[i].dispositivo == DEV_BUZZER) {
            if (!estado) continue; // só reage a "ligar"
            sireneResetEm = millis() + 3000; // volta a OFF no site daqui a 3 s
        }
        logln(String("📥 [STREAM] atuador ") + ATUADORES[i].id + " = " + (estado ? "true" : "false"));
        enviarComando(ATUADORES[i].dispositivo, estado ? ACT_LIGAR : ACT_DESLIGAR);
    }
}

// Chamado sempre que algo muda nos atuadores DESTE ESP32 (site, regras, ecrã TFT ou o próprio ESP32).
// Quando há várias mudanças seguidas (ex.: "Apagar todas"), chegam juntas no mesmo texto e a biblioteca
// só interpreta a primeira. Por isso lê-se aqui o texto todo, que vem assim:
//   event: put
//   data: {"path":"/led1/state","data":false}
//   event: put
//   data: {"path":"/led2/state","data":false}
void onStream(AsyncResult &r) {
    resultadoFirebase(r);
    if (!r.available()) return;
    if (!r.to<RealtimeDatabaseResult>().isStream()) return;

    const String texto = r.payload();
    String evento;
    int inicio = 0;
    while (inicio < (int)texto.length()) {
        int fim = texto.indexOf('\n', inicio);
        if (fim < 0) fim = texto.length();
        String linha = texto.substring(inicio, fim);
        linha.trim();
        if (linha.startsWith("event:"))     { evento = linha.substring(6); evento.trim(); }
        else if (linha.startsWith("data:")) { tratarMudanca(evento, linha.substring(5)); }
        inicio = fim + 1;
    }
}

// ------------------------------------------------------------
// PIR: enviados LOGO que mudam, sem esperar pelas leituras de 5 em 5 s
// ------------------------------------------------------------
struct PirEstado {
    const char *id;               // id em SENSORES[]
    uint8_t pino;
    volatile uint32_t *contador;  // incrementado pela interrupção
    uint32_t contadorVisto;
    unsigned long ultimoMovimento;
    bool ativo;                   // o que está na Firebase
};
PirEstado PIRS[] = {
    { "pir_int", PIN_PIR_INT, &g_isrPirInt, 0, 0, false },
    { "pir_ext", PIN_PIR_EXT, &g_isrPirExt, 0, 0, false },
};

// Devolve true se o estado mudou. O contador da interrupção garante que um
// movimento curto não se perde, mesmo que o pino já tenha voltado a 0.
bool atualizarPir(PirEstado &p) {
    uint32_t c = *p.contador;
    bool movimento = digitalRead(p.pino) || c != p.contadorVisto;
    p.contadorVisto = c;
    if (movimento) p.ultimoMovimento = millis();

    bool novo = movimento || (p.ativo && millis() - p.ultimoMovimento < PIR_MIN_ATIVO_MS);
    if (novo == p.ativo) return false;
    p.ativo = novo;
    return true;
}

void enviarPir(const PirEstado &p) {
    String t = agoraISO();
    String json = String("{\"value\":") + (p.ativo ? "true" : "false");
    if (t.length()) json += ",\"updatedAt\":\"" + t + "\"";
    json += "}";
    logln(String("📤 [FIREBASE] ") + p.id + " -> " + (p.ativo ? "DETETADO" : "sem movimento"));
    Database.update(aClient, devicePath + "/sensors/" + p.id, object_t(json), resultadoFirebase, p.id);
}

// Envia as leituras dos sensores (todas num único "update" em devices/<id>).
// Cada chave aponta para .../value e .../updatedAt, para não apagar o name, a zone, etc.
void enviarLeituras(const CloudMsg &m) {
    String t = agoraISO();
    String json = "{";
    auto campo = [&](const char *sensor, const String &valor) {
        json += String("\"sensors/") + sensor + "/value\":" + valor + ",";
        if (t.length()) json += String("\"sensors/") + sensor + "/updatedAt\":\"" + t + "\",";
    };

    if (!isnan(m.temperatura)) campo("temp", String(m.temperatura, 1));
    if (!isnan(m.humidade))    campo("hum",  String(m.humidade, 1));
    campo("gas",     String(m.gas * 100.0 / 4095.0, 1)); // 0–100 %
    campo("ldr",     String(m.ldr * 100.0 / 4095.0, 1)); // 0–100 %
    for (const PirEstado &p : PIRS) campo(p.id, p.ativo ? "true" : "false");

    // "Estou vivo": o site mostra o ESP32 como offline se isto tiver mais de 30 s
    json += "\"online\":true";
    if (t.length()) json += ",\"lastSeen\":\"" + t + "\"";
    json += "}";
    logln("📤 [FIREBASE] leituras enviadas para " + devicePath);
    Database.update(aClient, devicePath, object_t(json), resultadoFirebase, "leituras");
}

// Porta ou alarme mudaram por causa de um cartão NFC
void enviarEstado(const CloudMsg &m) {
    String t = agoraISO();
    String json = "{\"actuators/porta/state\":" + String(m.portaTrancada ? "true" : "false") +
                  ",\"actuators/alarme/state\":" + String(m.alarmeAtivo ? "true" : "false");
    if (t.length()) json += ",\"actuators/porta/updatedAt\":\"" + t + "\"" +
                            ",\"actuators/alarme/updatedAt\":\"" + t + "\"";
    json += "}";
    logln("📤 [FIREBASE] estado: " + json);
    Database.update(aClient, devicePath, object_t(json), resultadoFirebase, "estado");
}

// Anuncia na Firebase o que este ESP32 tem (auto-registo).
// - O que ainda não existe é criado (com o nome e o estado inicial).
// - O que já existe só tem o "type" e a "unit" atualizados: o nome e a divisão
//   escolhidos no site nunca são apagados.
void registarDispositivo() {
    String atual = Database.get<String>(aClient, devicePath); // "null" se for a 1.ª vez
    JsonDocument existente;
    deserializeJson(existente, atual);

    String t = agoraISO();
    String json = "{\"type\":\"esp32\",\"online\":true";
    if (existente["name"].isNull()) json += ",\"name\":\"ESP32 Unidade A\"";
    if (t.length()) json += ",\"lastSeen\":\"" + t + "\"";

    for (int i = 0; i < N_SENSORES; i++) {
        String b = String(",\"sensors/") + SENSORES[i].id + "/";
        json += b + "type\":\"" + SENSORES[i].tipo + "\"";
        json += b + "unit\":\"" + SENSORES[i].unidade + "\"";
        json += b + "simulated\":false";
        if (existente["sensors"][SENSORES[i].id]["name"].isNull())
            json += b + "name\":\"" + SENSORES[i].nome + "\"";
    }
    for (int i = 0; i < N_ATUADORES; i++) {
        String b = String(",\"actuators/") + ATUADORES[i].id + "/";
        json += b + "type\":\"" + ATUADORES[i].tipo + "\"";
        json += b + "simulated\":false";
        JsonVariantConst e = existente["actuators"][ATUADORES[i].id];
        if (e["name"].isNull())  json += b + "name\":\"" + ATUADORES[i].nome + "\"";
        if (e["state"].isNull()) json += b + "state\":" + (ATUADORES[i].estadoInicial ? "true" : "false");
    }
    json += "}";

    logln("📋 [REGISTO] dados atuais: " + atual.substring(0, 120));
    bool ok = Database.update(aClient, devicePath, object_t(json));
    logln(ok ? "📋 Dispositivo registado em " + devicePath : "❌ Falha no registo do dispositivo");
}

// Cria um alerta (aparece em "Alertas recentes" no site)
void enviarAlerta(const String &mensagem, const char *nivel) {
    String json = "{\"message\":\"" + mensagem + "\",\"level\":\"" + nivel + "\"";
    String t = agoraISO();
    if (t.length()) json += ",\"createdAt\":\"" + t + "\"";
    json += "}";
    logln("📤 [FIREBASE] alerta: " + mensagem);
    Database.push<object_t>(aClient, basePath + "/alerts", object_t(json), resultadoFirebase, "alerta");
}

void Task_Firebase(void *pvParameters) {
    // 1) Wi-Fi
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    logln(String("📶 A ligar ao Wi-Fi \"") + WIFI_SSID + "\" ...");
    uint32_t tentativas = 0;
    while (WiFi.status() != WL_CONNECTED) {
        vTaskDelay(pdMS_TO_TICKS(300));
        if (++tentativas % 20 == 0)  // a cada ~6 s
            logln(String("📶 ainda sem Wi-Fi (estado ") + (int)WiFi.status() + ") - rede 2.4 GHz? password?");
    }
    logln("📶 Wi-Fi ligado: " + WiFi.localIP().toString() + " | sinal " + (int)WiFi.RSSI() + " dBm");

    // Identificador único desta placa: o endereço MAC (ex.: esp32-8857218B55C0)
    deviceId = "esp32-" + WiFi.macAddress();
    deviceId.replace(":", "");
    logln("🆔 " + deviceId);

    // 2) Hora certa (NTP) para os "updatedAt"
    configTime(0, 0, "pool.ntp.org", "time.google.com");

    // 3) Firebase: login com a conta da casa (ficha 8)
    ssl_client.setInsecure();
    stream_ssl_client.setInsecure();
    initializeApp(aClient, app, getAuth(user_auth), resultadoFirebase, "auth");
    app.getApp<RealtimeDatabase>(Database);
    Database.url(DATABASE_URL);

    logln("🔐 [FIREBASE] a fazer login como " + String(USER_EMAIL) + " ...");
    bool streamIniciado = false;
    unsigned long avisoLogin = millis();
    unsigned long ultimoEnvio = 0;
    CloudMsg m, ultimaLeitura;
    bool temLeitura = false;

    for (;;) {
        app.loop(); // mantém o login e as tarefas da biblioteca

        if (!app.ready() && !streamIniciado && millis() - avisoLogin > 10000) {
            avisoLogin = millis();
            logln("🔐 [FIREBASE] ainda sem sessão (rede da escola? API key? email/password?)");
        }

        if (app.ready()) {
            // Primeira vez com sessão: guarda o caminho da casa e começa a ouvir os atuadores
            if (!streamIniciado) {
                basePath = "/houses/" + app.getUid();
                devicePath = basePath + "/devices/" + deviceId;
                logln("🔐 Sessão iniciada. Casa: " + basePath);
                registarDispositivo();
                // Ouve só os atuadores DESTE ESP32
                streamClient.setSSEFilters("get,put,patch,keep-alive,cancel,auth_revoked");
                Database.get(streamClient, devicePath + "/actuators", onStream, true /* stream */, "stream");
                streamIniciado = true;
            }

            // PIR: se mudou, envia já
            for (PirEstado &p : PIRS) if (atualizarPir(p)) enviarPir(p);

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
                Database.set<bool>(aClient, devicePath + "/actuators/sirene/state", false, resultadoFirebase, "sirene");
            }
        }

        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

#endif // USAR_FIREBASE