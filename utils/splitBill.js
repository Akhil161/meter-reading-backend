// Splits a main meter bill across sub meters in proportion to units used.
// Works in paise so shares always add up to the exact bill amount; the
// leftover rounding paise go to the sub meter with the highest consumption.
export function splitBill(totalAmount, entries) {
  if (typeof totalAmount !== "number" || isNaN(totalAmount) || totalAmount <= 0) {
    throw new Error("Bill amount must be a positive number");
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("Add at least one sub meter reading");
  }

  const rows = entries.map((entry) => {
    const { old_reading, new_reading } = entry;
    if ([old_reading, new_reading].some((v) => typeof v !== "number" || isNaN(v))) {
      throw new Error("Readings must be numbers");
    }
    if (new_reading < old_reading) {
      throw new Error("New reading must be greater than old reading");
    }
    return { ...entry, consumption: Math.round((new_reading - old_reading) * 100) / 100 };
  });

  const unitsTotal = Math.round(rows.reduce((sum, r) => sum + r.consumption, 0) * 100) / 100;
  if (unitsTotal <= 0) {
    throw new Error("Sub meters used 0 units, nothing to split");
  }

  const totalPaise = Math.round(totalAmount * 100);
  const sharesPaise = rows.map((r) => Math.round((r.consumption * totalPaise) / unitsTotal));
  const leftover = totalPaise - sharesPaise.reduce((sum, p) => sum + p, 0);
  if (leftover !== 0) {
    const largest = rows.reduce((best, r, i) => (r.consumption > rows[best].consumption ? i : best), 0);
    sharesPaise[largest] += leftover;
  }

  return {
    effective_rate: Math.round((totalAmount / unitsTotal) * 10000) / 10000,
    submeter_units_total: unitsTotal,
    rows: rows.map((r, i) => ({ ...r, final_amount: sharesPaise[i] / 100 })),
  };
}
