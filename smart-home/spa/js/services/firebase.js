// Camada de acesso à Firebase. As views só falam com a BD através destas funções.
import {
  getDatabase, ref, onValue, set, update, push, remove, query, limitToLast
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js";
import { app } from "./firebase-app.js";
import {currentUid} from "./auth.js";

const db = getDatabase(app);

function houseRef(path) {
  const uid = currentUid();
  if (!uid) throw new Error("Sem sessão iniciada: não há casa para ler ou escrever.");
  return ref(db, `houses/${uid}/${path}`);
}

/** Ouve um caminho em tempo real (requisito g). Devolve a função para cancelar. */
export function listen(path, callback) {
  return onValue(houseRef(path), (snapshot) => callback(snapshot.val() ?? null));
}

/** Ouve os últimos N filhos de um caminho (ex.: alertas). */
export function listenLast(path, n, callback) {
  return onValue(query(houseRef(path), limitToLast(n)), (snapshot) => callback(snapshot.val() ?? {}));
}

/** Substitui o valor num caminho. */
export function write(path, value) {
  return set(houseRef(path), value);
}

/** Atualiza só alguns campos. */
export function patch(path, fields) {
  return update(houseRef(path), fields);
}

/** Adiciona um filho com id automático. Devolve o id. */
export async function add(path, value) {
  const newRef = push(houseRef(path));
  await set(newRef, value);
  return newRef.key;
}

/** Apaga um caminho. */
export function removePath(path) {
  return remove(houseRef(path));
}
