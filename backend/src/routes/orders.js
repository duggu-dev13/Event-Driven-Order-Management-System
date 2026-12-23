const router = require('express').Router();
const logger = require('../logger');
const { hashOrderRequest, findOrderByKey } = require('../idempotency');
const { createOrder, HttpError } = require('../orderService');
const { processPayment } = require('../paymentService');
const { getOrderView, getOrderForCustomer } = require('../orderQueries');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateOrderBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Body must be JSON'];

  if (typeof body.customer_name !== 'string' || !body.customer_name.trim()) {
    errors.push('customer_name is required');
  }
  if (typeof body.customer_email !== 'string' || !EMAIL_RE.test(body.customer_email)) {
    errors.push('customer_email must be a valid email');
  }
  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.push('items must be a non-empty array');
  } else {
    body.items.forEach((item, i) => {
      if (!Number.isInteger(item.product_id) || item.product_id <= 0) {
        errors.push(`items[${i}].product_id must be a positive integer`);
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        errors.push(`items[${i}].quantity must be a positive integer`);
      }
    });
  }
  return errors;
}

router.post('/', async (req, res) => {
  const idempotencyKey = req.get('Idempotency-Key');
  if (!idempotencyKey || idempotencyKey.length > 255) {
    return res
      .status(400)
      .json({ error: 'Idempotency-Key header is required (max 255 characters)' });
  }

  const errors = validateOrderBody(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ error: 'Invalid input', details: errors });
  }

  try {
    const hash = hashOrderRequest(req.body);
    const existing = await findOrderByKey(idempotencyKey);

    if (existing) {
      if (existing.request_hash !== hash) {
        return res
          .status(409)
          .json({ error: 'Idempotency-Key was already used with a different request' });
      }
      return res.status(200).json(await getOrderView(existing.id));
    }

    const result = await createOrder(req.body, idempotencyKey, hash);
    if (!result.created) {
      return res.status(200).json(await getOrderView(result.order.id));
    }

    try {
      await processPayment(result.order.id);
    } catch (err) {
      // Order stays PENDING_PAYMENT; a cleanup job will deal with it later.
      logger.error('payment step failed', {
        request_id: req.id,
        order_id: result.order.id,
        ...logger.errorFields(err),
      });
    }
    return res.status(201).json(await getOrderView(result.order.id));
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, details: err.details });
    }
    logger.error('request failed', { request_id: req.id, ...logger.errorFields(err) });
    return res.status(500).json({ error: 'Internal server error', request_id: req.id });
  }
});

router.get('/:id', async (req, res) => {
  const { id } = req.params;
  const email =
    typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';

  if (!UUID_RE.test(id) || !email) {
    return res.status(404).json({ error: 'Order not found' });
  }

  try {
    const order = await getOrderForCustomer(id, email);
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    return res.json(order);
  } catch (err) {
    logger.error('request failed', { request_id: req.id, ...logger.errorFields(err) });
    return res.status(500).json({ error: 'Internal server error', request_id: req.id });
  }
});

module.exports = router;