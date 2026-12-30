public with sharing class OrderDashboardController {

    private static final Set<String> ACTIONS = new Set<String>{ 'APPROVE', 'CANCEL' };

    @AuraEnabled
    public static List<Order__c> getOrders(String status) {
        if (String.isBlank(status)) {
            return [
                SELECT Id, Name, External_Id__c, Customer_Name__c, Customer_Email__c,
                       Status__c, Total_Amount__c, Placed_At__c, Pending_Action__c
                FROM Order__c
                WITH USER_MODE
                ORDER BY Placed_At__c DESC NULLS LAST
                LIMIT 200
            ];
        }
        return [
            SELECT Id, Name, External_Id__c, Customer_Name__c, Customer_Email__c,
                   Status__c, Total_Amount__c, Placed_At__c, Pending_Action__c
            FROM Order__c
            WHERE Status__c = :status
            WITH USER_MODE
            ORDER BY Placed_At__c DESC NULLS LAST
            LIMIT 200
        ];
    }

    @AuraEnabled
    public static List<Order_Item__c> getOrderItems(Id orderId) {
        return [
            SELECT Id, Name, Product_Name__c, Quantity__c, Unit_Price__c
            FROM Order_Item__c
            WHERE Order__c = :orderId
            WITH USER_MODE
            ORDER BY Name
        ];
    }

    // Records the request on the order and publishes the event. Postgres decides the outcome.
    @AuraEnabled
    public static void requestAction(Id orderId, String action) {
        if (action == null || !ACTIONS.contains(action)) {
            throw fail('Unknown action.');
        }
        List<Order__c> rows = [
            SELECT Id, External_Id__c, Status__c, Pending_Action__c
            FROM Order__c
            WHERE Id = :orderId
            WITH USER_MODE
        ];
        if (rows.isEmpty()) {
            throw fail('Order not found.');
        }
        Order__c o = rows[0];
        if (o.Status__c != 'PAID') {
            throw fail('Actions are only available while the order is PAID.');
        }
        if (o.Pending_Action__c != null) {
            throw fail('A request is already in progress for this order.');
        }

        o.Pending_Action__c = action;
        try {
            Database.update(o, AccessLevel.USER_MODE);
        } catch (DmlException e) {
            throw fail(e.getDmlMessage(0));
        }

        // Publish After Commit: if anything above rolls back, no event goes out.
        Database.SaveResult sr = EventBus.publish(new Order_Action__e(
            Order_External_Id__c = o.External_Id__c,
            Action__c = action,
            Requested_By__c = UserInfo.getName()
        ));
        if (!sr.isSuccess()) {
            throw fail('Could not send the request. Please try again.');
        }
    }

    private static AuraHandledException fail(String message) {
        AuraHandledException e = new AuraHandledException(message);
        e.setMessage(message);
        return e;
    }
}