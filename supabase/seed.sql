-- Seed data for Sellf Admin Panel
-- Sample products for testing different Sellf protection modes

-- Free storefront selection; no seller claims or product bindings required.
INSERT INTO public.storefront_config(published)
VALUES ('{"format":1,"templateId":"default","settingsByTemplate":{},"overridesByTemplate":{},"content":{},"tokens":null}')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.storefront_config_history(revision, operation, draft, published)
SELECT revision, 'legacy-import', draft, published FROM public.storefront_config WHERE revision = 0
ON CONFLICT (revision) DO NOTHING;

-- Premium entries start without credentials; local seed grants no template rights.
INSERT INTO public.template_credentials(template_id)
VALUES ('storefront-a'), ('storefront-b'), ('storefront-c')
ON CONFLICT (template_id) DO NOTHING;

-- Enable pgcrypto extension for password hashing
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ================================
-- DEMO ADMIN USER
-- ================================
-- Gets the admin role from the explicit admin_users insert below.
-- Credentials: demo@sellf.app / demo123

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, confirmation_token, recovery_token,
  email_change_token_new, email_change, email_change_token_current, reauthentication_token,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000000',
  'dddddddd-0000-4000-a000-000000000000',
  'authenticated',
  'authenticated',
  'demo@sellf.app',
  extensions.crypt('demo123', extensions.gen_salt('bf')),
  NOW(),
  '', '', '', '', '', '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Demo Admin"}'::jsonb,
  NOW(),
  NOW()
) ON CONFLICT DO NOTHING;

INSERT INTO auth.identities (
  provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
) VALUES (
  'dddddddd-0000-4000-a000-000000000000',
  'dddddddd-0000-4000-a000-000000000000',
  jsonb_build_object('sub', 'dddddddd-0000-4000-a000-000000000000', 'email', 'demo@sellf.app'),
  'email',
  NOW(),
  NOW(),
  NOW()
) ON CONFLICT DO NOTHING;

-- Demo administrator
INSERT INTO admin_users (user_id)
VALUES ('dddddddd-0000-4000-a000-000000000000')
ON CONFLICT DO NOTHING;

-- ================================
-- PENTEST REGRESSION: NON-ADMIN BUYER
-- ================================
-- Inserted AFTER the admin so the first-user-becomes-admin trigger has
-- already fired. Used by tests/api/pentest-regression.test.ts to assert
-- RLS and per-user access boundaries from a regular buyer's perspective.
-- Credentials: buyer@demo.sellf.app / demo1234

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, confirmation_token, recovery_token,
  email_change_token_new, email_change, email_change_token_current, reauthentication_token,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000000',
  'bbbbbbbb-0000-4000-a000-000000000000',
  'authenticated',
  'authenticated',
  'buyer@demo.sellf.app',
  extensions.crypt('demo1234', extensions.gen_salt('bf')),
  NOW(),
  '', '', '', '', '', '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Demo Buyer"}'::jsonb,
  NOW(),
  NOW()
) ON CONFLICT DO NOTHING;

INSERT INTO auth.identities (
  provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
) VALUES (
  'bbbbbbbb-0000-4000-a000-000000000000',
  'bbbbbbbb-0000-4000-a000-000000000000',
  jsonb_build_object('sub', 'bbbbbbbb-0000-4000-a000-000000000000', 'email', 'buyer@demo.sellf.app'),
  'email',
  NOW(),
  NOW(),
  NOW()
) ON CONFLICT DO NOTHING;

-- Insert shop configuration (singleton)
INSERT INTO shop_config (
  default_currency,
  shop_name,
  tax_rate,
  tax_mode,
  stripe_tax_rate_cache,
  logo_url,
  font_family,
  custom_settings,
  supabase_buyer_emails
) VALUES (
  'USD',
  'Sellf Demo Shop',
  0.23, -- 23% VAT (Polish default)
  'local', -- Default: Fixed VAT rate sent to Stripe per product
  '{}'::jsonb, -- Empty cache, populated on first local-mode checkout
  NULL, -- Upload logo to imgbb.com
  'system',
  -- The local stack sends Auth mail with the templates of supabase/config.toml, so they are current
  -- (keep equal to AUTH_EMAIL_TEMPLATES_VERSION, admin-panel/src/lib/auth/auth-email-templates.ts).
  '{"auth_email_templates_version": "2026.12.8"}'::jsonb,
  false -- Buyer transactional mail is handled by webhook integrations by default
)
ON CONFLICT DO NOTHING;

-- Insert sample products for testing
INSERT INTO products (
  name,
  slug,
  description,
  long_description,
  icon,
  image_url,
  thumbnail_url,
  price,
  currency,
  vat_rate,
  price_includes_vat,
  features,
  is_active,
  is_featured,
  is_listed,
  auto_grant_duration_days,
  success_redirect_url,
  pass_params_to_redirect
) VALUES
  (
    'Free Tutorial',
    'free-tutorial',
    'Free introductory tutorial - accessible to everyone.',
    'Complete introduction to our platform with step-by-step guidance. Perfect for beginners who want to get started quickly.',
    '📚',
    NULL,
    NULL,
    0,
    'USD',
    NULL,
    true,
    '[{"title": "What you''ll get", "items": ["30-minute video tutorial", "PDF guide", "Starter templates"]}]'::jsonb,
    true,
    true,
    true,
    NULL,
    '/checkout/premium-course',
    true
  ),
  (
    'Premium Course',
    'premium-course',
    'Advanced JavaScript course with exclusive content.',
    E'## Master Modern JavaScript

Deep dive into **modern JavaScript** with real-world projects. Learn advanced patterns, async programming, and build production-ready applications.

### What makes this course special?

- 🎯 **Project-based learning** - Build 3 real apps
- 💡 **Advanced concepts** - Closures, async/await, modules
- 🚀 **Production-ready** - Deploy to cloud platforms

> "Best JavaScript course I''ve taken. The projects are incredibly practical!" - Sarah K.

### Prerequisites

Basic JavaScript knowledge required. Familiarity with HTML/CSS recommended.',
    '🚀',
    NULL,
    NULL,
    49.99,
    'USD',
    NULL,
    true,
    '[{"title": "Course content", "items": ["12 hours of video", "20+ coding exercises", "Final capstone project", "Certificate of completion"]}, {"title": "Bonuses", "items": ["Source code access", "Private Discord community", "Monthly live Q&A"]}]'::jsonb,
    true,
    true,
    true,
    NULL,
    NULL,
    false
  ),
  (
    'Pro Toolkit',
    'pro-toolkit',
    'Professional development tools and templates.',
    'Complete collection of production-ready templates, UI components, and development tools to accelerate your workflow.',
    '🛠️',
    NULL,
    NULL,
    99.99,
    'USD',
    NULL,
    true,
    '[{"title": "What''s included", "items": ["50+ React components", "10 complete templates", "Figma design system", "VS Code snippets"]}, {"title": "Updates", "items": ["Lifetime access", "Free future updates", "Priority support"]}]'::jsonb,
    true,
    false,
    true,
    NULL,
    NULL,
    false
  ),
  (
    'VIP Masterclass',
    'vip-masterclass',
    'Exclusive masterclass with live Q&A sessions.',
    'Join elite developers in this intensive 6-week program. Direct mentorship, code reviews, and career guidance from industry experts.',
    '👨‍🏫',
    NULL,
    NULL,
    199.99,
    'USD',
    NULL,
    true,
    '[{"title": "Program details", "items": ["6 live sessions (2h each)", "Personal code reviews", "Career coaching", "Small group (max 10 people)"]}, {"title": "Bonus access", "items": ["All course materials", "Pro toolkit included", "Alumni network", "Job board access"]}]'::jsonb,
    true,
    true,
    false,
    NULL,
    NULL,
    false
  ),
  (
    'Enterprise Package',
    'enterprise-package',
    'Full enterprise solution with priority support.',
    'Complete white-label solution with dedicated support, custom integrations, and SLA guarantees for large organizations.',
    '🏢',
    NULL,
    NULL,
    499.99,
    'USD',
    NULL,
    true,
    '[{"title": "Enterprise features", "items": ["Unlimited team seats", "Custom branding", "SSO integration", "Dedicated account manager"]}, {"title": "Support & SLA", "items": ["24/7 priority support", "99.9% uptime guarantee", "Custom integrations", "Quarterly business reviews"]}]'::jsonb,
    true,
    false,
    true,
    3,
    NULL,
    false
  );

-- ================================
-- PWYW (Pay What You Want) PRODUCTS
-- ================================

-- PWYW with free option (custom_price_min = 0) — customer can get it for $0
INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  allow_custom_price, custom_price_min, show_price_presets, custom_price_presets
) VALUES (
  'Community Guide',
  'community-guide',
  'Pay what you want — or get it for free!',
  E'## Community JavaScript Guide\n\nA community-driven guide to modern JavaScript patterns. **Pay what you think it''s worth** — even $0 is fine!\n\n### Why free?\n\nWe believe knowledge should be accessible. If you find value, consider supporting the project.\n\n- 📖 100+ pages of patterns\n- 🔄 Regular updates\n- 💬 Community forum access',
  '🤝',
  19.99,
  'USD',
  NULL,
  true,
  '[{"title": "What you get", "items": ["100+ page guide (PDF)", "Code examples repository", "Community forum access"]}, {"title": "Pay what you want", "items": ["Free option available", "Suggested price: $19.99", "Support the project if you can"]}]'::jsonb,
  true,
  true,
  true,
  true,
  0,
  true,
  '[0, 10, 20]'
);

-- PWYW with minimum > 0 (standard PWYW, no free option)
INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  allow_custom_price, custom_price_min, show_price_presets, custom_price_presets
) VALUES (
  'Design System Bundle',
  'design-system-bundle',
  'Pay what you want — minimum $5.',
  E'## Complete Design System Bundle\n\nProfessional design system with Figma files, React components, and documentation.\n\n### Flexible pricing\n\nChoose your price starting from $5. The suggested price reflects the value we believe this bundle provides.\n\n- 🎨 Figma design tokens\n- ⚛️ React component library\n- 📐 Responsive grid system',
  '🎨',
  29.99,
  'USD',
  NULL,
  true,
  '[{"title": "Bundle includes", "items": ["Figma design system", "50+ React components", "Typography scale", "Color system"]}, {"title": "Pricing", "items": ["Minimum: $5.00", "Suggested: $29.99", "You choose the price"]}]'::jsonb,
  true,
  false,
  true,
  true,
  5,
  true,
  '[5, 15, 30]'
);

-- Tip-jar checkout template demo product.
-- PWYW forced by the template; presets nudge toward small donations.
INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  allow_custom_price, custom_price_min, show_price_presets, custom_price_presets,
  checkout_template, sales_mode
) VALUES (
  'Postaw mi kawę',
  'postaw-mi-kawe',
  'Wesprzyj projekt symboliczną kwotą.',
  E'## Dziękuję za wsparcie\n\nKażda kwota pomaga utrzymać projekt przy życiu i daje motywację do publikowania kolejnych materiałów. ☕',
  '☕',
  5,
  'USD',
  NULL,
  true,
  '[]'::jsonb,
  true,
  false,
  true,
  true,
  1,
  true,
  '[3, 5, 10, 25]',
  'tip-jar', 'direct'
);

