// Regra do desconto em serviços: o Valor Total (faturamento) é líquido,
// ou seja, quantidade × valor unitário − desconto (nunca negativo).

const r2 = (v) => Math.round(v * 100) / 100;

export function calcTotalLiquido(qtd, valorUnitario, desconto) {
  const q = parseInt(qtd) || 1;
  const u = parseFloat(valorUnitario) || 0;
  const d = parseFloat(desconto) || 0;
  return Math.max(0, r2(q * u - d));
}

// Diz se um serviço já gravado ainda está com o total bruto (desconto não abatido).
//  - 'aplicar': total = qtd × unitário, mas tem desconto → precisa abater;
//  - 'ok': sem desconto ou o total já é o líquido;
//  - 'manual': o total não bate com nenhum dos dois (foi digitado à mão) → não mexer.
export function situacaoDesconto(s) {
  const desc = parseFloat(s.desconto) || 0;
  const total = parseFloat(s.valorTotal) || 0;
  if (desc <= 0) return { status: 'ok' };
  const unit = parseFloat(s.valorUnitario) || 0;
  const bruto = r2((parseInt(s.qtd) || 1) * unit);
  const liquido = calcTotalLiquido(s.qtd, unit, desc);
  if (Math.abs(total - liquido) < 0.01) return { status: 'ok' };
  if (unit > 0 && Math.abs(total - bruto) < 0.01) return { status: 'aplicar', de: total, para: liquido };
  return { status: 'manual' };
}
