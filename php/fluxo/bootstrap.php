<?php
declare(strict_types=1);

/**
 * Nucleo do backend do Fluxo91: conexao, schema automatico, sessoes, limites de tentativa, configuracoes
 * criptografadas, espacos (compartilhamento) e utilitarios de dinheiro/data.
 *
 * Dinheiro trafega na API em centavos (inteiros) e fica no banco como DECIMAL(14,2).
 * Toda leitura/escrita de dados financeiros passa por fx_space_access(), que confere se o usuario e membro do espaco.
 */

const FX_SESSION_COOKIE = 'fx_session';
const FX_SESSION_TTL = 60 * 86400;
const FX_SCHEMA_VERSION = 3;
const FX_ROLES = ['owner' => 3, 'editor' => 2, 'viewer' => 1];
const FX_ACCOUNT_KINDS = ['checking', 'savings', 'cash', 'investment', 'credit_card', 'wallet', 'other'];
const FX_TX_KINDS = ['expense', 'income', 'transfer'];

const FX_SETTING_DEFAULTS = [
    'ai_model' => 'claude-opus-5-5',
    'ai_fallbacks' => '1',
    'ai_effort' => 'low',
    'ai_pages_month' => '300',
    'cron_last_run' => '',
];

const FX_AI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];

/** Precos por milhao de tokens (USD): entrada, saida, leitura de cache, escrita de cache (5 min). */
const FX_MODEL_PRICES = [
    'claude-opus-5-5' => [4.00, 20.00, 0.20, 5.00],
    'claude-opus-5' => [5.00, 25.00, 0.50, 6.25],
    'claude-opus-4-8' => [5.00, 25.00, 0.50, 6.25],
    'claude-sonnet-5-5' => [2.00, 10.00, 0.10, 2.50],
    'claude-sonnet-5' => [2.00, 10.00, 0.20, 2.50],
    'claude-haiku-5-5' => [0.10, 0.50, 0.01, 0.125],
    'claude-fable-5-1' => [10.00, 50.00, 0.25, 12.50],
];

