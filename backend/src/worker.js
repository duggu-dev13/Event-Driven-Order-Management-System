const pool = require('./db');
const sf = require('./salesforce');
const logger = require('./logger');

const BATCH_SIZE = 10;
const POLL_MS = 3000;
const LEASE_SECONDS = 60;
const MAX_ATTEMPTS = 8;

let stopping = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function claimBatch() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT o.id, o.event_type, o.payload, o.attempt_count
         FROM outbox o
        WHERE o.status = 'pending'
          AND o.retry_at <= now()
          AND NOT EXISTS (
                SELECT 1 FROM outbox earlier
                 WHERE earlier.status = 'pending'
                   AND earlier.id < o.id
                   AND earlier.payload->>'order_id' = o.payload->>'order_id')
        ORDER BY o.id
        LIMIT $1
        FOR UPDATE OF o SKIP LOCKED`,
      [BATCH_SIZE]
    );
    if (rows.length > 0) {
      await client.query(
        `UPDATE outbox SET retry_at = now() + make_interval(secs => $2) WHERE id = ANY($1)`,
        [rows.map((r) => r.id), LEASE_SECONDS]
      );
    }
    await client.query('COMMIT');
    return rows;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Exponential backoff with jitter: about 4s, 8s, 16s ... capped at 5 minutes.
function backoffSeconds(attempt) {
  const base = Math.min(2 ** attempt * 2, 300);
  return base * (0.5 + Math.random() / 2);
}

// TODO 1: pure mapping functions
function buildOrderFields(payload, eventType) {
  const fields = {
    Customer_Name__c: payload.customer_name,
    Customer_Email__c: payload.customer_email,
    Status__c: payload.status,
    Total_Amount__c: payload.total_cents / 100,
    Placed_At__c: payload.created_at,
  };
  // A status update from Postgres is the "real answer", so clear the dashboard's "request sent" marker.
  if (eventType === 'order_status_changed') fields.Pending_Action__c = null;
  return fields;
}

function itemExternalId(orderId, item) {
  return `${orderId}:${item.product_id}`;
}

function buildItemFields(orderId, item) {
  return {
    Order__r: { External_Id__c: orderId }, // links the item to its parent by external ID
    Product_Id__c: item.product_id,
    Product_Name__c: item.name,
    Quantity__c: item.quantity,
    Unit_Price__c: item.price_cents / 100,
  };
}

// TODO 2: upsert the order, then every item. Repeating this is safe.
async function sendToSalesforce(row) {
  const payload = row.payload;
  await sf.upsertByExternalId(
    'Order__c',
    'External_Id__c',
    payload.order_id,
    buildOrderFields(payload, row.event_type)
  );
  for (const item of payload.items || []) {
    await sf.upsertByExternalId(
      'Order_Item__c',
      'External_Id__c',
      itemExternalId(payload.order_id, item),
      buildItemFields(payload.order_id, item)
    );
  }
}

// TODO 3: mark the row as delivered
async function markSent(id) {
  await pool.query(`UPDATE outbox SET status = 'sent', last_error = NULL WHERE id = $1`, [id]);
}

// TODO 4: retry with backoff, or fail permanently
async function handleFailure(row, err) {
  const attempt = row.attempt_count + 1;
  // const message = String(err.message || err).slice(0, 1000);
  const where = err.path ? ` [${err.path}]` : '';
  const message = (String(err.message || err) + where).slice(0, 1000);
  // Our own bugs have no "retryable" flag, so they count as permanent too.
  const permanent = err.retryable !== true || attempt >= MAX_ATTEMPTS;

  if (permanent) {
    await pool.query(
      `UPDATE outbox SET status = 'failed', attempt_count = $2, last_error = $3 WHERE id = $1`,
      [row.id, attempt, message]
    );
    logger.error('outbox row failed permanently', {
      outbox_id: row.id,
      event_type: row.event_type,
      attempts: attempt,
      error: message,
    });
    try {
      await sf.createRecord('Integration_Log__c', {
        Direction__c: 'OUTBOUND',
        Event_Type__c: row.event_type,
        Order_External_Id__c: row.payload?.order_id,
        Result__c: 'DEAD_LETTER',
        Attempts__c: attempt,
        Error_Message__c: message,
        Occurred_At__c: new Date().toISOString(),
      });
    } catch (logErr) {
      // If Salesforce is down, the log write fails too. That must not crash the worker.
      logger.warn('could not write Integration_Log__c', { outbox_id: row.id, error: logErr.message });
    }
    return;
  }

  const delay = backoffSeconds(attempt);
  await pool.query(
    `UPDATE outbox
        SET attempt_count = $2, last_error = $3, retry_at = now() + make_interval(secs => $4)
      WHERE id = $1`,
    [row.id, attempt, message, delay]
  );
  logger.warn('outbox row will retry', {
    outbox_id: row.id,
    attempt,
    retry_in_seconds: Math.round(delay),
    error: message,
  });
}

async function processRow(row) {
  try {
    await sendToSalesforce(row);
    await markSent(row.id);
    logger.info('outbox row sent', { outbox_id: row.id, event_type: row.event_type });
  } catch (err) {
    try {
      await handleFailure(row, err);
    } catch (dbErr) {
      // Database trouble while recording a failure: the lease expires and the row comes back.
      logger.error('could not record outbox failure', { outbox_id: row.id, ...logger.errorFields(dbErr) });
    }
  }
}

async function main() {
  logger.info('outbox worker started');
  while (!stopping) {
    let rows = [];
    try {
      rows = await claimBatch();
    } catch (err) {
      logger.error('claim failed', logger.errorFields(err));
    }
    for (const row of rows) {
      if (stopping) break;
      await processRow(row);
    }
    if (rows.length === 0) await sleep(POLL_MS);
  }
  await pool.end();
  logger.info('outbox worker stopped');
}

process.on('SIGTERM', () => {
  stopping = true;
});
process.on('SIGINT', () => {
  stopping = true;
});

if (require.main === module) {
  main().catch((err) => {
    logger.error('worker crashed', logger.errorFields(err));
    process.exit(1);
  });
}

module.exports = { buildOrderFields, buildItemFields, itemExternalId, backoffSeconds };