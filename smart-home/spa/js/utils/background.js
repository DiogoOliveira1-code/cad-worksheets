// Fundo animado (Vanta.js, efeito NET). As cores acompanham o tema claro/escuro.
// Precisa de WebGL: se o browser não o suportar, o site continua com a cor de fundo do CSS.
const COLORS = {
  dark:  { backgroundColor: 0x000000, color: 0x3f4bff },
  light: { backgroundColor: 0xaeaeae, color: 0x3f4bff }
};

let effect = null;

function currentTheme() {
  return document.documentElement.getAttribute("data-bs-theme") === "light" ? "light" : "dark";
}

export function initBackground() {
  try {
    effect = VANTA.NET({
      el: "#bg",
      mouseControls: true,
      touchControls: true,
      gyroControls: false,
      minHeight: 200.00,
      minWidth: 200.00,
      scale: 1.00,
      scaleMobile: 1.00,
      points: 18.00,
      maxDistance: 19.00,
      spacing: 10.00,
      ...COLORS[currentTheme()]   // cores do tema atual
    });
  } catch (error) {
    console.warn("Fundo animado desligado: este browser não conseguiu usar WebGL.", error);
    return;
  }

  // Quando o tema muda (utils/theme.js), muda só as cores, sem recriar o efeito
  $(document).on("themechange", (event, theme) => effect.setOptions(COLORS[theme]));
}