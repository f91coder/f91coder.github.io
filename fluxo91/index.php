<?php
declare(strict_types=1);

/**
 * Roteador do Fluxo91 (https://www.f91.tech/fluxo91).
 *   /fluxo91/                 pagina de apresentacao
 *   /fluxo91/app/...          o app (SPA; login, cadastro e convites tambem ficam em /fluxo91/app/...)
 *   /fluxo91/privacidade      privacidade e termos
 */

require_once __DIR__ . '/../php/fluxo/bootstrap.php';

$nonce = base64_encode(random_bytes(16));
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()');
// pdf.js (leitor de extratos) vem do cdnjs e roda num worker criado a partir de blob.
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-$nonce' https://cdnjs.cloudflare.com; "
    . "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; "
    . "connect-src 'self' https://cdnjs.cloudflare.com; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");

$base = (string) fx_config()['base_path'];
$route = trim((string) ($_GET['route'] ?? ''), '/');
$segments = $route === '' ? [] : explode('/', $route);
$page = $segments[0] ?? '';

/** Versao do arquivo (para furar o cache do navegador quando muda). */
function fx_asset(string $path): string
{
    $file = __DIR__ . '/assets/' . $path;
    return fx_config()['base_path'] . '/assets/' . $path . '?v=' . (is_file($file) ? filemtime($file) : '1');
}

/** @param array<string, mixed> $vars */
function fx_page(string $template, array $vars = []): never
{
    extract($vars, EXTR_SKIP);
    require __DIR__ . '/pages/' . $template . '.php';
    exit;
}

switch ($page) {
    case '':
        header('Cache-Control: no-cache');
        fx_page('landing', ['nonce' => $nonce, 'base' => $base, 'loggedIn' => isset($_COOKIE[FX_SESSION_COOKIE])]);

    case 'app':
        header('Cache-Control: no-store');
        fx_page('app', ['nonce' => $nonce, 'base' => $base]);

    case 'entrar':
    case 'login':
        header('Location: ' . $base . '/app/entrar', true, 302);
        exit;

    case 'criar-conta':
    case 'cadastro':
        header('Location: ' . $base . '/app/criar-conta', true, 302);
        exit;

    case 'privacidade':
    case 'termos':
        if (count($segments) > 1) {
            break;
        }
        header('Cache-Control: no-cache');
        fx_page('legal', ['nonce' => $nonce, 'base' => $base]);
}

http_response_code(404);
header('Cache-Control: no-cache');
fx_page('not_found', ['nonce' => $nonce, 'base' => $base]);
