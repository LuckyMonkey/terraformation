export const handler = async event => ({ paid: event.amount, currency: event.currency, order: event.order });
