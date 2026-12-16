<?php
/** Pedacos compartilhados das paginas publicas do Fluxo91 (apresentacao, privacidade, 404). */
declare(strict_types=1);

function fx_e(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

/** Icone do Lucide (mesmo conjunto do app, lido de assets/js/icons.js). */
function fx_icon(string $name, string $class = ''): string
{
    static $icons = null;
    if ($icons === null) {
        $src = (string) @file_get_contents(__DIR__ . '/../assets/js/icons.js');
        $icons = preg_match('/export const ICONS = (\{.*?\});\n/s', $src, $m) ? (json_decode($m[1], true) ?: []) : [];
    }
    $body = $icons[$name] ?? ($icons['circle-dashed'] ?? '');
    return '<svg class="i ' . fx_e($class) . '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' . $body . '</svg>';
}

function fx_public_head(string $title, string $description, string $nonce, string $base, bool $index = true): void
{
    ?><!doctype html>
<html lang="pt-BR" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title><?= fx_e($title) ?></title>
  <meta name="description" content="<?= fx_e($description) ?>">
  <?php if (!$index): ?><meta name="robots" content="noindex"><?php endif; ?>
  <meta name="theme-color" content="#F6F6F3">
  <meta property="og:type" content="website">
  <meta property="og:title" content="<?= fx_e($title) ?>">
  <meta property="og:description" content="<?= fx_e($description) ?>">
  <meta property="og:url" content="https://www.f91.tech<?= fx_e($base) ?>/">
  <meta property="og:image" content="https://www.f91.tech<?= fx_e($base) ?>/assets/img/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="https://www.f91.tech<?= fx_e($base) ?>/">
  <link rel="manifest" href="<?= fx_e($base) ?>/manifest.webmanifest">
  <link rel="icon" href="<?= fx_e(fx_asset('img/icon.svg')) ?>" type="image/svg+xml">
  <link rel="apple-touch-icon" href="<?= fx_e(fx_asset('img/icon-180.png')) ?>">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&display=swap">
  <link rel="stylesheet" href="<?= fx_e(fx_asset('css/app.css')) ?>">
  <link rel="stylesheet" href="<?= fx_e(fx_asset('css/landing.css')) ?>">
  <script nonce="<?= fx_e($nonce) ?>">
    (function () {
      try {
        var t = localStorage.getItem('fx_theme') || 'system';
        var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        if (dark) document.querySelector('meta[name="theme-color"]').setAttribute('content', '#0D0E0C');
      } catch (err) { /* sem localStorage */ }
    })();
  </script>
</head>
<?php
}

function fx_public_nav(string $base, bool $loggedIn, bool $sections = true): void
{
    ?>
  <header class="lp-nav" data-nav>
    <div class="lp-wrap">
      <a class="brand" href="<?= fx_e($base) ?>/"><span class="brand-mark"><span></span></span>fluxo91</a>
      <nav class="lp-links" aria-label="Seções">
        <?php if ($sections): ?>
          <a href="#recursos">Recursos</a><a href="#como-funciona">Como funciona</a><a href="#privacidade">Privacidade</a><a href="#perguntas">Perguntas</a>
        <?php endif; ?>
      </nav>
      <div class="actions">
        <?php if ($loggedIn): ?>
          <a class="btn btn-primary" href="<?= fx_e($base) ?>/app/">Abrir o app<?= fx_icon('arrow-right', 'i-sm') ?></a>
        <?php else: ?>
          <a class="btn btn-ghost" href="<?= fx_e($base) ?>/app/entrar">Entrar</a>
          <a class="btn btn-primary" href="<?= fx_e($base) ?>/app/criar-conta">Criar conta</a>
        <?php endif; ?>
      </div>
    </div>
  </header>
<?php
}

function fx_public_footer(string $base): void
{
    ?>
  <footer class="lp-foot">
    <div class="lp-wrap">
      <a class="brand" href="<?= fx_e($base) ?>/" style="padding:0;font-size:16px"><span class="brand-mark"><span></span></span>fluxo91</a>
      <span>© <?= date('Y') ?></span>
      <a href="<?= fx_e($base) ?>/privacidade">Privacidade e termos</a>
      <a href="<?= fx_e($base) ?>/app/entrar">Entrar</a>
      <span class="grow"></span>
      <a class="dev-by" href="https://www.f91.tech/" target="_blank" rel="noopener">developed by <img src="/img/f91-logo-footer-white.png" alt="F91" width="80" height="18"></a>
    </div>
  </footer>
<?php
}
