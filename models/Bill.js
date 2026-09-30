import mongoose from "mongoose";

// a main (government) meter bill, split across sub meter readings
const BillSchema = new mongoose.Schema({
  bill_date: { type: Date, default: Date.now },
  main_old_reading: { type: Number, default: null },
  main_new_reading: { type: Number, default: null },
  main_units: { type: Number, default: null },
  total_amount: { type: Number, required: true },
  submeter_units_total: { type: Number, required: true },
  extra_units: { type: Number, default: null },
  effective_rate: { type: Number, required: true },
  note: { type: String, default: "" },
  // tenants who left during this period and already paid; they get no reading
  settled: {
    type: [{ _id: false, name: String, units: Number, amount: Number }],
    default: [],
  },
  // who covers the difference between what settled tenants paid and their fair share
  settled_gap_by: { type: String, enum: ["tenants", "owner"], default: "tenants" },
  created_at: { type: Date, default: Date.now },
});

export default mongoose.model("Bill", BillSchema);
