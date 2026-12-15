# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Use GitHub's **Private Vulnerability Reporting** ("Report a vulnerability" in the Security tab of `ConsiderApp/consider`) with:

- Affected version / Docker image tag
- Reproduction steps or proof of concept
- Potential impact (e.g., auth bypass, cross-workspace access, XSS/CSRF, file upload)

## Self-Hosting Security Recommendations

- Always run Consider behind HTTPS (`APP_URL=https://...`) so session cookies automatically enable the `Secure` flag.
- Generate unique `POSTGRES_PASSWORD` and `SESSION_SECRET` (`openssl rand -hex 32`) values in `.env`.
- Keep backups of both PostgreSQL and the `uploads_data` volume using `scripts/backup.sh`.
