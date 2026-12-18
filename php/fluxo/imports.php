<?php
declare(strict_types=1);

/**
 * Importacao com revisao: o navegador le o arquivo (PDF Nubank, OFX, CSV) ou a IA le o PDF de outros bancos;
 * aqui as linhas viram uma importacao "em revisao", com sugestao de tipo/categoria, transferencias entre contas
 * proprias e deteccao de duplicados. Nada entra no saldo antes do "Importar".
 * Tambem: exportacao (JSON/CSV) e restauracao de backup JSON.
 */

const FX_MATCH_WINDOW_DAYS = 3;
const FX_IMPORT_MAX_ROWS = 5000; // extrato anual do Nubank: ~1.300 linhas; o navegador avisa antes de passar disso

/** Palavras-chave -> categoria padrao (pelo nome). A ordem importa: as mais especificas primeiro. */
const FX_KEYWORD_RULES = [
    ['expense', 'Contas da casa', ['comerc energia', 'cemig', 'copasa', 'sabesp', 'enel', 'light sa', 'energisa', 'coelba', 'celesc', 'copel', 'equatorial', 'neoenergia', 'energia', 'saneamento', 'ultragaz', 'liquigas', 'claro', 'vivo', 'tim celular', 'telecom', 'telecomunicacoes', 'internet', 'sky', 'algar', 'brisanet', 'agua e esgoto']],
    ['expense', 'Moradia', ['aluguel', 'imoveis', 'imobiliaria', 'condominio', 'quintoandar', 'quinto andar']],
    ['expense', 'Empréstimos e financiamentos', ['financiamento', 'emprestimo', 'aymore', '99pay', 'crefisa', 'bv financeira', 'midway', 'parcela do emprestimo']],
    ['expense', 'Saúde', ['drogaria', 'farmacia', 'araujo', 'drogasil', 'droga raia', 'raia', 'pacheco', 'pague menos', 'panvel', 'venancio', 'hospital', 'clinica', 'laboratorio', 'unimed', 'amil', 'hapvida', 'odonto', 'dentista', 'psicolog', 'fisioterap', 'otica']],
    ['expense', 'Restaurantes e delivery', ['ifood', 'rappi', 'aiqfome', 'ze delivery', 'restaurante', 'lanchonete', 'pastel', 'acai', 'pizza', 'burger', 'hamburg', 'churrasc', 'sushi', 'cafeteria', 'padaria', 'panificadora', 'confeitaria', 'mcdonald', 'subway', 'outback', 'spoleto', 'giraffas', 'habibs', 'bar e ', 'boteco']],
    ['expense', 'Mercado', ['supermerc', 'supermercado', 'mercado', 'atacadista', 'atacadao', 'atacado', 'hortifruti', 'sacolao', 'acougue', 'pegpag', 'peg pag', 'villefort', 'assai', 'carrefour', 'pao de acucar', 'emporio', 'oxxo', 'minuto pa', 'leite']],
    ['expense', 'Transporte', ['auto posto', 'posto', 'combustivel', 'shell', 'ipiranga', 'petrobras', 'br mania', 'uber', '99app', '99 tecnologia', 'cabify', 'estacionamento', 'estapar', 'sem parar', 'conectcar', 'veloe', 'auto pecas', 'autopecas', 'pneu', 'mecanica', 'oficina', 'metro', 'onibus', 'bilhete unico']],
    ['expense', 'Assinaturas', ['netflix', 'spotify', 'youtube', 'google', 'apple com', 'icloud', 'amazon prime', 'prime video', 'disney', 'hbo', 'globoplay', 'deezer', 'microsoft', 'adobe', 'openai', 'chatgpt', 'anthropic', 'canva', 'dropbox', 'notion']],
    ['expense', 'Compras', ['americanas', 'magazine', 'magalu', 'mercado livre', 'mercadolivre', 'shopee', 'amazon', 'shein', 'aliexpress', 'renner', 'riachuelo', 'zara', 'centauro', 'decathlon', 'kabum', 'casas bahia', 'leroy', 'eletronicos', 'marketplace']],
    ['expense', 'Impostos e taxas', ['darf', 'simples nacional', 'receita federal', 'iptu', 'ipva', 'detran', 'licenciamento', 'tarifa', 'iof', 'anuidade', 'multa']],
    ['expense', 'Educação', ['escola', 'colegio', 'faculdade', 'universidade', 'curso', 'udemy', 'alura', 'livraria', 'papelaria']],
    ['expense', 'Lazer', ['cinema', 'ingresso', 'sympla', 'eventim', 'teatro', 'steam', 'playstation', 'xbox', 'nintendo', 'hotel', 'airbnb', 'booking', 'decolar', 'latam', 'pousada']],
    ['expense', 'Cuidados pessoais', ['salao', 'barbearia', 'cabeleireiro', 'estetica', 'manicure', 'boticario', 'natura', 'sephora', 'academia', 'smart fit', 'gympass', 'wellhub']],
    ['expense', 'Pets', ['petz', 'cobasi', 'pet shop', 'petshop', 'veterinar', 'racao']],
    ['expense', 'Presentes e doações', ['doacao', 'vakinha', 'floricultura']],
    ['income', 'Salário', ['salario', 'folha de pagamento', 'proventos', 'remuneracao']],
    ['income', 'Rendimentos', ['rendimento', 'dividendo', 'juros sobre capital', 'resgate cdb']],
    ['income', 'Reembolsos', ['reembolso', 'estorno', 'devolucao', 'cashback']],
];

/** @return array<string, mixed> */
function fx_import_row(PDO $pdo, int $spaceId, int $importId): array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_imports WHERE id = :id AND space_id = :s');
    $stmt->execute(['id' => $importId, 's' => $spaceId]);
    return $stmt->fetch() ?: throw new FxHttpException('not_found', 404);
}

function fx_digits(string $s): string
{
    return preg_replace('/\D+/', '', $s) ?? '';
}

/** Similaridade de descricoes (Jaccard de palavras normalizadas). */
function fx_similarity(string $a, string $b): float
{
    $wa = array_unique(array_filter(explode(' ', fx_norm($a)), static fn(string $w): bool => strlen($w) > 2));
    $wb = array_unique(array_filter(explode(' ', fx_norm($b)), static fn(string $w): bool => strlen($w) > 2));
    if ($wa === [] || $wb === []) {
        return 0.0;
    }
    return count(array_intersect($wa, $wb)) / count(array_unique([...$wa, ...$wb]));
}

/**
 * Contexto do espaco para as sugestoes: contas (com numeros), cartoes, categorias por nome, regras aprendidas e nomes dos membros.
 * @return array<string, mixed>
 */
