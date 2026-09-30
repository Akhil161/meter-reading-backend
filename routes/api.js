import express from "express";
import mongoose from "mongoose";
import Submeter from "../models/Submeter.js";
import Reading from "../models/Reading.js";
import Settings from "../models/Settings.js";
import Bill from "../models/Bill.js";
import { splitBill, roundAmount, ROUNDING_MODES } from "../utils/splitBill.js";
import {
  totalDue,
  carryDuesInto,
  refreshDueChain,
  releaseDues,
  openDueTotal,
} from "../utils/dues.js";

const router = express.Router();
const { Types } = mongoose;

const getRounding = async () => (await Settings.findOne())?.rounding || "up";

// ========= SUBMETER ROUTES ==========

// CREATE SUBMETER
router.post("/submeters", async (req, res) => {
  try {
    const submeter = await Submeter.create(req.body);
    return res.json({
      id: submeter._id,
      ...submeter.toObject(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET ACTIVE SUBMETERS
router.get("/submeters", async (req, res) => {
  const submeters = await Submeter.find({ is_active: true });
  res.json(
    submeters.map((s) => ({
      id: s._id,
      ...s.toObject(),
    }))
  );
});

// UPDATE SUBMETER
router.put("/submeters/:id", async (req, res) => {
  try {
    const allowed = ["name", "description", "meter_number", "tenant_name", "phone", "default_rate"];
    const updates = {};
    allowed.forEach((key) => {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    });

    const submeter = await Submeter.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });
    if (!submeter) return res.status(404).json({ error: "Submeter not found" });

    // readings keep a copy of the name, keep it in sync
    if (updates.name) {
      await Reading.updateMany(
        { submeter_id: req.params.id },
        { submeter_name: submeter.name }
      );
    }

    res.json({
      id: submeter._id,
      ...submeter.toObject(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE (soft delete)
router.delete("/submeters/:id", async (req, res) => {
  try {
    const result = await Submeter.findByIdAndUpdate(
      req.params.id,
      { is_active: false },
      { new: true }
    );
    if (!result) return res.status(404).json({ error: "Submeter not found" });

    res.json({ message: "Submeter deleted successfully" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ========= READING ROUTES ==========

// CREATE READING
router.post("/readings", async (req, res) => {
  try {
    const { submeter_id, old_reading, new_reading, rate } = req.body;

    const submeter = await Submeter.findById(submeter_id);
    if (!submeter) return res.status(404).json({ error: "Submeter not found" });

    const consumption = new_reading - old_reading;
    const final_amount = roundAmount(consumption * rate, await getRounding());

    const reading = await Reading.create({
      submeter_id,
      submeter_name: submeter.name,
      old_reading,
      new_reading,
      rate,
      consumption,
      final_amount,
    });
    await carryDuesInto(reading);

    res.json({
      id: reading._id,
      ...reading.toObject(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET READINGS (filters)
router.get("/readings", async (req, res) => {
  const { submeter_ids, start_date, end_date } = req.query;
  let query = {};

  if (submeter_ids) {
    query.submeter_id = { $in: submeter_ids.split(",") };
  }

  if (start_date || end_date) {
    query.reading_date = {};
    if (start_date) query.reading_date.$gte = new Date(start_date);
    if (end_date) {
      const d = new Date(end_date);
      d.setDate(d.getDate() + 1);
      query.reading_date.$lte = d;
    }
  }

  const readings = await Reading.find(query).sort({ reading_date: -1 }).populate('submeter_id',{description:1,tenant_name:1,phone:1},'Submeter');
  res.json(
    readings.map((r) => ({
      id: r._id,
      ...r.toObject(),
    }))
  );
});

// GET by Submeter ID
router.get("/readings/submeter/:id", async (req, res) => {
  const readings = await Reading.find({ submeter_id: req.params.id }).sort({
    reading_date: -1,
  });
  res.json(
    readings.map((r) => ({
      id: r._id,
      ...r.toObject(),
    }))
  );
});

// GET latest entery of meter id
router.get("/latestReading/submeter/:id", async (req, res) => {
  const reading = await Reading.findOne({ submeter_id: req.params.id }).sort({
    reading_date: -1,
  });
  res.json(
    reading
  );
});
// overdue balance that will be added to this sub meter's next reading
router.get("/dues/submeter/:id", async (req, res) => {
  res.json({ previous_due: await openDueTotal(req.params.id) });
});

// UPDATE READING (recalculates consumption and amount)
router.put("/readings/:id", async (req, res) => {
  try {
    const reading = await Reading.findById(req.params.id);
    if (!reading) return res.status(404).json({ error: "Reading not found" });
    if (reading.bill_id) {
      return res
        .status(400)
        .json({ error: "This reading is part of a bill, edit the bill instead" });
    }

    const old_reading = req.body.old_reading ?? reading.old_reading;
    const new_reading = req.body.new_reading ?? reading.new_reading;
    const rate = req.body.rate ?? reading.rate;

    if ([old_reading, new_reading, rate].some((v) => typeof v !== "number" || isNaN(v))) {
      return res.status(400).json({ error: "Readings and rate must be numbers" });
    }
    if (new_reading < old_reading) {
      return res.status(400).json({ error: "New reading must be greater than old reading" });
    }

    reading.old_reading = old_reading;
    reading.new_reading = new_reading;
    reading.rate = rate;
    reading.consumption = new_reading - old_reading;
    reading.final_amount = roundAmount(reading.consumption * rate, await getRounding());
    await reading.save();
    await refreshDueChain(reading._id);
    const updated = await Reading.findById(reading._id);

    res.json({
      id: updated._id,
      ...updated.toObject(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// RECORD PAYMENT: { is_paid } for paid in full / unpaid, or { paid_amount } for a partial payment
router.patch("/readings/:id/paid", async (req, res) => {
  try {
    const reading = await Reading.findById(req.params.id);
    if (!reading) return res.status(404).json({ error: "Reading not found" });
    if (reading.carried_to) {
      return res.status(400).json({
        error: "The unpaid balance was moved to the next bill, record the payment there",
      });
    }

    const due = totalDue(reading);
    let paid = req.body.is_paid ? due : 0;
    if (req.body.paid_amount !== undefined) {
      paid = Number(req.body.paid_amount);
      if (isNaN(paid) || paid < 0) {
        return res.status(400).json({ error: "Enter a valid amount" });
      }
      paid = Math.min(paid, due);
    }

    reading.paid_amount = paid;
    reading.is_paid = paid >= due;
    reading.paid_at = paid > 0 ? new Date() : null;
    await reading.save();

    res.json({
      id: reading._id,
      ...reading.toObject(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE SINGLE
router.delete("/readings/:id", async (req, res) => {
  try {
    const reading = await Reading.findById(req.params.id);
    if (!reading) return res.status(404).json({ error: "Reading not found" });
    if (reading.bill_id) {
      return res
        .status(400)
        .json({ error: "This reading is part of a bill, edit or delete the bill instead" });
    }

    const affected = await releaseDues([reading]);
    await reading.deleteOne();
    for (const id of affected) await refreshDueChain(id);
    res.json({ message: "Reading deleted successfully" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// BULK DELETE
router.post("/readings/bulk-delete", async (req, res) => {
  try {
    const ids = req.body.map((id) => new Types.ObjectId(id));

    // readings that belong to a bill are skipped, deleting them would break the bill total
    const deletable = await Reading.find({ _id: { $in: ids }, bill_id: null });
    const affected = await releaseDues(deletable);
    const result = await Reading.deleteMany({ _id: { $in: deletable.map((r) => r._id) } });
    for (const id of affected) await refreshDueChain(id);
    const skipped = await Reading.countDocuments({ _id: { $in: ids } });

    res.json({
      message: `Successfully deleted ${result.deletedCount} reading(s)`,
      deleted_count: result.deletedCount,
      skipped_bill_readings: skipped,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// BULK MARK PAID / UNPAID
router.post("/readings/bulk-paid", async (req, res) => {
  try {
    const { ids, is_paid } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: "No readings selected" });
    }
    const paid = Boolean(is_paid);
    const objectIds = ids.map((id) => new Types.ObjectId(id));

    // only touch readings whose status changes, so existing paid dates are kept;
    // readings whose balance moved to a later bill are settled on that bill instead
    const toChange = await Reading.find({
      _id: { $in: objectIds },
      carried_to: null,
      ...(paid ? { is_paid: { $ne: true } } : { $or: [{ is_paid: true }, { paid_amount: { $gt: 0 } }] }),
    });
    for (const r of toChange) {
      r.is_paid = paid;
      r.paid_amount = paid ? totalDue(r) : 0;
      r.paid_at = paid ? new Date() : null;
      await r.save();
    }
    const readings = await Reading.find({ _id: { $in: objectIds } });

    res.json({
      message: `Marked ${toChange.length} reading(s) as ${paid ? "paid" : "unpaid"}`,
      modified_count: toChange.length,
      readings: readings.map((r) => ({
        id: r._id,
        is_paid: r.is_paid,
        paid_at: r.paid_at,
        paid_amount: r.paid_amount,
      })),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ========= STATS ROUTE ==========

// what is still owed on a reading; zero once paid or moved to a later bill
const OPEN_BALANCE = {
  $cond: [
    { $or: [{ $eq: ["$is_paid", true] }, { $ne: [{ $ifNull: ["$carried_to", null] }, null] }] },
    0,
    {
      $subtract: [
        { $add: ["$final_amount", { $ifNull: ["$previous_due", 0] }] },
        { $ifNull: ["$paid_amount", 0] },
      ],
    },
  ],
};

router.get("/stats", async (req, res) => {
  const total_submeters = await Submeter.countDocuments({
    is_active: true,
  });

  const total_readings = await Reading.countDocuments();

  // Aggregation
  const aggregation = await Reading.aggregate([
    {
      $group: {
        _id: null,
        total_consumption: { $sum: "$consumption" },
        total_amount: { $sum: "$final_amount" },
        paid_amount: {
          $sum: {
            $cond: [
              { $eq: ["$is_paid", true] },
              { $add: ["$final_amount", { $ifNull: ["$previous_due", 0] }] },
              { $ifNull: ["$paid_amount", 0] },
            ],
          },
        },
      },
    },
  ]);

  const totals = aggregation[0] || {
    total_consumption: 0,
    total_amount: 0,
    paid_amount: 0,
  };

  // last 6 months (including this one), bucketed in Indian time
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const monthKeys = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth() - i, 1));
    monthKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const [firstYear, firstMonth] = monthKeys[0].split("-").map(Number);
  const since = new Date(Date.UTC(firstYear, firstMonth - 1, 1) - IST_OFFSET_MS);

  const monthlyAgg = await Reading.aggregate([
    { $match: { reading_date: { $gte: since } } },
    {
      $group: {
        _id: {
          $dateToString: { format: "%Y-%m", date: "$reading_date", timezone: "Asia/Kolkata" },
        },
        amount: { $sum: "$final_amount" },
        collected: {
          $sum: {
            $cond: [
              { $eq: ["$is_paid", true] },
              { $add: ["$final_amount", { $ifNull: ["$previous_due", 0] }] },
              { $ifNull: ["$paid_amount", 0] },
            ],
          },
        },
        pending: { $sum: OPEN_BALANCE },
        units: { $sum: "$consumption" },
      },
    },
  ]);
  const monthly = monthKeys.map((month) => {
    const m = monthlyAgg.find((x) => x._id === month);
    const amount = m?.amount || 0;
    const collected = m?.collected || 0;
    return { month, amount, collected, pending: m?.pending || 0, units: m?.units || 0 };
  });

  // tenants with the most unpaid amount (a moved balance is counted on the bill it moved to)
  const pendingAgg = await Reading.aggregate([
    { $match: { is_paid: { $ne: true }, carried_to: null } },
    { $group: { _id: "$submeter_id", amount: { $sum: OPEN_BALANCE }, count: { $sum: 1 } } },
    { $sort: { amount: -1 } },
    { $limit: 5 },
  ]);
  const pendingSubmeters = await Submeter.find({ _id: { $in: pendingAgg.map((p) => p._id) } });
  const pending_by_tenant = pendingAgg.map((p) => {
    const s = pendingSubmeters.find((sub) => `${sub._id}` === `${p._id}`);
    const title =
      [s?.tenant_name, s?.description].filter((part) => part && part.trim()).join(" - ") ||
      s?.name ||
      "Deleted submeter";
    return { submeter_id: p._id, title, name: s?.name || "", amount: p.amount, count: p.count };
  });

  const recent = await Reading.find()
    .sort({ reading_date: -1 })
    .limit(5).populate('submeter_id',{description:1,tenant_name:1,phone:1},'Submeter')

  res.json({
    total_submeters,
    total_readings,
    total_consumption: totals.total_consumption,
    total_amount: totals.total_amount,
    paid_amount: totals.paid_amount,
    pending_amount: totals.total_amount - totals.paid_amount,
    monthly,
    pending_by_tenant,
    recent_readings: recent.map((r) => ({
      id: r._id,
      ...r.toObject(),
    })),
  });
});

// ========= BILL ROUTES ==========

// validates the payload and works out every sub meter's share
const prepareBill = async (body) => {
  const { main_old_reading, main_new_reading, total_amount, entries } = body;

  const submeterIds = (entries || []).map((e) => `${e.submeter_id}`);
  if (new Set(submeterIds).size !== submeterIds.length) {
    throw new Error("Each sub meter can only be added once per bill");
  }
  const submeters = await Submeter.find({ _id: { $in: submeterIds } });
  if (submeters.length !== submeterIds.length) {
    throw new Error("Submeter not found");
  }

  const settled_gap_by = body.settled_gap_by === "owner" ? "owner" : "tenants";
  const split = splitBill(
    total_amount,
    entries || [],
    await getRounding(),
    body.settled || [],
    settled_gap_by
  );

  const hasMain = [main_old_reading, main_new_reading].every(
    (v) => typeof v === "number" && !isNaN(v)
  );
  if (hasMain && main_new_reading < main_old_reading) {
    throw new Error("Main meter new reading must be greater than old reading");
  }
  const main_units = hasMain
    ? Math.round((main_new_reading - main_old_reading) * 100) / 100
    : null;

  return {
    bill: {
      bill_date: body.bill_date ? new Date(body.bill_date) : new Date(),
      main_old_reading: hasMain ? main_old_reading : null,
      main_new_reading: hasMain ? main_new_reading : null,
      main_units,
      total_amount,
      submeter_units_total: split.submeter_units_total,
      extra_units:
        main_units !== null
          ? Math.round((main_units - split.submeter_units_total) * 100) / 100
          : null,
      effective_rate: split.effective_rate,
      note: (body.note || "").trim(),
      settled: split.settled,
      settled_gap_by,
    },
    rows: split.rows.map((row) => ({
      submeter_id: `${row.submeter_id}`,
      submeter_name: submeters.find((s) => `${s._id}` === `${row.submeter_id}`).name,
      old_reading: row.old_reading,
      new_reading: row.new_reading,
      rate: split.tenant_rate,
      consumption: row.consumption,
      final_amount: row.final_amount,
    })),
  };
};

const billResponse = async (bill) => {
  const readings = await Reading.find({ bill_id: `${bill._id}` });
  return {
    id: bill._id,
    ...bill.toObject(),
    readings: readings.map((r) => ({ id: r._id, ...r.toObject() })),
  };
};

// CREATE BILL (creates one reading per sub meter)
router.post("/bills", async (req, res) => {
  let bill;
  try {
    const { bill: billData, rows } = await prepareBill(req.body);
    bill = await Bill.create(billData);
    const created = await Reading.insertMany(
      rows.map((row) => ({
        ...row,
        bill_id: `${bill._id}`,
        reading_date: billData.bill_date,
      }))
    );
    for (const reading of created) await carryDuesInto(reading);
    res.json(await billResponse(bill));
  } catch (err) {
    // don't leave a bill without its readings behind
    if (bill) await Bill.findByIdAndDelete(bill._id);
    res.status(400).json({ error: err.message });
  }
});

// GET BILLS
router.get("/bills", async (req, res) => {
  const bills = await Bill.find().sort({ bill_date: -1, created_at: -1 });
  res.json(bills.map((b) => ({ id: b._id, ...b.toObject() })));
});

// GET LATEST BILL (to pre-fill the next main meter old reading)
router.get("/bills/last", async (req, res) => {
  const bill = await Bill.findOne().sort({ bill_date: -1, created_at: -1 });
  res.json(bill ? { id: bill._id, ...bill.toObject() } : null);
});

// GET BILL with its readings
router.get("/bills/:id", async (req, res) => {
  try {
    const bill = await Bill.findById(req.params.id);
    if (!bill) return res.status(404).json({ error: "Bill not found" });
    res.json(await billResponse(bill));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// UPDATE BILL (recalculates every share, keeps paid status)
router.put("/bills/:id", async (req, res) => {
  try {
    const bill = await Bill.findById(req.params.id);
    if (!bill) return res.status(404).json({ error: "Bill not found" });

    const { bill: billData, rows } = await prepareBill(req.body);
    Object.assign(bill, billData);
    await bill.save();

    const billId = `${bill._id}`;
    const existing = await Reading.find({ bill_id: billId });
    for (const row of rows) {
      const match = existing.find((r) => r.submeter_id === row.submeter_id);
      if (match) {
        Object.assign(match, row, { reading_date: billData.bill_date });
        await match.save();
        await refreshDueChain(match._id);
      } else {
        const created = await Reading.create({ ...row, bill_id: billId, reading_date: billData.bill_date });
        await carryDuesInto(created);
      }
    }
    const keptIds = rows.map((r) => r.submeter_id);
    const removed = await Reading.find({ bill_id: billId, submeter_id: { $nin: keptIds } });
    const affected = await releaseDues(removed);
    await Reading.deleteMany({ _id: { $in: removed.map((r) => r._id) } });
    for (const id of affected) await refreshDueChain(id);

    res.json(await billResponse(bill));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE BILL and its readings
router.delete("/bills/:id", async (req, res) => {
  try {
    const bill = await Bill.findByIdAndDelete(req.params.id);
    if (!bill) return res.status(404).json({ error: "Bill not found" });
    const removed = await Reading.find({ bill_id: `${bill._id}` });
    const affected = await releaseDues(removed);
    const result = await Reading.deleteMany({ bill_id: `${bill._id}` });
    for (const id of affected) await refreshDueChain(id);
    res.json({
      message: "Bill deleted successfully",
      deleted_readings: result.deletedCount,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ========= SETTINGS ROUTES ==========

router.get("/settings", async (req, res) => {
  const settings = await Settings.findOne();
  res.json({
    upi_id: settings?.upi_id || "",
    payee_name: settings?.payee_name || "",
    rounding: settings?.rounding || "up",
  });
});

// only the fields sent are changed, so saving UPI details keeps the rounding and vice versa
router.put("/settings", async (req, res) => {
  try {
    const updates = { updated_at: new Date() };

    if (req.body.upi_id !== undefined || req.body.payee_name !== undefined) {
      const upi_id = (req.body.upi_id || "").trim();
      if (upi_id && !/^[\w.\-]{2,256}@[a-zA-Z]{2,64}$/.test(upi_id)) {
        return res.status(400).json({ error: "Invalid UPI ID" });
      }
      updates.upi_id = upi_id;
      updates.payee_name = (req.body.payee_name || "").trim();
    }
    if (req.body.rounding !== undefined) {
      if (!ROUNDING_MODES.includes(req.body.rounding)) {
        return res.status(400).json({ error: "Invalid rounding option" });
      }
      updates.rounding = req.body.rounding;
    }

    const settings = await Settings.findOneAndUpdate({}, updates, { new: true, upsert: true });

    res.json({
      upi_id: settings.upi_id,
      payee_name: settings.payee_name,
      rounding: settings.rounding,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
