import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import cors from "cors";
import apiRouter from "./routes/api.js";
import payRouter from "./routes/pay.js";

dotenv.config();

const app = express();
app.use(express.json());
app.use(cors());

// MongoDB connect
mongoose
  .connect(process.env.MONGO_URL, {
    dbName: process.env.DB_NAME,
  })
  .then(() => console.log("MongoDB connected"))
  .catch((err) => console.error("DB error:", err));

app.use("/api", apiRouter);
app.use("/", payRouter);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
