<?php
declare(strict_types=1);

/**
 * Rotina dos lembretes. Pode ser chamada:
 *  - pelo agendamento do GitHub Actions (.github/workflows/fluxo-cron.yml) via HTTP;
 *  - por um cron da hospedagem: php /caminho/public_html/php/fluxo/cron.php
 * E idempotente e se limita a uma execucao a cada 4 minutos, entao chamar a mais nao causa efeito.
 */

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/mail.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/finance.php';
require_once __DIR__ . '/notify.php';

try {
    $result = fx_cron_run(fx_pdo(), PHP_SAPI === 'cli');
    if (PHP_SAPI === 'cli') {
        echo json_encode($result), PHP_EOL;
        exit(0);
    }
    fx_json(['ok' => true] + $result);
} catch (Throwable $e) {
    error_log('fluxo cron: ' . $e->getMessage());
    if (PHP_SAPI === 'cli') {
        fwrite(STDERR, $e->getMessage() . PHP_EOL);
        exit(1);
    }
    fx_json(['error' => 'server_error'], 500);
}
