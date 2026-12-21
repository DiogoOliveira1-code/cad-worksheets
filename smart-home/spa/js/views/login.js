// Ecrã de login: envia o formulário e trata do botão Sair.
import { login, logout } from "../services/auth.js";

export function initLogin() {
  $("#login-form").on("submit", async function (e) {
    e.preventDefault(); // impede o browser de recarregar a página

    const email = $("#login-email").val().trim();
    const password = $("#login-password").val();
    const $button = $(this).find("button[type=submit]");

    $("#login-error").addClass("d-none");  // esconde o erro de uma tentativa anterior
    $button.prop("disabled", true);        // evita cliques repetidos enquanto espera

    try {
      await login(email, password);
      $("#login-email").val("");
      $("#login-password").val("");
    } catch (error) {
      // Mensagem sempre igual: não revela se o problema é o email ou a password
      $("#login-error").text("Não foi possível entrar. Verifique os dados e tente outra vez.").removeClass("d-none");
      $("#login-password").val(""); // limpa só a password; o email fica
      $("#login-password").trigger("focus");
    } finally {
      $button.prop("disabled", false);
    }
  });

  $("#logout-btn").on("click", () => logout());
}