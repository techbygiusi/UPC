// 1.5.45: node:sqlite by default, the sqlite3 package only with PORTAL_DB_DRIVER=sqlite3 (see sqliteDriver.js).
const { openDatabase } = require('./sqliteDriver');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../data/hosting.db');

// Ensure data directory exists
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let db = null;

/**
 * Get or create database connection
 */
function getDatabase() {
  if (!db) {
    db = openDatabase(DB_PATH, (err) => {
      if (err) {
        console.error('Error opening database:', err);
      } else {
        console.log('Database connection established');
      }
    });
    
    // Keep SQLite responsive under concurrent API/monitoring traffic. WAL lets
    // readers continue while a writer commits; busy_timeout avoids transient
    // "database is locked" failures during short write bursts.
    db.configure('busyTimeout', 5000);
    db.serialize(() => {
      db.run('PRAGMA foreign_keys = ON');
      db.run('PRAGMA journal_mode = WAL');
      db.run('PRAGMA synchronous = NORMAL');
    });
  }
  return db;
}

/**
 * Allow administrator-created resources to be assigned to either one user or
 * one customer group. Older databases created resources.user_id as NOT NULL,
 * so rebuild that table once while preserving all rows and IDs.
 */
function migrateResourceUserAssignment(database, callback) {
  database.get(`SELECT "notnull" AS is_not_null FROM pragma_table_info('resources') WHERE name = 'user_id'`, (schemaError, row) => {
    if (schemaError) return callback(schemaError);
    if (!row || Number(row.is_not_null) !== 1) return callback();

    database.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN TRANSACTION;
      CREATE TABLE resources_assignment_migration (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        container_id TEXT NOT NULL,
        cluster_id INTEGER NOT NULL,
        user_id INTEGER,
        web_url TEXT,
        public_url TEXT,
        admin_url TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        manual_public_url TEXT,
        manual_ip TEXT,
        ssh_port INTEGER DEFAULT 22,
        resource_type TEXT,
        group_id INTEGER,
        billable INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        FOREIGN KEY (group_id) REFERENCES customer_groups(id) ON DELETE SET NULL
      );
      INSERT INTO resources_assignment_migration (
        id, name, container_id, cluster_id, user_id, web_url, public_url,
        admin_url, created_at, updated_at, manual_public_url, manual_ip,
        ssh_port, resource_type, group_id, billable
      )
      SELECT
        id, name, container_id, cluster_id, user_id, web_url, public_url,
        admin_url, created_at, updated_at, manual_public_url, manual_ip,
        ssh_port, resource_type, group_id, COALESCE(billable, 0)
      FROM resources;
      DROP TABLE resources;
      ALTER TABLE resources_assignment_migration RENAME TO resources;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `, (migrationError) => {
      if (migrationError) {
        database.exec('ROLLBACK; PRAGMA foreign_keys = ON;', () => callback(migrationError));
        return;
      }
      callback();
    });
  });
}



/**
 * Track the moment a user first receives access to a resource. This prevents
 * newly assigned users from reading older task logs. Existing direct grants
 * are seeded conservatively from the later resource timestamp; existing group
 * grants start at the migration time because historic membership dates were
 * not stored previously.
 */
function ensureResourceAccessGrants(database, callback) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS resource_access_grants (
      resource_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'direct' CHECK(source IN ('direct','group')),
      assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (resource_id, user_id),
      FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_resource_access_grants_user
      ON resource_access_grants(user_id, resource_id);

    INSERT OR IGNORE INTO resource_access_grants (resource_id, user_id, source, assigned_at)
    SELECT
      r.id,
      r.user_id,
      'direct',
      CASE
        WHEN COALESCE(r.updated_at, r.created_at) > r.created_at THEN COALESCE(r.updated_at, r.created_at)
        ELSE r.created_at
      END
    FROM resources r
    WHERE r.user_id IS NOT NULL;

    INSERT OR IGNORE INTO resource_access_grants (resource_id, user_id, source, assigned_at)
    SELECT r.id, ug.user_id, 'group', CURRENT_TIMESTAMP
    FROM resources r
    JOIN user_groups ug ON ug.group_id = r.group_id
    WHERE r.group_id IS NOT NULL;
  `, callback);
}

/**
 * Add profile-picture fields to existing user tables. SQLite can add nullable
 * columns in place, so this migration is intentionally small and preserves all
 * existing accounts unchanged.
 */
function migrateUserAvatarColumns(database, callback) {
  database.all(`PRAGMA table_info('users')`, (schemaError, columns) => {
    if (schemaError) return callback(schemaError);
    const existing = new Set((columns || []).map(column => column.name));
    const statements = [];
    if (!existing.has('avatar_mime')) statements.push('ALTER TABLE users ADD COLUMN avatar_mime TEXT');
    if (!existing.has('avatar_data')) statements.push('ALTER TABLE users ADD COLUMN avatar_data TEXT');
    if (!existing.has('avatar_updated_at')) statements.push('ALTER TABLE users ADD COLUMN avatar_updated_at DATETIME');
    if (!existing.has('preferred_theme')) statements.push("ALTER TABLE users ADD COLUMN preferred_theme TEXT DEFAULT 'light'");
    // Layout of the user's Services page: 'tiles' (default) or 'table'.
    if (!existing.has('services_view')) statements.push("ALTER TABLE users ADD COLUMN services_view TEXT DEFAULT 'tiles'");
    // 1.4.2: layout of the sectioned (admin) menu: 'list' | 'collapsible' | 'tabs'.
    if (!existing.has('nav_style')) statements.push("ALTER TABLE users ADD COLUMN nav_style TEXT DEFAULT 'list'");
    // 1.5.49: motion of the interface: 'glitch' (glitch effects, default) or 'soft' (soft fades).
    if (!existing.has('motion_style')) statements.push("ALTER TABLE users ADD COLUMN motion_style TEXT DEFAULT 'glitch'");
    // 1.5.127: own theme of the account (JSON with colours, fonts and shapes; preferred_theme = 'custom')
    if (!existing.has('custom_theme')) statements.push('ALTER TABLE users ADD COLUMN custom_theme TEXT');
    // 1.5.69: optional features per account (off until the account turns them on in its settings)
    const ipamColumnNew = !existing.has('ipam_enabled');
    if (ipamColumnNew) statements.push('ALTER TABLE users ADD COLUMN ipam_enabled INTEGER NOT NULL DEFAULT 0');
    if (!existing.has('racks_enabled')) statements.push('ALTER TABLE users ADD COLUMN racks_enabled INTEGER NOT NULL DEFAULT 0');
    // 1.5.149: actions in the portal search (Ctrl K), on until the account turns them off
    if (!existing.has('search_actions')) statements.push('ALTER TABLE users ADD COLUMN search_actions INTEGER NOT NULL DEFAULT 1');
    // 1.5.157: own keyboard shortcuts of the account (JSON {id: combo}; missing id = default, '' = off)
    if (!existing.has('shortcuts')) statements.push('ALTER TABLE users ADD COLUMN shortcuts TEXT');
    // 1.5.156: setup tour after sign-in; 1 once the account picked "Don't show again"
    if (!existing.has('onboarding_hidden')) statements.push('ALTER TABLE users ADD COLUMN onboarding_hidden INTEGER NOT NULL DEFAULT 0');
    // 1.5.140: columns of databases that come from an editions installation (own themes, theme effects, theme of the
    // admin session). The core does not use them yet; they exist so such data is kept and stays readable.
    if (!existing.has('custom_themes')) statements.push('ALTER TABLE users ADD COLUMN custom_themes TEXT');
    if (!existing.has('theme_effects')) statements.push('ALTER TABLE users ADD COLUMN theme_effects INTEGER DEFAULT 1');
    if (!existing.has('admin_session_theme')) statements.push('ALTER TABLE users ADD COLUMN admin_session_theme TEXT');
    // 1.5.152: 1 = the account picked its own theme, 0 = it follows the default of the administrator, NULL = unknown
    if (!existing.has('theme_own')) statements.push('ALTER TABLE users ADD COLUMN theme_own INTEGER');
    if (!statements.length) return callback();
    database.exec(statements.join(';') + ';', (error) => {
      if (error || !ipamColumnNew) return callback(error);
      // accounts that already keep IP addresses (1.5.67/1.5.68) keep the feature switched on
      return database.run('UPDATE users SET ipam_enabled = 1 WHERE id IN (SELECT DISTINCT user_id FROM ipam_entries)', () => callback());
    });
  });
}

/**
 * 1.3.69: the Wiki and the user agent (Buddy chat) were removed. Drop their tables
 * and settings so no orphaned data stays behind. Idempotent.
 */
function dropRemovedFeatureTables(database, callback) {
  database.exec(`
    DROP TABLE IF EXISTS user_agent_port_checks;
    DROP TABLE IF EXISTS user_agent_update_queue;
    DROP TABLE IF EXISTS user_agent_job_followups;
    DROP TABLE IF EXISTS user_agent_goal_grants;
    DROP TABLE IF EXISTS user_agent_install_tasks;
    DROP TABLE IF EXISTS user_agent_live_output;
    DROP TABLE IF EXISTS user_agent_actions;
    DROP TABLE IF EXISTS user_agent_resource_selections;
    DROP TABLE IF EXISTS user_agent_template_selections;
    DROP TABLE IF EXISTS user_agent_choices;
    DROP TABLE IF EXISTS user_agent_messages;
    DROP TABLE IF EXISTS user_agent_conversations;
    DROP TABLE IF EXISTS user_agent_settings;
    DROP TABLE IF EXISTS wiki_images;
    DROP TABLE IF EXISTS wiki_article_translations;
    DROP TABLE IF EXISTS wiki_articles;
    DROP TABLE IF EXISTS wiki_folder_translations;
    DROP TABLE IF EXISTS wiki_folders;
    DELETE FROM settings WHERE key LIKE 'wiki%' OR key LIKE 'user_agent%' OR key LIKE 'userAgent%';
  `, callback);
}

/**
 * Index the columns used by the portal's hottest joins and ownership lookups.
 * CREATE INDEX IF NOT EXISTS is safe for both fresh and existing databases.
 */

function ensureResourceShares(database, callback) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS resource_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL,
      owner_user_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'viewer'
        CHECK(role IN ('viewer','operator','console','manager','full')),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(resource_id, user_id),
      FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_resource_shares_user_resource
      ON resource_shares(user_id, resource_id);
    CREATE INDEX IF NOT EXISTS idx_resource_shares_resource
      ON resource_shares(resource_id, user_id);
  `, callback);
}

function ensurePerformanceIndexes(database, callback) {
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_resources_cluster_container
      ON resources(cluster_id, container_id);
    CREATE INDEX IF NOT EXISTS idx_resources_user
      ON resources(user_id) WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_resources_group
      ON resources(group_id) WHERE group_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_user_groups_group_user
      ON user_groups(group_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_resource_credentials_resource
      ON resource_credentials(resource_id, id);
    CREATE INDEX IF NOT EXISTS idx_admin_credentials_user
      ON admin_credentials(user_id) WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_provisioned_machines_cluster_vmid
      ON provisioned_machines(cluster_id, vmid);
    CREATE INDEX IF NOT EXISTS idx_audit_log_created
      ON audit_log(created_at DESC);
  `, callback);
}

