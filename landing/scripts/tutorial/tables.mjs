/** Vertical cut only: the panel's tables are wider than a phone, so cells get tighter and Payments and Orders keep only the columns the film talks about.
 *  A scenario with other needs sets `columns`, e.g. `{ payments: [2, 3, 4, 8] }` when the seller clicks in the last one. */
export async function fitTables(page, { payments = [2, 3, 4], orders = [2, 5, 6], testBadge = false } = {}) {
  const others = (keep) => `tr>:not([colspan],${keep.map((n) => `:nth-child(${n})`).join(',')})`;
  // Purchases made on camera are test ones; the badge would push the status off the screen.
  const badge = testBadge ? '' : 'table:has(th:nth-child(8)) td span.bg-amber-100{display:none!important}';
  // With the action column too, the email stays whole only in a smaller table with a status that wraps.
  const clicked = payments.includes(8) ? 'table:has(th:nth-child(8)){zoom:.85}table:has(th:nth-child(8)) td:nth-child(4) span{white-space:normal!important}' : '';
  // A date on one line would run off the screen.
  const dated = payments.includes(5) ? 'table:has(th:nth-child(8)) td:nth-child(5){white-space:normal!important;min-width:64px;max-width:76px}' : '';
  const cells = 'th,td{padding-left:3px!important;padding-right:3px!important}';
  // Elsewhere (the product list, seven columns too) only the padding shrinks.
  if (!page.url().includes('/dashboard/payments')) return page.addStyleTag({ content: cells });
  // Payments has 8 columns, Orders 7. The note under a refunded amount wraps, or it would push the status off the screen.
  await page.addStyleTag({ content: `table:has(th:nth-child(8)) ${others(payments)},table:has(th:nth-child(7):last-child) ${others(orders)}{display:none!important}${cells}table:has(th:nth-child(8)) td:nth-child(3){white-space:normal!important;min-width:96px;max-width:104px}table:has(th:nth-child(7):last-child) td{white-space:normal!important}${clicked}${dated}${badge}` });
}
