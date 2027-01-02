export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      admin_actions: {
        Row: {
          action: string
          admin_id: string | null
          created_at: string
          details: Json
          id: string
          target_id: string
          target_type: string
        }
        Insert: {
          action: string
          admin_id?: string | null
          created_at?: string
          details?: Json
          id?: string
          target_id: string
          target_type: string
        }
        Update: {
          action?: string
          admin_id?: string | null
          created_at?: string
          details?: Json
          id?: string
          target_id?: string
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_actions_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "admin_actions_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      admin_users: {
        Row: {
          created_at: string
          id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "admin_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      affiliate_cocreator_rules: {
        Row: {
          created_at: string
          currency: string | null
          fixed_minor: number | null
          id: string
          member_id: string | null
          percentage_bps: number | null
          product_id: string
          revision: number
        }
        Insert: {
          created_at?: string
          currency?: string | null
          fixed_minor?: number | null
          id?: string
          member_id?: string | null
          percentage_bps?: number | null
          product_id: string
          revision: number
        }
        Update: {
          created_at?: string
          currency?: string | null
          fixed_minor?: number | null
          id?: string
          member_id?: string | null
          percentage_bps?: number | null
          product_id?: string
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_cocreator_rules_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_cocreator_rules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_commissions: {
        Row: {
          accrued_minor: number
          base_minor: number
          binding_id: string | null
          buffer_days: number
          cocreator_rule_id: string | null
          currency: string
          dispute_reviewed_at: string | null
          dispute_seen: boolean
          eligible_at: string | null
          hold_days: number
          id: string
          is_refundable: boolean
          kind: string
          line_item_id: string
          livemode: boolean
          member_id: string
          observed_refunded_gross: number
          observed_status: string
          paid_at: string
          payment_id: string
          refund_period_days: number | null
          rule_id: string | null
          self_referral: boolean
          session_created_at: string
          version: number
        }
        Insert: {
          accrued_minor: number
          base_minor: number
          binding_id?: string | null
          buffer_days: number
          cocreator_rule_id?: string | null
          currency: string
          dispute_reviewed_at?: string | null
          dispute_seen?: boolean
          eligible_at?: string | null
          hold_days: number
          id?: string
          is_refundable: boolean
          kind?: string
          line_item_id: string
          livemode: boolean
          member_id: string
          observed_refunded_gross: number
          observed_status: string
          paid_at: string
          payment_id: string
          refund_period_days?: number | null
          rule_id?: string | null
          self_referral: boolean
          session_created_at: string
          version?: number
        }
        Update: {
          accrued_minor?: number
          base_minor?: number
          binding_id?: string | null
          buffer_days?: number
          cocreator_rule_id?: string | null
          currency?: string
          dispute_reviewed_at?: string | null
          dispute_seen?: boolean
          eligible_at?: string | null
          hold_days?: number
          id?: string
          is_refundable?: boolean
          kind?: string
          line_item_id?: string
          livemode?: boolean
          member_id?: string
          observed_refunded_gross?: number
          observed_status?: string
          paid_at?: string
          payment_id?: string
          refund_period_days?: number | null
          rule_id?: string | null
          self_referral?: boolean
          session_created_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_commissions_binding_id_fkey"
            columns: ["binding_id"]
            isOneToOne: false
            referencedRelation: "affiliate_coupon_bindings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_commissions_cocreator_rule_id_fkey"
            columns: ["cocreator_rule_id"]
            isOneToOne: false
            referencedRelation: "affiliate_cocreator_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_commissions_line_item_id_fkey"
            columns: ["line_item_id"]
            isOneToOne: false
            referencedRelation: "payment_line_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_commissions_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_commissions_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_commissions_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "affiliate_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_coupon_bindings: {
        Row: {
          coupon_id: string
          created_at: string
          id: string
          member_id: string
          retired_at: string | null
          version: number
        }
        Insert: {
          coupon_id: string
          created_at?: string
          id?: string
          member_id: string
          retired_at?: string | null
          version: number
        }
        Update: {
          coupon_id?: string
          created_at?: string
          id?: string
          member_id?: string
          retired_at?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_coupon_bindings_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_coupon_bindings_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_creator_terms: {
        Row: {
          created_at: string
          id: number
          terms: Json
          terms_version: string
        }
        Insert: {
          created_at?: string
          id?: never
          terms: Json
          terms_version: string
        }
        Update: {
          created_at?: string
          id?: never
          terms?: Json
          terms_version?: string
        }
        Relationships: []
      }
      affiliate_ledger: {
        Row: {
          amount_minor: number
          commission_id: string | null
          created_at: string
          currency: string
          economic_key: string
          evidence_reference: string | null
          id: string
          kind: string
          member_id: string
          payout_id: string | null
          reason: string | null
        }
        Insert: {
          amount_minor: number
          commission_id?: string | null
          created_at?: string
          currency: string
          economic_key: string
          evidence_reference?: string | null
          id?: string
          kind: string
          member_id: string
          payout_id?: string | null
          reason?: string | null
        }
        Update: {
          amount_minor?: number
          commission_id?: string | null
          created_at?: string
          currency?: string
          economic_key?: string
          evidence_reference?: string | null
          id?: string
          kind?: string
          member_id?: string
          payout_id?: string | null
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_ledger_commission_id_fkey"
            columns: ["commission_id"]
            isOneToOne: false
            referencedRelation: "affiliate_commissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_ledger_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_ledger_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: true
            referencedRelation: "affiliate_payouts"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_membership_events: {
        Row: {
          created_at: string
          member_id: string
          status: string
          version: number
        }
        Insert: {
          created_at?: string
          member_id: string
          status: string
          version: number
        }
        Update: {
          created_at?: string
          member_id?: string
          status?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_membership_events_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_memberships: {
        Row: {
          accepted_at: string | null
          accepted_terms_version: string | null
          channel: string | null
          code: string
          created_at: string
          creator_accepted_at: string | null
          creator_terms_version: string | null
          display_name: string
          id: string
          is_partner: boolean
          status: string
          user_id: string | null
          version: number
        }
        Insert: {
          accepted_at?: string | null
          accepted_terms_version?: string | null
          channel?: string | null
          code: string
          created_at?: string
          creator_accepted_at?: string | null
          creator_terms_version?: string | null
          display_name: string
          id?: string
          is_partner?: boolean
          status?: string
          user_id?: string | null
          version?: number
        }
        Update: {
          accepted_at?: string | null
          accepted_terms_version?: string | null
          channel?: string | null
          code?: string
          created_at?: string
          creator_accepted_at?: string | null
          creator_terms_version?: string | null
          display_name?: string
          id?: string
          is_partner?: boolean
          status?: string
          user_id?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "affiliate_memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      affiliate_payout_allocations: {
        Row: {
          entry_id: string
          payout_id: string
          released_at: string | null
        }
        Insert: {
          entry_id: string
          payout_id: string
          released_at?: string | null
        }
        Update: {
          entry_id?: string
          payout_id?: string
          released_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_payout_allocations_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "affiliate_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_payout_allocations_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "affiliate_payouts"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_payouts: {
        Row: {
          bank_amount_minor: number | null
          bank_reference: string | null
          created_at: string
          currency: string
          cutoff: string
          earnings_minor: number
          id: string
          invoice_reference: string | null
          livemode: boolean
          member_id: string
          needs_review: boolean
          paid_at: string | null
          payee_reference: string
          status: string
          version: number
        }
        Insert: {
          bank_amount_minor?: number | null
          bank_reference?: string | null
          created_at?: string
          currency: string
          cutoff: string
          earnings_minor: number
          id?: string
          invoice_reference?: string | null
          livemode?: boolean
          member_id: string
          needs_review?: boolean
          paid_at?: string | null
          payee_reference: string
          status: string
          version?: number
        }
        Update: {
          bank_amount_minor?: number | null
          bank_reference?: string | null
          created_at?: string
          currency?: string
          cutoff?: string
          earnings_minor?: number
          id?: string
          invoice_reference?: string | null
          livemode?: boolean
          member_id?: string
          needs_review?: boolean
          paid_at?: string | null
          payee_reference?: string
          status?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_payouts_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_program_versions: {
        Row: {
          buffer_days: number
          created_at: string
          enabled: boolean
          hold_days: number
          program_id: string
          terms: Json
          terms_version: string
          thresholds: Json
          version: number
        }
        Insert: {
          buffer_days: number
          created_at?: string
          enabled: boolean
          hold_days: number
          program_id: string
          terms: Json
          terms_version: string
          thresholds: Json
          version: number
        }
        Update: {
          buffer_days?: number
          created_at?: string
          enabled?: boolean
          hold_days?: number
          program_id?: string
          terms?: Json
          terms_version?: string
          thresholds?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_program_versions_program_id_fkey"
            columns: ["program_id"]
            isOneToOne: false
            referencedRelation: "affiliate_programs"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_programs: {
        Row: {
          buffer_days: number
          enabled: boolean
          hold_days: number
          id: string
          singleton: boolean
          terms: Json
          terms_version: string
          thresholds: Json
          version: number
        }
        Insert: {
          buffer_days?: number
          enabled?: boolean
          hold_days?: number
          id?: string
          singleton?: boolean
          terms: Json
          terms_version: string
          thresholds?: Json
          version?: number
        }
        Update: {
          buffer_days?: number
          enabled?: boolean
          hold_days?: number
          id?: string
          singleton?: boolean
          terms?: Json
          terms_version?: string
          thresholds?: Json
          version?: number
        }
        Relationships: []
      }
      affiliate_rules: {
        Row: {
          created_at: string
          currency: string | null
          enabled: boolean
          fixed_minor: number | null
          id: string
          percentage_bps: number | null
          product_id: string
          revision: number
        }
        Insert: {
          created_at?: string
          currency?: string | null
          enabled: boolean
          fixed_minor?: number | null
          id?: string
          percentage_bps?: number | null
          product_id: string
          revision: number
        }
        Update: {
          created_at?: string
          currency?: string | null
          enabled?: boolean
          fixed_minor?: number | null
          id?: string
          percentage_bps?: number | null
          product_id?: string
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_rules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliate_work: {
        Row: {
          attempts: number
          dispute_seen: boolean
          kind: string
          last_error_code: string | null
          lease_token: string | null
          leased_until: string | null
          next_attempt_at: string
          payment_id: string
          processed_generation: number
          requested_generation: number
          status: string
        }
        Insert: {
          attempts?: number
          dispute_seen?: boolean
          kind?: string
          last_error_code?: string | null
          lease_token?: string | null
          leased_until?: string | null
          next_attempt_at?: string
          payment_id: string
          processed_generation?: number
          requested_generation?: number
          status: string
        }
        Update: {
          attempts?: number
          dispute_seen?: boolean
          kind?: string
          last_error_code?: string | null
          lease_token?: string | null
          leased_until?: string | null
          next_attempt_at?: string
          payment_id?: string
          processed_generation?: number
          requested_generation?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_work_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      api_key_audit_log: {
        Row: {
          api_key_id: string | null
          created_at: string
          event_data: Json | null
          event_type: string
          id: string
          ip_address: unknown
        }
        Insert: {
          api_key_id?: string | null
          created_at?: string
          event_data?: Json | null
          event_type: string
          id?: string
          ip_address?: unknown
        }
        Update: {
          api_key_id?: string | null
          created_at?: string
          event_data?: Json | null
          event_type?: string
          id?: string
          ip_address?: unknown
        }
        Relationships: [
          {
            foreignKeyName: "api_key_audit_log_api_key_id_fkey"
            columns: ["api_key_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      api_keys: {
        Row: {
          admin_user_id: string
          created_at: string
          expires_at: string | null
          id: string
          is_active: boolean
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          last_used_ip: unknown
          name: string
          rate_limit_per_minute: number | null
          revoked_at: string | null
          revoked_reason: string | null
          rotated_from_id: string | null
          rotation_grace_until: string | null
          scopes: Json
          usage_count: number
        }
        Insert: {
          admin_user_id: string
          created_at?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          last_used_ip?: unknown
          name: string
          rate_limit_per_minute?: number | null
          revoked_at?: string | null
          revoked_reason?: string | null
          rotated_from_id?: string | null
          rotation_grace_until?: string | null
          scopes?: Json
          usage_count?: number
        }
        Update: {
          admin_user_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          last_used_ip?: unknown
          name?: string
          rate_limit_per_minute?: number | null
          revoked_at?: string | null
          revoked_reason?: string | null
          rotated_from_id?: string | null
          rotation_grace_until?: string | null
          scopes?: Json
          usage_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "api_keys_admin_user_id_fkey"
            columns: ["admin_user_id"]
            isOneToOne: false
            referencedRelation: "admin_users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "api_keys_rotated_from_id_fkey"
            columns: ["rotated_from_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      application_rate_limits: {
        Row: {
          action_type: string
          call_count: number
          created_at: string
          id: string
          identifier: string
          updated_at: string
          window_start: string
        }
        Insert: {
          action_type: string
          call_count?: number
          created_at?: string
          id?: string
          identifier: string
          updated_at?: string
          window_start: string
        }
        Update: {
          action_type?: string
          call_count?: number
          created_at?: string
          id?: string
          identifier?: string
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      attribution_channel_rules: {
        Row: {
          channel: string
          created_at: string
          field: string
          id: string
          is_active: boolean
          is_default: boolean
          operator: string
          priority: number
          value: string | null
        }
        Insert: {
          channel: string
          created_at?: string
          field: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          operator: string
          priority: number
          value?: string | null
        }
        Update: {
          channel?: string
          created_at?: string
          field?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          operator?: string
          priority?: number
          value?: string | null
        }
        Relationships: []
      }
      attribution_settings: {
        Row: {
          click_id_retention_days: number
          id: number
          updated_at: string
        }
        Insert: {
          click_id_retention_days?: number
          id?: number
          updated_at?: string
        }
        Update: {
          click_id_retention_days?: number
          id?: number
          updated_at?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          id: string
          ip_address: unknown
          new_values: Json | null
          old_values: Json | null
          operation: string
          performed_at: string
          performed_by: string | null
          table_name: string
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          id?: string
          ip_address?: unknown
          new_values?: Json | null
          old_values?: Json | null
          operation: string
          performed_at?: string
          performed_by?: string | null
          table_name: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          id?: string
          ip_address?: unknown
          new_values?: Json | null
          old_values?: Json | null
          operation?: string
          performed_at?: string
          performed_by?: string | null
          table_name?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "audit_log_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "audit_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "audit_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      auth_mail_retries: {
        Row: {
          attempts: number
          created_at: string
          data: Json
          email: string
          given_up_at: string | null
          id: string
          kind: string
          last_error: string | null
          license_mail_key: string | null
          next_attempt_at: string
          redirect_to: string
        }
        Insert: {
          attempts?: number
          created_at?: string
          data?: Json
          email: string
          given_up_at?: string | null
          id?: string
          kind: string
          last_error?: string | null
          license_mail_key?: string | null
          next_attempt_at?: string
          redirect_to: string
        }
        Update: {
          attempts?: number
          created_at?: string
          data?: Json
          email?: string
          given_up_at?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          license_mail_key?: string | null
          next_attempt_at?: string
          redirect_to?: string
        }
        Relationships: [
          {
            foreignKeyName: "auth_mail_retries_license_mail_key_fkey"
            columns: ["license_mail_key"]
            isOneToOne: false
            referencedRelation: "license_mail_receipts"
            referencedColumns: ["mail_key"]
          },
        ]
      }
      bank_transfer_config: {
        Row: {
          bank_account_holder: string
          bank_account_number: string
          bank_name: string
          bank_transfer_due_days: number
          bank_transfer_enabled: boolean
          bank_transfer_grant_access_on_placement: boolean
          bank_transfer_max_unpaid_per_email: number
          bank_transfer_title_template: string
          declared_hold_hours: number
          id: boolean
          reservation_enabled: boolean
          reservation_release_hours: number
          reservation_reminder_hours: number
        }
        Insert: {
          bank_account_holder?: string
          bank_account_number?: string
          bank_name?: string
          bank_transfer_due_days?: number
          bank_transfer_enabled?: boolean
          bank_transfer_grant_access_on_placement?: boolean
          bank_transfer_max_unpaid_per_email?: number
          bank_transfer_title_template?: string
          declared_hold_hours?: number
          id?: boolean
          reservation_enabled?: boolean
          reservation_release_hours?: number
          reservation_reminder_hours?: number
        }
        Update: {
          bank_account_holder?: string
          bank_account_number?: string
          bank_name?: string
          bank_transfer_due_days?: number
          bank_transfer_enabled?: boolean
          bank_transfer_grant_access_on_placement?: boolean
          bank_transfer_max_unpaid_per_email?: number
          bank_transfer_title_template?: string
          declared_hold_hours?: number
          id?: boolean
          reservation_enabled?: boolean
          reservation_release_hours?: number
          reservation_reminder_hours?: number
        }
        Relationships: []
      }
      bundle_items: {
        Row: {
          bundle_product_id: string
          component_product_id: string
          created_at: string
          display_order: number
          id: string
        }
        Insert: {
          bundle_product_id: string
          component_product_id: string
          created_at?: string
          display_order?: number
          id?: string
        }
        Update: {
          bundle_product_id?: string
          component_product_id?: string
          created_at?: string
          display_order?: number
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bundle_items_bundle_product_id_fkey"
            columns: ["bundle_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bundle_items_component_product_id_fkey"
            columns: ["component_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      bundle_manual_components: {
        Row: {
          bundle_access_id: string
          component_access_id: string
          duration_days: number | null
          grant_version: number
          granted_at: string
        }
        Insert: {
          bundle_access_id: string
          component_access_id: string
          duration_days?: number | null
          grant_version: number
          granted_at: string
        }
        Update: {
          bundle_access_id?: string
          component_access_id?: string
          duration_days?: number | null
          grant_version?: number
          granted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bundle_manual_components_bundle_access_id_fkey"
            columns: ["bundle_access_id"]
            isOneToOne: false
            referencedRelation: "user_product_access"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bundle_manual_components_bundle_access_id_fkey"
            columns: ["bundle_access_id"]
            isOneToOne: false
            referencedRelation: "user_product_access_detailed"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bundle_manual_components_component_access_id_fkey"
            columns: ["component_access_id"]
            isOneToOne: false
            referencedRelation: "user_product_access"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bundle_manual_components_component_access_id_fkey"
            columns: ["component_access_id"]
            isOneToOne: false
            referencedRelation: "user_product_access_detailed"
            referencedColumns: ["id"]
          },
        ]
      }
      business_events: {
        Row: {
          abandoned_at: string | null
          attempts: number
          created_at: string
          deduplication_key: string | null
          dispatched_at: string | null
          event_type: string
          id: string
          last_error: string | null
          leased_until: string | null
          next_attempt_at: string
          payload: Json
          product_id: string | null
        }
        Insert: {
          abandoned_at?: string | null
          attempts?: number
          created_at?: string
          deduplication_key?: string | null
          dispatched_at?: string | null
          event_type: string
          id?: string
          last_error?: string | null
          leased_until?: string | null
          next_attempt_at?: string
          payload: Json
          product_id?: string | null
        }
        Update: {
          abandoned_at?: string | null
          attempts?: number
          created_at?: string
          deduplication_key?: string | null
          dispatched_at?: string | null
          event_type?: string
          id?: string
          last_error?: string | null
          leased_until?: string | null
          next_attempt_at?: string
          payload?: Json
          product_id?: string | null
        }
        Relationships: []
      }
      captcha_nonces: {
        Row: {
          created_at: string
          expires_at: string
          nonce_hash: string
        }
        Insert: {
          created_at?: string
          expires_at: string
          nonce_hash: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          nonce_hash?: string
        }
        Relationships: []
      }
      categories: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          parent_id: string | null
          slug: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          parent_id?: string | null
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          parent_id?: string | null
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      checkout_attribution: {
        Row: {
          created_at: string
          payload: Json
          ref: string
        }
        Insert: {
          created_at?: string
          payload: Json
          ref: string
        }
        Update: {
          created_at?: string
          payload?: Json
          ref?: string
        }
        Relationships: []
      }
      checkout_cart_versions: {
        Row: {
          amount: number
          base_amount: number | null
          coupon_id: string | null
          created_at: string
          lines: Json
          metadata: Json
          state: string
          transaction_id: string
          version: number
        }
        Insert: {
          amount: number
          base_amount?: number | null
          coupon_id?: string | null
          created_at?: string
          lines: Json
          metadata?: Json
          state: string
          transaction_id: string
          version: number
        }
        Update: {
          amount?: number
          base_amount?: number | null
          coupon_id?: string | null
          created_at?: string
          lines?: Json
          metadata?: Json
          state?: string
          transaction_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "checkout_cart_versions_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_cart_versions_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      consent_logs: {
        Row: {
          anonymous_id: string | null
          consent_version: string | null
          consents: Json | null
          created_at: string
          id: string
          ip_address: string | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          anonymous_id?: string | null
          consent_version?: string | null
          consents?: Json | null
          created_at?: string
          id?: string
          ip_address?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          anonymous_id?: string | null
          consent_version?: string | null
          consents?: Json | null
          created_at?: string
          id?: string
          ip_address?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      coupon_redemptions: {
        Row: {
          coupon_id: string
          customer_email: string
          discount_amount: number
          id: string
          redeemed_at: string
          transaction_id: string | null
          user_id: string | null
        }
        Insert: {
          coupon_id: string
          customer_email: string
          discount_amount: number
          id?: string
          redeemed_at?: string
          transaction_id?: string | null
          user_id?: string | null
        }
        Update: {
          coupon_id?: string
          customer_email?: string
          discount_amount?: number
          id?: string
          redeemed_at?: string
          transaction_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "coupon_redemptions_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_redemptions_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_redemptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      coupon_reservations: {
        Row: {
          coupon_id: string | null
          customer_email: string | null
          expires_at: string
          id: string
          product_id: string | null
          reserved_at: string
          sale_quantity: number
          session_id: string | null
          source: string | null
        }
        Insert: {
          coupon_id?: string | null
          customer_email?: string | null
          expires_at: string
          id?: string
          product_id?: string | null
          reserved_at?: string
          sale_quantity?: number
          session_id?: string | null
          source?: string | null
        }
        Update: {
          coupon_id?: string | null
          customer_email?: string | null
          expires_at?: string
          id?: string
          product_id?: string | null
          reserved_at?: string
          sale_quantity?: number
          session_id?: string | null
          source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "coupon_reservations_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_reservations_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      coupons: {
        Row: {
          allowed_emails: Json
          allowed_product_ids: Json
          code: string
          coupon_role: string | null
          created_at: string
          currency: string | null
          current_usage_count: number
          discount_type: string
          discount_value: number
          duration: string
          duration_in_months: number | null
          exclude_order_bumps: boolean
          expires_at: string | null
          id: string
          is_active: boolean
          is_oto_coupon: boolean
          is_public: boolean
          legacy_oto_duplicate: boolean
          name: string | null
          oto_offer_id: string | null
          source_transaction_id: string | null
          starts_at: string
          updated_at: string
          usage_limit_global: number | null
          usage_limit_per_user: number | null
        }
        Insert: {
          allowed_emails?: Json
          allowed_product_ids?: Json
          code: string
          coupon_role?: string | null
          created_at?: string
          currency?: string | null
          current_usage_count?: number
          discount_type: string
          discount_value: number
          duration?: string
          duration_in_months?: number | null
          exclude_order_bumps?: boolean
          expires_at?: string | null
          id?: string
          is_active?: boolean
          is_oto_coupon?: boolean
          is_public?: boolean
          legacy_oto_duplicate?: boolean
          name?: string | null
          oto_offer_id?: string | null
          source_transaction_id?: string | null
          starts_at?: string
          updated_at?: string
          usage_limit_global?: number | null
          usage_limit_per_user?: number | null
        }
        Update: {
          allowed_emails?: Json
          allowed_product_ids?: Json
          code?: string
          coupon_role?: string | null
          created_at?: string
          currency?: string | null
          current_usage_count?: number
          discount_type?: string
          discount_value?: number
          duration?: string
          duration_in_months?: number | null
          exclude_order_bumps?: boolean
          expires_at?: string | null
          id?: string
          is_active?: boolean
          is_oto_coupon?: boolean
          is_public?: boolean
          legacy_oto_duplicate?: boolean
          name?: string | null
          oto_offer_id?: string | null
          source_transaction_id?: string | null
          starts_at?: string
          updated_at?: string
          usage_limit_global?: number | null
          usage_limit_per_user?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "coupons_oto_offer_id_fkey"
            columns: ["oto_offer_id"]
            isOneToOne: false
            referencedRelation: "oto_offers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupons_source_transaction_id_fkey"
            columns: ["source_transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      embed_checkout_log: {
        Row: {
          action: string
          created_at: string
          email: string | null
          embed_session_id: string | null
          id: string
          origin: string | null
          product_id: string | null
          product_slug: string
          status: string
          stripe_session_id: string | null
        }
        Insert: {
          action: string
          created_at?: string
          email?: string | null
          embed_session_id?: string | null
          id?: string
          origin?: string | null
          product_id?: string | null
          product_slug: string
          status: string
          stripe_session_id?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          email?: string | null
          embed_session_id?: string | null
          id?: string
          origin?: string | null
          product_id?: string | null
          product_slug?: string
          status?: string
          stripe_session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "embed_checkout_log_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      free_grant_contexts: {
        Row: {
          claimed_at: string | null
          created_at: string
          custom_field_values: Json
          email: string
          event_order: Json | null
          expires_at: string
          id: string
          product_id: string
        }
        Insert: {
          claimed_at?: string | null
          created_at?: string
          custom_field_values: Json
          email: string
          event_order?: Json | null
          expires_at?: string
          id?: string
          product_id: string
        }
        Update: {
          claimed_at?: string | null
          created_at?: string
          custom_field_values?: Json
          email?: string
          event_order?: Json | null
          expires_at?: string
          id?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "free_grant_contexts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_detail_proposals: {
        Row: {
          details: Json | null
          ordered_at: string
          screen_shown: boolean
          status: string
          user_id: string
        }
        Insert: {
          details?: Json | null
          ordered_at: string
          screen_shown?: boolean
          status?: string
          user_id: string
        }
        Update: {
          details?: Json | null
          ordered_at?: string
          screen_shown?: boolean
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_detail_proposals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "guest_detail_proposals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      guest_purchases: {
        Row: {
          claimed_at: string | null
          claimed_by_user_id: string | null
          created_at: string
          customer_email: string
          id: string
          metadata: Json
          product_id: string
          session_id: string | null
          transaction_amount: number
          transaction_id: string | null
        }
        Insert: {
          claimed_at?: string | null
          claimed_by_user_id?: string | null
          created_at?: string
          customer_email: string
          id?: string
          metadata?: Json
          product_id: string
          session_id?: string | null
          transaction_amount: number
          transaction_id?: string | null
        }
        Update: {
          claimed_at?: string | null
          claimed_by_user_id?: string | null
          created_at?: string
          customer_email?: string
          id?: string
          metadata?: Json
          product_id?: string
          session_id?: string | null
          transaction_amount?: number
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "guest_purchases_claimed_by_user_id_fkey"
            columns: ["claimed_by_user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "guest_purchases_claimed_by_user_id_fkey"
            columns: ["claimed_by_user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "guest_purchases_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_purchases_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      import_batches: {
        Row: {
          api_key_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string
          id: string
          label: string | null
          reverted_at: string | null
          source_system: string
          status: string
          summary: Json
        }
        Insert: {
          api_key_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by: string
          id?: string
          label?: string | null
          reverted_at?: string | null
          source_system: string
          status?: string
          summary?: Json
        }
        Update: {
          api_key_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string
          id?: string
          label?: string | null
          reverted_at?: string | null
          source_system?: string
          status?: string
          summary?: Json
        }
        Relationships: []
      }
      import_items: {
        Row: {
          batch_id: string
          content_hash: string | null
          created_at: string
          error_code: string | null
          id: number
          kind: string | null
          outcome: string
          source_ref: string | null
          source_system: string
          target_id: string | null
          target_state: Json | null
          target_version: number | null
        }
        Insert: {
          batch_id: string
          content_hash?: string | null
          created_at?: string
          error_code?: string | null
          id?: never
          kind?: string | null
          outcome: string
          source_ref?: string | null
          source_system: string
          target_id?: string | null
          target_state?: Json | null
          target_version?: number | null
        }
        Update: {
          batch_id?: string
          content_hash?: string | null
          created_at?: string
          error_code?: string | null
          id?: never
          kind?: string | null
          outcome?: string
          source_ref?: string | null
          source_system?: string
          target_id?: string | null
          target_state?: Json | null
          target_version?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "import_items_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations_config: {
        Row: {
          consent_logging_enabled: boolean | null
          consent_provider: string
          conversion_tracking_mode: string
          cookie_consent_enabled: boolean | null
          created_at: string
          currency_api_enabled: boolean
          currency_api_key_encrypted: string | null
          currency_api_key_iv: string | null
          currency_api_key_tag: string | null
          currency_api_provider: string | null
          external_consent: Json | null
          facebook_capi_token: string | null
          facebook_capi_token_encrypted: string | null
          facebook_capi_token_iv: string | null
          facebook_capi_token_tag: string | null
          facebook_pixel_id: string | null
          facebook_test_event_code: string | null
          fb_capi_enabled: boolean | null
          ga4_measurement_id: string | null
          google_ads_conversion_id: string | null
          google_ads_conversion_label: string | null
          gtm_container_id: string | null
          gtm_server_container_url: string | null
          gtm_ss_enabled: boolean | null
          gus_api_enabled: boolean
          gus_api_key_encrypted: string | null
          gus_api_key_iv: string | null
          gus_api_key_tag: string | null
          id: number
          sellf_license: string | null
          umami_script_url: string | null
          umami_website_id: string | null
          updated_at: string
        }
        Insert: {
          consent_logging_enabled?: boolean | null
          consent_provider?: string
          conversion_tracking_mode?: string
          cookie_consent_enabled?: boolean | null
          created_at?: string
          currency_api_enabled?: boolean
          currency_api_key_encrypted?: string | null
          currency_api_key_iv?: string | null
          currency_api_key_tag?: string | null
          currency_api_provider?: string | null
          external_consent?: Json | null
          facebook_capi_token?: string | null
          facebook_capi_token_encrypted?: string | null
          facebook_capi_token_iv?: string | null
          facebook_capi_token_tag?: string | null
          facebook_pixel_id?: string | null
          facebook_test_event_code?: string | null
          fb_capi_enabled?: boolean | null
          ga4_measurement_id?: string | null
          google_ads_conversion_id?: string | null
          google_ads_conversion_label?: string | null
          gtm_container_id?: string | null
          gtm_server_container_url?: string | null
          gtm_ss_enabled?: boolean | null
          gus_api_enabled?: boolean
          gus_api_key_encrypted?: string | null
          gus_api_key_iv?: string | null
          gus_api_key_tag?: string | null
          id?: number
          sellf_license?: string | null
          umami_script_url?: string | null
          umami_website_id?: string | null
          updated_at?: string
        }
        Update: {
          consent_logging_enabled?: boolean | null
          consent_provider?: string
          conversion_tracking_mode?: string
          cookie_consent_enabled?: boolean | null
          created_at?: string
          currency_api_enabled?: boolean
          currency_api_key_encrypted?: string | null
          currency_api_key_iv?: string | null
          currency_api_key_tag?: string | null
          currency_api_provider?: string | null
          external_consent?: Json | null
          facebook_capi_token?: string | null
          facebook_capi_token_encrypted?: string | null
          facebook_capi_token_iv?: string | null
          facebook_capi_token_tag?: string | null
          facebook_pixel_id?: string | null
          facebook_test_event_code?: string | null
          fb_capi_enabled?: boolean | null
          ga4_measurement_id?: string | null
          google_ads_conversion_id?: string | null
          google_ads_conversion_label?: string | null
          gtm_container_id?: string | null
          gtm_server_container_url?: string | null
          gtm_ss_enabled?: boolean | null
          gus_api_enabled?: boolean
          gus_api_key_encrypted?: string | null
          gus_api_key_iv?: string | null
          gus_api_key_tag?: string | null
          id?: number
          sellf_license?: string | null
          umami_script_url?: string | null
          umami_website_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      invoices: {
        Row: {
          attempts: number
          created_at: string
          error: string | null
          external_key: string
          id: string
          number: string | null
          payment_synced: boolean
          provider: string
          provider_domain: string
          provider_invoice_id: string | null
          status: string
          transaction_id: string
          updated_at: string
          view_url: string | null
        }
        Insert: {
          attempts?: number
          created_at?: string
          error?: string | null
          external_key: string
          id?: string
          number?: string | null
          payment_synced?: boolean
          provider: string
          provider_domain: string
          provider_invoice_id?: string | null
          status?: string
          transaction_id: string
          updated_at?: string
          view_url?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          error?: string | null
          external_key?: string
          id?: string
          number?: string | null
          payment_synced?: boolean
          provider?: string
          provider_domain?: string
          provider_invoice_id?: string | null
          status?: string
          transaction_id?: string
          updated_at?: string
          view_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      invoicing_config: {
        Row: {
          auto_since: string | null
          domain: string
          exemption: string
          id: boolean
          instance_id: string
          mode: string
          provider: string
          template: string
          token: Json | null
        }
        Insert: {
          auto_since?: string | null
          domain?: string
          exemption?: string
          id?: boolean
          instance_id?: string
          mode?: string
          provider?: string
          template?: string
          token?: Json | null
        }
        Update: {
          auto_since?: string | null
          domain?: string
          exemption?: string
          id?: boolean
          instance_id?: string
          mode?: string
          provider?: string
          template?: string
          token?: Json | null
        }
        Relationships: []
      }
      issued_licenses: {
        Row: {
          access_grant_id: string | null
          bundle_mail_batch: string | null
          claimed_bundle_id: string | null
          customer_locale: string | null
          email: string | null
          expires_at: string | null
          expiry_notified_at: string | null
          id: string
          issuance_source: string
          issued_at: string
          kid: string
          license_domain: string | null
          license_key: string
          order_id: string
          original_seller_id: string
          product_id: string | null
          product_name: string | null
          revocation_reason: string | null
          revoked_at: string | null
          revoked_by_dispute_id: string | null
          seller_id: string | null
          user_id: string | null
        }
        Insert: {
          access_grant_id?: string | null
          bundle_mail_batch?: string | null
          claimed_bundle_id?: string | null
          customer_locale?: string | null
          email?: string | null
          expires_at?: string | null
          expiry_notified_at?: string | null
          id?: string
          issuance_source?: string
          issued_at?: string
          kid: string
          license_domain?: string | null
          license_key: string
          order_id: string
          original_seller_id: string
          product_id?: string | null
          product_name?: string | null
          revocation_reason?: string | null
          revoked_at?: string | null
          revoked_by_dispute_id?: string | null
          seller_id?: string | null
          user_id?: string | null
        }
        Update: {
          access_grant_id?: string | null
          bundle_mail_batch?: string | null
          claimed_bundle_id?: string | null
          customer_locale?: string | null
          email?: string | null
          expires_at?: string | null
          expiry_notified_at?: string | null
          id?: string
          issuance_source?: string
          issued_at?: string
          kid?: string
          license_domain?: string | null
          license_key?: string
          order_id?: string
          original_seller_id?: string
          product_id?: string | null
          product_name?: string | null
          revocation_reason?: string | null
          revoked_at?: string | null
          revoked_by_dispute_id?: string | null
          seller_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "issued_licenses_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "issued_licenses_revoked_by_dispute_id_fkey"
            columns: ["revoked_by_dispute_id"]
            isOneToOne: false
            referencedRelation: "payment_disputes"
            referencedColumns: ["stripe_dispute_id"]
          },
          {
            foreignKeyName: "issued_licenses_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "issued_licenses_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "issued_licenses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "issued_licenses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      lead_nonces: {
        Row: {
          expires_at: string
          nonce_hash: string
          origin: string
          product_id: string | null
          signature: string
        }
        Insert: {
          expires_at?: string
          nonce_hash: string
          origin: string
          product_id?: string | null
          signature: string
        }
        Update: {
          expires_at?: string
          nonce_hash?: string
          origin?: string
          product_id?: string | null
          signature?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_nonces_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_submissions: {
        Row: {
          client_consent_text: string | null
          confirmed_at: string | null
          consent_text: string | null
          consent_version: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          locale: string
          marketing_consent: boolean
          product_id: string | null
          product_slug: string | null
          source: string
          token_hash: string
        }
        Insert: {
          client_consent_text?: string | null
          confirmed_at?: string | null
          consent_text?: string | null
          consent_version?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          locale?: string
          marketing_consent?: boolean
          product_id?: string | null
          product_slug?: string | null
          source: string
          token_hash: string
        }
        Update: {
          client_consent_text?: string | null
          confirmed_at?: string | null
          consent_text?: string | null
          consent_version?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          locale?: string
          marketing_consent?: boolean
          product_id?: string | null
          product_slug?: string | null
          source?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_submissions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      license_mail_receipts: {
        Row: {
          created_at: string
          mail_key: string
        }
        Insert: {
          created_at?: string
          mail_key: string
        }
        Update: {
          created_at?: string
          mail_key?: string
        }
        Relationships: []
      }
      license_reissues: {
        Row: {
          created_at: string
          id: string
          license_id: string
          mailed_at: string | null
          old_token_sha256: string
          previous_kid: string
        }
        Insert: {
          created_at?: string
          id?: string
          license_id: string
          mailed_at?: string | null
          old_token_sha256: string
          previous_kid: string
        }
        Update: {
          created_at?: string
          id?: string
          license_id?: string
          mailed_at?: string | null
          old_token_sha256?: string
          previous_kid?: string
        }
        Relationships: [
          {
            foreignKeyName: "license_reissues_license_id_fkey"
            columns: ["license_id"]
            isOneToOne: false
            referencedRelation: "issued_licenses"
            referencedColumns: ["id"]
          },
        ]
      }
      maintenance_mode: {
        Row: {
          changed_at: string
          changed_by: string | null
          enabled: boolean
          expected_end_at: string | null
          id: boolean
          message: string | null
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          enabled?: boolean
          expected_end_at?: string | null
          id?: boolean
          message?: string | null
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          enabled?: boolean
          expected_end_at?: string | null
          id?: boolean
          message?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_mode_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "maintenance_mode_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      order_bumps: {
        Row: {
          access_duration_days: number | null
          bump_description: string | null
          bump_price: number | null
          bump_product_id: string
          bump_title: string
          created_at: string
          display_order: number
          id: string
          is_active: boolean
          main_product_id: string
          updated_at: string
          urgency_duration_minutes: number | null
        }
        Insert: {
          access_duration_days?: number | null
          bump_description?: string | null
          bump_price?: number | null
          bump_product_id: string
          bump_title: string
          created_at?: string
          display_order?: number
          id?: string
          is_active?: boolean
          main_product_id: string
          updated_at?: string
          urgency_duration_minutes?: number | null
        }
        Update: {
          access_duration_days?: number | null
          bump_description?: string | null
          bump_price?: number | null
          bump_product_id?: string
          bump_title?: string
          created_at?: string
          display_order?: number
          id?: string
          is_active?: boolean
          main_product_id?: string
          updated_at?: string
          urgency_duration_minutes?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_bumps_bump_product_id_fkey"
            columns: ["bump_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_bumps_main_product_id_fkey"
            columns: ["main_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      order_bundle_components: {
        Row: {
          bundle_product_id: string
          component_product_id: string
          created_at: string
          transaction_id: string
        }
        Insert: {
          bundle_product_id: string
          component_product_id: string
          created_at?: string
          transaction_id: string
        }
        Update: {
          bundle_product_id?: string
          component_product_id?: string
          created_at?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_bundle_components_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      order_payment_attempts: {
        Row: {
          amount: number
          checkout_url: string | null
          completed_at: string | null
          created_at: string
          currency: string
          expires_at: string
          id: string
          kind: string
          refund_id: string | null
          status: string
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          transaction_id: string
        }
        Insert: {
          amount: number
          checkout_url?: string | null
          completed_at?: string | null
          created_at?: string
          currency: string
          expires_at: string
          id?: string
          kind: string
          refund_id?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          transaction_id: string
        }
        Update: {
          amount?: number
          checkout_url?: string | null
          completed_at?: string | null
          created_at?: string
          currency?: string
          expires_at?: string
          id?: string
          kind?: string
          refund_id?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_payment_attempts_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      oto_offers: {
        Row: {
          created_at: string
          discount_type: string
          discount_value: number
          display_order: number
          downsell_discount_type: string | null
          downsell_discount_value: number | null
          downsell_duration_minutes: number | null
          downsell_product_id: string | null
          duration_minutes: number
          id: string
          is_active: boolean
          oto_product_id: string
          source_product_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          discount_type: string
          discount_value: number
          display_order?: number
          downsell_discount_type?: string | null
          downsell_discount_value?: number | null
          downsell_duration_minutes?: number | null
          downsell_product_id?: string | null
          duration_minutes?: number
          id?: string
          is_active?: boolean
          oto_product_id: string
          source_product_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          discount_type?: string
          discount_value?: number
          display_order?: number
          downsell_discount_type?: string | null
          downsell_discount_value?: number | null
          downsell_duration_minutes?: number | null
          downsell_product_id?: string | null
          duration_minutes?: number
          id?: string
          is_active?: boolean
          oto_product_id?: string
          source_product_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "oto_offers_downsell_product_id_fkey"
            columns: ["downsell_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oto_offers_oto_product_id_fkey"
            columns: ["oto_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oto_offers_source_product_id_fkey"
            columns: ["source_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_disputes: {
        Row: {
          account_access: Json
          closed: boolean
          guest_access: Json
          payload: Json
          previous_payment_status: string
          revoked_license_ids: string[]
          status: string
          stripe_dispute_id: string
          suspended_at: string
          transaction_id: string
        }
        Insert: {
          account_access?: Json
          closed?: boolean
          guest_access?: Json
          payload?: Json
          previous_payment_status: string
          revoked_license_ids?: string[]
          status: string
          stripe_dispute_id: string
          suspended_at: string
          transaction_id: string
        }
        Update: {
          account_access?: Json
          closed?: boolean
          guest_access?: Json
          payload?: Json
          previous_payment_status?: string
          revoked_license_ids?: string[]
          status?: string
          stripe_dispute_id?: string
          suspended_at?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_disputes_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_line_items: {
        Row: {
          access_duration_override: number | null
          base_discounted_total: number | null
          base_net_amount: number | null
          created_at: string
          currency: string
          discounted_total: number | null
          id: string
          item_type: Database["public"]["Enums"]["line_item_type"]
          metadata: Json
          net_amount: number | null
          order_bump_id: string | null
          product_id: string | null
          product_name: string | null
          quantity: number
          refund_policy_is_refundable: boolean | null
          refund_policy_period_days: number | null
          session_id: string | null
          session_label: string | null
          session_starts_at: string | null
          tax_amount: number | null
          tax_behavior: string | null
          tax_breakdown: Json
          taxability_reason: string | null
          tier_id: string | null
          tier_label: string | null
          total_price: number
          transaction_id: string
          unit_price: number
          vat_exempt: boolean
          vat_rate: number | null
        }
        Insert: {
          access_duration_override?: number | null
          base_discounted_total?: number | null
          base_net_amount?: number | null
          created_at?: string
          currency: string
          discounted_total?: number | null
          id?: string
          item_type: Database["public"]["Enums"]["line_item_type"]
          metadata?: Json
          net_amount?: number | null
          order_bump_id?: string | null
          product_id?: string | null
          product_name?: string | null
          quantity?: number
          refund_policy_is_refundable?: boolean | null
          refund_policy_period_days?: number | null
          session_id?: string | null
          session_label?: string | null
          session_starts_at?: string | null
          tax_amount?: number | null
          tax_behavior?: string | null
          tax_breakdown?: Json
          taxability_reason?: string | null
          tier_id?: string | null
          tier_label?: string | null
          total_price: number
          transaction_id: string
          unit_price: number
          vat_exempt?: boolean
          vat_rate?: number | null
        }
        Update: {
          access_duration_override?: number | null
          base_discounted_total?: number | null
          base_net_amount?: number | null
          created_at?: string
          currency?: string
          discounted_total?: number | null
          id?: string
          item_type?: Database["public"]["Enums"]["line_item_type"]
          metadata?: Json
          net_amount?: number | null
          order_bump_id?: string | null
          product_id?: string | null
          product_name?: string | null
          quantity?: number
          refund_policy_is_refundable?: boolean | null
          refund_policy_period_days?: number | null
          session_id?: string | null
          session_label?: string | null
          session_starts_at?: string | null
          tax_amount?: number | null
          tax_behavior?: string | null
          tax_breakdown?: Json
          taxability_reason?: string | null
          tier_id?: string | null
          tier_label?: string | null
          total_price?: number
          transaction_id?: string
          unit_price?: number
          vat_exempt?: boolean
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_line_items_order_bump_id_fkey"
            columns: ["order_bump_id"]
            isOneToOne: false
            referencedRelation: "order_bumps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_line_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_line_items_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_method_config: {
        Row: {
          available_payment_methods: Json | null
          config_mode: string
          created_at: string
          currency_overrides: Json | null
          custom_payment_methods: Json | null
          enable_apple_pay: boolean
          enable_express_checkout: boolean
          enable_google_pay: boolean
          enable_link: boolean
          id: number
          last_modified_by: string | null
          payment_method_order: Json | null
          stripe_pmc_id: string | null
          stripe_pmc_last_synced: string | null
          stripe_pmc_name: string | null
          updated_at: string
        }
        Insert: {
          available_payment_methods?: Json | null
          config_mode?: string
          created_at?: string
          currency_overrides?: Json | null
          custom_payment_methods?: Json | null
          enable_apple_pay?: boolean
          enable_express_checkout?: boolean
          enable_google_pay?: boolean
          enable_link?: boolean
          id?: number
          last_modified_by?: string | null
          payment_method_order?: Json | null
          stripe_pmc_id?: string | null
          stripe_pmc_last_synced?: string | null
          stripe_pmc_name?: string | null
          updated_at?: string
        }
        Update: {
          available_payment_methods?: Json | null
          config_mode?: string
          created_at?: string
          currency_overrides?: Json | null
          custom_payment_methods?: Json | null
          enable_apple_pay?: boolean
          enable_express_checkout?: boolean
          enable_google_pay?: boolean
          enable_link?: boolean
          id?: number
          last_modified_by?: string | null
          payment_method_order?: Json | null
          stripe_pmc_id?: string | null
          stripe_pmc_last_synced?: string | null
          stripe_pmc_name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_method_config_last_modified_by_fkey"
            columns: ["last_modified_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "payment_method_config_last_modified_by_fkey"
            columns: ["last_modified_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      payment_providers: {
        Row: {
          created_at: string
          id: string
          kind: string
        }
        Insert: {
          created_at?: string
          id: string
          kind: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
        }
        Relationships: []
      }
      payment_refund_events: {
        Row: {
          created_at: string
          notified: boolean
          previous_status: string | null
          status: string | null
          stripe_refund_id: string
          version: number
        }
        Insert: {
          created_at?: string
          notified?: boolean
          previous_status?: string | null
          status?: string | null
          stripe_refund_id: string
          version: number
        }
        Update: {
          created_at?: string
          notified?: boolean
          previous_status?: string | null
          status?: string | null
          stripe_refund_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "payment_refund_events_stripe_refund_id_fkey"
            columns: ["stripe_refund_id"]
            isOneToOne: false
            referencedRelation: "payment_refunds"
            referencedColumns: ["stripe_refund_id"]
          },
        ]
      }
      payment_refunds: {
        Row: {
          amount: number
          created_at: string
          currency: string
          notified_version: number
          previous_status: string | null
          request_reopened_at: string | null
          restored_at: string | null
          status: string | null
          stripe_refund_id: string
          transaction_id: string
          updated_at: string
          version: number
        }
        Insert: {
          amount: number
          created_at?: string
          currency: string
          notified_version?: number
          previous_status?: string | null
          request_reopened_at?: string | null
          restored_at?: string | null
          status?: string | null
          stripe_refund_id: string
          transaction_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          notified_version?: number
          previous_status?: string | null
          request_reopened_at?: string | null
          restored_at?: string | null
          status?: string | null
          stripe_refund_id?: string
          transaction_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "payment_refunds_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_transactions: {
        Row: {
          abandoned_at: string | null
          access_terms: Json
          amount: number
          base_amount: number | null
          base_currency: string | null
          bundle_components_recorded_at: string | null
          cancel_note: string | null
          cancel_reason: string | null
          cancelled_mail_delivery_unknown: boolean
          cancelled_mail_sent_at: string | null
          coupon_id: string | null
          created_at: string
          currency: string
          custom_field_values: Json
          customer_email: string
          delivery_consent: Json | null
          delivery_consent_mailed_at: string | null
          expires_at: string | null
          fulfillment_claimed_at: string | null
          fulfillment_pending: boolean
          fx_margin_bps: number | null
          fx_rate: number | null
          fx_rate_at: string | null
          fx_rate_mid: number | null
          fx_source: string | null
          held_coupon_id: string | null
          held_sale_quantity: number
          id: string
          import_batch_id: string | null
          invoice_hold_at: string | null
          invoice_livemode: boolean | null
          livemode: boolean
          metadata: Json
          net_total: number | null
          notice_mail_attempts: number
          notice_mail_retry_at: string | null
          order_cancelled_notified_at: string | null
          order_details: Json | null
          order_invoice_issued_notified_at: string | null
          order_number: number
          order_overdue_notified_at: string | null
          order_placed_notified_at: string | null
          order_reminder_notified_at: string | null
          order_reopened_notified_at: string | null
          order_transfer_declared_notified_at: string | null
          paid_at: string | null
          participants_completed_at: string | null
          participants_mail_retry_at: string | null
          participants_mail_sent_at: string | null
          participants_reminder2_sent_at: string | null
          payment_due_at: string | null
          payment_provider: string
          presentment_amount: number | null
          presentment_currency: string | null
          pricing_snapshot_version: number | null
          product_id: string | null
          product_name: string | null
          provider_payment_ref: string | null
          refund_id: string | null
          refund_policy_is_refundable: boolean | null
          refund_policy_period_days: number | null
          refund_reason: string | null
          refund_status: string | null
          refunded_amount: number | null
          refunded_at: string | null
          refunded_by: string | null
          release_at: string | null
          reminder_at: string | null
          reminder_mail_delivery_unknown: boolean
          reminder_mail_sent_at: string | null
          reopened_at: string | null
          sales_mode: string | null
          session_id: string | null
          settled_via: string | null
          source_gateway: string | null
          source_ref: string | null
          source_system: string | null
          status: string
          stripe_invoice_id: string | null
          stripe_payment_intent_id: string | null
          subscription_id: string | null
          tax_liability: string | null
          tax_snapshot_status: string
          tax_total: number | null
          transfer_declared_at: string | null
          transfer_declared_note: string | null
          transfer_details: Json | null
          transfer_mail_delivery_unknown: boolean
          transfer_mail_sent_at: string | null
          transfer_paid_mail_attempts: number
          transfer_paid_mail_delivery_unknown: boolean
          transfer_paid_mail_retry_at: string | null
          transfer_paid_mail_sent_at: string | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          abandoned_at?: string | null
          access_terms?: Json
          amount: number
          base_amount?: number | null
          base_currency?: string | null
          bundle_components_recorded_at?: string | null
          cancel_note?: string | null
          cancel_reason?: string | null
          cancelled_mail_delivery_unknown?: boolean
          cancelled_mail_sent_at?: string | null
          coupon_id?: string | null
          created_at?: string
          currency: string
          custom_field_values?: Json
          customer_email: string
          delivery_consent?: Json | null
          delivery_consent_mailed_at?: string | null
          expires_at?: string | null
          fulfillment_claimed_at?: string | null
          fulfillment_pending?: boolean
          fx_margin_bps?: number | null
          fx_rate?: number | null
          fx_rate_at?: string | null
          fx_rate_mid?: number | null
          fx_source?: string | null
          held_coupon_id?: string | null
          held_sale_quantity?: number
          id?: string
          import_batch_id?: string | null
          invoice_hold_at?: string | null
          invoice_livemode?: boolean | null
          livemode?: boolean
          metadata?: Json
          net_total?: number | null
          notice_mail_attempts?: number
          notice_mail_retry_at?: string | null
          order_cancelled_notified_at?: string | null
          order_details?: Json | null
          order_invoice_issued_notified_at?: string | null
          order_number?: number
          order_overdue_notified_at?: string | null
          order_placed_notified_at?: string | null
          order_reminder_notified_at?: string | null
          order_reopened_notified_at?: string | null
          order_transfer_declared_notified_at?: string | null
          paid_at?: string | null
          participants_completed_at?: string | null
          participants_mail_retry_at?: string | null
          participants_mail_sent_at?: string | null
          participants_reminder2_sent_at?: string | null
          payment_due_at?: string | null
          payment_provider?: string
          presentment_amount?: number | null
          presentment_currency?: string | null
          pricing_snapshot_version?: number | null
          product_id?: string | null
          product_name?: string | null
          provider_payment_ref?: string | null
          refund_id?: string | null
          refund_policy_is_refundable?: boolean | null
          refund_policy_period_days?: number | null
          refund_reason?: string | null
          refund_status?: string | null
          refunded_amount?: number | null
          refunded_at?: string | null
          refunded_by?: string | null
          release_at?: string | null
          reminder_at?: string | null
          reminder_mail_delivery_unknown?: boolean
          reminder_mail_sent_at?: string | null
          reopened_at?: string | null
          sales_mode?: string | null
          session_id?: string | null
          settled_via?: string | null
          source_gateway?: string | null
          source_ref?: string | null
          source_system?: string | null
          status?: string
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
          subscription_id?: string | null
          tax_liability?: string | null
          tax_snapshot_status?: string
          tax_total?: number | null
          transfer_declared_at?: string | null
          transfer_declared_note?: string | null
          transfer_details?: Json | null
          transfer_mail_delivery_unknown?: boolean
          transfer_mail_sent_at?: string | null
          transfer_paid_mail_attempts?: number
          transfer_paid_mail_delivery_unknown?: boolean
          transfer_paid_mail_retry_at?: string | null
          transfer_paid_mail_sent_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          abandoned_at?: string | null
          access_terms?: Json
          amount?: number
          base_amount?: number | null
          base_currency?: string | null
          bundle_components_recorded_at?: string | null
          cancel_note?: string | null
          cancel_reason?: string | null
          cancelled_mail_delivery_unknown?: boolean
          cancelled_mail_sent_at?: string | null
          coupon_id?: string | null
          created_at?: string
          currency?: string
          custom_field_values?: Json
          customer_email?: string
          delivery_consent?: Json | null
          delivery_consent_mailed_at?: string | null
          expires_at?: string | null
          fulfillment_claimed_at?: string | null
          fulfillment_pending?: boolean
          fx_margin_bps?: number | null
          fx_rate?: number | null
          fx_rate_at?: string | null
          fx_rate_mid?: number | null
          fx_source?: string | null
          held_coupon_id?: string | null
          held_sale_quantity?: number
          id?: string
          import_batch_id?: string | null
          invoice_hold_at?: string | null
          invoice_livemode?: boolean | null
          livemode?: boolean
          metadata?: Json
          net_total?: number | null
          notice_mail_attempts?: number
          notice_mail_retry_at?: string | null
          order_cancelled_notified_at?: string | null
          order_details?: Json | null
          order_invoice_issued_notified_at?: string | null
          order_number?: number
          order_overdue_notified_at?: string | null
          order_placed_notified_at?: string | null
          order_reminder_notified_at?: string | null
          order_reopened_notified_at?: string | null
          order_transfer_declared_notified_at?: string | null
          paid_at?: string | null
          participants_completed_at?: string | null
          participants_mail_retry_at?: string | null
          participants_mail_sent_at?: string | null
          participants_reminder2_sent_at?: string | null
          payment_due_at?: string | null
          payment_provider?: string
          presentment_amount?: number | null
          presentment_currency?: string | null
          pricing_snapshot_version?: number | null
          product_id?: string | null
          product_name?: string | null
          provider_payment_ref?: string | null
          refund_id?: string | null
          refund_policy_is_refundable?: boolean | null
          refund_policy_period_days?: number | null
          refund_reason?: string | null
          refund_status?: string | null
          refunded_amount?: number | null
          refunded_at?: string | null
          refunded_by?: string | null
          release_at?: string | null
          reminder_at?: string | null
          reminder_mail_delivery_unknown?: boolean
          reminder_mail_sent_at?: string | null
          reopened_at?: string | null
          sales_mode?: string | null
          session_id?: string | null
          settled_via?: string | null
          source_gateway?: string | null
          source_ref?: string | null
          source_system?: string | null
          status?: string
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
          subscription_id?: string | null
          tax_liability?: string | null
          tax_snapshot_status?: string
          tax_total?: number | null
          transfer_declared_at?: string | null
          transfer_declared_note?: string | null
          transfer_details?: Json | null
          transfer_mail_delivery_unknown?: boolean
          transfer_mail_sent_at?: string | null
          transfer_paid_mail_attempts?: number
          transfer_paid_mail_delivery_unknown?: boolean
          transfer_paid_mail_retry_at?: string | null
          transfer_paid_mail_sent_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_transactions_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_import_batch_id_fkey"
            columns: ["import_batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_payment_provider_fkey"
            columns: ["payment_provider"]
            isOneToOne: false
            referencedRelation: "payment_providers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_refunded_by_fkey"
            columns: ["refunded_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "payment_transactions_refunded_by_fkey"
            columns: ["refunded_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "payment_transactions_settled_via_fkey"
            columns: ["settled_via"]
            isOneToOne: false
            referencedRelation: "payment_providers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "payment_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      product_categories: {
        Row: {
          category_id: string
          created_at: string
          product_id: string
        }
        Insert: {
          category_id: string
          created_at?: string
          product_id: string
        }
        Update: {
          category_id?: string
          created_at?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_categories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_categories_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_offer_config: {
        Row: {
          draft: Json | null
          product_id: string
          published: Json | null
          revision: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          draft?: Json | null
          product_id: string
          published?: Json | null
          revision?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          draft?: Json | null
          product_id?: string
          published?: Json | null
          revision?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_offer_config_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: true
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_offer_config_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "product_offer_config_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      product_offer_history: {
        Row: {
          actor_id: string | null
          created_at: string
          draft: Json | null
          operation: string
          product_id: string
          published: Json | null
          restored_from: number | null
          revision: number
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          draft?: Json | null
          operation: string
          product_id: string
          published?: Json | null
          restored_from?: number | null
          revision: number
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          draft?: Json | null
          operation?: string
          product_id?: string
          published?: Json | null
          restored_from?: number | null
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_offer_history_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "product_offer_history_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "product_offer_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_offer_history_product_id_restored_from_fkey"
            columns: ["product_id", "restored_from"]
            isOneToOne: false
            referencedRelation: "product_offer_history"
            referencedColumns: ["product_id", "revision"]
          },
        ]
      }
      product_price_history: {
        Row: {
          change_reason: string | null
          changed_by: string | null
          created_at: string
          currency: string
          effective_from: string
          effective_until: string | null
          id: string
          price: number
          price_includes_vat: boolean | null
          product_id: string
          sale_price: number | null
          vat_rate: number | null
        }
        Insert: {
          change_reason?: string | null
          changed_by?: string | null
          created_at?: string
          currency: string
          effective_from?: string
          effective_until?: string | null
          id?: string
          price: number
          price_includes_vat?: boolean | null
          product_id: string
          sale_price?: number | null
          vat_rate?: number | null
        }
        Update: {
          change_reason?: string | null
          changed_by?: string | null
          created_at?: string
          currency?: string
          effective_from?: string
          effective_until?: string | null
          id?: string
          price?: number
          price_includes_vat?: boolean | null
          product_id?: string
          sale_price?: number | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_price_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "product_price_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "product_price_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_price_tiers: {
        Row: {
          id: string
          label: string | null
          price: number
          sale_ends_at: string | null
          seats: number | null
          session_id: string
          sort: number
        }
        Insert: {
          id?: string
          label?: string | null
          price: number
          sale_ends_at?: string | null
          seats?: number | null
          session_id: string
          sort: number
        }
        Update: {
          id?: string
          label?: string | null
          price?: number
          sale_ends_at?: string | null
          seats?: number | null
          session_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_price_tiers_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "product_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      product_sessions: {
        Row: {
          capacity: number | null
          created_at: string
          ends_at: string | null
          extra_days: string | null
          id: string
          online_url: string | null
          product_id: string
          sales_open: boolean
          sort: number
          starts_at: string
          timezone: string
          title: string | null
          updated_at: string
          venue: string | null
        }
        Insert: {
          capacity?: number | null
          created_at?: string
          ends_at?: string | null
          extra_days?: string | null
          id?: string
          online_url?: string | null
          product_id: string
          sales_open?: boolean
          sort?: number
          starts_at: string
          timezone?: string
          title?: string | null
          updated_at?: string
          venue?: string | null
        }
        Update: {
          capacity?: number | null
          created_at?: string
          ends_at?: string | null
          extra_days?: string | null
          id?: string
          online_url?: string | null
          product_id?: string
          sales_open?: boolean
          sort?: number
          starts_at?: string
          timezone?: string
          title?: string | null
          updated_at?: string
          venue?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_sessions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_tags: {
        Row: {
          created_at: string
          product_id: string
          tag_id: string
        }
        Insert: {
          created_at?: string
          product_id: string
          tag_id: string
        }
        Update: {
          created_at?: string
          product_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_tags_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variant_groups: {
        Row: {
          created_at: string
          display_order: number
          group_id: string
          id: string
          is_featured: boolean
          product_id: string
          variant_name: string | null
        }
        Insert: {
          created_at?: string
          display_order?: number
          group_id: string
          id?: string
          is_featured?: boolean
          product_id: string
          variant_name?: string | null
        }
        Update: {
          created_at?: string
          display_order?: number
          group_id?: string
          id?: string
          is_featured?: boolean
          product_id?: string
          variant_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_variant_groups_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "variant_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_variant_groups_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          allow_custom_price: boolean
          allow_repeat_purchase: boolean
          archived_at: string | null
          auto_grant_duration_days: number | null
          available_from: string | null
          available_until: string | null
          billing_interval: string | null
          billing_interval_count: number | null
          checkout_profile: Json | null
          checkout_template: string
          content_config: Json
          content_delivery_type: string
          created_at: string
          currency: string
          custom_checkout_fields: Json
          custom_price_min: number | null
          custom_price_presets: Json | null
          delivery_consent_required: boolean
          delivery_consent_text_en: string | null
          delivery_consent_text_pl: string | null
          description: string | null
          embed_enabled: boolean
          enable_waitlist: boolean
          event_mode: boolean
          features: Json | null
          icon: string | null
          id: string
          image_url: string | null
          is_active: boolean
          is_bundle: boolean
          is_featured: boolean
          is_listed: boolean
          is_refundable: boolean
          issue_license_on_purchase: boolean
          layout_template: string
          lead_consent_required: boolean
          lead_consent_text_en: string
          lead_consent_text_pl: string
          lead_consent_version: string
          license_duration_days: number | null
          license_tier: string | null
          long_description: string | null
          marketing_fields: Json
          name: string
          omnibus_exempt: boolean
          pass_params_to_redirect: boolean
          payment_grace_days: number
          preview_video_config: Json
          preview_video_url: string | null
          price: number
          price_includes_vat: boolean
          product_type: string
          recurring_price: number | null
          refund_period_days: number | null
          renewal_after_sale: boolean
          renewal_duration_days: number | null
          renewal_enabled: boolean
          renewal_price: number | null
          sale_price: number | null
          sale_price_until: string | null
          sale_quantity_limit: number | null
          sale_quantity_sold: number
          sales_mode: string
          seller_id: string | null
          show_price_presets: boolean
          slug: string
          stripe_price_id: string | null
          stripe_product_id: string | null
          stripe_tax_code: string | null
          success_redirect_url: string | null
          thumbnail_url: string | null
          trial_days: number | null
          updated_at: string
          vat_exempt: boolean
          vat_exempt_note: string | null
          vat_rate: number | null
          webhook_revision: number
        }
        Insert: {
          allow_custom_price?: boolean
          allow_repeat_purchase?: boolean
          archived_at?: string | null
          auto_grant_duration_days?: number | null
          available_from?: string | null
          available_until?: string | null
          billing_interval?: string | null
          billing_interval_count?: number | null
          checkout_profile?: Json | null
          checkout_template?: string
          content_config?: Json
          content_delivery_type?: string
          created_at?: string
          currency?: string
          custom_checkout_fields?: Json
          custom_price_min?: number | null
          custom_price_presets?: Json | null
          delivery_consent_required?: boolean
          delivery_consent_text_en?: string | null
          delivery_consent_text_pl?: string | null
          description?: string | null
          embed_enabled?: boolean
          enable_waitlist?: boolean
          event_mode?: boolean
          features?: Json | null
          icon?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          is_bundle?: boolean
          is_featured?: boolean
          is_listed?: boolean
          is_refundable?: boolean
          issue_license_on_purchase?: boolean
          layout_template?: string
          lead_consent_required?: boolean
          lead_consent_text_en?: string
          lead_consent_text_pl?: string
          lead_consent_version?: string
          license_duration_days?: number | null
          license_tier?: string | null
          long_description?: string | null
          marketing_fields?: Json
          name: string
          omnibus_exempt?: boolean
          pass_params_to_redirect?: boolean
          payment_grace_days?: number
          preview_video_config?: Json
          preview_video_url?: string | null
          price?: number
          price_includes_vat?: boolean
          product_type?: string
          recurring_price?: number | null
          refund_period_days?: number | null
          renewal_after_sale?: boolean
          renewal_duration_days?: number | null
          renewal_enabled?: boolean
          renewal_price?: number | null
          sale_price?: number | null
          sale_price_until?: string | null
          sale_quantity_limit?: number | null
          sale_quantity_sold?: number
          sales_mode?: string
          seller_id?: string | null
          show_price_presets?: boolean
          slug: string
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          stripe_tax_code?: string | null
          success_redirect_url?: string | null
          thumbnail_url?: string | null
          trial_days?: number | null
          updated_at?: string
          vat_exempt?: boolean
          vat_exempt_note?: string | null
          vat_rate?: number | null
          webhook_revision?: number
        }
        Update: {
          allow_custom_price?: boolean
          allow_repeat_purchase?: boolean
          archived_at?: string | null
          auto_grant_duration_days?: number | null
          available_from?: string | null
          available_until?: string | null
          billing_interval?: string | null
          billing_interval_count?: number | null
          checkout_profile?: Json | null
          checkout_template?: string
          content_config?: Json
          content_delivery_type?: string
          created_at?: string
          currency?: string
          custom_checkout_fields?: Json
          custom_price_min?: number | null
          custom_price_presets?: Json | null
          delivery_consent_required?: boolean
          delivery_consent_text_en?: string | null
          delivery_consent_text_pl?: string | null
          description?: string | null
          embed_enabled?: boolean
          enable_waitlist?: boolean
          event_mode?: boolean
          features?: Json | null
          icon?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          is_bundle?: boolean
          is_featured?: boolean
          is_listed?: boolean
          is_refundable?: boolean
          issue_license_on_purchase?: boolean
          layout_template?: string
          lead_consent_required?: boolean
          lead_consent_text_en?: string
          lead_consent_text_pl?: string
          lead_consent_version?: string
          license_duration_days?: number | null
          license_tier?: string | null
          long_description?: string | null
          marketing_fields?: Json
          name?: string
          omnibus_exempt?: boolean
          pass_params_to_redirect?: boolean
          payment_grace_days?: number
          preview_video_config?: Json
          preview_video_url?: string | null
          price?: number
          price_includes_vat?: boolean
          product_type?: string
          recurring_price?: number | null
          refund_period_days?: number | null
          renewal_after_sale?: boolean
          renewal_duration_days?: number | null
          renewal_enabled?: boolean
          renewal_price?: number | null
          sale_price?: number | null
          sale_price_until?: string | null
          sale_quantity_limit?: number | null
          sale_quantity_sold?: number
          sales_mode?: string
          seller_id?: string | null
          show_price_presets?: boolean
          slug?: string
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          stripe_tax_code?: string | null
          success_redirect_url?: string | null
          thumbnail_url?: string | null
          trial_days?: number | null
          updated_at?: string
          vat_exempt?: boolean
          vat_exempt_note?: string | null
          vat_rate?: number | null
          webhook_revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "products_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "products_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      profiles: {
        Row: {
          address_line1: string | null
          address_line2: string | null
          avatar_url: string | null
          city: string | null
          company_name: string | null
          country: string | null
          created_at: string
          display_name: string | null
          first_name: string | null
          full_name: string | null
          id: string
          last_name: string | null
          preferred_language: string | null
          state: string | null
          tax_id: string | null
          timezone: string | null
          updated_at: string
          zip_code: string | null
        }
        Insert: {
          address_line1?: string | null
          address_line2?: string | null
          avatar_url?: string | null
          city?: string | null
          company_name?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          first_name?: string | null
          full_name?: string | null
          id: string
          last_name?: string | null
          preferred_language?: string | null
          state?: string | null
          tax_id?: string | null
          timezone?: string | null
          updated_at?: string
          zip_code?: string | null
        }
        Update: {
          address_line1?: string | null
          address_line2?: string | null
          avatar_url?: string | null
          city?: string | null
          company_name?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          first_name?: string | null
          full_name?: string | null
          id?: string
          last_name?: string | null
          preferred_language?: string | null
          state?: string | null
          tax_id?: string | null
          timezone?: string | null
          updated_at?: string
          zip_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "profiles_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      purchase_attribution: {
        Row: {
          affiliate_member_id: string | null
          channel: string
          click_id: string | null
          click_id_expires_at: string | null
          click_id_type: string | null
          consent: string
          country: string | null
          created_at: string
          device_class: string
          first_at: string | null
          first_campaign: string | null
          first_channel: string | null
          first_content: string | null
          first_landing_path: string | null
          first_medium: string | null
          first_referrer_host: string | null
          first_seen_at: string | null
          first_source: string | null
          first_term: string | null
          first_utm_id: string | null
          id: string
          kind: string
          last_at: string | null
          last_campaign: string | null
          last_content: string | null
          last_landing_path: string | null
          last_medium: string | null
          last_referrer_host: string | null
          last_source: string | null
          last_term: string | null
          last_utm_id: string | null
          mode: string
          product_id: string | null
          sessions_count: number | null
          transaction_id: string | null
          user_id: string | null
        }
        Insert: {
          affiliate_member_id?: string | null
          channel: string
          click_id?: string | null
          click_id_expires_at?: string | null
          click_id_type?: string | null
          consent: string
          country?: string | null
          created_at?: string
          device_class?: string
          first_at?: string | null
          first_campaign?: string | null
          first_channel?: string | null
          first_content?: string | null
          first_landing_path?: string | null
          first_medium?: string | null
          first_referrer_host?: string | null
          first_seen_at?: string | null
          first_source?: string | null
          first_term?: string | null
          first_utm_id?: string | null
          id?: string
          kind: string
          last_at?: string | null
          last_campaign?: string | null
          last_content?: string | null
          last_landing_path?: string | null
          last_medium?: string | null
          last_referrer_host?: string | null
          last_source?: string | null
          last_term?: string | null
          last_utm_id?: string | null
          mode: string
          product_id?: string | null
          sessions_count?: number | null
          transaction_id?: string | null
          user_id?: string | null
        }
        Update: {
          affiliate_member_id?: string | null
          channel?: string
          click_id?: string | null
          click_id_expires_at?: string | null
          click_id_type?: string | null
          consent?: string
          country?: string | null
          created_at?: string
          device_class?: string
          first_at?: string | null
          first_campaign?: string | null
          first_channel?: string | null
          first_content?: string | null
          first_landing_path?: string | null
          first_medium?: string | null
          first_referrer_host?: string | null
          first_seen_at?: string | null
          first_source?: string | null
          first_term?: string | null
          first_utm_id?: string | null
          id?: string
          kind?: string
          last_at?: string | null
          last_campaign?: string | null
          last_content?: string | null
          last_landing_path?: string | null
          last_medium?: string | null
          last_referrer_host?: string | null
          last_source?: string | null
          last_term?: string | null
          last_utm_id?: string | null
          mode?: string
          product_id?: string | null
          sessions_count?: number | null
          transaction_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_attribution_affiliate_member_id_fkey"
            columns: ["affiliate_member_id"]
            isOneToOne: false
            referencedRelation: "affiliate_memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_attribution_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_attribution_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_attribution_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "purchase_attribution_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          call_count: number
          created_at: string
          function_name: string
          updated_at: string
          user_id: string
          window_start: string
        }
        Insert: {
          call_count?: number
          created_at?: string
          function_name: string
          updated_at?: string
          user_id: string
          window_start: string
        }
        Update: {
          call_count?: number
          created_at?: string
          function_name?: string
          updated_at?: string
          user_id?: string
          window_start?: string
        }
        Relationships: []
      }
      refund_requests: {
        Row: {
          admin_id: string | null
          admin_response: string | null
          buyer_message: string | null
          created_at: string
          currency: string
          customer_email: string
          id: string
          processed_at: string | null
          product_id: string | null
          reason: string | null
          requested_amount: number
          status: string
          transaction_id: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          admin_id?: string | null
          admin_response?: string | null
          buyer_message?: string | null
          created_at?: string
          currency: string
          customer_email: string
          id?: string
          processed_at?: string | null
          product_id?: string | null
          reason?: string | null
          requested_amount: number
          status?: string
          transaction_id: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          admin_id?: string | null
          admin_response?: string | null
          buyer_message?: string | null
          created_at?: string
          currency?: string
          customer_email?: string
          id?: string
          processed_at?: string | null
          product_id?: string | null
          reason?: string | null
          requested_amount?: number
          status?: string
          transaction_id?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "refund_requests_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "refund_requests_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "refund_requests_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_requests_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "refund_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      revenue_goals: {
        Row: {
          created_at: string
          currency: string | null
          goal_amount: number
          id: string
          product_id: string | null
          start_date: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          currency?: string | null
          goal_amount: number
          id?: string
          product_id?: string | null
          start_date?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          currency?: string | null
          goal_amount?: number
          id?: string
          product_id?: string | null
          start_date?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "revenue_goals_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_unit_counts: {
        Row: {
          id: number
          product_id: string
          returned_at: string | null
          transaction_id: string
          units: number
        }
        Insert: {
          id?: never
          product_id: string
          returned_at?: string | null
          transaction_id: string
          units: number
        }
        Update: {
          id?: never
          product_id?: string
          returned_at?: string | null
          transaction_id?: string
          units?: number
        }
        Relationships: [
          {
            foreignKeyName: "sale_unit_counts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_unit_counts_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_currencies: {
        Row: {
          currency: string
          enabled: boolean
          fixed_rate: number | null
          fixed_rate_base: string | null
          margin_bps: number | null
          rate_mode: string
          rounding_enabled: boolean | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          currency: string
          enabled?: boolean
          fixed_rate?: number | null
          fixed_rate_base?: string | null
          margin_bps?: number | null
          rate_mode?: string
          rounding_enabled?: boolean | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          currency?: string
          enabled?: boolean
          fixed_rate?: number | null
          fixed_rate_base?: string | null
          margin_bps?: number | null
          rate_mode?: string
          rounding_enabled?: boolean | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      sales_currency_countries: {
        Row: {
          country: string
          currency: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          country: string
          currency: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          country?: string
          currency?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      seat_reservations: {
        Row: {
          confirmed_at: string | null
          created_at: string
          expires_at: string | null
          id: string
          quantity: number
          released_at: string | null
          session_id: string | null
          status: string
          tier_id: string | null
          transaction_id: string
        }
        Insert: {
          confirmed_at?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          quantity: number
          released_at?: string | null
          session_id?: string | null
          status: string
          tier_id?: string | null
          transaction_id: string
        }
        Update: {
          confirmed_at?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          quantity?: number
          released_at?: string | null
          session_id?: string | null
          status?: string
          tier_id?: string | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "seat_reservations_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "product_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seat_reservations_tier_id_session_id_fkey"
            columns: ["tier_id", "session_id"]
            isOneToOne: false
            referencedRelation: "product_price_tiers"
            referencedColumns: ["id", "session_id"]
          },
          {
            foreignKeyName: "seat_reservations_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      seller_embed_settings: {
        Row: {
          allowed_embed_origins: string[]
          created_at: string
          seller_id: string
          updated_at: string
        }
        Insert: {
          allowed_embed_origins?: string[]
          created_at?: string
          seller_id: string
          updated_at?: string
        }
        Update: {
          allowed_embed_origins?: string[]
          created_at?: string
          seller_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "seller_embed_settings_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: true
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "seller_embed_settings_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: true
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      seller_license_keys: {
        Row: {
          alg: string
          created_at: string
          custody: string
          encrypted_key: string
          encryption_iv: string
          encryption_tag: string
          id: string
          is_active: boolean
          kid: string
          original_seller_id: string
          public_key: string
          reissue_requested_at: string | null
          revoked_at: string | null
          seller_id: string | null
        }
        Insert: {
          alg?: string
          created_at?: string
          custody: string
          encrypted_key: string
          encryption_iv: string
          encryption_tag: string
          id?: string
          is_active?: boolean
          kid: string
          original_seller_id: string
          public_key: string
          reissue_requested_at?: string | null
          revoked_at?: string | null
          seller_id?: string | null
        }
        Update: {
          alg?: string
          created_at?: string
          custody?: string
          encrypted_key?: string
          encryption_iv?: string
          encryption_tag?: string
          id?: string
          is_active?: boolean
          kid?: string
          original_seller_id?: string
          public_key?: string
          reissue_requested_at?: string | null
          revoked_at?: string | null
          seller_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "seller_license_keys_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "seller_license_keys_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      shop_config: {
        Row: {
          automatic_tax_enabled: boolean | null
          checkout_billing_address: string | null
          checkout_collect_terms: boolean | null
          checkout_expires_hours: number | null
          checkout_theme: string | null
          company_building_no: string | null
          company_city: string | null
          company_flat_no: string | null
          company_legal_name: string | null
          company_phone: string | null
          company_postal: string | null
          company_street: string | null
          complaints_email: string | null
          contact_email: string | null
          country: string | null
          created_at: string
          custom_settings: Json | null
          default_currency: string
          default_sales_mode: string
          dpo_contact: string | null
          font_family: string | null
          foreign_sales_mode: string
          fx_margin_bps: number
          fx_rounding_enabled: boolean
          has_dpo: boolean
          id: string
          is_micro_enterprise: boolean
          is_vat_exempt: boolean
          krs: string | null
          legal_form: string | null
          logo_url: string | null
          managed_payments_enabled: boolean
          nip: string | null
          omnibus_enabled: boolean
          privacy_policy_url: string | null
          regon: string | null
          shop_name: string
          stripe_tax_rate_cache: Json | null
          supabase_buyer_emails: boolean
          tax_id_collection_enabled: boolean | null
          tax_mode: string | null
          tax_rate: number | null
          terms_of_service_url: string | null
          updated_at: string
          vat_exempt_note: string | null
        }
        Insert: {
          automatic_tax_enabled?: boolean | null
          checkout_billing_address?: string | null
          checkout_collect_terms?: boolean | null
          checkout_expires_hours?: number | null
          checkout_theme?: string | null
          company_building_no?: string | null
          company_city?: string | null
          company_flat_no?: string | null
          company_legal_name?: string | null
          company_phone?: string | null
          company_postal?: string | null
          company_street?: string | null
          complaints_email?: string | null
          contact_email?: string | null
          country?: string | null
          created_at?: string
          custom_settings?: Json | null
          default_currency?: string
          default_sales_mode?: string
          dpo_contact?: string | null
          font_family?: string | null
          foreign_sales_mode?: string
          fx_margin_bps?: number
          fx_rounding_enabled?: boolean
          has_dpo?: boolean
          id?: string
          is_micro_enterprise?: boolean
          is_vat_exempt?: boolean
          krs?: string | null
          legal_form?: string | null
          logo_url?: string | null
          managed_payments_enabled?: boolean
          nip?: string | null
          omnibus_enabled?: boolean
          privacy_policy_url?: string | null
          regon?: string | null
          shop_name?: string
          stripe_tax_rate_cache?: Json | null
          supabase_buyer_emails?: boolean
          tax_id_collection_enabled?: boolean | null
          tax_mode?: string | null
          tax_rate?: number | null
          terms_of_service_url?: string | null
          updated_at?: string
          vat_exempt_note?: string | null
        }
        Update: {
          automatic_tax_enabled?: boolean | null
          checkout_billing_address?: string | null
          checkout_collect_terms?: boolean | null
          checkout_expires_hours?: number | null
          checkout_theme?: string | null
          company_building_no?: string | null
          company_city?: string | null
          company_flat_no?: string | null
          company_legal_name?: string | null
          company_phone?: string | null
          company_postal?: string | null
          company_street?: string | null
          complaints_email?: string | null
          contact_email?: string | null
          country?: string | null
          created_at?: string
          custom_settings?: Json | null
          default_currency?: string
          default_sales_mode?: string
          dpo_contact?: string | null
          font_family?: string | null
          foreign_sales_mode?: string
          fx_margin_bps?: number
          fx_rounding_enabled?: boolean
          has_dpo?: boolean
          id?: string
          is_micro_enterprise?: boolean
          is_vat_exempt?: boolean
          krs?: string | null
          legal_form?: string | null
          logo_url?: string | null
          managed_payments_enabled?: boolean
          nip?: string | null
          omnibus_enabled?: boolean
          privacy_policy_url?: string | null
          regon?: string | null
          shop_name?: string
          stripe_tax_rate_cache?: Json | null
          supabase_buyer_emails?: boolean
          tax_id_collection_enabled?: boolean | null
          tax_mode?: string | null
          tax_rate?: number | null
          terms_of_service_url?: string | null
          updated_at?: string
          vat_exempt_note?: string | null
        }
        Relationships: []
      }
      shop_logo: {
        Row: {
          hash: string
          only_row: boolean
          png_base64: string
          updated_at: string
        }
        Insert: {
          hash: string
          only_row?: boolean
          png_base64: string
          updated_at?: string
        }
        Update: {
          hash?: string
          only_row?: boolean
          png_base64?: string
          updated_at?: string
        }
        Relationships: []
      }
      storefront_config: {
        Row: {
          draft: Json | null
          id: boolean
          published: Json
          revision: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          draft?: Json | null
          id?: boolean
          published: Json
          revision?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          draft?: Json | null
          id?: boolean
          published?: Json
          revision?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "storefront_config_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "storefront_config_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      storefront_config_history: {
        Row: {
          actor_id: string | null
          created_at: string
          draft: Json | null
          operation: string
          published: Json
          restored_from: number | null
          revision: number
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          draft?: Json | null
          operation: string
          published: Json
          restored_from?: number | null
          revision: number
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          draft?: Json | null
          operation?: string
          published?: Json
          restored_from?: number | null
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "storefront_config_history_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "storefront_config_history_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "storefront_config_history_restored_from_fkey"
            columns: ["restored_from"]
            isOneToOne: false
            referencedRelation: "storefront_config_history"
            referencedColumns: ["revision"]
          },
        ]
      }
      stripe_configurations: {
        Row: {
          account_id: string | null
          created_at: string
          encrypted_key: string
          encryption_iv: string
          encryption_tag: string
          expires_at: string | null
          id: string
          is_active: boolean
          key_last_4: string
          key_prefix: string
          last_validated_at: string | null
          mode: string
          permissions_registry_version: string | null
          permissions_verified: boolean
          rotation_reminder_sent: boolean | null
          updated_at: string
          webhook_endpoint_id: string | null
          webhook_signing_iv: string | null
          webhook_signing_secret_enc: string | null
          webhook_signing_tag: string | null
        }
        Insert: {
          account_id?: string | null
          created_at?: string
          encrypted_key: string
          encryption_iv: string
          encryption_tag: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_last_4: string
          key_prefix: string
          last_validated_at?: string | null
          mode: string
          permissions_registry_version?: string | null
          permissions_verified?: boolean
          rotation_reminder_sent?: boolean | null
          updated_at?: string
          webhook_endpoint_id?: string | null
          webhook_signing_iv?: string | null
          webhook_signing_secret_enc?: string | null
          webhook_signing_tag?: string | null
        }
        Update: {
          account_id?: string | null
          created_at?: string
          encrypted_key?: string
          encryption_iv?: string
          encryption_tag?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_last_4?: string
          key_prefix?: string
          last_validated_at?: string | null
          mode?: string
          permissions_registry_version?: string | null
          permissions_verified?: boolean
          rotation_reminder_sent?: boolean | null
          updated_at?: string
          webhook_endpoint_id?: string | null
          webhook_signing_iv?: string | null
          webhook_signing_secret_enc?: string | null
          webhook_signing_tag?: string | null
        }
        Relationships: []
      }
      stripe_customers: {
        Row: {
          created_at: string
          id: string
          stripe_customer_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          stripe_customer_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          stripe_customer_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_customers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "stripe_customers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      subscription_checkout_fields: {
        Row: {
          created_at: string
          custom_field_values: Json
          delivery_consent: Json | null
          product_id: string
          reference: string
          stripe_object_id: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          custom_field_values: Json
          delivery_consent?: Json | null
          product_id: string
          reference: string
          stripe_object_id: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          custom_field_values?: Json
          delivery_consent?: Json | null
          product_id?: string
          reference?: string
          stripe_object_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscription_checkout_fields_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_checkout_fields_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "subscription_checkout_fields_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          access_revoked_at: string | null
          cancel_at_period_end: boolean
          cancel_scheduled_by_buyer: boolean
          canceled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          latest_invoice_id: string | null
          metadata: Json
          paid_access_expires_at: string | null
          paid_access_invoice_id: string | null
          product_id: string | null
          product_name: string | null
          product_summary: Json | null
          renewal_notice_at: string | null
          renewal_notice_payload: Json | null
          status: string
          stripe_customer_id: string
          stripe_price_id: string | null
          stripe_subscription_id: string
          trial_end: string | null
          unpaid_access_expires_at: string | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          access_revoked_at?: string | null
          cancel_at_period_end?: boolean
          cancel_scheduled_by_buyer?: boolean
          canceled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          latest_invoice_id?: string | null
          metadata?: Json
          paid_access_expires_at?: string | null
          paid_access_invoice_id?: string | null
          product_id?: string | null
          product_name?: string | null
          product_summary?: Json | null
          renewal_notice_at?: string | null
          renewal_notice_payload?: Json | null
          status: string
          stripe_customer_id: string
          stripe_price_id?: string | null
          stripe_subscription_id: string
          trial_end?: string | null
          unpaid_access_expires_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          access_revoked_at?: string | null
          cancel_at_period_end?: boolean
          cancel_scheduled_by_buyer?: boolean
          canceled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          latest_invoice_id?: string | null
          metadata?: Json
          paid_access_expires_at?: string | null
          paid_access_invoice_id?: string | null
          product_id?: string | null
          product_name?: string | null
          product_summary?: Json | null
          renewal_notice_at?: string | null
          renewal_notice_payload?: Json | null
          status?: string
          stripe_customer_id?: string
          stripe_price_id?: string | null
          stripe_subscription_id?: string
          trial_end?: string | null
          unpaid_access_expires_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      tags: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
        }
        Relationships: []
      }
      telemetry_state: {
        Row: {
          created_at: string
          id: string
          instance_id: string
          last_attempt_at: string | null
          last_sent_at: string | null
          report_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          instance_id?: string
          last_attempt_at?: string | null
          last_sent_at?: string | null
          report_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          instance_id?: string
          last_attempt_at?: string | null
          last_sent_at?: string | null
          report_id?: string | null
        }
        Relationships: []
      }
      template_credentials: {
        Row: {
          encrypted_key: string | null
          encryption_iv: string | null
          encryption_tag: string | null
          state: string
          template_id: string
          updated_at: string
          verified_at: string | null
        }
        Insert: {
          encrypted_key?: string | null
          encryption_iv?: string | null
          encryption_tag?: string | null
          state?: string
          template_id: string
          updated_at?: string
          verified_at?: string | null
        }
        Update: {
          encrypted_key?: string | null
          encryption_iv?: string | null
          encryption_tag?: string | null
          state?: string
          template_id?: string
          updated_at?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      tracking_logs: {
        Row: {
          created_at: string
          currency: string | null
          customer_email: string | null
          destination: string | null
          duration_ms: number | null
          error_message: string | null
          event_id: string
          event_name: string
          event_source_url: string | null
          events_received: number | null
          http_status: number | null
          id: string
          order_id: string | null
          product_id: string | null
          skip_reason: string | null
          source: string
          status: string
          value: number | null
        }
        Insert: {
          created_at?: string
          currency?: string | null
          customer_email?: string | null
          destination?: string | null
          duration_ms?: number | null
          error_message?: string | null
          event_id: string
          event_name: string
          event_source_url?: string | null
          events_received?: number | null
          http_status?: number | null
          id?: string
          order_id?: string | null
          product_id?: string | null
          skip_reason?: string | null
          source: string
          status: string
          value?: number | null
        }
        Update: {
          created_at?: string
          currency?: string | null
          customer_email?: string | null
          destination?: string | null
          duration_ms?: number | null
          error_message?: string | null
          event_id?: string
          event_name?: string
          event_source_url?: string | null
          events_received?: number | null
          http_status?: number | null
          id?: string
          order_id?: string | null
          product_id?: string | null
          skip_reason?: string | null
          source?: string
          status?: string
          value?: number | null
        }
        Relationships: []
      }
      transfer_refunds: {
        Row: {
          amount: number
          created_at: string
          currency: string
          id: string
          reason: string | null
          refund_request_id: string | null
          refunded_by: string | null
          request_tag: string
          status_after: string
          total_refunded_after: number
          transaction_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          currency: string
          id?: string
          reason?: string | null
          refund_request_id?: string | null
          refunded_by?: string | null
          request_tag: string
          status_after: string
          total_refunded_after: number
          transaction_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          id?: string
          reason?: string | null
          refund_request_id?: string | null
          refunded_by?: string | null
          request_tag?: string
          status_after?: string
          total_refunded_after?: number
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transfer_refunds_refund_request_id_fkey"
            columns: ["refund_request_id"]
            isOneToOne: false
            referencedRelation: "refund_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transfer_refunds_refunded_by_fkey"
            columns: ["refunded_by"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "transfer_refunds_refunded_by_fkey"
            columns: ["refunded_by"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "transfer_refunds_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      tutorial_progress: {
        Row: {
          seen_at: string
          tutorial_id: string
          user_id: string
        }
        Insert: {
          seen_at?: string
          tutorial_id: string
          user_id: string
        }
        Update: {
          seen_at?: string
          tutorial_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutorial_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "tutorial_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      user_product_access: {
        Row: {
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string
          created_at: string
          custom_field_values: Json
          expiry_notified_at: string | null
          grant_source: string
          id: string
          independent_access: Json | null
          license_requested: boolean
          product_id: string
          subscription_id: string | null
          transfer_transaction_id: string | null
          user_id: string
          version: number
        }
        Insert: {
          access_duration_days?: number | null
          access_expires_at?: string | null
          access_granted_at?: string
          created_at?: string
          custom_field_values?: Json
          expiry_notified_at?: string | null
          grant_source: string
          id?: string
          independent_access?: Json | null
          license_requested?: boolean
          product_id: string
          subscription_id?: string | null
          transfer_transaction_id?: string | null
          user_id: string
          version?: number
        }
        Update: {
          access_duration_days?: number | null
          access_expires_at?: string | null
          access_granted_at?: string
          created_at?: string
          custom_field_values?: Json
          expiry_notified_at?: string | null
          grant_source?: string
          id?: string
          independent_access?: Json | null
          license_requested?: boolean
          product_id?: string
          subscription_id?: string | null
          transfer_transaction_id?: string | null
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "user_product_access_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_product_access_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_product_access_transfer_transaction_id_fkey"
            columns: ["transfer_transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_product_access_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_product_access_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      variant_groups: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string | null
          slug: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string | null
          slug?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string | null
          slug?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      video_events: {
        Row: {
          created_at: string
          event_type: string
          id: string
          position_seconds: number
          progress_id: string
        }
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          position_seconds: number
          progress_id: string
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          position_seconds?: number
          progress_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_events_progress_id_fkey"
            columns: ["progress_id"]
            isOneToOne: false
            referencedRelation: "video_progress"
            referencedColumns: ["id"]
          },
        ]
      }
      video_progress: {
        Row: {
          created_at: string
          id: string
          is_completed: boolean
          last_position_seconds: number
          max_position_seconds: number
          product_id: string
          updated_at: string
          user_id: string
          video_duration_seconds: number | null
          video_id: string
          view_count: number
        }
        Insert: {
          created_at?: string
          id?: string
          is_completed?: boolean
          last_position_seconds?: number
          max_position_seconds?: number
          product_id: string
          updated_at?: string
          user_id: string
          video_duration_seconds?: number | null
          video_id: string
          view_count?: number
        }
        Update: {
          created_at?: string
          id?: string
          is_completed?: boolean
          last_position_seconds?: number
          max_position_seconds?: number
          product_id?: string
          updated_at?: string
          user_id?: string
          video_duration_seconds?: number | null
          video_id?: string
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "video_progress_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "video_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "video_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
      webhook_endpoint_products: {
        Row: {
          created_at: string
          product_id: string
          webhook_endpoint_id: string
        }
        Insert: {
          created_at?: string
          product_id: string
          webhook_endpoint_id: string
        }
        Update: {
          created_at?: string
          product_id?: string
          webhook_endpoint_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_endpoint_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_endpoint_products_webhook_endpoint_id_fkey"
            columns: ["webhook_endpoint_id"]
            isOneToOne: false
            referencedRelation: "webhook_endpoints"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_endpoints: {
        Row: {
          created_at: string
          custom_headers_encrypted: string | null
          custom_payload_fields: Json | null
          description: string | null
          events: string[]
          id: string
          is_active: boolean | null
          payload_field_selection: Json | null
          product_filter_mode: string
          secret: string
          updated_at: string
          url: string
          url_changed_at: string | null
        }
        Insert: {
          created_at?: string
          custom_headers_encrypted?: string | null
          custom_payload_fields?: Json | null
          description?: string | null
          events?: string[]
          id?: string
          is_active?: boolean | null
          payload_field_selection?: Json | null
          product_filter_mode?: string
          secret: string
          updated_at?: string
          url: string
          url_changed_at?: string | null
        }
        Update: {
          created_at?: string
          custom_headers_encrypted?: string | null
          custom_payload_fields?: Json | null
          description?: string | null
          events?: string[]
          id?: string
          is_active?: boolean | null
          payload_field_selection?: Json | null
          product_filter_mode?: string
          secret?: string
          updated_at?: string
          url?: string
          url_changed_at?: string | null
        }
        Relationships: []
      }
      webhook_logs: {
        Row: {
          attempt_count: number
          created_at: string
          delivery_key: string | null
          duration_ms: number | null
          endpoint_id: string | null
          error_message: string | null
          event_type: string
          failed_permanently_at: string | null
          http_status: number | null
          id: string
          max_attempts: number
          next_retry_at: string | null
          payload: Json | null
          response_body: string | null
          status: string
        }
        Insert: {
          attempt_count?: number
          created_at?: string
          delivery_key?: string | null
          duration_ms?: number | null
          endpoint_id?: string | null
          error_message?: string | null
          event_type: string
          failed_permanently_at?: string | null
          http_status?: number | null
          id?: string
          max_attempts?: number
          next_retry_at?: string | null
          payload?: Json | null
          response_body?: string | null
          status: string
        }
        Update: {
          attempt_count?: number
          created_at?: string
          delivery_key?: string | null
          duration_ms?: number | null
          endpoint_id?: string | null
          error_message?: string | null
          event_type?: string
          failed_permanently_at?: string | null
          http_status?: number | null
          id?: string
          max_attempts?: number
          next_retry_at?: string | null
          payload?: Json | null
          response_body?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_logs_endpoint_id_fkey"
            columns: ["endpoint_id"]
            isOneToOne: false
            referencedRelation: "webhook_endpoints"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      omnibus_price_history: {
        Row: {
          currency: string | null
          effective_from: string | null
          price: number | null
          product_id: string | null
          sale_price: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_price_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_system_health: {
        Row: {
          avg_transaction_amount: number | null
          completed_transactions: number | null
          disputed_transactions: number | null
          records_last_24h: number | null
          refunded_transactions: number | null
          snapshot_time: string | null
          table_name: string | null
          total_records: number | null
        }
        Relationships: []
      }
      rate_limit_summary: {
        Row: {
          avg_calls_per_user: number | null
          function_name: string | null
          last_activity: string | null
          max_calls_per_user: number | null
          total_calls: number | null
          unique_users: number | null
        }
        Relationships: []
      }
      seller_customer_stats: {
        Row: {
          email: string | null
          email_confirmed_at: string | null
          first_access_granted_at: string | null
          last_access_granted_at: string | null
          last_sign_in_at: string | null
          raw_user_meta_data: Json | null
          total_products: number | null
          total_value: number | null
          user_created_at: string | null
          user_id: string | null
        }
        Relationships: []
      }
      user_access_stats: {
        Row: {
          email: string | null
          email_confirmed_at: string | null
          first_access_granted_at: string | null
          last_access_granted_at: string | null
          last_sign_in_at: string | null
          raw_user_meta_data: Json | null
          total_products: number | null
          total_value: number | null
          user_created_at: string | null
          user_id: string | null
        }
        Relationships: []
      }
      user_product_access_detailed: {
        Row: {
          access_created_at: string | null
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string | null
          id: string | null
          product_created_at: string | null
          product_currency: string | null
          product_description: string | null
          product_icon: string | null
          product_id: string | null
          product_is_active: boolean | null
          product_name: string | null
          product_price: number | null
          product_slug: string | null
          product_updated_at: string | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_product_access_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_product_access_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "seller_customer_stats"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_product_access_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_access_stats"
            referencedColumns: ["user_id"]
          },
        ]
      }
    }
    Functions: {
      _apply_cart_version: {
        Args: { p_transaction_id: string; p_version: number }
        Returns: undefined
      }
      _apply_held_payment_disputes: {
        Args: { p_payment_ids: string[]; p_transaction_id: string }
        Returns: undefined
      }
      _attach_order_to_held_payment: {
        Args: { p_payment_ids: string[]; p_transaction_id: string }
        Returns: undefined
      }
      _claim_guest_purchases_before_disputes: {
        Args: { p_user_id: string }
        Returns: Json
      }
      _complete_stripe_payment_with_holds: {
        Args: {
          allow_inactive_product_param?: boolean
          amount_subtotal_param?: number
          amount_total: number
          bump_product_ids_param?: string[]
          cart_version_param?: number
          coupon_id_param?: string
          currency_param: string
          customer_email_param: string
          product_id_param: string
          session_id_param: string
          stripe_payment_intent_id?: string
          user_id_param?: string
        }
        Returns: Json
      }
      _event_line_seats: {
        Args: {
          p_at: string
          p_session_id: string
          p_tier_id: string
          p_transaction_id: string
        }
        Returns: Json
      }
      _insert_order_lines: {
        Args: {
          p_currency: string
          p_lines: Json
          p_offline: boolean
          p_transaction_id: string
        }
        Returns: undefined
      }
      _order_coupon_discount: {
        Args: { p_transaction_id: string }
        Returns: number
      }
      _order_fx: { Args: { p_order: Json }; Returns: Json }
      _order_grant_and_record: {
        Args: {
          p_coupon_id: string
          p_coupon_mode: string
          p_existing_user_id: string
          p_requested_user_id: string
          p_transaction_id: string
          p_user_id: string
        }
        Returns: Json
      }
      _place_order_without_event: {
        Args: { p_lines: Json; p_order: Json }
        Returns: Json
      }
      _price_order_lines: {
        Args: { p_lines: Json; p_order: Json }
        Returns: Json
      }
      _process_stripe_payment_completion_with_bump_impl: {
        Args: {
          allow_inactive_product_param?: boolean
          amount_subtotal_param?: number
          amount_total: number
          bump_product_ids_param?: string[]
          coupon_id_param?: string
          currency_param: string
          customer_email_param: string
          product_id_param: string
          session_id_param: string
          stripe_payment_intent_id?: string
          user_id_param?: string
        }
        Returns: Json
      }
      _record_payment_reconciliation: {
        Args: { p_details?: Json; p_reason: string; p_transaction_id: string }
        Returns: undefined
      }
      _redeem_coupon_for_order: {
        Args: {
          coupon_id_param: string
          current_user_id: string
          customer_email_param: string
          existing_user_id: string
          transaction_id_var: string
        }
        Returns: undefined
      }
      _reopen_cancelled_transfer: { Args: { p_id: string }; Returns: undefined }
      _reserve_coupon: {
        Args: {
          base_currency_param?: string
          coupon_id_param: string
          currency_param: string
          customer_email_param: string
          p_session_id?: string
          product_id_param: string
          reserve_param?: boolean
        }
        Returns: Json
      }
      _restore_coupon_redemption: { Args: { p_id: string }; Returns: undefined }
      _seed_sales_currencies: { Args: never; Returns: undefined }
      _supersede_order_payment_attempts: {
        Args: { p_id: string }
        Returns: Json
      }
      access_entitled_end: {
        Args: { p_dispute_id: string; p_product_id: string; p_user_id: string }
        Returns: {
          ends: string
          live: boolean
          manual_set: boolean
        }[]
      }
      access_independent_grant: {
        Args: {
          p_expires: string
          p_granted: string
          p_kind: string
          p_version: number
        }
        Returns: Json
      }
      access_order_term: {
        Args: {
          p_access_id: string
          p_expires: string
          p_grant_expires: string
          p_grant_version: number
          p_granted: string
        }
        Returns: Json
      }
      access_renewal_offer: {
        Args: { p_product_id: string; p_user_id: string }
        Returns: Json
      }
      admin_bank_transfer_order: {
        Args: {
          p_accept_cancelled?: boolean
          p_accept_oversold?: boolean
          p_action: string
          p_actor?: string
          p_amount?: number
          p_api_key_id?: string
          p_id: string
          p_paid_at?: string
          p_reason?: string
        }
        Returns: Json
      }
      admin_delete_oto_offer: {
        Args: { source_product_id_param: string }
        Returns: Json
      }
      admin_get_product_order_bumps: {
        Args: { product_id_param: string }
        Returns: {
          access_duration_days: number
          bump_description: string
          bump_id: string
          bump_price: number
          bump_product_id: string
          bump_product_name: string
          bump_title: string
          created_at: string
          display_order: number
          is_active: boolean
          updated_at: string
          urgency_duration_minutes: number
        }[]
      }
      admin_get_product_oto_offer: {
        Args: { product_id_param: string }
        Returns: Json
      }
      admin_save_oto_offer: {
        Args: {
          discount_type_param: string
          discount_value_param: number
          downsell_discount_type_param?: string
          downsell_discount_value_param?: number
          downsell_duration_minutes_param?: number
          downsell_product_id_param?: string
          duration_minutes_param?: number
          is_active_param?: boolean
          oto_product_id_param: string
          source_product_id_param: string
        }
        Returns: Json
      }
      admin_update_foreign_sales_settings: {
        Args: { p_settings: Json }
        Returns: undefined
      }
      admin_update_product_sales_mode: {
        Args: {
          p_product_id: string
          p_sales_mode: string
          p_stripe_tax_code: string
        }
        Returns: undefined
      }
      admin_update_sales_mode_settings: {
        Args: {
          p_default_sales_mode: string
          p_managed_payments_enabled: boolean
        }
        Returns: undefined
      }
      affiliate_admin: { Args: { p_actor: string }; Returns: undefined }
      affiliate_apply: {
        Args: {
          p_channel: string
          p_code: string
          p_display_name: string
          p_terms_version: string
          p_user: string
        }
        Returns: {
          accepted_at: string | null
          accepted_terms_version: string | null
          channel: string | null
          code: string
          created_at: string
          creator_accepted_at: string | null
          creator_terms_version: string | null
          display_name: string
          id: string
          is_partner: boolean
          status: string
          user_id: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_memberships"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_apply_sync: {
        Args: {
          p_generation: number
          p_livemode: boolean
          p_payment: string
          p_session_created_at: string
          p_token: string
        }
        Returns: boolean
      }
      affiliate_audit: {
        Args: { p_actor: string; p_new: Json; p_old: Json; p_table: string }
        Returns: undefined
      }
      affiliate_cancel_payout: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_no_transfer: boolean
          p_payout: string
          p_reason: string
        }
        Returns: {
          bank_amount_minor: number | null
          bank_reference: string | null
          created_at: string
          currency: string
          cutoff: string
          earnings_minor: number
          id: string
          invoice_reference: string | null
          livemode: boolean
          member_id: string
          needs_review: boolean
          paid_at: string | null
          payee_reference: string
          status: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_payouts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_claim_work: {
        Args: { p_limit?: number }
        Returns: {
          attempts: number
          dispute_seen: boolean
          kind: string
          last_error_code: string | null
          lease_token: string | null
          leased_until: string | null
          next_attempt_at: string
          payment_id: string
          processed_generation: number
          requested_generation: number
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "affiliate_work"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      affiliate_cocreator_candidate: {
        Args: { p_payment: string }
        Returns: boolean
      }
      affiliate_cocreator_set: {
        Args: {
          p_actor: string
          p_currency: string
          p_display_name: string
          p_email: string
          p_expected_revision: number
          p_fixed_minor: number
          p_percentage_bps: number
          p_product: string
        }
        Returns: {
          created_at: string
          currency: string | null
          fixed_minor: number | null
          id: string
          member_id: string | null
          percentage_bps: number | null
          product_id: string
          revision: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_cocreator_rules"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_complete_unbound_work: {
        Args: { p_generation: number; p_payment: string; p_token: string }
        Returns: boolean
      }
      affiliate_coupon_bind: {
        Args: {
          p_actor: string
          p_coupon: string
          p_expected_version: number
          p_member: string
        }
        Returns: {
          coupon_id: string
          created_at: string
          id: string
          member_id: string
          retired_at: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_coupon_bindings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_creator_accept: {
        Args: { p_terms_version: string; p_user: string }
        Returns: {
          accepted_at: string | null
          accepted_terms_version: string | null
          channel: string | null
          code: string
          created_at: string
          creator_accepted_at: string | null
          creator_terms_version: string | null
          display_name: string
          id: string
          is_partner: boolean
          status: string
          user_id: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_memberships"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_creator_terms_publish: {
        Args: {
          p_actor: string
          p_expected_version: string
          p_terms: Json
          p_terms_version: string
        }
        Returns: {
          created_at: string
          id: number
          terms: Json
          terms_version: string
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_creator_terms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_email_key: { Args: { p_email: string }; Returns: string }
      affiliate_entry_eligible: {
        Args: {
          p_amount: number
          p_creator_ok: boolean
          p_kind: string
          p_previously_paid: boolean
          p_ready: boolean
          p_referral_ok: boolean
        }
        Returns: boolean
      }
      affiliate_lock_member: {
        Args: {
          p_currency: string
          p_livemode?: boolean
          p_member: string
          p_payments?: string[]
        }
        Returns: string[]
      }
      affiliate_manual_adjustment: {
        Args: {
          p_actor: string
          p_amount_minor: number
          p_commission: string
          p_evidence_reference: string
          p_expected_version: number
          p_reason: string
          p_review_dispute: boolean
        }
        Returns: {
          amount_minor: number
          commission_id: string | null
          created_at: string
          currency: string
          economic_key: string
          evidence_reference: string | null
          id: string
          kind: string
          member_id: string
          payout_id: string | null
          reason: string | null
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_ledger"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_mark_paid: {
        Args: {
          p_actor: string
          p_bank_amount_minor: number
          p_bank_reference: string
          p_currency: string
          p_evidence_reference?: string
          p_expected_version: number
          p_full_settlement: boolean
          p_invoice_reference: string
          p_livemode?: boolean
          p_paid_at: string
          p_payout: string
          p_reason?: string
        }
        Returns: {
          bank_amount_minor: number | null
          bank_reference: string | null
          created_at: string
          currency: string
          cutoff: string
          earnings_minor: number
          id: string
          invoice_reference: string | null
          livemode: boolean
          member_id: string
          needs_review: boolean
          paid_at: string | null
          payee_reference: string
          status: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_payouts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_member_update: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_member: string
          p_reason: string
          p_status: string
        }
        Returns: {
          accepted_at: string | null
          accepted_terms_version: string | null
          channel: string | null
          code: string
          created_at: string
          creator_accepted_at: string | null
          creator_terms_version: string | null
          display_name: string
          id: string
          is_partner: boolean
          status: string
          user_id: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_memberships"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_payout_exportable: {
        Args: { p_payout: string }
        Returns: boolean
      }
      affiliate_portal_page: {
        Args: {
          p_as_of?: string
          p_currency?: string
          p_cursor?: string
          p_limit?: number
          p_member: string
        }
        Returns: Json
      }
      affiliate_portal_summary: {
        Args: { p_as_of: string; p_livemode?: boolean; p_member: string }
        Returns: Json
      }
      affiliate_preview: {
        Args: {
          p_currency: string
          p_cutoff: string
          p_livemode?: boolean
          p_member: string
        }
        Returns: {
          accrued: string
          available: boolean
          balance: string
          debt_offset_minor: string
          earnings_minor: string
          entry_ids: string[]
          held_minor: string
          member_version: string
          paid: string
          payable_minor: string
          program_version: string
          reserved: string
          reversed: string
          sync_required: boolean
          threshold_minor: string
        }[]
      }
      affiliate_program_update: {
        Args: {
          p_actor: string
          p_buffer_days: number
          p_enabled: boolean
          p_expected_version: number
          p_hold_days: number
          p_terms: Json
          p_terms_version: string
          p_thresholds: Json
        }
        Returns: {
          buffer_days: number
          enabled: boolean
          hold_days: number
          id: string
          singleton: boolean
          terms: Json
          terms_version: string
          thresholds: Json
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_programs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_reserve: {
        Args: {
          p_actor: string
          p_currency: string
          p_cutoff: string
          p_livemode?: boolean
          p_member: string
          p_member_version: number
          p_payee_reference: string
          p_program_version: number
        }
        Returns: {
          bank_amount_minor: number | null
          bank_reference: string | null
          created_at: string
          currency: string
          cutoff: string
          earnings_minor: number
          id: string
          invoice_reference: string | null
          livemode: boolean
          member_id: string
          needs_review: boolean
          paid_at: string | null
          payee_reference: string
          status: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_payouts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_retry_work: {
        Args: {
          p_error: string
          p_generation: number
          p_payment: string
          p_token: string
        }
        Returns: boolean
      }
      affiliate_rule_create: {
        Args: {
          p_actor: string
          p_currency: string
          p_enabled: boolean
          p_expected_revision: number
          p_fixed_minor: number
          p_percentage_bps: number
          p_product: string
        }
        Returns: {
          created_at: string
          currency: string | null
          enabled: boolean
          fixed_minor: number | null
          id: string
          percentage_bps: number | null
          product_id: string
          revision: number
        }
        SetofOptions: {
          from: "*"
          to: "affiliate_rules"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      affiliate_valid_program: {
        Args: { p_terms: Json; p_thresholds: Json }
        Returns: boolean
      }
      affiliate_valid_reference: { Args: { p_value: string }; Returns: boolean }
      affiliate_work_retry: {
        Args: {
          p_actor: string
          p_generation: number
          p_payment: string
          p_reason: string
        }
        Returns: undefined
      }
      apply_managed_external_refund: {
        Args: {
          p_amount: number
          p_currency: string
          p_initial_status: string
          p_payment_status: string
          p_previous_id?: string
          p_previous_payment_status?: string
          p_previous_status?: string
          p_previous_total: number
          p_refund_id: string
          p_refunded_at: string
          p_status: string
          p_total: number
          p_transaction_id: string
        }
        Returns: {
          notified_version: number
          previous_status: string
          refund_status: string
          refund_version: number
        }[]
      }
      apply_migration: {
        Args: {
          content_checksum: string
          migration_sql: string
          migration_version: string
        }
        Returns: Json
      }
      apply_payment_dispute: {
        Args: {
          p_amount: number
          p_closed: boolean
          p_created: string
          p_currency: string
          p_dispute_id: string
          p_reason: string
          p_status: string
          p_transaction_id: string
        }
        Returns: Json
      }
      apply_payment_dispute_before_guest_claim: {
        Args: {
          p_amount: number
          p_closed: boolean
          p_created: string
          p_currency: string
          p_dispute_id: string
          p_reason: string
          p_status: string
          p_transaction_id: string
        }
        Returns: Json
      }
      apply_subscription_payment_grace: {
        Args: { p_paid_until: string; p_subscription_id: string }
        Returns: undefined
      }
      attach_order_payment_session: {
        Args: { p_attempt: string; p_session_id: string; p_url?: string }
        Returns: undefined
      }
      attribution_text: {
        Args: { k: string; max_len: number; p: Json }
        Returns: string
      }
      attribution_time: { Args: { k: string; p: Json }; Returns: string }
      audit_bundle_component: {
        Args: {
          p_action: string
          p_actor: Json
          p_operation: string
          p_product_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      bank_transfer_order: {
        Args: { p_lines: Json; p_order: Json }
        Returns: Json
      }
      batch_check_user_product_access: {
        Args: { product_slugs_param: string[] }
        Returns: Json
      }
      begin_pending_order_update: {
        Args: { p_lines: Json; p_order: Json }
        Returns: Json
      }
      business_event_actor: { Args: never; Returns: Json }
      business_event_order: { Args: { p_transaction: string }; Returns: Json }
      business_event_partner: { Args: { p_member: string }; Returns: Json }
      buyer_mail_locale: { Args: { p_email: string }; Returns: string }
      cancel_free_order: {
        Args: { p_admin_id: string; p_transaction_id: string }
        Returns: boolean
      }
      cancel_unpaid_order: {
        Args: { p_reason: string; p_transaction_id: string }
        Returns: Json
      }
      capture_due_renewal_notices: { Args: never; Returns: number }
      capture_expired_access: { Args: never; Returns: number }
      capture_expired_licenses: { Args: never; Returns: number }
      check_application_rate_limit: {
        Args: {
          action_type_param: string
          identifier_param: string
          max_requests: number
          window_minutes: number
        }
        Returns: boolean
      }
      check_rate_limit: {
        Args: {
          function_name_param: string
          identifier_param?: string
          max_calls?: number
          time_window_seconds?: number
        }
        Returns: boolean
      }
      check_refund_eligibility: {
        Args: { transaction_id_param: string }
        Returns: Json
      }
      check_user_product_access: {
        Args: { product_slug_param: string }
        Returns: boolean
      }
      check_waitlist_config: { Args: never; Returns: Json }
      check_webhook_delivery_target: {
        Args: { p_id: string }
        Returns: boolean
      }
      claim_auth_mail_retries: {
        Args: { p_limit?: number }
        Returns: {
          attempts: number
          created_at: string
          data: Json
          email: string
          given_up_at: string | null
          id: string
          kind: string
          last_error: string | null
          license_mail_key: string | null
          next_attempt_at: string
          redirect_to: string
        }[]
        SetofOptions: {
          from: "*"
          to: "auth_mail_retries"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_business_events: {
        Args: { p_limit?: number }
        Returns: {
          abandoned_at: string | null
          attempts: number
          created_at: string
          deduplication_key: string | null
          dispatched_at: string | null
          event_type: string
          id: string
          last_error: string | null
          leased_until: string | null
          next_attempt_at: string
          payload: Json
          product_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "business_events"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_checkout: {
        Args: { p_product_id: string; p_user_id: string }
        Returns: {
          claim: string
          session_ids: string[]
        }[]
      }
      claim_first_admin: {
        Args: { p_admin_email: string; p_user_id: string }
        Returns: boolean
      }
      claim_guest_purchases_for_user: {
        Args: { p_user_id: string }
        Returns: Json
      }
      claim_license_mail: {
        Args: {
          p_data: Json
          p_email: string
          p_key: string
          p_redirect_to: string
        }
        Returns: string
      }
      claim_order_fulfillment: { Args: { p_id: string }; Returns: string }
      claim_paid_subscription_access: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      claim_webhook_delivery: {
        Args: { p_id: string }
        Returns: {
          attempt_count: number
          created_at: string
          delivery_key: string | null
          duration_ms: number | null
          endpoint_id: string | null
          error_message: string | null
          event_type: string
          failed_permanently_at: string | null
          http_status: number | null
          id: string
          max_attempts: number
          next_retry_at: string | null
          payload: Json | null
          response_body: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "webhook_logs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      classify_attribution_channel: {
        Args: {
          p_campaign: string
          p_click_type: string
          p_medium: string
          p_referrer_host: string
          p_source: string
        }
        Returns: string
      }
      cleanup_application_rate_limits: { Args: never; Returns: number }
      cleanup_audit_logs: { Args: { retention_days?: number }; Returns: number }
      cleanup_captcha_nonces: { Args: never; Returns: number }
      cleanup_expired_oto_coupons: { Args: never; Returns: number }
      cleanup_old_admin_actions: {
        Args: { retention_days?: number }
        Returns: number
      }
      cleanup_old_guest_purchases: {
        Args: { retention_days?: number }
        Returns: number
      }
      cleanup_old_rate_limits: {
        Args: { retention_hours?: number }
        Returns: number
      }
      cleanup_rate_limits: { Args: never; Returns: number }
      clear_admin_cache: { Args: never; Returns: undefined }
      clear_event_mail: { Args: { p_id: string }; Returns: undefined }
      complete_import_batch: {
        Args: { p_actor: string; p_batch: string }
        Returns: Json
      }
      complete_offline_order: {
        Args: { p_paid_minor: number; p_transaction_id: string }
        Returns: Json
      }
      complete_order_payment_attempt: {
        Args: {
          p_amount: number
          p_attempt: string
          p_now: string
          p_payment_intent: string
          p_session_id: string
        }
        Returns: Json
      }
      confirm_auth_email_templates: {
        Args: { p_details?: Json; p_performed_by: string; p_version: string }
        Returns: string
      }
      confirm_event_order: {
        Args: { p_transaction_id: string }
        Returns: undefined
      }
      confirm_lead_submission: {
        Args: { p_email: string; p_token_hash: string }
        Returns: {
          client_consent_text: string | null
          confirmed_at: string | null
          consent_text: string | null
          consent_version: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          locale: string
          marketing_consent: boolean
          product_id: string | null
          product_slug: string | null
          source: string
          token_hash: string
        }[]
        SetofOptions: {
          from: "*"
          to: "lead_submissions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      confirm_refund_notification: {
        Args: { p_refund_id: string; p_version: number }
        Returns: undefined
      }
      create_import_batch: {
        Args: {
          p_api_key_id?: string
          p_created_by: string
          p_label?: string
          p_source_system: string
        }
        Returns: {
          api_key_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string
          id: string
          label: string | null
          reverted_at: string | null
          source_system: string
          status: string
          summary: Json
        }
        SetofOptions: {
          from: "*"
          to: "import_batches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_refund_request: {
        Args: { reason_param?: string; transaction_id_param: string }
        Returns: Json
      }
      currency_minimum_charge: {
        Args: { currency_code: string }
        Returns: number
      }
      currency_minor_factor: {
        Args: { currency_code: string }
        Returns: number
      }
      decide_guest_details: { Args: { p_confirm: boolean }; Returns: boolean }
      decide_refund_request: {
        Args: {
          p_actor: Json
          p_admin_id: string
          p_admin_response: string
          p_decided_at?: string
          p_expected_status: string
          p_request_id: string
          p_status: string
        }
        Returns: {
          admin_id: string | null
          admin_response: string | null
          buyer_message: string | null
          created_at: string
          currency: string
          customer_email: string
          id: string
          processed_at: string | null
          product_id: string | null
          reason: string | null
          requested_amount: number
          status: string
          transaction_id: string
          updated_at: string
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "refund_requests"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      declare_transfer: {
        Args: { p_id: string; p_note: string; p_now: string }
        Returns: Json
      }
      dispute_kept_by_seller: { Args: { p_status: string }; Returns: boolean }
      dispute_suspended_guest_access: {
        Args: { p_dispute_id: string }
        Returns: {
          expires_at: string
          granted_at: string
          guest_purchase_id: string
          product_id: string
        }[]
      }
      email_link_account: { Args: { p_token_hash: string }; Returns: string }
      enqueue_webhook_delivery: {
        Args: {
          p_delivery_key: string
          p_endpoint_id: string
          p_event_type: string
          p_id: string
          p_max_attempts?: number
          p_payload: Json
        }
        Returns: {
          attempt_count: number
          created_at: string
          delivery_key: string | null
          duration_ms: number | null
          endpoint_id: string | null
          error_message: string | null
          event_type: string
          failed_permanently_at: string | null
          http_status: number | null
          id: string
          max_attempts: number
          next_retry_at: string | null
          payload: Json | null
          response_body: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "webhook_logs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      event_availability: {
        Args: {
          p_at?: string
          p_exclude_transaction?: string
          p_product_id: string
        }
        Returns: Json
      }
      event_hold_limits: {
        Args: {
          p_email: string
          p_exclude_transaction?: string
          p_ip: string
          p_seats?: number
          p_session_id: string
        }
        Returns: boolean
      }
      event_mail_access: {
        Args: {
          p_email: string
          p_product_id: string
          p_transaction_id: string
        }
        Returns: boolean
      }
      event_order_seats: {
        Args: { p_at: string; p_transaction_id: string }
        Returns: Json
      }
      event_session_admin: {
        Args: { p_offset?: number; p_session_id: string }
        Returns: Json
      }
      expire_order_payment_attempt: {
        Args: { p_session_id: string }
        Returns: boolean
      }
      expire_seat_reservations: { Args: never; Returns: number }
      fail_business_event: {
        Args: { p_error: string; p_id: string }
        Returns: boolean
      }
      find_auto_apply_coupon: {
        Args: { customer_email_param: string; product_id_param: string }
        Returns: Json
      }
      find_user_id_by_email: { Args: { p_email: string }; Returns: string }
      finish_license_mail: {
        Args: { p_completed: boolean; p_error?: string; p_retry_id: string }
        Returns: undefined
      }
      finish_pending_order_update: {
        Args: { p_confirmed: boolean; p_session_id: string; p_version: number }
        Returns: Json
      }
      free_grant_context: {
        Args: { p_product_id: string; p_request_id?: string }
        Returns: {
          custom_field_values: Json
          request_id: string
        }[]
      }
      generate_oto_coupon: {
        Args: {
          customer_email_param: string
          source_product_id_param: string
          transaction_id_param?: string
        }
        Returns: Json
      }
      get_abandoned_cart_stats: { Args: { days_ago?: number }; Returns: Json }
      get_abandoned_carts: {
        Args: { days_ago?: number; limit_count?: number }
        Returns: {
          abandoned_at: string
          amount: number
          created_at: string
          currency: string
          customer_email: string
          expires_at: string
          id: string
          metadata: Json
          product_id: string
          product_name: string
        }[]
      }
      get_admin_refund_requests: {
        Args: {
          limit_param?: number
          offset_param?: number
          status_filter?: string
        }
        Returns: {
          admin_id: string
          admin_response: string
          created_at: string
          currency: string
          customer_email: string
          processed_at: string
          product_id: string
          product_name: string
          purchase_date: string
          reason: string
          request_id: string
          requested_amount: number
          status: string
          stripe_payment_intent_id: string
          transaction_id: string
          user_id: string
        }[]
      }
      get_attribution_report: {
        Args: {
          p_from: string
          p_group_by?: string[]
          p_product?: string
          p_to: string
          p_touch?: string
        }
        Returns: Json
      }
      get_checkout_funnel: {
        Args: {
          p_days?: number
          p_include_test?: boolean
          p_product_id?: string
        }
        Returns: Json
      }
      get_cleanup_job_status: {
        Args: never
        Returns: {
          active: boolean
          command: string
          jobname: string
          last_run: string
          schedule: string
        }[]
      }
      get_dashboard_stats: { Args: { p_include_test?: boolean }; Returns: Json }
      get_detailed_revenue_stats: {
        Args: {
          p_goal_start_date?: string
          p_include_test?: boolean
          p_product_id?: string
        }
        Returns: Json
      }
      get_guest_details: { Args: never; Returns: Json }
      get_hourly_revenue_stats: {
        Args: {
          p_include_test?: boolean
          p_product_id?: string
          p_target_date?: string
          p_timezone?: string
        }
        Returns: {
          amount_by_currency: Json
          hour: number
          orders: number
        }[]
      }
      get_maintenance_mode: {
        Args: never
        Returns: {
          enabled: boolean
          expected_end_at: string
          message: string
        }[]
      }
      get_migration_status: { Args: never; Returns: Json }
      get_oto_coupon_info: {
        Args: { coupon_code_param: string; email_param: string }
        Returns: Json
      }
      get_payment_statistics: {
        Args: { end_date?: string; start_date?: string }
        Returns: Json
      }
      get_payment_summary: {
        Args: {
          p_include_test?: boolean
          p_month_start: string
          p_today_start: string
        }
        Returns: Json
      }
      get_product_order_bumps: {
        Args: { product_id_param: string }
        Returns: {
          bump_access_duration: number
          bump_currency: string
          bump_description: string
          bump_id: string
          bump_price: number
          bump_product_description: string
          bump_product_icon: string
          bump_product_id: string
          bump_product_name: string
          bump_title: string
          display_order: number
          original_price: number
          price_includes_vat: boolean
          urgency_duration_minutes: number
          vat_exempt: boolean
          vat_rate: number
        }[]
      }
      get_public_integrations_config: { Args: never; Returns: Json }
      get_revenue_goal: {
        Args: { p_product_id?: string }
        Returns: {
          currency: string
          goal_amount: number
          start_date: string
        }[]
      }
      get_revenue_groups: {
        Args: {
          p_end?: string
          p_include_test?: boolean
          p_product_id?: string
          p_start?: string
        }
        Returns: Json
      }
      get_sales_chart_data: {
        Args: {
          p_end_date: string
          p_include_test?: boolean
          p_product_id?: string
          p_start_date: string
          p_timezone?: string
        }
        Returns: {
          amount_by_currency: Json
          date: string
          orders: number
        }[]
      }
      get_telemetry_metrics: { Args: never; Returns: Json }
      get_user_payment_history: {
        Args: { user_id_param: string }
        Returns: {
          amount: number
          currency: string
          payment_date: string
          product_name: string
          product_slug: string
          refunded_amount: number
          status: string
          transaction_id: string
        }[]
      }
      get_user_profile: { Args: { user_id_param: string }; Returns: Json }
      get_user_purchases_with_refund_status: {
        Args: { user_id_param?: string }
        Returns: {
          amount: number
          coupon_discount: string
          currency: string
          days_since_purchase: number
          is_refundable: boolean
          product_icon: string
          product_id: string
          product_name: string
          product_slug: string
          purchase_date: string
          refund_eligible: boolean
          refund_period_days: number
          refund_request_id: string
          refund_request_status: string
          refunded_amount: number
          status: string
          transaction_id: string
        }[]
      }
      get_variant_group: {
        Args: { p_group_id: string }
        Returns: {
          allow_custom_price: boolean
          currency: string
          custom_price_min: number
          description: string
          display_order: number
          icon: string
          id: string
          image_url: string
          is_active: boolean
          is_featured: boolean
          name: string
          price: number
          sale_price: number
          sale_price_until: string
          sale_quantity_limit: number
          sale_quantity_sold: number
          slug: string
          variant_name: string
        }[]
      }
      get_variant_group_by_slug: {
        Args: { p_slug: string }
        Returns: {
          allow_custom_price: boolean
          currency: string
          custom_price_min: number
          description: string
          display_order: number
          icon: string
          id: string
          image_url: string
          is_active: boolean
          is_featured: boolean
          name: string
          price: number
          sale_price: number
          sale_price_until: string
          sale_quantity_limit: number
          sale_quantity_sold: number
          slug: string
          variant_name: string
        }[]
      }
      grant_bundle_component_access: {
        Args: {
          max_retries?: number
          product_id_param: string
          user_id_param: string
        }
        Returns: Json
      }
      grant_bundle_component_access_impl: {
        Args: {
          max_retries?: number
          product_id_param: string
          user_id_param: string
        }
        Returns: Json
      }
      grant_bundle_components: {
        Args: {
          p_bundle_access_id?: string
          p_bundle_id: string
          p_missing_only?: boolean
          p_transaction_id?: string
          p_user_id: string
        }
        Returns: number
      }
      grant_free_for_user: {
        Args: {
          coupon_code_param?: string
          p_checkout_claim?: string
          p_request_id?: string
          p_user_id: string
          product_slug_param: string
        }
        Returns: boolean
      }
      grant_free_product_access: {
        Args: {
          access_duration_days_param?: number
          coupon_code_param?: string
          product_slug_param: string
        }
        Returns: boolean
      }
      grant_free_product_access_impl: {
        Args: {
          access_duration_days_param?: number
          coupon_code_param?: string
          product_slug_param: string
        }
        Returns: boolean
      }
      grant_free_with_context: {
        Args: {
          coupon_code_param?: string
          p_request_id?: string
          product_slug_param: string
        }
        Returns: boolean
      }
      grant_manual_bundle_component: {
        Args: {
          p_bundle_access_id: string
          p_product_id: string
          p_user_id: string
        }
        Returns: Json
      }
      grant_product_access_service_role: {
        Args: {
          max_retries?: number
          override_duration_days_param?: number
          product_id_param: string
          user_id_param: string
        }
        Returns: Json
      }
      grant_product_access_service_role_impl: {
        Args: {
          max_retries?: number
          override_duration_days_param?: number
          product_id_param: string
          user_id_param: string
        }
        Returns: Json
      }
      grant_product_and_bundle_components: {
        Args: {
          override_duration_days_param?: number
          product_id_param: string
          transaction_id_param?: string
          user_id_param: string
        }
        Returns: Json
      }
      hold_checkout_session: {
        Args: {
          p_coupon_id: string
          p_currency: string
          p_email: string
          p_expires_at: string
          p_product_id: string
          p_quantity: number
          p_session_id: string
          p_source: string
          p_store?: boolean
          p_unit_price: number
        }
        Returns: Json
      }
      hold_transfer_for_invoice: {
        Args: { p_id: string; p_now: string }
        Returns: Json
      }
      import_access_row: {
        Args: {
          p_expires: string
          p_granted: string
          p_independent: boolean
          p_product: string
          p_user: string
        }
        Returns: {
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string
          created_at: string
          custom_field_values: Json
          expiry_notified_at: string | null
          grant_source: string
          id: string
          independent_access: Json | null
          license_requested: boolean
          product_id: string
          subscription_id: string | null
          transfer_transaction_id: string | null
          user_id: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "user_product_access"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      import_account_retention: { Args: { p_user: string }; Returns: string }
      import_amount: { Args: { p_value: Json }; Returns: number }
      import_batch_access: {
        Args: { p_batch: string }
        Returns: {
          grant_source: string
          id: string
          imported_version: number
          product_id: string
          user_id: string
          version: number
        }[]
      }
      import_batch_accounts: { Args: { p_batch: string }; Returns: Json }
      import_batch_report: { Args: { p_batch: string }; Returns: Json }
      import_history_access: {
        Args: { p_item: Json; p_user: string }
        Returns: Json
      }
      import_history_customer: {
        Args: {
          p_batch: Database["public"]["Tables"]["import_batches"]["Row"]
          p_item: Json
          p_user: string
        }
        Returns: Json
      }
      import_history_item: {
        Args: {
          p_batch: Database["public"]["Tables"]["import_batches"]["Row"]
          p_item: Json
          p_rejected?: string
        }
        Returns: Json
      }
      import_history_items: {
        Args: {
          p_actor?: string
          p_api_key_id?: string
          p_batch: string
          p_dry_run?: boolean
          p_items: Json
          p_rejections?: Json
        }
        Returns: Json
      }
      import_history_order: {
        Args: {
          p_batch: Database["public"]["Tables"]["import_batches"]["Row"]
          p_item: Json
          p_user: string
        }
        Returns: Json
      }
      import_product: {
        Args: { p_ref: string }
        Returns: {
          allow_custom_price: boolean
          allow_repeat_purchase: boolean
          archived_at: string | null
          auto_grant_duration_days: number | null
          available_from: string | null
          available_until: string | null
          billing_interval: string | null
          billing_interval_count: number | null
          checkout_profile: Json | null
          checkout_template: string
          content_config: Json
          content_delivery_type: string
          created_at: string
          currency: string
          custom_checkout_fields: Json
          custom_price_min: number | null
          custom_price_presets: Json | null
          delivery_consent_required: boolean
          delivery_consent_text_en: string | null
          delivery_consent_text_pl: string | null
          description: string | null
          embed_enabled: boolean
          enable_waitlist: boolean
          event_mode: boolean
          features: Json | null
          icon: string | null
          id: string
          image_url: string | null
          is_active: boolean
          is_bundle: boolean
          is_featured: boolean
          is_listed: boolean
          is_refundable: boolean
          issue_license_on_purchase: boolean
          layout_template: string
          lead_consent_required: boolean
          lead_consent_text_en: string
          lead_consent_text_pl: string
          lead_consent_version: string
          license_duration_days: number | null
          license_tier: string | null
          long_description: string | null
          marketing_fields: Json
          name: string
          omnibus_exempt: boolean
          pass_params_to_redirect: boolean
          payment_grace_days: number
          preview_video_config: Json
          preview_video_url: string | null
          price: number
          price_includes_vat: boolean
          product_type: string
          recurring_price: number | null
          refund_period_days: number | null
          renewal_after_sale: boolean
          renewal_duration_days: number | null
          renewal_enabled: boolean
          renewal_price: number | null
          sale_price: number | null
          sale_price_until: string | null
          sale_quantity_limit: number | null
          sale_quantity_sold: number
          sales_mode: string
          seller_id: string | null
          show_price_presets: boolean
          slug: string
          stripe_price_id: string | null
          stripe_product_id: string | null
          stripe_tax_code: string | null
          success_redirect_url: string | null
          thumbnail_url: string | null
          trial_days: number | null
          updated_at: string
          vat_exempt: boolean
          vat_exempt_note: string | null
          vat_rate: number | null
          webhook_revision: number
        }
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      import_revert_blockers: { Args: { p_batch: string }; Returns: Json }
      import_time: { Args: { p_value: Json }; Returns: string }
      increment_coupon_usage: {
        Args: { coupon_id_param: string }
        Returns: undefined
      }
      increment_sale_quantity_sold:
        | { Args: { p_product_id: string }; Returns: boolean }
        | {
            Args: { p_product_id: string; p_quantity: number }
            Returns: boolean
          }
      increment_webhook_attempt: {
        Args: {
          p_duration_ms: number
          p_error_message: string
          p_failed_permanently_at: string
          p_http_status: number
          p_log_id: string
          p_next_retry_at: string
          p_response_body: string
          p_status: string
        }
        Returns: undefined
      }
      insert_purchase_attribution: {
        Args: {
          p_coupon: string
          p_created_at?: string
          p_kind: string
          p_payload: Json
          p_product: string
          p_tx: string
          p_user: string
        }
        Returns: undefined
      }
      is_admin: { Args: { user_id_param?: string }; Returns: boolean }
      is_convertible_currency: { Args: { p_code: string }; Returns: boolean }
      is_free_claimable_product: {
        Args: { p_product_id: string }
        Returns: boolean
      }
      is_free_grantable_now: {
        Args: {
          p_available_from: string
          p_available_until: string
          p_product_type: string
        }
        Returns: boolean
      }
      is_free_product: {
        Args: {
          p_allow_custom_price: boolean
          p_custom_price_min: number
          p_event_mode: boolean
          p_price: number
        }
        Returns: boolean
      }
      is_sale_price_active: {
        Args: {
          p_sale_price: number
          p_sale_price_until: string
          p_sale_quantity_limit: number
          p_sale_quantity_sold: number
        }
        Returns: boolean
      }
      is_test_payment: {
        Args: {
          pt: Database["public"]["Tables"]["payment_transactions"]["Row"]
        }
        Returns: boolean
      }
      issue_license_with_audit: {
        Args: { p_audit_values?: Json; p_license: Json; p_performed_by: string }
        Returns: string
      }
      jsonschema_subset_matches: {
        Args: { instance: Json; schema: Json }
        Returns: boolean
      }
      jsonschema_subset_pattern: { Args: { pattern: string }; Returns: string }
      jsonschema_subset_walk: {
        Args: { budget: number; depth: number; instance: Json; schema: Json }
        Returns: {
          remaining: number
          valid: boolean
        }[]
      }
      legacy_pending_free_grant_products: {
        Args: never
        Returns: {
          product_id: string
          slug: string
        }[]
      }
      license_event_snapshot: {
        Args: {
          p_license: Database["public"]["Tables"]["issued_licenses"]["Row"]
        }
        Returns: Json
      }
      license_mail_is_current: {
        Args: { p_email: string; p_keys: Json }
        Returns: boolean
      }
      license_order_references: {
        Args: {
          p_order: Database["public"]["Tables"]["payment_transactions"]["Row"]
        }
        Returns: string[]
      }
      licenses_due_reissue: {
        Args: { p_limit: number }
        Returns: {
          access_grant_id: string | null
          bundle_mail_batch: string | null
          claimed_bundle_id: string | null
          customer_locale: string | null
          email: string | null
          expires_at: string | null
          expiry_notified_at: string | null
          id: string
          issuance_source: string
          issued_at: string
          kid: string
          license_domain: string | null
          license_key: string
          order_id: string
          original_seller_id: string
          product_id: string | null
          product_name: string | null
          revocation_reason: string | null
          revoked_at: string | null
          revoked_by_dispute_id: string | null
          seller_id: string | null
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "issued_licenses"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_orders_missing_participants: {
        Args: { p_limit?: number; p_unsent_only?: boolean }
        Returns: {
          created_at: string
          customer_email: string
          id: string
          mail_sent_at: string
          order_number: number
          product_id: string
          product_name: string
          quantity: number
        }[]
      }
      list_participants_reminders_due: {
        Args: { p_limit?: number; p_now?: string }
        Returns: {
          id: string
          stage: number
        }[]
      }
      log_admin_action: {
        Args: {
          action_details?: Json
          action_name: string
          target_id: string
          target_type: string
        }
        Returns: undefined
      }
      log_audit_entry: {
        Args: {
          new_values_param?: Json
          old_values_param?: Json
          operation_param: string
          table_name_param: string
          user_id_param?: string
        }
        Returns: undefined
      }
      logs_monitoring_check: {
        Args: { new_action_details?: Json }
        Returns: undefined
      }
      mark_expired_pending_payments: { Args: never; Returns: number }
      mark_post_checkout_mail_sent: {
        Args: { p_email: string; p_redirects: string[] }
        Returns: undefined
      }
      merge_order_metadata: {
        Args: {
          p_actor: string
          p_api_key_id?: string
          p_patch: Json
          p_transaction_id: string
        }
        Returns: Json
      }
      migrate_guest_payment_data_to_profile: {
        Args: { p_user_id: string }
        Returns: Json
      }
      migrate_guest_purchases: {
        Args: { p_email: string; p_user_id: string }
        Returns: number
      }
      mutate_access: {
        Args: {
          p_access_id?: string
          p_action: string
          p_actor?: Json
          p_product_id?: string
          p_user_id: string
          p_values?: Json
        }
        Returns: {
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string
          created_at: string
          custom_field_values: Json
          expiry_notified_at: string | null
          grant_source: string
          id: string
          independent_access: Json | null
          license_requested: boolean
          product_id: string
          subscription_id: string | null
          transfer_transaction_id: string | null
          user_id: string
          version: number
        }[]
        SetofOptions: {
          from: "*"
          to: "user_product_access"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mutate_access_audited: {
        Args: {
          p_access_id?: string
          p_action: string
          p_actor?: Json
          p_audit?: Json
          p_product_id?: string
          p_user_id: string
          p_values?: Json
        }
        Returns: {
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string
          created_at: string
          custom_field_values: Json
          expiry_notified_at: string | null
          grant_source: string
          id: string
          independent_access: Json | null
          license_requested: boolean
          product_id: string
          subscription_id: string | null
          transfer_transaction_id: string | null
          user_id: string
          version: number
        }[]
        SetofOptions: {
          from: "*"
          to: "user_product_access"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mutate_access_impl: {
        Args: {
          p_access_id?: string
          p_action: string
          p_actor?: Json
          p_product_id?: string
          p_user_id: string
          p_values?: Json
        }
        Returns: {
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string
          created_at: string
          custom_field_values: Json
          expiry_notified_at: string | null
          grant_source: string
          id: string
          independent_access: Json | null
          license_requested: boolean
          product_id: string
          subscription_id: string | null
          transfer_transaction_id: string | null
          user_id: string
          version: number
        }[]
        SetofOptions: {
          from: "*"
          to: "user_product_access"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mutate_bundle_product_as: {
        Args: {
          actor_id: string
          event_actor: Json
          p_component_ids: string[]
          p_product_id: string
          product_data: Json
        }
        Returns: {
          allow_custom_price: boolean
          allow_repeat_purchase: boolean
          archived_at: string | null
          auto_grant_duration_days: number | null
          available_from: string | null
          available_until: string | null
          billing_interval: string | null
          billing_interval_count: number | null
          checkout_profile: Json | null
          checkout_template: string
          content_config: Json
          content_delivery_type: string
          created_at: string
          currency: string
          custom_checkout_fields: Json
          custom_price_min: number | null
          custom_price_presets: Json | null
          delivery_consent_required: boolean
          delivery_consent_text_en: string | null
          delivery_consent_text_pl: string | null
          description: string | null
          embed_enabled: boolean
          enable_waitlist: boolean
          event_mode: boolean
          features: Json | null
          icon: string | null
          id: string
          image_url: string | null
          is_active: boolean
          is_bundle: boolean
          is_featured: boolean
          is_listed: boolean
          is_refundable: boolean
          issue_license_on_purchase: boolean
          layout_template: string
          lead_consent_required: boolean
          lead_consent_text_en: string
          lead_consent_text_pl: string
          lead_consent_version: string
          license_duration_days: number | null
          license_tier: string | null
          long_description: string | null
          marketing_fields: Json
          name: string
          omnibus_exempt: boolean
          pass_params_to_redirect: boolean
          payment_grace_days: number
          preview_video_config: Json
          preview_video_url: string | null
          price: number
          price_includes_vat: boolean
          product_type: string
          recurring_price: number | null
          refund_period_days: number | null
          renewal_after_sale: boolean
          renewal_duration_days: number | null
          renewal_enabled: boolean
          renewal_price: number | null
          sale_price: number | null
          sale_price_until: string | null
          sale_quantity_limit: number | null
          sale_quantity_sold: number
          sales_mode: string
          seller_id: string | null
          show_price_presets: boolean
          slug: string
          stripe_price_id: string | null
          stripe_product_id: string | null
          stripe_tax_code: string | null
          success_redirect_url: string | null
          thumbnail_url: string | null
          trial_days: number | null
          updated_at: string
          vat_exempt: boolean
          vat_exempt_note: string | null
          vat_rate: number | null
          webhook_revision: number
        }[]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mutate_product_as: {
        Args: {
          actor_id: string
          event_actor: Json
          operation_param: string
          product_data: Json
          product_id: string
        }
        Returns: {
          allow_custom_price: boolean
          allow_repeat_purchase: boolean
          archived_at: string | null
          auto_grant_duration_days: number | null
          available_from: string | null
          available_until: string | null
          billing_interval: string | null
          billing_interval_count: number | null
          checkout_profile: Json | null
          checkout_template: string
          content_config: Json
          content_delivery_type: string
          created_at: string
          currency: string
          custom_checkout_fields: Json
          custom_price_min: number | null
          custom_price_presets: Json | null
          delivery_consent_required: boolean
          delivery_consent_text_en: string | null
          delivery_consent_text_pl: string | null
          description: string | null
          embed_enabled: boolean
          enable_waitlist: boolean
          event_mode: boolean
          features: Json | null
          icon: string | null
          id: string
          image_url: string | null
          is_active: boolean
          is_bundle: boolean
          is_featured: boolean
          is_listed: boolean
          is_refundable: boolean
          issue_license_on_purchase: boolean
          layout_template: string
          lead_consent_required: boolean
          lead_consent_text_en: string
          lead_consent_text_pl: string
          lead_consent_version: string
          license_duration_days: number | null
          license_tier: string | null
          long_description: string | null
          marketing_fields: Json
          name: string
          omnibus_exempt: boolean
          pass_params_to_redirect: boolean
          payment_grace_days: number
          preview_video_config: Json
          preview_video_url: string | null
          price: number
          price_includes_vat: boolean
          product_type: string
          recurring_price: number | null
          refund_period_days: number | null
          renewal_after_sale: boolean
          renewal_duration_days: number | null
          renewal_enabled: boolean
          renewal_price: number | null
          sale_price: number | null
          sale_price_until: string | null
          sale_quantity_limit: number | null
          sale_quantity_sold: number
          sales_mode: string
          seller_id: string | null
          show_price_presets: boolean
          slug: string
          stripe_price_id: string | null
          stripe_product_id: string | null
          stripe_tax_code: string | null
          success_redirect_url: string | null
          thumbnail_url: string | null
          trial_days: number | null
          updated_at: string
          vat_exempt: boolean
          vat_exempt_note: string | null
          vat_rate: number | null
          webhook_revision: number
        }[]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mutate_product_offer: {
        Args: {
          actor_api_key_id?: string
          actor_method?: string
          actor_user_id?: string
          expected_revision: number
          offer_product_id: string
          operation: string
          restored_from?: number
          validated_config: Json
        }
        Returns: Json
      }
      mutate_product_with_audit: {
        Args: {
          actor_id: string
          operation_param: string
          product_data: Json
          product_id: string
        }
        Returns: {
          allow_custom_price: boolean
          allow_repeat_purchase: boolean
          archived_at: string | null
          auto_grant_duration_days: number | null
          available_from: string | null
          available_until: string | null
          billing_interval: string | null
          billing_interval_count: number | null
          checkout_profile: Json | null
          checkout_template: string
          content_config: Json
          content_delivery_type: string
          created_at: string
          currency: string
          custom_checkout_fields: Json
          custom_price_min: number | null
          custom_price_presets: Json | null
          delivery_consent_required: boolean
          delivery_consent_text_en: string | null
          delivery_consent_text_pl: string | null
          description: string | null
          embed_enabled: boolean
          enable_waitlist: boolean
          event_mode: boolean
          features: Json | null
          icon: string | null
          id: string
          image_url: string | null
          is_active: boolean
          is_bundle: boolean
          is_featured: boolean
          is_listed: boolean
          is_refundable: boolean
          issue_license_on_purchase: boolean
          layout_template: string
          lead_consent_required: boolean
          lead_consent_text_en: string
          lead_consent_text_pl: string
          lead_consent_version: string
          license_duration_days: number | null
          license_tier: string | null
          long_description: string | null
          marketing_fields: Json
          name: string
          omnibus_exempt: boolean
          pass_params_to_redirect: boolean
          payment_grace_days: number
          preview_video_config: Json
          preview_video_url: string | null
          price: number
          price_includes_vat: boolean
          product_type: string
          recurring_price: number | null
          refund_period_days: number | null
          renewal_after_sale: boolean
          renewal_duration_days: number | null
          renewal_enabled: boolean
          renewal_price: number | null
          sale_price: number | null
          sale_price_until: string | null
          sale_quantity_limit: number | null
          sale_quantity_sold: number
          sales_mode: string
          seller_id: string | null
          show_price_presets: boolean
          slug: string
          stripe_price_id: string | null
          stripe_product_id: string | null
          stripe_tax_code: string | null
          success_redirect_url: string | null
          thumbnail_url: string | null
          trial_days: number | null
          updated_at: string
          vat_exempt: boolean
          vat_exempt_note: string | null
          vat_rate: number | null
          webhook_revision: number
        }[]
        SetofOptions: {
          from: "*"
          to: "products"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mutate_storefront_config: {
        Args: {
          actor_api_key_id?: string
          actor_method?: string
          actor_user_id?: string
          expected_revision: number
          legacy_source?: Json
          operation: string
          restored_from?: number
          validated_config: Json
        }
        Returns: Json
      }
      my_event_sessions: { Args: { p_product_id: string }; Returns: Json }
      observe_payment_refund: {
        Args: {
          p_amount: number
          p_currency: string
          p_initial_status?: string
          p_refund_id: string
          p_status: string
          p_transaction_id: string
        }
        Returns: {
          notified_version: number
          previous_status: string
          refund_status: string
          refund_version: number
        }[]
      }
      open_order_payment_attempt: {
        Args: {
          p_amount: number
          p_currency: string
          p_expires_at: string
          p_id: string
          p_kind: string
          p_now: string
        }
        Returns: Json
      }
      order_access_expiry: {
        Args: {
          p_product_id: string
          p_transaction_id: string
          p_user_id: string
        }
        Returns: string
      }
      order_awaits_participants: {
        Args: { p_order_details: Json; p_profile: Json; p_status: string }
        Returns: boolean
      }
      order_bump_on_sale: {
        Args: { p_bump_product_id: string; p_main_product_id: string }
        Returns: boolean
      }
      order_bump_price: {
        Args: {
          p_allow_custom_price: boolean
          p_bump_price: number
          p_custom_price_min: number
          p_price: number
        }
        Returns: number
      }
      order_granted_components: {
        Args: { p_transaction_id: string }
        Returns: string[]
      }
      owns_product_access: {
        Args: { p_include_expired?: boolean; p_product_id: string }
        Returns: boolean
      }
      payment_provider_kind: { Args: { p_provider: string }; Returns: string }
      pending_free_grant_products: {
        Args: never
        Returns: {
          custom_field_values: Json
          product_id: string
          request_id: string
          slug: string
        }[]
      }
      pick_due_webhook_deliveries: {
        Args: { p_limit: number }
        Returns: {
          attempt_count: number
          endpoint_id: string
          event_type: string
          id: string
          max_attempts: number
          payload: Json
        }[]
      }
      place_free_event_order: {
        Args: {
          p_context_id: string
          p_lines: Json
          p_order: Json
          p_user_id: string
        }
        Returns: Json
      }
      place_order: { Args: { p_lines: Json; p_order: Json }; Returns: Json }
      prepare_event_mail: {
        Args: { p_data: Json; p_email: string }
        Returns: string
      }
      prepare_free_grant: {
        Args: {
          p_email: string
          p_event_order?: Json
          p_product_id: string
          p_values: Json
        }
        Returns: string
      }
      process_refund_request: {
        Args: {
          action_param: string
          admin_response_param?: string
          request_id_param: string
        }
        Returns: Json
      }
      process_stripe_payment_completion_with_bump: {
        Args: {
          allow_inactive_product_param?: boolean
          amount_subtotal_param?: number
          amount_total: number
          bump_product_ids_param?: string[]
          cart_version_param?: number
          coupon_id_param?: string
          currency_param: string
          customer_email_param: string
          product_id_param: string
          session_id_param: string
          stripe_payment_intent_id?: string
          user_id_param?: string
        }
        Returns: Json
      }
      product_catalogue_snapshot: {
        Args: { p: Database["public"]["Tables"]["products"]["Row"] }
        Returns: Json
      }
      product_deletion_impact: { Args: { p_product_id: string }; Returns: Json }
      product_marketing_valid: { Args: { instance: Json }; Returns: boolean }
      product_offer_config_schema: { Args: never; Returns: Json }
      product_offer_config_valid: { Args: { config: Json }; Returns: boolean }
      product_price_snapshot: {
        Args: { p: Database["public"]["Tables"]["products"]["Row"] }
        Returns: Json
      }
      public_event_availability: {
        Args: { p_product_id: string }
        Returns: Json
      }
      purge_attribution_click_ids: { Args: never; Returns: number }
      purge_tracking_logs: { Args: never; Returns: number }
      queue_auth_mail_retry: {
        Args: {
          p_data: Json
          p_email: string
          p_error: string
          p_kind: string
          p_redirect_to: string
          p_reopen_sent?: boolean
        }
        Returns: boolean
      }
      queue_pending_free_grant: {
        Args: { p_email: string; p_product_slug: string }
        Returns: boolean
      }
      recompute_product_access: {
        Args: {
          p_dispute_id?: string
          p_product_id: string
          p_release_order?: string
          p_user_id: string
        }
        Returns: {
          access_id: string
          expires_after: string
          expires_before: string
          live: boolean
          manual_set: boolean
        }[]
      }
      reconcile_refunded_subscription_access: {
        Args: { p_transaction_id: string }
        Returns: undefined
      }
      record_business_event: {
        Args: {
          p_event: string
          p_key: string
          p_payload: Json
          p_product: string
        }
        Returns: undefined
      }
      record_free_attribution: {
        Args: { p_payload: Json; p_product: string; p_user: string }
        Returns: undefined
      }
      record_free_attribution_from_ref: {
        Args: { p_product: string; p_ref: string; p_user: string }
        Returns: undefined
      }
      record_held_payment_dispute: {
        Args: { p_dispute: Json; p_payment_id: string }
        Returns: boolean
      }
      record_held_payment_refund: {
        Args: { p_full: boolean; p_payment_id: string; p_refunded: number }
        Returns: boolean
      }
      record_invoice_correction: {
        Args: { p_actor: string; p_transaction: string }
        Returns: boolean
      }
      record_order_access_term: {
        Args: { p_duration: number; p_product_id: string; p_user_id: string }
        Returns: undefined
      }
      record_order_payment_refund: {
        Args: { p_attempt: string; p_refund_id: string }
        Returns: undefined
      }
      record_template_credential_status: {
        Args: {
          checked_at: string
          expected_iv: string
          expected_key: string
          expected_tag: string
          template_id: string
          verification_state: string
        }
        Returns: boolean
      }
      record_transfer_refund: {
        Args: {
          p_actor: Json
          p_admin_id: string
          p_amount?: number
          p_has_slot?: boolean
          p_note?: string
          p_reason?: string
          p_refund_request_id?: string
          p_request_status?: string
          p_request_tag: string
          p_response?: string
          p_source: string
          p_transaction_id: string
          p_window_seconds?: number
        }
        Returns: Json
      }
      refresh_checkout_consent: {
        Args: { p_consent: string; p_refs: string[] }
        Returns: number
      }
      reissue_license: {
        Args: {
          p_kid: string
          p_license_id: string
          p_license_key: string
          p_previous_token: string
          p_token_sha256: string
        }
        Returns: boolean
      }
      release_overdue_transfer_coupons: {
        Args: { p_now: string }
        Returns: number
      }
      release_subscription_access: {
        Args: {
          p_access_id: string
          p_paid_until?: string
          p_subscription_id: string
        }
        Returns: undefined
      }
      release_unpaid_transfer: {
        Args: { p_id: string; p_now: string }
        Returns: Json
      }
      remove_product_as: {
        Args: {
          actor_id: string
          event_actor: Json
          p_permanent: boolean
          p_product_id: string
        }
        Returns: Json
      }
      replace_bundle_items: {
        Args: { p_bundle_id: string; p_component_ids: string[] }
        Returns: undefined
      }
      replace_seller_license_key: {
        Args: {
          p_custody: string
          p_encrypted_key: string
          p_encryption_iv: string
          p_encryption_tag: string
          p_kid: string
          p_public_key: string
          p_seller_id: string
        }
        Returns: string
      }
      replace_stripe_configuration: {
        Args: {
          p_account_id?: string
          p_encrypted_key: string
          p_encryption_iv: string
          p_encryption_tag: string
          p_key_last_4: string
          p_key_prefix: string
          p_mode: string
          p_performed_by: string
          p_permissions_registry_version: string
          p_permissions_verified: boolean
          p_seen_endpoint_id?: string
          p_webhook_secret_readable: boolean
        }
        Returns: Json
      }
      report_kept: {
        Args: {
          tx: Database["public"]["Tables"]["payment_transactions"]["Row"]
        }
        Returns: number
      }
      report_returned: {
        Args: {
          tx: Database["public"]["Tables"]["payment_transactions"]["Row"]
        }
        Returns: number
      }
      request_license_reissue: {
        Args: { p_kid: string; p_seller_id: string }
        Returns: boolean
      }
      reset_sale_quantity_sold: {
        Args: { p_performed_by: string; p_product_id: string }
        Returns: number
      }
      resolve_payment_reconciliation: {
        Args: { p_admin: string; p_id: string }
        Returns: boolean
      }
      restore_order_after_failed_refund: {
        Args: {
          p_after_own_revocation?: boolean
          p_refund_id?: string
          p_refund_request_id?: string
          p_transaction_id: string
        }
        Returns: Json
      }
      restore_product_as: {
        Args: { actor_id: string; event_actor: Json; p_product_id: string }
        Returns: Json
      }
      retry_business_event: { Args: { p_id: string }; Returns: boolean }
      revert_import_batch: {
        Args: { p_actor: string; p_batch: string }
        Returns: Json
      }
      revoke_issued_licenses: {
        Args: { p_actor?: string; p_license_ids: string[]; p_reason?: string }
        Returns: {
          changed: boolean
          id: string
        }[]
      }
      revoke_order_bundle_components: {
        Args: { p_transaction_id: string; p_user_id: string }
        Returns: number
      }
      revoke_order_licenses: {
        Args: { p_order_ids: string[]; p_product_id: string; p_reason: string }
        Returns: {
          changed: boolean
          id: string
        }[]
      }
      revoke_order_product_access: {
        Args: {
          p_product_id: string
          p_transaction_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      revoke_seller_license_key: {
        Args: { p_kid: string; p_reissue?: boolean; p_seller_id: string }
        Returns: Json
      }
      rotate_webhook_secret: {
        Args: {
          p_actor_id: string
          p_api_key_id?: string
          p_endpoint_id: string
          p_secret: string
        }
        Returns: boolean
      }
      sale_units_left: {
        Args: {
          p_product_id: string
          p_session_id?: string
          p_transaction_id?: string
        }
        Returns: number
      }
      save_attribution_config: {
        Args: { p_retention_days: number; p_rules: Json }
        Returns: Json
      }
      save_bank_transfer_config: {
        Args: { p_actor: string; p_config: Json }
        Returns: undefined
      }
      save_invoicing_config: {
        Args: { p_performed_by: string; p_settings: Json; p_token: Json }
        Returns: undefined
      }
      save_template_credential: {
        Args: {
          actor_api_key_id?: string
          actor_method?: string
          actor_user_id?: string
          encrypted_key: string
          encryption_iv: string
          encryption_tag: string
          template_id: string
        }
        Returns: Json
      }
      schedule_post_checkout_mail: {
        Args: {
          p_data: Json
          p_delay_minutes: number
          p_email: string
          p_redirects: string[]
        }
        Returns: boolean
      }
      search_order_accesses: {
        Args: { p_search: string }
        Returns: {
          access_duration_days: number | null
          access_expires_at: string | null
          access_granted_at: string
          created_at: string
          custom_field_values: Json
          expiry_notified_at: string | null
          grant_source: string
          id: string
          independent_access: Json | null
          license_requested: boolean
          product_id: string
          subscription_id: string | null
          transfer_transaction_id: string | null
          user_id: string
          version: number
        }[]
        SetofOptions: {
          from: "*"
          to: "user_product_access"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      search_order_leads: {
        Args: { p_search: string }
        Returns: {
          client_consent_text: string | null
          confirmed_at: string | null
          consent_text: string | null
          consent_version: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          locale: string
          marketing_consent: boolean
          product_id: string | null
          product_slug: string | null
          source: string
          token_hash: string
        }[]
        SetofOptions: {
          from: "*"
          to: "lead_submissions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      search_payment_transactions: {
        Args: { p_include_identifiers?: boolean; p_search: string }
        Returns: {
          abandoned_at: string | null
          access_terms: Json
          amount: number
          base_amount: number | null
          base_currency: string | null
          bundle_components_recorded_at: string | null
          cancel_note: string | null
          cancel_reason: string | null
          cancelled_mail_delivery_unknown: boolean
          cancelled_mail_sent_at: string | null
          coupon_id: string | null
          created_at: string
          currency: string
          custom_field_values: Json
          customer_email: string
          delivery_consent: Json | null
          delivery_consent_mailed_at: string | null
          expires_at: string | null
          fulfillment_claimed_at: string | null
          fulfillment_pending: boolean
          fx_margin_bps: number | null
          fx_rate: number | null
          fx_rate_at: string | null
          fx_rate_mid: number | null
          fx_source: string | null
          held_coupon_id: string | null
          held_sale_quantity: number
          id: string
          import_batch_id: string | null
          invoice_hold_at: string | null
          invoice_livemode: boolean | null
          livemode: boolean
          metadata: Json
          net_total: number | null
          notice_mail_attempts: number
          notice_mail_retry_at: string | null
          order_cancelled_notified_at: string | null
          order_details: Json | null
          order_invoice_issued_notified_at: string | null
          order_number: number
          order_overdue_notified_at: string | null
          order_placed_notified_at: string | null
          order_reminder_notified_at: string | null
          order_reopened_notified_at: string | null
          order_transfer_declared_notified_at: string | null
          paid_at: string | null
          participants_completed_at: string | null
          participants_mail_retry_at: string | null
          participants_mail_sent_at: string | null
          participants_reminder2_sent_at: string | null
          payment_due_at: string | null
          payment_provider: string
          presentment_amount: number | null
          presentment_currency: string | null
          pricing_snapshot_version: number | null
          product_id: string | null
          product_name: string | null
          provider_payment_ref: string | null
          refund_id: string | null
          refund_policy_is_refundable: boolean | null
          refund_policy_period_days: number | null
          refund_reason: string | null
          refund_status: string | null
          refunded_amount: number | null
          refunded_at: string | null
          refunded_by: string | null
          release_at: string | null
          reminder_at: string | null
          reminder_mail_delivery_unknown: boolean
          reminder_mail_sent_at: string | null
          reopened_at: string | null
          sales_mode: string | null
          session_id: string | null
          settled_via: string | null
          source_gateway: string | null
          source_ref: string | null
          source_system: string | null
          status: string
          stripe_invoice_id: string | null
          stripe_payment_intent_id: string | null
          subscription_id: string | null
          tax_liability: string | null
          tax_snapshot_status: string
          tax_total: number | null
          transfer_declared_at: string | null
          transfer_declared_note: string | null
          transfer_details: Json | null
          transfer_mail_delivery_unknown: boolean
          transfer_mail_sent_at: string | null
          transfer_paid_mail_attempts: number
          transfer_paid_mail_delivery_unknown: boolean
          transfer_paid_mail_retry_at: string | null
          transfer_paid_mail_sent_at: string | null
          updated_at: string
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "payment_transactions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      seller_license_public_keys: {
        Args: { seller: string }
        Returns: {
          alg: string
          kid: string
          public_key: string
          status: string
        }[]
      }
      seller_revoked_orders: {
        Args: { hash_prefix: string; seller: string }
        Returns: {
          order_hash: string
        }[]
      }
      send_monitoring_email: {
        Args: { alert_details: Json; alert_type: string }
        Returns: undefined
      }
      set_business_event_actor: { Args: { p_actor: Json }; Returns: undefined }
      set_invoice_recipient_enabled: {
        Args: { p_details?: Json; p_enabled: boolean; p_performed_by: string }
        Returns: boolean
      }
      set_maintenance_mode: {
        Args: {
          p_details?: Json
          p_enabled: boolean
          p_expected_end_at: string
          p_message: string
          p_performed_by: string
        }
        Returns: Json
      }
      set_payment_order_buyer: {
        Args: {
          p_buyer: Json
          p_only_if_missing?: boolean
          p_payment_intent_id?: string
          p_session_id?: string
        }
        Returns: number
      }
      set_payment_order_details: {
        Args: {
          p_custom_field_values?: Json
          p_details: Json
          p_payment_intent_id?: string
          p_product_id: string
          p_quantity: number
          p_session_id?: string
        }
        Returns: number
      }
      set_revenue_goal: {
        Args: {
          p_currency: string
          p_goal_amount: number
          p_product_id?: string
          p_start_date: string
        }
        Returns: undefined
      }
      set_shop_logo: {
        Args: { p_performed_by: string; p_png_base64: string }
        Returns: string
      }
      set_webhook_endpoint_scoping: {
        Args: { p_endpoint_id: string; p_mode: string; p_product_ids: string[] }
        Returns: undefined
      }
      settle_transfer_product_access: {
        Args: { p_transaction_id: string }
        Returns: undefined
      }
      snapshot_order_bundle_components: {
        Args: { p_transaction_id: string }
        Returns: undefined
      }
      snapshot_purchase_attribution_row: {
        Args: { n: Database["public"]["Tables"]["payment_transactions"]["Row"] }
        Returns: undefined
      }
      standing_access_orders: {
        Args: { p_product_id: string; p_transfer: string; p_user_id: string }
        Returns: string[]
      }
      store_checkout_attribution: {
        Args: { p_payload: Json; p_ref: string }
        Returns: undefined
      }
      storefront_catalogue_boundary: { Args: never; Returns: string }
      storefront_catalogue_categories: {
        Args: { category_ids: string[] }
        Returns: {
          id: string
          name: string
        }[]
      }
      storefront_catalogue_page: {
        Args: {
          after_created?: string
          after_id?: string
          filters?: Json
          product_ids?: string[]
        }
        Returns: Json[]
      }
      storefront_config_schema: { Args: never; Returns: Json }
      storefront_config_stored_bytes: {
        Args: { config: Json }
        Returns: number
      }
      storefront_config_valid: { Args: { config: Json }; Returns: boolean }
      submit_order_participants: {
        Args: { p_order_id: string; p_people: Json }
        Returns: Json
      }
      subscription_access_blocked: {
        Args: { p_subscription_id: string }
        Returns: boolean
      }
      subscription_can_open_access: {
        Args: { p_subscription_id: string }
        Returns: boolean
      }
      sync_manual_bundle_components: {
        Args: {
          p_access_ids: string[]
          p_action: string
          p_actor: Json
          p_user_id: string
        }
        Returns: undefined
      }
      take_guest_details_screen: { Args: never; Returns: boolean }
      telemetry_claim_send: {
        Args: { p_lease_ms: number; p_window_ms: number }
        Returns: {
          instance_id: string
          report_id: string
        }[]
      }
      telemetry_confirm_send: { Args: never; Returns: undefined }
      update_integrations_config: {
        Args: {
          p_actor: string
          p_api_key_id?: string
          p_external_consent_allowed?: boolean
          p_values: Json
        }
        Returns: Json
      }
      update_video_progress: {
        Args: {
          completed_param?: boolean
          duration_param?: number
          position_param: number
          product_id_param: string
          video_id_param: string
        }
        Returns: Json
      }
      update_webhook_endpoint_scoping: {
        Args: {
          p_endpoint_id: string
          p_mode: string
          p_product_ids: string[]
          p_updates: Json
        }
        Returns: undefined
      }
      validate_email_format: { Args: { email_param: string }; Returns: boolean }
      validate_payment_transaction: {
        Args: { transaction_id: string }
        Returns: boolean
      }
      verify_api_key: {
        Args: { p_key_hash: string }
        Returns: {
          admin_user_id: string
          is_valid: boolean
          key_id: string
          rate_limit_per_minute: number
          rejection_reason: string
          scopes: Json
        }[]
      }
      verify_coupon: {
        Args: {
          code_param: string
          currency_param?: string
          customer_email_param?: string
          p_session_id?: string
          product_id_param: string
          reserve_param?: boolean
        }
        Returns: Json
      }
      webhook_delivery_target: {
        Args: { p_id: string }
        Returns: {
          created_at: string
          custom_headers_encrypted: string | null
          custom_payload_fields: Json | null
          description: string | null
          events: string[]
          id: string
          is_active: boolean | null
          payload_field_selection: Json | null
          product_filter_mode: string
          secret: string
          updated_at: string
          url: string
          url_changed_at: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "webhook_endpoints"
          isOneToOne: false
          isSetofReturn: true
        }
      }
    }
    Enums: {
      line_item_type: "main_product" | "order_bump"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  storage: {
    Tables: {
      buckets: {
        Row: {
          allowed_mime_types: string[] | null
          avif_autodetection: boolean | null
          created_at: string | null
          file_size_limit: number | null
          id: string
          name: string
          owner: string | null
          owner_id: string | null
          public: boolean | null
          type: Database["storage"]["Enums"]["buckettype"]
          updated_at: string | null
        }
        Insert: {
          allowed_mime_types?: string[] | null
          avif_autodetection?: boolean | null
          created_at?: string | null
          file_size_limit?: number | null
          id: string
          name: string
          owner?: string | null
          owner_id?: string | null
          public?: boolean | null
          type?: Database["storage"]["Enums"]["buckettype"]
          updated_at?: string | null
        }
        Update: {
          allowed_mime_types?: string[] | null
          avif_autodetection?: boolean | null
          created_at?: string | null
          file_size_limit?: number | null
          id?: string
          name?: string
          owner?: string | null
          owner_id?: string | null
          public?: boolean | null
          type?: Database["storage"]["Enums"]["buckettype"]
          updated_at?: string | null
        }
        Relationships: []
      }
      buckets_analytics: {
        Row: {
          created_at: string
          deleted_at: string | null
          format: string
          id: string
          name: string
          type: Database["storage"]["Enums"]["buckettype"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          format?: string
          id?: string
          name: string
          type?: Database["storage"]["Enums"]["buckettype"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          format?: string
          id?: string
          name?: string
          type?: Database["storage"]["Enums"]["buckettype"]
          updated_at?: string
        }
        Relationships: []
      }
      buckets_vectors: {
        Row: {
          created_at: string
          id: string
          type: Database["storage"]["Enums"]["buckettype"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          id: string
          type?: Database["storage"]["Enums"]["buckettype"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          type?: Database["storage"]["Enums"]["buckettype"]
          updated_at?: string
        }
        Relationships: []
      }
      iceberg_namespaces: {
        Row: {
          bucket_name: string
          catalog_id: string
          created_at: string
          id: string
          metadata: Json
          name: string
          updated_at: string
        }
        Insert: {
          bucket_name: string
          catalog_id: string
          created_at?: string
          id?: string
          metadata?: Json
          name: string
          updated_at?: string
        }
        Update: {
          bucket_name?: string
          catalog_id?: string
          created_at?: string
          id?: string
          metadata?: Json
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "iceberg_namespaces_catalog_id_fkey"
            columns: ["catalog_id"]
            isOneToOne: false
            referencedRelation: "buckets_analytics"
            referencedColumns: ["id"]
          },
        ]
      }
      iceberg_tables: {
        Row: {
          bucket_name: string
          catalog_id: string
          created_at: string
          id: string
          location: string
          name: string
          namespace_id: string
          remote_table_id: string | null
          shard_id: string | null
          shard_key: string | null
          updated_at: string
        }
        Insert: {
          bucket_name: string
          catalog_id: string
          created_at?: string
          id?: string
          location: string
          name: string
          namespace_id: string
          remote_table_id?: string | null
          shard_id?: string | null
          shard_key?: string | null
          updated_at?: string
        }
        Update: {
          bucket_name?: string
          catalog_id?: string
          created_at?: string
          id?: string
          location?: string
          name?: string
          namespace_id?: string
          remote_table_id?: string | null
          shard_id?: string | null
          shard_key?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "iceberg_tables_catalog_id_fkey"
            columns: ["catalog_id"]
            isOneToOne: false
            referencedRelation: "buckets_analytics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "iceberg_tables_namespace_id_fkey"
            columns: ["namespace_id"]
            isOneToOne: false
            referencedRelation: "iceberg_namespaces"
            referencedColumns: ["id"]
          },
        ]
      }
      migrations: {
        Row: {
          executed_at: string | null
          hash: string
          id: number
          name: string
        }
        Insert: {
          executed_at?: string | null
          hash: string
          id: number
          name: string
        }
        Update: {
          executed_at?: string | null
          hash?: string
          id?: number
          name?: string
        }
        Relationships: []
      }
      objects: {
        Row: {
          bucket_id: string | null
          created_at: string | null
          id: string
          last_accessed_at: string | null
          metadata: Json | null
          name: string | null
          owner: string | null
          owner_id: string | null
          path_tokens: string[] | null
          updated_at: string | null
          user_metadata: Json | null
          version: string | null
        }
        Insert: {
          bucket_id?: string | null
          created_at?: string | null
          id?: string
          last_accessed_at?: string | null
          metadata?: Json | null
          name?: string | null
          owner?: string | null
          owner_id?: string | null
          path_tokens?: string[] | null
          updated_at?: string | null
          user_metadata?: Json | null
          version?: string | null
        }
        Update: {
          bucket_id?: string | null
          created_at?: string | null
          id?: string
          last_accessed_at?: string | null
          metadata?: Json | null
          name?: string | null
          owner?: string | null
          owner_id?: string | null
          path_tokens?: string[] | null
          updated_at?: string | null
          user_metadata?: Json | null
          version?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "objects_bucketId_fkey"
            columns: ["bucket_id"]
            isOneToOne: false
            referencedRelation: "buckets"
            referencedColumns: ["id"]
          },
        ]
      }
      s3_multipart_uploads: {
        Row: {
          bucket_id: string
          created_at: string
          id: string
          in_progress_size: number
          key: string
          metadata: Json | null
          owner_id: string | null
          upload_signature: string
          user_metadata: Json | null
          version: string
        }
        Insert: {
          bucket_id: string
          created_at?: string
          id: string
          in_progress_size?: number
          key: string
          metadata?: Json | null
          owner_id?: string | null
          upload_signature: string
          user_metadata?: Json | null
          version: string
        }
        Update: {
          bucket_id?: string
          created_at?: string
          id?: string
          in_progress_size?: number
          key?: string
          metadata?: Json | null
          owner_id?: string | null
          upload_signature?: string
          user_metadata?: Json | null
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "s3_multipart_uploads_bucket_id_fkey"
            columns: ["bucket_id"]
            isOneToOne: false
            referencedRelation: "buckets"
            referencedColumns: ["id"]
          },
        ]
      }
      s3_multipart_uploads_parts: {
        Row: {
          bucket_id: string
          created_at: string
          etag: string
          id: string
          key: string
          owner_id: string | null
          part_number: number
          size: number
          upload_id: string
          version: string
        }
        Insert: {
          bucket_id: string
          created_at?: string
          etag: string
          id?: string
          key: string
          owner_id?: string | null
          part_number: number
          size?: number
          upload_id: string
          version: string
        }
        Update: {
          bucket_id?: string
          created_at?: string
          etag?: string
          id?: string
          key?: string
          owner_id?: string | null
          part_number?: number
          size?: number
          upload_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "s3_multipart_uploads_parts_bucket_id_fkey"
            columns: ["bucket_id"]
            isOneToOne: false
            referencedRelation: "buckets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "s3_multipart_uploads_parts_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: false
            referencedRelation: "s3_multipart_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      vector_indexes: {
        Row: {
          bucket_id: string
          created_at: string
          data_type: string
          dimension: number
          distance_metric: string
          id: string
          metadata_configuration: Json | null
          name: string
          updated_at: string
        }
        Insert: {
          bucket_id: string
          created_at?: string
          data_type: string
          dimension: number
          distance_metric: string
          id?: string
          metadata_configuration?: Json | null
          name: string
          updated_at?: string
        }
        Update: {
          bucket_id?: string
          created_at?: string
          data_type?: string
          dimension?: number
          distance_metric?: string
          id?: string
          metadata_configuration?: Json | null
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "vector_indexes_bucket_id_fkey"
            columns: ["bucket_id"]
            isOneToOne: false
            referencedRelation: "buckets_vectors"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      allow_any_operation: {
        Args: { expected_operations: string[] }
        Returns: boolean
      }
      allow_only_operation: {
        Args: { expected_operation: string }
        Returns: boolean
      }
      can_insert_object: {
        Args: { bucketid: string; metadata: Json; name: string; owner: string }
        Returns: undefined
      }
      extension: { Args: { name: string }; Returns: string }
      filename: { Args: { name: string }; Returns: string }
      foldername: { Args: { name: string }; Returns: string[] }
      get_common_prefix: {
        Args: { p_delimiter: string; p_key: string; p_prefix: string }
        Returns: string
      }
      get_size_by_bucket: {
        Args: never
        Returns: {
          bucket_id: string
          size: number
        }[]
      }
      list_multipart_uploads_with_delimiter: {
        Args: {
          bucket_id: string
          delimiter_param: string
          max_keys?: number
          next_key_token?: string
          next_upload_token?: string
          prefix_param: string
        }
        Returns: {
          created_at: string
          id: string
          key: string
        }[]
      }
      list_objects_with_delimiter: {
        Args: {
          _bucket_id: string
          delimiter_param: string
          max_keys?: number
          next_token?: string
          prefix_param: string
          sort_order?: string
          start_after?: string
        }
        Returns: {
          created_at: string
          id: string
          last_accessed_at: string
          metadata: Json
          name: string
          updated_at: string
        }[]
      }
      operation: { Args: never; Returns: string }
      search: {
        Args: {
          bucketname: string
          levels?: number
          limits?: number
          offsets?: number
          prefix: string
          search?: string
          sortcolumn?: string
          sortorder?: string
        }
        Returns: {
          created_at: string
          id: string
          last_accessed_at: string
          metadata: Json
          name: string
          updated_at: string
        }[]
      }
      search_by_timestamp: {
        Args: {
          p_bucket_id: string
          p_level: number
          p_limit: number
          p_prefix: string
          p_sort_column: string
          p_sort_column_after: string
          p_sort_order: string
          p_start_after: string
        }
        Returns: {
          created_at: string
          id: string
          key: string
          last_accessed_at: string
          metadata: Json
          name: string
          updated_at: string
        }[]
      }
      search_v2: {
        Args: {
          bucket_name: string
          levels?: number
          limits?: number
          prefix: string
          sort_column?: string
          sort_column_after?: string
          sort_order?: string
          start_after?: string
        }
        Returns: {
          created_at: string
          id: string
          key: string
          last_accessed_at: string
          metadata: Json
          name: string
          updated_at: string
        }[]
      }
    }
    Enums: {
      buckettype: "STANDARD" | "ANALYTICS" | "VECTOR"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      line_item_type: ["main_product", "order_bump"],
    },
  },
  storage: {
    Enums: {
      buckettype: ["STANDARD", "ANALYTICS", "VECTOR"],
    },
  },
} as const

