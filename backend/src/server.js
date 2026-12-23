const express = require('express');
const pool = require('./db');
const logger = require('./logger');
const { requestLogger, notFound, errorHandler } = require('./middleware');
const productsRouter = require('./routes/products');
const ordersRouter = require('./routes/orders');

const app = express();
app.use(requestLogger);
app.use(express.json({ limit: '100kb' }));

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.get('/health/db', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected' });
  } catch (err) {
    logger.error('db health check failed', { request_id: req.id, ...logger.errorFields(err) });
    res.status(500).json({ status: 'error', db: 'unreachable' });
  }
});

app.use('/products', productsRouter);
app.use('/orders', ordersRouter);

app.use(notFound);
app.use(errorHandler);

const port = process.env.PORT || 3000;
app.listen(port, () => logger.info('server started', { port }));

process.on('unhandledRejection', (err) => {
  logger.error('unhandled rejection', logger.errorFields(err));
});