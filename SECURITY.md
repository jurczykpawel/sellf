# Security Policy

## Supported Versions

We release patches for security vulnerabilities in the following versions:

Versions use CalVer (`YYYY.M.patch`). Fixes go into the next release; older releases are not patched.

| Version                          | Supported          |
| -------------------------------- | ------------------ |
| Latest 2026.x release            | :white_check_mark: |
| Older 2026.x releases and 1.x    | :x:                |

## Reporting a Vulnerability

We take the security of Sellf seriously. If you believe you have found a security vulnerability, please report it to us as described below.

**Please do not report security vulnerabilities through public GitHub issues.**

### How to Report

Please report security vulnerabilities using [GitHub Security Advisories](https://github.com/jurczykpawel/sellf/security/advisories/new).

Include the following information:
- Type of vulnerability (e.g., XSS, SQL injection, authentication bypass)
- Full paths of source file(s) related to the vulnerability
- Location of the affected source code (tag/branch/commit or direct URL)
- Step-by-step instructions to reproduce the issue
- Proof-of-concept or exploit code (if possible)
- Impact of the issue, including how an attacker might exploit it

### What to Expect

- **Acknowledgment**: We will acknowledge receipt of your vulnerability report within 48 hours
- **Assessment**: We will assess the vulnerability and determine its severity
- **Fix Timeline**: Critical vulnerabilities will be addressed within 7 days; high-priority within 30 days
- **Disclosure**: We will coordinate with you on the disclosure timeline
- **Credit**: We will credit you in our release notes (if you wish)

## Security Features

Sellf implements comprehensive security measures:

- **Authentication**: Supabase Auth with magic link and OAuth support
- **Authorization**: Row Level Security (RLS) policies on all database tables
- **Rate Limiting**: Multi-layer rate limiting with anti-spoofing (server-side IP only)
- **Input Validation**: Zod schemas for all API inputs
- **SQL Injection Prevention**: Parameterized queries throughout
- **XSS Protection**: Content sanitization and CSP headers
- **CSRF Protection**: Custom header requirements for API calls
- **Encryption**: AES-256-GCM for API keys and sensitive data
- **Audit Logging**: Comprehensive logging of admin actions
- **Payment Security**: PCI-compliant Stripe integration

## Security Updates

Security updates are released as new CalVer versions (e.g., 2026.12.3). Subscribe to our releases to stay informed:
- Watch this repository for new releases
- Check our [BACKLOG.md](./BACKLOG.md) for security-related items

## Security Best Practices

When deploying Sellf:

1. **Environment Variables**: Never commit secrets to version control
2. **Database**: Use strong passwords and restrict network access
3. **API Keys**: Rotate keys regularly and use minimal scopes
4. **Updates**: Keep dependencies up to date
5. **HTTPS**: Always use HTTPS in production
6. **Backups**: Maintain regular database backups
7. **Monitoring**: Set up logging and alerting
8. **Reverse proxy + `TRUSTED_PROXY=true`**: Set `TRUSTED_PROXY=true` in
   production and serve the Node process behind a reverse proxy
   (Caddy/nginx/Cloudflare) that appends the real client IP to
   `X-Forwarded-For`. Production refuses to boot without it.

   Without a reverse proxy (e.g. local dev) the rate limiter falls back
   to a fingerprint built from `User-Agent` / `Accept-Language` / `Accept`,
   which a determined attacker can rotate to dilute the bucket. This is
   an accepted dev-mode limitation, not a production deploy mode.

## Past Security Issues

All identified security vulnerabilities have been addressed. For the security posture of the current version, see our test suite (1500+ tests with 100% pass rate).

## Scope

This security policy applies to:
- Sellf Admin Panel (`admin-panel/`)
- MCP endpoint (`admin-panel/src/app/api/mcp/`)
- Database migrations (`supabase/migrations/`)
- Sellf SDK (`sellf.js`)

---

**Last Updated**: 2026-12-20
