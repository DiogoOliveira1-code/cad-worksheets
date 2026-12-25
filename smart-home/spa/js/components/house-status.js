// Faixa do topo do Painel: diz numa frase como está a casa e deixa agir logo ali.
// A cor da faixa é a informação: verde protegida, amarelo aberta, vermelho intrusão.
import { shortName, timeAgo, escapeHtml } from "../utils/format.js";
import { stateLabel } from "./actuator-item.js";

function control(e, verb) {
  return `
    <div class="status-fact">
      <dt>${escapeHtml(shortName(e.name))}</dt>
      <dd>${stateLabel(e)}</dd>
      <button type="button" class="btn btn-sm btn-band js-set-actuator" data-path="${e.path}" data-state="${!e.state}">${verb}</button>
    </div>`;
}

function fact(label, value) {
  return `<div class="status-fact"><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`;
}

/**
 * @param s          estado de segurança (utils/house-state.js)
 * @param intrusion  último alerta de perigo recente, para não passar despercebido depois de o movimento parar
 */
export function houseStatus(s, intrusion) {
  const facts = [
    ...s.locks.map((e) => control(e, e.state ? "Destrancar" : "Trancar")),
    ...s.alarms.map((e) => control(e, e.state ? "Desarmar" : "Armar"))
  ];
  if (s.contacts.length) facts.push(fact("Portas e janelas", s.open.length ? `${s.open.length} de ${s.contacts.length} abertas` : "Fechadas"));
  if (s.movement.length) facts.push(fact("Movimento", s.moving.length ? s.moving.map((e) => shortName(e.name)).join(", ") : "Nenhum"));

  return `
    <div class="container-xl house-status-inner">
      <div role="status">
        <h1>${s.title}</h1>
        <p>${escapeHtml(s.text)}</p>
        ${intrusion && s.level !== "danger" ? `<p><a href="#regras">${escapeHtml(intrusion.message)}, ${timeAgo(intrusion.createdAt)}</a></p>` : ""}
      </div>
      ${facts.length ? `<dl class="status-facts">${facts.join("")}</dl>` : ""}
    </div>`;
}
