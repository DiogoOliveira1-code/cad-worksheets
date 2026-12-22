// Modo claro / escuro.
// O Bootstrap 5.3 muda as cores todas com o atributo data-bs-theme no <html>.
// A escolha fica guardada no localStorage, para a próxima visita abrir no mesmo tema.
const STORAGE_KEY = "theme";

/** Tema do sistema operativo (usado só na primeira visita). */
function systemTheme() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Tema atual: o que o utilizador escolheu ou, se ainda não escolheu, o do sistema. */
export function getTheme() {
  return localStorage.getItem(STORAGE_KEY) ?? systemTheme();
}

/** Aplica o tema à página e mostra no botão o ícone do tema para onde se pode mudar. */
function applyTheme(theme) {
  const dark = theme === "dark";
  $("html").attr("data-bs-theme", theme);
  $("#theme-toggle")
    .attr("title", dark ? "Mudar para modo claro" : "Mudar para modo escuro")
    .find("i").attr("class", `fa-solid ${dark ? "fa-sun" : "fa-moon"}`);

  // Avisa quem precisar (ex.: o fundo animado em utils/background.js)
  $(document).trigger("themechange", [theme]);
}

export function initTheme() {
  applyTheme(getTheme());

  $("#theme-toggle").on("click", () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    localStorage.setItem(STORAGE_KEY, next);
    applyTheme(next);
  });
}