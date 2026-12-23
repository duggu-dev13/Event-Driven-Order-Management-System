const crypto = require('crypto');
const pool = require('./db');

function hashOrderRequest(body) {
  const canonical = {
    customer_name: body.customer_name.trim(),
    customer_email: body.customer_email.trim().toLowerCase(),
    items: body.items
      .map((i) => ({ product_id: i.product_id, quantity: i.quantity }))
      .sort((a, b) => a.product_id - b.product_id),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function findOrderByKey(key) {
  const result = await pool.query(
    `SELECT id, order_status, total_cents, request_hash
       FROM orders
      WHERE idempotency_key = $1`,
    [key]
  );
  return result.rows[0] || null;
}

module.exports = { hashOrderRequest, findOrderByKey };