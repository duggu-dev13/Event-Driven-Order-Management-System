const sf = require('../src/salesforce');

(async () => {
  try {
    const r = await sf.query('SELECT Id FROM Order_Item__c LIMIT 1');
    console.log('can query Order_Item__c ->', r.totalSize, 'rows');
  } catch (e) {
    console.log('query FAILED:', e.status, e.message);
  }
})();