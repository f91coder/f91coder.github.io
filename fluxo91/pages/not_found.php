<?php
/** 404. Variaveis: $nonce, $base. */
declare(strict_types=1);
require __DIR__ . '/partials.php';

fx_public_head('Página não encontrada · Fluxo91', 'Esta página não existe.', $nonce, $base, false);
?>
<body class="lp">
<?php fx_public_nav($base, isset($_COOKIE[FX_SESSION_COOKIE]), false); ?>
<main class="lp-wrap" style="min-height:60vh;display:grid;place-items:center;text-align:center;padding:60px 24px">
  <div>
    <div class="lp-kicker">Erro 404</div>
    <h1 style="font-size:44px;letter-spacing:-.045em;margin:0 0 12px">Essa página não existe.</h1>
    <p class="muted" style="margin:0 0 24px">O endereço pode ter mudado. Que tal voltar para o início?</p>
    <a class="btn btn-primary btn-lg" href="<?= fx_e($base) ?>/">Ir para o início</a>
  </div>
</main>
<?php fx_public_footer($base); ?>
</body>
</html>
