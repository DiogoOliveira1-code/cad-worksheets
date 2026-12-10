// Login com Firebase Authentication (email + password).
// As contas são criadas só na consola Firebase: Authentication -> Users -> Add user.
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { app } from "./firebase-app.js";

const auth = getAuth(app);

/** Entra com email e password. Dá erro se estiverem errados. */
export function login(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

/** Termina a sessão. */
export function logout() {
  return signOut(auth);
}

/**
 * Chama o callback sempre que a sessão muda: com o utilizador quando entra
 * (ou quando a página abre e já havia sessão) e com null quando sai.
 */
export function onAuthChange(callback) {
  return onAuthStateChanged(auth, callback);
}

/** Id da conta com sessão iniciada (é também o id da casa), ou null. */
export function currentUid() {
  return auth.currentUser?.uid ?? null;
}

/** Traduz os códigos de erro do Firebase para mensagens em português. */
export function authErrorMessage(error) {
  const messages = {
    "auth/invalid-credential": "Email ou password errados.",
    "auth/invalid-email": "O email não é válido.",
    "auth/missing-password": "Escreva a password.",
    "auth/too-many-requests": "Demasiadas tentativas. Espere um pouco e tente outra vez.",
    "auth/network-request-failed": "Sem ligação à internet."
  };
  return messages[error.code] ?? "Não foi possível entrar. Tente outra vez.";
}