-- Insert sample order bumps (multi-bump: premium-course has 3, vip-masterclass has 2)
-- Bump 1: Add Pro Toolkit to Premium Course for $29.99 (Huge discount!)
INSERT INTO order_bumps (
  main_product_id, 
  bump_product_id, 
  bump_price, 
  bump_title, 
  bump_description, 
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'premium-course'),
  (SELECT id FROM products WHERE slug = 'pro-toolkit'),
  29.99,
  '🚀 Add the Pro Toolkit for just $29.99!',
  'Get professional development templates and tools worth $99.99. One-time offer!',
  true,
  1
);

-- Bump 2: Add VIP Masterclass to Premium Course for $149.99 (multi-bump demo, with urgency timer)
INSERT INTO order_bumps (
  main_product_id,
  bump_product_id,
  bump_price,
  bump_title,
  bump_description,
  is_active,
  display_order,
  urgency_duration_minutes
) VALUES (
  (SELECT id FROM products WHERE slug = 'premium-course'),
  (SELECT id FROM products WHERE slug = 'vip-masterclass'),
  149.99,
  '👨‍🏫 Add VIP Masterclass — 6 live sessions!',
  'Get direct mentorship, code reviews, and career coaching. Normally $199.99 — save $50!',
  true,
  2,
  30
);

-- Bump 3: Add Enterprise Package to Premium Course for $349.99 (multi-bump demo)
INSERT INTO order_bumps (
  main_product_id,
  bump_product_id,
  bump_price,
  bump_title,
  bump_description,
  is_active,
  display_order,
  access_duration_days
) VALUES (
  (SELECT id FROM products WHERE slug = 'premium-course'),
  (SELECT id FROM products WHERE slug = 'enterprise-package'),
  349.99,
  '🏢 Add Enterprise Package — unlimited team seats',
  'White-label solution with dedicated support and custom integrations. Normally $499.99 — save $150! (30-day trial)',
  true,
  3,
  30
);

-- Bump 4: Add Enterprise Package to VIP Masterclass for $199.99
INSERT INTO order_bumps (
  main_product_id, 
  bump_product_id, 
  bump_price, 
  bump_title, 
  bump_description, 
  is_active,
  access_duration_days
) VALUES (
  (SELECT id FROM products WHERE slug = 'vip-masterclass'),
  (SELECT id FROM products WHERE slug = 'enterprise-package'),
  199.99,
  '🏢 Upgrade to Enterprise Status',
  'Add priority support and full enterprise solutions. Save $300 instantly! (Special 7-day access)',
  true,
  7
);

-- Bump 5: Add Pro Toolkit to VIP Masterclass for $49.99 (multi-bump demo)
INSERT INTO order_bumps (
  main_product_id,
  bump_product_id,
  bump_price,
  bump_title,
  bump_description,
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'vip-masterclass'),
  (SELECT id FROM products WHERE slug = 'pro-toolkit'),
  49.99,
  '🛠️ Add Pro Toolkit — 50+ React components',
  'Professional templates, UI components, and VS Code snippets. Normally $99.99 — half price!',
  true,
  2
);

-- Insert sample coupons
-- 1. General percentage discount (Welcome coupon)
INSERT INTO coupons (code, name, discount_type, discount_value, usage_limit_global, is_active) 
VALUES ('WELCOME10', 'Welcome 10% Off', 'percentage', 10, 1000, true);

-- 2. Fixed amount discount ($50 off)
INSERT INTO coupons (code, name, discount_type, discount_value, currency, is_active) 
VALUES ('SAVE50', '$50 Savings', 'fixed', 50, 'USD', true);

-- 3. Email-specific exclusive coupon (targeted offer)
INSERT INTO coupons (code, name, discount_type, discount_value, allowed_emails, is_active) 
VALUES ('EXCLUSIVE90', 'VIP 90% Discount', 'percentage', 90, '["vip@example.com", "admin@example.com"]'::jsonb, true);

-- 4. Product-specific coupon
INSERT INTO coupons (code, name, discount_type, discount_value, allowed_product_ids, is_active) 
VALUES ('COURSE20', 'Course Special 20%', 'percentage', 20, (SELECT jsonb_build_array(id) FROM products WHERE slug = 'premium-course'), true);

-- Insert sample webhook data
-- 1. Sample Webhook Endpoint
-- The sample secret is inserted readable, like one saved by an earlier version;
-- the application encrypts it in place (src/lib/webhooks/signing-secret.ts).
INSERT INTO webhook_endpoints (id, url, events, description, is_active, secret)
VALUES (
  '88888888-8888-4888-a888-888888888888',
  'https://sellf-test-endpoint.invalid/hook',  -- reserved name (RFC 6761): local purchases never leave the machine
  ARRAY['purchase.completed', 'lead.captured'],
  'Zapier CRM Integration',
  true,
  replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')  -- Generates unique hex secret
);

-- 2. Sample Webhook Logs (Updated schema: status, http_status)
-- Success Log
INSERT INTO webhook_logs (endpoint_id, event_type, payload, status, http_status, response_body, duration_ms, created_at)
VALUES (
  '88888888-8888-4888-a888-888888888888',
  'purchase.completed',
  '{"event": "purchase.completed", "data": {"email": "success@example.com", "amount": 4900}}'::jsonb,
  'success',
  200,
  '{"status": "ok", "message": "Received"}',
  150,
  NOW() - INTERVAL '1 hour'
);

-- Failed Log (Server Error)
INSERT INTO webhook_logs (endpoint_id, event_type, payload, status, http_status, response_body, error_message, duration_ms, created_at)
VALUES (
  '88888888-8888-4888-a888-888888888888',
  'purchase.completed',
  '{"event": "purchase.completed", "data": {"email": "error@example.com", "amount": 9900}}'::jsonb,
  'failed',
  500,
  'Internal Server Error',
  'HTTP 500',
  2500,
  NOW() - INTERVAL '30 minutes'
);

-- Failed Log (Network Timeout)
INSERT INTO webhook_logs (endpoint_id, event_type, payload, status, http_status, response_body, error_message, duration_ms, created_at)
VALUES (
  '88888888-8888-4888-a888-888888888888',
  'lead.captured',
  '{"event": "lead.captured", "data": {"email": "lead@example.com"}}'::jsonb,
  'failed',
  0,
  NULL,
  'Request timed out (5s)',
  5001,
  NOW() - INTERVAL '5 minutes'
);

-- Insert sample Categories
INSERT INTO categories (name, slug, description) VALUES
('Courses', 'courses', 'Educational video courses and tutorials'),
('Tools', 'tools', 'Software tools and utilities'),
('Templates', 'templates', 'Ready-to-use templates for developers'),
('Bundles', 'bundles', 'Value packages with multiple products');

-- Insert sample Tags
INSERT INTO tags (name, slug) VALUES
('JavaScript', 'javascript'),
('React', 'react'),
('Bestseller', 'bestseller'),
('New', 'new'),
('Free', 'free');

-- Assign Categories to Products
INSERT INTO product_categories (product_id, category_id) VALUES
((SELECT id FROM products WHERE slug = 'free-tutorial'), (SELECT id FROM categories WHERE slug = 'courses')),
((SELECT id FROM products WHERE slug = 'premium-course'), (SELECT id FROM categories WHERE slug = 'courses')),
((SELECT id FROM products WHERE slug = 'vip-masterclass'), (SELECT id FROM categories WHERE slug = 'courses')),
((SELECT id FROM products WHERE slug = 'pro-toolkit'), (SELECT id FROM categories WHERE slug = 'tools')),
((SELECT id FROM products WHERE slug = 'pro-toolkit'), (SELECT id FROM categories WHERE slug = 'templates')),
((SELECT id FROM products WHERE slug = 'enterprise-package'), (SELECT id FROM categories WHERE slug = 'bundles'));

-- Assign Tags to Products
INSERT INTO product_tags (product_id, tag_id) VALUES
((SELECT id FROM products WHERE slug = 'free-tutorial'), (SELECT id FROM tags WHERE slug = 'free')),
((SELECT id FROM products WHERE slug = 'free-tutorial'), (SELECT id FROM tags WHERE slug = 'javascript')),
((SELECT id FROM products WHERE slug = 'premium-course'), (SELECT id FROM tags WHERE slug = 'javascript')),
((SELECT id FROM products WHERE slug = 'premium-course'), (SELECT id FROM tags WHERE slug = 'react')),
((SELECT id FROM products WHERE slug = 'premium-course'), (SELECT id FROM tags WHERE slug = 'bestseller')),
((SELECT id FROM products WHERE slug = 'pro-toolkit'), (SELECT id FROM tags WHERE slug = 'new')),
((SELECT id FROM products WHERE slug = 'vip-masterclass'), (SELECT id FROM tags WHERE slug = 'bestseller'));

-- ================================
-- SAMPLE USERS & PAYMENT TRANSACTIONS (Multi-Currency)
-- ================================
-- Purpose: Seed data for testing currency conversion feature
-- Creates users and transactions in USD, EUR, and PLN

-- Create sample users for payment history
DO $$
DECLARE
  user1_id UUID;
  user2_id UUID;
  user3_id UUID;
  premium_product_id UUID;
  pro_toolkit_id UUID;
  vip_masterclass_id UUID;
