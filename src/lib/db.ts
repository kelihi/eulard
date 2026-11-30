import pg from "pg";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { GOOGLE_ONLY, PENDING_INVITE } from "@/lib/sign-in-policy";

const { Pool } = pg;

let _pool: pg.Pool | null = null;

function getPool(): pg.Pool {
  if (!_pool) {
    // Cloud Run uses Cloud SQL Auth Proxy via Unix socket
    const instanceConnectionName = process.env.INSTANCE_CONNECTION_NAME;
    if (instanceConnectionName) {
      _pool = new Pool({
        host: `/cloudsql/${instanceConnectionName}`,
        database: process.env.DB_NAME || "eulard",
        user: process.env.DB_USER || "eulard-app",
        password: process.env.DB_PASSWORD || "",
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      });
    } else {
      _pool = new Pool({
        host: process.env.DB_HOST || "127.0.0.1",
        port: parseInt(process.env.DB_PORT || "5432", 10),
        database: process.env.DB_NAME || "eulard",
        user: process.env.DB_USER || "eulard-app",
        password: process.env.DB_PASSWORD || "",
        ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : undefined,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      });
    }
    _pool.on('error', (err) => {
      console.error('Unexpected database pool error:', err);
    });
  }
  return _pool;
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const pool = getPool();
  const result = await pool.query(text, params);
  return result.rows as T[];
}

export async function queryOne<T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

// --- Initialization ---

