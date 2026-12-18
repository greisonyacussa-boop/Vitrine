// Run: node --test tests/store.test.js
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

process.env.MERCADOPAGO_WEBHOOK_SECRET = "test-secret";
const webhook = require("../api/webhook/mercadopago.js");

test("webhook signature: valid manifest passes, tampered fails", () => {
  const ts = "1742505638683";
  const manifest = `id:12345;request-id:req-1;ts:${ts};`;
  const v1 = crypto.createHmac("sha256", "test-secret").update(manifest).digest("hex");
  const req = { headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": "req-1" } };
  assert.equal(webhook.validSignature(req, "12345"), true);
  assert.equal(webhook.validSignature(req, "99999"), false);
  assert.equal(webhook.validSignature({ headers: {} }, "12345"), false);
});

test("storefront has no WhatsApp checkout and no admin password in code", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(!html.includes("Finalizar Pedido no WhatsApp"));
  assert.ok(!/ADMIN_PASSWORD/.test(html));
  assert.ok(html.includes('id="checkoutBtn"'));
  assert.ok(html.includes("Suporte no WhatsApp"));
});

test("seed imports the full catalog as manual delivery", () => {
  const seed = fs.readFileSync(path.join(__dirname, "..", "supabase", "seed.sql"), "utf8");
  const rows = seed.split("\n").filter((l) => /^\(\d+,/.test(l));
  assert.equal(rows.length, 183);
  assert.ok(rows.every((r) => r.includes("'manual'")));
});

test("schema keeps stock codes admin-only and fulfilment atomic/idempotent", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "supabase", "migrations", "20261218000000_store.sql"), "utf8");
  assert.ok(sql.includes("delivery_stock_admin"));
  assert.ok(sql.includes("for update skip locked"));
  assert.ok(sql.includes("already_fulfilled"));
  assert.ok(sql.includes("revoke all on function public.fulfill_paid_order"));
});
