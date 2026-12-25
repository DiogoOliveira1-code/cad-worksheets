// Pergunta de confirmação com o aspeto do site (substitui o confirm() do browser).
import { escapeHtml } from "./format.js";

/** Devolve uma Promise: true se carregar no botão de confirmar, false se cancelar ou fechar. */
export function confirmDialog({ title, text, action }) {
  const $modal = $(`
    <div class="modal fade" tabindex="-1" aria-label="${escapeHtml(title)}">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-body">
            <h2 class="modal-title mb-2">${escapeHtml(title)}</h2>
            <p class="text-body-secondary mb-0">${escapeHtml(text)}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-quiet" data-bs-dismiss="modal">Cancelar</button>
            <button type="button" class="btn btn-danger js-confirm">${escapeHtml(action)}</button>
          </div>
        </div>
      </div>
    </div>`).appendTo("body");

  return new Promise((resolve) => {
    const modal = new bootstrap.Modal($modal[0]);
    let answer = false;
    $modal.find(".js-confirm").on("click", () => { answer = true; modal.hide(); });
    $modal.on("hidden.bs.modal", () => { modal.dispose(); $modal.remove(); resolve(answer); });
    modal.show();
  });
}
