@IsTest
private class OrderDashboardControllerTest {

    private static Order__c makeOrder(String extId, String status) {
        Order__c o = new Order__c(
            External_Id__c = extId, Customer_Name__c = 'Test', Customer_Email__c = 'test@example.com',
            Status__c = status, Total_Amount__c = 10, Placed_At__c = System.now());
        insert o;
        insert new Order_Item__c(
            Order__c = o.Id, External_Id__c = extId + ':1', Product_Id__c = 1,
            Product_Name__c = 'Widget', Quantity__c = 2, Unit_Price__c = 5);
        return o;
    }

    @IsTest
    static void filtersByStatus() {
        makeOrder('t-1', 'PAID');
        makeOrder('t-2', 'CANCELLED');
        Assert.areEqual(2, OrderDashboardController.getOrders('').size());
        List<Order__c> paid = OrderDashboardController.getOrders('PAID');
        Assert.areEqual(1, paid.size());
        Assert.areEqual('t-1', paid[0].External_Id__c);
    }

    @IsTest
    static void returnsItemsOfAnOrder() {
        Order__c o = makeOrder('t-3', 'PAID');
        List<Order_Item__c> items = OrderDashboardController.getOrderItems(o.Id);
        Assert.areEqual(1, items.size());
        Assert.areEqual('Widget', items[0].Product_Name__c);
    }

    @IsTest
    static void requestsAnActionOnAPaidOrder() {
        Order__c o = makeOrder('t-4', 'PAID');
        Test.startTest();
        OrderDashboardController.requestAction(o.Id, 'CANCEL');
        Test.stopTest();
        Assert.areEqual('CANCEL', [SELECT Pending_Action__c FROM Order__c WHERE Id = :o.Id].Pending_Action__c);
    }

    @IsTest
    static void rejectsActionOnAnUnpaidOrder() {
        Order__c o = makeOrder('t-5', 'PENDING_PAYMENT');
        try {
            OrderDashboardController.requestAction(o.Id, 'APPROVE');
            Assert.fail('Expected an exception');
        } catch (AuraHandledException e) {
            Assert.isTrue(e.getMessage().contains('PAID'));
        }
    }

    @IsTest
    static void rejectsASecondRequest() {
        Order__c o = makeOrder('t-6', 'PAID');
        OrderDashboardController.requestAction(o.Id, 'APPROVE');
        try {
            OrderDashboardController.requestAction(o.Id, 'CANCEL');
            Assert.fail('Expected an exception');
        } catch (AuraHandledException e) {
            Assert.isTrue(e.getMessage().contains('already in progress'));
        }
    }

    @IsTest
    static void rejectsAnUnknownAction() {
        Order__c o = makeOrder('t-7', 'PAID');
        try {
            OrderDashboardController.requestAction(o.Id, 'DELETE');
            Assert.fail('Expected an exception');
        } catch (AuraHandledException e) {
            Assert.isTrue(e.getMessage().contains('Unknown'));
        }
    }

    @IsTest
    static void validationRuleBlocksAPendingActionOnAnUnpaidOrder() {
        Order__c o = new Order__c(
            External_Id__c = 't-8', Customer_Name__c = 'Test', Status__c = 'PENDING_PAYMENT',
            Total_Amount__c = 1, Placed_At__c = System.now(), Pending_Action__c = 'APPROVE');
        try {
            insert o;
            Assert.fail('Expected the validation rule to block this');
        } catch (DmlException e) {
            Assert.isTrue(e.getMessage().contains('PAID'));
        }
    }
}