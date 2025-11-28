import express from "express";
import mongoose from "mongoose";
import Submeter from "../models/Submeter.js";
import Reading from "../models/Reading.js";

const router = express.Router();
const { Types } = mongoose;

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
    const final_amount = consumption * rate;

    const reading = await Reading.create({
      submeter_id,
      submeter_name: submeter.name,
      old_reading,
      new_reading,
      rate,
      consumption,
      final_amount,
    });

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

  const readings = await Reading.find(query).sort({ reading_date: -1 }).populate('submeter_id',{description:1},'Submeter');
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
// DELETE SINGLE
router.delete("/readings/:id", async (req, res) => {
  const result = await Reading.findByIdAndDelete(req.params.id);
  if (!result)
    return res.status(404).json({ error: "Reading not found" });

  res.json({ message: "Reading deleted successfully" });
});

// BULK DELETE
router.post("/readings/bulk-delete", async (req, res) => {
  try {
    const ids = req.body.map((id) => new Types.ObjectId(id));

    const result = await Reading.deleteMany({ _id: { $in: ids } });

    res.json({
      message: `Successfully deleted ${result.deletedCount} reading(s)`,
      deleted_count: result.deletedCount,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ========= STATS ROUTE ==========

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
      },
    },
  ]);

  const totals = aggregation[0] || {
    total_consumption: 0,
    total_amount: 0,
  };

  const recent = await Reading.find()
    .sort({ reading_date: -1 })
    .limit(5).populate('submeter_id',{description:1},'Submeter')

  res.json({
    total_submeters,
    total_readings,
    total_consumption: totals.total_consumption,
    total_amount: totals.total_amount,
    recent_readings: recent.map((r) => ({
      id: r._id,
      ...r.toObject(),
    })),
  });
});

export default router;