export async function initializeDatabase(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0");

  await query(`
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT 'New Folder',
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Ensure client_id column exists on pre-existing folders tables
  await query("ALTER TABLE folders ADD COLUMN IF NOT EXISTS client_id TEXT");

  await query(`
    CREATE TABLE IF NOT EXISTS diagrams (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Untitled Diagram',
      code TEXT NOT NULL DEFAULT 'flowchart TB\n    A[Start] --> B[End]',
      -- DEPRECATED: positions and style_overrides are now baked into \`code\` as %%@
      -- directives. Columns retained for one release as a safety net for older rows.
      positions TEXT,
      style_overrides TEXT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS diagram_shares (
      id TEXT PRIMARY KEY,
      diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
      shared_with_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'edit')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(diagram_id, shared_with_user_id)
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
      content TEXT NOT NULL DEFAULT '',
      tool_calls JSONB,
      tool_results JSONB,
      tokens_used INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_diagrams_user_id ON diagrams(user_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_folders_user_id ON folders(user_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_diagram_shares_diagram ON diagram_shares(diagram_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_diagram_shares_user ON diagram_shares(shared_with_user_id)");

  await query(`
    CREATE TABLE IF NOT EXISTS folder_shares (
      id TEXT PRIMARY KEY,
      folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      shared_with_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(folder_id, shared_with_user_id)
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_folder_shares_folder ON folder_shares(folder_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_folder_shares_user ON folder_shares(shared_with_user_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)");
  await query("CREATE INDEX IF NOT EXISTS idx_chat_sessions_diagram ON chat_sessions(diagram_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_chat_sessions_user ON chat_sessions(user_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated ON chat_sessions(updated_at DESC)");
  await query("CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_chat_messages_created ON chat_messages(session_id, created_at ASC)");

  await query(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Unnamed Key',
      key_hash TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      last_used_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash)");

  await query(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      send_mode TEXT NOT NULL DEFAULT 'cmd_enter' CHECK (send_mode IN ('cmd_enter', 'enter')),
      preferences JSONB NOT NULL DEFAULT '{}',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Migration: add preferences column to existing user_preferences tables
  await query("ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'");
  await query("ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS send_mode TEXT NOT NULL DEFAULT 'cmd_enter'");

  // Migration: add style_overrides column to existing diagrams tables
  await query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'diagrams' AND column_name = 'style_overrides'
      ) THEN
        ALTER TABLE diagrams ADD COLUMN style_overrides TEXT;
      END IF;
    END $$;
  `);

  // Migration: add org_shared column for organization-wide sharing
  await query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'diagrams' AND column_name = 'org_shared'
      ) THEN
        ALTER TABLE diagrams ADD COLUMN org_shared TEXT CHECK (org_shared IN ('view', 'edit'));
      END IF;
    END $$;
  `);

  // --- Diagram version history (persistent undo) ---
  await query(`
    CREATE TABLE IF NOT EXISTS diagram_versions (
      id SERIAL PRIMARY KEY,
      diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
      patch JSONB NOT NULL,
      inverse_patch JSONB NOT NULL,
      source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'ai', 'auto')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_diagram_versions_diagram ON diagram_versions(diagram_id)");
  await query("CREATE INDEX IF NOT EXISTS idx_diagram_versions_diagram_id ON diagram_versions(diagram_id, id ASC)");
  await ensureRecoverySchema();
}

// --- Users ---

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  session_version?: number;
  role: string;
  created_at: string;
  updated_at: string;
}

export async function getUserByEmail(email: string) {
  return queryOne<UserRow>(
    "SELECT * FROM users WHERE LOWER(email) = LOWER($1)",
    [email.toLowerCase().trim()]
  );
}

export async function getUserById(id: string) {
  return queryOne<UserRow>(
    "SELECT * FROM users WHERE id = $1",
    [id]
  );
}

export async function createUser(
  id: string,
  email: string,
  name: string,
  passwordHash: string,
  role: string = "user"
) {
  const normalizedEmail = email.toLowerCase().trim();
  await query(
    "INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5)",
    [id, normalizedEmail, name, passwordHash, role]
  );
  return getUserById(id);
}

export async function listUsers() {
  return query<UserRow>(
    "SELECT id, email, name, role, created_at, updated_at FROM users ORDER BY created_at ASC"
  );
}

export async function insertPendingRecipient(id: string, email: string) {
  const inserted = await queryOne(
    `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [id, email, email.split("@")[0], PENDING_INVITE]
  );
  return inserted !== null;
}

// Match the stored spelling for accounts created before email normalization.
const existingOrNormalizedEmail = "COALESCE((SELECT email FROM users WHERE LOWER(email) = $2), $2)";

// Existing credentials and OAuth-only accounts cannot be overwritten by provisioning.
export async function provisionPasswordUser(id: string, email: string, name: string, passwordHash: string) {
  return queryOne<Pick<UserRow, "id" | "email" | "name" | "role" | "created_at" | "updated_at">>(
    `INSERT INTO users (id, email, name, password_hash) VALUES ($1, ${existingOrNormalizedEmail}, $3, $4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name,
       password_hash = EXCLUDED.password_hash, updated_at = NOW()
     WHERE users.password_hash = $5
     RETURNING id, email, name, role, created_at, updated_at`,
    [id, email.toLowerCase().trim(), name, passwordHash, PENDING_INVITE]
  );
}

export async function recordGoogleSignIn(id: string, email: string, name: string) {
  await query(
    `INSERT INTO users (id, email, name, password_hash) VALUES ($1, ${existingOrNormalizedEmail}, $3, $4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name,
       password_hash = CASE WHEN users.password_hash = $5 THEN $4 ELSE users.password_hash END,
       updated_at = NOW()`,
    [id, email, name, GOOGLE_ONLY, PENDING_INVITE]
  );
}

export async function updateUser(
  id: string,
  data: { name?: string; role?: string; password_hash?: string }
) {
  const fields: string[] = [];
  const values: unknown[] = [];
  let paramIdx = 1;

  if (data.name !== undefined) {
    fields.push(`name = $${paramIdx++}`);
    values.push(data.name);
  }
  if (data.role !== undefined) {
    fields.push(`role = $${paramIdx++}`);
    values.push(data.role);
  }
  if (data.password_hash !== undefined) {
    fields.push(`password_hash = $${paramIdx++}`);
    values.push(data.password_hash);
  }

  if (fields.length === 0) return getUserById(id);

  fields.push("updated_at = NOW()");
  values.push(id);

  await query(
    `UPDATE users SET ${fields.join(", ")} WHERE id = $${paramIdx}`,
    values
  );
  return getUserById(id);
}

export async function deleteUser(id: string) {
  await query("DELETE FROM users WHERE id = $1", [id]);
}

// --- Folders ---

export async function getFolder(id: string, userId?: string) {
  if (userId) {
    return queryOne<{
      id: string;
      name: string;
      clientId: string | null;
      userId: string;
      createdAt: string;
      updatedAt: string;
    }>(
      'SELECT id, name, client_id AS "clientId", user_id AS "userId", created_at AS "createdAt", updated_at AS "updatedAt" FROM folders WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
  }
  return queryOne<{
    id: string;
    name: string;
    clientId: string | null;
    userId: string;
    createdAt: string;
    updatedAt: string;
  }>(
    'SELECT id, name, client_id AS "clientId", user_id AS "userId", created_at AS "createdAt", updated_at AS "updatedAt" FROM folders WHERE id = $1',
    [id]
  );
}

export async function listFolders(userId: string) {
  return query(
    'SELECT id, name, client_id AS "clientId", created_at AS "createdAt", updated_at AS "updatedAt" FROM folders WHERE user_id = $1 ORDER BY name ASC',
    [userId]
  );
}

export async function listSharedFolders(userId: string) {
  return query<{
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
    isShared: boolean;
    permission: string;
    ownerEmail: string;
  }>(
    `SELECT f.id, f.name, f.created_at AS "createdAt", f.updated_at AS "updatedAt",
            TRUE AS "isShared", fs.permission, u.email AS "ownerEmail"
     FROM folders f
     JOIN folder_shares fs ON fs.folder_id = f.id
     JOIN users u ON u.id = f.user_id
     WHERE fs.shared_with_user_id = $1
     ORDER BY f.name ASC`,
    [userId]
  );
}

export async function createFolder(id: string, name: string, userId: string, clientId?: string) {
  await query(
    "INSERT INTO folders (id, name, user_id, client_id) VALUES ($1, $2, $3, $4)",
    [id, name, userId, clientId ?? null]
  );
  return { id, name, clientId: clientId ?? null };
}

export async function updateFolder(id: string, data: { name?: string; clientId?: string | null }, userId: string) {
  const fields: string[] = [];
  const values: unknown[] = [];
  let paramIdx = 1;

  if (data.name !== undefined) {
    fields.push(`name = $${paramIdx++}`);
    values.push(data.name);
  }
  if (data.clientId !== undefined) {
    fields.push(`client_id = $${paramIdx++}`);
    values.push(data.clientId);
  }

  if (fields.length === 0) return;

  fields.push("updated_at = NOW()");
  values.push(id, userId);

  await query(
    `UPDATE folders SET ${fields.join(", ")} WHERE id = $${paramIdx++} AND user_id = $${paramIdx}`,
    values
  );
}

export async function deleteFolder(id: string, userId: string) {
  await query("DELETE FROM folders WHERE id = $1 AND user_id = $2", [id, userId]);
}

export async function transferFolderOwnership(folderId: string, ownerId: string, newOwnerId: string) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const recipient = await client.query<{ pending: boolean }>(
      "SELECT password_hash = $2 AS pending FROM users WHERE id = $1 FOR SHARE",
      [newOwnerId, PENDING_INVITE]
    );
    if (!recipient.rows.length || recipient.rows[0].pending) {
      await client.query("ROLLBACK");
      return recipient.rows.length ? "recipient-pending" : "recipient-missing";
    }
    const changed = await client.query(
      "UPDATE folders SET user_id = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2",
      [folderId, ownerId, newOwnerId]
    );
    if (changed.rowCount) {
      await client.query(
        "UPDATE diagrams SET user_id = $3 WHERE folder_id = $1 AND user_id = $2",
        [folderId, ownerId, newOwnerId]
      );
      await client.query("DELETE FROM folder_shares WHERE folder_id = $1 AND shared_with_user_id = $2", [folderId, newOwnerId]);
    }
    await client.query("COMMIT");
    return changed.rowCount === 1 ? "transferred" : "not-owner";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// --- Diagrams ---

export async function listDiagrams(userId: string, userEmail?: string, page?: { title: string; limit: number; offset: number }) {
  // Get allowed org domains to check for org-shared diagrams
  const orgDomains = (process.env.AUTH_GOOGLE_ALLOWED_DOMAINS || "").split(",").map(d => d.trim()).filter(Boolean);
  const emailDomain = userEmail?.split("@")[1]?.toLowerCase();
  const isOrgUser = emailDomain ? orgDomains.includes(emailDomain) : false;

  return query(
    `SELECT * FROM (SELECT d.id, d.title, d.folder_id AS "folderId", d.updated_at AS "updatedAt",
            FALSE AS "isShared", NULL AS "permission", NULL AS "ownerEmail", d.org_shared AS "orgShared"
     FROM diagrams d
     WHERE d.user_id = $1
     UNION ALL
     SELECT d.id, d.title, NULL AS "folderId", d.updated_at AS "updatedAt",
            TRUE AS "isShared", ds.permission, u.email AS "ownerEmail", d.org_shared AS "orgShared"
     FROM diagrams d
     JOIN diagram_shares ds ON ds.diagram_id = d.id
     JOIN users u ON u.id = d.user_id
     WHERE ds.shared_with_user_id = $1
     UNION ALL
     SELECT d.id, d.title, d.folder_id AS "folderId", d.updated_at AS "updatedAt",
            TRUE AS "isShared", fs.permission, u.email AS "ownerEmail", d.org_shared AS "orgShared"
     FROM diagrams d
     JOIN folder_shares fs ON fs.folder_id = d.folder_id
     JOIN users u ON u.id = d.user_id
     WHERE fs.shared_with_user_id = $1
       AND d.user_id != $1
       AND d.id NOT IN (SELECT diagram_id FROM diagram_shares WHERE shared_with_user_id = $1)
     ${isOrgUser ? `
     UNION ALL
     SELECT d.id, d.title, NULL AS "folderId", d.updated_at AS "updatedAt",
            TRUE AS "isShared", d.org_shared AS "permission", u.email AS "ownerEmail", d.org_shared AS "orgShared"
     FROM diagrams d
     JOIN users u ON u.id = d.user_id
     WHERE d.org_shared IS NOT NULL
       AND d.user_id != $1
       AND d.id NOT IN (SELECT diagram_id FROM diagram_shares WHERE shared_with_user_id = $1)
       AND d.id NOT IN (
         SELECT d2.id FROM diagrams d2
         JOIN folder_shares fs2 ON fs2.folder_id = d2.folder_id
         WHERE fs2.shared_with_user_id = $1
       )
     ` : ""}
     ) visible
     ${page ? "WHERE strpos(lower(title), lower($2)) > 0" : ""}
     ORDER BY "updatedAt" DESC, id
     ${page ? "LIMIT $3 OFFSET $4" : ""}`,
    page ? [userId, page.title, page.limit, page.offset] : [userId]
  );
}


interface DiagramRow {
  id: string;
  title: string;
  code: string;
  positions: string | null;
  styleOverrides: string | null;
  userId: string;
  folderId: string | null;
  orgShared: string | null;
  createdAt: string;
  updatedAt: string;
}

const diagramColumns = `id, title, code, positions, style_overrides AS "styleOverrides",
  user_id AS "userId", folder_id AS "folderId", org_shared AS "orgShared",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function documentContent({ title, code, positions, styleOverrides }: DiagramRow) {
  return { title, code, positions, styleOverrides };
}

function withRevision(row: DiagramRow) {
  const revision = createHash("sha256")
    .update(JSON.stringify([row.id, documentContent(row)]))
    .digest("hex");
  return { ...row, revision };
}

export async function getDiagram(id: string) {
  const row = await queryOne<DiagramRow>(`SELECT ${diagramColumns} FROM diagrams WHERE id = $1`, [id]);
  return row ? withRevision(row) : null;
}

export async function createDiagram(
  id: string,
  title: string,
  code: string,
  userId: string,
  folderId?: string
) {
  const inserted = await queryOne(
    `INSERT INTO diagrams (id, title, code, user_id, folder_id)
     SELECT $1, $2, $3, $4, $5 WHERE $5::text IS NULL OR EXISTS (
       SELECT 1 FROM folders WHERE id = $5 AND user_id = $4 FOR SHARE
     ) RETURNING id`,
    [id, title, code, userId, folderId ?? null]
  );
  return inserted ? getDiagram(id) : null;
}

type DiagramChanges = Partial<Pick<DiagramRow, "title" | "code" | "positions" | "styleOverrides" | "folderId" | "orgShared">>;
const changeColumns: Record<keyof DiagramChanges, string> = {
  title: "title", code: "code", positions: "positions", styleOverrides: "style_overrides",
  folderId: "folder_id", orgShared: "org_shared",
};

export async function updateDiagram(
  id: string,
  changes: DiagramChanges,
  user: { id: string; email: string },
  baseRevision?: string
) {
  await ensureRecoverySchema();
  return inTransaction(async client => {
    // Match the folder-then-diagram lock order of folder transfers.
    const destination = changes.folderId != null && await client.query(
      "SELECT 1 FROM folders WHERE id = $1 AND user_id = $2 FOR SHARE", [changes.folderId, user.id]
    );
    const { rows: [row] } = await client.query<DiagramRow>(
      `SELECT ${diagramColumns} FROM diagrams WHERE id = $1 FOR UPDATE`, [id]
    );
    const permission = row && await diagramPermission(row, user.id, user.email, client);
    if (!permission) return { status: 404, body: { error: "Not found" } };
    if (permission === "view") return { status: 403, body: { error: "View-only access" } };
    if (changes.orgShared !== undefined && permission !== "owner") {
      return { status: 403, body: { error: "Only the owner can change organization sharing" } };
    }

    if (changes.folderId !== undefined && permission !== "owner") {
      return { status: 403, body: { error: "Only the owner can move this diagram" } };
    }
    if (destination && !destination.rowCount) {
      return { status: 404, body: { error: "Diagram or destination folder unavailable" } };
    }

    const current = withRevision(row);
    if (baseRevision !== undefined && baseRevision !== current.revision) {
      return { status: 409, body: { error: "Diagram changed. Read it again before editing.", currentRevision: current.revision } };
    }

    const keys = (Object.keys(changeColumns) as (keyof DiagramChanges)[]).filter(
      key => changes[key] !== undefined && changes[key] !== row[key]
    );
    if (!keys.length) return { status: 200, body: current };

    const fields = keys.map((key, index) => `${changeColumns[key]} = $${index + 2}`);
    const result = await client.query<DiagramRow>(
      `UPDATE diagrams SET ${fields.join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING ${diagramColumns}`,
      [id, ...keys.map(key => changes[key])]
    );
    const updated = withRevision(result.rows[0]);
    if (updated.revision !== current.revision) {
      await client.query(
        "INSERT INTO diagram_recovery (diagram_id, owner_id, content) VALUES ($1, $2, $3)",
        [id, row.userId, documentContent(row)]
      );
      await client.query(
        `DELETE FROM diagram_recovery WHERE diagram_id = $1 AND id IN
          (SELECT id FROM diagram_recovery WHERE diagram_id = $1 ORDER BY id DESC OFFSET 20)`, [id]
      );
    }
    return { status: 200, body: updated };
  });
}

async function inTransaction<T>(operation: (client: pg.PoolClient) => Promise<T>) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function readDiagramRecovery(diagramId: string, ownerId: string, recoveryId: string | null) {
  await ensureRecoverySchema();
  // Check both current ownership and ownership when the content was captured.
  const columns = recoveryId ? "r.id, r.content" : 'r.id, r.created_at AS "createdAt"';
  return query(
    `SELECT ${columns} FROM diagram_recovery r JOIN diagrams d ON d.id = r.diagram_id
     WHERE d.id = $1 AND d.user_id = $2 AND r.owner_id = $2
     ${recoveryId ? "AND r.id = $3" : ""} ORDER BY r.id DESC LIMIT 20`,
    recoveryId ? [diagramId, ownerId, recoveryId] : [diagramId, ownerId]
  );
}

let recoverySchemaReady: Promise<void> | undefined;

function ensureRecoverySchema(): Promise<void> {
  // Finish DDL before any diagram row locks. Each instance checks once, and
  // the database serializes first-time creation across Cloud Run instances.
  recoverySchemaReady ??= inTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('eulard:diagram_recovery'))");
    const { rows: [row] } = await client.query("SELECT to_regclass('diagram_recovery') AS existing");
    if (!row.existing) {
      const ddl = await readFile(path.join(process.cwd(), "src/lib/schema/diagram-recovery.sql"), "utf8");
      await client.query(ddl);
    }
  }).catch(err => {
    recoverySchemaReady = undefined;
    throw err;
  });
  return recoverySchemaReady;
}

export async function deleteDiagram(id: string) {
  await query("DELETE FROM diagrams WHERE id = $1", [id]);
}

// --- Diagram access control ---

export async function canAccessDiagram(diagramId: string, userId: string, userEmail?: string) {
  const diagram = await getDiagram(diagramId);
  const permission = diagram && await diagramPermission(diagram, userId, userEmail, getPool());
  return { access: !!permission, permission, diagram: permission ? diagram : null };
}

async function diagramPermission(
  diagram: DiagramRow,
  userId: string,
  userEmail: string | undefined,
  db: Pick<pg.PoolClient, "query">
): Promise<"owner" | "edit" | "view" | null> {
  if (diagram.userId === userId) {
    return "owner";
  }

  const { rows: [share] } = await db.query<{ permission: "view" | "edit" }>(
    "SELECT permission FROM diagram_shares WHERE diagram_id = $1 AND shared_with_user_id = $2",
    [diagram.id, userId]
  );

  if (share) {
    return share.permission;
  }

  // Check folder-level sharing
  if (diagram.folderId) {
    const { rows: [folderShare] } = await db.query<{ permission: "view" }>(
      "SELECT permission FROM folder_shares WHERE folder_id = $1 AND shared_with_user_id = $2",
      [diagram.folderId, userId]
    );
    if (folderShare) {
      return folderShare.permission;
    }
  }

  // Check org-wide sharing
  if (diagram.orgShared && userEmail) {
    const orgDomains = (process.env.AUTH_GOOGLE_ALLOWED_DOMAINS || "").split(",").map(d => d.trim()).filter(Boolean);
    const emailDomain = userEmail.split("@")[1]?.toLowerCase();
    if (emailDomain && orgDomains.includes(emailDomain)) {
      return diagram.orgShared as "edit" | "view";
    }
  }

  return null;
}

// --- Sharing ---

export async function listDiagramShares(diagramId: string) {
  return query<{
    id: string;
    diagramId: string;
    sharedWithUserId: string;
    permission: string;
    email: string;
    name: string;
    createdAt: string;
  }>(
    'SELECT ds.id, ds.diagram_id AS "diagramId", ds.shared_with_user_id AS "sharedWithUserId", ds.permission, u.email, u.name, ds.created_at AS "createdAt" FROM diagram_shares ds JOIN users u ON u.id = ds.shared_with_user_id WHERE ds.diagram_id = $1 ORDER BY ds.created_at ASC',
    [diagramId]
  );
}

export async function shareDiagram(
  id: string,
  diagramId: string,
  ownerId: string,
  sharedWithUserId: string,
  permission: string
) {
  return queryOne(
    `INSERT INTO diagram_shares (id, diagram_id, shared_with_user_id, permission)
     SELECT $1, id, $3, $4 FROM diagrams WHERE id = $2 AND user_id = $5 FOR SHARE
     ON CONFLICT (diagram_id, shared_with_user_id)
     DO UPDATE SET permission = $4 RETURNING id`,
    [id, diagramId, sharedWithUserId, permission, ownerId]
  );
}

export async function removeDiagramShare(diagramId: string, sharedWithUserId: string) {
  await query(
    "DELETE FROM diagram_shares WHERE diagram_id = $1 AND shared_with_user_id = $2",
    [diagramId, sharedWithUserId]
  );
}

// --- Folder Sharing ---

export async function listFolderShares(folderId: string) {
  return query<{
    id: string;
    folderId: string;
    sharedWithUserId: string;
    permission: string;
    email: string;
    name: string;
    createdAt: string;
  }>(
    'SELECT fs.id, fs.folder_id AS "folderId", fs.shared_with_user_id AS "sharedWithUserId", fs.permission, u.email, u.name, fs.created_at AS "createdAt" FROM folder_shares fs JOIN users u ON u.id = fs.shared_with_user_id WHERE fs.folder_id = $1 ORDER BY fs.created_at ASC',
    [folderId]
  );
}

export async function shareFolder(
  id: string,
  folderId: string,
  ownerId: string,
  sharedWithUserId: string,
  permission: string
) {
  return queryOne(
    `INSERT INTO folder_shares (id, folder_id, shared_with_user_id, permission)
     SELECT $1, id, $3, $4 FROM folders WHERE id = $2 AND user_id = $5 FOR SHARE
     ON CONFLICT (folder_id, shared_with_user_id)
     DO UPDATE SET permission = $4 RETURNING id`,
    [id, folderId, sharedWithUserId, permission, ownerId]
  );
}

export async function removeFolderShare(folderId: string, sharedWithUserId: string) {
  await query(
    "DELETE FROM folder_shares WHERE folder_id = $1 AND shared_with_user_id = $2",
    [folderId, sharedWithUserId]
  );
}

// --- Chat Sessions ---

export interface ChatSessionRow {
  id: string;
  diagramId: string;
  userId: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRow {
  id: string;
  sessionId: string;
  role: string;
  content: string;
  toolCalls: unknown | null;
  toolResults: unknown | null;
  tokensUsed: number | null;
  createdAt: string;
}

export async function listChatSessions(diagramId: string, userId: string) {
  return query<ChatSessionRow>(
    `SELECT id, diagram_id AS "diagramId", user_id AS "userId", title,
            created_at AS "createdAt", updated_at AS "updatedAt"
     FROM chat_sessions
     WHERE diagram_id = $1 AND user_id = $2
     ORDER BY updated_at DESC`,
    [diagramId, userId]
  );
}

export async function getChatSession(id: string) {
  return queryOne<ChatSessionRow>(
    `SELECT id, diagram_id AS "diagramId", user_id AS "userId", title,
            created_at AS "createdAt", updated_at AS "updatedAt"
     FROM chat_sessions WHERE id = $1`,
    [id]
  );
}

export async function createChatSession(
  id: string,
  diagramId: string,
  userId: string,
  title?: string
) {
  await query(
    "INSERT INTO chat_sessions (id, diagram_id, user_id, title) VALUES ($1, $2, $3, $4)",
    [id, diagramId, userId, title ?? null]
  );
  return getChatSession(id);
}

export async function updateChatSessionTitle(id: string, title: string) {
  await query(
    "UPDATE chat_sessions SET title = $1, updated_at = NOW() WHERE id = $2",
    [title, id]
  );
}

export async function touchChatSession(id: string) {
  await query(
    "UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1",
    [id]
  );
}

export async function deleteChatSession(id: string) {
  await query("DELETE FROM chat_sessions WHERE id = $1", [id]);
}

export async function listChatMessages(sessionId: string) {
  return query<ChatMessageRow>(
    `SELECT id, session_id AS "sessionId", role, content,
            tool_calls AS "toolCalls", tool_results AS "toolResults",
            tokens_used AS "tokensUsed", created_at AS "createdAt"
     FROM chat_messages
     WHERE session_id = $1
     ORDER BY created_at ASC`,
    [sessionId]
  );
}

export async function createChatMessage(
  id: string,
  sessionId: string,
  role: string,
  content: string,
  extra?: { toolCalls?: unknown; toolResults?: unknown; tokensUsed?: number }
) {
  await query(
    `INSERT INTO chat_messages (id, session_id, role, content, tool_calls, tool_results, tokens_used)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      sessionId,
      role,
      content,
      extra?.toolCalls ? JSON.stringify(extra.toolCalls) : null,
      extra?.toolResults ? JSON.stringify(extra.toolResults) : null,
      extra?.tokensUsed ?? null,
    ]
  );
}

// --- App Settings ---

export interface AppSettingRow {
  key: string;
  value: string;
  updated_at: string;
  updated_by: string | null;
}

export async function getSetting(key: string): Promise<string | null> {
  const row = await queryOne<AppSettingRow>(
    "SELECT value FROM app_settings WHERE key = $1",
    [key]
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string, updatedBy: string): Promise<void> {
  await query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (key)
     DO UPDATE SET value = $2, updated_by = $3, updated_at = NOW()`,
    [key, value, updatedBy]
  );
}

export async function deleteSetting(key: string): Promise<void> {
  await query("DELETE FROM app_settings WHERE key = $1", [key]);
}

export async function listSettings(): Promise<AppSettingRow[]> {
  return query<AppSettingRow>(
    "SELECT key, value, updated_at, updated_by FROM app_settings ORDER BY key ASC"
  );
}

// --- API Keys ---

export interface ApiKeyRow {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export async function createApiKey(
  id: string,
  userId: string,
  sessionVersion: number,
  name: string,
  keyHash: string,
  keyPrefix: string,
  expiresAt?: string | null
) {
  // Serialize issuance against targeted guest recovery. The JSON field lookup also
  // accepts older databases until the idempotent initialization has added the column.
  return queryOne(
    `INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, expires_at)
     SELECT $1, id, $3, $4, $5, $6 FROM users u WHERE id = $2
     AND COALESCE((to_jsonb(u)->>'session_version')::int, 0) = $7 FOR SHARE RETURNING id`,
    [id, userId, name, keyHash, keyPrefix, expiresAt ?? null, sessionVersion]
  );
}

export async function listApiKeys(userId: string) {
  return query<ApiKeyRow>(
    `SELECT id, user_id AS "userId", name, key_prefix AS "keyPrefix",
            last_used_at AS "lastUsedAt", expires_at AS "expiresAt",
            revoked_at AS "revokedAt", created_at AS "createdAt"
     FROM api_keys WHERE user_id = $1
     ORDER BY created_at DESC`,
    [userId]
  );
}

export async function getApiKeyByHash(keyHash: string) {
  return queryOne<{
    id: string;
    keyId: string;
    email: string;
    name: string;
    role: string;
    sessionVersion: number;
  }>(
    `SELECT k.id AS "keyId", u.id, u.name, u.email, u.role,
            COALESCE((to_jsonb(u)->>'session_version')::int, 0) AS "sessionVersion"
     FROM api_keys k JOIN users u ON u.id = k.user_id
     WHERE key_hash = $1
       AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > NOW())`,
    [keyHash]
  );
}

export async function revokeApiKey(id: string, userId: string) {
  await query(
    "UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND user_id = $2",
    [id, userId]
  );
}

export async function touchApiKeyLastUsed(id: string) {
  await query("UPDATE api_keys SET last_used_at = NOW() WHERE id = $1", [id]);
}

// --- User Preferences ---

export interface UserPreferencesRow {
  user_id: string;
  preferences: Record<string, unknown>;
  updated_at: string;
}

export async function getUserPreferences(userId: string): Promise<Record<string, unknown>> {
  const row = await queryOne<UserPreferencesRow>(
    "SELECT preferences FROM user_preferences WHERE user_id = $1",
    [userId]
  );
  return (row?.preferences as Record<string, unknown>) ?? {};
}

export async function setUserPreferences(
  userId: string,
  preferences: Record<string, unknown>
): Promise<Record<string, unknown>> {
  await query(
    `INSERT INTO user_preferences (user_id, preferences, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET preferences = user_preferences.preferences || $2, updated_at = NOW()`,
    [userId, JSON.stringify(preferences)]
  );
  return getUserPreferences(userId);
}

export interface UserPreferenceRow {
  user_id: string;
  send_mode: string;
  updated_at: string;
}

export async function getUserPreference(userId: string): Promise<UserPreferenceRow | null> {
  return queryOne<UserPreferenceRow>(
    "SELECT user_id, send_mode, updated_at FROM user_preferences WHERE user_id = $1",
    [userId]
  );
}

export async function setUserPreference(
  userId: string,
  data: { sendMode?: string }
): Promise<void> {
  if (data.sendMode !== undefined) {
    await query(
      `INSERT INTO user_preferences (user_id, send_mode, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id)
       DO UPDATE SET send_mode = $2, updated_at = NOW()`,
      [userId, data.sendMode]
    );
  }
}


// --- Diagram Versions (persistent undo history) ---

export interface DiagramVersionRow {
  id: number;
  diagram_id: string;
  patch: unknown;
  inverse_patch: unknown;
  source: string;
  created_at: string;
}

const MAX_VERSIONS_PER_DIAGRAM = 100;

export async function createDiagramVersion(
  diagramId: string,
  patch: unknown,
  inversePatch: unknown,
  source: string = "user"
): Promise<void> {
  await query(
    "INSERT INTO diagram_versions (diagram_id, patch, inverse_patch, source) VALUES ($1, $2, $3, $4)",
    [diagramId, JSON.stringify(patch), JSON.stringify(inversePatch), source]
  );
  // Prune old versions beyond the limit
  await query(
    `DELETE FROM diagram_versions WHERE diagram_id = $1 AND id NOT IN (
      SELECT id FROM diagram_versions WHERE diagram_id = $1 ORDER BY id DESC LIMIT $2
    )`,
    [diagramId, MAX_VERSIONS_PER_DIAGRAM]
  );
}

export async function listDiagramVersions(
  diagramId: string
): Promise<DiagramVersionRow[]> {
  return query<DiagramVersionRow>(
    'SELECT id, diagram_id, patch, inverse_patch, source, created_at FROM diagram_versions WHERE diagram_id = $1 ORDER BY id ASC',
    [diagramId]
  );
}

export async function clearDiagramVersions(diagramId: string): Promise<void> {
  await query("DELETE FROM diagram_versions WHERE diagram_id = $1", [diagramId]);
}

export default getPool;
