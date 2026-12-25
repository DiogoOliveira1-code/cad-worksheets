// Fundo animado do ecrã de login (Vanta.js, efeito NET). As cores acompanham o tema claro/escuro.
// Só existe no login: dentro do site tirava atenção aos dados e gastava GPU sem parar.
// Precisa de WebGL: se o browser não o suportar, fica a cor de fundo do CSS.
const COLORS = {
  dark:  { backgroundColor: 0x15191f, color: 0x3f4bff },
  light: { backgroundColor: 0xe9ecf1, color: 0x3f4bff }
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

export function stopBackground() {
  effect?.destroy();
  effect = null;
}

// Quando o tema muda (utils/theme.js), muda só as cores, sem recriar o efeito
$(document).on("themechange", (event, theme) => effect?.setOptions(COLORS[theme]));