BEGIN
  -- Get product IDs
  SELECT id INTO premium_product_id FROM products WHERE slug = 'premium-course';
  SELECT id INTO pro_toolkit_id FROM products WHERE slug = 'pro-toolkit';
  SELECT id INTO vip_masterclass_id FROM products WHERE slug = 'vip-masterclass';

  -- User 1: US Customer (USD transactions)
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, confirmation_token, recovery_token,
    email_change_token_new, email_change, email_change_token_current, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    'aaaaaaaa-1111-4111-a111-111111111111',
    'authenticated',
    'authenticated',
    'john.doe@example.com',
    extensions.crypt('password123', extensions.gen_salt('bf')),
    NOW(),
    '', '', '', '', '', '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"John Doe"}'::jsonb,
    NOW(),
    NOW()
  ) RETURNING id INTO user1_id;

  -- Create identity for User 1
  INSERT INTO auth.identities (
    provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) VALUES (
    'aaaaaaaa-1111-4111-a111-111111111111',
    'aaaaaaaa-1111-4111-a111-111111111111',
    jsonb_build_object('sub', 'aaaaaaaa-1111-4111-a111-111111111111', 'email', 'john.doe@example.com'),
    'email',
    NOW(),
    NOW(),
    NOW()
  );

  -- User 2: EU Customer (EUR transactions)
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, confirmation_token, recovery_token,
    email_change_token_new, email_change, email_change_token_current, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    'bbbbbbbb-2222-4222-a222-222222222222',
    'authenticated',
    'authenticated',
    'maria.schmidt@example.com',
    extensions.crypt('password123', extensions.gen_salt('bf')),
    NOW(),
    '', '', '', '', '', '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Maria Schmidt"}'::jsonb,
    NOW(),
    NOW()
  ) RETURNING id INTO user2_id;

  -- Create identity for User 2
  INSERT INTO auth.identities (
    provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) VALUES (
    'bbbbbbbb-2222-4222-a222-222222222222',
    'bbbbbbbb-2222-4222-a222-222222222222',
    jsonb_build_object('sub', 'bbbbbbbb-2222-4222-a222-222222222222', 'email', 'maria.schmidt@example.com'),
    'email',
    NOW(),
    NOW(),
    NOW()
  );

  -- User 3: PL Customer (PLN transactions)
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, confirmation_token, recovery_token,
    email_change_token_new, email_change, email_change_token_current, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    'cccccccc-3333-4333-a333-333333333333',
    'authenticated',
    'authenticated',
    'anna.kowalska@example.com',
    extensions.crypt('password123', extensions.gen_salt('bf')),
    NOW(),
    '', '', '', '', '', '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Anna Kowalska"}'::jsonb,
    NOW(),
    NOW()
  ) RETURNING id INTO user3_id;

  -- Create identity for User 3
  INSERT INTO auth.identities (
    provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) VALUES (
    'cccccccc-3333-4333-a333-333333333333',
    'cccccccc-3333-4333-a333-333333333333',
    jsonb_build_object('sub', 'cccccccc-3333-4333-a333-333333333333', 'email', 'anna.kowalska@example.com'),
    'email',
    NOW(),
    NOW(),
    NOW()
  );

  -- Insert payment transactions in EUR (john.doe has no transactions for OTO testing)
  INSERT INTO payment_transactions (
    session_id, user_id, product_id, customer_email, amount, currency,
    status, stripe_payment_intent_id, created_at, fulfillment_pending
  ) VALUES
  ('cs_test_eur_001', user2_id, premium_product_id, 'maria.schmidt@example.com', 45.99, 'EUR', 'completed', 'pi_eur_001', NOW() - INTERVAL '6 days', false),
  ('cs_test_eur_002', user2_id, pro_toolkit_id, 'maria.schmidt@example.com', 89.99, 'EUR', 'completed', 'pi_eur_002', NOW() - INTERVAL '4 days', false),
  ('cs_test_eur_003', user2_id, vip_masterclass_id, 'maria.schmidt@example.com', 179.99, 'EUR', 'completed', 'pi_eur_003', NOW() - INTERVAL '1 day', false);

  -- Insert payment transactions in PLN
  INSERT INTO payment_transactions (
    session_id, user_id, product_id, customer_email, amount, currency,
    status, stripe_payment_intent_id, created_at, fulfillment_pending
  ) VALUES
  ('cs_test_pln_001', user3_id, premium_product_id, 'anna.kowalska@example.com', 199.99, 'PLN', 'completed', 'pi_pln_001', NOW() - INTERVAL '8 days', false),
  ('cs_test_pln_002', user3_id, pro_toolkit_id, 'anna.kowalska@example.com', 399.99, 'PLN', 'completed', 'pi_pln_002', NOW() - INTERVAL '3 days', false),
  ('cs_test_pln_003', user3_id, vip_masterclass_id, 'anna.kowalska@example.com', 799.99, 'PLN', 'completed', 'pi_pln_003', NOW(), false);

  UPDATE public.payment_transactions
  SET order_details = '{"buyer":{"v":1,"first_name":"Anna","last_name":"Kowalska","full_name":"Anna Kowalska","needs_invoice":true,"nip":"5260250274","company_name":"Pracownia Cyfrowa Sp. z o.o.","address":"ul. Prosta 20","city":"Warszawa","postal_code":"00-850","country":"PL","terms_accepted":true,"source":"checkout","saved_at":"2026-10-22T10:00:00Z"}}'::jsonb
  WHERE session_id = 'cs_test_pln_001';

  -- A superseded checkout remains in the transaction history.
  INSERT INTO payment_transactions (
    session_id, product_id, customer_email, amount, currency, status, metadata
  ) VALUES (
    'cs_test_superseded_example', premium_product_id, 'checkout.history@example.com',
    4599, 'EUR', 'abandoned', '{"checkout_state":"superseded"}'::jsonb
  );

  -- Grant product access to users (excluding john.doe for OTO testing)
  -- grant_source: how each access was obtained (shown in the admin Orders list).
  INSERT INTO user_product_access (user_id, product_id, access_granted_at, grant_source)
  VALUES
  (user2_id, premium_product_id, NOW() - INTERVAL '6 days', 'purchase'),
  (user2_id, pro_toolkit_id, NOW() - INTERVAL '4 days', 'purchase'),
  (user2_id, vip_masterclass_id, NOW() - INTERVAL '1 day', 'manual'),
  (user3_id, premium_product_id, NOW() - INTERVAL '8 days', 'purchase'),
  (user3_id, pro_toolkit_id, NOW() - INTERVAL '3 days', 'purchase'),
  (user3_id, vip_masterclass_id, NOW(), 'manual');

  -- Note: demo@sellf.app is the admin (inserted first in seed, trigger assigns admin role).
  -- john.doe@example.com, maria.schmidt@example.com, anna.kowalska@example.com are regular users.

END $$;

-- ================================
-- OTO (One-Time Offer) SAMPLE DATA
-- ================================
-- Purpose: Seed data for testing OTO functionality
-- These offers demonstrate the OTO system in action

-- OTO 1: After buying "Premium Course" → offer "Pro Toolkit" at 30% off for 15 minutes
INSERT INTO oto_offers (
  source_product_id,
  oto_product_id,
  discount_type,
  discount_value,
  duration_minutes,
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'premium-course'),
  (SELECT id FROM products WHERE slug = 'pro-toolkit'),
  'percentage',
  30,
  15,
  true,
  1
);

-- OTO 2: After buying "Pro Toolkit" → offer "VIP Masterclass" at $50 off for 30 minutes
INSERT INTO oto_offers (
  source_product_id,
  oto_product_id,
  discount_type,
  discount_value,
  duration_minutes,
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'pro-toolkit'),
  (SELECT id FROM products WHERE slug = 'vip-masterclass'),
  'fixed',
  50,
  30,
  true,
  1
);

-- OTO 3: After buying "VIP Masterclass" → offer "Enterprise Package" at 40% off for 10 minutes (urgency!)
INSERT INTO oto_offers (
  source_product_id,
  oto_product_id,
  discount_type,
  discount_value,
  duration_minutes,
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'vip-masterclass'),
  (SELECT id FROM products WHERE slug = 'enterprise-package'),
  'percentage',
  40,
  10,
  true,
  1
);

-- ================================
-- TEST PRODUCTS FOR REDIRECT SCENARIOS
-- ================================
-- Purpose: 5 products for testing different redirect configurations
--
-- 1. test-oto-active      → OTO enabled, redirects to OTO product
-- 2. test-product-redirect → Redirect to internal product page
-- 3. test-custom-redirect  → Redirect to external URL
-- 4. test-oto-owned        → OTO enabled but john.doe owns OTO product (skip scenario)
-- 5. test-no-redirect      → No OTO, no redirect (plain product)

-- Test Product 1: OTO Active (no redirect, has OTO offer)
INSERT INTO products (
  name, slug, description, icon, price, currency, vat_rate, price_includes_vat,
  features, is_active, success_redirect_url, pass_params_to_redirect
) VALUES (
  'Test OTO Active',
  'test-oto-active',
  'Product with active OTO offer. After purchase, shows OTO for Test OTO Target product.',
  '🎯',
  19.99,
  'USD',
  NULL,
  true,
  '[{"title": "Test scenario", "items": ["OTO enabled", "No redirect URL", "Shows OTO offer after purchase"]}]'::jsonb,
  true,
  NULL,
  false
);

-- Test Product 2: Product Redirect (internal redirect to another product)
INSERT INTO products (
  name, slug, description, icon, price, currency, vat_rate, price_includes_vat,
  features, is_active, success_redirect_url, pass_params_to_redirect
) VALUES (
  'Test Product Redirect',
  'test-product-redirect',
  'Product that redirects to another product page after purchase.',
  '🔄',
  29.99,
  'USD',
  NULL,
  true,
  '[{"title": "Test scenario", "items": ["No OTO", "Redirects to /p/premium-course", "Internal redirect"]}]'::jsonb,
  true,
  '/p/premium-course',
  true
);

-- Test Product 3: Custom Redirect (external URL)
INSERT INTO products (
  name, slug, description, icon, price, currency, vat_rate, price_includes_vat,
  features, is_active, success_redirect_url, pass_params_to_redirect
) VALUES (
  'Test Custom Redirect',
  'test-custom-redirect',
  'Product that redirects to external URL after purchase.',
  '🌐',
  39.99,
  'USD',
  NULL,
  true,
  '[{"title": "Test scenario", "items": ["No OTO", "Redirects to https://google.com", "External redirect with params"]}]'::jsonb,
  true,
  'https://google.com',
  true
);

-- Test Product 4: OTO Owned (john.doe already has the OTO product)
INSERT INTO products (
  name, slug, description, icon, price, currency, vat_rate, price_includes_vat,
  features, is_active, success_redirect_url, pass_params_to_redirect
) VALUES (
  'Test OTO Owned',
  'test-oto-owned',
  'Product with OTO, but john.doe already owns the OTO target. OTO should be skipped.',
  '✅',
  24.99,
  'USD',
  NULL,
  true,
  '[{"title": "Test scenario", "items": ["OTO configured", "john.doe owns OTO product", "OTO should be SKIPPED", "No redirect"]}]'::jsonb,
  true,
  NULL,
  false
);

-- Test Product 5: No Redirect (plain product, no OTO, no redirect)
INSERT INTO products (
  name, slug, description, icon, price, currency, vat_rate, price_includes_vat,
  features, is_active, success_redirect_url, pass_params_to_redirect
) VALUES (
  'Test No Redirect',
  'test-no-redirect',
  'Plain product without any OTO or redirect. Shows success page and redirects to product page.',
  '📦',
  14.99,
  'USD',
  NULL,
  true,
  '[{"title": "Test scenario", "items": ["No OTO", "No redirect URL", "Stays on success page", "Countdown to product page"]}]'::jsonb,
  true,
  NULL,
  false
);

-- Target product for OTO offers (cheap product that john.doe will own)
INSERT INTO products (
  name, slug, description, icon, price, currency, vat_rate, price_includes_vat,
  features, is_active, success_redirect_url, pass_params_to_redirect
) VALUES (
  'Test OTO Target',
  'test-oto-target',
  'This product is offered as OTO for other test products.',
  '🎁',
  9.99,
  'USD',
  NULL,
  true,
  '[{"title": "OTO Target", "items": ["Used as OTO offer", "Discounted in OTO flow"]}]'::jsonb,
  true,
  NULL,
  false
);

