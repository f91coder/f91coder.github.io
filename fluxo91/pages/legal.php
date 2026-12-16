<?php
/** Privacidade e termos de uso. Variaveis: $nonce, $base. */
declare(strict_types=1);
require __DIR__ . '/partials.php';

fx_public_head('Privacidade e termos · Fluxo91', 'Como o Fluxo91 trata seus dados financeiros e as regras de uso do serviço.', $nonce, $base);
?>
<body class="lp">
<?php fx_public_nav($base, isset($_COOKIE[FX_SESSION_COOKIE]), false); ?>
<main class="lp-wrap" style="max-width:760px;padding-top:40px;padding-bottom:80px">
  <h1 style="font-size:40px;letter-spacing:-.045em;line-height:1.08;margin:0 0 10px">Privacidade e termos</h1>
  <p class="muted" style="margin:0 0 32px">Versão de dezembro de 2026. Em linguagem simples, como deve ser.</p>

  <div class="stack" style="gap:28px;font-size:15.5px;line-height:1.65">
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">O que guardamos</h2>
      <p style="margin:0">Seu nome, e-mail e senha (guardada só como hash, que não pode ser revertido); as contas, cartões, categorias e lançamentos que você cadastra ou importa; os convites e participantes dos espaços compartilhados; e, se você conectar, o identificador do seu chat no Telegram para mandar os lembretes.</p>
    </section>
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">Extratos importados</h2>
      <p style="margin:0">O arquivo é aberto no seu navegador. O extrato em PDF do Nubank, e os arquivos OFX e CSV, são lidos ali mesmo e só os lançamentos são enviados ao Fluxo91. Para PDFs de outros bancos, o texto do extrato (ou o PDF, quando é escaneado) é enviado por conexão segura para leitura por inteligência artificial pela API da Anthropic, e o resultado volta para você revisar. O arquivo original não fica guardado no Fluxo91. Senhas de PDF digitadas na importação não saem do seu aparelho.</p>
    </section>
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">Quem vê seus dados</h2>
      <p style="margin:0">Só você e as pessoas que você convidar para um espaço. Cada espaço tem as próprias contas e lançamentos: quem participa de um espaço compartilhado não vê os seus espaços pessoais. Não pedimos nem guardamos senha de banco.</p>
    </section>
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">E-mails e Telegram</h2>
      <p style="margin:0">Mandamos e-mails para confirmar sua conta, redefinir a senha, entregar convites e, se você deixar ligado, lembrar de vencimentos. Os avisos pelo Telegram só começam depois que você conecta o bot e podem ser desligados em Ajustes ou com o comando /desconectar.</p>
    </section>
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">Seus direitos</h2>
      <p style="margin:0">Você pode baixar todos os dados de um espaço (backup completo ou planilha) e excluir sua conta a qualquer momento em Ajustes. Ao excluir, os espaços que são só seus são apagados; nos compartilhados, os dados continuam com as outras pessoas do grupo.</p>
    </section>
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">Termos de uso</h2>
      <p style="margin:0">O Fluxo91 é uma ferramenta de organização: os números mostrados dependem do que você cadastra e importa, e a leitura automática de extratos pode errar. Confira os valores na revisão antes de salvar e não use o Fluxo91 como único registro para obrigações fiscais ou legais. O serviço pode mudar ou ficar indisponível temporariamente para manutenção. Não use o Fluxo91 para atividades ilegais ou para acessar dados de outras pessoas sem permissão.</p>
    </section>
    <section>
      <h2 style="font-size:21px;letter-spacing:-.02em;margin:0 0 8px">Contato</h2>
      <p style="margin:0">Dúvidas sobre privacidade: fale com a F91 pelo site <a href="https://www.f91.tech/" style="color:var(--text);font-weight:600">f91.tech</a>.</p>
    </section>
  </div>
</main>
<?php fx_public_footer($base); ?>
<script src="<?= fx_e(fx_asset('js/landing.js')) ?>" defer></script>
</body>
</html>
