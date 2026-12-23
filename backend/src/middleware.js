const crypto = require('crypto');
const logger = require('./logger');

// Gives every request an ID and logs one line when it finishes.
function requestLogger(req, res, next) {
  const incoming = req.get('X-Request-Id');
  req.id = incoming && /^[\w-]{1,100}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.set('X-Request-Id', req.id);

  // Capture the full path now, without the query string (that's where emails travel)
  const path = req.originalUrl.split('?')[0];
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    logger.info('request', {
      request_id: req.id,
      method: req.method,
      path,
      status: res.statusCode,
      duration_ms: Math.round(Number(process.hrtime.bigint() - start) / 1e6),
    });
  });
  next();
}

function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}

// Express recognizes an error handler by its four parameters.
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }

  logger.error('unhandled error', { request_id: req.id, ...logger.errorFields(err) });
  return res.status(500).json({ error: 'Internal server error', request_id: req.id });
}

module.exports = { requestLogger, notFound, errorHandler };