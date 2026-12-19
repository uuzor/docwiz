/**
 * DDL for the docwiz schema.
 *
 * Forge SQL is TiDB (MySQL syntax) with per-installation databases. Constraints that shaped
 * this file: no foreign keys, one statement per query, 25 DDL/minute, 6 MiB per row,
 * 5 s SELECT budget. Every statement below is a single CREATE TABLE so it maps to exactly
 * one enqueued migration operation.
 *
 * Keep this module free of @forge imports: it is imported directly by tests.
 */

export const CREATE_APP_CONFIG = `CREATE TABLE IF NOT EXISTS app_config (
  config_key   VARCHAR(64)   NOT NULL,
  config_value VARCHAR(1024) NOT NULL,
  updated_at   DATETIME      NOT NULL,
  PRIMARY KEY (config_key)
)`;

export const CREATE_SPACES = `CREATE TABLE IF NOT EXISTS spaces (
  space_key          VARCHAR(255) NOT NULL,
  space_id           VARCHAR(64)  NOT NULL,
  source             VARCHAR(16)  NOT NULL,
  team_ari           VARCHAR(255) NULL,
  state              VARCHAR(16)  NOT NULL,
  cursor_document_id VARCHAR(64)  NULL,
  documents_indexed  INT          NOT NULL DEFAULT 0,
  last_full_run      DATETIME     NULL,
  last_run_state     VARCHAR(16)  NULL,
  last_error         VARCHAR(64)  NULL,
  updated_at         DATETIME     NOT NULL,
  PRIMARY KEY (space_key),
  INDEX idx_spaces_state (state, updated_at)
)`;

export const CREATE_TEAM_RESOLUTIONS = `CREATE TABLE IF NOT EXISTS team_resolutions (
  team_ari        VARCHAR(255) NOT NULL,
  space_keys_json TEXT         NOT NULL,
  resolved_for    VARCHAR(128) NULL,
  resolved_at     DATETIME     NOT NULL,
  expires_at      DATETIME     NOT NULL,
  PRIMARY KEY (team_ari)
)`;

export const CREATE_DOCUMENTS = `CREATE TABLE IF NOT EXISTS documents (
  document_id      VARCHAR(64)  NOT NULL,
  source_kind      VARCHAR(16)  NOT NULL,
  container_id     VARCHAR(64)  NULL,
  space_key        VARCHAR(255) NOT NULL,
  space_id         VARCHAR(64)  NOT NULL,
  title            VARCHAR(512) NOT NULL,
  file_name        VARCHAR(255) NULL,
  mime_type        VARCHAR(128) NULL,
  byte_size        INT          NULL,
  token_estimate   INT          NULL,
  current_version  INT          NOT NULL,
  analyzed_version INT          NULL,
  content_hash     CHAR(64)     NULL,
  snapshot_ref     VARCHAR(255) NULL,
  index_state      VARCHAR(16)  NOT NULL,
  indexed_at       DATETIME     NULL,
  last_analyzed_at DATETIME     NULL,
  updated_at       DATETIME     NOT NULL,
  PRIMARY KEY (document_id),
  INDEX idx_documents_space (space_key, updated_at),
  INDEX idx_documents_state (index_state, indexed_at),
  INDEX idx_documents_container (container_id)
)`;

export const CREATE_DOCUMENT_VERSIONS = `CREATE TABLE IF NOT EXISTS document_versions (
  document_id       VARCHAR(64)  NOT NULL,
  version_number    INT          NOT NULL,
  author_account_id VARCHAR(128) NOT NULL,
  author_kind       VARCHAR(16)  NOT NULL,
  author_source     VARCHAR(24)  NOT NULL,
  created_at        DATETIME     NOT NULL,
  message           VARCHAR(1024) NULL,
  content_hash      CHAR(64)     NULL,
  PRIMARY KEY (document_id, version_number)
)`;

