// How tenant amounts are rounded, picked in the app's settings:
// "up" to the next whole rupee, "nearest" whole rupee, or "none" (to the paisa).
export const ROUNDING_MODES = ["up", "nearest", "none"];

// Rounds to paise first so float noise (e.g. 12.0000001) doesn't bump an
// exact amount up a rupee.
export const roundAmount = (amount, rounding = "up") => {
  const paise = Math.round(amount * 100);
  if (rounding === "none") return paise / 100;
  if (rounding === "nearest") return Math.round(paise / 100);
  return Math.ceil(paise / 100);
};

// Splits a main meter bill across sub meters in proportion to units used.
// "up": each share rounds up to a whole rupee, so the shares may add up to
// slightly more than the bill (at most ₹1 per sub meter).
// "nearest" / "none": shares add up to the bill (to the rupee / paisa); the
// leftover from rounding goes to the sub meter with the highest consumption.
export function splitBill(totalAmount, entries, rounding = "up") {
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
  const exact = rows.map((r) => (r.consumption * totalPaise) / unitsTotal / 100);
  const shares = exact.map((amount) => roundAmount(amount, rounding));
  if (rounding !== "up") {
    const target = roundAmount(totalAmount, rounding);
    const leftover = target - shares.reduce((sum, a) => sum + a, 0);
    if (Math.abs(leftover) > 0.001) {
      const largest = rows.reduce((best, r, i) => (r.consumption > rows[best].consumption ? i : best), 0);
      shares[largest] = roundAmount(shares[largest] + leftover, "none");
    }
  }

  return {
    effective_rate: Math.round((totalAmount / unitsTotal) * 10000) / 10000,
    submeter_units_total: unitsTotal,
    rows: rows.map((r, i) => ({ ...r, final_amount: shares[i] })),
  };
}
