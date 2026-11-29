/** All money is integer pesewas. ₵1 = 100p. Never floats. */
export const toCedis = (pesewas) => (pesewas || 0) / 100;

export function formatCedis(pesewas, { decimals = 'auto' } = {}) {
  const value = toCedis(pesewas);
  const showDecimals = decimals === 'auto' ? !Number.isInteger(value) : decimals;
  return `₵${value.toLocaleString('en-GH', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  })}`;
}

export const addMonths = (fromMs, months) => {
  const d = new Date(fromMs);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0); // clamp Jan 31 + 1mo → Feb 28/29
  return d.getTime();
};

export const addDays = (fromMs, days) => fromMs + days * 86_400_000;
