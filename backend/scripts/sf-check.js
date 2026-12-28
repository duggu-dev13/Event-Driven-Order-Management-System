const sf = require('../src/salesforce');

const FIELD = 'External_Id__c';

async function main() {
  const id = `client-check-${Date.now()}`;
  const fields = {
    Customer_Name__c: 'Client Check',
    Customer_Email__c: 'check@x.com',
    Status__c: 'PAID',
    Total_Amount__c: 12.5,
    Placed_At__c: new Date().toISOString(),
  };

  console.log('1 create :', await sf.upsertByExternalId('Order__c', FIELD, id, fields));
  console.log('2 update :', await sf.upsertByExternalId('Order__c', FIELD, id, { ...fields, Status__c: 'APPROVED' }));

  try {
    await sf.upsertByExternalId('Order__c', FIELD, id, { Status__c: 'BOGUS' });
  } catch (e) {
    console.log('3 rejected:', e.status, 'retryable =', e.retryable, '-', e.message);
  }

  sf.invalidateTokenForTest();
  const q = await sf.query(`SELECT Name, Status__c FROM Order__c WHERE External_Id__c='${id}'`);
  console.log('4 query after a bad token (401 retry):', q.records.map((r) => `${r.Name} ${r.Status__c}`));

  console.log(`\nDelete the test record with:\nsf data delete record --sobject Order__c --where "External_Id__c=${id}" --target-org oms-dev`);
}

main().catch((e) => {
  console.error('FAILED:', e.status, e.message, e.body);
  process.exit(1);
});