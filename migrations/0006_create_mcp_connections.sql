-- Remote MCP servers a user has connected. One row per (user, server); the OAuth client
-- registration, encrypted tokens, and in-progress handshake state all live on the row.
CREATE TABLE mcp_connections (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  server_url TEXT NOT NULL,
  -- Prefix for this server's tools, e.g. "notion" gives "notion__search". Unique per user.
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'connected')),
  -- OAuth resource indicator (RFC 8707), from the server's protected resource metadata.
  resource TEXT,
  token_endpoint TEXT,
  client_id TEXT,
  -- Encrypted with SESSION_SECRET. Absent for public clients and servers without auth.
  client_secret TEXT,
  access_token TEXT,
  refresh_token TEXT,
  expires_at TEXT,
  -- Set while the user is on the server's consent page; cleared by the callback.
  oauth_state TEXT,
  pkce_verifier TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_email, server_url),
  UNIQUE (user_email, name)
);

CREATE UNIQUE INDEX mcp_connections_state_idx ON mcp_connections (oauth_state) WHERE oauth_state IS NOT NULL;
