import Reading from "../models/Reading.js";

// A reading's bill = its own charge plus any overdue balance carried in from
// earlier partly paid readings of the same sub meter.
export const totalDue = (r) => r.final_amount + (r.previous_due || 0);

// readings marked paid before partial payments existed have no paid_amount
export const paidSoFar = (r) => (r.is_paid ? totalDue(r) : r.paid_amount || 0);

export const balanceDue = (r) => Math.max(0, totalDue(r) - paidSoFar(r));

// partly paid readings whose balance is still waiting for the next bill
const openDuesQuery = (submeterId, excludeId) => ({
  submeter_id: `${submeterId}`,
  is_paid: { $ne: true },
  paid_amount: { $gt: 0 },
  carried_to: null,
  ...(excludeId ? { _id: { $ne: excludeId } } : {}),
});

export const openDueTotal = async (submeterId) => {
  const open = await Reading.find(openDuesQuery(submeterId));
  return open.reduce((sum, r) => sum + balanceDue(r), 0);
};

// moves every open partial balance of this sub meter onto the new reading
export const carryDuesInto = async (reading) => {
  const open = await Reading.find(openDuesQuery(reading.submeter_id, reading._id));
  if (open.length === 0) return reading;

  reading.previous_due = open.reduce((sum, r) => sum + balanceDue(r), 0);
  await reading.save();
  await Reading.updateMany(
    { _id: { $in: open.map((r) => r._id) } },
    { carried_to: `${reading._id}` }
  );
  return reading;
};

// recalculates the carried-in amount after a source reading changed, and
// passes the change along if this reading's balance was itself carried on
export const refreshDueChain = async (readingId) => {
  if (!readingId) return;
  const reading = await Reading.findById(readingId);
  if (!reading) return;

  const sources = await Reading.find({ carried_to: `${reading._id}` });
  reading.previous_due = sources.reduce((sum, r) => sum + balanceDue(r), 0);
  if (reading.is_paid) {
    reading.paid_amount = totalDue(reading);
  } else if (reading.paid_amount > 0 && reading.paid_amount >= totalDue(reading)) {
    reading.is_paid = true;
    reading.paid_amount = totalDue(reading);
  }
  await reading.save();
  await refreshDueChain(reading.carried_to);
};

// call before deleting readings: balances carried into them become open again,
// and readings they were carried into get recalculated once they're gone
export const releaseDues = async (readings) => {
  const ids = readings.map((r) => `${r._id}`);
  await Reading.updateMany({ carried_to: { $in: ids } }, { carried_to: null });
  return [...new Set(readings.map((r) => r.carried_to).filter((id) => id && !ids.includes(id)))];
};
