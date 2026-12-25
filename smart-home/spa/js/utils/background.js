// Fundo animado de todos os ecrãs (Vanta.js, efeito NET). As cores acompanham o tema claro/escuro.
// O azul é suave de propósito: há títulos escritos por cima e têm de se ler bem.
// Precisa de WebGL: se o browser não o suportar, fica a cor de fundo do CSS.
const COLORS = {
  dark:  { backgroundColor: 0x15191f, color: 0x3f4bff },
  light: { backgroundColor: 0xf4f6f8, color: 0x8f98ff }
};

let effect = null;

const currentTheme = () => (document.documentElement.getAttribute("data-bs-theme") === "light" ? "light" : "dark");

export function startBackground() {
  if (effect || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  try {
    effect = VANTA.NET({
      el: "#bg",
      mouseControls: true,
      touchControls: true,
      gyroControls: false,
      points: 11,
      maxDistance: 21,
      spacing: 18,
      ...COLORS[currentTheme()]
    });
  } catch (error) {
    console.warn("Fundo animado desligado: este browser não conseguiu usar WebGL.", error);
  }
}

// Quando o tema muda (utils/theme.js), muda só as cores, sem recriar o efeito
$(document).on("themechange", (event, theme) => effect?.setOptions(COLORS[theme]));
