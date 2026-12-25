// Um indicador da linha de resumo do Painel (interior, exterior, luzes, consumo).
// "detail" e "action" já vêm em HTML seguro (feito em views/dashboard.js).
export function summaryItem({ label, icon, value, detail = "", action = "" }) {
  return `
    <div class="summary-item">
      <div class="summary-label"><i class="fa-solid ${icon} fa-fw"></i>${label}</div>
      <div class="summary-value">${value}</div>
      <div class="summary-detail">${detail}</div>
      ${action}
    </div>`;
}
