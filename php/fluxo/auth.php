<?php
declare(strict_types=1);

/** Cadastro, verificacao por codigo, login, redefinicao de senha, perfil e exclusao de conta. */

const FX_CODE_TTL_MINUTES = 30;
const FX_CODE_MAX_ATTEMPTS = 5;
const FX_CODE_RESEND_SECONDS = 45;

function fx_email(mixed $value): string
{
    $email = strtolower(fx_str($value, 190));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        throw new FxHttpException('invalid_email', 422);
    }
    return $email;
}

function fx_password(mixed $value): string
{
    $password = is_string($value) ? $value : '';
    if (mb_strlen($password) < 8 || strlen($password) > 200) {
        throw new FxHttpException('weak_password', 422);
    }
    return $password;
}

/** @return array<string, mixed>|null */
function fx_user_by_email(PDO $pdo, string $email): ?array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_users WHERE email = :e');
    $stmt->execute(['e' => $email]);
    return $stmt->fetch() ?: null;
}

/** Gera e envia um codigo novo. Codigo que nao chega nao conta no limite e nao derruba o anterior. */
function fx_issue_code(PDO $pdo, array $user): void
{
    $stmt = $pdo->prepare('SELECT TIMESTAMPDIFF(SECOND, created_at, NOW()) FROM fx_codes WHERE user_id = :u ORDER BY id DESC LIMIT 1');
    $stmt->execute(['u' => $user['id']]);
    $age = $stmt->fetchColumn();
    if ($age !== false && (int) $age < FX_CODE_RESEND_SECONDS) {
        throw new FxHttpException('code_cooldown', 429, ['retry_after' => FX_CODE_RESEND_SECONDS - (int) $age]);
    }
    $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $pdo->prepare('INSERT INTO fx_codes (user_id, code_hash, expires_at) VALUES (:u, :h, (NOW() + INTERVAL ' . FX_CODE_TTL_MINUTES . ' MINUTE))')
        ->execute(['u' => $user['id'], 'h' => fx_hash('code|' . $user['id'] . '|' . $code)]);
    $codeId = (int) $pdo->lastInsertId();
    try {
        fx_send_code_email((string) $user['email'], (string) $user['name'], $code);
    } catch (Throwable $e) {
        $pdo->prepare('DELETE FROM fx_codes WHERE id = :id')->execute(['id' => $codeId]);
        error_log('fluxo mail (code) failed: ' . $e->getMessage());
        throw new FxHttpException('mail_failed', 502);
    }
    $pdo->prepare('UPDATE fx_codes SET attempts = ' . FX_CODE_MAX_ATTEMPTS . ' WHERE user_id = :u AND id <> :id')->execute(['u' => $user['id'], 'id' => $codeId]);
}

/** @return array<string, mixed> */
function fx_me_payload(PDO $pdo, array $user): array
{
    $space = fx_space_access($pdo, $user);
    $stmt = $pdo->prepare(
        'SELECT s.id, s.name, s.currency, m.role, (SELECT COUNT(*) FROM fx_members m2 WHERE m2.space_id = s.id) AS members
         FROM fx_spaces s JOIN fx_members m ON m.space_id = s.id AND m.user_id = :u ORDER BY s.created_at, s.id'
    );
    $stmt->execute(['u' => $user['id']]);
    $spaces = array_map(static fn(array $s): array => [
        'id' => (int) $s['id'], 'name' => $s['name'], 'currency' => $s['currency'], 'role' => $s['role'], 'members' => (int) $s['members'],
    ], $stmt->fetchAll());
    $user = fx_user_row($pdo, (int) $user['id']) ?? $user;
    return [
        'user' => [
            'id' => (int) $user['id'],
            'name' => $user['name'],
            'email' => $user['email'],
            'notify_email' => (bool) $user['notify_email'],
            'notify_telegram' => (bool) $user['notify_telegram'],
            'remind_days' => (int) $user['remind_days'],
            'telegram' => ['linked' => $user['telegram_chat_id'] !== null, 'username' => $user['telegram_username']],
            'is_admin' => fx_is_admin($user),
        ],
        'spaces' => $spaces,
        'space_id' => $space['id'],
        'telegram_bot' => fx_setting($pdo, 'telegram_bot_username'),
    ];
}

function fx_action_signup(PDO $pdo): array
{
    $in = fx_input();
    fx_throttle($pdo, 'signup', fx_ip_hash(), 10, 3600);
    $name = fx_str($in['name'] ?? '', 120);
    $email = fx_email($in['email'] ?? '');
    $password = fx_password($in['password'] ?? '');
    if ($name === '') {
        throw new FxHttpException('name_required', 422);
    }
    $user = fx_user_by_email($pdo, $email);
    if ($user && $user['email_verified_at'] !== null) {
        throw new FxHttpException('email_taken', 409);
    }
    $hash = password_hash($password, PASSWORD_DEFAULT);
    if ($user) {
        $pdo->prepare('UPDATE fx_users SET name = :n, password_hash = :p WHERE id = :id')->execute(['n' => $name, 'p' => $hash, 'id' => $user['id']]);
    } else {
        $pdo->prepare('INSERT INTO fx_users (email, name, password_hash) VALUES (:e, :n, :p)')->execute(['e' => $email, 'n' => $name, 'p' => $hash]);
    }
    $user = fx_user_by_email($pdo, $email);
    fx_issue_code($pdo, $user);
    return ['ok' => true, 'email' => $email];
}

