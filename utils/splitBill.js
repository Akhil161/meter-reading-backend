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
//
// settled: tenants who left during this bill period and already paid, as
// { name, units, amount }. They get no new reading. What they paid comes off the
// bill first. gap decides who covers the difference between what they paid and
// their fair share at the bill rate: "tenants" (the remaining tenants) or "owner".
export function splitBill(totalAmount, entries, rounding = "up", settled = [], gap = "tenants") {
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

  const settledRows = (settled || []).map((s) => {
    const name = `${s.name || ""}`.trim();
    if (!name) throw new Error("Enter a name for every settled tenant");
    if (typeof s.units !== "number" || isNaN(s.units) || s.units < 0) {
      throw new Error(`Enter the units used by ${name}`);
    }
    if (typeof s.amount !== "number" || isNaN(s.amount) || s.amount < 0) {
      throw new Error(`Enter the amount received from ${name}`);
    }
    return { name, units: Math.round(s.units * 100) / 100, amount: Math.round(s.amount * 100) / 100 };
  });
  const settledUnits = settledRows.reduce((sum, s) => sum + s.units, 0);
  const settledPaid = settledRows.reduce((sum, s) => sum + s.amount, 0);
  const allUnits = unitsTotal + settledUnits;

  // bill rate across everyone who used power this period
  const rate = totalAmount / allUnits;
  const settledFair = rate * settledUnits;
  // what the remaining tenants have to cover between them
  const pool = gap === "owner" ? rate * unitsTotal : totalAmount - settledPaid;
  if (pool <= 0) {
    throw new Error("Amount already received covers the whole bill, nothing left to split");
  }

  const exact = rows.map((r) => (r.consumption * pool) / unitsTotal);
  const shares = exact.map((amount) => roundAmount(amount, rounding));
  if (rounding !== "up") {
    const target = roundAmount(pool, rounding);
    const leftover = target - shares.reduce((sum, a) => sum + a, 0);
    if (Math.abs(leftover) > 0.001) {
      const largest = rows.reduce((best, r, i) => (r.consumption > rows[best].consumption ? i : best), 0);
      shares[largest] = roundAmount(shares[largest] + leftover, "none");
    }
  }

  const round2 = (n) => Math.round(n * 100) / 100;
  return {
    effective_rate: Math.round(rate * 10000) / 10000,
    // rate the remaining tenants are charged (differs from the bill rate only
    // when settled tenants paid more or less than their fair share)
    tenant_rate: Math.round((pool / unitsTotal) * 10000) / 10000,
    submeter_units_total: round2(allUnits),
    settled: settledRows,
    settled_paid: round2(settledPaid),
    // positive: settled tenants paid less than their fair share
    settled_gap: round2(settledFair - settledPaid),
    rows: rows.map((r, i) => ({ ...r, final_amount: shares[i] })),
  };
}
