// Ponto de entrada da SPA.
import { startRouter } from "./router.js";
import { initDashboard } from "./views/dashboard.js";
import { initRules } from "./views/rules.js";
import { initDevices } from "./views/devices.js";
import { initLogin } from "./views/login.js";
import { onAuthChange } from "./services/auth.js";
import { initTheme } from "./utils/theme.js";
import { startBackground, stopBackground } from "./utils/background.js";

let appStarted = false; // os 3 ecrãs só arrancam uma vez

$(function () {
  // Sempre, logo ao abrir: o botão do tema, o formulário de login e o botão Sair têm de funcionar
  initTheme();
  initLogin();

  // O Firebase avisa quando a sessão muda (e logo ao abrir, se já havia sessão)
  onAuthChange((user) => {
    $("body").removeClass("auth-pending");  // já se sabe se há sessão

    if (user) {
      stopBackground();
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
      startBackground();                    // fundo animado só no login
    }
  });
});