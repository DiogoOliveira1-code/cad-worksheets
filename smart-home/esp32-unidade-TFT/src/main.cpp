// ============================================================
// SMART HOME — Unidade B (ESP32 + ecrã TFT + touch)
// Antes: recebia os dados da Unidade A por ESP-NOW.
// Agora: lê os dados da Firebase (os mesmos que o site mostra) e
// envia os comandos dos LEDs 1..4 para a Firebase. A Unidade A
// recebe-os da Firebase, tal como recebe os do site.
// ============================================================

// --- FIREBASE (biblioteca FirebaseClient, de mobizt) ---
// Estas duas linhas têm de vir ANTES do #include <FirebaseClient.h>
#define ENABLE_USER_AUTH   // login com email + password (conta da casa)
#define ENABLE_DATABASE    // Realtime Database
#include <FirebaseClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>   // para ler o JSON que vem da Firebase

#include <Arduino.h>
#include <WiFi.h>
#include "secrets.h"       // Wi-Fi, API key, email e password (NÃO vai para o Git)
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h> 
#include <XPT2046_Touchscreen.h>
#include "time.h"


// PINOUT & CONFIG

#define TFT_CS    5
#define TFT_DC    26
#define TFT_RST   -1
#define TFT_MOSI  23
#define TFT_SCLK  18
#define TFT_MISO  19

#define TOUCH_CS  21
// #define TOUCH_IRQ 17 

#define SCREEN_WIDTH  320
#define SCREEN_HEIGHT 240

#define C_BG          0x0000 
#define C_WHITE       0xFFFF
#define C_BAR_BG      0x10A2
#define C_SWITCH_ON   0x07E0
#define C_SWITCH_OFF  0x4208
#define C_YELLOW      0xFFE0
#define C_CYAN        0x07FF
#define C_ORANGE      0xFD20


// OBJETOS E VARIÁVEIS

Adafruit_ST7789 tft = Adafruit_ST7789(TFT_CS, TFT_DC, TFT_RST);
// Inicializar touch SEM pino de interrupção para evitar travamentos
XPT2046_Touchscreen ts(TOUCH_CS); 

bool sw_led1 = false;
bool sw_led2 = false;
bool sw_led3 = false;
bool sw_led4  = false;

// Id da Unidade A na Firebase: "esp32-" + o MAC dela sem ":" (o mesmo MAC que se usava no ESP-NOW)
// Confirma no Serial Monitor da Unidade A (linha "🆔 esp32-...") ou na consola da Firebase.
#define DEVICE_A_ID "esp32-8857218B55C0"

#define PERIODO_LEITURA_MS 2000 // de quanto em quanto tempo lê a Firebase (como o ESP-NOW, 2 s)

// Estruturas
typedef struct struct_rx {
  float temperatura;
  float humidade;
  float gas;
  float luminosidade;
  bool alarmeAtivo;
  bool portaTrancada;
  bool led[4];     // estado dos LEDs na Firebase (o site também os pode mudar)
} struct_rx;

typedef struct struct_tx {
  int id; 
  bool estado; 
} struct_tx;

typedef struct horas {
  int hora; 
  int minuto; 
  bool sincronizado;
} horas;

// Queues
QueueHandle_t transmitDataQueue;
QueueHandle_t receiveDataQueue;

// Protótipos
void vFirebaseTask(void * pvParameters);
void vBrainTask(void * pvParameters);
void vTFTTask(void * pvParameters);
void vWiFiTask(void * pvParameters);

// SETUP
void setup() {
  Serial.begin(115200);

  // Queues 
  transmitDataQueue = xQueueCreate(10, sizeof(struct_tx));
  receiveDataQueue   = xQueueCreate(10, sizeof(struct_rx));

  // Tasks
  // (16384 de stack: a ligação segura SSL à Firebase precisa de mais memória que o ESP-NOW)
  xTaskCreatePinnedToCore(vFirebaseTask, "FirebaseTask", 16384, NULL, 3, NULL, 0);

  xTaskCreatePinnedToCore(vBrainTask,  "BrainTask",  4096, NULL, 2, NULL, 1);
  xTaskCreatePinnedToCore(vTFTTask,    "TFTTask",    4096, NULL, 1, NULL, 1);
}

