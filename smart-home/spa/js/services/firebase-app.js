// Ligação única ao projeto Firebase, partilhada pela base de dados (firebase.js)
// e pelo login (auth.js). O Firebase só deixa criar esta ligação uma vez.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { firebaseConfig } from "../config/firebase-config.js";

export const app = initializeApp(firebaseConfig);
