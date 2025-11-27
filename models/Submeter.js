import mongoose from "mongoose";

const SubmeterSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String, default: "" },
  is_active: { type: Boolean, default: true },
  created_at: { type: Date, default: Date.now },
});

export default mongoose.model("Submeter", SubmeterSchema);