void loop() {
  vTaskDelete(NULL);
}


// FUNÇÕES GRÁFICAS

void drawTopBar() {
  tft.fillRect(0, 0, SCREEN_WIDTH, 30, C_BAR_BG);
  tft.drawFastHLine(0, 30, SCREEN_WIDTH, C_WHITE);
  tft.setTextSize(2);
  tft.setTextColor(C_WHITE, C_BAR_BG);
  tft.setCursor(10, 8); tft.print("SMART HOME");
}

void drawSensorBox(int x, int y, String label, String value, String unit, uint16_t color) {
  tft.drawRoundRect(x, y, 70, 50, 5, color);
  
  tft.setTextSize(1);
  tft.setTextColor(C_WHITE, C_BG); 
  tft.setCursor(x + 5, y + 5);
  tft.print(label);
  
  tft.fillRect(x + 2, y + 18, 66, 20, C_BG); 
  tft.setTextSize(2);
  tft.setTextColor(color);
  tft.setCursor(x + 5, y + 20);
  tft.print(value);
  
  tft.setTextSize(1);
  tft.setCursor(x + 5, y + 38);
  tft.print(unit);
}

void drawToggleSwitch(int x, int y, String label, bool state) {
  uint16_t trackColor = state ? C_SWITCH_ON : C_SWITCH_OFF;
  
  tft.setTextSize(1);
  tft.setTextColor(C_WHITE, C_BG);
  int textX = x + (50 - (label.length() * 6)) / 2; 
  tft.setCursor(textX, y - 15);
  tft.print(label);

  tft.fillRoundRect(x, y, 50, 24, 12, trackColor);
  int thumbX = state ? (x + 50 - 12 - 2) : (x + 12 + 2);
  tft.fillCircle(thumbX, y + 12, 10, C_WHITE);
}

void drawStatusIndicator(int x, int y, String label, bool state, bool isAlarm) {
  uint16_t color; 
  if (isAlarm) {
    if (state) {
       color = 0xF800; 
    } else {
       color = C_SWITCH_ON; 
    }
  } else {
    color = state ? C_SWITCH_ON : 0xF800; 
  }
  String txt = isAlarm ? (state ? "ATIVO" : "OFF") : (state ? "TRANCADA" : "ABERTA");

  tft.drawRect(x, y, 150, 25, C_WHITE);
  tft.fillRect(x+1, y+1, 148, 23, C_BG); 

  tft.setTextSize(1);
  tft.setTextColor(C_WHITE);
  tft.setCursor(x + 5, y + 8); tft.print(label);

  tft.setTextColor(color);
  tft.setCursor(x + 70, y + 8); tft.print(txt);
}

// TAREFA TFT (GUI + TOUCH)

