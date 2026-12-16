<?php
declare(strict_types=1);

/**
 * Leitura de extratos/faturas de qualquer banco com o Claude (structured outputs).
 *
 * O navegador extrai o texto do PDF (pdf.js) e manda em blocos de poucas paginas: cada chamada e curta e o PDF
 * em si nao sai do aparelho. PDF escaneado (sem texto) vai como documento, limitado a poucas paginas.
 * Nubank, OFX e CSV sao lidos no proprio navegador, sem IA.
 */

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\InternalServerException;
use Anthropic\Core\Exceptions\PermissionDeniedException;
use Anthropic\Core\Exceptions\RateLimitException;

const FX_AI_MAX_TEXT = 60_000;
const FX_AI_MAX_PDF_BYTES = 6_000_000;
const FX_AI_MAX_PDF_PAGES = 8;

const FX_AI_PROMPT = <<<'TXT'
Você extrai lançamentos de extratos bancários e faturas de cartão brasileiros para um app de controle financeiro.

Regras:
- Uma linha por lançamento real (compra, Pix, TED, boleto, tarifa, rendimento, pagamento de fatura, estorno, saque, depósito).
- Ignore linhas de resumo e cabeçalho: saldo inicial/final/do dia, "Total de entradas", "Total de saídas", limites, totais da fatura, rodapés, números de página, avisos.
- amt: valor em reais com sinal. Positivo = dinheiro que entrou na conta (ou crédito/estorno/pagamento na fatura). Negativo = dinheiro que saiu (ou compra na fatura).
  Em extratos que agrupam por "Total de entradas"/"Total de saídas", o sinal vem do grupo. Em faturas de cartão, compras são negativas e pagamentos/estornos positivos.
- d: data do lançamento no formato AAAA-MM-DD. Quando a data vem num cabeçalho de grupo (ex.: "02 NOV 2026"), ela vale para as linhas seguintes até o próximo cabeçalho. Deduza o ano pelo período do extrato.
- t: o tipo como aparece no extrato (ex.: "Compra no débito", "Transferência enviada pelo Pix", "Pagamento de fatura"); vazio se não houver.
- desc: o nome do estabelecimento, pessoa ou empresa principal, sem CPF/CNPJ, agência ou conta. Mantenha a indicação de parcela, como "(3/10)".
- det: o restante útil da descrição (CPF/CNPJ mascarado, banco, agência e conta da outra ponta), juntando linhas quebradas; vazio se não houver.
- O texto vem de PDF e pode trazer colunas separadas por espaços ou " | ". Um bloco pode começar ou terminar no meio de um lançamento: ignore pedaços sem valor.
- Não invente lançamentos. Se não houver nenhum, devolva rows vazio.
- No resumo, use texto vazio quando a informação não aparecer no trecho. Valores do resumo em reais com ponto decimal, sem sinal (ex.: "13467.83").
TXT;

function fx_ai_schema(): array
{
    $str = ['type' => 'string'];
    return [
        'type' => 'object',
        'additionalProperties' => false,
        'required' => ['bank', 'statement_type', 'period_start', 'period_end', 'opening_balance', 'closing_balance', 'total_in', 'total_out', 'rows'],
        'properties' => [
            'bank' => $str,
            'statement_type' => ['type' => 'string', 'enum' => ['checking', 'credit_card', 'other']],
            'period_start' => $str,
            'period_end' => $str,
            'opening_balance' => $str,
            'closing_balance' => $str,
            'total_in' => $str,
            'total_out' => $str,
            'rows' => [
                'type' => 'array',
                'items' => [
                    'type' => 'object',
                    'additionalProperties' => false,
                    'required' => ['d', 't', 'desc', 'det', 'amt'],
                    'properties' => ['d' => $str, 't' => $str, 'desc' => $str, 'det' => $str, 'amt' => ['type' => 'number']],
                ],
            ],
        ],
    ];
}

function fx_ai_client(PDO $pdo): Client
{
    $key = fx_anthropic_key($pdo)['key'];
    $autoload = __DIR__ . '/vendor/autoload.php';
    if ($key === '' || !is_file($autoload)) {
        throw new FxHttpException('ai_not_configured', 503);
    }
    require_once $autoload;
    $baseUrl = fx_config()['anthropic_base_url'];
    return new Client(
        apiKey: $key,
        baseUrl: is_string($baseUrl) && $baseUrl !== '' ? $baseUrl : null,
        requestOptions: ['transporter' => new \GuzzleHttp\Client(['timeout' => 170, 'connect_timeout' => 10]), 'maxRetries' => 2],
    );
}

function fx_ai_model(PDO $pdo): string
{
    $model = fx_setting($pdo, 'ai_model');
    return in_array($model, FX_AI_MODELS, true) ? $model : FX_SETTING_DEFAULTS['ai_model'];
}