-- OTO Offer: test-oto-active → test-oto-target (20% off, 15 min)
INSERT INTO oto_offers (
  source_product_id,
  oto_product_id,
  discount_type,
  discount_value,
  duration_minutes,
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'test-oto-active'),
  (SELECT id FROM products WHERE slug = 'test-oto-target'),
  'percentage',
  20,
  15,
  true,
  1
);

-- OTO Offer: test-oto-owned → test-oto-target (same OTO target that john.doe owns)
INSERT INTO oto_offers (
  source_product_id,
  oto_product_id,
  discount_type,
  discount_value,
  duration_minutes,
  is_active,
  display_order
) VALUES (
  (SELECT id FROM products WHERE slug = 'test-oto-owned'),
  (SELECT id FROM products WHERE slug = 'test-oto-target'),
  'percentage',
  25,
  20,
  true,
  1
);

-- ================================
-- VARIANT GROUP DEMO: PWYW + Standard
-- ================================
-- A variant selector group for manual testing of the /v/[groupId] page.
-- Includes 2 PWYW products and 1 fixed-price product.

INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  allow_custom_price, custom_price_min, show_price_presets, custom_price_presets
) VALUES (
  'Starter Pack',
  'variant-demo-starter',
  'Świetny punkt startowy — zapłać ile chcesz.',
  E'## Starter Pack\n\nIdealne wprowadzenie do naszych zasobów. Zapłać ile chcesz, minimum $5.\n\n- 📚 Wprowadzenie do kursu\n- 🎯 Checklisty PDF\n- 💬 Dostęp do społeczności',
  '🌱',
  19.00,
  'PLN',
  NULL,
  true,
  '[{"title": "Zawiera", "items": ["Materiały PDF", "Checklisty", "Dostęp do grupy"]}]'::jsonb,
  true,
  false,
  true,
  true,
  5,
  true,
  '[5, 10, 19]'
);

INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  allow_custom_price, custom_price_min, show_price_presets, custom_price_presets
) VALUES (
  'Pro Pack',
  'variant-demo-pro',
  'Pełny pakiet dla zaawansowanych — zapłać ile chcesz.',
  E'## Pro Pack\n\nKompletny zestaw dla profesjonalistów. Zapłać od $15 — sugerowana cena to $49.\n\n- 🎓 Pełny kurs wideo\n- 🛠️ Szablony projektów\n- 🔐 Dożywotni dostęp\n- 👥 Mentoring Q&A',
  '🚀',
  49.00,
  'PLN',
  NULL,
  true,
  '[{"title": "Zawiera", "items": ["Kurs wideo (8h)", "Szablony projektów", "Q&A z mentorem", "Dożywotni dostęp"]}]'::jsonb,
  true,
  true,
  true,
  true,
  15,
  true,
  '[15, 30, 49]'
);

INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  allow_custom_price, custom_price_min
) VALUES (
  'Enterprise Pack',
  'variant-demo-enterprise',
  'Licencja zespołowa — stała cena.',
  E'## Enterprise Pack\n\nLicencja dla zespołów do 10 osób. Stała cena, bez niespodzianek.\n\n- 🏢 10 stanowisk\n- 📊 Panel analityczny\n- 🔧 Wsparcie techniczne\n- 📑 Faktura VAT',
  '🏢',
  199.00,
  'PLN',
  NULL,
  true,
  '[{"title": "Zawiera", "items": ["10 licencji", "Panel analityczny", "Wsparcie email", "Faktura VAT"]}]'::jsonb,
  true,
  false,
  true,
  false,
  NULL
);

INSERT INTO variant_groups (name, slug, is_active)
VALUES ('Pakiety dostępu', 'pakiety-dostepu', true);

INSERT INTO product_variant_groups (group_id, product_id, variant_name, display_order, is_featured)
VALUES
  (
    (SELECT id FROM variant_groups WHERE slug = 'pakiety-dostepu'),
    (SELECT id FROM products WHERE slug = 'variant-demo-starter'),
    'Starter',
    0,
    false
  ),
  (
    (SELECT id FROM variant_groups WHERE slug = 'pakiety-dostepu'),
    (SELECT id FROM products WHERE slug = 'variant-demo-pro'),
    'Pro',
    1,
    true
  ),
  (
    (SELECT id FROM variant_groups WHERE slug = 'pakiety-dostepu'),
    (SELECT id FROM products WHERE slug = 'variant-demo-enterprise'),
    'Enterprise',
    2,
    false
  );

-- Give john.doe access to test-oto-target (so OTO will be skipped for test-oto-owned)
INSERT INTO user_product_access (user_id, product_id, access_granted_at, grant_source)
VALUES (
  'aaaaaaaa-1111-4111-a111-111111111111', -- john.doe's UUID
  (SELECT id FROM products WHERE slug = 'test-oto-target'),
  NOW() - INTERVAL '7 days',
  'manual'
);
-- ========================================================
-- Subscription products (subscriptions MVP)
-- ========================================================

-- Monthly subscription example
INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_featured, is_listed,
  product_type, billing_interval, billing_interval_count, recurring_price, trial_days
) VALUES (
  'Pro Membership',
  'pro-membership-monthly',
  'Monthly subscription with full library access.',
  E'## Pro Membership\n\nFull access to the entire content library, refreshed weekly. Cancel anytime.\n\n- 40+ courses\n- New material every week\n- Discord community access\n- 14-day free trial',
  '⭐',
  0,
  'PLN',
  NULL,
  true,
  '[{"title": "Subskrypcja Pro", "items": ["Pełny dostęp do 40+ kursów", "Nowe materiały co tydzień", "Discord community", "Anuluj w każdej chwili"]}]'::jsonb,
  true,
  true,
  true,
  'subscription',
  'month',
  1,
  49.00,
  14
);

-- Yearly subscription example (no trial)
INSERT INTO products (
  name, slug, description, long_description, icon, price, currency,
  vat_rate, price_includes_vat, features, is_active, is_listed,
  product_type, billing_interval, billing_interval_count, recurring_price
) VALUES (
  'Pro Membership Yearly',
  'pro-membership-yearly',
  'Annual subscription, save 17% vs monthly.',
  E'## Pro Membership Yearly\n\nSame benefits as monthly, billed once per year. Save 17% vs monthly billing.',
  '🏆',
  0,
  'PLN',
  NULL,
  true,
  '[{"title": "Subskrypcja roczna", "items": ["Wszystko z planu miesięcznego", "Zniżka 17% vs plan miesięczny", "Płatność raz w roku"]}]'::jsonb,
  true,
  true,
  'subscription',
  'year',
  1,
  490.00
);

-- Coupon: founders 30% off forever
INSERT INTO coupons (
  code, name, discount_type, discount_value, is_active,
  duration, allowed_product_ids
) VALUES (
  'FOUNDERS30',
  'Founders Forever Discount',
  'percentage',
  30,
  true,
  'forever',
  '[]'::jsonb
);

-- Coupon: welcome 50% off first 3 months
INSERT INTO coupons (
  code, name, discount_type, discount_value, is_active,
  duration, duration_in_months, allowed_product_ids
) VALUES (
  'WELCOME50',
  'Welcome Discount (3 months)',
  'percentage',
  50,
  true,
  'repeating',
  3,
  '[]'::jsonb
);

-- Funnel demo: source → OTO upsell (with countdown) → downsell on decline.
INSERT INTO products (name, slug, description, long_description, icon, price, currency, is_active, is_listed, checkout_template) VALUES
  ('Funnel Mini PDF', 'funnel-mini-pdf', 'Lead magnet PDF that triggers the OTO funnel.', 'Krótki PDF z 7 wskazówkami. Po zakupie zobaczysz ofertę OTO.', '📄', 19.99, 'USD', true, true, 'default'),
  ('Funnel Premium Course', 'funnel-premium-course', 'Pełen kurs — OTO checkout z licznikiem i przyciskiem "Nie, dziękuję".', E'## Premium Course\n\n10 modułów wideo, ćwiczenia, materiały PDF. Po zakupie Mini PDF zobaczysz tę ofertę z 30%% zniżką przez 15 minut.', '🎓', 99.99, 'USD', true, false, 'oto'),
  ('Funnel Toolkit', 'funnel-toolkit', 'Tańsza alternatywa pokazywana po odrzuceniu OTO.', 'Same templates i checklisty — bez modułów wideo. 50%% zniżki gdy klient odrzuci Premium Course.', '🧰', 29.99, 'USD', true, false, 'oto');

INSERT INTO oto_offers (
  source_product_id, oto_product_id,
  discount_type, discount_value, duration_minutes,
  downsell_product_id, downsell_discount_type, downsell_discount_value, downsell_duration_minutes,
  is_active
) VALUES (
  (SELECT id FROM products WHERE slug = 'funnel-mini-pdf'),
  (SELECT id FROM products WHERE slug = 'funnel-premium-course'),
  'percentage', 30, 15,
  (SELECT id FROM products WHERE slug = 'funnel-toolkit'),
  'percentage', 50, 15,
  true
);

-- Point Mini PDF's success_redirect at the upsell so payment-status can wire the funnel.
UPDATE products
   SET success_redirect_url = '/checkout/funnel-premium-course',
       pass_params_to_redirect = true
 WHERE slug = 'funnel-mini-pdf';

-- VAT sample (2026-06-22 vat_tax_snapshot): one product sold VAT-exempt ("zw."),
-- distinct from a 0% rate — exercises products.vat_exempt + vat_exempt_note.
UPDATE products
   SET vat_exempt = true,
       vat_exempt_note = 'zw. z VAT — art. 113 ust. 1 ustawy o VAT'
 WHERE slug = 'vip-masterclass';

-- Bundle sample (2026-06-25 product_bundles): a bundle product (is_bundle=true) whose
-- purchase grants its component products via grant_product_and_bundle_components.
-- Components are existing one_time products, linked by slug (mirrors the oto_offers pattern).
INSERT INTO products (name, slug, description, long_description, icon, price, currency, is_active, is_featured, is_listed, is_bundle) VALUES
  ('Starter Bundle', 'starter-bundle', 'Premium Course + Pro Toolkit at one price.', E'## Starter Bundle\n\nGet both the **Premium Course** and the **Pro Toolkit** in a single purchase — access to every component is granted automatically on checkout.', '📦', 119.99, 'USD', true, true, true, true);

INSERT INTO bundle_items (bundle_product_id, component_product_id, display_order) VALUES
  ((SELECT id FROM products WHERE slug = 'starter-bundle'), (SELECT id FROM products WHERE slug = 'premium-course'), 0),
  ((SELECT id FROM products WHERE slug = 'starter-bundle'), (SELECT id FROM products WHERE slug = 'pro-toolkit'), 1);

-- A guest buyer waiting to confirm their e-mail address.
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, reauthentication_token,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000000', 'cccccccc-0000-4000-a000-000000000000',
  'authenticated', 'authenticated', 'pending@demo.sellf.app',
  extensions.crypt('demo1234', extensions.gen_salt('bf')),
  '', '', '', '', '', '', '{"provider":"email","providers":["email"]}',
  '{"full_name":"Pending Buyer"}', NOW(), NOW()
) ON CONFLICT (id) DO NOTHING;
INSERT INTO public.payment_transactions(product_id, customer_email, amount, currency, status, session_id, metadata)
SELECT id, 'pending@demo.sellf.app', price * 100, currency, 'completed', 'cs_seed_pending_confirmation',
  '{"full_name":"Demo Customer","needs_invoice":"true","company_name":"Example Studio"}'::jsonb