void vTFTTask( void * pvParameters ) {
  struct_tx comandos;
  struct_rx mostrarDados;
  horas dadosRelogio;

  // Inicializa SPI e Ecrã
  SPI.begin(TFT_SCLK, TFT_MISO, TFT_MOSI, TOUCH_CS);
  ts.begin(); 
  ts.setRotation(1); // Ajusta se necessário (1 ou 3)
  tft.init(240, 320);
  tft.setRotation(1);
  tft.invertDisplay(false);
  
  // SEM attachInterrupt! Usaremos polling.

  tft.fillScreen(C_BG);
  drawTopBar();

  // Desenha interface inicial
  drawSensorBox(5, 45,   "TEMP", "--", "C", C_YELLOW);
  drawSensorBox(85, 45,  "HUMID", "--", "%", C_CYAN);
  drawSensorBox(165, 45, "GAS", "--", "%", C_ORANGE);
  drawSensorBox(245, 45, "LUZ", "--", "%", C_WHITE);

  drawToggleSwitch(15, 130, "LED 1", sw_led1);
  drawToggleSwitch(95, 130, "LED 2", sw_led2);
  drawToggleSwitch(175, 130, "LED 3", sw_led3);
  drawToggleSwitch(255, 130, "LED 4", sw_led4);

  drawStatusIndicator(5, 200, "PORTA:", true, false);
  drawStatusIndicator(165, 200, "ALARME:", false, true);

  unsigned long lastTouchCheck = 0;
  unsigned long ultimoToque = 0; // hora do último toque num LED

  int ultimoMinutoDesenhado = -1;

  for(;;) {
    //ATUALIZAR DADOS
    if (xQueueReceive(receiveDataQueue, &mostrarDados, 0) == pdPASS) {
       // (a Unidade A envia o gás e a luz em %, por isso a unidade passou de ppm/lux para %)
       drawSensorBox(5, 45,   "TEMP", isnan(mostrarDados.temperatura) ? "--" : String(mostrarDados.temperatura, 1), "C", C_YELLOW);
       drawSensorBox(85, 45,  "HUMID", isnan(mostrarDados.humidade) ? "--" : String(mostrarDados.humidade, 0), "%", C_CYAN);
       drawSensorBox(165, 45, "GAS", isnan(mostrarDados.gas) ? "--" : String(mostrarDados.gas, 0), "%", C_ORANGE);
       drawSensorBox(245, 45, "LUZ", isnan(mostrarDados.luminosidade) ? "--" : String(mostrarDados.luminosidade, 0), "%", C_WHITE);
       
       drawStatusIndicator(5, 200, "PORTA:", mostrarDados.portaTrancada, false);
       drawStatusIndicator(165, 200, "ALARME:", mostrarDados.alarmeAtivo, true);

       // LEDs mudados no site (ou por uma regra): o interruptor do ecrã acompanha
       // (logo a seguir a um toque ignora-se, porque a leitura pode ser anterior ao toque)
       if (millis() - ultimoToque > 2500) {
         if (mostrarDados.led[0] != sw_led1) { sw_led1 = mostrarDados.led[0]; drawToggleSwitch(15, 130, "LED 1", sw_led1); }
         if (mostrarDados.led[1] != sw_led2) { sw_led2 = mostrarDados.led[1]; drawToggleSwitch(95, 130, "LED 2", sw_led2); }
         if (mostrarDados.led[2] != sw_led3) { sw_led3 = mostrarDados.led[2]; drawToggleSwitch(175, 130, "LED 3", sw_led3); }
         if (mostrarDados.led[3] != sw_led4) { sw_led4 = mostrarDados.led[3]; drawToggleSwitch(255, 130, "LED 4", sw_led4); }
       }
    }

  

    //LER TOUCH

    if (millis() - lastTouchCheck > 50) {
      if (ts.touched()) {
        TS_Point p = ts.getPoint();

        int x = map(p.x, 3800, 200, 0, SCREEN_WIDTH);
        int y = map(p.y, 200, 3800, 0, SCREEN_HEIGHT);

        bool comandoGerado = false;

        if (y > 90 && y < 110) {
           if (x > 5 && x < 80) { // LED 1
             sw_led1 = !sw_led1;
             drawToggleSwitch(15, 130, "LED 1", sw_led1);
             comandos.id = 1; comandos.estado = sw_led1;
             comandoGerado = true;
             printf("LED 1 toggled to %s\n", sw_led1 ? "ON" : "OFF");
           } 
           else if (x > 85 && x < 160) { // LED 2
             sw_led2 = !sw_led2;
             drawToggleSwitch(95, 130, "LED 2", sw_led2);
             comandos.id = 2; comandos.estado = sw_led2;
             comandoGerado = true;
             printf("LED 2 toggled to %s\n", sw_led2 ? "ON" : "OFF");
           }
           else if (x > 165 && x < 240) { // LED 3
             sw_led3 = !sw_led3;
             drawToggleSwitch(175, 130, "LED 3", sw_led3);
             comandos.id = 3; comandos.estado = sw_led3;
             comandoGerado = true;
             printf("LED 3 toggled to %s\n", sw_led3 ? "ON" : "OFF");
           }
           else if (x > 245 && x < 320) { // LED 4
             sw_led4 = !sw_led4;
             drawToggleSwitch(255, 130, "LED 4", sw_led4);
             comandos.id = 4; comandos.estado = sw_led4;
             comandoGerado = true;
             printf("LED 4 toggled to %s\n", sw_led4 ? "ON" : "OFF");
           }
        }

        

        if (comandoGerado) {
           xQueueSend(transmitDataQueue, &comandos, 0);
           ultimoToque = millis();
           // Debounce simples: espera 250ms antes de aceitar novo toque
           printf("Comandos: id=%d, estado=%s\n", comandos.id, comandos.estado ? "ON" : "OFF");
           vTaskDelay(250 / portTICK_PERIOD_MS);
        }
      }
      lastTouchCheck = millis();
    }

    
    vTaskDelay(10 / portTICK_PERIOD_MS);
  }
}


