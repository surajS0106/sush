# Connector catalog — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- Added Gmail (`gmailmcp.googleapis.com/mcp/v1`, Productivity) and Odoo (`<database>/mcp`, Business) to the catalog (`src/lib/connector-catalog.ts`), with Simple Icons marks (`src/assets/connectors/gmail.svg`, `odoo.svg`).
- New `CatalogEntry.clientHelp` for OAuth servers that can't register Sush by themselves (`connector-catalog.ts:35`). Adding such an entry opens the editor instead of starting a sign-in, and the editor asks for the OAuth client ID and secret up front, with the redirect URL to register and a link to the provider's setup guide (`src/components/connectors-section.tsx:262`, `:346`). Save needs a client ID, then signs in.
- Odoo uses the existing `setup` form with one server (`/mcp`) and an API key as its token. The setup form now hides the Server picker when there is only one server (`connectors-section.tsx`, `SetupFields`).
- Sign-ins against `accounts.google.com` add `access_type=offline` and `prompt=consent` to the authorize URL (`crates/sush-core/src/mcp/oauth.rs:250`).

## Why

Google's Workspace MCP servers support no dynamic client registration, and Sush can't ship a Google client for restricted Gmail scopes without Google's verification. So the user brings a client from their own Cloud project, which is what Google's own guide describes. Without `clientHelp`, adding Gmail would open a browser sign-in that fails at registration, and the user would then have to find Advanced settings in the editor. Asking first turns that failure into a single form.

Google returns a refresh token only for offline access on a consent screen. Without the two parameters a Gmail connector works for an hour, then needs signing in again. They are sent only to Google, since other servers may reject unknown parameters or re-prompt for consent on every sign-in.

Each Odoo database is its own server, as with Databricks, so the URL comes from the user's database address. The API key with the MCP scope is the default because Odoo's OAuth needs an admin to approve the client (or turn on registration) first. A client ID under Advanced settings still covers the OAuth route.

## What makes it stand out

- A catalog entry that needs the user's own OAuth app asks for it when added, rather than failing a sign-in and leaving the user to find the cause.
- Gmail stays signed in: the refresh token comes from Google's offline-access parameters, which a generic OAuth client leaves out.
- Odoo's form explains where its API key lives and that only admin-exposed tools appear (Server Actions, Available in MCP), the usual reason a fresh Odoo connector shows few tools.
- No new Rust command, and credential storage is unchanged: client secrets and keys go to the keyring through the existing editor path.
