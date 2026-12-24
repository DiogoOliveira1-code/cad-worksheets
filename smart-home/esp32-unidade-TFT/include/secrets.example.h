// Copia este ficheiro para "secrets.h" (mesma pasta) e preenche os valores.
// O secrets.h NÃO vai para o Git (está no .gitignore): tem passwords.
// (Pode ser igual ao secrets.h da Unidade A.)
#ifndef SECRETS_H
#define SECRETS_H

// Rede Wi-Fi (2,4 GHz: o ESP32 não liga a redes de 5 GHz)
#define WIFI_SSID       "NOME_DA_REDE"
#define WIFI_PASSWORD   "PASSWORD_DA_REDE"

// Firebase (consola -> Project settings -> General -> Web API Key)
#define API_KEY         "AIzaSyCX7Mpql00hzGw0eiEqmzlmIQ6zfcFNF1w"
#define DATABASE_URL    "https://projetodam-4d090-default-rtdb.europe-west1.firebasedatabase.app"

// Conta da casa (a mesma do login do site e da Unidade A)
#define USER_EMAIL      "admin@gmail.com"
#define USER_PASSWORD   "PASSWORD_DA_CONTA"

#endif
