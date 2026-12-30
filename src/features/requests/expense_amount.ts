/** Group the integer part without rounding or losing a decimal being typed. */
export function formatExpenseAmountInput(value: string) {
  const raw = value.replace(/,/g, '');
  if (!/^\d*(?:\.\d*)?$/.test(raw)) return raw;
  const [integer, fraction] = raw.split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function formatExpenseAmount(value: number) {
  return Number.isFinite(value) ? value.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
}
