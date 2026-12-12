// Compare the reviewed basket, including changes that leave the total unchanged.
export function basketReview(items) {
  return items.map(i => [i.productId, i.quantity, i.unitPrice, i.fulfillmentSource])
    .sort(([a],[b]) => a.localeCompare(b));
}
