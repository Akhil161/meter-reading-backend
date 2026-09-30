import mongoose from "mongoose";

// single app-wide settings document
const SettingsSchema = new mongoose.Schema({
  upi_id: { type: String, default: "" },
  payee_name: { type: String, default: "" },
  // how tenant amounts are rounded, see utils/splitBill.js
  rounding: { type: String, enum: ["up", "nearest", "none"], default: "up" },
  updated_at: { type: Date, default: Date.now },
});

export default mongoose.model("Settings", SettingsSchema);
