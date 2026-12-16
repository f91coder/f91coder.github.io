<?php
/** Pagina de apresentacao. Variaveis: $nonce, $base, $loggedIn. Dados de exemplo sao ficticios. */
declare(strict_types=1);
require __DIR__ . '/partials.php';

fx_public_head('Fluxo91 — finanças pessoais sem planilha', 'Importe o extrato do banco e o Fluxo91 organiza tudo: categorias, cartões, faturas, transferências entre contas e lembretes de vencimento por e-mail e Telegram. Sozinho ou em casal.', $nonce, $base);
$app = $base . '/app/';
?>
<body class="lp">
<?php fx_public_nav($base, $loggedIn); ?>

<main>
  <section class="lp-hero">
    <div class="lp-wrap">
      <span class="eyebrow reveal"><span class="dot"><i></i></span>Finanças pessoais e da casa</span>
      <h1 class="reveal">Seu dinheiro em ordem, <span class="mark">sem planilha</span>.</h1>
      <p class="lead reveal">Envie o extrato do banco e o Fluxo91 transcreve tudo, separa por categoria, encontra duplicados, entende as transferências entre suas contas e avisa antes de cada vencimento.</p>
      <div class="lp-cta reveal">
        <?php if ($loggedIn): ?>
          <a class="btn btn-primary btn-lg" href="<?= fx_e($app) ?>">Abrir o app<?= fx_icon('arrow-right', 'i-sm') ?></a>
        <?php else: ?>
          <a class="btn btn-primary btn-lg" href="<?= fx_e($base) ?>/app/criar-conta">Criar minha conta<?= fx_icon('arrow-right', 'i-sm') ?></a>
          <a class="btn btn-lg" href="<?= fx_e($base) ?>/app/entrar">Já tenho conta</a>
        <?php endif; ?>
      </div>
      <div class="lp-note reveal">
        <span><?= fx_icon('circle-check') ?>Sem senha do banco</span>
        <span><?= fx_icon('circle-check') ?>Funciona no celular</span>
        <span><?= fx_icon('circle-check') ?>Seus dados exportáveis</span>
      </div>

      <div class="lp-shot reveal" data-shot aria-hidden="true">
        <div class="lp-frame">
          <div class="lp-app">
            <div class="lp-side">
              <span class="brand"><span class="brand-mark"><span></span></span>fluxo91</span>
              <span class="nav-item on"><?= fx_icon('house') ?>Início</span>
              <span class="nav-item"><?= fx_icon('list-ordered') ?>Lançamentos</span>
              <span class="nav-item"><?= fx_icon('wallet') ?>Contas</span>
              <span class="nav-item"><?= fx_icon('credit-card') ?>Cartões</span>
              <span class="nav-item"><?= fx_icon('calendar-clock') ?>Agenda</span>
              <span class="nav-item"><?= fx_icon('file-up') ?>Importar extrato</span>
              <span class="nav-item" style="margin-top:10px"><?= fx_icon('users') ?>Compartilhar</span>
            </div>
            <div class="lp-main">
              <div class="card hero-balance">
                <div class="total"><div class="kpi-label">Saldo em contas</div><div class="kpi money num">R$ 12.480,35</div><small class="faint">Previsto no fim do mês: R$ 10.912,70</small></div>
                <div class="stat"><div class="kpi-label">Receitas</div><div class="kpi kpi-sm money num">R$ 9.350,00</div><span class="delta up"><?= fx_icon('arrow-up', 'i-sm') ?>4%</span></div>
                <div class="stat"><div class="kpi-label">Despesas</div><div class="kpi kpi-sm money num">R$ 6.218,44</div><span class="delta up"><?= fx_icon('arrow-down', 'i-sm') ?>8%</span></div>
                <div class="stat"><div class="kpi-label">Resultado</div><div class="kpi kpi-sm money num pos">+R$ 3.131,56</div><small class="faint">dezembro</small></div>
              </div>
              <div class="card chart-card">
                <div class="kpi-label">Saldo ao longo do mês</div>
                <svg class="lp-spark" viewBox="0 0 600 120" preserveAspectRatio="none">
                  <defs><linearGradient id="lpg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#C6F432" stop-opacity=".55"/><stop offset="1" stop-color="#C6F432" stop-opacity="0"/></linearGradient></defs>
                  <line x1="0" x2="600" y1="30" y2="30" class="grid-line" stroke="var(--border)" stroke-dasharray="2 4"/>
                  <line x1="0" x2="600" y1="75" y2="75" class="grid-line" stroke="var(--border)" stroke-dasharray="2 4"/>
                  <path d="M0 88 L40 84 L80 86 L110 40 L150 44 L190 50 L230 47 L270 58 L310 55 L350 62 L380 60 L420 66 L460 63 L500 70 L540 68 L600 72 L600 120 L0 120 Z" fill="url(#lpg)"/>
                  <path d="M0 88 L40 84 L80 86 L110 40 L150 44 L190 50 L230 47 L270 58 L310 55 L350 62 L380 60 L420 66" fill="none" stroke="var(--text)" stroke-width="2.2" stroke-linejoin="round"/>
                  <path d="M420 66 L460 63 L500 70 L540 68 L600 72" fill="none" stroke="var(--text-3)" stroke-width="2" stroke-dasharray="4 5"/>
                  <circle cx="420" cy="66" r="4.5" fill="var(--surface)" stroke="var(--text)" stroke-width="2.2"/>
                </svg>
              </div>
              <div class="card side-card">
                <div class="card-head"><h3>Próximos vencimentos</h3></div>
                <div class="list" style="padding:4px 0 6px">
                  <div class="list-row"><span class="tile" style="background:color-mix(in srgb,#0090FF 15%,transparent);color:#0090FF"><?= fx_icon('wifi') ?></span><span class="body"><span class="title">Internet fibra</span><span class="sub">vence amanhã</span></span><span class="amount"><span class="money num">R$ 119,90</span></span></div>
                  <div class="list-row"><span class="tile" style="background:color-mix(in srgb,#8E4EC6 16%,transparent);color:#8E4EC6"><?= fx_icon('credit-card') ?></span><span class="body"><span class="title">Fatura do cartão</span><span class="sub">vence 10 jan</span></span><span class="amount"><span class="money num">R$ 1.932,18</span></span></div>
                  <div class="list-row"><span class="tile" style="background:color-mix(in srgb,#F76B15 15%,transparent);color:#F76B15"><?= fx_icon('house') ?></span><span class="body"><span class="title">Aluguel</span><span class="sub">vence em 5 dias</span></span><span class="amount"><span class="money num">R$ 2.300,00</span></span></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="lp-banks">
    <div class="lp-wrap reveal">
      <p>Extratos em PDF, OFX ou CSV de qualquer banco, como</p>
      <div class="row-banks"><span>Nubank</span><span>Itaú</span><span>Bradesco</span><span>Banco do Brasil</span><span>Caixa</span><span>Santander</span><span>Inter</span><span>C6 Bank</span><span>Sicoob</span><span>Mercado Pago</span></div>
    </div>
  </section>

  <section class="lp-section" id="recursos">
    <div class="lp-wrap">
      <div class="lp-head reveal"><div class="lp-kicker">Recursos</div><h2>Tudo o que dá trabalho, o Fluxo91 faz por você.</h2><p>Pensado para abrir, conferir e fechar. Sem curva de aprendizado e sem cara de planilha.</p></div>
      <div class="bento">
        <div class="card b-wide reveal">
          <span class="tile" style="background:var(--accent);color:var(--accent-ink)"><?= fx_icon('scan-text') ?></span>
          <h3>Lê o extrato e transcreve sozinho</h3>
          <p>Mande o PDF do mês. O Fluxo91 separa cada operação, sugere a categoria e marca o que já estava lançado para não contar duas vezes.</p>
          <div class="demo">
            <div class="demo-row"><span class="ck on"><?= fx_icon('check') ?></span><small>02/12</small><span><b>Mercado Pão Dourado</b><small>Compra no débito · Mercado</small></span><span class="v">−R$ 186,40</span></div>
            <div class="demo-row"><span class="ck on"><?= fx_icon('check') ?></span><small>05/12</small><span><b>Salário</b><small>Transferência recebida · Salário</small></span><span class="v pos">+R$ 7.500,00</span></div>
            <div class="demo-row off"><span class="ck"></span><small>05/12</small><span><b>Farmácia Boa Saúde</b><small><span class="badge neg" style="height:18px;font-size:11px">Já está no Fluxo91</span></small></span><span class="v">−R$ 42,90</span></div>
            <div class="demo-row"><span class="ck on"><?= fx_icon('check') ?></span><small>08/12</small><span><b>Pix para Reserva</b><small><span class="badge info" style="height:18px;font-size:11px">Transferência entre suas contas</span></small></span><span class="v">−R$ 500,00</span></div>
          </div>
        </div>
        <div class="card b-small reveal">
          <span class="tile" style="background:var(--surface-2)"><?= fx_icon('credit-card') ?></span>
          <h3>Cartões e faturas</h3>
          <p>Compras parceladas caem nas faturas certas. Pagar a fatura não vira despesa de novo.</p>
          <div class="cc-visual" style="--cc:#3E63DD;min-height:120px;margin-top:auto">
            <div class="cc-name">Cartão de crédito</div>
            <div class="cc-amount money num">R$ 1.932,18</div>
            <div class="cc-meta"><span>Fecha 3 jan · vence 10 jan</span></div>
          </div>
        </div>
        <div class="card b-mid reveal">
          <span class="tile" style="background:var(--surface-2)"><?= fx_icon('bell') ?></span>
          <h3>Lembretes que chegam</h3>
          <p>No app, por e-mail e pelo Telegram, com a antecedência que você escolher.</p>
          <div class="demo chat" style="margin-top:auto">
            <div class="bubble"><b>🔔 Vence amanhã</b>Internet fibra · R$ 119,90<br><small>Conta corrente</small></div>
            <div class="bubble"><b>Fatura do cartão</b>vence em 3 dias · R$ 1.932,18</div>
          </div>
        </div>
        <div class="card b-mid reveal">
          <span class="tile" style="background:var(--surface-2)"><?= fx_icon('users') ?></span>
          <h3>A dois, ou em família</h3>
          <p>Convide quem divide as contas com você. Cada um com seu papel: editar ou só ver.</p>
          <div class="demo people" style="margin-top:auto">
            <div class="person"><span class="av" style="background:#C6F432;color:#10120B">VC</span><b>Você</b><small>Dono</small></div>
            <div class="person"><span class="av" style="background:#8E4EC6;color:#fff">AN</span><b>Ana</b><small>Pode editar</small></div>
          </div>
        </div>
        <div class="card b-mid reveal">
          <span class="tile" style="background:var(--surface-2)"><?= fx_icon('arrow-left-right') ?></span>
          <h3>Contas que conversam</h3>
          <p>Transferências entre suas contas são reconhecidas e não inflam receitas nem despesas.</p>
          <div class="demo transfer" style="margin-top:auto">
            <span class="acc"><i style="background:#820AD1"></i>Conta corrente<small>−R$ 500,00</small></span>
            <span class="arrow"><?= fx_icon('arrow-right', 'i-sm') ?></span>
            <span class="acc"><i style="background:#30A46C"></i>Reserva<small class="pos">+R$ 500,00</small></span>
          </div>
        </div>
        <div class="card b-mid reveal">
          <span class="tile" style="background:var(--surface-2)"><?= fx_icon('download') ?></span>
          <h3>Seus dados são seus</h3>
          <p>Backup completo e planilha a qualquer momento. Restaurar é só enviar o arquivo.</p>
          <div class="files" style="margin-top:auto">
            <span><?= fx_icon('file-text', 'i-sm') ?>fluxo91-backup.json</span>
            <span><?= fx_icon('file-spreadsheet', 'i-sm') ?>lancamentos.csv</span>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="lp-section" id="como-funciona">
    <div class="lp-wrap">
      <div class="lp-head center reveal"><div class="lp-kicker">Como funciona</div><h2>Três passos, uma vez por mês.</h2></div>
      <div class="steps3">
        <div class="card reveal"><div class="n">1</div><h3>Cadastre contas e cartões</h3><p>Conta corrente, reserva, dinheiro, cartões com fechamento e vencimento. Leva um minuto.</p></div>
        <div class="card reveal"><div class="n">2</div><h3>Envie o extrato</h3><p>Baixe no app do banco e solte aqui. Revise o que o Fluxo91 marcou e confirme.</p></div>
        <div class="card reveal"><div class="n">3</div><h3>Acompanhe sem esforço</h3><p>Saldo, previsão do mês, gastos por categoria e avisos antes de cada vencimento.</p></div>
      </div>
    </div>
  </section>

  <section class="lp-section" id="privacidade">
    <div class="lp-wrap">
      <div class="lp-dark reveal">
        <div><div class="lp-kicker" style="color:#7F8078">Privacidade</div><h2>Feito para lidar com dinheiro de verdade.</h2><p>Você controla o que entra no Fluxo91. Nada de conectar a conta do banco ou entregar senhas.</p></div>
        <ul>
          <li><?= fx_icon('lock') ?><span><b>Sem acesso ao banco.</b> Você envia só o extrato que baixou.</span></li>
          <li><?= fx_icon('scan-text') ?><span><b>Leitura no seu aparelho.</b> O arquivo é aberto no navegador. Só quando um extrato precisa de IA para ser lido, o conteúdo dele segue por conexão segura, apenas para essa leitura.</span></li>
          <li><?= fx_icon('eye-off') ?><span><b>Modo discreto.</b> Esconda os valores da tela com um toque.</span></li>
          <li><?= fx_icon('download') ?><span><b>Saída livre.</b> Exporte tudo ou apague sua conta quando quiser.</span></li>
        </ul>
      </div>
    </div>
  </section>

  <section class="lp-section" id="perguntas">
    <div class="lp-wrap">
      <div class="lp-head center reveal"><div class="lp-kicker">Perguntas</div><h2>Dúvidas comuns</h2></div>
      <div class="faq">
        <?php foreach ([
            ['Preciso informar a senha do banco?', 'Não. O Fluxo91 não se conecta à sua conta: você baixa o extrato no app do banco (PDF, OFX ou CSV) e envia aqui.'],
            ['Quais bancos funcionam?', 'O extrato em PDF do Nubank é lido na hora, conferindo os totais. Os PDFs de outros bancos são lidos por inteligência artificial, e arquivos OFX e CSV funcionam com praticamente todos os bancos.'],
            ['E se eu enviar o mesmo extrato duas vezes?', 'Cada linha é comparada com o que já está lançado (data, valor e descrição). As repetidas vêm desmarcadas, e você revisa tudo antes de salvar.'],
            ['Como funciona o compartilhamento?', 'Crie um espaço, como “Casa”, e convide a outra pessoa por e-mail, escolhendo se ela pode editar ou só visualizar. Cada um pode manter também um espaço só seu.'],
            ['Como chegam os lembretes?', 'No sino do app, por e-mail e, se você conectar, pelo Telegram. Você escolhe com quantos dias de antecedência quer ser avisado.'],
            ['Consigo levar meus dados embora?', 'Sim. Em Ajustes você baixa um backup completo ou uma planilha a qualquer momento, e pode excluir a conta quando quiser.'],
        ] as [$q, $a]): ?>
          <details class="reveal"><summary><?= fx_e($q) ?><?= fx_icon('plus') ?></summary><p><?= fx_e($a) ?></p></details>
        <?php endforeach; ?>
      </div>
    </div>
  </section>

  <section class="lp-final">
    <div class="lp-wrap reveal">
      <h2>Comece pelo extrato deste mês.</h2>
      <p>Em poucos minutos você vê para onde o dinheiro foi e o que vence a seguir.</p>
      <div class="lp-cta">
        <?php if ($loggedIn): ?>
          <a class="btn btn-primary btn-lg" href="<?= fx_e($app) ?>">Abrir o app<?= fx_icon('arrow-right', 'i-sm') ?></a>
        <?php else: ?>
          <a class="btn btn-primary btn-lg" href="<?= fx_e($base) ?>/app/criar-conta">Criar minha conta<?= fx_icon('arrow-right', 'i-sm') ?></a>
        <?php endif; ?>
      </div>
    </div>
  </section>
</main>

<?php fx_public_footer($base); ?>
<script src="<?= fx_e(fx_asset('js/landing.js')) ?>" defer></script>
</body>
</html>
