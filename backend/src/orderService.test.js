const pool = require('./db');
const { createOrder, HttpError } = require('./orderService');
const { hashOrderRequest } = require('./idempotency');

let productId;

beforeAll(async () => {
  const { rows } = await pool.query(
    `INSERT INTO products (name, price_cents, stock_available)
     VALUES ('CONCURRENCY TEST ITEM', 1000, 1)
     RETURNING id`
  );
  productId = rows[0].id;
});

afterAll(async () => {
  // Remove everything this test created, children first
  await pool.query(
    `DELETE FROM outbox
      WHERE payload->>'order_id' IN
            (SELECT id::text FROM orders WHERE idempotency_key LIKE 'race-%')`
  );
  await pool.query(`DELETE FROM orders WHERE idempotency_key LIKE 'race-%'`);
  await pool.query('DELETE FROM products WHERE id = $1', [productId]);
  await pool.end();
});

test('two simultaneous orders for the last unit: exactly one wins', async () => {
  const stamp = Date.now();
  const attempt = (n) => {
    const body = {
      customer_name: `Racer ${n}`,
      customer_email: `racer${n}@x.com`,
      items: [{ product_id: productId, quantity: 1 }],
    };
    return createOrder(body, `race-${stamp}-${n}`, hashOrderRequest(body));
  };

  const results = await Promise.allSettled([attempt(1), attempt(2)]);

  const won = results.filter((r) => r.status === 'fulfilled');
  const lost = results.filter((r) => r.status === 'rejected');

  expect(won).toHaveLength(1);
  expect(lost).toHaveLength(1);
  expect(lost[0].reason).toBeInstanceOf(HttpError);
  expect(lost[0].reason.status).toBe(409);

  const { rows } = await pool.query(
    'SELECT stock_available FROM products WHERE id = $1',
    [productId]
  );
  expect(rows[0].stock_available).toBe(0);
});