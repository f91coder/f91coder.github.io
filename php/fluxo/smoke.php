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

try {
    $pdo = fx_pdo();
    $email = 'smoke-' . bin2hex(random_bytes(4)) . '@f91.tech';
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