export const CREATE_ANNOTATIONS = `CREATE TABLE IF NOT EXISTS annotations (
  id                CHAR(36)     NOT NULL,
  document_id       VARCHAR(64)  NOT NULL,
  version_number    INT          NOT NULL,
  category          VARCHAR(32)  NOT NULL,
  priority          VARCHAR(16)  NOT NULL,
  priority_rank     TINYINT      NOT NULL,
  status            VARCHAR(24)  NOT NULL,
  confidence        DECIMAL(4,3) NULL,
  anchor_type       VARCHAR(24)  NOT NULL,
  block_id          VARCHAR(64)  NULL,
  span_start        INT          NULL,
  span_end          INT          NULL,
  quote_hash        CHAR(64)     NOT NULL,
  quote_excerpt     VARCHAR(280) NOT NULL,
  author_account_id VARCHAR(128) NULL,
  author_source     VARCHAR(24)  NOT NULL,
  created_at        DATETIME     NOT NULL,
  superseded_by     CHAR(36)     NULL,
  PRIMARY KEY (id),
  INDEX idx_annotations_document (document_id, status, priority_rank),
  INDEX idx_annotations_priority (priority_rank, status, created_at),
  INDEX idx_annotations_quote (document_id, quote_hash)
)`;

export const CREATE_ANNOTATION_EVENTS = `CREATE TABLE IF NOT EXISTS annotation_events (
  id               CHAR(36)     NOT NULL,
  annotation_id    CHAR(36)     NOT NULL,
  event_type       VARCHAR(32)  NOT NULL,
  actor_account_id VARCHAR(128) NULL,
  actor_kind       VARCHAR(16)  NOT NULL,
  payload_json     TEXT         NULL,
  created_at       DATETIME     NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_events_annotation (annotation_id, created_at)
)`;

export const CREATE_ANNOTATION_EVIDENCE = `CREATE TABLE IF NOT EXISTS annotation_evidence (
  id             CHAR(36)     NOT NULL,
  annotation_id  CHAR(36)     NOT NULL,
  evidence_kind  VARCHAR(32)  NOT NULL,
  source_id      VARCHAR(128) NOT NULL,
  source_version INT          NULL,
  span_start     INT          NULL,
  span_end       INT          NULL,
  detail_json    TEXT         NULL,
  PRIMARY KEY (id),
  INDEX idx_evidence_annotation (annotation_id)
)`;

export const CREATE_ANNOTATION_LINKS = `CREATE TABLE IF NOT EXISTS annotation_links (
  id            CHAR(36)     NOT NULL,
  annotation_id CHAR(36)     NOT NULL,
  relation      VARCHAR(32)  NOT NULL,
  target_type   VARCHAR(16)  NOT NULL,
  target_id     VARCHAR(128) NOT NULL,
  created_at    DATETIME     NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_links_annotation (annotation_id),
  INDEX idx_links_target (target_type, target_id)
)`;

// resolved_for is part of the primary key, so it cannot be NULL: '' means "not user-scoped".
export const CREATE_SUBJECT_CACHE = `CREATE TABLE IF NOT EXISTS subject_cache (
  subject_type  VARCHAR(16)  NOT NULL,
  subject_id    VARCHAR(128) NOT NULL,
  resolved_json TEXT         NOT NULL,
  resolved_for  VARCHAR(128) NOT NULL DEFAULT '',
  resolved_at   DATETIME     NOT NULL,
  expires_at    DATETIME     NOT NULL,
  PRIMARY KEY (subject_type, subject_id, resolved_for),
  INDEX idx_subject_cache_expiry (expires_at)
)`;

export const CREATE_JOBS = `CREATE TABLE IF NOT EXISTS jobs (
  job_id       CHAR(36)     NOT NULL,
  kind         VARCHAR(32)  NOT NULL,
  document_id  VARCHAR(64)  NULL,
  state        VARCHAR(16)  NOT NULL,
  attempts     INT          NOT NULL DEFAULT 0,
  requested_by VARCHAR(128) NULL,
  error_code   VARCHAR(64)  NULL,
  created_at   DATETIME     NOT NULL,
  finished_at  DATETIME     NULL,
  PRIMARY KEY (job_id),
  INDEX idx_jobs_document (document_id, created_at),
  INDEX idx_jobs_state (state, created_at)
)`;

export const CREATE_LLM_USAGE = `CREATE TABLE IF NOT EXISTS llm_usage (
  id          CHAR(36)      NOT NULL,
  window_hour DATETIME      NOT NULL,
  model       VARCHAR(64)   NOT NULL,
  document_id VARCHAR(64)   NULL,
  tokens_in   INT           NOT NULL,
  tokens_out  INT           NOT NULL,
  credits     DECIMAL(12,4) NOT NULL,
  outcome     VARCHAR(16)   NOT NULL,
  created_at  DATETIME      NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_llm_usage_hour (window_hour, model)
)`;

