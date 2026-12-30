const sf = require('../src/salesforce');

const id = `diag-${Date.now()}`;

async function step(label, fn) {
  try {
    console.log(label, '-> OK', JSON.stringify(await fn()));
  } catch (e) {
    console.log(label, '-> FAILED', e.status, e.message);
  }
}

(async () => {
  await step('1 Order__c upsert', () =>
    sf.upsertByExternalId('Order__c', 'External_Id__c', id, {
      Customer_Name__c: 'Diag',
      Status__c: 'PAID',
      Total_Amount__c: 1,
      Placed_At__c: new Date().toISOString(),
    })
  );

  await step('2 Order_Item__c upsert', () =>
    sf.upsertByExternalId('Order_Item__c', 'External_Id__c', `${id}:1`, {
      Order__r: { External_Id__c: id },
      Product_Id__c: 1,
      Product_Name__c: 'Diag',
      Quantity__c: 1,
      Unit_Price__c: 1,
    })
  );

  await step('3 Integration_Log__c create', () =>
    sf.createRecord('Integration_Log__c', {
      Direction__c: 'OUTBOUND',
      Event_Type__c: 'diag',
      Result__c: 'RETRYING',
      Attempts__c: 1,
      Occurred_At__c: new Date().toISOString(),
    })
  );

  console.log(`\nCleanup: sf data delete record --sobject Order__c --where "External_Id__c=${id}" --target-org oms-dev`);
})();   