FROM public.products WHERE slug='premium-course'
  AND NOT EXISTS (SELECT 1 FROM public.payment_transactions WHERE session_id='cs_seed_pending_confirmation');
INSERT INTO public.guest_purchases(product_id, customer_email, session_id, transaction_amount)
SELECT id, 'pending@demo.sellf.app', 'cs_seed_pending_confirmation', price * 100
FROM public.products WHERE slug='premium-course'
  AND NOT EXISTS (SELECT 1 FROM public.guest_purchases WHERE session_id='cs_seed_pending_confirmation');

-- A disabled draft integration demonstrating the independent storefront permissions.
INSERT INTO public.api_keys(id,name,key_prefix,key_hash,admin_user_id,scopes,is_active)
SELECT 'eeeeeeee-1111-4111-a111-111111111111', 'Storefront draft integration (disabled)',
  'sf_test_tpl0', encode(extensions.digest('disabled-storefront-seed', 'sha256'),'hex'), id,
  '["templates:read","templates:write"]'::jsonb, false
FROM public.admin_users WHERE user_id='dddddddd-0000-4000-a000-000000000000'
ON CONFLICT (id) DO NOTHING;

-- Synthetic editorial examples for free, paid, recurring, unavailable and bundle products.
UPDATE public.products SET marketing_fields = '{"format":"course","sourceLocale":"en","en":{"result":"Practice the introductory workflow","tools":[],"requirements":[]},"pl":{"result":"Przećwicz przykładowy proces","tools":[],"requirements":[]}}'
WHERE slug='free-tutorial';
UPDATE public.products SET marketing_fields = '{"format":"course","sourceLocale":"en","en":{"result":"Build a small JavaScript application","tools":["Code editor"],"requirements":["Basic JavaScript knowledge"]}}'
WHERE slug='premium-course';
UPDATE public.products SET marketing_fields = '{"format":"other","sourceLocale":"pl","pl":{"result":null,"tools":[],"requirements":[]}}'
WHERE slug='pro-membership-monthly';
UPDATE public.products SET marketing_fields = '{"format":"bundle","sourceLocale":"en","en":{"result":null,"tools":["Code editor"],"requirements":[]}}'
WHERE slug='starter-bundle';
INSERT INTO public.products (name,slug,description,price,is_active,is_listed) VALUES ('Sample Workshop','sample-workshop-unavailable','Synthetic workshop for editorial fixtures.',15,false,true);
UPDATE public.products SET marketing_fields = jsonb_build_object('format','workshop','sourceLocale','en','en',jsonb_build_object('result',repeat('Practice the sample workflow. ',8),'tools',jsonb_build_array('Spreadsheet editor'),'requirements',jsonb_build_array('A sample dataset for the exercises')))
WHERE slug='sample-workshop-unavailable';

-- Existing public products exercise catalogue category intersection and editorial filtering.
INSERT INTO public.categories(name,slug,description) VALUES
  ('Getting started','storefront-getting-started','Synthetic starter catalogue category')
ON CONFLICT (slug) DO NOTHING;
INSERT INTO public.product_categories(product_id,category_id)
SELECT p.id,c.id FROM public.products p CROSS JOIN public.categories c
WHERE p.slug IN ('free-tutorial','premium-course','starter-bundle') AND c.slug='storefront-getting-started'
ON CONFLICT DO NOTHING;

-- Tied public timestamps and a shared search term exercise both price groups.
INSERT INTO public.products(name,slug,description,price,currency,is_active,is_listed,created_at) VALUES
 ('Reporting basics','sample-reporting-basics','A free synthetic reporting exercise.',0,'USD',true,true,'2026-01-01 00:00:00.123456+00'),
 ('Reporting workshop','sample-reporting-workshop','A paid synthetic reporting workshop.',20,'USD',true,true,'2026-01-01 00:00:00.123456+00')
ON CONFLICT (slug) DO NOTHING;

-- Scheduled catalogue transitions exercise first-page cache deadlines.
INSERT INTO public.products(name,slug,description,price,currency,is_active,is_listed,is_featured,available_from,available_until,sale_price,sale_price_until,auto_grant_duration_days) VALUES
 ('Upcoming sample workshop','sample-upcoming-workshop','A workshop scheduled to join the catalogue.',20,'USD',true,true,true,now()+interval '1 day',null,null,null,null),
 ('Limited sample guide','sample-limited-guide','A guide with a scheduled catalogue end.',10,'USD',true,true,false,null,now()+interval '2 days',null,null,30),
 ('Sample template sale','sample-template-sale','A template with a scheduled sale end.',25,'USD',true,true,false,null,null,15,now()+interval '3 days',90)
ON CONFLICT (slug) DO NOTHING;

-- A timed guide with a separate renewal price after sale.
UPDATE public.products SET renewal_enabled=true, renewal_after_sale=true, renewal_price=5
WHERE slug='sample-limited-guide';

-- Retained offer-led bindings; the published free storefront stays selected.
UPDATE public.storefront_config SET published = jsonb_set(published, '{settingsByTemplate}',
  jsonb_build_object('storefront-a', jsonb_build_object(
    'heroProduct', (SELECT id FROM public.products WHERE slug = 'premium-course'),
    'comparisonProducts', jsonb_build_array((SELECT id FROM public.products WHERE slug = 'premium-course'), (SELECT id FROM public.products WHERE slug = 'pro-toolkit')),
    'starterProducts', jsonb_build_array((SELECT id FROM public.products WHERE slug = 'premium-course')),
    'density', 'comfortable'), 'storefront-b', jsonb_build_object(
    'featuredProducts', (SELECT jsonb_agg(id ORDER BY created_at DESC,id) FROM (SELECT id,created_at FROM public.products WHERE is_active AND is_listed AND price > 0 ORDER BY created_at DESC,id LIMIT 6) featured),
    'closingProduct', (SELECT id FROM public.products WHERE slug = 'free-tutorial'),
    'density', 'comfortable')))
WHERE revision = 0;
UPDATE public.storefront_config_history SET published = (SELECT published FROM public.storefront_config)
WHERE revision = 0;

-- Retained author composition exercises localized copy without selecting premium output.
UPDATE public.storefront_config SET published = jsonb_set(
  jsonb_set(published, '{settingsByTemplate,storefront-c}', jsonb_build_object(
    'starterProducts', jsonb_build_array((SELECT id FROM public.products WHERE slug = 'premium-course')),
    'density', 'comfortable')), '{content}', published->'content' || jsonb_build_object(
    'home.author', jsonb_build_object('sourceLocale','en','en',jsonb_build_object('kind','author','name','Alex Example','eyebrow','Independent maker','heading','Make your next useful thing','intro','Practical resources from an independent creator.','portraitMediaId',null),'pl',jsonb_build_object('kind','author','name','Alex Example','eyebrow','Niezależny twórca','heading','Stwórz kolejną przydatną rzecz','intro','Praktyczne materiały niezależnego twórcy.','portraitMediaId',null)),
    'home.story', '{"sourceLocale":"en","en":{"kind":"biography","heading":"Built through practice","paragraphs":["I share resources developed while building my own projects."]},"pl":{"kind":"biography","heading":"Z własnej praktyki","paragraphs":["Dzielę się materiałami opracowanymi podczas pracy nad własnymi projektami."]}}'::jsonb,
    'home.paths', jsonb_build_object('sourceLocale','en','en',jsonb_build_object('kind','paths','heading','Choose your starting point','body','One practical step at a time.','items',jsonb_build_array(jsonb_build_object('id','learn','productId',(SELECT id FROM public.products WHERE slug='premium-course'),'situation','Learn a new skill','body','Start with a practical course.')))),
    'home.projects', '{"sourceLocale":"en","en":{"kind":"projects","heading":"Things I build","items":[{"id":"notebook","name":"Example Notebook","body":"A small independent project.","url":"https://example.test/notebook","mediaId":null}]}}'::jsonb))
WHERE revision=0;
UPDATE public.storefront_config_history SET published=(SELECT published FROM public.storefront_config) WHERE revision=0;

-- Product-scoped offer examples: absent publication, disabled publication, localized draft.
WITH examples AS (
 SELECT id, row_number() OVER (ORDER BY id) AS n FROM public.products ORDER BY id LIMIT 3
)
INSERT INTO public.product_offer_config(product_id,draft,published)
SELECT id,
 CASE WHEN n=3 THEN '{"format":1,"enabled":true,"templateId":"offer-default","settings":{"density":"comfortable"},"content":{"offer.hero":{"sourceLocale":"en","en":{"kind":"hero","eyebrow":"Workshop","heading":"Explore this workshop","body":"See the product details before joining.","steps":[]},"pl":{"kind":"hero","eyebrow":"Warsztat","heading":"Poznaj ten warsztat","body":"Sprawdź szczegóły produktu przed dołączeniem.","steps":[]}},"offer.faq":{"sourceLocale":"en","en":{"kind":"faq","items":[{"id":"prepare","question":"What should I prepare?","answer":"Check the product description for requirements before joining."}]},"pl":{"kind":"faq","items":[{"id":"prepare","question":"Co przygotować?","answer":"Przed dołączeniem sprawdź wymagania w opisie produktu."}]}},"offer.closing":{"sourceLocale":"en","en":{"kind":"cta","heading":"Ready to get started?","body":"Review the product details and continue to checkout."},"pl":{"kind":"cta","heading":"Chcesz zacząć?","body":"Sprawdź szczegóły produktu i przejdź do zakupu."}}},"tokens":null}'::jsonb ELSE NULL END,
 CASE WHEN n=2 THEN '{"format":1,"enabled":false,"templateId":"offer-default","settings":{"density":"compact"},"content":{},"tokens":null}'::jsonb ELSE NULL END
FROM examples ON CONFLICT(product_id) DO NOTHING;
INSERT INTO public.product_offer_history(product_id,revision,operation,draft,published)
SELECT product_id,revision,'draft',draft,published FROM public.product_offer_config WHERE revision=0
ON CONFLICT(product_id,revision) DO NOTHING;

