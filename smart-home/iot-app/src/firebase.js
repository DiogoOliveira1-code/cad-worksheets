// Inicialização da Firebase com o Admin SDK (igual às fichas 6-8).
const fs = require("fs");
const admin = require("firebase-admin");
const config = require("./config");

if (!config.HOUSE_ID || config.HOUSE_ID.startsWith("COLA_AQUI")) {
  throw new Error("Falta o HOUSE_ID em src/config.js (User UID da conta da casa).");
}

// Para com uma mensagem clara se faltar a chave (não vai para o Git, cada PC tem de a ter)
if (!fs.existsSync(config.serviceAccountPath)) {
  console.error(`Falta a chave da Firebase: ${config.serviceAccountPath}`);
  console.error("Consola Firebase -> Project settings -> Service accounts -> Generate new private key.");
  process.exit(1);
}

const serviceAccount = require(config.serviceAccountPath);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: config.databaseURL
});

const db = admin.database();
const HOUSE_PATH = `houses/${config.HOUSE_ID}`;

module.exports = {
  db,
  // Tudo fica DENTRO da casa: ref("zones/sala") -> houses/<uid>/zones/sala ; ref() -> houses/<uid>
  ref: (path) => db.ref(path ? `${HOUSE_PATH}/${path}` : HOUSE_PATH),
  now: () => new Date().toISOString()
};
