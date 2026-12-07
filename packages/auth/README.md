# packages/auth

Token verification shared by the three Workers (Principle 3.5): App Check,
GitHub Actions OIDC and Cloudflare Access, all RS256 with the Web Crypto API
and no dependencies. Firebase ID tokens and the web session cookie are added
in blocks 5 and 9.