function fx_suggest_context(PDO $pdo, int $spaceId, array $account): array
{
    $acc = $pdo->prepare('SELECT * FROM fx_accounts WHERE space_id = :s AND archived = 0');
    $acc->execute(['s' => $spaceId]);
    $accounts = $acc->fetchAll();
    $cats = [];
    foreach (fx_categories_list($pdo, $spaceId) as $c) {
        if (!$c['archived']) {
            $cats[$c['kind'] . '|' . fx_norm($c['name'])] = $c['id'];
        }
    }
    $rules = [];
    $stmt = $pdo->prepare('SELECT pattern, category_id, kind FROM fx_rules r WHERE space_id = :s AND EXISTS (SELECT 1 FROM fx_categories c WHERE c.id = r.category_id)');
    $stmt->execute(['s' => $spaceId]);
    foreach ($stmt->fetchAll() as $r) {
        $rules[$r['kind'] . '|' . $r['pattern']] = (int) $r['category_id'];
    }
    $names = [];
    $mem = $pdo->prepare('SELECT u.name FROM fx_members m JOIN fx_users u ON u.id = m.user_id WHERE m.space_id = :s');
    $mem->execute(['s' => $spaceId]);
    foreach ($mem->fetchAll(PDO::FETCH_COLUMN) as $name) {
        $n = fx_norm((string) $name);
        if (substr_count($n, ' ') >= 1) {
            $names[] = $n;
        }
    }
    $cards = array_values(array_filter($accounts, static fn(array $a): bool => $a['kind'] === 'credit_card' && (int) $a['id'] !== (int) $account['id']));
    return ['account' => $account, 'accounts' => $accounts, 'cards' => $cards, 'cats' => $cats, 'rules' => $rules, 'names' => $names];
}

function fx_suggest_category(array $ctx, string $kind, string $text): ?int
{
    $key = fx_rule_key($text);
    if ($key !== '') {
        foreach ([$key, implode(' ', array_slice(explode(' ', $key), 0, 2)), explode(' ', $key)[0]] as $candidate) {
            if (isset($ctx['rules'][$kind . '|' . $candidate])) {
                return $ctx['rules'][$kind . '|' . $candidate];
            }
        }
    }
    $norm = ' ' . fx_norm($text) . ' ';
    foreach (FX_KEYWORD_RULES as [$ruleKind, $catName, $words]) {
        if ($ruleKind !== $kind) {
            continue;
        }
        foreach ($words as $w) {
            if (str_contains($norm, strlen($w) <= 4 ? ' ' . $w . ' ' : $w)) {
                return $ctx['cats'][$kind . '|' . fx_norm($catName)] ?? null;
            }
        }
    }
    return null;
}

/**
 * Sugestao para uma linha do extrato: tipo, categoria e conta da outra ponta (transferencias).
 * @return array{kind: string, amount: int, category_id: ?int, to_account_id: ?int, note: string, from_other: bool}
 */
function fx_suggest_row(array $ctx, array $row): array
{
    $signed = (int) $row['amount'];
    $amount = abs($signed);
    $text = trim($row['type'] . ' ' . $row['description'] . ' ' . $row['detail']);
    $norm = fx_norm($text);
    $account = $ctx['account'];
    $isCardStatement = $account['kind'] === 'credit_card';

    // 1) Pagamento de fatura numa conta corrente => transferencia para o cartao.
    if (!$isCardStatement && $signed < 0 && preg_match('/pagamento (de |da )?fatura|pgto fatura|pag fatura/', $norm)) {
        $card = null;
        foreach ($ctx['cards'] as $c) {
            if ((int) $c['pay_account_id'] === (int) $account['id']) {
                $card = $c;
                break;
            }
        }
        $card ??= count($ctx['cards']) === 1 ? $ctx['cards'][0] : null;
        if ($card) {
            return ['kind' => 'transfer', 'amount' => $amount, 'category_id' => null, 'to_account_id' => (int) $card['id'], 'note' => 'Pagamento de fatura', 'from_other' => false];
        }
        return ['kind' => 'expense', 'amount' => $amount, 'category_id' => null, 'to_account_id' => null, 'note' => 'Pagamento de fatura: cadastre o cartão para virar transferência', 'from_other' => false];
    }
    // 1b) Pagamento recebido numa fatura de cartao => transferencia vinda da conta de pagamento.
    if ($isCardStatement && $signed > 0 && preg_match('/pagamento|pgto/', $norm) && !preg_match('/estorno|reembolso/', $norm)) {
        $pay = $account['pay_account_id'] ? (int) $account['pay_account_id'] : null;
        if ($pay) {
            return ['kind' => 'transfer', 'amount' => $amount, 'category_id' => null, 'to_account_id' => $pay, 'note' => 'Pagamento da fatura', 'from_other' => true];
        }
    }
    // 1c) Caixinha / RDB do Nubank ("Aplicação RDB", "Resgate RDB", "Dinheiro guardado"): o dinheiro so muda de lugar.
    // Com uma conta de investimento ou poupanca no espaco, vira transferencia para (ou de) ela.
    if (!$isCardStatement && preg_match('/\b(aplicacao rdb|resgate rdb|dinheiro guardado|dinheiro resgatado|caixinha)\b/', $norm)) {
        $boxes = array_values(array_filter($ctx['accounts'], static fn(array $a): bool => in_array($a['kind'], ['investment', 'savings'], true) && (int) $a['id'] !== (int) $account['id']));
        $named = array_values(array_filter($boxes, static fn(array $a): bool => str_contains(fx_norm((string) $a['name']), 'caixinha')));
        $box = count($named) === 1 ? $named[0] : (count($boxes) === 1 ? $boxes[0] : null);
        if ($box) {
            return ['kind' => 'transfer', 'amount' => $amount, 'category_id' => null, 'to_account_id' => (int) $box['id'], 'note' => 'Caixinha', 'from_other' => $signed > 0];
        }
        return ['kind' => $signed > 0 ? 'income' : 'expense', 'amount' => $amount, 'category_id' => null, 'to_account_id' => null, 'note' => 'Caixinha: escolha a conta de investimento para virar transferência', 'from_other' => false];
    }
    // 2) Outra conta do espaco citada pelo numero => transferencia entre contas proprias.
    $digits = fx_digits($text);
    foreach ($ctx['accounts'] as $other) {
        $num = fx_digits((string) $other['number']);
        if ((int) $other['id'] !== (int) $account['id'] && strlen($num) >= 5 && str_contains($digits, $num)) {
            return ['kind' => 'transfer', 'amount' => $amount, 'category_id' => null, 'to_account_id' => (int) $other['id'], 'note' => 'Transferência entre suas contas', 'from_other' => $signed > 0];
        }
    }
    $kind = $signed > 0 ? 'income' : 'expense';
    $note = '';
    // 3) Nome de um integrante do espaco => provavel transferencia entre contas proprias (falta saber qual conta).
    foreach ($ctx['names'] as $name) {
        if (str_contains($norm, $name) && preg_match('/transf|pix|ted|doc/', $norm)) {
            $note = 'own';
            break;
        }
    }
    $category = $note === 'own' ? null : fx_suggest_category($ctx, $kind, $row['description'] !== '' ? $row['description'] . ' ' . $row['type'] : $text);
    return ['kind' => $kind, 'amount' => $amount, 'category_id' => $category, 'to_account_id' => null, 'note' => $note, 'from_other' => false];
}