/**
 * Ordered migration operations. Names are permanent: Forge records which operations have
 * already run per installation, so renaming one makes it run again. Append only.
 */

/**
 * The corpus layer. Blocks are the paragraph-sized units an annotation anchors to and the unit
 * W10 compares across documents, so their text is stored at rest (decision 5): it is the
 * customer's content, in the customer's tenant, and it is what makes similarity, contradiction
 * adjudication and the shadow clone cheap and offline.
 *
 * `char_count` is the untruncated length, so a reader can tell a short block from a long one that
 * was cut at the column width.
 */
export const CREATE_DOCUMENT_BLOCKS = `CREATE TABLE IF NOT EXISTS document_blocks (
  document_id    VARCHAR(64)   NOT NULL,
  version_number INT           NOT NULL,
  block_id       VARCHAR(64)   NOT NULL,
  ordinal        INT           NOT NULL,
  kind           VARCHAR(24)   NOT NULL,
  span_start     INT           NOT NULL,
  span_end       INT           NOT NULL,
  text           VARCHAR(4000) NOT NULL,
  char_count     INT           NOT NULL,
  fingerprint    CHAR(64)      NOT NULL,
  entities_json  TEXT          NULL,
  PRIMARY KEY (document_id, version_number, block_id),
  INDEX idx_blocks_fingerprint (fingerprint),
  INDEX idx_blocks_document (document_id, version_number, ordinal)
)`;

/**
 * Page-to-page references found in the storage body. `resolved` is false when only a title was
 * available, which is the honest state: W10 resolves titles to ids, and a title that matches
 * nothing stays visible as an unresolved reference instead of silently disappearing.
 */
export const CREATE_DOCUMENT_LINKS = `CREATE TABLE IF NOT EXISTS document_links (
  document_id        VARCHAR(64)  NOT NULL,
  version_number     INT          NOT NULL,
  link_id            VARCHAR(64)  NOT NULL,
  target_document_id VARCHAR(64)  NULL,
  target_title       VARCHAR(512) NULL,
  relation           VARCHAR(24)  NOT NULL,
  resolved           TINYINT      NOT NULL,
  PRIMARY KEY (document_id, version_number, link_id),
  INDEX idx_links_target (target_document_id),
  INDEX idx_links_title (target_title)
)`;

export const MIGRATIONS = Object.freeze([
  ['v001_create_app_config', CREATE_APP_CONFIG],
  ['v002_create_spaces', CREATE_SPACES],
  ['v003_create_team_resolutions', CREATE_TEAM_RESOLUTIONS],
  ['v004_create_documents', CREATE_DOCUMENTS],
  ['v005_create_document_versions', CREATE_DOCUMENT_VERSIONS],
  ['v006_create_annotations', CREATE_ANNOTATIONS],
  ['v007_create_annotation_events', CREATE_ANNOTATION_EVENTS],
  ['v008_create_annotation_evidence', CREATE_ANNOTATION_EVIDENCE],
  ['v009_create_annotation_links', CREATE_ANNOTATION_LINKS],
  ['v010_create_subject_cache', CREATE_SUBJECT_CACHE],
  ['v011_create_jobs', CREATE_JOBS],
  ['v012_create_llm_usage', CREATE_LLM_USAGE],
  ['v013_create_document_blocks', CREATE_DOCUMENT_BLOCKS],
  ['v014_create_document_links', CREATE_DOCUMENT_LINKS],
  // The model's "why" and "what next", added once the product needed to answer more than
  // "what is important". Nullable: every finding written by v1-v3 has neither.
  [
    'v015_add_annotation_reason',
    'ALTER TABLE annotations ADD COLUMN reason VARCHAR(140) NULL, ADD COLUMN next_step VARCHAR(140) NULL',
  ],
  // Drift: what happened to a finding between two analysed versions of its page. Nullable, because
  // the first analysis has nothing to compare against and a re-run at the same version is not drift.
  [
    'v016_add_annotation_drift',
    'ALTER TABLE annotations ADD COLUMN change_kind VARCHAR(16) NULL, ADD COLUMN changed_at_version INT NULL',
  ],
  // Page labels as Confluence reports them, stored as a JSON array of names. Sensitivity is derived
  // from them on read (core/sensitivity.js), so the evidence and the chip cannot disagree.
  ['v017_add_document_labels', 'ALTER TABLE documents ADD COLUMN labels TEXT NULL'],
]);
