const crypto = require('crypto');
const pool = require('./db');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Simulated payment provider. Emails starting with "fail" are declined,
// so we can test the failure path on purpose. Remove or guard before real use.
async function chargeCard({ email }) {
  await sleep(300);
  return !email.toLowerCase().startsWith('fail');
}

// Returns the final order status.
async function processPayment(orderId) {
  // Step A: read the order and record the attempt
  const {
    rows: [order],
  } = await pool.query(
    'SELECT id, customer_email, total_cents, order_status FROM orders WHERE id = $1',
    [orderId]
  );
  if (!order) throw new Error(`Order ${orderId} not found`);
  if (order.order_status !== 'PENDING_PAYMENT') return order.order_status;

  const attemptId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO payments (order_id, attempt_id, amount_cents, payment_method, payment_status)
     VALUES ($1, $2, $3, 'credit_card', 'pending')`,
    [orderId, attemptId, order.total_cents]
  );

  // Step B: call the provider (no DB connection held)
  const approved = await chargeCard({ email: order.customer_email });
  const newStatus = approved ? 'PAID' : 'PAYMENT_FAILED';

  // Step C: finish in one short transaction
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const {
      rows: [locked],
    } = await client.query(
      `SELECT id, customer_name, customer_email, order_status, total_cents, created_at
         FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );
    if (locked.order_status !== 'PENDING_PAYMENT') {
      await client.query('ROLLBACK');
      return locked.order_status; // someone else already finished it
    }

    await client.query('UPDATE payments SET payment_status = $1 WHERE attempt_id = $2', [
      approved ? 'completed' : 'failed',
      attemptId,
    ]);
    await client.query('UPDATE orders SET order_status = $1, updated_at = now() WHERE id = $2', [
      newStatus,
      orderId,
    ]);

    const { rows: items } = await client.query(
      `SELECT oi.product_id, p.name, oi.quantity, oi.price_cents
         FROM order_items oi
         JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = $1
        ORDER BY oi.product_id`,
      [orderId]
    );

    // Payment failed: give the reserved stock back (same lock order as createOrder)
    if (!approved) {
      for (const item of items) {
        await client.query(
          'UPDATE products SET stock_available = stock_available + $1 WHERE id = $2',
          [item.quantity, item.product_id]
        );
      }
    }

    // Tell Salesforce the new state. Always send the FULL current state.
    const payload = {
      order_id: orderId,
      customer_name: locked.customer_name,
      customer_email: locked.customer_email,
      status: newStatus,
      total_cents: locked.total_cents,
      created_at: locked.created_at,
      items,
    };
    await client.query('INSERT INTO outbox (event_type, payload) VALUES ($1, $2)', [
      'order_status_changed',
      JSON.stringify(payload),
    ]);

    await client.query('COMMIT');
    return newStatus;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { processPayment };