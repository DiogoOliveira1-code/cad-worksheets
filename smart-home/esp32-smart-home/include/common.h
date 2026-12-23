#ifndef COMMON_H
#define COMMON_H

#include <Arduino.h>

// 1. Tipos de Mensagem (fila do Brain)
enum MessageType {
    MSG_SENSOR_DATA,
    MSG_COMMAND
};

// IDs dos Dispositivos
enum DeviceID {
    DEV_LUZ_RUA       = 0, // Relé da luz da rua
    DEV_PORTA         = 1, // Relé da fechadura
    DEV_GESTAO_ALARME = 2, // Alarme armado / desarmado
    DEV_BUZZER        = 3, // Sirene (pedida a partir do site)

    DEV_LED_1         = 10,
    DEV_LED_2         = 11,
    DEV_LED_3         = 12,
    DEV_LED_4         = 13
};

// Valores do campo "action" de um comando
enum CommandAction {
    ACT_DESLIGAR = 0, // estado absoluto: OFF / destrancar / desarmar
    ACT_LIGAR    = 1, // estado absoluto: ON  / trancar    / armar
    ACT_TOGGLE   = 2, // inverte o estado (cartões NFC)
    ACT_PULSO    = 3  // luz da rua: liga 5 s (PIR exterior + escuro)
};

// 2. Estrutura de COMANDOS
typedef struct {
    uint8_t target_device; // Usa os valores do enum DeviceID
    uint8_t action;        // Usa os valores do enum CommandAction
} CommandPacket;

// 3. Estrutura de SENSORES
typedef struct {
    float temp;
    float hum;
    int gas;
    int ldr;
    bool motion_in;
    bool motion_out;
} SensorPacket;

// 4. ENVELOPE PRINCIPAL (fila do Brain)
typedef struct {
    MessageType type;
    union {
        SensorPacket sensors;
        CommandPacket cmd;
    } payload;
} EspNowMessage; // (nome mantido do projeto original; já não usa ESP-NOW)

// 5. Mensagem do Brain para a Task_Firebase (substitui o envio para a Unidade B)
enum CloudEvent {
    EV_LEITURAS = 0, // leituras periódicas dos sensores
    EV_INTRUSAO = 1, // movimento com o alarme armado
    EV_ESTADO   = 2  // porta ou alarme mudaram por causa de um cartão NFC
};

typedef struct {
    uint8_t evento;      // CloudEvent
    float temperatura;
    float humidade;
    int gas;             // 0–4095 (ADC)
    int ldr;             // 0–4095 (ADC)
    bool alarmeAtivo;
    bool portaTrancada;
} CloudMsg;

// Estrutura auxiliar para a Fila de LEDs (Interna)
typedef struct {
    uint8_t led_index; // DEV_LED_1 … DEV_LED_4
    bool estado;       // true/false
} LedControlMsg;

#endif