/**
 * Initialize database with all required tables
 */
async function initDatabase() {
  return new Promise((resolve, reject) => {
    const database = getDatabase();

    database.serialize(() => {
      // Users table
      database.run(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT DEFAULT 'user' CHECK(role IN ('admin', 'user')),
          preferred_language TEXT DEFAULT 'en',
          preferred_theme TEXT DEFAULT 'light',
          avatar_mime TEXT,
          avatar_data TEXT,
          avatar_updated_at DATETIME,
          notify_resource_down INTEGER DEFAULT 0,
          notify_resource_recovered INTEGER DEFAULT 0,
          notify_maintenance INTEGER DEFAULT 1,
          notify_cluster_down INTEGER DEFAULT 0,
          notify_node_down INTEGER DEFAULT 0,
          notify_pangolin_down INTEGER DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Customer Groups table
      database.run(`
        CREATE TABLE IF NOT EXISTS customer_groups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT UNIQUE NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // User to Group mapping
      database.run(`
        CREATE TABLE IF NOT EXISTS user_groups (
          user_id INTEGER NOT NULL,
          group_id INTEGER NOT NULL,
          PRIMARY KEY (user_id, group_id),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (group_id) REFERENCES customer_groups(id) ON DELETE CASCADE
        )
      `);

      // Proxmox Clusters
      database.run(`
        CREATE TABLE IF NOT EXISTS proxmox_clusters (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT UNIQUE NOT NULL,
          url TEXT NOT NULL,
          api_token TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Container Assignments
      database.run(`
        CREATE TABLE IF NOT EXISTS container_assignments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          container_id TEXT NOT NULL,
          cluster_id INTEGER NOT NULL,
          assigned_to_type TEXT NOT NULL CHECK(assigned_to_type IN ('group', 'user')),
          assigned_to_id INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE
        )
      `);



      // Managed resources shown in the portal
      database.run(`
        CREATE TABLE IF NOT EXISTS resources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT,
          container_id TEXT NOT NULL,
          cluster_id INTEGER NOT NULL,
          user_id INTEGER,
          web_url TEXT,
          public_url TEXT,
          admin_url TEXT,
          billable INTEGER NOT NULL DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
        )
      `);

      database.run(`ALTER TABLE resources ADD COLUMN public_url TEXT`, () => {});
      database.run(`ALTER TABLE resources ADD COLUMN admin_url TEXT`, () => {});
      // v3.1.61: user-managed fallback website link when Pangolin publishing is unavailable.
      database.run(`ALTER TABLE resources ADD COLUMN manual_public_url TEXT`, () => {});
      // v3.1.62: manually configured service IP and SSH port for guests whose
      // address cannot be discovered through the Proxmox guest agent.
      database.run(`ALTER TABLE resources ADD COLUMN manual_ip TEXT`, () => {});
      database.run(`ALTER TABLE resources ADD COLUMN ssh_port INTEGER DEFAULT 22`, () => {});
      // v3.1.63: remember the Proxmox resource type so manual IP eligibility
      // remains restricted to administrator-assigned QEMU VMs.
      database.run(`ALTER TABLE resources ADD COLUMN resource_type TEXT`, () => {});
      // 1.5.4: file manager for servers. NULL = default (Self-service on, admin-assigned off).
      database.run(`ALTER TABLE resources ADD COLUMN file_manager_enabled INTEGER`, () => {});
      database.run(`ALTER TABLE resources ADD COLUMN file_manager_path TEXT`, () => {});

      // v2.0: shared access via groups (owner stays user_id, group_id grants shared access)
      database.run(`ALTER TABLE resources ADD COLUMN group_id INTEGER REFERENCES customer_groups(id) ON DELETE SET NULL`, () => {});
      // v3.3: administrator-assigned services can optionally participate in internal billing.
      // Self-service machines are always billable independent of this flag.
      database.run(`ALTER TABLE resources ADD COLUMN billable INTEGER NOT NULL DEFAULT 0`, () => {});
      // 1.3.107: operating system read over SSH for VMs without guest agent (service logos).
      database.run(`ALTER TABLE resources ADD COLUMN detected_os TEXT`, () => {});
      database.run(`ALTER TABLE resources ADD COLUMN detected_os_checked_at DATETIME`, () => {});
      // 1.5.120: own icon per server ("builtin:<key>" or the text of an uploaded SVG).
      database.run(`ALTER TABLE resources ADD COLUMN custom_icon TEXT`, () => {});
      // 1.5.130: set when the VMID of an app server was reused by another guest ("Share with friends");
      // the entry is hidden from users until the administrator decides (appLinkGuardService).
      database.run(`ALTER TABLE resources ADD COLUMN stale_vmid_at DATETIME`, () => {});

      // v2.0: provisioning configuration per cluster
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allow_provisioning INTEGER DEFAULT 0`, () => {});
      // v3.1.43: Pangolin publishing can be controlled independently per cluster.
      // Existing clusters stay enabled during migration.
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allow_publishing INTEGER DEFAULT 1`, () => {});
      // v248: per-cluster user backup/snapshot feature gate. Existing clusters remain disabled.
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allow_backups INTEGER DEFAULT 0`, () => {});
      // 1.5.140: switch "Node updates" per cluster (default on): off = the nodes of this cluster are not listed,
      // checked, mailed or patched on the Updates page. Servers on these nodes are not affected.
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allow_node_patch INTEGER DEFAULT 1`, () => {});
      // v3.1: optional geo location for cluster dashboard map
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN location_label TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN location_lat REAL`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN location_lon REAL`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN vmid_min INTEGER`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN vmid_max INTEGER`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN ip_start TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN ip_end TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN ip_prefix INTEGER DEFAULT 24`, () => {});
      // 1.4.38: optional remote desktop gateway (guacd at the cluster's site).
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN rdp_gateway_host TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN rdp_gateway_port INTEGER DEFAULT 4822`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN rdp_gateway_tls INTEGER DEFAULT 1`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN rdp_gateway_fingerprint TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN gateway TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN bridge TEXT DEFAULT 'vmbr0'`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN storage TEXT DEFAULT 'local'`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN template_storage TEXT DEFAULT 'local'`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN max_cores INTEGER DEFAULT 2`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN max_memory_mb INTEGER DEFAULT 2048`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN max_disk_gb INTEGER DEFAULT 20`, () => {});
      // v2.1: which resource types may be self-service provisioned: 'ct', 'vm', or 'both'
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allow_types TEXT DEFAULT 'ct'`, () => {});
      // v2.1: ISO storage for VM provisioning
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN iso_storage TEXT DEFAULT 'local'`, () => {});
      // v2.3: admin-selected templates/ISOs users may choose from (JSON arrays of volids)
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allowed_templates TEXT`, () => {});
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN allowed_isos TEXT`, () => {});
      // v2.1: default root password stored (encrypted) for newly provisioned machines
      database.run(`ALTER TABLE proxmox_clusters ADD COLUMN default_password_encrypted TEXT`, () => {});

      // v248: detailed backup policy is separated from the cluster toggle.
      database.run(`
        CREATE TABLE IF NOT EXISTS backup_cluster_settings (
          cluster_id INTEGER PRIMARY KEY,
          backup_storage TEXT,
          max_backups INTEGER NOT NULL DEFAULT 3,
          max_snapshots INTEGER NOT NULL DEFAULT 3,
          backup_retention_days INTEGER NOT NULL DEFAULT 30,
          snapshot_retention_days INTEGER NOT NULL DEFAULT 14,
          allowed_schedules TEXT NOT NULL DEFAULT '["daily","weekly"]',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE
        )
      `);
      // 1.5.140: display name of the backup storage (kept from editions installations, not shown yet)
      database.run(`ALTER TABLE backup_cluster_settings ADD COLUMN backup_storage_label TEXT`, () => {});
      database.run(`
        CREATE TABLE IF NOT EXISTS backup_schedules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          resource_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          schedule_type TEXT NOT NULL DEFAULT 'daily' CHECK(schedule_type IN ('daily','weekly','monthly')),
          hour INTEGER NOT NULL DEFAULT 3,
          minute INTEGER NOT NULL DEFAULT 0,
          weekday INTEGER,
          monthday INTEGER,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_run_at DATETIME,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(resource_id, user_id),
          FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      database.run(`CREATE INDEX IF NOT EXISTS idx_backup_schedules_due ON backup_schedules(enabled, hour, minute)`, () => {});

      database.run(`
        CREATE TABLE IF NOT EXISTS pangolin_cluster_settings (
          cluster_id INTEGER PRIMARY KEY,
          enabled INTEGER DEFAULT 0,
          api_url TEXT,
          api_key TEXT,
          org_id TEXT,
          site_id TEXT,
          domain_id TEXT,
          base_domain TEXT,
          http_enabled INTEGER DEFAULT 1,
          tcp_enabled INTEGER DEFAULT 1,
          udp_enabled INTEGER DEFAULT 1,
          allowed_http_ports TEXT,
          allowed_tcp_ports TEXT,
          allowed_udp_ports TEXT,
          default_target_method TEXT DEFAULT 'http',
          reserved_subdomains TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE
        )
      `);

      // v2.1: admin-managed credential vault (cluster default logins + free entries)
      database.run(`
        CREATE TABLE IF NOT EXISTS admin_credentials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          label TEXT NOT NULL,
          username TEXT,
          secret_encrypted TEXT,
          url TEXT,
          notes TEXT,
          cluster_id INTEGER,
          user_id INTEGER,
          created_by INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);

      // v2.0: encrypted credentials attached to resources
      database.run(`
        CREATE TABLE IF NOT EXISTS resource_credentials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          resource_id INTEGER NOT NULL,
          label TEXT NOT NULL,
          username TEXT,
          secret_encrypted TEXT,
          url TEXT,
          notes TEXT,
          created_by INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
        )
      `);

      // v2.2: track whether a resource credential was added by admin or user
      database.run(`ALTER TABLE resource_credentials ADD COLUMN created_by_role TEXT DEFAULT 'user'`, () => {});
      // v2.6: shared credential slot for the management/admin page of a resource
      database.run(`ALTER TABLE resource_credentials ADD COLUMN purpose TEXT DEFAULT 'general'`, () => {});
      database.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_resource_management_credential ON resource_credentials(resource_id, purpose) WHERE purpose = 'management'`, () => {});
      // v3.1.101: one explicit credential can be selected for the SSH console.
      // Existing installations keep their current automatic fallback until a
      // credential is selected in the portal.
      database.run(`ALTER TABLE resource_credentials ADD COLUMN is_ssh_console INTEGER DEFAULT 0`, () => {});
      // 1.4.41: credential used for the remote desktop (RDP) login.
      database.run(`ALTER TABLE resource_credentials ADD COLUMN is_rdp INTEGER DEFAULT 0`, () => {});
      database.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_resource_ssh_console_credential ON resource_credentials(resource_id) WHERE is_ssh_console = 1`, () => {});

      // v2.0: audit log
      // 1.5.47: billing was removed. The table billing_usage_samples is no longer created or written;
      // existing data stays in the database so that a rollback to 1.5.46 still finds it.

      database.run(`
        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          user_email TEXT,
          action TEXT NOT NULL,
          target TEXT,
          details TEXT,
          ip TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // v2.0: IPs allocated via self-service provisioning
      database.run(`
        CREATE TABLE IF NOT EXISTS provisioned_machines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cluster_id INTEGER NOT NULL,
          vmid INTEGER NOT NULL,
          ip TEXT,
          hostname TEXT,
          source_template TEXT,
          user_id INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE
        )
      `);
      // v3.1.55: remember the exact LXC template used by self-service provisioning
      database.run(`ALTER TABLE provisioned_machines ADD COLUMN source_template TEXT`, () => {});

      // v3.1.71: administrator-managed template catalog per Proxmox cluster.
      database.run(`
        CREATE TABLE IF NOT EXISTS template_profiles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cluster_id INTEGER NOT NULL,
          volid TEXT NOT NULL,
          storage TEXT,
          display_name TEXT NOT NULL,
          os_family TEXT,
          os_version TEXT,
          profile_type TEXT NOT NULL DEFAULT 'base' CHECK(profile_type IN ('base', 'docker', 'nginx', 'custom')),
          description TEXT,
          tags TEXT,
          enabled INTEGER NOT NULL DEFAULT 0,
          present INTEGER NOT NULL DEFAULT 1,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(cluster_id, volid),
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE
        )
      `);
      database.run(`CREATE INDEX IF NOT EXISTS idx_template_profiles_cluster ON template_profiles(cluster_id, enabled, present)`, () => {});
      // v3.1.73: distinguish normal CT archives from prepared Proxmox LXC templates.
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_type TEXT NOT NULL DEFAULT 'archive'`, () => {});
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_node TEXT`, () => {});
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_vmid INTEGER`, () => {});
      database.run(`ALTER TABLE template_profiles ADD COLUMN min_disk_gb INTEGER NOT NULL DEFAULT 4`, () => {});
      // 1.4.0: operating system of ISO templates (linux, win11, win10).
      database.run(`ALTER TABLE template_profiles ADD COLUMN os_kind TEXT`, () => {});
      // 1.5.146: nodes on which a node-local image (CT archive or ISO) was found
      // during the last scan, as JSON { on, missing, unknown, offline, shared }.
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_nodes TEXT`, () => {});
      // 1.4.12: logo uploaded by the admin (data URL) and a cache-busting version.
      database.run(`ALTER TABLE template_profiles ADD COLUMN logo TEXT`, () => {});
      database.run(`ALTER TABLE template_profiles ADD COLUMN logo_version INTEGER NOT NULL DEFAULT 0`, () => {});
      // 1.5.152: where UPC installed a template from (Proxmox catalog name or download URL with
      // optional SHA-256), so a copy to other nodes can load it again the same way.
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_catalog TEXT`, () => {});
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_url TEXT`, () => {});
      database.run(`ALTER TABLE template_profiles ADD COLUMN source_checksum TEXT`, () => {});

      // v3.1.71: persistent self-service provisioning jobs and user-safe logs.
      database.run(`
        CREATE TABLE IF NOT EXISTS provisioning_jobs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          cluster_id INTEGER NOT NULL,
          template_profile_id INTEGER,
          status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'success', 'failed')),
          phase TEXT NOT NULL DEFAULT 'queued',
          progress INTEGER NOT NULL DEFAULT 0,
          hostname TEXT NOT NULL,
          requested_cores INTEGER NOT NULL,
          requested_memory_mb INTEGER NOT NULL,
          requested_disk_gb INTEGER NOT NULL,
          root_password_encrypted TEXT NOT NULL,
          vmid INTEGER,
          ip TEXT,
          node TEXT,
          resource_id INTEGER,
          error_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          started_at DATETIME,
          finished_at DATETIME,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE,
          FOREIGN KEY (template_profile_id) REFERENCES template_profiles(id) ON DELETE SET NULL,
          FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE SET NULL
        )
      `);
      database.run(`CREATE INDEX IF NOT EXISTS idx_provisioning_jobs_user ON provisioning_jobs(user_id, created_at DESC)`, () => {});
      database.run(`CREATE INDEX IF NOT EXISTS idx_provisioning_jobs_status ON provisioning_jobs(status, created_at)`, () => {});
      database.run(`
        CREATE TABLE IF NOT EXISTS provisioning_job_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          job_id INTEGER NOT NULL,
          level TEXT NOT NULL DEFAULT 'info',
          phase TEXT NOT NULL,
          message_en TEXT NOT NULL,
          message_de TEXT NOT NULL,
          technical_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (job_id) REFERENCES provisioning_jobs(id) ON DELETE CASCADE
        )
      `);
      database.run(`CREATE INDEX IF NOT EXISTS idx_provisioning_job_events_job ON provisioning_job_events(job_id, id)`, () => {});
      // 1.3.0: App Store deployments reuse provisioning jobs with a portal-managed
      // Debian base image instead of a Self-service template profile.
      database.run(`ALTER TABLE provisioning_jobs ADD COLUMN app_deployment_id INTEGER`, () => {});
      database.run(`ALTER TABLE provisioning_jobs ADD COLUMN app_os_version TEXT`, () => {});
      // 1.5.27: "Server klonen" – the job copies an existing container of the user.
      database.run(`ALTER TABLE provisioning_jobs ADD COLUMN clone_source_resource_id INTEGER`, () => {});
      // 1.5.146: network, node, CT ID and features chosen in the form ("Only for me", UPC only)
      database.run(`ALTER TABLE provisioning_jobs ADD COLUMN custom_json TEXT`, () => {});

      // v3.0: per-user notification preferences
      database.run(`ALTER TABLE users ADD COLUMN notify_resource_down INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN notify_resource_recovered INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN notify_maintenance INTEGER DEFAULT 1`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN notify_cluster_down INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN notify_node_down INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN notify_pangolin_down INTEGER DEFAULT 0`, () => {});
      // v3.1.23: persisted portal/e-mail language per user
      database.run(`ALTER TABLE users ADD COLUMN preferred_language TEXT`, () => {});
      // v3.1.99: persisted portal/e-mail appearance per user
      database.run(`ALTER TABLE users ADD COLUMN preferred_theme TEXT DEFAULT 'light'`, () => {});
      // 1.3.146: administrators can give single users the Hermes chat (default off)
      database.run(`ALTER TABLE users ADD COLUMN hermes_chat_enabled INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN hermes_apps_manage INTEGER DEFAULT 0`, () => {});
      // 1.4.0: two-factor authentication (TOTP) per user.
      database.run(`ALTER TABLE users ADD COLUMN mfa_enabled INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN mfa_secret_encrypted TEXT`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN mfa_pending_encrypted TEXT`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN mfa_recovery_json TEXT`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN mfa_last_step INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN mfa_enabled_at DATETIME`, () => {});
      // 1.3.155: containers of the same owner may reach each other (default on)
      database.run(`ALTER TABLE users ADD COLUMN own_network_enabled INTEGER DEFAULT 1`, () => {});
      // 1.4.150: apps among each other and servers <-> apps (both default off, the user decides)
      database.run(`ALTER TABLE users ADD COLUMN own_network_apps INTEGER DEFAULT 0`, () => {});
      database.run(`ALTER TABLE users ADD COLUMN own_network_mixed INTEGER DEFAULT 0`, () => {});
      // 1.4.163: extra Pangolin domains per cluster
      database.run(`ALTER TABLE pangolin_cluster_settings ADD COLUMN extra_domains TEXT`, () => {});
      // 1.4.166: several Pangolin sites per cluster
      database.run(`ALTER TABLE pangolin_cluster_settings ADD COLUMN sites_json TEXT`, () => {});

      // v3.0: scheduled maintenance windows / announcements
      database.run(`
        CREATE TABLE IF NOT EXISTS maintenance_windows (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          message TEXT,
          severity TEXT DEFAULT 'info' CHECK(severity IN ('info', 'warning', 'critical')),
          starts_at DATETIME NOT NULL,
          ends_at DATETIME NOT NULL,
          notify_users INTEGER DEFAULT 0,
          notified_at DATETIME,
          created_by INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
        )
      `);

      // v3.0: resource status transitions detected by the monitoring service
      database.run(`
        CREATE TABLE IF NOT EXISTS status_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cluster_id INTEGER NOT NULL,
          container_id TEXT NOT NULL,
          resource_name TEXT,
          old_status TEXT,
          new_status TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE
        )
      `);
      database.run(`CREATE INDEX IF NOT EXISTS idx_status_events_created ON status_events(created_at DESC)`, () => {});

      // v3.1.57: Pangolin-managed public resources. A service may have
      // several HTTP, TCP and UDP publications at the same time.
      database.run(`
        CREATE TABLE IF NOT EXISTS resource_publications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          resource_id INTEGER NOT NULL,
          pangolin_resource_id INTEGER,
          pangolin_target_id INTEGER,
          protocol TEXT NOT NULL DEFAULT 'http' CHECK(protocol IN ('http', 'tcp', 'udp')),
          subdomain TEXT,
          public_port INTEGER,
          target_port INTEGER NOT NULL,
          target_method TEXT,
          public_url TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          last_error TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
        )
      `);

      // Older installations used UNIQUE(resource_id), which limited every
      // service to one publication. Rebuild the table once while preserving
      // all existing Pangolin IDs and URLs.
      database.get(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'resource_publications'`,
        (schemaError, schemaRow) => {
          if (schemaError) {
            reject(schemaError);
            return;
          }

          const legacySinglePublicationSchema = /resource_id\s+INTEGER\s+NOT\s+NULL\s+UNIQUE/i.test(schemaRow?.sql || '');
          const finishInitialization = () => {
            database.exec(`
              DROP INDEX IF EXISTS idx_resource_publications_subdomain;
              CREATE INDEX IF NOT EXISTS idx_resource_publications_protocol
                ON resource_publications(protocol);
              CREATE INDEX IF NOT EXISTS idx_resource_publications_resource
                ON resource_publications(resource_id, updated_at DESC);
              DROP INDEX IF EXISTS idx_resource_publications_http_subdomain;
              CREATE INDEX IF NOT EXISTS idx_resource_publications_http_subdomain
                ON resource_publications(subdomain)
                WHERE protocol = 'http' AND subdomain IS NOT NULL AND subdomain != '';
              CREATE INDEX IF NOT EXISTS idx_resource_publications_raw_port
                ON resource_publications(protocol, public_port)
                WHERE protocol IN ('tcp', 'udp') AND public_port IS NOT NULL;
            `, (indexError) => {
              if (indexError) {
                reject(indexError);
                return;
              }

              // Preserve legacy manual links only for resources that do not already
              // have a Pangolin publication. New fallback links use their own column so
              // Pangolin synchronization cannot overwrite them.
              database.run(`
                UPDATE resources
                SET manual_public_url = COALESCE(
                  NULLIF(manual_public_url, ''),
                  NULLIF(public_url, ''),
                  NULLIF(web_url, '')
                )
                WHERE NOT EXISTS (
                  SELECT 1 FROM resource_publications rp WHERE rp.resource_id = resources.id
                )
              `, (manualUrlMigrationError) => {
                if (manualUrlMigrationError) {
                  reject(manualUrlMigrationError);
                  return;
                }

                migrateUserAvatarColumns(database, (avatarMigrationError) => {
                  if (avatarMigrationError) {
                    reject(avatarMigrationError);
                    return;
                  }

                  migrateResourceUserAssignment(database, (resourceMigrationError) => {
                    if (resourceMigrationError) {
                      reject(resourceMigrationError);
                      return;
                    }

                    ensureResourceShares(database, (shareError) => {
                      if (shareError) {
                        reject(shareError);
                        return;
                      }

                      ensureResourceAccessGrants(database, (accessGrantError) => {
                        if (accessGrantError) {
                          reject(accessGrantError);
                          return;
                        }

                        // Resource migrations rebuild the resources table on older
                        // installations, so create performance indexes afterwards.
                        ensurePerformanceIndexes(database, (indexError) => {
                        if (indexError) {
                          reject(indexError);
                          return;
                        }

                        // Settings (key-value store)
                        database.run(`
                      CREATE TABLE IF NOT EXISTS settings (
                        key TEXT PRIMARY KEY,
                        value TEXT,
                        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                      )
                      `, (settingsError) => {
                        if (settingsError) {
                          reject(settingsError);
                        } else {
                          dropRemovedFeatureTables(database, (dropError) => {
                            if (dropError) return reject(dropError);
                            console.log('✓ All tables initialized');
                            resolve();
                          });
                        }
                        });
                      });
                    });
                  });
                });
              });
            });
            });
          };

          if (!legacySinglePublicationSchema) {
            finishInitialization();
            return;
          }

          database.exec(`
            PRAGMA foreign_keys = OFF;
            BEGIN TRANSACTION;
            DROP INDEX IF EXISTS idx_resource_publications_protocol;
            DROP INDEX IF EXISTS idx_resource_publications_subdomain;
            ALTER TABLE resource_publications RENAME TO resource_publications_single_legacy;
            CREATE TABLE resource_publications (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              resource_id INTEGER NOT NULL,
              pangolin_resource_id INTEGER,
              pangolin_target_id INTEGER,
              protocol TEXT NOT NULL DEFAULT 'http' CHECK(protocol IN ('http', 'tcp', 'udp')),
              subdomain TEXT,
              public_port INTEGER,
              target_port INTEGER NOT NULL,
              target_method TEXT,
              public_url TEXT,
              status TEXT NOT NULL DEFAULT 'active',
              last_error TEXT,
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
            );
            INSERT INTO resource_publications (
              id, resource_id, pangolin_resource_id, pangolin_target_id, protocol,
              subdomain, public_port, target_port, target_method, public_url,
              status, last_error, created_at, updated_at
            )
            SELECT
              id, resource_id, pangolin_resource_id, pangolin_target_id, protocol,
              subdomain, public_port, target_port, target_method, public_url,
              status, last_error, created_at, updated_at
            FROM resource_publications_single_legacy;
            DROP TABLE resource_publications_single_legacy;
            COMMIT;
            PRAGMA foreign_keys = ON;
          `, (migrationError) => {
            if (migrationError) {
              database.exec('ROLLBACK; PRAGMA foreign_keys = ON;', () => reject(migrationError));
              return;
            }
            finishInitialization();
          });
        }
      );
    });
  });
}

/**
 * Run a query with parameters
 */
function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().run(sql, params, function(err) {
      if (err) {
        reject(err);
      } else {
        resolve({ lastID: this.lastID, changes: this.changes });
      }
    });
  });
}

/**
 * Get single row
 */
function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().get(sql, params, (err, row) => {
      if (err) {
        reject(err);
      } else {
        resolve(row);
      }
    });
  });
}

/**
 * Get all rows
 */
function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
      } else {
        resolve(rows || []);
      }
    });
  });
}

/**
 * Close database connection
 */
function closeDatabase() {
  return new Promise((resolve, reject) => {
    if (db) {
      db.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    } else {
      resolve();
    }
  });
}

module.exports = {
  getDatabase,
  initDatabase,
  run,
  get,
  all,
  closeDatabase
};
