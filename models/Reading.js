import mongoose from "mongoose";

const ReadingSchema = new mongoose.Schema({
  submeter_id: { type: String, required: true },
  submeter_name: { type: String, required: true },
  old_reading: { type: Number, required: true },
  new_reading: { type: Number, required: true },
  rate: { type: Number, required: true },
  consumption: { type: Number, required: true },
  final_amount: { type: Number, required: true },
  // overdue balance carried in from earlier partly paid readings
  previous_due: { type: Number, default: 0 },
  // amount received so far against final_amount + previous_due
  paid_amount: { type: Number, default: 0 },
  is_paid: { type: Boolean, default: false },
  paid_at: { type: Date, default: null },
  // id of the later reading this reading's unpaid balance was moved to
  carried_to: { type: String, default: null },
  bill_id: { type: String, default: null },
  reading_date: { type: Date, default: Date.now },
  created_at: { type: Date, default: Date.now },
});

export default mongoose.model("Reading", ReadingSchema);