// TAREFAS DE COMUNICAÇÃO E LÓGICA


// (A vFirebaseTask, que substitui a vEspnowTask e o DataReceived, está no fim do ficheiro)



void vBrainTask( void * pvParameters ) {
  struct_rx dadosRecebidos;
  struct_tx comandoTX;


  for(;;) {
    if (xQueueReceive(receiveDataQueue, &dadosRecebidos, 0) == pdPASS) {
      xQueueSend(receiveDataQueue, &dadosRecebidos, 0); 
    }
    if (xQueueReceive(transmitDataQueue, &comandoTX, 0) == pdPASS) {
      xQueueSend(transmitDataQueue, &comandoTX, 0);
    }

    vTaskDelay(20 / portTICK_PERIOD_MS);
  }
}


// ============================================================
// TAREFA FIREBASE (substitui a vEspnowTask e o DataReceived)
// ============================================================
// Lê:     houses/<uid>/devices/<DEVICE_A_ID>   (o que a Unidade A escreve)
// Escreve: houses/<uid>/devices/<DEVICE_A_ID>/actuators/ledN/state
//          (igual ao site; a Unidade A ouve este sítio e liga o LED)

// --- Objetos da biblioteca (como nos exemplos oficiais) ---
WiFiClientSecure ssl_client;
using AsyncClient = AsyncClientClass;
AsyncClient aClient(ssl_client);
UserAuth user_auth(API_KEY, USER_EMAIL, USER_PASSWORD, 3000);
FirebaseApp app;
RealtimeDatabase Database;

// Mostra as etapas do login e os erros da biblioteca no Serial
void resultadoFirebase(AsyncResult &r) {
  if (r.isEvent())
    Serial.printf("🔐 [FIREBASE] etapa: %s (%d)\n", r.appEvent().message().c_str(), r.appEvent().code());
  if (r.isDebug())
    Serial.printf("🐞 [FIREBASE] %s\n", r.debug().c_str());
  if (r.isError())
    Serial.printf("❌ [FIREBASE] %s (%d)\n", r.error().message().c_str(), r.error().code());
}

// Hora atual em ISO 8601 (para o "updatedAt", como o site)
String agoraISO() {
  time_t t = time(nullptr);
  if (t < 1700000000) return ""; // ainda sem hora do NTP
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", gmtime(&t));
  return String(buf);
}

