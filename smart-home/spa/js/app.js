// Ponto de entrada da SPA.
import { startRouter } from "./router.js";
import { initDashboard } from "./views/dashboard.js";
import { initRules } from "./views/rules.js";
import { initDevices } from "./views/devices.js";
import { initLogin } from "./views/login.js";
import { onAuthChange } from "./services/auth.js";

let appStarted = false; // os 3 ecrãs só arrancam uma vez

$(function () {
  // Sempre, logo ao abrir: o formulário de login e o botão Sair têm de funcionar
  initLogin();

  // O Firebase avisa quando a sessão muda (e logo ao abrir, se já havia sessão)
  onAuthChange((user) => {
    if (user) {
      $("body").addClass("logged-in");      // o CSS mostra o site
      $("#user-email").text(user.email);    // email na navbar

      if (!appStarted) {                    // só na primeira entrada
        startRouter();
        initDashboard();
        initRules();
        initDevices();
        appStarted = true;
      }
    } else {
      // Se o site já tinha arrancado, alguém acabou de sair:
      // recarrega a página para os ecrãs deixarem de ouvir a casa antiga
      if (appStarted) {
        location.reload();
        return;
      }
      $("body").removeClass("logged-in");   // o CSS mostra o login
      $("#user-email").text("");            // limpa o email
    }
  });
});

VANTA.NET({
  el: "#bg",
  mouseControls: true,
  touchControls: true,
  gyroControls: false,
  minHeight: 200.00,
  minWidth: 200.00,
  scale: 1.00,
  scaleMobile: 1.00,
  color: 0x3f4bff,
  backgroundColor: 0x0,
  points: 18.00,
  maxDistance: 19.00,
  spacing: 10.00
})