/** @param array<string, int> $usage */
function fx_ai_cost(string $model, array $usage): float
{
    $prices = FX_MODEL_PRICES[$model] ?? null;
    if ($prices === null) {
        foreach (FX_MODEL_PRICES as $id => $p) {
            if (str_starts_with($model, $id)) {
                $prices = $p;
                break;
            }
        }
    }
    [$in, $out, $read, $write] = $prices ?? FX_MODEL_PRICES['claude-opus-5-5'];
    return ($usage['input'] * $in + $usage['output'] * $out + $usage['cache_read'] * $read + $usage['cache_write'] * $write) / 1_000_000;
}

function fx_ai_pages_used(PDO $pdo, int $userId): int
{
    $stmt = $pdo->prepare("SELECT COALESCE(SUM(pages), 0) FROM fx_ai_usage WHERE user_id = :u AND created_at >= DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-01')");
    $stmt->execute(['u' => $userId]);
    return (int) $stmt->fetchColumn();
}

/**
 * Chamada ao Claude com o schema fixo. $content e o array de blocos da mensagem do usuario.
 * @param list<array<string, mixed>> $content
 * @return array{data: array<string, mixed>, model: string, usage: array<string, int>}
 */
function fx_ai_call(PDO $pdo, array $content): array
{
    $client = fx_ai_client($pdo);
    $model = fx_ai_model($pdo);
    $effort = in_array(fx_setting($pdo, 'ai_effort'), ['low', 'medium', 'high'], true) ? fx_setting($pdo, 'ai_effort') : 'low';
    $args = [
        'model' => $model,
        'maxTokens' => 16000,
        'system' => [['type' => 'text', 'text' => FX_AI_PROMPT, 'cacheControl' => ['type' => 'ephemeral']]],
        'messages' => [['role' => 'user', 'content' => $content]],
        'outputConfig' => ['effort' => $effort, 'format' => ['type' => 'json_schema', 'schema' => fx_ai_schema()]],
    ];
    try {
        if (fx_setting($pdo, 'ai_fallbacks') === '1' && preg_match('/^claude-(opus|sonnet|fable)-/', $model)) {
            // Se o modelo recusar por politica, o servidor da Anthropic tenta o fallback padrao.
            $message = $client->beta->messages->create(...$args, fallbacks: 'default', betas: ['server-side-fallback-2026-07-01']);
        } else {
            $message = $client->messages->create(...$args);
        }
    } catch (AuthenticationException | PermissionDeniedException $e) {
        error_log('fluxo ai auth: ' . $e->getMessage());
        throw new FxHttpException('ai_bad_key', 503);
    } catch (RateLimitException | InternalServerException $e) {
        error_log('fluxo ai busy: ' . $e->getMessage());
        throw new FxHttpException('ai_busy', 503);
    } catch (APIConnectionException $e) {
        error_log('fluxo ai connection/timeout: ' . $e->getMessage());
        throw new FxHttpException('ai_timeout', 504);
    } catch (APIStatusException | APIException $e) {
        error_log('fluxo ai error: ' . $e->getMessage());
        throw new FxHttpException('ai_error', 502);
    }
    $usage = [
        'input' => (int) ($message->usage->inputTokens ?? 0),
        'output' => (int) ($message->usage->outputTokens ?? 0),
        'cache_read' => (int) ($message->usage->cacheReadInputTokens ?? 0),
        'cache_write' => (int) ($message->usage->cacheCreationInputTokens ?? 0),
    ];
    $usedModel = (string) ($message->model ?? $model);
    if ($message->stopReason === 'refusal') {
        throw new FxHttpException('ai_refused', 422, ['_usage' => $usage, '_model' => $usedModel]);
    }
    if ($message->stopReason === 'max_tokens') {
        throw new FxHttpException('ai_truncated', 502, ['_usage' => $usage, '_model' => $usedModel]);
    }
    $text = '';
    foreach ($message->content as $block) {
        if ($block->type === 'text') {
            $text = $block->text;
            break;
        }
    }
    $data = json_decode($text, true);
    if (!is_array($data) || !is_array($data['rows'] ?? null)) {
        throw new FxHttpException('ai_bad_output', 502, ['_usage' => $usage, '_model' => $usedModel]);
    }
    return ['data' => $data, 'model' => $usedModel, 'usage' => $usage];
}

/** @param array<string, int> $usage */
function fx_ai_record(PDO $pdo, array $user, int $spaceId, string $model, array $usage, int $pages, int $rows, string $note = ''): void
{
    $pdo->prepare(
        'INSERT INTO fx_ai_usage (user_id, space_id, mode, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, pages, rows_count, note)
         VALUES (:u, :s, :m, :model, :i, :o, :cr, :cw, :c, :p, :r, :n)'
    )->execute([
        'u' => $user['id'], 's' => $spaceId, 'm' => 'statement', 'model' => $model, 'i' => $usage['input'], 'o' => $usage['output'],
        'cr' => $usage['cache_read'], 'cw' => $usage['cache_write'], 'c' => round(fx_ai_cost($model, $usage), 6), 'p' => $pages, 'r' => $rows,
        'n' => mb_substr($note, 0, 160),
    ]);
}