-- Affiliate demo: finite PLN/EUR and unlimited-refund earnings.
INSERT INTO public.affiliate_programs(enabled,terms_version,terms,thresholds)
VALUES(true,'demo-v1','{"en":"Demo partner terms: holds, refunds and debt apply.","pl":"Warunki demo: prowizje podlegają wstrzymaniu, zwrotom i potrąceniom."}', '{"PLN":"1000","EUR":"1000"}');
INSERT INTO public.affiliate_memberships(id,user_id,code,status,display_name,accepted_terms_version,accepted_at,created_at)
VALUES('af000000-0000-4000-a000-000000000001','bbbbbbbb-0000-4000-a000-000000000000','demo-partner','approved','Demo Partner','demo-v1','2026-01-01 00:00:00+00'::timestamptz,'2026-01-01 00:00:00+00'::timestamptz);
INSERT INTO public.affiliate_program_versions(program_id,version,enabled,hold_days,buffer_days,terms_version,terms,thresholds,created_at)
SELECT id,version,enabled,hold_days,buffer_days,terms_version,terms,thresholds,'2026-01-01' FROM public.affiliate_programs;
INSERT INTO public.affiliate_membership_events(member_id,version,status,created_at)
SELECT id,version,status,'2026-01-01' FROM public.affiliate_memberships;
INSERT INTO public.audit_log(table_name,operation,new_values,performed_by,performed_at)
SELECT 'affiliate_programs','INSERT',to_jsonb(p),'dddddddd-0000-4000-a000-000000000000','2026-01-01 00:00:00+00'::timestamptz FROM public.affiliate_programs p;
INSERT INTO public.audit_log(table_name,operation,new_values,performed_by,performed_at)
SELECT 'affiliate_memberships','INSERT',to_jsonb(m),'dddddddd-0000-4000-a000-000000000000','2026-01-01 00:00:00+00'::timestamptz FROM public.affiliate_memberships m;
INSERT INTO public.products(id,name,slug,price,currency,is_active,is_refundable,refund_period_days)
VALUES('af000000-0000-4000-a000-000000000002','Affiliate PLN Course','affiliate-pln-course',123,'PLN',true,true,60),
 ('af000000-0000-4000-a000-000000000003','Affiliate EUR Toolkit','affiliate-eur-toolkit',123,'EUR',true,false,NULL),
 ('af000000-0000-4000-a000-000000000004','Affiliate Unlimited Course','affiliate-unlimited-course',123,'PLN',true,true,NULL);
INSERT INTO public.affiliate_rules(product_id,revision,enabled,percentage_bps,created_at)
SELECT id,1,true,2000,'2026-01-01 00:00:00+00'::timestamptz FROM public.products WHERE slug IN ('affiliate-pln-course','affiliate-eur-toolkit','affiliate-unlimited-course');
INSERT INTO public.coupons(id,code,name,discount_type,discount_value,is_active)
VALUES('af000000-0000-4000-a000-000000000005','PARTNER10','Demo Partner 10%','percentage',10,true);
INSERT INTO public.affiliate_coupon_bindings(coupon_id,member_id,version,created_at)
VALUES('af000000-0000-4000-a000-000000000005','af000000-0000-4000-a000-000000000001',1,'2026-01-01 00:00:00+00'::timestamptz);
INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,session_id,fulfillment_pending)
VALUES('af000000-0000-4000-a000-000000000010','af000000-0000-4000-a000-000000000002','affiliate-customer@example.com',12300,'PLN','completed','cs_affiliate_pln_demo',false),
 ('af000000-0000-4000-a000-000000000011','af000000-0000-4000-a000-000000000003','affiliate-customer@example.com',12300,'EUR','completed','cs_affiliate_eur_demo',false),
 ('af000000-0000-4000-a000-000000000012','af000000-0000-4000-a000-000000000004','affiliate-customer@example.com',12300,'PLN','completed','cs_affiliate_unlimited_demo',false);
INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,net_amount,tax_amount)
SELECT id,product_id,'main_product',1,123,123,currency,10000,2300 FROM public.payment_transactions WHERE session_id LIKE 'cs_affiliate_%_demo';
INSERT INTO public.coupon_redemptions(coupon_id,transaction_id,customer_email,discount_amount,redeemed_at)
SELECT 'af000000-0000-4000-a000-000000000005',id,customer_email,10,now()-interval '90 days' FROM public.payment_transactions WHERE session_id LIKE 'cs_affiliate_%_demo';

DO $$ DECLARE w public.affiliate_work; BEGIN
 FOR w IN SELECT * FROM public.affiliate_claim_work(100) LOOP
  PERFORM public.affiliate_apply_sync(w.payment_id,w.lease_token,w.requested_generation,'2026-01-02 00:00:00+00',true);
 END LOOP;
END $$;

-- Co-creator demo (W220): Anna earns 10% of every purchase of the workbook, without a coupon.
-- She never applied as a partner and has not accepted the creator terms yet, so her shares stay held.
INSERT INTO public.affiliate_creator_terms(terms_version,terms,created_at)
VALUES('demo-creator-v1','{"en":"Demo creator terms: co-creator shares follow refunds and are paid after the hold period.","pl":"Demo regulamin twórcy: udziały współtwórcy podlegają zwrotom i są wypłacane po okresie wstrzymania."}','2026-01-01 00:00:00+00'::timestamptz);
INSERT INTO public.affiliate_memberships(id,user_id,code,status,display_name,is_partner,created_at)
VALUES('af000000-0000-4000-a000-000000000020','cccccccc-3333-4333-a333-333333333333','creator-cccccccc33334333a333333333333333','approved','Anna Kowalska',false,'2026-01-01 00:00:00+00'::timestamptz);
INSERT INTO public.affiliate_membership_events(member_id,version,status,created_at)
VALUES('af000000-0000-4000-a000-000000000020',1,'approved','2026-01-01');
INSERT INTO public.products(id,name,slug,price,currency,is_active,is_refundable,refund_period_days)
VALUES('af000000-0000-4000-a000-000000000021','Co-created Workbook','co-created-workbook',49,'PLN',false,true,14);
INSERT INTO public.affiliate_cocreator_rules(product_id,revision,member_id,percentage_bps,created_at)
VALUES('af000000-0000-4000-a000-000000000021',1,'af000000-0000-4000-a000-000000000020',1000,'2026-01-01 00:00:00+00'::timestamptz);

-- A cancelled test-mode transfer remains in the partner's history.
INSERT INTO public.affiliate_payouts(member_id,currency,earnings_minor,status,cutoff,payee_reference,livemode)
VALUES('af000000-0000-4000-a000-000000000001','PLN',1000,'cancelled',now()-interval '1 day','Demo test transfer cancelled',false);

-- An unpaid transfer retains its pricing independently of later catalogue edits.
WITH sample AS (
  INSERT INTO public.payment_transactions (product_id, customer_email, amount, currency,
    payment_provider, pricing_snapshot_version, status, tax_snapshot_status, net_total, tax_total)
  SELECT id, 'transfer.example@example.com', 12300, 'PLN', 'bank_transfer', 1,
    'awaiting_payment', 'local', 10000, 2300 FROM public.products WHERE slug = 'affiliate-pln-course' LIMIT 1
  RETURNING id, product_id
)
INSERT INTO public.payment_line_items (transaction_id, product_id, item_type, quantity,
  unit_price, total_price, discounted_total, currency, product_name, net_amount, tax_amount, vat_rate, tax_behavior)
SELECT sample.id, sample.product_id, 'main_product', 1, 123, 123, 123, 'PLN',
  'Affiliate PLN Course', 10000, 2300, 23, 'inclusive' FROM sample;

-- Organization purchase example with recipient and participant details.
INSERT INTO public.products (id, name, slug, description, price, currency, checkout_profile)
VALUES ('e1000000-0000-4000-8000-000000000001', 'Warsztat dla zespołu', 'team-workshop-checkout',
  'Warsztat z danymi organizacji, odbiorcy i uczestników.', 149, 'PLN',
  '{"v":1,"modules":[{"id":"buyer","types":["person","organization"]},{"id":"recipient","for":["organization"]},{"id":"phone","required":true},{"id":"quantity","min":1,"max":20,"mode":"checkout"},{"id":"participants","required":true,"prefill_from_buyer":true}]}'::jsonb)
ON CONFLICT (id) DO NOTHING;


-- A pending checkout keeps the collected profile data with its quantity snapshot.
WITH example AS (
  INSERT INTO public.payment_transactions (product_id, session_id, customer_email, amount,
    currency, status, payment_provider, pricing_snapshot_version, order_details)
  VALUES ('e1000000-0000-4000-8000-000000000001', 'cs_test_seedProfile', 'team@example.com',
    14900, 'PLN', 'pending', 'stripe', 1,
    '{"buyer":{"v":1,"type":"person","first_name":"Anna","last_name":"Nowak","email":"team@example.com"},"recipient":{"v":1,"differs":false},"phone":{"v":1,"value":"+48500100200"},"quantity":{"v":1,"value":1},"participants":{"v":1,"people":[{"first_name":"Anna","last_name":"Nowak","email":"team@example.com"}]}}'::jsonb)
  RETURNING id, product_id
)
INSERT INTO public.payment_line_items (transaction_id, product_id, item_type, quantity,
  unit_price, total_price, discounted_total, currency, product_name)
SELECT id, product_id, 'main_product', 1, 149, 149, 149, 'PLN', 'Warsztat dla zespołu' FROM example;

-- Completed team workshop order for admin checkout-data previews.
INSERT INTO public.payment_transactions (id, product_id, customer_email, amount, currency, status, session_id, order_details, custom_field_values)
VALUES ('e1000000-0000-4000-8000-000000000010', 'e1000000-0000-4000-8000-000000000001',
 'office@example.com', 74500, 'PLN', 'completed', 'cs_seed_team_workshop',
 '{"buyer": {"v": 1, "type": "organization", "needs_invoice": true, "company_name": "Gmina Przykładowa", "nip": "5250001003", "address": "Główna 1", "postal_code": "00-001", "city": "Warszawa", "country": "PL"}, "recipient": {"v": 1, "differs": true, "company_name": "Szkoła Podstawowa nr 1", "nip": "5260250995", "address": "Szkolna 2", "postal_code": "00-002", "city": "Warszawa", "country": "PL"}, "phone": {"v": 1, "value": "+48500100200"}, "quantity": {"v": 1, "value": 5}, "participants": {"v": 1, "people": [{"first_name": "Anna", "last_name": "Kowalska", "email": "anna1@example.com"}, {"first_name": "Piotr", "last_name": "Nowak", "email": "anna2@example.com"}, {"first_name": "Maria", "last_name": "Zielińska", "email": "anna3@example.com"}, {"first_name": "Tomasz", "last_name": "Wójcik", "email": "anna4@example.com"}, {"first_name": "Ewa", "last_name": "Wiśniewska", "email": "anna5@example.com"}]}}'::jsonb, '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.payment_line_items (transaction_id, product_id, item_type, quantity, unit_price, total_price, currency)
SELECT id, product_id, 'main_product', 5, 149, 745, 'PLN'
FROM public.payment_transactions WHERE id = 'e1000000-0000-4000-8000-000000000010'
ON CONFLICT DO NOTHING;


-- Warsaw workshop: early seats followed by the regular tier in a shared pool.
INSERT INTO public.products(id,name,slug,price,currency,event_mode,product_type,price_includes_vat)
VALUES ('e3000000-0000-4000-a000-000000000001','Warsztat automatyzacji','warsztat-automatyzacji',67,'PLN',true,'one_time',true);
INSERT INTO public.product_sessions(id,product_id,starts_at,ends_at,title,venue,capacity,online_url)
VALUES ('e3000000-0000-4000-a000-000000000002','e3000000-0000-4000-a000-000000000001',
  now()+interval '30 days',now()+interval '30 days 4 hours','Edycja warsztatowa','Warszawa, sala warsztatowa',60,'https://meet.example.com/workshop-seed');
INSERT INTO public.product_price_tiers(session_id,label,price,seats,sale_ends_at,sort) VALUES
  ('e3000000-0000-4000-a000-000000000002','Promocja',47,30,now()+interval '7 days',0),
  ('e3000000-0000-4000-a000-000000000002','Cena regularna',67,NULL,NULL,1);

-- A workshop recording can be included for every named participant.
INSERT INTO public.products(id,name,slug,price,currency)
VALUES ('e3000000-0000-4000-a000-000000000003','Nagranie warsztatu','nagranie-warsztatu',19,'PLN');
INSERT INTO public.order_bumps(main_product_id,bump_product_id,bump_title,bump_price,is_active)
VALUES ('e3000000-0000-4000-a000-000000000001','e3000000-0000-4000-a000-000000000003','Nagranie dla uczestników',19,true);
-- Two confirmed workshop attendees for the session administration preview.
INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,session_id,order_details)
VALUES ('e3000000-0000-4000-a000-000000000010','e3000000-0000-4000-a000-000000000001','events@example.com',9400,'PLN','completed','cs_seed_event_admin',
 '{"participants":{"v":1,"people":[{"first_name":"Anna","last_name":"Nowak","email":"anna.events@example.com"},{"first_name":"Piotr","last_name":"Kowalski","email":"piotr.events@example.com"}]}}');
INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,discounted_total,currency,product_name,session_id,tier_id,session_label,session_starts_at)
SELECT 'e3000000-0000-4000-a000-000000000010',s.product_id,'main_product',2,47,94,94,'PLN','Warsztat automatyzacji',s.id,t.id,s.title,s.starts_at
FROM public.product_sessions s JOIN public.product_price_tiers t ON t.session_id=s.id AND t.sort=0 WHERE s.id='e3000000-0000-4000-a000-000000000002';
INSERT INTO public.seat_reservations(session_id,tier_id,transaction_id,quantity,status,confirmed_at)
SELECT session_id,tier_id,transaction_id,2,'confirmed',now() FROM public.payment_line_items WHERE transaction_id='e3000000-0000-4000-a000-000000000010';

-- Transfer settings remain disabled; these sample details can be enabled locally.
UPDATE public.bank_transfer_config SET bank_account_holder='Example Workshops',bank_account_number='PL61109010140000071219812874',bank_name='Example Bank' WHERE id;

-- Manual setup keeps automatic recovery inactive for these historical orders.
UPDATE public.invoicing_config SET mode='manual', auto_since=NULL WHERE id;

-- Sample issued invoice, with a demonstration-only reference.
INSERT INTO public.invoices(transaction_id,provider,status,external_key,provider_domain,provider_invoice_id,number,view_url,payment_synced)
SELECT 'e1000000-0000-4000-8000-000000000010','fakturownia','issued',instance_id::text || ':' || (SELECT order_number::text FROM public.payment_transactions WHERE id='e1000000-0000-4000-8000-000000000010'),
 'example.fakturownia.pl','123','DEMO/2026/1','https://example.fakturownia.pl/invoice/demo',true
FROM public.invoicing_config WHERE id
ON CONFLICT (transaction_id) DO NOTHING;

-- A paid transfer with an already delivered Auth access email.
INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,payment_provider,payment_due_at,paid_at,transfer_details,transfer_mail_sent_at,created_at,updated_at,pricing_snapshot_version)
VALUES ('e4000000-0000-4000-a000-000000000010','e1000000-0000-4000-8000-000000000001','transfer-paid@example.com',14900,'PLN','completed','bank_transfer',
 '2026-10-15T00:00:00Z','2026-10-01T00:00:00Z','{"holder":"Example Workshops","account":"PL61109010140000071219812874","bank":"Example Bank","title":"Workshop recording"}', '2026-10-01T00:00:00Z','2026-10-01T00:00:00Z','2026-10-01T00:00:00Z',1);
INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,discounted_total,currency,product_name)
VALUES ('e4000000-0000-4000-a000-000000000010','e1000000-0000-4000-8000-000000000001','main_product',1,149,149,149,'PLN','Warsztat dla zespołu');

-- Unpaid transfers: timed reservation before the reminder, declared by the buyer, released after its window.
INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,payment_provider,payment_due_at,reminder_at,release_at,
  transfer_declared_at,transfer_declared_note,cancel_reason,transfer_details,metadata,transfer_mail_sent_at,order_placed_notified_at,order_reminder_notified_at,
  order_transfer_declared_notified_at,order_cancelled_notified_at,reminder_mail_sent_at,cancelled_mail_sent_at,created_at,updated_at,pricing_snapshot_version)
VALUES
 ('e4000000-0000-4000-a000-000000000020','e1000000-0000-4000-8000-000000000001','transfer-reserved@example.com',14900,'PLN','awaiting_payment','bank_transfer',
  now()+interval '40 hours',now()+interval '16 hours',now()+interval '40 hours',NULL,NULL,NULL,
  '{"holder":"Example Workshops","account":"PL61109010140000071219812874","bank":"Example Bank","title":"Zamówienie rezerwacja"}','{"locale":"pl","access_on_placement":false}',
  now(),now(),NULL,NULL,NULL,NULL,NULL,now()-interval '8 hours',now(),1),
 ('e4000000-0000-4000-a000-000000000021','e1000000-0000-4000-8000-000000000001','transfer-declared@example.com',14900,'PLN','awaiting_payment','bank_transfer',
  now()+interval '60 hours',now()-interval '6 hours',now()+interval '60 hours',now()-interval '12 hours','Przelew z konta firmowego',NULL,
  '{"holder":"Example Workshops","account":"PL61109010140000071219812874","bank":"Example Bank","title":"Zamówienie zgłoszone"}','{"locale":"pl","access_on_placement":false}',
  now(),now(),now(),now(),NULL,now(),NULL,now()-interval '30 hours',now(),1),
 ('e4000000-0000-4000-a000-000000000022','e1000000-0000-4000-8000-000000000001','transfer-released@example.com',14900,'PLN','cancelled','bank_transfer',
  now()-interval '2 days',now()-interval '3 days',now()-interval '2 days',NULL,NULL,'payment_window_expired',
  '{"holder":"Example Workshops","account":"PL61109010140000071219812874","bank":"Example Bank","title":"Zamówienie zwolnione"}','{"locale":"en","access_on_placement":false}',
  now(),now(),now(),NULL,now(),now(),now(),now()-interval '4 days',now(),1)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,discounted_total,currency,product_name)
SELECT id,'e1000000-0000-4000-8000-000000000001','main_product',1,149,149,149,'PLN','Warsztat dla zespołu' FROM public.payment_transactions
WHERE id IN ('e4000000-0000-4000-a000-000000000020','e4000000-0000-4000-a000-000000000021','e4000000-0000-4000-a000-000000000022');

-- A transfer placed without collecting a new agreement records no new consent.
UPDATE public.payment_transactions SET order_details='{"v":1,"buyer":{"type":"organization","terms_accepted":false}}'
WHERE id='e4000000-0000-4000-a000-000000000010';

-- Negotiated workshop unit price; list-price history remains unchanged.
INSERT INTO public.coupons (code, name, discount_type, discount_value, currency, is_active)
VALUES ('B2B30', 'Negotiated unit price', 'set_price', 30, 'PLN', true)
ON CONFLICT (code) DO NOTHING;

-- A limited coupon for embedded checkout with buyer email collected during payment.
INSERT INTO public.coupons (code, name, discount_type, discount_value, usage_limit_global, usage_limit_per_user, is_active)
VALUES ('EMBED10', 'Embedded checkout 10%', 'percentage', 10, 100, 1, true)
ON CONFLICT (code) DO NOTHING;

-- A buyer's pending refund for an accidental duplicate course purchase.
INSERT INTO public.refund_requests (
  transaction_id, user_id, customer_email, product_id,
  requested_amount, currency, reason
)
SELECT id, user_id, customer_email, product_id, amount, currency,
  'I purchased this course twice. Please refund this copy.'
FROM public.payment_transactions
WHERE session_id = 'cs_test_pln_001'
  AND NOT EXISTS (SELECT 1 FROM public.refund_requests WHERE transaction_id = payment_transactions.id);

-- A card payment whose full refund has been confirmed by the processor.
INSERT INTO public.payment_transactions (
  id, product_id, customer_email, session_id, stripe_payment_intent_id,
  amount, currency, status, refund_id, refund_status, refunded_amount, refunded_at
)
SELECT 'e5000000-0000-4000-a000-000000000010', id, 'refund-example@example.com',
  'cs_test_refund_example', 'pi_test_refund_example', 1100, 'PLN', 'refunded',
  're_test_refund_example', 'succeeded', 1100, '2026-10-01T00:00:00Z'
FROM public.products WHERE slug = 'premium-course';

-- Notification history for the sample processor-confirmed refund.
INSERT INTO public.payment_refunds(stripe_refund_id,transaction_id,amount,currency,status,notified_version)
SELECT refund_id,id,refunded_amount::integer,currency,refund_status,1
FROM public.payment_transactions WHERE id='e5000000-0000-4000-a000-000000000010';

INSERT INTO public.payment_refund_events(stripe_refund_id,version,status,notified)
SELECT stripe_refund_id,version,status,true FROM public.payment_refunds
WHERE transaction_id='e5000000-0000-4000-a000-000000000010';

-- Access examples above also populate the committed business-event history.
-- Seed fixtures are already observed; only subsequent changes need dispatch.
UPDATE public.business_events SET dispatched_at = now();

-- A consumed, field-bearing free-checkout request for local inspection.
INSERT INTO public.free_grant_contexts(email,product_id,custom_field_values,claimed_at)
SELECT 'demo-buyer@example.com',id,'{"example_note":"Local checkout context"}'::jsonb,now() FROM public.products ORDER BY id LIMIT 1;

-- Historical paid guest purchase available for the first access email.
INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,amount,currency,status)
SELECT 'e7000000-0000-4000-a000-000000000010',id,'legacy-mail@example.com','cs_seed_legacy_mail',round(price*100),currency,'completed'
FROM public.products WHERE slug='premium-course';
INSERT INTO public.guest_purchases(product_id,customer_email,session_id,transaction_amount)
SELECT product_id,customer_email,session_id,amount FROM public.payment_transactions
WHERE id='e7000000-0000-4000-a000-000000000010';


