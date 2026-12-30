import { LightningElement } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import LightningConfirm from 'lightning/confirm';
import getOrders from '@salesforce/apex/OrderDashboardController.getOrders';
import getOrderItems from '@salesforce/apex/OrderDashboardController.getOrderItems';
import requestAction from '@salesforce/apex/OrderDashboardController.requestAction';

const POLL_MS = 8000;

export default class OrderDashboard extends LightningElement {
    statusFilter = '';
    orders = [];
    items = [];
    selectedId;
    error;
    isLoading = false;
    lastUpdated;
    timer;

    statusOptions = [
        { label: 'All statuses', value: '' },
        { label: 'Pending payment', value: 'PENDING_PAYMENT' },
        { label: 'Paid', value: 'PAID' },
        { label: 'Approved', value: 'APPROVED' },
        { label: 'Payment failed', value: 'PAYMENT_FAILED' },
        { label: 'Cancelled', value: 'CANCELLED' }
    ];

    columns = [
        { label: 'Order', fieldName: 'Name', initialWidth: 110 },
        { label: 'Customer', fieldName: 'Customer_Name__c' },
        { label: 'Status', fieldName: 'Status__c' },
        { label: 'Total', fieldName: 'Total_Amount__c', type: 'currency', cellAttributes: { alignment: 'left' } },
        {
            label: 'Placed', fieldName: 'Placed_At__c', type: 'date',
            typeAttributes: { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }
        },
        { label: 'Request', fieldName: 'pendingLabel' },
        { type: 'action', typeAttributes: { rowActions: this.getRowActions.bind(this) } }
    ];

    itemColumns = [
        { label: 'Item', fieldName: 'Name', initialWidth: 110 },
        { label: 'Product', fieldName: 'Product_Name__c' },
        { label: 'Quantity', fieldName: 'Quantity__c', type: 'number', cellAttributes: { alignment: 'left' } },
        { label: 'Unit price', fieldName: 'Unit_Price__c', type: 'currency', cellAttributes: { alignment: 'left' } }
    ];

    connectedCallback() {
        this.loadOrders();
        this.timer = setInterval(() => this.loadOrders(true), POLL_MS);
    }

    disconnectedCallback() {
        clearInterval(this.timer);
    }

    get selectedOrder() {
        return this.orders.find((o) => o.Id === this.selectedId);
    }
    get selectedRows() {
        return this.selectedId ? [this.selectedId] : [];
    }
    get hasOrders() {
        return this.orders.length > 0;
    }
    get detailTitle() {
        return this.selectedOrder ? `Order ${this.selectedOrder.Name}` : '';
    }
    get lastUpdatedText() {
        return this.lastUpdated ? `Updated ${this.lastUpdated.toLocaleTimeString()}` : '';
    }

    getRowActions(row, doneCallback) {
        if (row.Status__c === 'PAID' && !row.Pending_Action__c) {
            doneCallback([
                { label: 'Approve', name: 'APPROVE' },
                { label: 'Cancel order', name: 'CANCEL' }
            ]);
        } else {
            doneCallback([{ label: 'No actions available', name: 'none', disabled: true }]);
        }
    }

    async loadOrders(silent = false) {
        if (!silent) {
            this.isLoading = true;
        }
        try {
            const data = await getOrders({ status: this.statusFilter });
            this.orders = data.map((o) => ({
                ...o,
                pendingLabel: o.Pending_Action__c ? `${o.Pending_Action__c} requested` : ''
            }));
            this.error = undefined;
            this.lastUpdated = new Date();
            if (this.selectedId && !this.selectedOrder) {
                this.selectedId = undefined;
                this.items = [];
            }
        } catch (e) {
            this.error = this.errorText(e);
        } finally {
            this.isLoading = false;
        }
    }

    async loadItems() {
        try {
            this.items = await getOrderItems({ orderId: this.selectedId });
        } catch (e) {
            this.items = [];
            this.error = this.errorText(e);
        }
    }

    handleRefresh() {
        this.loadOrders();
        if (this.selectedId) {
            this.loadItems();
        }
    }

    handleStatusChange(event) {
        this.statusFilter = event.detail.value;
        this.loadOrders();
    }

    handleRowSelection(event) {
        const rows = event.detail.selectedRows;
        if (rows.length) {
            this.selectedId = rows[0].Id;
            this.loadItems();
        }
    }

    async handleRowAction(event) {
        const action = event.detail.action.name;
        const row = event.detail.row;
        if (action === 'none') {
            return;
        }
        if (action === 'CANCEL') {
            const ok = await LightningConfirm.open({
                message: `Cancel order ${row.Name}? Stock will be released and the payment refunded.`,
                variant: 'header',
                label: 'Cancel order',
                theme: 'warning'
            });
            if (!ok) {
                return;
            }
        }
        try {
            await requestAction({ orderId: row.Id, action });
            this.toast(
                'Request sent',
                `${action === 'APPROVE' ? 'Approval' : 'Cancellation'} requested for ${row.Name}.`,
                'success'
            );
        } catch (e) {
            this.toast('Could not send request', this.errorText(e), 'error');
        }
        await this.loadOrders(true);
    }

    toast(title, message, variant) {
        this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
    }

    errorText(e) {
        return (e && e.body && e.body.message) || (e && e.message) || 'Unknown error';
    }
}