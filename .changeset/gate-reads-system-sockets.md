---
"@domicile-desktop/test-security": patch
---

The gate reads the engine's own system sockets and DNS lookups (`socket(AF_INET, …)`, `getaddrinfo`) as network use.