-- An unclaimed purchase suspended while the payment dispute awaits a decision.
DO $seed$
DECLARE sample public.payment_transactions; prior_claims text := current_setting('request.jwt.claims',true);
BEGIN
  INSERT INTO public.payment_transactions(product_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status)
    SELECT id,'dispute-example@example.com','pi_seed_dispute_example','pi_seed_dispute_example',round(price*100),currency,'completed'
    FROM public.products WHERE slug='premium-course' RETURNING * INTO sample;
  INSERT INTO public.guest_purchases(product_id,customer_email,session_id,transaction_amount,transaction_id)
    VALUES(sample.product_id,sample.customer_email,sample.session_id,sample.amount,sample.id);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM public.apply_payment_dispute(sample.id,'du_seed_example','needs_response',false,'fraudulent',sample.amount::integer,sample.currency,now());
  PERFORM set_config('request.jwt.claims',coalesce(prior_claims,''),true);
END $seed$;
-- Local trial invoice example: a recorded zero-total PLN invoice shape.
INSERT INTO public.products(name,slug,price,currency,is_active,is_listed,product_type,recurring_price,billing_interval,billing_interval_count,trial_days)
VALUES ('Trial subscription example','trial-invoice-example',17,'PLN',true,false,'subscription',17,'month',1,7)
ON CONFLICT (slug) DO NOTHING;
INSERT INTO public.subscriptions(user_id,product_id,stripe_customer_id,stripe_subscription_id,status,trial_end)
SELECT 'bbbbbbbb-0000-4000-a000-000000000000',id,'cus_seedTrial','sub_seedTrial','trialing',now()+interval '7 days'
FROM public.products WHERE slug='trial-invoice-example'
ON CONFLICT (stripe_subscription_id) DO NOTHING;
INSERT INTO public.payment_transactions(product_id,user_id,subscription_id,stripe_invoice_id,session_id,customer_email,amount,currency,status)
SELECT product_id,user_id,id,'in_seedTrial','in_seedTrial','buyer@demo.sellf.app',0,'PLN','completed'
FROM public.subscriptions WHERE stripe_subscription_id='sub_seedTrial'
ON CONFLICT (stripe_invoice_id) WHERE stripe_invoice_id IS NOT NULL DO NOTHING;

-- An expired historical license retained for ledger inspection during a dispute.
-- Signing material is not part of the local sample; the stored token is redacted.
DO $seed$
DECLARE sample public.payment_transactions; prior_claims text:=current_setting('request.jwt.claims',true);
BEGIN
  INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status)
    SELECT 'e1210000-0000-4000-a000-000000000010',id,'license-example@example.com',
      'pi_seed_license_dispute','pi_seed_license_dispute',round(price*100),currency,'completed'
    FROM public.products WHERE slug='premium-course' RETURNING * INTO sample;
  INSERT INTO public.issued_licenses(id,seller_id,original_seller_id,product_id,email,order_id,kid,license_key,issued_at,expires_at,customer_locale)
    VALUES('e1210000-0000-4000-a000-000000000011','dddddddd-0000-4000-a000-000000000000',
      'dddddddd-0000-4000-a000-000000000000',sample.product_id,sample.customer_email,sample.session_id,
      'seed-history','[redacted historical sample]',now()-interval '60 days',now()-interval '30 days','en');
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM public.apply_payment_dispute(sample.id,'du_seed_license_dispute','needs_response',false,'fraudulent',sample.amount::integer,sample.currency,now());
  UPDATE public.business_events SET dispatched_at=now() WHERE payload->'licenseRow'->>'id'='e1210000-0000-4000-a000-000000000011';
  PERFORM set_config('request.jwt.claims',coalesce(prior_claims,''),true);
END $seed$;
-- Example PlayerStack lead magnet: optional newsletter signup, editable wording.
UPDATE public.products SET embed_enabled = true, lead_consent_version = '1',
  lead_consent_required = false WHERE slug = 'free-tutorial';
INSERT INTO public.lead_submissions (token_hash, email, product_id, product_slug, source, marketing_consent,
  consent_version, consent_text, confirmed_at)
SELECT repeat('0', 64), 'lead-example@example.com', id, slug, 'https://example.com/tutorial.mp4', true,
  lead_consent_version || ':en', lead_consent_text_en, now()
FROM public.products WHERE slug = 'free-tutorial';

-- ===== PURCHASE ATTRIBUTION (sample sources for seeded orders) =====
-- Seeded orders were inserted without checkout data (channel 'unknown'); give a few of them
-- realistic sources so the "Source" box, API and MCP report show something locally.
DO $seed$
DECLARE tx record; i integer := 0;
  payloads jsonb[] := ARRAY[
    '{"v":1,"consent":"analytics","mode":"stored","sessions_count":3,"first":{"source":"facebook","medium":"paid_social","campaign":"autumn","landing_path":"/"},"last":{"source":"listmonk","medium":"email","campaign":"mail-05","content":"cta-1","landing_path":"/p/premium-course"},"device_class":"mobile","country":"PL"}',
    '{"v":1,"consent":"none","mode":"url","last":{"source":"facebook","medium":"paid_social","campaign":"autumn","content":"ad-2","landing_path":"/p/premium-course"},"device_class":"mobile","country":"PL"}',
    '{"v":1,"consent":"none","mode":"url","last":{"referrer_host":"google.com","landing_path":"/p/premium-course"},"device_class":"desktop","country":"DE"}',
    '{"v":1,"consent":"none","mode":"url","last":{"landing_path":"/p/premium-course"},"device_class":"desktop","country":"PL"}'
  ]::jsonb[];
BEGIN
  FOR tx IN SELECT id, product_id, user_id FROM public.payment_transactions
    WHERE status = 'completed' AND subscription_id IS NULL AND payment_provider = 'stripe' ORDER BY created_at LIMIT 8 LOOP
    DELETE FROM public.purchase_attribution WHERE transaction_id = tx.id;
    PERFORM public.insert_purchase_attribution(tx.id, tx.product_id, tx.user_id, 'payment', payloads[(i % 4) + 1], NULL);
    i := i + 1;
  END LOOP;
END $seed$;

-- ===== GUIDED TUTORIALS (the demo admin has already seen the storefront templates tutorial) =====
INSERT INTO public.tutorial_progress (user_id, tutorial_id)
SELECT id, 'storefront-templates' FROM auth.users WHERE email = 'demo@sellf.app'
ON CONFLICT DO NOTHING;

INSERT INTO public.lead_submissions (token_hash, email, source, locale, marketing_consent)
VALUES (repeat('c',64), 'lead-pl@example.com', 'https://example.com/material', 'pl', false),
       (repeat('d',64), 'lead-en@example.com', 'https://example.com/material', 'en', false);

-- ===== PRODUCT ARCHIVE: a retired course that has orders stays in the archive =====
WITH archived AS (
  INSERT INTO public.products (name, slug, description, icon, price, currency, is_active, is_listed, archived_at)
  VALUES ('Legacy Webinar 2024', 'legacy-webinar-2024', 'A retired webinar kept in the archive because it has orders.',
    '🗄️', 29, 'PLN', false, false, NOW() - INTERVAL '10 days')
  RETURNING id
)
INSERT INTO public.payment_transactions (session_id, product_id, customer_email, amount, currency, status,
  stripe_payment_intent_id, created_at, fulfillment_pending)
SELECT 'cs_test_archived_001', id, 'anna.kowalska@example.com', 2900, 'PLN', 'completed', 'pi_archived_001',
  NOW() - INTERVAL '40 days', false FROM archived;
-- The buyer keeps the archived webinar under "My products".
INSERT INTO public.user_product_access (user_id, product_id, grant_source)
SELECT u.id, p.id, 'purchase' FROM auth.users u, public.products p
WHERE u.email = 'anna.kowalska@example.com' AND p.slug = 'legacy-webinar-2024';

-- Product lifecycle examples are generated by ordinary catalogue writes.
UPDATE public.business_events SET dispatched_at=now()
  WHERE event_type IN ('product.created','product.updated','product.deleted');

INSERT INTO public.subscription_checkout_fields(reference,stripe_object_id,product_id,custom_field_values)
SELECT 'cs_test_seedSubscriptionFields','cs_test_seedSubscriptionFields',id,'{"department":"Training"}'::jsonb
FROM public.products WHERE slug='trial-invoice-example'
ON CONFLICT (reference) DO NOTHING;

-- Example of a held notice awaiting an administrator decision.
UPDATE public.payment_transactions SET transfer_mail_delivery_unknown = true
WHERE id = 'e4000000-0000-4000-a000-000000000020';

-- ===== HISTORY IMPORT: an order moved from a previous WooCommerce shop (paid there through Tpay) =====
-- A product without checkout modules: the import asks the buyer for no details.
INSERT INTO public.import_batches(id,source_system,label,status,created_by,summary,created_at,completed_at)
VALUES ('e4120000-0000-4000-a000-000000000001','woocommerce','Woo export 2026-03','completed','dddddddd-0000-4000-a000-000000000000',
  '{"counts":{"customers":0,"orders":1,"accesses":0,"created":1,"unchanged":0,"conflict":0,"invalid":0},"totals":[{"currency":"PLN","amount":1900,"refunded":0}]}',
  '2026-12-01T12:05:00Z','2026-12-01T12:06:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,
  paid_at,created_at,updated_at,fulfillment_pending,refund_policy_is_refundable,source_system,source_ref,source_gateway,provider_payment_ref,
  import_batch_id,custom_field_values)
VALUES ('e4120000-0000-4000-a000-000000000002','e3000000-0000-4000-a000-000000000003','imported.buyer@example.com',1900,'PLN','completed','import',1,
  '2026-03-12T10:16:40Z','2026-03-12T10:15:00Z','2026-12-01T12:05:30Z',false,false,'woocommerce','4512','Tpay','TR-2026-ABC',
  'e4120000-0000-4000-a000-000000000001','{}')
ON CONFLICT (id) DO NOTHING;
-- The invoice the previous shop issued in Fakturownia: issued and paid there, so Sellf never issues, retries or syncs it.
INSERT INTO public.invoices(transaction_id,provider,status,external_key,provider_domain,provider_invoice_id,number,view_url,payment_synced,created_at,updated_at)
VALUES ('e4120000-0000-4000-a000-000000000002','fakturownia','issued','import:woocommerce:4512','demo.fakturownia.pl','123456789',
  'FV 4512/03/2026','https://demo.fakturownia.pl/invoice/4512',true,'2026-12-01T12:05:30Z','2026-12-01T12:05:30Z')
ON CONFLICT DO NOTHING;
INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,discounted_total,currency,product_name)
SELECT 'e4120000-0000-4000-a000-000000000002','e3000000-0000-4000-a000-000000000003','main_product',1,19,19,19,'PLN','Nagranie warsztatu'
WHERE NOT EXISTS (SELECT 1 FROM public.payment_line_items WHERE transaction_id='e4120000-0000-4000-a000-000000000002');
INSERT INTO public.import_items(batch_id,source_system,kind,source_ref,outcome,target_id,content_hash,created_at)
VALUES ('e4120000-0000-4000-a000-000000000001','woocommerce','order','4512','created','e4120000-0000-4000-a000-000000000002',
  encode(extensions.digest('{"kind":"order","ref":"4512"}','sha256'),'hex'),'2026-12-01T12:05:30Z')
ON CONFLICT DO NOTHING;
