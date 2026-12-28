/**
 * Disposable Email Domain Validation Service
 * 
 * This service provides functionality to detect and block disposable/temporary
 * email addresses commonly used for spam and fake registrations.
 * 
 * Data source: https://github.com/unkn0w/disposable-email-domain-list
 * License: MIT (disposable-email-domains.LICENSE)
 */

import domains from './disposable-email-domains.json';
import { getDisposableEmailConfig } from './disposable-email-config';
import { isValidEmailFormat } from '@/lib/validations/email-format';

export class DisposableEmailService {
  /** Ships with the release; docs/agents/release.md says how to refresh it. */
  private static readonly domains = new Set<string>(domains);
  private static config = getDisposableEmailConfig();

  /**
   * Check if an email address uses a disposable domain
   * 
   * @param email - The email address to check
   * @returns true if the email uses a disposable domain, false otherwise
   */
  static async isDisposableEmail(email: string): Promise<boolean> {
    // Return false if filtering is disabled
    if (!this.config.enabled) {
      return false;
    }

    // Allow disposable emails in development if configured
    if (process.env.NODE_ENV === 'development' && this.config.allowInDevelopment) {
      return false;
    }

    if (!email || typeof email !== 'string') {
      return false;
    }

    // Basic email format validation
    if (!isValidEmailFormat(email)) {
      return false;
    }

    // Extract domain from email
    const domain = email.toLowerCase().split('@')[1];
    if (!domain) {
      return false;
    }

    // Check whitelist first
    if (this.config.whitelistedDomains.includes(domain)) {
      return false;
    }

    // Check custom blacklist
    if (this.config.customBlockedDomains.includes(domain)) {
      return true;
    }

    return this.domains.has(domain);
  }

  /**
   * Validate email address and check for disposable domains
   * 
   * @param email - The email address to validate
   * @param allowDisposable - Whether to allow disposable email addresses (default: false)
   * @returns object with validation result and details
   */
  static async validateEmail(email: string, allowDisposable: boolean = false): Promise<{
    isValid: boolean;
    isDisposable: boolean;
    error?: string;
  }> {
    if (!email || typeof email !== 'string') {
      return {
        isValid: false,
        isDisposable: false,
        error: 'Email is required'
      };
    }

    // Basic email format validation
    if (!isValidEmailFormat(email)) {
      return {
        isValid: false,
        isDisposable: false,
        error: 'Invalid email format'
      };
    }

    // Check for disposable domain
    const isDisposable = await this.isDisposableEmail(email);
    
    if (isDisposable && !allowDisposable) {
      return {
        isValid: false,
        isDisposable: true,
        error: 'Disposable email addresses are not allowed'
      };
    }

    return {
      isValid: true,
      isDisposable,
    };
  }

  /**
   * Get the number of loaded disposable domains
   * Useful for debugging and monitoring
   */
  static getDomainCount(): number {
    return this.domains.size;
  }

  /**
   * Check if a specific domain is in the disposable list
   * 
   * @param domain - The domain to check (without @ symbol)
   * @returns true if domain is disposable, false otherwise
   */
  static async isDomainDisposable(domain: string): Promise<boolean> {
    if (!domain || typeof domain !== 'string') {
      return false;
    }

    return this.domains.has(domain.toLowerCase());
  }
}
