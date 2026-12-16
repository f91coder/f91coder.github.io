<?php
declare(strict_types=1);

/** Webhook do bot do Telegram (configurado automaticamente quando o admin cola o token). */

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/mail.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/finance.php';
require_once __DIR__ . '/notify.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || !hash_equals(fx_tg_secret(), (string) ($_SERVER['HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN'] ?? ''))) {
    http_response_code(403);
    exit;
}
try {
    $update = json_decode((string) file_get_contents('php://input'), true);
    if (is_array($update)) {
        fx_telegram_webhook(fx_pdo(), $update);
    }
} catch (Throwable $e) {
    error_log('fluxo telegram webhook: ' . $e->getMessage());
}
http_response_code(200);
header('Content-Type: application/json');
echo '{"ok":true}';
