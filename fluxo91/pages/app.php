<?php
/** Casco do app (SPA). Variaveis: $nonce, $base. */
declare(strict_types=1);
$e = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
?><!doctype html>
<html lang="pt-BR" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Fluxo91</title>
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#F6F6F3">
  <meta name="color-scheme" content="light dark">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="apple-mobile-web-app-title" content="Fluxo91">
  <link rel="manifest" href="<?= $e($base) ?>/manifest.webmanifest">
  <link rel="icon" href="<?= $e(fx_asset('img/icon.svg')) ?>" type="image/svg+xml">
  <link rel="apple-touch-icon" href="<?= $e(fx_asset('img/icon-180.png')) ?>">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=swap">
  <link rel="stylesheet" href="<?= $e(fx_asset('css/app.css')) ?>">
  <script nonce="<?= $e($nonce) ?>">
    (function () {
      try {
        var t = localStorage.getItem('fx_theme') || 'system';
        var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        if (dark) document.querySelector('meta[name="theme-color"]').setAttribute('content', '#0D0E0C');
      } catch (err) { /* sem localStorage */ }
    })();
  </script>
  <link rel="modulepreload" href="<?= $e($base) ?>/assets/js/core.js">
  <link rel="modulepreload" href="<?= $e($base) ?>/assets/js/icons.js">
</head>
<body>
  <div id="root"></div>
  <div id="boot" aria-label="Carregando"><span class="brand-mark"><span></span></span></div>
  <noscript><p style="padding:24px;font-family:system-ui">O Fluxo91 precisa de JavaScript ligado.</p></noscript>
  <script type="module" src="<?= $e(fx_asset('js/main.js')) ?>"></script>
</body>
</html>
