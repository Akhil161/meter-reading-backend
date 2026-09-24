import mongoose from "mongoose";

// single app-wide settings document
const SettingsSchema = new mongoose.Schema({
  upi_id: { type: String, default: "" },
  payee_name: { type: String, default: "" },
  updated_at: { type: Date, default: Date.now },
});

export default mongoose.model("Settings", SettingsSchema);
