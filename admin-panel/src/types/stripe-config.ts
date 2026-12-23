/**
 * TypeScript types for Stripe Restricted API Keys (RAK) configuration
 */

/**
 * Stripe operating mode
 */
export type StripeMode = 'test' | 'live';

/**
 * Valid Stripe API key prefixes
 */
export type StripeKeyPrefix = 'rk_test_' | 'rk_live_' | 'sk_test_' | 'sk_live_';

/**
 * Database row from stripe_configurations table
 */
export interface StripeConfiguration {
  id: string;
  mode: StripeMode;

  // Encrypted storage
  encrypted_key: string;
  encryption_iv: string;
  encryption_tag: string;

  // Metadata
  key_last_4: string;
  key_prefix: StripeKeyPrefix;

  // Validation status
  permissions_verified: boolean;
  /** STRIPE_KEY_PERMISSIONS_VERSION the key was last checked against (null: before 2026.12.2). */
  permissions_registry_version: string | null;
  last_validated_at: string | null;
  account_id: string | null;

  // Rotation management
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  rotation_reminder_sent: boolean;

  // Webhook registration
  webhook_endpoint_id: string | null;
  webhook_signing_secret_enc: string | null;
  webhook_signing_iv: string | null;
  webhook_signing_tag: string | null;

  // Status
  is_active: boolean;
}

export type WebhookRegistrationStatus = 'registered' | 'not_registered' | 'unknown';

export interface WebhookRegistrationInfo {
  status: WebhookRegistrationStatus;
  endpointId: string | null;
}

export type RegisterWebhookResponse = ActionResponse<WebhookRegistrationInfo>;

/**
 * Input for creating a new Stripe configuration
 */
export interface CreateStripeConfigInput {
  mode: StripeMode;
  apiKey: string; // Plain text key (will be encrypted before storage)
  /** Registry ids of the Write permissions the seller ticked (see unconfirmedWritePermissions). */
  confirmedWrites?: string[];
}

/**
 * Input for updating Stripe configuration (e.g., key rotation)
 */
export interface UpdateStripeConfigInput {
  id: string;
  apiKey: string; // New plain text key
}

/**
 * Result of API key format validation
 */
export interface KeyFormatValidationResult {
  isValid: boolean;
  errors: string[];
  detectedMode?: StripeMode;
  detectedPrefix?: StripeKeyPrefix;
}

/**
 * Result of API connection test
 */
export interface ConnectionTestResult {
  success: boolean;
  accountId?: string;
  accountName?: string;
  error?: string;
  errorCode?: string;
}

/**
 * Individual Stripe API permission status
 */
export interface PermissionStatus {
  id: string; // registry id, see src/lib/stripe/key-permissions.ts
  resource: string; // Stripe Dashboard name, e.g. "Checkout Sessions"
  stripePermission: string; // e.g. "checkout_session" (checked as checkout_session_read)
  operation: 'read' | 'write';
  required: boolean;
  verified: boolean;
  /** Stripe did not answer the probe (rate limit, network): neither granted nor missing. */
  checkFailed?: boolean;
  errorMessage?: string;
}

/**
 * Result of permission verification
 */
export interface PermissionVerificationResult {
  allGranted: boolean;
  permissions: PermissionStatus[];
  /** Required permissions Stripe refused. */
  missingPermissions: PermissionStatus[];
  /** Permissions Stripe could not be asked about; checking again may succeed. */
  uncheckedPermissions: PermissionStatus[];
  /** Registry ids of required Write permissions the seller has not confirmed (restricted keys only). */
  unconfirmedWrites: string[];
  /** Stripe refused the key itself (invalid, revoked or expired): a new key is needed. */
  keyRejected: boolean;
}

/**
 * Complete validation result (format + connection + permissions)
 */
export interface ValidationResult {
  isValid: boolean;
  formatValidation: KeyFormatValidationResult;
  connectionTest?: ConnectionTestResult;
  permissionVerification?: PermissionVerificationResult;
}

/**
 * Wizard step identifier
 */
export type WizardStep = 1 | 2 | 3 | 4 | 5;

/**
 * Wizard state for multi-step configuration flow
 */
export interface WizardState {
  currentStep: WizardStep;
  mode: StripeMode | null;
  apiKey: string;
  validationStatus: 'idle' | 'validating' | 'success' | 'error';
  validationResult: ValidationResult | null;
  /** Set when the key is saved: the wizard's last step says when the webhook must be set up again. */
  webhookAfterSave: WebhookAfterKeyChange | null;
  isDirty: boolean;
}

/**
 * Configuration display info (safe to show in UI)
 */
/** A stored Stripe key as the panel receives it: no encrypted values. */
export type StripeConfigSummary = Pick<
  StripeConfiguration,
  'id' | 'mode' | 'key_prefix' | 'key_last_4' | 'permissions_verified' | 'permissions_registry_version' | 'account_id' | 'created_at' | 'expires_at'
> & { is_active: boolean };

export interface StripeConfigDisplay {
  id: string;
  mode: StripeMode;
  keyPrefix: StripeKeyPrefix;
  keyLast4: string;
  maskedKey: string; // e.g., "rk_live_****ABC"
  accountId: string | null;
  isActive: boolean;
  createdAt: string;
  expiresAt: string | null;
  daysUntilExpiration: number | null;
  needsRotation: boolean;
  permissionsVerified: boolean;
  lastValidatedAt: string | null;
}

/**
 * Server action response wrapper
 */
export interface ActionResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  errorCode?: string;
}

/**
 * Response for getting active configuration
 */
export type GetActiveConfigResponse = ActionResponse<StripeConfiguration | null>;

/**
 * Response for saving configuration
 */
/**
 * What happened to the mode's webhook when a new key replaced the old one: kept (same Stripe account),
 * setup_required (another account: register a webhook there), none (there was no webhook to keep).
 */
export type WebhookAfterKeyChange = 'kept' | 'setup_required' | 'none';

export interface SaveConfigResult {
  id: string;
  mode: StripeMode;
  webhook: WebhookAfterKeyChange;
}

export type SaveConfigResponse = ActionResponse<SaveConfigResult>;

/** Where the running mode's Stripe key comes from (Settings → Payments). */
export interface StripeKeySourceInfo {
  activeSource: 'db' | 'env' | 'none';
  dbConfigured: boolean;
  envConfigured: boolean;
  /** The mode's stored key exists but cannot be decrypted (e.g. APP_ENCRYPTION_KEY changed). */
  dbUnreadable: boolean;
  /** Set when STRIPE_SECRET_KEY is the active key. */
  envKey?: { restricted: boolean; needsCheck: boolean };
}

/**
 * Response for deleting configuration
 */
export type DeleteConfigResponse = ActionResponse<void>;

/**
 * Response for validating key
 */
export type ValidateKeyResponse = ActionResponse<ValidationResult>;

/**
 * Response for testing connection
 */
export type TestConnectionResponse = ActionResponse<ConnectionTestResult>;

/**
 * Response for verifying permissions
 */
export type VerifyPermissionsResponse = ActionResponse<PermissionVerificationResult>;
