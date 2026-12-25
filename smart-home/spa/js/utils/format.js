// Funções pequenas de formatação usadas por vários componentes.

/** Número com vírgula e uma casa decimal, com unidade: 20.13 -> "20,1 °C". */
export function formatValue(value, unit = "") {
  if (value === null || value === undefined || value === "") return "—";
  const text = typeof value === "number" ? value.toLocaleString("pt-PT", { maximumFractionDigits: 1 }) : `${value}`;
  return unit ? `${text} ${unit}` : text;
}

/** Hora sem segundos: "17:16". */
export function formatTime(iso) {
  const d = new Date(iso ?? NaN);
  return isNaN(d) ? "—" : d.toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
}

/** Há quanto tempo: "agora", "há 4 min", "há 2 h", "há 3 dias" ou a data. */
export function timeAgo(iso) {
  const d = new Date(iso ?? NaN);
  if (isNaN(d)) return "";
  const minutes = Math.floor((Date.now() - d) / 60000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  if (minutes < 24 * 60) return `há ${Math.floor(minutes / 60)} h`;
  if (minutes < 7 * 24 * 60) return `há ${plural(Math.floor(minutes / 1440), "dia", "dias")}`;
  return d.toLocaleDateString("pt-PT");
}

/** Nome sem o modelo do componente: "DHT22 · Temperatura" -> "Temperatura", "Fechadura (relé)" -> "Fechadura". */
export function shortName(name) {
  return String(name ?? "").split(" · ").pop().replace(/\s*\(relé\)$/i, "");
}

/** plural(2, "luz", "luzes") -> "2 luzes" */
export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Gera um id legível a partir de um nome: "Quarto Principal" -> "quarto_principal" */
export function slugify(text) {
  return text
    .toString()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * "Assinatura" da estrutura das divisões (ids e nomes, sem valores).
 * Serve para só redesenhar formulários quando se adiciona/remove algo,
 * e não a cada nova leitura de sensor.
 */
export function zonesSignature(zones) {
  return JSON.stringify(Object.entries(zones ?? {}).map(([id, z]) => [
    id, z.name,
    Object.entries(z.sensors ?? {}).map(([sid, s]) => [sid, s.name]),
    Object.entries(z.actuators ?? {}).map(([aid, a]) => [aid, a.name])
  ]));
}

/** Evita injeção de HTML em textos escritos pelo utilizador. */
export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Mostra um toast Bootstrap. */
export function toast(message, type = "success") {
  const $t = $(`
    <div class="toast align-items-center toast-${type}" role="status">
      <div class="d-flex">
        <div class="toast-body">${escapeHtml(message)}</div>
        <button type="button" class="btn-close me-2 m-auto" data-bs-dismiss="toast" aria-label="Fechar"></button>
      </div>
    </div>`);
  $("#toast-area").append($t);
  const t = new bootstrap.Toast($t[0], { delay: 3000 });
  $t.on("hidden.bs.toast", () => $t.remove());
  t.show();
}
