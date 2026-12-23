const { hashOrderRequest } = require('./idempotency');

const base = {
  customer_name: 'Asha',
  customer_email: 'asha@x.com',
  items: [{ product_id: 1, quantity: 2 }, { product_id: 2, quantity: 1 }],
};

test('same request gives the same hash', () => {
  expect(hashOrderRequest(base)).toBe(hashOrderRequest({ ...base }));
});

test('item order does not matter', () => {
  const swapped = { ...base, items: [base.items[1], base.items[0]] };
  expect(hashOrderRequest(swapped)).toBe(hashOrderRequest(base));
});

test('email case does not matter', () => {
  expect(hashOrderRequest({ ...base, customer_email: 'ASHA@x.com' })).toBe(hashOrderRequest(base));
});

test('a different quantity changes the hash', () => {
  const other = { ...base, items: [{ product_id: 1, quantity: 3 }, base.items[1]] };
  expect(hashOrderRequest(other)).not.toBe(hashOrderRequest(base));
});