void vFirebaseTask( void * pvParameters ) {
  // 1) Wi-Fi (antes: WiFi.mode + esp_now_init)
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("📶 [WIFI] A ligar a \"%s\"...\n", WIFI_SSID);
  while (WiFi.status() != WL_CONNECTED) vTaskDelay(300 / portTICK_PERIOD_MS);
  Serial.printf("📶 [WIFI] Ligado: %s\n", WiFi.localIP().toString().c_str());

    // Teste: o hotspot tem internet? (DNS do servidor de login da Firebase)
  IPAddress ipTeste;
  if (WiFi.hostByName("identitytoolkit.googleapis.com", ipTeste))
    Serial.printf("🌐 [NET] DNS OK: %s\n", ipTeste.toString().c_str());
  else
    Serial.println("❌ [NET] DNS falhou: o hotspot não tem internet?");

  // 2) Hora certa (NTP)
  configTime(0, 0, "pool.ntp.org", "time.google.com");

  // 3) Login com a conta da casa (a mesma do site e da Unidade A)
  ssl_client.setInsecure();
  initializeApp(aClient, app, getAuth(user_auth), resultadoFirebase, "auth");
  app.getApp<RealtimeDatabase>(Database);
  Database.url(DATABASE_URL);
  Serial.println("🔐 [FIREBASE] A fazer login...");

  String devicePath = "";
  unsigned long ultimaLeitura = 0;
  struct_tx cmdToSend;
  struct_rx pacoterecebido;

  for(;;) {
    app.loop(); // mantém o login

    if (app.ready()) {
      if (devicePath == "") {
        devicePath = "/houses/" + app.getUid() + "/devices/" + DEVICE_A_ID;
        Serial.println("🔐 [FIREBASE] Login OK. A ler: " + devicePath);
      }

      // --- ENVIO (antes: esp_now_send) ---
      // Toque num LED -> escreve o estado na Firebase, como o botão do site
      while (xQueueReceive(transmitDataQueue, &cmdToSend, 0) == pdPASS) {
        String caminho = devicePath + "/actuators/led" + String(cmdToSend.id);
        String json = String("{\"state\":") + (cmdToSend.estado ? "true" : "false");
        String t = agoraISO();
        if (t.length()) json += ",\"updatedAt\":\"" + t + "\"";
        json += "}";
        bool ok = Database.update(aClient, caminho, object_t(json));
        Serial.printf(ok ? "📤 [FIREBASE] LED %d -> %s\n" : "❌ [FIREBASE] Falha ao enviar LED %d -> %s\n",
                      cmdToSend.id, cmdToSend.estado ? "ON" : "OFF");
      }

      // --- RECEÇÃO (antes: DataReceived do ESP-NOW) ---
      // De 2 em 2 s lê tudo o que a Unidade A tem na Firebase
      if (millis() - ultimaLeitura >= PERIODO_LEITURA_MS) {
        ultimaLeitura = millis();
        String resposta = Database.get<String>(aClient, devicePath);

        if (aClient.lastError().code() != 0) {
          Serial.printf("❌ [FIREBASE] Falha na leitura: %s\n", aClient.lastError().message().c_str());
        } else {
          JsonDocument doc;
          if (deserializeJson(doc, resposta) || doc.isNull()) {
            Serial.println("⚠️ [FIREBASE] A Unidade A ainda não está na Firebase (confirma o DEVICE_A_ID)");
          } else {
            // "| NAN" / "| false" = valor por defeito se o campo não existir
            pacoterecebido.temperatura  = doc["sensors"]["temp"]["value"] | NAN;
            pacoterecebido.humidade     = doc["sensors"]["hum"]["value"]  | NAN;
            pacoterecebido.gas          = doc["sensors"]["gas"]["value"]  | NAN;
            pacoterecebido.luminosidade = doc["sensors"]["ldr"]["value"]  | NAN;
            pacoterecebido.portaTrancada = doc["actuators"]["porta"]["state"]  | true;
            pacoterecebido.alarmeAtivo   = doc["actuators"]["alarme"]["state"] | false;
            pacoterecebido.led[0] = doc["actuators"]["led1"]["state"] | false;
            pacoterecebido.led[1] = doc["actuators"]["led2"]["state"] | false;
            pacoterecebido.led[2] = doc["actuators"]["led3"]["state"] | false;
            pacoterecebido.led[3] = doc["actuators"]["led4"]["state"] | false;

            Serial.printf("📥 [FIREBASE] T=%.1f H=%.0f Gas=%.0f%% Luz=%.0f%% | Porta=%s Alarme=%s | LEDs %d%d%d%d\n",
                          pacoterecebido.temperatura, pacoterecebido.humidade, pacoterecebido.gas, pacoterecebido.luminosidade,
                          pacoterecebido.portaTrancada ? "trancada" : "aberta", pacoterecebido.alarmeAtivo ? "ativo" : "off",
                          pacoterecebido.led[0], pacoterecebido.led[1], pacoterecebido.led[2], pacoterecebido.led[3]);

            xQueueSend(receiveDataQueue, &pacoterecebido, 0); // para o ecrã (vTFTTask)
          }
        }
      }
    }
    vTaskDelay(10 / portTICK_PERIOD_MS);
  }
}
