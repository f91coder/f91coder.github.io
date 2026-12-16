<?php
declare(strict_types=1);

/**
 * TEMPORARIO (sera removido logo apos o uso): cria um usuario ja verificado para o teste automatizado da API
 * em producao. Protegido por token (so o hash fica no repositorio). O proprio teste apaga a conta no final.
 */

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/auth.php';

if (!hash_equals('0351c5bc094a5b7d6f9341fff1257b2c6bd976ec9f6de286d82604a9773d93a2', hash('sha256', (string) ($_GET['t'] ?? '')))) {
    http_response_code(404);
    exit;
}

if (($_GET['mode'] ?? '') === 'log') {
    // Ultimas linhas do log do PHP que sao do Fluxo (mensagens de erro da API, sem dados de usuarios).
    $file = (string) ini_get('error_log');
    $lines = [];
    if ($file !== '' && is_readable($file)) {
        $fh = fopen($file, 'rb');
        fseek($fh, max(0, filesize($file) - 400000));
        foreach (explode("\n", (string) stream_get_contents($fh)) as $line) {
            if (str_contains($line, 'fluxo')) {
                $lines[] = mb_substr($line, 0, 600);
            }
        }
        fclose($fh);
    }
    $schema = null;
    try {
        $schema = fx_pdo()->query("SELECT value FROM fx_settings WHERE name = 'schema_version'")->fetchColumn();
    } catch (Throwable $e) {
        $schema = 'erro: ' . $e->getMessage();
    }
    fx_json(['log_file' => $file !== '' ? basename($file) : null, 'readable' => $file !== '' && is_readable($file), 'schema' => $schema, 'expected' => FX_SCHEMA_VERSION, 'lines' => array_slice($lines, -40)]);
}

try {
    $pdo = fx_pdo();
    $email ='smoke-' . bin2hex(random_bytes(4)) . '@f91.tech';
    $password = bin2hex(random_bytes(12));
    $pdo->prepare('INSERT INTO fx_users (email, name, password_hash, email_verified_at) VALUES (:e, :n, :p, NOW())')
        ->execute(['e' => $email, 'n' => 'Teste automatico', 'p' => password_hash($password, PASSWORD_DEFAULT)]);
    $userId = (int) $pdo->lastInsertId();
    $spaceId = fx_create_space($pdo, $userId, 'Pessoal');
    $pdo->prepare('UPDATE fx_users SET active_space_id = :s, notify_email = 0, notify_telegram = 0 WHERE id = :id')->execute(['s' => $spaceId, 'id' => $userId]);
    $db = $pdo->query('SELECT VERSION() AS v, @@collation_connection AS c, @@collation_database AS d')->fetch();
    fx_json(['email' => $email, 'password' => $password, 'db' => $db]);
} catch (Throwable $e) {
    fx_json(['error' => $e->getMessage()], 500);
}
