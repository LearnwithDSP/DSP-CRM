# OAuth state storage

Migration: `20261211000003_meta_oauth_state.sql`

The application generates a cryptographically random state value, stores only its SHA-256 hash, binds it to the initiating user and organisation, and uses a single atomic database operation to consume it once. Expired, unknown, or replayed states return no row. Raw state values must not be logged or persisted.

Only the service role can access this table or consume state. The OAuth callback must additionally revalidate that the initiating user still has active organisation membership and the required integration permission before storing a provider credential.