/** "1.234,56", "-94.67", "R$ 10,00" -> centavos com sinal; null se nao for valor. */
function fx_ai_money(mixed $value): ?int
{
    if (is_int($value) || is_float($value)) {
        return (int) round($value * 100);
    }
    $s = preg_replace('/[^\d,.\-]/', '', (string) $value) ?? '';
    if ($s === '' || $s === '-') {
        return null;
    }
    if (str_contains($s, ',') && (!str_contains($s, '.') || strrpos($s, ',') > strrpos($s, '.'))) {
        $s = str_replace(['.', ','], ['', '.'], $s);
    } else {
        $s = str_replace(',', '', $s);
    }
    return is_numeric($s) ? (int) round(((float) $s) * 100) : null;
}

/**
 * Le um bloco do extrato com IA. Entrada: account_id, filename, part ("1-3 de 12"), context (cabecalho da 1a pagina),
 * text (texto das paginas) OU pdf (base64, para PDF escaneado), pages (quantas paginas o bloco tem).
 */
function fx_action_import_ai(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    fx_account($pdo, $space['id'], $in['account_id'] ?? 0);
    $pages = max(1, min(40, (int) (fx_int($in['pages'] ?? 1) ?? 1)));
    $limit = (int) fx_setting($pdo, 'ai_pages_month');
    if (!fx_is_admin($user) && fx_ai_pages_used($pdo, (int) $user['id']) + $pages > $limit) {
        throw new FxHttpException('ai_limit', 429, ['limit' => $limit]);
    }
    fx_throttle($pdo, 'ai_import', (string) $user['id'], 60, 3600);
    @set_time_limit(200);

    $filename = fx_str($in['filename'] ?? '', 160);
    $intro = 'Arquivo: ' . ($filename !== '' ? $filename : 'extrato.pdf') . '. Trecho: ' . fx_str($in['part'] ?? '', 40) . '.';
    $context = fx_str($in['context'] ?? '', 2000);
    if ($context !== '') {
        $intro .= "\nCabeçalho da primeira página (para deduzir banco, período e ano):\n" . $context;
    }
    if (!empty($in['pdf'])) {
        $pdf = (string) $in['pdf'];
        if (strlen($pdf) > FX_AI_MAX_PDF_BYTES * 4 / 3 || $pages > FX_AI_MAX_PDF_PAGES || base64_decode($pdf, true) === false) {
            throw new FxHttpException('pdf_too_large', 413);
        }
        $content = [
            ['type' => 'document', 'source' => ['type' => 'base64', 'mediaType' => 'application/pdf', 'data' => $pdf]],
            ['type' => 'text', 'text' => $intro . "\nExtraia os lançamentos deste documento."],
        ];
    } else {
        $text = (string) ($in['text'] ?? '');
        if (trim($text) === '' || mb_strlen($text) > FX_AI_MAX_TEXT) {
            throw new FxHttpException('invalid_text', 422);
        }
        $content = [['type' => 'text', 'text' => $intro . "\n\n<extrato>\n" . $text . "\n</extrato>"]];
    }

    try {
        $result = fx_ai_call($pdo, $content);
    } catch (FxHttpException $e) {
        if (isset($e->extra['_usage'])) {
            fx_ai_record($pdo, $user, $space['id'], (string) $e->extra['_model'], $e->extra['_usage'], $pages, 0, 'error: ' . $e->errorCode);
        }
        throw $e;
    }
    $data = $result['data'];
    $rows = [];
    foreach (array_slice($data['rows'], 0, 1500) as $r) {
        $amount = fx_ai_money($r['amt'] ?? null);
        $date = (string) ($r['d'] ?? '');
        if ($amount === null || $amount === 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
            continue;
        }
        $rows[] = [
            'date' => $date, 'type' => fx_str($r['t'] ?? '', 60), 'description' => fx_str($r['desc'] ?? '', 200),
            'detail' => fx_str($r['det'] ?? '', 300), 'amount' => $amount,
        ];
    }
    fx_ai_record($pdo, $user, $space['id'], $result['model'], $result['usage'], $pages, count($rows), $filename);
    $date = static fn(mixed $v): string => preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $v) ? (string) $v : '';
    return [
        'rows' => $rows,
        'meta' => [
            'bank' => fx_str($data['bank'] ?? '', 60), 'statement_type' => (string) ($data['statement_type'] ?? 'other'),
            'period_start' => $date($data['period_start'] ?? ''), 'period_end' => $date($data['period_end'] ?? ''),
            'opening' => fx_ai_money($data['opening_balance'] ?? ''), 'closing' => fx_ai_money($data['closing_balance'] ?? ''),
            'total_in' => ($v = fx_ai_money($data['total_in'] ?? '')) !== null ? abs($v) : null,
            'total_out' => ($v = fx_ai_money($data['total_out'] ?? '')) !== null ? abs($v) : null,
        ],
    ];
}
