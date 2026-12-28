const { buildOrderFields, buildItemFields, itemExternalId, backoffSeconds } = require('./worker');

const payload = {
  order_id: '108e0ef5-cde4-441d-9bae-852b00d3c22f',
  customer_name: 'Asha',
  customer_email: 'asha@x.com',
  status: 'PAID',
  total_cents: 399800,
  created_at: '2026-12-23T11:19:09.211Z',
  items: [{ product_id: 5, name: 'Webcam', quantity: 2, price_cents: 199900 }],
};

test('converts cents to currency units', () => {
  expect(buildOrderFields(payload, 'order_created').Total_Amount__c).toBe(3998);
  expect(buildItemFields(payload.order_id, payload.items[0]).Unit_Price__c).toBe(1999);
});

test('maps the order fields', () => {
  expect(buildOrderFields(payload, 'order_created')).toMatchObject({
    Customer_Name__c: 'Asha',
    Customer_Email__c: 'asha@x.com',
    Status__c: 'PAID',
    Placed_At__c: payload.created_at,
  });
});

test('clears Pending_Action__c only on status-change events', () => {
  expect(buildOrderFields(payload, 'order_created')).not.toHaveProperty('Pending_Action__c');
  expect(buildOrderFields(payload, 'order_status_changed').Pending_Action__c).toBeNull();
});

test('an item links to its order by external id', () => {
  expect(buildItemFields(payload.order_id, payload.items[0]).Order__r).toEqual({
    External_Id__c: payload.order_id,
  });
  expect(itemExternalId(payload.order_id, payload.items[0])).toBe(`${payload.order_id}:5`);
});

test('backoff grows, is capped and has jitter', () => {
  for (let i = 0; i < 50; i++) {
    const early = backoffSeconds(1);
    expect(early).toBeGreaterThanOrEqual(2);
    expect(early).toBeLessThanOrEqual(4);
    const late = backoffSeconds(10);
    expect(late).toBeGreaterThanOrEqual(150);
    expect(late).toBeLessThanOrEqual(300);
  }
});