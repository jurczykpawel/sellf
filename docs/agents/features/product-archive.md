# Product archive

Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged.

### Product archive

"Delete" never removes sales records. `remove_product_as` (service role, row-locked) deletes a
product without history and archives one with orders, licenses, buyer access, subscriptions or
affiliate rules (`archived_at` set, `is_active=false`, enforced by `products_archived_not_active`).
`impact.orders` counts placed orders only; opened and abandoned checkouts are left out of the number but
still count as history (`hasHistory`), so such a product is archived. `DELETE /api/v1/products/:id?permanent=true` deletes only archived products; `payment_transactions`,
`payment_line_items`, `refund_requests` and `issued_licenses` use `ON DELETE SET NULL` and keep the
purchase-time `product_name` (orders, licenses, subscriptions). Bundle membership blocks archiving
and deletion (2BP01); `impact.bundleReferences` identifies the containing bundles. Active subscriptions
(trialing, active, past_due, incomplete), upcoming reservations and partner commissions also block a permanent delete
(55006); past reservations are detached, affiliate rules (append-only except during this delete,
`sellf.deleting_product`) are removed after the seller explicitly unlinks any containing bundles.
`restore_product_as` returns a product inactive. Archived products cannot become new bundle components;
`validate_bundle_item` and `replace_bundle_items` lock product rows in UUID order, conflicting with archival updates.
Existing bundle offers show every component through public membership plus restricted server-side metadata reads.
An archived product is invisible to the public (RLS, waitlist included) but its buyers keep the content:
RLS branch `owns_product_access`, `servesBuyerContent`, `/p/[slug]` reads it through the buyer session.
`GET /api/v1/products` hides archived products unless `status=archived`, so every admin picker
excludes them. Panel: `ProductRemoveDialog` (impact from `/deletion-impact`), "Archiwum" filter.
