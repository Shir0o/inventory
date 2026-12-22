// Public origin the OAuth metadata advertises.
//
// RFC 9728 requires the protected resource to be an absolute HTTPS URL, and the
// provider reads it at module scope (there is no env at that point). Change this
// to your deployed origin before deploying; the default matches the Worker name
// in wrangler.toml.
export const PUBLIC_URL = 'https://lit-ledger-mcp.yilongwang05.workers.dev';

// The Privacy Policy & Notice at Collection is served by the web app, not this Worker.
export const PRIVACY_POLICY_URL = 'https://inventory-d0r.pages.dev/privacy.html';
