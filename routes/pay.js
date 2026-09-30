import express from "express";
import mongoose from "mongoose";
import Reading from "../models/Reading.js";
import Submeter from "../models/Submeter.js";
import Settings from "../models/Settings.js";
import { balanceDue, paidSoFar } from "../utils/dues.js";

const router = express.Router();

const escapeHtml = (value) =>
  `${value ?? ""}`.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);

const formatDate = (date) =>
  new Date(date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

const page = (title, body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F2F2F7; color: #000; }
  .wrap { max-width: 420px; margin: 0 auto; padding: 24px 16px; }
  .card { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
  .head { background: #007AFF; color: #fff; padding: 20px; }
  .head h1 { margin: 0; font-size: 20px; }
  .head p { margin: 4px 0 0; opacity: .85; font-size: 14px; }
  .body { padding: 20px; }
  .row { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 15px; }
  .row span:first-child { color: #8E8E93; }
  .total { border-top: 1px solid #F2F2F7; padding-top: 12px; margin-top: 4px; font-weight: 700; font-size: 16px; }
  .total span:last-child { color: #34C759; font-size: 26px; }
  .btn { display: block; text-align: center; text-decoration: none; border-radius: 12px; padding: 16px; font-size: 18px; font-weight: 600; margin-top: 12px; }
  .primary { background: #34C759; color: #fff; }
  .apps { display: flex; gap: 8px; margin-top: 12px; }
  .apps a { flex: 1; text-align: center; text-decoration: none; border: 1px solid #E5E5EA; border-radius: 10px; padding: 10px 4px; color: #007AFF; font-size: 14px; font-weight: 600; background: #fff; }
  .upi { text-align: center; margin-top: 16px; font-size: 14px; color: #8E8E93; }
  .upi b { color: #000; font-size: 16px; }
  .copy { background: none; border: none; color: #007AFF; font-size: 14px; font-weight: 600; padding: 6px; cursor: pointer; }
  .note { text-align: center; color: #8E8E93; font-size: 13px; margin-top: 16px; }
  .paid { text-align: center; color: #34C759; font-weight: 700; font-size: 20px; padding: 16px; background: #E8F8EC; border-radius: 12px; margin-top: 12px; }
</style>
</head>
<body><div class="wrap">${body}</div></body>
</html>`;

// public page opened from the WhatsApp message; hands off to the phone's UPI app
router.get("/pay/:id", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new Error("bad id");
    const reading = await Reading.findById(req.params.id);
    if (!reading) throw new Error("not found");

    const [submeter, settings] = await Promise.all([
      Submeter.findById(reading.submeter_id),
      Settings.findOne(),
    ]);

    const title =
      [submeter?.tenant_name, submeter?.description].filter((p) => p && p.trim()).join(" - ") ||
      reading.submeter_name;
    const amount = balanceDue(reading).toFixed(2);
    const paidPart = paidSoFar(reading);
    const date = formatDate(reading.reading_date);

    const details = `
      <div class="head">
        <h1>${escapeHtml(title)}</h1>
        <p>${escapeHtml(reading.submeter_name)} · ${escapeHtml(date)}</p>
      </div>
      <div class="body">
        <div class="row"><span>Old Reading</span><span>${reading.old_reading.toFixed(2)}</span></div>
        <div class="row"><span>New Reading</span><span>${reading.new_reading.toFixed(2)}</span></div>
        <div class="row"><span>Units</span><span>${reading.consumption.toFixed(2)}</span></div>
        <div class="row"><span>Rate</span><span>₹${reading.rate.toFixed(2)}/unit</span></div>${
          reading.previous_due > 0
            ? `
        <div class="row"><span>This Bill</span><span>₹${reading.final_amount.toFixed(2)}</span></div>
        <div class="row"><span>Previous Due</span><span>₹${reading.previous_due.toFixed(2)}</span></div>`
            : ""
        }${
          !reading.is_paid && paidPart > 0
            ? `
        <div class="row"><span>Paid So Far</span><span>₹${paidPart.toFixed(2)}</span></div>`
            : ""
        }
        <div class="row total"><span>${reading.is_paid ? "Amount Paid" : "Amount Due"}</span><span>₹${
          reading.is_paid ? paidPart.toFixed(2) : amount
        }</span></div>`;

    if (reading.is_paid) {
      return res.send(page("Bill paid", `<div class="card">${details}<div class="paid">✓ PAID</div></div></div>`));
    }
    if (reading.carried_to) {
      return res.send(
        page("Bill", `<div class="card">${details}<p class="note">The unpaid ₹${amount} was added to your latest bill. Please pay from that bill.</p></div></div>`)
      );
    }
    if (!settings?.upi_id) {
      return res.send(
        page("Bill", `<div class="card">${details}<p class="note">Payment details are not set up yet.</p></div></div>`)
      );
    }

    const params = new URLSearchParams({ pa: settings.upi_id, am: amount, cu: "INR" });
    if (settings.payee_name) params.set("pn", settings.payee_name);
    params.set("tn", `${reading.submeter_name} bill ${date}`);
    // URLSearchParams encodes spaces as "+" and "@" as "%40", which some UPI apps don't decode
    const query = params.toString().replace(/\+/g, "%20").replace(/%40/g, "@");

    const body = `
      <div class="card">${details}
        <a class="btn primary" href="upi://pay?${query}">Pay ₹${amount} with UPI app</a>
        <div class="apps">
          <a href="phonepe://pay?${query}">PhonePe</a>
          <a href="tez://upi/pay?${query}">Google Pay</a>
          <a href="paytmmp://pay?${query}">Paytm</a>
        </div>
        <div class="upi">
          UPI ID: <b id="upi">${escapeHtml(settings.upi_id)}</b><br>
          <button class="copy" onclick="navigator.clipboard.writeText(document.getElementById('upi').textContent).then(()=>{this.textContent='Copied'})">Copy UPI ID</button>
        </div>
      </div></div>
      <p class="note">If the button does not open an app, copy the UPI ID and pay ₹${amount} manually.</p>`;

    res.send(page(`Pay ₹${amount}`, body));
  } catch {
    res.status(404).send(page("Bill not found", `<p class="note">This payment link is invalid or the bill was removed.</p>`));
  }
});

export default router;