function fx_action_verify(PDO $pdo): array
{
    $in = fx_input();
    $email = fx_email($in['email'] ?? '');
    $code = preg_replace('/\D/', '', (string) ($in['code'] ?? '')) ?? '';
    fx_throttle($pdo, 'verify', fx_ip_hash(), 30, 900);
    $user = fx_user_by_email($pdo, $email);
    if (!$user || strlen($code) !== 6) {
        throw new FxHttpException('invalid_code', 422);
    }
    $stmt = $pdo->prepare('SELECT id, code_hash, attempts FROM fx_codes WHERE user_id = :u AND expires_at > NOW() ORDER BY id DESC LIMIT 1');
    $stmt->execute(['u' => $user['id']]);
    $row = $stmt->fetch();
    if (!$row || (int) $row['attempts'] >= FX_CODE_MAX_ATTEMPTS) {
        throw new FxHttpException('code_expired', 422);
    }
    if (!hash_equals((string) $row['code_hash'], fx_hash('code|' . $user['id'] . '|' . $code))) {
        $pdo->prepare('UPDATE fx_codes SET attempts = attempts + 1 WHERE id = :id')->execute(['id' => $row['id']]);
        throw new FxHttpException('invalid_code', 422);
    }
    $pdo->prepare('DELETE FROM fx_codes WHERE user_id = :u')->execute(['u' => $user['id']]);
    if ($user['email_verified_at'] === null) {
        $pdo->prepare('UPDATE fx_users SET email_verified_at = NOW() WHERE id = :id')->execute(['id' => $user['id']]);
    }
    $has = $pdo->prepare('SELECT COUNT(*) FROM fx_members WHERE user_id = :u');
    $has->execute(['u' => $user['id']]);
    if ((int) $has->fetchColumn() === 0) {
        $spaceId = fx_create_space($pdo, (int) $user['id'], 'Pessoal');
        $pdo->prepare('UPDATE fx_users SET active_space_id = :s WHERE id = :id')->execute(['s' => $spaceId, 'id' => $user['id']]);
    }
    fx_start_session($pdo, (int) $user['id']);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $user['id']));
}

function fx_action_resend_code(PDO $pdo): array
{
    $email = fx_email(fx_input()['email'] ?? '');
    fx_throttle($pdo, 'resend', fx_ip_hash(), 12, 3600);
    $user = fx_user_by_email($pdo, $email);
    if ($user && $user['email_verified_at'] === null) {
        fx_issue_code($pdo, $user);
    }
    return ['ok' => true];
}

function fx_action_login(PDO $pdo): array
{
    $in = fx_input();
    $email = fx_email($in['email'] ?? '');
    $password = is_string($in['password'] ?? null) ? $in['password'] : '';
    fx_throttle($pdo, 'login', fx_ip_hash() . '|' . $email, 10, 900);
    $user = fx_user_by_email($pdo, $email);
    if (!$user || !password_verify($password, (string) $user['password_hash'])) {
        throw new FxHttpException('invalid_credentials', 401);
    }
    if ($user['email_verified_at'] === null) {
        try {
            fx_issue_code($pdo, $user);
        } catch (FxHttpException $e) {
            if ($e->errorCode !== 'code_cooldown') {
                throw $e;
            }
        }
        throw new FxHttpException('not_verified', 409, ['email' => $email]);
    }
    if (password_needs_rehash((string) $user['password_hash'], PASSWORD_DEFAULT)) {
        $pdo->prepare('UPDATE fx_users SET password_hash = :p WHERE id = :id')->execute(['p' => password_hash($password, PASSWORD_DEFAULT), 'id' => $user['id']]);
    }
    fx_start_session($pdo, (int) $user['id']);
    return fx_me_payload($pdo, $user);
}

function fx_action_logout(PDO $pdo): array
{
    fx_end_session($pdo);
    return ['ok' => true];
}

function fx_action_forgot(PDO $pdo): array
{
    $email = fx_email(fx_input()['email'] ?? '');
    fx_throttle($pdo, 'forgot', fx_ip_hash(), 8, 3600);
    $user = fx_user_by_email($pdo, $email);
    if ($user && $user['email_verified_at'] !== null) {
        $token = bin2hex(random_bytes(24));
        $pdo->prepare('INSERT INTO fx_resets (user_id, token_hash, expires_at) VALUES (:u, :t, (NOW() + INTERVAL 1 HOUR))')
            ->execute(['u' => $user['id'], 't' => hash('sha256', $token)]);
        try {
            fx_send_reset_email($email, (string) $user['name'], fx_url('app/redefinir?token=' . $token));
        } catch (Throwable $e) {
            error_log('fluxo mail (reset) failed: ' . $e->getMessage());
            throw new FxHttpException('mail_failed', 502);
        }
    }
    return ['ok' => true];
}

