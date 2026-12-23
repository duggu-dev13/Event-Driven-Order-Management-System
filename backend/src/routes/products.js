const router = require('express').Router();
const pool = require('../db');
const logger = require('../logger');

router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, price_cents, stock_available FROM products ORDER BY id'
    );
    res.json(result.rows);
  } catch (err) {
    logger.error('products query failed', { request_id: req.id, ...logger.errorFields(err) });
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;