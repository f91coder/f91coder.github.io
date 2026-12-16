<?php
declare(strict_types=1);

/**
 * Configuracao do Fluxo91 (controle financeiro pessoal).
 *
 * Banco: o mesmo do FPV/Quosheets (tabelas com prefixo fx_). As credenciais vem de php/fpv/config.php, que no
 * servidor ja le php/fpv/config.local.php. Chaves de API (Anthropic, bot do Telegram) ficam criptografadas em
 * fx_settings e sao coladas no painel /fluxo91/app/admin. config.local.php (gitignored) so serve para dev/testes.
 */

$fpv = require __DIR__ . '/../fpv/config.php';

$config = [
    'app_name' => 'Fluxo91',
    'db' => [
        'host' => $fpv['host'],
        'port' => $fpv['port'],
        'database' => $fpv['database'],
        'username' => $fpv['username'],
        'password' => $fpv['password'],
    ],
    // Hash de IP/codigos e chave dos settings criptografados. Mistura o pepper com a senha do banco (que so existe
    // no config.local.php do servidor). Se a senha do banco mudar, as chaves coladas no admin precisam ser coladas de novo.
    'secret' => hash('sha256', 'fluxo|' . ($fpv['ip_hash_pepper'] ?? '') . '|' . ($fpv['password'] ?? '')),
    'site_url' => 'https://www.f91.tech',
    'base_path' => '/fluxo91',
    // Contas com estes e-mails (sha256 do e-mail em minusculas), depois de verificadas, administram o produto.
    'admin_email_hashes' => [
        '0c382d500b71b4ea895141d3230a7926259a9c0930a21bf4d73b6c7912448d46',
        'eab11c64542edd1b7e840ed1d9cafdfb63cd29e6e3c9753bd1a92991b85f163c',
        '333e8b73c314e325b33cda7251678627a9150de2f867cce580c27dd5cc9d4532',
    ],
    // Destinos das chamadas externas (sobrescritos so em testes locais).
    'anthropic_base_url' => null,
    'telegram_api_base' => 'https://api.telegram.org',
    'mail_enabled' => true,
    'mail_log' => '',
];

$localPath = __DIR__ . '/config.local.php';
if (is_file($localPath)) {
    $local = include $localPath;
    if (is_array($local)) {
        $config = array_replace_recursive($config, $local);
    }
}

return $config;