function fx_action_reset_password(PDO $pdo): array
{
    $in = fx_input();
    $token = fx_str($in['token'] ?? '', 64);
    $password = fx_password($in['password'] ?? '');
    fx_throttle($pdo, 'reset', fx_ip_hash(), 20, 3600);
    $stmt = $pdo->prepare('SELECT id, user_id FROM fx_resets WHERE token_hash = :t AND used_at IS NULL AND expires_at > NOW()');
    $stmt->execute(['t' => hash('sha256', $token)]);
    $reset = $stmt->fetch();
    if (!$reset) {
        throw new FxHttpException('invalid_token', 422);
    }
    $pdo->prepare('UPDATE fx_users SET password_hash = :p WHERE id = :id')->execute(['p' => password_hash($password, PASSWORD_DEFAULT), 'id' => $reset['user_id']]);
    $pdo->prepare('UPDATE fx_resets SET used_at = NOW() WHERE id = :id')->execute(['id' => $reset['id']]);
    $pdo->prepare('DELETE FROM fx_sessions WHERE user_id = :u')->execute(['u' => $reset['user_id']]);
    fx_start_session($pdo, (int) $reset['user_id']);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $reset['user_id']));
}

function fx_action_me(PDO $pdo): array
{
    $user = fx_current_user($pdo);
    return $user ? fx_me_payload($pdo, $user) : ['user' => null];
}

function fx_action_update_profile(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $in = fx_input();
    $name = array_key_exists('name', $in) ? fx_str($in['name'], 120) : (string) $user['name'];
    if ($name === '') {
        throw new FxHttpException('name_required', 422);
    }
    $remind = array_key_exists('remind_days', $in) ? max(0, min(15, (int) fx_int($in['remind_days']))) : (int) $user['remind_days'];
    $pdo->prepare('UPDATE fx_users SET name = :n, notify_email = :ne, notify_telegram = :nt, remind_days = :r WHERE id = :id')->execute([
        'n' => $name,
        'ne' => array_key_exists('notify_email', $in) ? (fx_bool($in['notify_email']) ? 1 : 0) : (int) $user['notify_email'],
        'nt' => array_key_exists('notify_telegram', $in) ? (fx_bool($in['notify_telegram']) ? 1 : 0) : (int) $user['notify_telegram'],
        'r' => $remind,
        'id' => $user['id'],
    ]);
    return fx_me_payload($pdo, $user);
}

function fx_action_change_password(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $in = fx_input();
    fx_throttle($pdo, 'chpass', (string) $user['id'], 10, 3600);
    if (!password_verify((string) ($in['current'] ?? ''), (string) $user['password_hash'])) {
        throw new FxHttpException('invalid_credentials', 401);
    }
    $pdo->prepare('UPDATE fx_users SET password_hash = :p WHERE id = :id')->execute(['p' => password_hash(fx_password($in['password'] ?? ''), PASSWORD_DEFAULT), 'id' => $user['id']]);
    $current = hash('sha256', (string) ($_COOKIE[FX_SESSION_COOKIE] ?? ''));
    $pdo->prepare('DELETE FROM fx_sessions WHERE user_id = :u AND token_hash <> :t')->execute(['u' => $user['id'], 't' => $current]);
    return ['ok' => true];
}

/**
 * Exclui a conta. Espacos em que a pessoa e a unica integrante sao apagados (com todos os dados); nos compartilhados,
 * a posse passa para o integrante mais antigo e os dados continuam com o grupo.
 */
function fx_action_delete_account(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    if (!password_verify((string) (fx_input()['password'] ?? ''), (string) $user['password_hash'])) {
        throw new FxHttpException('invalid_credentials', 401);
    }
    $stmt = $pdo->prepare('SELECT space_id, role FROM fx_members WHERE user_id = :u');
    $stmt->execute(['u' => $user['id']]);
    foreach ($stmt->fetchAll() as $membership) {
        $others = $pdo->prepare('SELECT user_id, role FROM fx_members WHERE space_id = :s AND user_id <> :u ORDER BY (role = \'owner\') DESC, (role = \'editor\') DESC, created_at');
        $others->execute(['s' => $membership['space_id'], 'u' => $user['id']]);
        $next = $others->fetch();
        if (!$next) {
            $pdo->prepare('DELETE FROM fx_spaces WHERE id = :s')->execute(['s' => $membership['space_id']]);
        } elseif ($membership['role'] === 'owner') {
            $pdo->prepare("UPDATE fx_members SET role = 'owner' WHERE space_id = :s AND user_id = :u")->execute(['s' => $membership['space_id'], 'u' => $next['user_id']]);
        }
    }
    $pdo->prepare('DELETE FROM fx_users WHERE id = :id')->execute(['id' => $user['id']]);
    fx_set_cookie(FX_SESSION_COOKIE, '', time() - 3600);
    return ['ok' => true];
}
