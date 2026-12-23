const pool = require('./db');

async function loadOrder(id, email) {
  const params = [id];
  let sql = `SELECT id, order_status, total_cents, created_at
               FROM orders WHERE id = $1`;
  if (email) {
    sql += ' AND customer_email = $2';
    params.push(email);
  }

  const {
    rows: [order],
  } = await pool.query(sql, params);
  if (!order) return null;

  const { rows: items } = await pool.query(
    `SELECT oi.product_id, p.name, oi.quantity, oi.price_cents
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
      ORDER BY oi.product_id`,
    [id]
  );
  return { ...order, items };
}

// For code that already proved the caller owns the order (same Idempotency-Key)
const getOrderView = (id) => loadOrder(id, null);

// For a customer asking by ID: the email must match
const getOrderForCustomer = (id, email) => loadOrder(id, email);

module.exports = { getOrderView, getOrderForCustomer };