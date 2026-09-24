import mongoose from "mongoose";

const SubmeterSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String, default: "" },
  meter_number: { type: String, default: "" },
  tenant_name: { type: String, default: "" },
  phone: { type: String, default: "" },
  default_rate: { type: Number, default: null },
  is_active: { type: Boolean, default: true },
  created_at: { type: Date, default: Date.now },
});

export default mongoose.model("Submeter", SubmeterSchema);
