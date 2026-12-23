const pool = require('./db');
const { findOrderByKey } = require('./idempotency');

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// If a client sends the same product twice, add the quantities together.
function mergeItems(items) {
  const map = new Map();
  for (const { product_id, quantity } of items) {
    map.set(product_id, (map.get(product_id) || 0) + quantity);
  }
  return [...map.entries()]
    .map(([product_id, quantity]) => ({ product_id, quantity }))
    .sort((a, b) => a.product_id - b.product_id);
}

async function createOrder(body, idempotencyKey, hash) {
  const items = mergeItems(body.items);
  const productIds = items.map((i) => i.product_id);
  const customerName = body.customer_name.trim();
  const customerEmail = body.customer_email.trim().toLowerCase();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lock the product rows, in id order, so concurrent orders queue up
    const { rows: products } = await client.query(
      `SELECT id, name, price_cents, stock_available
         FROM products
        WHERE id = ANY($1)
        ORDER BY id
        FOR UPDATE
        `,
      [productIds]
    );
    const byId = new Map(products.map((p) => [p.id, p]));

    // 1. Check every item exists and has enough stock
    const shortages = [];
    for (const item of items) {
      const product = byId.get(item.product_id);
      if (!product) {
        throw new HttpError(404, `Product ${item.product_id} not found`);
      }
      if (product.stock_available < item.quantity) {
        shortages.push({
          product_id: item.product_id,
          requested: item.quantity,
          available: product.stock_available,
        });
      }
    }
    if (shortages.length > 0) {
      throw new HttpError(409, 'Insufficient stock', shortages);
    }

    // 2. Build the lines and the total from DATABASE prices
    const lines = items.map((item) => {
      const p = byId.get(item.product_id);
      return {
        product_id: item.product_id,
        name: p.name,
        quantity: item.quantity,
        price_cents: p.price_cents,
      };
    });
    const totalCents = lines.reduce((sum, l) => sum + l.price_cents * l.quantity, 0);

    // 3. Reserve the stock
    for (const l of lines) {
      await client.query(
        'UPDATE products SET stock_available = stock_available - $1 WHERE id = $2',
        [l.quantity, l.product_id]
      );
    }

    // 4. Insert the order, then its items with the price snapshot
    const {
      rows: [order],
    } = await client.query(
      `INSERT INTO orders
         (customer_name, customer_email, idempotency_key, request_hash, order_status, total_cents)
       VALUES ($1, $2, $3, $4, 'PENDING_PAYMENT', $5)
       RETURNING id, order_status, created_at`,
      [customerName, customerEmail, idempotencyKey, hash, totalCents]
    );

    for (const l of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, price_cents)
         VALUES ($1, $2, $3, $4)`,
        [order.id, l.product_id, l.quantity, l.price_cents]
      );
    }

    // 5. Outbox row: a note that Salesforce still has to hear about this order
    const payload = {
      order_id: order.id,
      customer_name: customerName,
      customer_email: customerEmail,
      status: order.order_status,
      total_cents: totalCents,
      created_at: order.created_at,
      items: lines,
    };
    await client.query(
      'INSERT INTO outbox (event_type, payload) VALUES ($1, $2)',
      ['order_created', JSON.stringify(payload)]
    );

    await client.query('COMMIT');
    return {
      created: true,
      order: {
        id: order.id,
        order_status: order.order_status,
        total_cents: totalCents,
        items: lines.map(({ product_id, quantity, price_cents }) => ({
          product_id,
          quantity,
          price_cents,
        })),
      },
    };
  } catch (err) {
    await client.query('ROLLBACK');

    // Two identical requests raced and the UNIQUE key rejected the second one:
    // return the order the first request created.
    if (err.code === '23505') {
      const existing = await findOrderByKey(idempotencyKey);
      if (existing) {
        if (existing.request_hash !== hash) {
          throw new HttpError(409, 'Idempotency-Key was already used with a different request');
        }
        return {
          created: false,
          order: {
            id: existing.id,
            order_status: existing.order_status,
            total_cents: existing.total_cents,
          },
        };
      }
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { createOrder, HttpError };