final class FxHttpException extends RuntimeException
{
    /** @param array<string, mixed> $extra */
    public function __construct(
        public readonly string $errorCode,
        public readonly int $status = 400,
        public readonly array $extra = [],
    ) {
        parent::__construct($errorCode);
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Configuracao e banco
// ─────────────────────────────────────────────────────────────────────────

/** @return array<string, mixed> */
function fx_config(): array
{
    static $config = null;
    return $config ??= require __DIR__ . '/config.php';
}

function fx_pdo(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $db = fx_config()['db'];
    // A hospedagem recusa por alguns instantes novas conexoes quando chegam muitas em sequencia
    // ("[2002] Operation not permitted"). Erros de conexao passageiros: tenta de novo com pausas curtas
    // e, se nao der, responde 503 "busy" (o app tenta de novo sozinho) em vez de um erro generico.
    $delays = [0, 250, 600, 1200, 2000];
    foreach ($delays as $i => $ms) {
        usleep($ms * 1000);
        try {
            $pdo = new PDO(
                sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $db['host'], $db['port'], $db['database']),
                $db['username'],
                $db['password'],
                [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false]
            );
            break;
        } catch (PDOException $e) {
            $transient = preg_match('/\[(2002|2003|2006|2013|1040|1203|1226)\]|\b(1040|1203|1226)\b/', $e->getMessage()) === 1;
            if (!$transient) {
                throw $e;
            }
            if ($i === count($delays) - 1) {
                error_log('fluxo db: conexao recusada apos ' . count($delays) . ' tentativas: ' . $e->getMessage());
                throw new FxHttpException('busy', 503);
            }
        }
    }
    $pdo->exec("SET time_zone = '+00:00'");
    // So em testes locais (config.local.php): imita o banco da Hostinger (collation_connection utf8mb4_unicode_ci).
    if (is_string($init = fx_config()['db_init'] ?? null) && $init !== '') {
        $pdo->exec($init);
    }
    fx_migrate($pdo);
    return $pdo;
}

/** Cria as tabelas fx_* de forma idempotente na primeira conexao apos o deploy (sem passo manual no phpMyAdmin). */
function fx_migrate(PDO $pdo): void
{
    try {
        if ((int) $pdo->query("SELECT value FROM fx_settings WHERE name = 'schema_version'")->fetchColumn() >= FX_SCHEMA_VERSION) {
            return;
        }
    } catch (PDOException) {
        // tabela ainda nao existe
    }
    $pdo->query("SELECT GET_LOCK('fx_schema_migrate', 20)");
    try {
        $e = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
        $id = 'id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT';
        $ref = 'BIGINT UNSIGNED';
        $stmts = [
            "CREATE TABLE IF NOT EXISTS fx_settings (name VARCHAR(64) NOT NULL, value MEDIUMTEXT NOT NULL, is_secret TINYINT(1) NOT NULL DEFAULT 0,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (name)) $e",
            "CREATE TABLE IF NOT EXISTS fx_users ($id, email VARCHAR(190) NOT NULL, name VARCHAR(120) NOT NULL DEFAULT '', password_hash VARCHAR(255) NOT NULL,
                email_verified_at DATETIME NULL, active_space_id $ref NULL, notify_email TINYINT(1) NOT NULL DEFAULT 1, notify_telegram TINYINT(1) NOT NULL DEFAULT 1,
                remind_days TINYINT UNSIGNED NOT NULL DEFAULT 3, telegram_chat_id VARCHAR(32) NULL, telegram_username VARCHAR(64) NULL,
                telegram_code CHAR(64) NULL, telegram_code_expires DATETIME NULL, last_login_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id), UNIQUE KEY uq_fx_users_email (email), KEY idx_fx_users_tgcode (telegram_code)) $e",
            "CREATE TABLE IF NOT EXISTS fx_sessions ($id, user_id $ref NOT NULL, token_hash CHAR(64) NOT NULL, ip_hash CHAR(64) NOT NULL,
                user_agent VARCHAR(200) NOT NULL DEFAULT '', created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, last_seen_at DATETIME NULL, expires_at DATETIME NOT NULL,
                PRIMARY KEY (id), UNIQUE KEY uq_fx_sessions_token (token_hash), KEY idx_fx_sessions_user (user_id),
                CONSTRAINT fk_fx_sessions_user FOREIGN KEY (user_id) REFERENCES fx_users (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_codes ($id, user_id $ref NOT NULL, code_hash CHAR(64) NOT NULL, attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
                expires_at DATETIME NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_fx_codes_user (user_id, created_at),
                CONSTRAINT fk_fx_codes_user FOREIGN KEY (user_id) REFERENCES fx_users (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_resets ($id, user_id $ref NOT NULL, token_hash CHAR(64) NOT NULL, expires_at DATETIME NOT NULL, used_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY uq_fx_resets_token (token_hash),
                CONSTRAINT fk_fx_resets_user FOREIGN KEY (user_id) REFERENCES fx_users (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_attempts ($id, bucket VARCHAR(32) NOT NULL, key_hash CHAR(64) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id), KEY idx_fx_attempts_lookup (bucket, key_hash, created_at)) $e",
            "CREATE TABLE IF NOT EXISTS fx_spaces ($id, name VARCHAR(80) NOT NULL, currency CHAR(3) NOT NULL DEFAULT 'BRL', created_by $ref NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id)) $e",
            "CREATE TABLE IF NOT EXISTS fx_members (space_id $ref NOT NULL, user_id $ref NOT NULL, role VARCHAR(10) NOT NULL DEFAULT 'editor',
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (space_id, user_id), KEY idx_fx_members_user (user_id),
                CONSTRAINT fk_fx_members_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE,
                CONSTRAINT fk_fx_members_user FOREIGN KEY (user_id) REFERENCES fx_users (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_invites ($id, space_id $ref NOT NULL, email VARCHAR(190) NOT NULL, role VARCHAR(10) NOT NULL DEFAULT 'editor',
                token_hash CHAR(64) NOT NULL, invited_by $ref NULL, expires_at DATETIME NOT NULL, accepted_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY uq_fx_invites_token (token_hash), KEY idx_fx_invites_space (space_id),
                CONSTRAINT fk_fx_invites_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_accounts ($id, space_id $ref NOT NULL, name VARCHAR(60) NOT NULL, kind VARCHAR(16) NOT NULL DEFAULT 'checking',
                institution VARCHAR(40) NOT NULL DEFAULT '', color CHAR(7) NOT NULL DEFAULT '#6B6B70', initial_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
                owner_user_id $ref NULL, number VARCHAR(40) NOT NULL DEFAULT '', credit_limit DECIMAL(14,2) NULL, closing_day TINYINT UNSIGNED NULL,
                due_day TINYINT UNSIGNED NULL, pay_account_id $ref NULL, in_total TINYINT(1) NOT NULL DEFAULT 1, archived TINYINT(1) NOT NULL DEFAULT 0,
                sort INT NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_fx_accounts_space (space_id),
                CONSTRAINT fk_fx_accounts_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_categories ($id, space_id $ref NOT NULL, name VARCHAR(50) NOT NULL, kind VARCHAR(8) NOT NULL DEFAULT 'expense',
                icon VARCHAR(32) NOT NULL DEFAULT 'tag', color CHAR(7) NOT NULL DEFAULT '#8A8B84', archived TINYINT(1) NOT NULL DEFAULT 0, sort INT NOT NULL DEFAULT 0,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_fx_categories_space (space_id),
                CONSTRAINT fk_fx_categories_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_transactions ($id, space_id $ref NOT NULL, account_id $ref NOT NULL, to_account_id $ref NULL,
                kind VARCHAR(8) NOT NULL, amount DECIMAL(14,2) NOT NULL, date DATE NOT NULL, description VARCHAR(200) NOT NULL DEFAULT '',
                notes VARCHAR(1000) NOT NULL DEFAULT '', category_id $ref NULL, status VARCHAR(8) NOT NULL DEFAULT 'paid', invoice_month CHAR(7) NULL,
                inst_group CHAR(16) NULL, inst_no SMALLINT UNSIGNED NULL, inst_total SMALLINT UNSIGNED NULL, recurring_id $ref NULL, import_id $ref NULL,
                fingerprint CHAR(40) NULL, created_by $ref NULL, updated_by $ref NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, deleted_at DATETIME NULL, PRIMARY KEY (id),
                KEY idx_fx_tx_space_date (space_id, date), KEY idx_fx_tx_account (account_id, date), KEY idx_fx_tx_to (to_account_id, date),
                KEY idx_fx_tx_fp (space_id, fingerprint), KEY idx_fx_tx_inst (inst_group), KEY idx_fx_tx_rec (recurring_id, date),
                CONSTRAINT fk_fx_tx_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_recurring ($id, space_id $ref NOT NULL, account_id $ref NOT NULL, to_account_id $ref NULL, kind VARCHAR(8) NOT NULL DEFAULT 'expense',
                amount DECIMAL(14,2) NOT NULL, description VARCHAR(200) NOT NULL, category_id $ref NULL, freq VARCHAR(8) NOT NULL DEFAULT 'monthly',
                day TINYINT UNSIGNED NOT NULL DEFAULT 1, start_date DATE NOT NULL, end_date DATE NULL, next_date DATE NOT NULL, remind_days TINYINT UNSIGNED NULL,
                active TINYINT(1) NOT NULL DEFAULT 1, created_by $ref NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_fx_rec_space (space_id, active, next_date),
                CONSTRAINT fk_fx_rec_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_notifications ($id, user_id $ref NOT NULL, space_id $ref NULL, kind VARCHAR(20) NOT NULL, title VARCHAR(160) NOT NULL,
                body VARCHAR(500) NOT NULL DEFAULT '', url VARCHAR(255) NOT NULL DEFAULT '', ref_key VARCHAR(100) NOT NULL, due_date DATE NULL,
                read_at DATETIME NULL, email_sent_at DATETIME NULL, telegram_sent_at DATETIME NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id), UNIQUE KEY uq_fx_notif_ref (user_id, ref_key), KEY idx_fx_notif_user (user_id, created_at),
                CONSTRAINT fk_fx_notif_user FOREIGN KEY (user_id) REFERENCES fx_users (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_imports ($id, space_id $ref NOT NULL, account_id $ref NOT NULL, source VARCHAR(12) NOT NULL, filename VARCHAR(160) NOT NULL DEFAULT '',
                bank VARCHAR(60) NOT NULL DEFAULT '', period_start DATE NULL, period_end DATE NULL, opening DECIMAL(14,2) NULL, closing DECIMAL(14,2) NULL,
                total_in DECIMAL(14,2) NULL, total_out DECIMAL(14,2) NULL, yield_amount DECIMAL(14,2) NULL, status VARCHAR(10) NOT NULL DEFAULT 'review', rows_total INT NOT NULL DEFAULT 0,
                rows_imported INT NOT NULL DEFAULT 0, created_by $ref NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at DATETIME NULL,
                PRIMARY KEY (id), KEY idx_fx_imports_space (space_id, created_at),
                CONSTRAINT fk_fx_imports_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_import_rows ($id, import_id $ref NOT NULL, n INT NOT NULL, date DATE NOT NULL, description VARCHAR(200) NOT NULL DEFAULT '',
                detail VARCHAR(300) NOT NULL DEFAULT '', amount DECIMAL(14,2) NOT NULL, kind VARCHAR(8) NOT NULL, category_id $ref NULL, to_account_id $ref NULL,
                match_status VARCHAR(16) NOT NULL DEFAULT 'new', match_tx_id $ref NULL, include TINYINT(1) NOT NULL DEFAULT 1, note VARCHAR(160) NOT NULL DEFAULT '',
                PRIMARY KEY (id), KEY idx_fx_import_rows_import (import_id, n),
                CONSTRAINT fk_fx_import_rows_import FOREIGN KEY (import_id) REFERENCES fx_imports (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_rules ($id, space_id $ref NOT NULL, pattern VARCHAR(80) NOT NULL, category_id $ref NOT NULL, kind VARCHAR(8) NOT NULL DEFAULT 'expense',
                hits INT NOT NULL DEFAULT 1, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id),
                UNIQUE KEY uq_fx_rules (space_id, kind, pattern), CONSTRAINT fk_fx_rules_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_ai_usage ($id, user_id $ref NOT NULL, space_id $ref NULL, mode VARCHAR(20) NOT NULL, model VARCHAR(48) NOT NULL DEFAULT '',
                input_tokens INT UNSIGNED NOT NULL DEFAULT 0, output_tokens INT UNSIGNED NOT NULL DEFAULT 0, cache_read_tokens INT UNSIGNED NOT NULL DEFAULT 0,
                cache_write_tokens INT UNSIGNED NOT NULL DEFAULT 0, cost_usd DECIMAL(12,6) NOT NULL DEFAULT 0, pages SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                rows_count INT UNSIGNED NOT NULL DEFAULT 0, note VARCHAR(160) NOT NULL DEFAULT '',
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_fx_ai_usage_user (user_id, created_at)) $e",
            // v2: rendimento da conta no resumo do extrato (Nubank), para conferir o saldo final na revisao.
            "ALTER TABLE fx_imports ADD COLUMN IF NOT EXISTS yield_amount DECIMAL(14,2) NULL AFTER total_out",
            // v3: conta principal (de cada pessoa, em cada espaco) e listas de compras do mercado.
            "ALTER TABLE fx_members ADD COLUMN IF NOT EXISTS main_account_id $ref NULL AFTER role",
            "CREATE TABLE IF NOT EXISTS fx_shop_lists ($id, space_id $ref NOT NULL, name VARCHAR(80) NOT NULL, store VARCHAR(80) NOT NULL DEFAULT '',
                status VARCHAR(8) NOT NULL DEFAULT 'open', budget DECIMAL(14,2) NULL, shop_date DATE NULL, paid_amount DECIMAL(14,2) NULL,
                items_amount DECIMAL(14,2) NULL, account_id $ref NULL, category_id $ref NULL, transaction_id $ref NULL, created_by $ref NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                finished_at DATETIME NULL, PRIMARY KEY (id), KEY idx_fx_shop_lists_space (space_id, status, shop_date),
                CONSTRAINT fk_fx_shop_lists_space FOREIGN KEY (space_id) REFERENCES fx_spaces (id) ON DELETE CASCADE) $e",
            "CREATE TABLE IF NOT EXISTS fx_shop_items ($id, list_id $ref NOT NULL, space_id $ref NOT NULL, name VARCHAR(80) NOT NULL, name_key VARCHAR(80) NOT NULL,
                section VARCHAR(16) NOT NULL DEFAULT 'outros', qty DECIMAL(10,3) NOT NULL DEFAULT 1, unit VARCHAR(4) NOT NULL DEFAULT 'un', price DECIMAL(12,2) NULL,
                checked TINYINT(1) NOT NULL DEFAULT 0, sort INT NOT NULL DEFAULT 0, note VARCHAR(120) NOT NULL DEFAULT '',
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_fx_shop_items_list (list_id, sort),
                KEY idx_fx_shop_items_key (space_id, name_key),
                CONSTRAINT fk_fx_shop_items_list FOREIGN KEY (list_id) REFERENCES fx_shop_lists (id) ON DELETE CASCADE) $e",
        ];
        foreach ($stmts as $sql) {
            $pdo->exec($sql);
        }
        $pdo->prepare("INSERT INTO fx_settings (name, value, is_secret) VALUES ('schema_version', :v, 0) ON DUPLICATE KEY UPDATE value = VALUES(value)")
            ->execute(['v' => (string) FX_SCHEMA_VERSION]);
    } finally {
        $pdo->query("SELECT RELEASE_LOCK('fx_schema_migrate')");
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Respostas, entrada e utilitarios
// ─────────────────────────────────────────────────────────────────────────

/** @param array<string, mixed> $payload */
function fx_json(array $payload, int $status = 200): never
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** @return array<string, mixed> */
function fx_input(): array
{
    static $input = null;
    if ($input !== null) {
        return $input;
    }
    $raw = (string) file_get_contents('php://input');
    if (strlen($raw) > 8_000_000) {
        throw new FxHttpException('payload_too_large', 413);
    }
    $decoded = $raw !== '' ? json_decode($raw, true) : [];
    return $input = is_array($decoded) ? $decoded : $_POST;
}

function fx_str(mixed $value, int $max = 255): string
{
    if (!is_scalar($value)) {
        return '';
    }
    $value = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', trim((string) $value)) ?? '';
    return mb_substr($value, 0, $max);
}

function fx_int(mixed $value): ?int
{
    if (is_int($value)) {
        return $value;
    }
    if (is_string($value) && preg_match('/^-?\d{1,15}$/', $value)) {
        return (int) $value;
    }
    if (is_float($value) && floor($value) === $value) {
        return (int) $value;
    }
    return null;
}

function fx_bool(mixed $value): bool
{
    return $value === true || $value === 1 || $value === '1' || $value === 'true';
}

function fx_iso(?string $mysqlDatetime): ?string
{
    if ($mysqlDatetime === null || $mysqlDatetime === '') {
        return null;
    }
    $ts = strtotime($mysqlDatetime . ' UTC');
    return $ts === false ? null : gmdate('Y-m-d\TH:i:s\Z', $ts);
}

function fx_is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}

function fx_origin(): string
{
    $host = (string) ($_SERVER['HTTP_HOST'] ?? '');
    if ($host !== '' && preg_match('/^[A-Za-z0-9.-]+(:\d{2,5})?$/', $host)) {
        return (fx_is_https() ? 'https' : 'http') . '://' . $host;
    }
    return (string) fx_config()['site_url'];
}

function fx_url(string $path = ''): string
{
    return fx_origin() . fx_config()['base_path'] . ($path !== '' ? '/' . ltrim($path, '/') : '');
}

function fx_hash(string $value): string
{
    return hash('sha256', $value . '|' . fx_config()['secret']);
}

function fx_ip_hash(): string
{
    return fx_hash('ip|' . ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'));
}

/** Defesa contra CSRF alem do cookie SameSite=Lax: toda escrita precisa vir do proprio site. */
function fx_require_same_origin(): void
{
    $host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    $source = (string) ($_SERVER['HTTP_ORIGIN'] ?? '') ?: (string) ($_SERVER['HTTP_REFERER'] ?? '');
    $sourceHost = strtolower((string) parse_url($source, PHP_URL_HOST));
    if ($port = parse_url($source, PHP_URL_PORT)) {
        $sourceHost .= ':' . $port;
    }
    if ($source === '' || $sourceHost !== $host) {
        throw new FxHttpException('bad_origin', 403);
    }
}

function fx_throttle(PDO $pdo, string $bucket, string $key, int $max, int $windowSeconds): void
{
    $stmt = $pdo->prepare('SELECT COUNT(*) FROM fx_attempts WHERE bucket = :b AND key_hash = :k AND created_at > (NOW() - INTERVAL ' . $windowSeconds . ' SECOND)');
    $stmt->execute(['b' => $bucket, 'k' => fx_hash($key)]);
    if ((int) $stmt->fetchColumn() >= $max) {
        throw new FxHttpException('too_many_attempts', 429);
    }
    $pdo->prepare('INSERT INTO fx_attempts (bucket, key_hash) VALUES (:b, :k)')->execute(['b' => $bucket, 'k' => fx_hash($key)]);
    if (random_int(1, 100) === 1) {
        $pdo->exec('DELETE FROM fx_attempts WHERE created_at < (NOW() - INTERVAL 2 DAY)');
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Sessoes
// ─────────────────────────────────────────────────────────────────────────

function fx_set_cookie(string $name, string $value, int $expires): void
{
    setcookie($name, $value, ['expires' => $expires, 'path' => '/', 'secure' => fx_is_https(), 'httponly' => true, 'samesite' => 'Lax']);
}

function fx_start_session(PDO $pdo, int $userId): void
{
    $token = bin2hex(random_bytes(32));
    $pdo->prepare(
        'INSERT INTO fx_sessions (user_id, token_hash, ip_hash, user_agent, last_seen_at, expires_at)
         VALUES (:u, :t, :ip, :ua, NOW(), (NOW() + INTERVAL ' . FX_SESSION_TTL . ' SECOND))'
    )->execute(['u' => $userId, 't' => hash('sha256', $token), 'ip' => fx_ip_hash(), 'ua' => mb_substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200)]);
    $pdo->prepare('UPDATE fx_users SET last_login_at = NOW() WHERE id = :id')->execute(['id' => $userId]);
    fx_set_cookie(FX_SESSION_COOKIE, $token, time() + FX_SESSION_TTL);
}

function fx_session_user_id(PDO $pdo): ?int
{
    static $resolved = false;
    static $userId = null;
    if ($resolved) {
        return $userId;
    }
    $resolved = true;
    $token = (string) ($_COOKIE[FX_SESSION_COOKIE] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/', $token)) {
        return null;
    }
    $stmt = $pdo->prepare('SELECT id, user_id, last_seen_at FROM fx_sessions WHERE token_hash = :t AND expires_at > NOW()');
    $stmt->execute(['t' => hash('sha256', $token)]);
    $session = $stmt->fetch();
    if (!$session) {
        return null;
    }
    if (strtotime((string) $session['last_seen_at'] . ' UTC') < time() - 3600) {
        $pdo->prepare('UPDATE fx_sessions SET last_seen_at = NOW(), expires_at = (NOW() + INTERVAL ' . FX_SESSION_TTL . ' SECOND) WHERE id = :id')
            ->execute(['id' => $session['id']]);
        fx_set_cookie(FX_SESSION_COOKIE, $token, time() + FX_SESSION_TTL);
    }
    return $userId = (int) $session['user_id'];
}

/** @return array<string, mixed>|null */
function fx_user_row(PDO $pdo, int $userId): ?array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_users WHERE id = :id');
    $stmt->execute(['id' => $userId]);
    return $stmt->fetch() ?: null;
}

/** @return array<string, mixed>|null usuario logado e verificado */
function fx_current_user(PDO $pdo): ?array
{
    $id = fx_session_user_id($pdo);
    $user = $id !== null ? fx_user_row($pdo, $id) : null;
    return ($user && $user['email_verified_at'] !== null) ? $user : null;
}

/** @return array<string, mixed> */
function fx_require_user(PDO $pdo): array
{
    return fx_current_user($pdo) ?? throw new FxHttpException('unauthorized', 401);
}

function fx_end_session(PDO $pdo): void
{
    $token = (string) ($_COOKIE[FX_SESSION_COOKIE] ?? '');
    if (preg_match('/^[a-f0-9]{64}$/', $token)) {
        $pdo->prepare('DELETE FROM fx_sessions WHERE token_hash = :t')->execute(['t' => hash('sha256', $token)]);
    }
    fx_set_cookie(FX_SESSION_COOKIE, '', time() - 3600);
}

function fx_is_admin(array $user): bool
{
    return $user['email_verified_at'] !== null
        && in_array(hash('sha256', strtolower((string) $user['email'])), fx_config()['admin_email_hashes'], true);
}

// ─────────────────────────────────────────────────────────────────────────
// Configuracoes (fx_settings). Segredos gravados com AES-256-GCM.
// ─────────────────────────────────────────────────────────────────────────

function fx_encrypt(string $plain, ?string $secret = null): string
{
    $key = hash('sha256', 'fx-settings|' . ($secret ?? fx_config()['secret']), true);
    $iv = random_bytes(12);
    $tag = '';
    $cipher = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
    if ($cipher === false) {
        throw new RuntimeException('Falha ao criptografar configuracao.');
    }
    return 'v1:' . base64_encode($iv . $tag . $cipher);
}

function fx_decrypt(string $stored, string $keyBinary): ?string
{
    $raw = str_starts_with($stored, 'v1:') ? base64_decode(substr($stored, 3), true) : false;
    if ($raw === false || strlen($raw) < 29) {
        return null;
    }
    $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $keyBinary, OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
    return $plain === false ? null : $plain;
}

/** @return array<string, array{value: string, is_secret: bool}> */
function fx_settings_raw(PDO $pdo, bool $refresh = false): array
{
    static $cache = null;
    if ($cache === null || $refresh) {
        $cache = [];
        foreach ($pdo->query('SELECT name, value, is_secret FROM fx_settings') as $row) {
            $cache[$row['name']] = ['value' => (string) $row['value'], 'is_secret' => (bool) $row['is_secret']];
        }
    }
    return $cache;
}

function fx_setting(PDO $pdo, string $name): string
{
    $all = fx_settings_raw($pdo);
    if (!isset($all[$name])) {
        return FX_SETTING_DEFAULTS[$name] ?? '';
    }
    if ($all[$name]['is_secret']) {
        return fx_decrypt($all[$name]['value'], hash('sha256', 'fx-settings|' . fx_config()['secret'], true)) ?? '';
    }
    return $all[$name]['value'];
}

function fx_setting_set(PDO $pdo, string $name, string $value, bool $secret = false): void
{
    $pdo->prepare(
        'INSERT INTO fx_settings (name, value, is_secret) VALUES (:n, :v, :s) ON DUPLICATE KEY UPDATE value = VALUES(value), is_secret = VALUES(is_secret)'
    )->execute(['n' => $name, 'v' => $secret && $value !== '' ? fx_encrypt($value) : $value, 's' => $secret ? 1 : 0]);
    fx_settings_raw($pdo, true);
}

/**
 * Chave da Anthropic: a colada no admin do Fluxo91; se nao houver, reaproveita a do Quosheets (mesmo dono, mesmo banco),
 * abrindo-a com o segredo do Quosheets. Assim o dono nao precisa colar a mesma chave duas vezes.
 * @return array{key: string, source: string}
 */
function fx_anthropic_key(PDO $pdo): array
{
    $own = fx_setting($pdo, 'anthropic_api_key');
    if ($own !== '') {
        return ['key' => $own, 'source' => 'fluxo'];
    }
    try {
        $qsConfigPath = __DIR__ . '/../quosheets/config.php';
        if (is_file($qsConfigPath)) {
            $qsSecret = (string) ((require $qsConfigPath)['secret'] ?? '');
            $stored = $pdo->query("SELECT value FROM qs_settings WHERE name = 'anthropic_api_key' AND is_secret = 1")->fetchColumn();
            if ($qsSecret !== '' && is_string($stored) && $stored !== '') {
                $plain = fx_decrypt($stored, hash('sha256', 'qs-settings|' . $qsSecret, true));
                if ($plain !== null && $plain !== '') {
                    return ['key' => $plain, 'source' => 'quosheets'];
                }
            }
        }
    } catch (Throwable) {
        // sem Quosheets configurado: segue sem chave
    }
    return ['key' => '', 'source' => ''];
}

// ─────────────────────────────────────────────────────────────────────────
// Espacos (compartilhamento) e permissoes
// ─────────────────────────────────────────────────────────────────────────

/** Papel do usuario no espaco, ou null se nao for membro. */
function fx_space_role(PDO $pdo, int $userId, int $spaceId): ?string
{
    $stmt = $pdo->prepare('SELECT role FROM fx_members WHERE space_id = :s AND user_id = :u');
    $stmt->execute(['s' => $spaceId, 'u' => $userId]);
    $role = $stmt->fetchColumn();
    return is_string($role) ? $role : null;
}

/**
 * Espaco em que a requisicao opera: o informado (space_id) ou o ativo do usuario. Exige papel minimo.
 * @return array{id: int, role: string}
 */
function fx_space_access(PDO $pdo, array $user, string $minRole = 'viewer', mixed $requested = null): array
{
    $explicit = fx_int($requested ?? (fx_input()['space_id'] ?? $_GET['space_id'] ?? null));
    $spaceId = $explicit ?? (int) ($user['active_space_id'] ?? 0);
    $role = $spaceId > 0 ? fx_space_role($pdo, (int) $user['id'], $spaceId) : null;
    if ($role === null && $explicit !== null) {
        throw new FxHttpException('forbidden', 403);
    }
    if ($role === null) {
        // Espaco ativo apagado/saiu: cai no primeiro espaco do usuario.
        $stmt = $pdo->prepare('SELECT space_id, role FROM fx_members WHERE user_id = :u ORDER BY created_at LIMIT 1');
        $stmt->execute(['u' => $user['id']]);
        $first = $stmt->fetch();
        if (!$first) {
            throw new FxHttpException('no_space', 404);
        }
        $spaceId = (int) $first['space_id'];
        $role = (string) $first['role'];
        $pdo->prepare('UPDATE fx_users SET active_space_id = :s WHERE id = :u')->execute(['s' => $spaceId, 'u' => $user['id']]);
    }
    if ((FX_ROLES[$role] ?? 0) < (FX_ROLES[$minRole] ?? 9)) {
        throw new FxHttpException('forbidden', 403);
    }
    return ['id' => $spaceId, 'role' => $role];
}

/** Categorias padrao de um espaco novo. */
const FX_DEFAULT_CATEGORIES = [
    ['expense', 'Mercado', 'shopping-cart', '#3E8E41'],
    ['expense', 'Restaurantes e delivery', 'utensils', '#E07A2F'],
    ['expense', 'Moradia', 'house', '#5B6CD9'],
    ['expense', 'Contas da casa', 'zap', '#D4A72C'],
    ['expense', 'Transporte', 'car', '#2E8FB8'],
    ['expense', 'Saúde', 'heart-pulse', '#D9485F'],
    ['expense', 'Educação', 'graduation-cap', '#7A5BD9'],
    ['expense', 'Lazer', 'ticket', '#C2549F'],
    ['expense', 'Compras', 'shopping-bag', '#B0623B'],
    ['expense', 'Assinaturas', 'repeat', '#4F7CAC'],
    ['expense', 'Cuidados pessoais', 'sparkles', '#C77D9B'],
    ['expense', 'Pets', 'paw-print', '#8C6B3F'],
    ['expense', 'Impostos e taxas', 'landmark', '#6B7280'],
    ['expense', 'Empréstimos e financiamentos', 'hand-coins', '#9A4B4B'],
    ['expense', 'Presentes e doações', 'gift', '#B8577A'],
    ['expense', 'Outros gastos', 'circle-ellipsis', '#8A8B84'],
    ['income', 'Salário', 'briefcase', '#2F8F5B'],
    ['income', 'Empresa / pró-labore', 'building-2', '#3A7D7C'],
    ['income', 'Freelance e serviços', 'laptop', '#4A7FB5'],
    ['income', 'Vendas', 'store', '#7C8B32'],
    ['income', 'Rendimentos', 'trending-up', '#2C7A4B'],
    ['income', 'Reembolsos', 'rotate-ccw', '#5A8A9A'],
    ['income', 'Presentes recebidos', 'gift', '#B8577A'],
    ['income', 'Outras receitas', 'circle-plus', '#6E8B6E'],
];

function fx_create_space(PDO $pdo, int $userId, string $name): int
{
    $pdo->prepare('INSERT INTO fx_spaces (name, created_by) VALUES (:n, :u)')->execute(['n' => $name, 'u' => $userId]);
    $spaceId = (int) $pdo->lastInsertId();
    $pdo->prepare("INSERT INTO fx_members (space_id, user_id, role) VALUES (:s, :u, 'owner')")->execute(['s' => $spaceId, 'u' => $userId]);
    $insert = $pdo->prepare('INSERT INTO fx_categories (space_id, name, kind, icon, color, sort) VALUES (:s, :n, :k, :i, :c, :o)');
    foreach (FX_DEFAULT_CATEGORIES as $i => [$kind, $catName, $icon, $color]) {
        $insert->execute(['s' => $spaceId, 'n' => $catName, 'k' => $kind, 'i' => $icon, 'c' => $color, 'o' => $i]);
    }
    return $spaceId;
}

// ─────────────────────────────────────────────────────────────────────────
// Dinheiro e datas
// ─────────────────────────────────────────────────────────────────────────

/** Valor em centavos vindo da API (inteiro). */
function fx_cents(mixed $value, bool $allowNegative = false): int
{
    $cents = fx_int($value);
    if ($cents === null || abs($cents) > 99_999_999_999 || (!$allowNegative && $cents < 0)) {
        throw new FxHttpException('invalid_amount', 422);
    }
    return $cents;
}

function fx_dec(int $cents): string
{
    return number_format($cents / 100, 2, '.', '');
}

function fx_to_cents(mixed $decimal): int
{
    return (int) round(((float) $decimal) * 100);
}

function fx_date(mixed $value, bool $required = true): ?string
{
    $value = fx_str($value, 10);
    if ($value === '' && !$required) {
        return null;
    }
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1]) || (int) $m[1] < 1990 || (int) $m[1] > 2100) {
        throw new FxHttpException('invalid_date', 422);
    }
    return $value;
}

function fx_month(mixed $value): string
{
    $value = fx_str($value, 7);
    if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $value)) {
        throw new FxHttpException('invalid_month', 422);
    }
    return $value;
}

/** Data de hoje no fuso do Brasil (lembretes e "hoje" seguem o horario local dos usuarios). */
function fx_today(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('America/Sao_Paulo')))->format('Y-m-d');
}

function fx_add_months(string $ymd, int $months, ?int $day = null): string
{
    $d = new DateTimeImmutable(substr($ymd, 0, 10));
    $first = $d->modify('first day of this month')->modify(($months >= 0 ? '+' : '') . $months . ' month');
    $want = $day ?? (int) $d->format('d');
    return $first->format('Y-m-') . str_pad((string) min($want, (int) $first->format('t')), 2, '0', STR_PAD_LEFT);
}

/** Texto normalizado para comparar descricoes (sem acento, numeros soltos e pontuacao). */
function fx_norm(string $text): string
{
    $t = mb_strtolower($text);
    $t = strtr($t, ['á' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'é' => 'e', 'ê' => 'e', 'è' => 'e', 'í' => 'i', 'ì' => 'i', 'ó' => 'o', 'ô' => 'o', 'õ' => 'o', 'ò' => 'o', 'ú' => 'u', 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n']);
    $t = preg_replace('/[^a-z0-9 ]+/', ' ', $t) ?? '';
    return trim(preg_replace('/\s+/', ' ', $t) ?? '');
}

/** Roda $fn depois de entregar a resposta ao navegador (tarefas oportunistas, como lembretes). */
function fx_after_response(callable $fn): void
{
    register_shutdown_function(static function () use ($fn): void {
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            litespeed_finish_request();
        }
        try {
            $fn();
        } catch (Throwable $e) {
            error_log('fluxo after_response: ' . $e->getMessage());
        }
    });
}
