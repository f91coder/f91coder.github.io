<?php
declare(strict_types=1);

/**
 * TEMPORARIO (sera removido logo apos o uso): diagnostico do acesso de administrador e configuracao do bot
 * do Telegram. Protegido por token (so o hash fica no repositorio). Nao mostra e-mails completos.
 */

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/notify.php';

if (!hash_equals('3e2a9b4e16b2a3131686ab2182dfda80258bbe53e71747719610179fe8e76777', hash('sha256', (string) ($_GET['t'] ?? '')))) {
    http_response_code(404);
    exit;
}

$pdo = fx_pdo();
$mask = static function (string $email): string {
    [$local, $domain] = array_pad(explode('@', $email, 2), 2, '');
    return mb_substr($local, 0, 3) . '***@' . $domain . ' (' . mb_strlen($local) . ' letras antes do @)';
};

if (($_GET['mode'] ?? '') === 'users') {
    $out = [];
    foreach ($pdo->query('SELECT * FROM fx_users ORDER BY id')->fetchAll() as $u) {
        $email = (string) $u['email'];
        $out[] = [
            'id' => (int) $u['id'],
            'email' => $mask($email),
            'verified' => $u['email_verified_at'] !== null,
            'admin' => fx_is_admin($u),
            'admin_if_trimmed' => in_array(hash('sha256', strtolower(trim($email))), fx_config()['admin_email_hashes'], true),
            'created_at' => $u['created_at'] ?? null,
        ];
    }
    fx_json(['users' => $out]);
}

if (($_GET['mode'] ?? '') === 'telegram' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $token = trim((string) ($_POST['token'] ?? ''));
    if (!preg_match('/^\d{5,15}:[A-Za-z0-9_\-]{30,60}$/', $token)) {
        fx_json(['error' => 'invalid_token'], 422);
    }
    $me = fx_tg_call($token, 'getMe');
    if (!($me['ok'] ?? false)) {
        fx_json(['error' => 'telegram_bad_token'], 422);
    }
    $hook = fx_tg_call($token, 'setWebhook', [
        'url' => fx_origin() . '/php/fluxo/telegram.php',
        'secret_token' => fx_tg_secret(),
        'allowed_updates' => ['message'],
        'drop_pending_updates' => true,
    ]);
    if (!($hook['ok'] ?? false)) {
        fx_json(['error' => 'telegram_webhook_failed', 'detail' => (string) ($hook['description'] ?? '')], 502);
    }
    fx_tg_call($token, 'setMyCommands', ['commands' => [
        ['command' => 'proximos', 'description' => 'Vencimentos dos próximos dias'],
        ['command' => 'desconectar', 'description' => 'Parar os lembretes neste chat'],
    ]]);
    fx_setting_set($pdo, 'telegram_bot_token', $token, true);
    fx_setting_set($pdo, 'telegram_bot_username', (string) ($me['result']['username'] ?? ''));
    $info = fx_tg_call($token, 'getWebhookInfo');
    fx_json(['ok' => true, 'bot' => $me['result']['username'] ?? null, 'webhook' => $info['result']['url'] ?? null, 'pending' => $info['result']['pending_update_count'] ?? null]);
}

if (($_GET['mode'] ?? '') === 'hash') {
    // Hash (sha256 do e-mail em minusculas) de uma conta, para entrar na lista de administradores do config.
    $stmt = $pdo->prepare('SELECT email FROM fx_users WHERE id = :id AND email_verified_at IS NOT NULL');
    $stmt->execute(['id' => (int) ($_GET['id'] ?? 0)]);
    $email = $stmt->fetchColumn();
    fx_json(['hash' => is_string($email) ? hash('sha256', strtolower($email)) : null]);
}

if (($_GET['mode'] ?? '') === 'cleanup' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    // Apaga so as contas que sobraram do teste automatizado em producao (smoke...@f91.tech) e os espacos so delas.
    $removed = 0;
    foreach ($pdo->query("SELECT id, email FROM fx_users WHERE email LIKE 'smoke%@f91.tech'")->fetchAll() as $u) {
        $stmt = $pdo->prepare('SELECT space_id FROM fx_members WHERE user_id = :u');
        $stmt->execute(['u' => $u['id']]);
        foreach ($stmt->fetchAll() as $m) {
            $others = $pdo->prepare('SELECT COUNT(*) FROM fx_members WHERE space_id = :s AND user_id <> :u');
            $others->execute(['s' => $m['space_id'], 'u' => $u['id']]);
            if ((int) $others->fetchColumn() === 0) {
                $pdo->prepare('DELETE FROM fx_spaces WHERE id = :s')->execute(['s' => $m['space_id']]);
            }
        }
        $pdo->prepare('DELETE FROM fx_users WHERE id = :id')->execute(['id' => $u['id']]);
        $removed++;
    }
    fx_json(['removed' => $removed]);
}

fx_json(['error' => 'unknown_mode'], 400);