/**
 * Cria a importacao em revisao. Entrada: account_id, source, filename, bank, meta{...}, rows[{date, type, description, detail, amount(+/- centavos)}].
 */
function fx_action_import_prepare(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $account = fx_account($pdo, $space['id'], $in['account_id'] ?? 0);
    $source = in_array($in['source'] ?? '', ['pdf', 'pdf-ai', 'ofx', 'csv'], true) ? (string) $in['source'] : 'csv';
    if (is_array($in['rows'] ?? null) && count($in['rows']) > FX_IMPORT_MAX_ROWS) {
        throw new FxHttpException('too_many_rows', 422);
    }
    $raw = is_array($in['rows'] ?? null) ? $in['rows'] : [];
    $rows = [];
    foreach ($raw as $r) {
        if (!is_array($r)) {
            continue;
        }
        $amount = fx_int($r['amount'] ?? null);
        try {
            $date = fx_date($r['date'] ?? '');
        } catch (FxHttpException) {
            continue;
        }
        if (!$amount || abs($amount) > 99_999_999_999) {
            continue;
        }
        $rows[] = [
            'date' => $date, 'type' => fx_str($r['type'] ?? '', 60), 'description' => fx_str($r['description'] ?? '', 200),
            'detail' => fx_str($r['detail'] ?? '', 300), 'amount' => $amount,
        ];
    }
    if ($rows === []) {
        throw new FxHttpException('no_rows', 422);
    }
    $meta = is_array($in['meta'] ?? null) ? $in['meta'] : [];
    $money = static fn(mixed $v): ?string => fx_int($v) !== null ? fx_dec((int) fx_int($v)) : null;
    $dates = array_column($rows, 'date');
    // Uma transacao so: extratos anuais tem mais de mil linhas (uma gravacao por linha seria lenta na hospedagem).
    $pdo->beginTransaction();
    try {
        $pdo->prepare(
            'INSERT INTO fx_imports (space_id, account_id, source, filename, bank, period_start, period_end, opening, closing, total_in, total_out, yield_amount, rows_total, created_by)
             VALUES (:s, :a, :src, :f, :b, :ps, :pe, :o, :c, :ti, :to, :y, :n, :u)'
        )->execute([
            's' => $space['id'], 'a' => $account['id'], 'src' => $source, 'f' => fx_str($in['filename'] ?? '', 160), 'b' => fx_str($in['bank'] ?? ($meta['bank'] ?? ''), 60),
            'ps' => fx_date($meta['period_start'] ?? '', false) ?? min($dates), 'pe' => fx_date($meta['period_end'] ?? '', false) ?? max($dates),
            'o' => $money($meta['opening'] ?? null), 'c' => $money($meta['closing'] ?? null), 'ti' => $money($meta['total_in'] ?? null),
            'to' => $money($meta['total_out'] ?? null), 'y' => fx_int($meta['yield'] ?? null) ? $money($meta['yield']) : null, 'n' => count($rows), 'u' => $user['id'],
        ]);
        $importId = (int) $pdo->lastInsertId();
        fx_import_analyze($pdo, $space['id'], $account, $importId, $rows);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return fx_import_payload($pdo, $space['id'], $importId);
}

/** Classifica cada linha (sugestoes + duplicados) e grava as linhas da importacao. */
function fx_import_analyze(PDO $pdo, int $spaceId, array $account, int $importId, array $rows): void
{
    $ctx = fx_suggest_context($pdo, $spaceId, $account);
    $dates = array_column($rows, 'date');
    $from = (new DateTimeImmutable(min($dates)))->modify('-' . FX_MATCH_WINDOW_DAYS . ' day')->format('Y-m-d');
    $to = (new DateTimeImmutable(max($dates)))->modify('+' . FX_MATCH_WINDOW_DAYS . ' day')->format('Y-m-d');
    $stmt = $pdo->prepare(
        'SELECT id, account_id, to_account_id, kind, amount, date, description FROM fx_transactions
         WHERE space_id = :s AND deleted_at IS NULL AND date BETWEEN :a AND :b AND (account_id = :acc OR to_account_id = :acc2)'
    );
    $stmt->execute(['s' => $spaceId, 'a' => $from, 'b' => $to, 'acc' => $account['id'], 'acc2' => $account['id']]);
    $existing = $stmt->fetchAll();
    // Parcelas ja lancadas no cartao: a fatura do banco pode trazer "2/3" com a data da compra original,
    // entao estas casam por numero da parcela + valor + descricao, sem olhar a data.
    $installments = [];
    if ($account['kind'] === 'credit_card') {
        $inst = $pdo->prepare(
            'SELECT id, account_id, to_account_id, kind, amount, date, description, inst_no, inst_total FROM fx_transactions
             WHERE space_id = :s AND account_id = :acc AND deleted_at IS NULL AND inst_group IS NOT NULL'
        );
        $inst->execute(['s' => $spaceId, 'acc' => $account['id']]);
        $installments = $inst->fetchAll();
    }
    $used = [];
    $insert = $pdo->prepare(
        'INSERT INTO fx_import_rows (import_id, n, date, description, detail, amount, kind, category_id, to_account_id, match_status, match_tx_id, include, note)
         VALUES (:i, :n, :d, :desc, :det, :v, :k, :c, :to, :ms, :mt, :inc, :note)'
    );
    foreach ($rows as $n => $row) {
        $sug = fx_suggest_row($ctx, $row);
        $signed = (int) $row['amount'];
        $best = null;
        $bestScore = 0.0;
        foreach ($existing as $tx) {
            if (isset($used[$tx['id']]) || fx_to_cents($tx['amount']) !== $sug['amount']) {
                continue;
            }
            // Mesmo sentido do dinheiro na conta importada.
            $txSigned = ((int) $tx['account_id'] === (int) $account['id'] && $tx['kind'] !== 'income') ? -1 : 1;
            if (($signed > 0 ? 1 : -1) !== $txSigned) {
                continue;
            }
            $days = abs((strtotime((string) $tx['date']) - strtotime($row['date'])) / 86400);
            $sim = fx_similarity($row['description'] . ' ' . $row['detail'], (string) $tx['description']);
            $score = ($tx['kind'] === 'transfer' && $sug['kind'] === 'transfer' ? 0.6 : $sim) + ($days === 0.0 ? 0.35 : 0.2 - $days * 0.05);
            if ($score > $bestScore) {
                $best = $tx;
                $bestScore = $score;
            }
        }
        $status = 'new';
        $include = 1;
        if ($installments && preg_match_all('~(?<![\d/])(\d{1,2})\s*(?:/|de)\s*(\d{1,2})(?![\d/])~i', $row['description'] . ' ' . $row['detail'], $marks, PREG_SET_ORDER)) {
            foreach ($marks as $mk) {
                if ((int) $mk[1] < 1 || (int) $mk[2] < 2 || (int) $mk[1] > (int) $mk[2]) {
                    continue;
                }
                foreach ($installments as $tx) {
                    if (!isset($used[$tx['id']]) && (int) $tx['inst_no'] === (int) $mk[1] && (int) $tx['inst_total'] === (int) $mk[2]
                        && fx_to_cents($tx['amount']) === $sug['amount'] && fx_similarity($row['description'], (string) $tx['description']) >= 0.3) {
                        $best = $tx;
                        $status = 'duplicate';
                        $used[$tx['id']] = true;
                        $include = 0;
                        break 2;
                    }
                }
            }
        }
        if ($best !== null && $status === 'new') {
            $sameDay = $best['date'] === $row['date'];
            $sim = fx_similarity($row['description'] . ' ' . $row['detail'], (string) $best['description']);
            if ($best['kind'] === 'transfer' && $sug['kind'] === 'transfer') {
                $status = 'transfer_match';
            } elseif ($sameDay && ($sim >= 0.34 || fx_norm($row['description']) === fx_norm((string) $best['description']))) {
                $status = 'duplicate';
            } elseif ($sim >= 0.3 || $sameDay) {
                $status = 'possible_duplicate';
            }
            if ($status !== 'new') {
                $used[$best['id']] = true;
                $include = 0;
            }
        }
        $toAccount = $sug['to_account_id'];
        $insert->execute([
            'i' => $importId, 'n' => $n, 'd' => $row['date'], 'desc' => $row['description'] !== '' ? $row['description'] : ($row['type'] !== '' ? $row['type'] : 'Lançamento'),
            'det' => trim($row['type'] . ($row['detail'] !== '' ? ' · ' . $row['detail'] : ''), ' ·'), 'v' => fx_dec($signed), 'k' => $sug['kind'],
            'c' => $sug['category_id'], 'to' => $toAccount, 'ms' => $status, 'mt' => $status !== 'new' ? $best['id'] : null, 'inc' => $include,
            'note' => $sug['note'] . ($sug['from_other'] ? '|in' : ''),
        ]);
    }
}

/** @return array<string, mixed> */
function fx_import_payload(PDO $pdo, int $spaceId, int $importId): array
{
    $imp = fx_import_row($pdo, $spaceId, $importId);
    $stmt = $pdo->prepare('SELECT * FROM fx_import_rows WHERE import_id = :i ORDER BY date DESC, n');
    $stmt->execute(['i' => $importId]);
    $rows = array_map(static function (array $r): array {
        [$note, $flag] = explode('|', (string) $r['note']) + [1 => ''];
        return [
            'id' => (int) $r['id'], 'n' => (int) $r['n'], 'date' => $r['date'], 'description' => $r['description'], 'detail' => $r['detail'],
            'amount' => fx_to_cents($r['amount']), 'kind' => $r['kind'], 'category_id' => $r['category_id'] !== null ? (int) $r['category_id'] : null,
            'to_account_id' => $r['to_account_id'] !== null ? (int) $r['to_account_id'] : null, 'match' => $r['match_status'],
            'match_tx_id' => $r['match_tx_id'] !== null ? (int) $r['match_tx_id'] : null, 'include' => (bool) $r['include'], 'note' => $note,
            'incoming' => $flag === 'in',
        ];
    }, $stmt->fetchAll());
    $nullable = static fn(mixed $v): ?int => $v !== null ? fx_to_cents($v) : null;
    $sumIn = 0;
    $sumOut = 0;
    foreach ($rows as $r) {
        if ($r['amount'] > 0) {
            $sumIn += $r['amount'];
        } else {
            $sumOut -= $r['amount'];
        }
    }
    return [
        'import' => [
            'id' => (int) $imp['id'], 'account_id' => (int) $imp['account_id'], 'source' => $imp['source'], 'filename' => $imp['filename'], 'bank' => $imp['bank'],
            'period_start' => $imp['period_start'], 'period_end' => $imp['period_end'], 'opening' => $nullable($imp['opening']), 'closing' => $nullable($imp['closing']),
            'total_in' => $nullable($imp['total_in']), 'total_out' => $nullable($imp['total_out']), 'yield' => $nullable($imp['yield_amount'] ?? null), 'status' => $imp['status'],
            'rows_total' => (int) $imp['rows_total'], 'rows_imported' => (int) $imp['rows_imported'], 'created_at' => fx_iso($imp['created_at']),
            'sum_in' => $sumIn, 'sum_out' => $sumOut,
        ],
        'rows' => $rows,
    ];
}

function fx_action_import_get(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    return fx_import_payload($pdo, $space['id'], (int) fx_int($_GET['id'] ?? 0));
}

function fx_action_imports_list(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $stmt = $pdo->prepare("SELECT * FROM fx_imports WHERE space_id = :s AND status <> 'cancelled' ORDER BY id DESC LIMIT 30");
    $stmt->execute(['s' => $space['id']]);
    return ['items' => array_map(static fn(array $i): array => [
        'id' => (int) $i['id'], 'account_id' => (int) $i['account_id'], 'source' => $i['source'], 'filename' => $i['filename'], 'bank' => $i['bank'],
        'period_start' => $i['period_start'], 'period_end' => $i['period_end'], 'status' => $i['status'], 'rows_total' => (int) $i['rows_total'],
        'rows_imported' => (int) $i['rows_imported'], 'created_at' => fx_iso($i['created_at']),
    ], $stmt->fetchAll())];
}

/** Ajustes da revisao: incluir/ignorar, tipo, categoria e conta da outra ponta. */
function fx_action_import_update(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $imp = fx_import_row($pdo, $space['id'], (int) fx_int($in['id'] ?? 0));
    if ($imp['status'] !== 'review') {
        throw new FxHttpException('import_closed', 409);
    }
    $get = $pdo->prepare('SELECT * FROM fx_import_rows WHERE id = :r AND import_id = :i');
    $upd = $pdo->prepare('UPDATE fx_import_rows SET include = :inc, kind = :k, category_id = :c, to_account_id = :to, note = :note WHERE id = :r');
    // "Marcar todos" num extrato anual muda mais de mil linhas de uma vez: uma transacao so.
    $pdo->beginTransaction();
    try {
        if (fx_import_lock($pdo, (int) $imp['id']) !== 'review') {
            throw new FxHttpException('import_closed', 409);
        }
        fx_import_apply_changes($pdo, $space, $imp, array_slice((array) ($in['rows'] ?? []), 0, FX_IMPORT_MAX_ROWS), $get, $upd);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return fx_import_payload($pdo, $space['id'], (int) $imp['id']);
}

/**
 * Trava a importacao ate o fim da transacao e devolve o status atual. Atualizar, importar e descartar
 * passam por aqui, entao um espera o outro (ex.: "Descartar" enquanto o lote de "marcar todos" ainda grava).
 */
function fx_import_lock(PDO $pdo, int $importId): string
{
    $stmt = $pdo->prepare('SELECT status FROM fx_imports WHERE id = :id FOR UPDATE');
    $stmt->execute(['id' => $importId]);
    return (string) $stmt->fetchColumn();
}

function fx_import_apply_changes(PDO $pdo, array $space, array $imp, array $changes, PDOStatement $get, PDOStatement $upd): void
{
    foreach ($changes as $change) {
        if (!is_array($change)) {
            continue;
        }
        $get->execute(['r' => (int) fx_int($change['id'] ?? 0), 'i' => $imp['id']]);
        $row = $get->fetch();
        if (!$row) {
            continue;
        }
        $kind = array_key_exists('kind', $change) && in_array($change['kind'], FX_TX_KINDS, true) ? (string) $change['kind'] : (string) $row['kind'];
        $to = array_key_exists('to_account_id', $change) ? fx_int($change['to_account_id']) : ($row['to_account_id'] !== null ? (int) $row['to_account_id'] : null);
        if ($to) {
            $to = (int) fx_account($pdo, $space['id'], $to)['id'];
        }
        $cat = array_key_exists('category_id', $change) ? fx_int($change['category_id']) : ($row['category_id'] !== null ? (int) $row['category_id'] : null);
        if ($kind === 'transfer') {
            $cat = null;
        } elseif ($cat) {
            $cat = fx_category($pdo, $space['id'], $cat, $kind)['id'] ?? null;
        }
        $note = (string) $row['note'];
        if (array_key_exists('incoming', $change)) {
            $note = explode('|', $note)[0] . (fx_bool($change['incoming']) ? '|in' : '');
        }
        $upd->execute([
            'inc' => array_key_exists('include', $change) ? (fx_bool($change['include']) ? 1 : 0) : (int) $row['include'],
            'k' => $kind, 'c' => $cat, 'to' => $kind === 'transfer' ? $to : null, 'note' => $note, 'r' => $row['id'],
        ]);
    }
}

/** Grava os lancamentos marcados. Transferencias sem a outra conta viram receita/despesa comum. */
function fx_action_import_commit(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $imp = fx_import_row($pdo, $space['id'], (int) fx_int(fx_input()['id'] ?? 0));
    if ($imp['status'] !== 'review') {
        throw new FxHttpException('import_closed', 409);
    }
    $account = fx_account($pdo, $space['id'], $imp['account_id']);
    $stmt = $pdo->prepare('SELECT * FROM fx_import_rows WHERE import_id = :i AND include = 1 ORDER BY date, n');
    $created = 0;
    $pdo->beginTransaction();
    try {
        // Trava antes de ler as linhas: dois cliques em "Importar" nao gravam em dobro.
        if (fx_import_lock($pdo, (int) $imp['id']) !== 'review') {
            throw new FxHttpException('import_closed', 409);
        }
        $stmt->execute(['i' => $imp['id']]);
        foreach ($stmt->fetchAll() as $r) {
            $signed = fx_to_cents($r['amount']);
            $kind = (string) $r['kind'];
            $incoming = str_ends_with((string) $r['note'], '|in');
            $other = $r['to_account_id'] !== null ? fx_account($pdo, $space['id'], $r['to_account_id']) : null;
            if ($kind === 'transfer' && !$other) {
                $kind = $signed > 0 ? 'income' : 'expense';
            }
            $tx = [
                'kind' => $kind, 'amount' => abs($signed), 'date' => $r['date'], 'account' => $account, 'to_account' => null,
                'category_id' => $kind === 'transfer' ? null : ($r['category_id'] !== null ? (int) $r['category_id'] : null),
                'description' => mb_substr((string) $r['description'], 0, 200), 'notes' => mb_substr((string) $r['detail'], 0, 1000), 'status' => 'paid', 'invoice_month' => null,
            ];
            if ($kind === 'transfer') {
                // Dinheiro entrou na conta importada => a outra conta e a origem.
                if ($incoming || $signed > 0) {
                    $tx['account'] = $other;
                    $tx['to_account'] = $account;
                } else {
                    $tx['to_account'] = $other;
                }
                if ($tx['to_account']['kind'] === 'credit_card') {
                    $tx['invoice_month'] = fx_invoice_to_pay($tx['date'], max(1, (int) $tx['to_account']['closing_day']));
                }
            } elseif ($account['kind'] === 'credit_card') {
                $tx['invoice_month'] = fx_invoice_month($tx['date'], max(1, (int) $account['closing_day']));
                if (preg_match('/\((\d{1,2})\s*\/\s*(\d{1,2})\)|parcela\s+(\d{1,2})\s*(?:de|\/)\s*(\d{1,2})/i', (string) $r['description'] . ' ' . $r['detail'], $m)) {
                    $tx['notes'] = trim($tx['notes'] . ' · parcela ' . ($m[1] ?: $m[3]) . '/' . ($m[2] ?: $m[4]), ' ·');
                }
            }
            fx_insert_tx($pdo, $space['id'], (int) $user['id'], $tx, ['import_id' => (int) $imp['id'], 'invoice_month' => $tx['invoice_month']]);
            if ($tx['category_id']) {
                fx_learn_rule($pdo, $space['id'], (string) $r['description'], (int) $tx['category_id'], $kind);
            }
            $created++;
        }
        $pdo->prepare("UPDATE fx_imports SET status = 'done', rows_imported = :n, finished_at = NOW() WHERE id = :id")->execute(['n' => $created, 'id' => $imp['id']]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['ok' => true, 'created' => $created];
}

function fx_action_import_cancel(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $imp = fx_import_row($pdo, $space['id'], (int) fx_int($in['id'] ?? 0));
    $pdo->beginTransaction();
    try {
        $status = fx_import_lock($pdo, (int) $imp['id']);
        if ($status === 'done' && fx_bool($in['undo'] ?? false)) {
            // Desfazer uma importacao concluida: apaga (suave) o que ela criou.
            $ids = $pdo->prepare('SELECT id FROM fx_transactions WHERE import_id = :i AND space_id = :s AND deleted_at IS NULL');
            $ids->execute(['i' => $imp['id'], 's' => $space['id']]);
            fx_soft_delete($pdo, $space['id'], array_map('intval', $ids->fetchAll(PDO::FETCH_COLUMN)));
        }
        $pdo->prepare("UPDATE fx_imports SET status = 'cancelled' WHERE id = :id")->execute(['id' => $imp['id']]);
        $pdo->prepare('DELETE FROM fx_import_rows WHERE import_id = :id')->execute(['id' => $imp['id']]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['ok' => true];
}

// ─────────────────────────────────────────────────────────────────────────
// Exportacao e backup
// ─────────────────────────────────────────────────────────────────────────

/** Download direto (GET ?action=export&format=json|csv). Nao usa o envelope JSON da API. */
function fx_action_export(PDO $pdo): never
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $s = $space['id'];
    $format = ($_GET['format'] ?? 'json') === 'csv' ? 'csv' : 'json';
    $info = $pdo->prepare('SELECT name, currency FROM fx_spaces WHERE id = :s');
    $info->execute(['s' => $s]);
    $spaceInfo = $info->fetch();
    $accounts = $pdo->prepare('SELECT * FROM fx_accounts WHERE space_id = :s ORDER BY id');
    $accounts->execute(['s' => $s]);
    $accounts = $accounts->fetchAll();
    $categories = $pdo->prepare('SELECT * FROM fx_categories WHERE space_id = :s ORDER BY id');
    $categories->execute(['s' => $s]);
    $categories = $categories->fetchAll();
    $txs = $pdo->prepare('SELECT * FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL ORDER BY date, id');
    $txs->execute(['s' => $s]);
    $slug = preg_replace('/[^a-z0-9]+/', '-', fx_norm((string) $spaceInfo['name'])) ?: 'fluxo';
    $stamp = date('Y-m-d');
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if ($format === 'csv') {
        $accName = array_column($accounts, 'name', 'id');
        $catName = array_column($categories, 'name', 'id');
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="fluxo91-' . $slug . '-' . $stamp . '.csv"');
        $out = fopen('php://output', 'wb');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, ['Data', 'Descrição', 'Valor', 'Tipo', 'Conta', 'Conta destino', 'Categoria', 'Situação', 'Fatura', 'Parcela', 'Observações'], ';');
        foreach ($txs->fetchAll() as $t) {
            $cents = fx_to_cents($t['amount']) * ($t['kind'] === 'expense' ? -1 : 1);
            fputcsv($out, [
                date('d/m/Y', strtotime((string) $t['date'])), $t['description'], number_format($cents / 100, 2, ',', ''),
                ['expense' => 'Despesa', 'income' => 'Receita', 'transfer' => 'Transferência'][$t['kind']] ?? $t['kind'],
                $accName[$t['account_id']] ?? '', $t['to_account_id'] ? ($accName[$t['to_account_id']] ?? '') : '', $t['category_id'] ? ($catName[$t['category_id']] ?? '') : '',
                $t['status'] === 'paid' ? 'Pago' : 'Pendente', $t['invoice_month'] ?? '', $t['inst_no'] ? $t['inst_no'] . '/' . $t['inst_total'] : '', $t['notes'],
            ], ';');
        }
        fclose($out);
        exit;
    }
    $rec = $pdo->prepare('SELECT * FROM fx_recurring WHERE space_id = :s ORDER BY id');
    $rec->execute(['s' => $s]);
    $shop = $pdo->prepare('SELECT * FROM fx_shop_lists WHERE space_id = :s ORDER BY id');
    $shop->execute(['s' => $s]);
    $shopLists = $shop->fetchAll();
    $shopItems = [];
    $si = $pdo->prepare('SELECT * FROM fx_shop_items WHERE space_id = :s ORDER BY list_id, sort, id');
    $si->execute(['s' => $s]);
    foreach ($si->fetchAll() as $i) {
        $shopItems[(int) $i['list_id']][] = fx_shop_item_payload($i);
    }
    $backup = [
        'format' => 'fluxo-backup', 'version' => 1, 'exported_at' => gmdate('c'), 'space' => ['name' => $spaceInfo['name'], 'currency' => $spaceInfo['currency']],
        'accounts' => array_map(static fn(array $a): array => [
            'id' => (int) $a['id'], 'name' => $a['name'], 'kind' => $a['kind'], 'institution' => $a['institution'], 'color' => $a['color'],
            'initial' => fx_to_cents($a['initial_balance']), 'number' => $a['number'], 'credit_limit' => $a['credit_limit'] !== null ? fx_to_cents($a['credit_limit']) : null,
            'closing_day' => $a['closing_day'] !== null ? (int) $a['closing_day'] : null, 'due_day' => $a['due_day'] !== null ? (int) $a['due_day'] : null,
            'pay_account_id' => $a['pay_account_id'] !== null ? (int) $a['pay_account_id'] : null, 'in_total' => (bool) $a['in_total'], 'archived' => (bool) $a['archived'],
        ], $accounts),
        'categories' => array_map(static fn(array $c): array => ['id' => (int) $c['id'], 'name' => $c['name'], 'kind' => $c['kind'], 'icon' => $c['icon'], 'color' => $c['color'], 'archived' => (bool) $c['archived']], $categories),
        'transactions' => array_map('fx_tx_payload', $txs->fetchAll()),
        'recurring' => array_map('fx_recurring_payload', $rec->fetchAll()),
        'shopping' => array_map(static fn(array $l): array => fx_shop_list_payload($l, ['items' => $shopItems[(int) $l['id']] ?? []]), $shopLists),
    ];
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Disposition: attachment; filename="fluxo91-' . $slug . '-' . $stamp . '.json"');
    echo json_encode($backup, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}

/**
 * Restaura um backup JSON do Fluxo91 no espaco atual, juntando por nome: contas e categorias com o mesmo nome sao
 * reaproveitadas; lancamentos identicos (mesma conta, data, valor e descricao) nao sao duplicados.
 */
function fx_action_restore_backup(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $data = fx_input()['backup'] ?? null;
    if (!is_array($data) || ($data['format'] ?? '') !== 'fluxo-backup' || !is_array($data['transactions'] ?? null)) {
        throw new FxHttpException('invalid_backup', 422);
    }
    $s = $space['id'];
    $pdo->beginTransaction();
    try {
        $accMap = [];
        $existingAcc = [];
        $q = $pdo->prepare('SELECT id, name FROM fx_accounts WHERE space_id = :s');
        $q->execute(['s' => $s]);
        foreach ($q->fetchAll() as $a) {
            $existingAcc[fx_norm((string) $a['name'])] = (int) $a['id'];
        }
        $insAcc = $pdo->prepare(
            'INSERT INTO fx_accounts (space_id, name, kind, institution, color, initial_balance, number, credit_limit, closing_day, due_day, in_total, archived)
             VALUES (:s, :n, :k, :i, :c, :ib, :num, :cl, :cd, :dd, :it, :ar)'
        );
        foreach (array_slice((array) ($data['accounts'] ?? []), 0, 200) as $a) {
            $key = fx_norm(fx_str($a['name'] ?? '', 60));
            if ($key === '') {
                continue;
            }
            if (!isset($existingAcc[$key])) {
                $kind = in_array($a['kind'] ?? '', FX_ACCOUNT_KINDS, true) ? $a['kind'] : 'checking';
                $insAcc->execute([
                    's' => $s, 'n' => fx_str($a['name'], 60), 'k' => $kind, 'i' => fx_str($a['institution'] ?? '', 40),
                    'c' => preg_match('/^#[0-9A-Fa-f]{6}$/', (string) ($a['color'] ?? '')) ? $a['color'] : '#6B6B70', 'ib' => fx_dec((int) (fx_int($a['initial'] ?? 0) ?? 0)),
                    'num' => fx_str($a['number'] ?? '', 40), 'cl' => fx_int($a['credit_limit'] ?? null) !== null ? fx_dec((int) fx_int($a['credit_limit'])) : null,
                    'cd' => fx_int($a['closing_day'] ?? null), 'dd' => fx_int($a['due_day'] ?? null), 'it' => fx_bool($a['in_total'] ?? true) ? 1 : 0, 'ar' => fx_bool($a['archived'] ?? false) ? 1 : 0,
                ]);
                $existingAcc[$key] = (int) $pdo->lastInsertId();
            }
            $accMap[(int) ($a['id'] ?? 0)] = $existingAcc[$key];
        }
        $catMap = [];
        $existingCat = [];
        $q = $pdo->prepare('SELECT id, name, kind FROM fx_categories WHERE space_id = :s');
        $q->execute(['s' => $s]);
        foreach ($q->fetchAll() as $c) {
            $existingCat[$c['kind'] . '|' . fx_norm((string) $c['name'])] = (int) $c['id'];
        }
        $insCat = $pdo->prepare('INSERT INTO fx_categories (space_id, name, kind, icon, color) VALUES (:s, :n, :k, :i, :c)');
        foreach (array_slice((array) ($data['categories'] ?? []), 0, 500) as $c) {
            $kind = ($c['kind'] ?? '') === 'income' ? 'income' : 'expense';
            $key = $kind . '|' . fx_norm(fx_str($c['name'] ?? '', 50));
            if ($key === $kind . '|') {
                continue;
            }
            if (!isset($existingCat[$key])) {
                $insCat->execute(['s' => $s, 'n' => fx_str($c['name'], 50), 'k' => $kind,
                    'i' => preg_match('/^[a-z0-9-]{2,32}$/', (string) ($c['icon'] ?? '')) ? $c['icon'] : 'tag',
                    'c' => preg_match('/^#[0-9A-Fa-f]{6}$/', (string) ($c['color'] ?? '')) ? $c['color'] : '#8A8B84']);
                $existingCat[$key] = (int) $pdo->lastInsertId();
            }
            $catMap[(int) ($c['id'] ?? 0)] = $existingCat[$key];
        }
        // Quantas vezes cada lancamento (conta+data+valor+descricao) ja existe: compras iguais no mesmo dia e parcelas
        // de mesmo valor sao legitimas, entao so pula a quantidade que ja esta no espaco.
        $have = [];
        $fps = $pdo->prepare('SELECT fingerprint, COUNT(*) AS n FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL AND fingerprint IS NOT NULL GROUP BY fingerprint');
        $fps->execute(['s' => $s]);
        foreach ($fps->fetchAll() as $row) {
            $have[$row['fingerprint']] = (int) $row['n'];
        }
        $groups = [];
        $accRows = [];
        $created = 0;
        $skipped = 0;
        foreach (array_slice($data['transactions'], 0, 50000) as $t) {
            $accId = $accMap[(int) ($t['account_id'] ?? 0)] ?? null;
            $kind = in_array($t['kind'] ?? '', FX_TX_KINDS, true) ? $t['kind'] : null;
            $amount = fx_int($t['amount'] ?? null);
            $date = (string) ($t['date'] ?? '');
            if (!$accId || !$kind || !$amount || $amount <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
                $skipped++;
                continue;
            }
            $toId = $kind === 'transfer' ? ($accMap[(int) ($t['to_account_id'] ?? 0)] ?? null) : null;
            if ($kind === 'transfer' && !$toId) {
                $skipped++;
                continue;
            }
            $desc = fx_str($t['description'] ?? '', 200);
            $fingerprint = fx_fingerprint($accId, $date, $amount, $desc);
            if (($have[$fingerprint] ?? 0) > 0) {
                $have[$fingerprint]--;
                $skipped++;
                continue;
            }
            $accRows[$accId] ??= fx_account($pdo, $s, $accId);
            $accRows[$toId ?? 0] ??= $toId ? fx_account($pdo, $s, $toId) : null;
            $extra = [];
            if (is_string($t['inst_group'] ?? null) && $t['inst_group'] !== '' && fx_int($t['inst_no'] ?? null) && fx_int($t['inst_total'] ?? null)) {
                $groups[$t['inst_group']] ??= bin2hex(random_bytes(8));
                $extra = ['inst_group' => $groups[$t['inst_group']], 'inst_no' => fx_int($t['inst_no']), 'inst_total' => fx_int($t['inst_total'])];
            }
            fx_insert_tx($pdo, $s, (int) $user['id'], [
                'kind' => $kind, 'amount' => $amount, 'date' => $date, 'account' => $accRows[$accId], 'to_account' => $toId ? $accRows[$toId] : null,
                'category_id' => $kind !== 'transfer' ? ($catMap[(int) ($t['category_id'] ?? 0)] ?? null) : null, 'description' => $desc,
                'notes' => fx_str($t['notes'] ?? '', 1000), 'status' => ($t['status'] ?? 'paid') === 'pending' ? 'pending' : 'paid',
                'invoice_month' => preg_match('/^\d{4}-\d{2}$/', (string) ($t['invoice_month'] ?? '')) ? $t['invoice_month'] : null,
            ], $extra);
            $created++;
        }
        // Contas fixas: recria as que ainda nao existem (mesma descricao, valor, conta e dia).
        $sameRule = $pdo->prepare('SELECT COUNT(*) FROM fx_recurring WHERE space_id = :s AND account_id = :a AND description = :d AND amount = :v AND day = :day');
        foreach (array_slice((array) ($data['recurring'] ?? []), 0, 500) as $rr) {
            $accId = $accMap[(int) ($rr['account_id'] ?? 0)] ?? null;
            $kind = in_array($rr['kind'] ?? '', FX_TX_KINDS, true) ? $rr['kind'] : null;
            $amount = fx_int($rr['amount'] ?? null);
            $start = (string) ($rr['start_date'] ?? '');
            $toId = $kind === 'transfer' ? ($accMap[(int) ($rr['to_account_id'] ?? 0)] ?? null) : null;
            if (!$accId || !$kind || !$amount || $amount <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $start) || ($kind === 'transfer' && !$toId)) {
                continue;
            }
            $sameRule->execute(['s' => $s, 'a' => $accId, 'd' => fx_str($rr['description'] ?? '', 200), 'v' => fx_dec($amount), 'day' => (int) ($rr['day'] ?? 0)]);
            if ((int) $sameRule->fetchColumn() > 0) {
                continue;
            }
            $accRows[$accId] ??= fx_account($pdo, $s, $accId);
            $ruleId = fx_save_recurring_row($pdo, $s, (int) $user['id'], [
                'kind' => $kind, 'amount' => $amount, 'date' => $start, 'account' => $accRows[$accId], 'to_account' => $toId ? fx_account($pdo, $s, $toId) : null,
                'category_id' => $kind !== 'transfer' ? ($catMap[(int) ($rr['category_id'] ?? 0)] ?? null) : null, 'description' => fx_str($rr['description'] ?? '', 200),
            ], in_array($rr['freq'] ?? '', ['monthly', 'weekly', 'yearly'], true) ? $rr['freq'] : 'monthly', null,
                preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) ($rr['end_date'] ?? '')) ? $rr['end_date'] : null,
                fx_int($rr['remind_days'] ?? null));
            if (!fx_bool($rr['active'] ?? true)) {
                $pdo->prepare('UPDATE fx_recurring SET active = 0 WHERE id = :id')->execute(['id' => $ruleId]);
            }
            $pdo->prepare('UPDATE fx_recurring SET next_date = :d WHERE id = :id')->execute(['d' => max($start, (string) ($rr['next_date'] ?? $start)), 'id' => $ruleId]);
        }
        fx_restore_shopping($pdo, $s, (int) $user['id'], (array) ($data['shopping'] ?? []), $accMap, $catMap);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['ok' => true, 'created' => $created, 'skipped' => $skipped];
}

/**
 * Listas de compras do backup: recria as que ainda nao existem (mesmo nome, situacao e data). As finalizadas voltam
 * sem o vinculo com o lancamento (ele ja veio, ou nao, junto com os lancamentos do backup).
 */
function fx_restore_shopping(PDO $pdo, int $s, int $userId, array $lists, array $accMap, array $catMap): void
{
    $same = $pdo->prepare('SELECT COUNT(*) FROM fx_shop_lists WHERE space_id = :s AND name = :n AND status = :st AND shop_date <=> :d');
    $insList = $pdo->prepare(
        'INSERT INTO fx_shop_lists (space_id, name, store, status, budget, shop_date, paid_amount, items_amount, account_id, category_id, created_by, finished_at)
         VALUES (:s, :n, :store, :st, :b, :d, :p, :ia, :a, :c, :u, :f)'
    );
    $insItem = $pdo->prepare(
        'INSERT INTO fx_shop_items (list_id, space_id, name, name_key, section, qty, unit, price, checked, sort, note)
         VALUES (:l, :s, :n, :k, :sec, :q, :un, :p, :ch, :so, :no)'
    );
    foreach (array_slice($lists, 0, 2000) as $l) {
        $name = fx_str($l['name'] ?? '', 80);
        $status = ($l['status'] ?? '') === 'done' ? 'done' : 'open';
        $date = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) ($l['date'] ?? '')) ? (string) $l['date'] : null;
        if ($name === '' || ($status === 'done' && $date === null)) {
            continue;
        }
        $same->execute(['s' => $s, 'n' => $name, 'st' => $status, 'd' => $date]);
        if ((int) $same->fetchColumn() > 0) {
            continue;
        }
        $money = static fn(mixed $v): ?string => fx_int($v) !== null && fx_int($v) >= 0 ? fx_dec((int) fx_int($v)) : null;
        $insList->execute([
            's' => $s, 'n' => $name, 'store' => fx_str($l['store'] ?? '', 80), 'st' => $status, 'b' => $money($l['budget'] ?? null), 'd' => $date,
            'p' => $money($l['paid'] ?? null), 'ia' => $money($l['items_amount'] ?? null), 'a' => $accMap[(int) ($l['account_id'] ?? 0)] ?? null,
            'c' => $catMap[(int) ($l['category_id'] ?? 0)] ?? null, 'u' => $userId, 'f' => $status === 'done' ? $date . ' 12:00:00' : null,
        ]);
        $listId = (int) $pdo->lastInsertId();
        foreach (array_slice((array) ($l['items'] ?? []), 0, FX_SHOP_MAX_ITEMS) as $n => $i) {
            $iname = fx_str($i['name'] ?? '', 80);
            if ($iname === '') {
                continue;
            }
            $qty = is_numeric($i['qty'] ?? null) && (float) $i['qty'] > 0 && (float) $i['qty'] <= 99999 ? round((float) $i['qty'], 3) : 1;
            $insItem->execute([
                'l' => $listId, 's' => $s, 'n' => $iname, 'k' => mb_substr(fx_norm($iname), 0, 80) ?: mb_substr(mb_strtolower($iname), 0, 80),
                'sec' => in_array($i['section'] ?? '', FX_SHOP_SECTIONS, true) ? $i['section'] : 'outros', 'q' => $qty,
                'un' => in_array($i['unit'] ?? '', FX_SHOP_UNITS, true) ? $i['unit'] : 'un', 'p' => $money($i['price'] ?? null),
                'ch' => fx_bool($i['checked'] ?? false) ? 1 : 0, 'so' => (int) (fx_int($i['sort'] ?? null) ?? $n), 'no' => fx_str($i['note'] ?? '', 120),
            ]);
        }
    }
}
