<?php
declare(strict_types=1);

/**
 * Contas, categorias, lancamentos, cartoes (faturas), contas fixas (recorrencias) e o resumo do painel.
 *
 * Modelo:
 *  - expense/income movimentam uma conta; transfer tira de account_id e poe em to_account_id (uma linha so).
 *  - Cartao de credito e uma conta (kind = credit_card): compras sao despesas nele; pagar a fatura e uma transferencia
 *    da conta corrente para o cartao. Assim o gasto entra uma vez so (na compra) e o pagamento nao vira despesa de novo.
 *  - Cada compra no cartao guarda invoice_month (mes de fechamento da fatura); parcelas vao para as faturas seguintes.
 *  - status 'pending' = previsto/a pagar (nao entra no saldo atual, entra no previsto e gera lembrete).
 */

// ─────────────────────────────────────────────────────────────────────────
// Utilitarios de cartao e recorrencia
// ─────────────────────────────────────────────────────────────────────────

function fx_month_days(string $month): int
{
    return (int) (new DateTimeImmutable($month . '-01'))->format('t');
}

function fx_closing_date(string $month, int $closingDay): string
{
    return $month . '-' . str_pad((string) min(max(1, $closingDay), fx_month_days($month)), 2, '0', STR_PAD_LEFT);
}

/** Fatura (mes de fechamento) em que cai uma compra feita em $date. Compras a partir do dia de fechamento vao para a proxima. */
function fx_invoice_month(string $date, int $closingDay): string
{
    $month = substr($date, 0, 7);
    return $date >= fx_closing_date($month, $closingDay) ? substr(fx_add_months($month . '-01', 1), 0, 7) : $month;
}

function fx_invoice_due(string $month, int $closingDay, int $dueDay): string
{
    $dueMonth = $dueDay > $closingDay ? $month : substr(fx_add_months($month . '-01', 1), 0, 7);
    return $dueMonth . '-' . str_pad((string) min(max(1, $dueDay), fx_month_days($dueMonth)), 2, '0', STR_PAD_LEFT);
}

/** Fatura que um pagamento feito em $date quita: a ultima que ja fechou. */
function fx_invoice_to_pay(string $date, int $closingDay): string
{
    return substr(fx_add_months(fx_invoice_month($date, $closingDay) . '-01', -1), 0, 7);
}

function fx_fingerprint(int $accountId, string $date, int $cents, string $description): string
{
    return sha1($accountId . '|' . $date . '|' . $cents . '|' . fx_norm($description));
}

// ─────────────────────────────────────────────────────────────────────────
// Leitura de contas/categorias com checagem de espaco
// ─────────────────────────────────────────────────────────────────────────

/** @return array<string, mixed> */
function fx_account(PDO $pdo, int $spaceId, mixed $accountId): array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_accounts WHERE id = :id AND space_id = :s');
    $stmt->execute(['id' => (int) fx_int($accountId), 's' => $spaceId]);
    return $stmt->fetch() ?: throw new FxHttpException('invalid_account', 422);
}

/** @return array<string, mixed>|null */
function fx_category(PDO $pdo, int $spaceId, mixed $categoryId, ?string $kind = null): ?array
{
    $id = fx_int($categoryId);
    if (!$id) {
        return null;
    }
    $stmt = $pdo->prepare('SELECT * FROM fx_categories WHERE id = :id AND space_id = :s');
    $stmt->execute(['id' => $id, 's' => $spaceId]);
    $cat = $stmt->fetch();
    if (!$cat || ($kind !== null && $cat['kind'] !== $kind)) {
        throw new FxHttpException('invalid_category', 422);
    }
    return $cat;
}

/** @return list<array<string, mixed>> contas com saldo atual (pago ate hoje) e saldo total (inclui previstos) */
function fx_accounts_with_balances(PDO $pdo, int $spaceId): array
{
    $stmt = $pdo->prepare(
        "SELECT a.*,
            COALESCE(SUM(CASE WHEN t.id IS NOT NULL AND t.status = 'paid' AND t.date <= :today THEN
                (CASE WHEN t.account_id = a.id AND t.kind = 'income' THEN t.amount WHEN t.account_id = a.id THEN -t.amount ELSE t.amount END) END), 0) AS delta_now,
            COALESCE(SUM(CASE WHEN t.id IS NOT NULL THEN
                (CASE WHEN t.account_id = a.id AND t.kind = 'income' THEN t.amount WHEN t.account_id = a.id THEN -t.amount ELSE t.amount END) END), 0) AS delta_all
         FROM fx_accounts a
         LEFT JOIN fx_transactions t ON t.space_id = a.space_id AND t.deleted_at IS NULL
              AND (t.account_id = a.id OR (t.to_account_id = a.id AND t.kind = 'transfer'))
         WHERE a.space_id = :s GROUP BY a.id ORDER BY a.archived, (a.kind = 'credit_card'), a.sort, a.id"
    );
    $stmt->execute(['s' => $spaceId, 'today' => fx_today()]);
    $out = [];
    foreach ($stmt->fetchAll() as $a) {
        $initial = fx_to_cents($a['initial_balance']);
        $row = [
            'id' => (int) $a['id'],
            'name' => $a['name'],
            'kind' => $a['kind'],
            'institution' => $a['institution'],
            'color' => $a['color'],
            'initial' => $initial,
            'owner_user_id' => $a['owner_user_id'] !== null ? (int) $a['owner_user_id'] : null,
            'number' => $a['number'],
            'in_total' => (bool) $a['in_total'],
            'archived' => (bool) $a['archived'],
            'balance' => $initial + fx_to_cents($a['delta_now']),
            'balance_all' => $initial + fx_to_cents($a['delta_all']),
        ];
        if ($a['kind'] === 'credit_card') {
            $limit = $a['credit_limit'] !== null ? fx_to_cents($a['credit_limit']) : null;
            $used = max(0, -$row['balance_all']);
            $row += [
                'credit_limit' => $limit,
                'closing_day' => (int) $a['closing_day'],
                'due_day' => (int) $a['due_day'],
                'pay_account_id' => $a['pay_account_id'] !== null ? (int) $a['pay_account_id'] : null,
                'used' => $used,
                'available' => $limit !== null ? $limit - $used : null,
                'invoice' => fx_card_current_invoice($pdo, $a),
            ];
        }
        $out[] = $row;
    }
    return $out;
}

// ─────────────────────────────────────────────────────────────────────────
// Faturas
// ─────────────────────────────────────────────────────────────────────────

/** @return list<array<string, mixed>> faturas do cartao (mais recente primeiro), com total, pago e situacao */
function fx_card_invoices(PDO $pdo, array $card): array
{
    $closing = max(1, (int) $card['closing_day']);
    $due = max(1, (int) $card['due_day']);
    $charges = $pdo->prepare(
        "SELECT invoice_month AS m, SUM(CASE WHEN kind = 'expense' THEN amount ELSE 0 END) AS charges,
                SUM(CASE WHEN kind = 'income' THEN amount ELSE 0 END) AS credits, COUNT(*) AS n
         FROM fx_transactions WHERE account_id = :a AND deleted_at IS NULL AND invoice_month IS NOT NULL AND kind <> 'transfer' GROUP BY invoice_month"
    );
    $charges->execute(['a' => $card['id']]);
    $paid = $pdo->prepare(
        "SELECT invoice_month AS m, SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS paid FROM fx_transactions
         WHERE to_account_id = :a AND kind = 'transfer' AND deleted_at IS NULL AND invoice_month IS NOT NULL GROUP BY invoice_month"
    );
    $paid->execute(['a' => $card['id']]);
    $months = [];
    foreach ($charges->fetchAll() as $r) {
        $months[$r['m']] = ['charges' => fx_to_cents($r['charges']), 'credits' => fx_to_cents($r['credits']), 'n' => (int) $r['n'], 'paid' => 0];
    }
    foreach ($paid->fetchAll() as $r) {
        $months[$r['m']] ??= ['charges' => 0, 'credits' => 0, 'n' => 0, 'paid' => 0];
        $months[$r['m']]['paid'] = fx_to_cents($r['paid']);
    }
    $today = fx_today();
    $open = fx_invoice_month($today, $closing);
    $months[$open] ??= ['charges' => 0, 'credits' => 0, 'n' => 0, 'paid' => 0];
    krsort($months);
    $out = [];
    foreach ($months as $m => $v) {
        $total = $v['charges'] - $v['credits'];
        $closesOn = fx_closing_date($m, $closing);
        $dueOn = fx_invoice_due($m, $closing, $due);
        $status = match (true) {
            $today < $closesOn => $m > $open ? 'future' : 'open',
            $total <= 0 || $v['paid'] >= $total => 'paid',
            $today > $dueOn => 'overdue',
            default => 'closed',
        };
        $out[] = ['month' => $m, 'total' => $total, 'paid' => $v['paid'], 'count' => $v['n'], 'closes_on' => $closesOn, 'due_on' => $dueOn, 'status' => $status];
    }
    return $out;
}

/** Fatura que importa agora: a fechada ainda nao paga, ou a aberta. */
function fx_card_current_invoice(PDO $pdo, array $card): ?array
{
    if (!(int) $card['closing_day'] || !(int) $card['due_day']) {
        return null;
    }
    $invoices = fx_card_invoices($pdo, $card);
    foreach ($invoices as $inv) {
        if (in_array($inv['status'], ['closed', 'overdue'], true)) {
            return $inv;
        }
    }
    foreach ($invoices as $inv) {
        if ($inv['status'] === 'open') {
            return $inv;
        }
    }
    return null;
}

function fx_action_card_invoices(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $card = fx_account($pdo, $space['id'], $_GET['account_id'] ?? fx_input()['account_id'] ?? 0);
    if ($card['kind'] !== 'credit_card') {
        throw new FxHttpException('not_a_card', 422);
    }
    return ['invoices' => fx_card_invoices($pdo, $card)];
}

/** Paga (total ou parcial) uma fatura: transferencia da conta escolhida para o cartao, marcada com o mes da fatura. */
function fx_action_pay_invoice(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $card = fx_account($pdo, $space['id'], $in['account_id'] ?? 0);
    $from = fx_account($pdo, $space['id'], $in['from_account_id'] ?? 0);
    if ($card['kind'] !== 'credit_card' || $from['kind'] === 'credit_card') {
        throw new FxHttpException('invalid_account', 422);
    }
    $month = fx_month($in['month'] ?? '');
    $amount = fx_cents($in['amount'] ?? 0);
    if ($amount <= 0) {
        throw new FxHttpException('invalid_amount', 422);
    }
    $date = fx_date($in['date'] ?? fx_today());
    $pdo->prepare(
        "INSERT INTO fx_transactions (space_id, account_id, to_account_id, kind, amount, date, description, status, invoice_month, created_by, fingerprint)
         VALUES (:s, :a, :to, 'transfer', :v, :d, :desc, :st, :m, :u, :fp)"
    )->execute([
        's' => $space['id'], 'a' => $from['id'], 'to' => $card['id'], 'v' => fx_dec($amount), 'd' => $date,
        'desc' => 'Pagamento da fatura ' . $card['name'], 'st' => ($in['status'] ?? 'paid') === 'pending' ? 'pending' : 'paid', 'm' => $month,
        'u' => $user['id'], 'fp' => fx_fingerprint((int) $from['id'], $date, $amount, 'Pagamento de fatura'),
    ]);
    return ['ok' => true, 'id' => (int) $pdo->lastInsertId(), 'invoices' => fx_card_invoices($pdo, $card)];
}

// ─────────────────────────────────────────────────────────────────────────
// Dados do espaco (cache do app): contas, categorias e membros
// ─────────────────────────────────────────────────────────────────────────

/** @return list<array<string, mixed>> */
function fx_categories_list(PDO $pdo, int $spaceId): array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_categories WHERE space_id = :s ORDER BY kind, archived, sort, name');
    $stmt->execute(['s' => $spaceId]);
    return array_map(static fn(array $c): array => [
        'id' => (int) $c['id'], 'name' => $c['name'], 'kind' => $c['kind'], 'icon' => $c['icon'], 'color' => $c['color'], 'archived' => (bool) $c['archived'],
    ], $stmt->fetchAll());
}

function fx_action_space_data(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $info = $pdo->prepare('SELECT id, name, currency FROM fx_spaces WHERE id = :s');
    $info->execute(['s' => $space['id']]);
    $members = $pdo->prepare('SELECT u.id, u.name, m.role FROM fx_members m JOIN fx_users u ON u.id = m.user_id WHERE m.space_id = :s ORDER BY m.created_at');
    $members->execute(['s' => $space['id']]);
    $s = $info->fetch();
    $main = $pdo->prepare('SELECT main_account_id FROM fx_members WHERE space_id = :s AND user_id = :u');
    $main->execute(['s' => $space['id'], 'u' => $user['id']]);
    $mainId = $main->fetchColumn();
    return [
        'space' => [
            'id' => (int) $s['id'], 'name' => $s['name'], 'currency' => $s['currency'], 'role' => $space['role'],
            'main_account_id' => $mainId ? (int) $mainId : null,
        ],
        'accounts' => fx_accounts_with_balances($pdo, $space['id']),
        'categories' => fx_categories_list($pdo, $space['id']),
        'members' => array_map(static fn(array $m): array => ['id' => (int) $m['id'], 'name' => $m['name'], 'role' => $m['role']], $members->fetchAll()),
        'today' => fx_today(),
    ];
}

// ─────────────────────────────────────────────────────────────────────────
// Contas
// ─────────────────────────────────────────────────────────────────────────

function fx_action_save_account(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $id = fx_int($in['id'] ?? null);
    $name = fx_str($in['name'] ?? '', 60);
    $kind = in_array($in['kind'] ?? '', FX_ACCOUNT_KINDS, true) ? (string) $in['kind'] : 'checking';
    if ($name === '') {
        throw new FxHttpException('name_required', 422);
    }
    $color = preg_match('/^#[0-9A-Fa-f]{6}$/', (string) ($in['color'] ?? '')) ? (string) $in['color'] : '#6B6B70';
    $owner = fx_int($in['owner_user_id'] ?? null);
    if ($owner && fx_space_role($pdo, $owner, $space['id']) === null) {
        $owner = null;
    }
    $isCard = $kind === 'credit_card';
    $closing = $isCard ? max(1, min(31, (int) fx_int($in['closing_day'] ?? 1))) : null;
    $due = $isCard ? max(1, min(31, (int) fx_int($in['due_day'] ?? 10))) : null;
    $payAccount = $isCard && fx_int($in['pay_account_id'] ?? null) ? (int) fx_account($pdo, $space['id'], $in['pay_account_id'])['id'] : null;
    $data = [
        'n' => $name, 'k' => $kind, 'i' => fx_str($in['institution'] ?? '', 40), 'c' => $color,
        'ib' => fx_dec(fx_cents($in['initial'] ?? 0, true)), 'o' => $owner ?: null, 'num' => fx_str($in['number'] ?? '', 40),
        'cl' => $isCard && fx_int($in['credit_limit'] ?? null) !== null ? fx_dec(fx_cents($in['credit_limit'])) : null,
        'cd' => $closing, 'dd' => $due, 'pa' => $payAccount, 'it' => array_key_exists('in_total', $in) ? (fx_bool($in['in_total']) ? 1 : 0) : ($isCard ? 0 : 1),
    ];
    if ($id) {
        fx_account($pdo, $space['id'], $id);
        $pdo->prepare(
            'UPDATE fx_accounts SET name = :n, kind = :k, institution = :i, color = :c, initial_balance = :ib, owner_user_id = :o, number = :num,
             credit_limit = :cl, closing_day = :cd, due_day = :dd, pay_account_id = :pa, in_total = :it WHERE id = :id AND space_id = :s'
        )->execute($data + ['id' => $id, 's' => $space['id']]);
    } else {
        $pdo->prepare(
            'INSERT INTO fx_accounts (space_id, name, kind, institution, color, initial_balance, owner_user_id, number, credit_limit, closing_day, due_day, pay_account_id, in_total, sort)
             VALUES (:s, :n, :k, :i, :c, :ib, :o, :num, :cl, :cd, :dd, :pa, :it, 999)'
        )->execute($data + ['s' => $space['id']]);
        $id = (int) $pdo->lastInsertId();
    }
    if ($isCard) {
        // Fechamento mudou: recalcula a fatura das compras ainda nao parceladas por regra propria.
        $stmt = $pdo->prepare("SELECT id, date, inst_no FROM fx_transactions WHERE account_id = :a AND kind <> 'transfer' AND deleted_at IS NULL AND (inst_no IS NULL OR inst_no = 1)");
        $stmt->execute(['a' => $id]);
        $upd = $pdo->prepare('UPDATE fx_transactions SET invoice_month = :m WHERE id = :id');
        foreach ($stmt->fetchAll() as $t) {
            $upd->execute(['m' => fx_invoice_month((string) $t['date'], (int) $closing), 'id' => $t['id']]);
        }
    }
    return ['ok' => true, 'id' => $id, 'accounts' => fx_accounts_with_balances($pdo, $space['id'])];
}

function fx_action_archive_account(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $account = fx_account($pdo, $space['id'], $in['id'] ?? 0);
    $pdo->prepare('UPDATE fx_accounts SET archived = :a WHERE id = :id')->execute(['a' => fx_bool($in['archived'] ?? true) ? 1 : 0, 'id' => $account['id']]);
    return ['ok' => true, 'accounts' => fx_accounts_with_balances($pdo, $space['id'])];
}

/** Exclui a conta e todos os lancamentos dela (o app pede confirmacao com o nome). */
function fx_action_delete_account_fin(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $account = fx_account($pdo, $space['id'], fx_input()['id'] ?? 0);
    $pdo->prepare('DELETE FROM fx_transactions WHERE space_id = :s AND (account_id = :a OR to_account_id = :a2)')
        ->execute(['s' => $space['id'], 'a' => $account['id'], 'a2' => $account['id']]);
    $pdo->prepare('DELETE FROM fx_recurring WHERE space_id = :s AND (account_id = :a OR to_account_id = :a2)')
        ->execute(['s' => $space['id'], 'a' => $account['id'], 'a2' => $account['id']]);
    $pdo->prepare('UPDATE fx_accounts SET pay_account_id = NULL WHERE pay_account_id = :a')->execute(['a' => $account['id']]);
    $pdo->prepare('UPDATE fx_members SET main_account_id = NULL WHERE space_id = :s AND main_account_id = :a')->execute(['s' => $space['id'], 'a' => $account['id']]);
    $pdo->prepare('UPDATE fx_shop_lists SET account_id = NULL WHERE space_id = :s AND account_id = :a')->execute(['s' => $space['id'], 'a' => $account['id']]);
    $pdo->prepare('DELETE FROM fx_accounts WHERE id = :id')->execute(['id' => $account['id']]);
    return ['ok' => true, 'accounts' => fx_accounts_with_balances($pdo, $space['id'])];
}

/** Conta principal de quem esta usando (cada pessoa do espaco escolhe a sua; null desmarca). Cartao nao pode ser principal. */
function fx_action_set_main_account(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $id = fx_int(fx_input()['account_id'] ?? null);
    if ($id) {
        $account = fx_account($pdo, $space['id'], $id);
        if ($account['kind'] === 'credit_card' || $account['archived']) {
            throw new FxHttpException('invalid_account', 422);
        }
    }
    $pdo->prepare('UPDATE fx_members SET main_account_id = :a WHERE space_id = :s AND user_id = :u')
        ->execute(['a' => $id ?: null, 's' => $space['id'], 'u' => $user['id']]);
    return ['ok' => true, 'main_account_id' => $id ?: null];
}

function fx_action_reorder_accounts(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $ids = fx_input()['ids'] ?? [];
    $stmt = $pdo->prepare('UPDATE fx_accounts SET sort = :o WHERE id = :id AND space_id = :s');
    foreach (is_array($ids) ? array_values($ids) : [] as $i => $id) {
        $stmt->execute(['o' => $i, 'id' => (int) fx_int($id), 's' => $space['id']]);
    }
    return ['ok' => true];
}

// ─────────────────────────────────────────────────────────────────────────
// Categorias
// ─────────────────────────────────────────────────────────────────────────

function fx_action_save_category(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $name = fx_str($in['name'] ?? '', 50);
    if ($name === '') {
        throw new FxHttpException('name_required', 422);
    }
    $kind = ($in['kind'] ?? '') === 'income' ? 'income' : 'expense';
    $icon = preg_match('/^[a-z0-9-]{2,32}$/', (string) ($in['icon'] ?? '')) ? (string) $in['icon'] : 'tag';
    $color = preg_match('/^#[0-9A-Fa-f]{6}$/', (string) ($in['color'] ?? '')) ? (string) $in['color'] : '#8A8B84';
    $id = fx_int($in['id'] ?? null);
    if ($id) {
        fx_category($pdo, $space['id'], $id);
        $pdo->prepare('UPDATE fx_categories SET name = :n, icon = :i, color = :c, archived = :a WHERE id = :id AND space_id = :s')
            ->execute(['n' => $name, 'i' => $icon, 'c' => $color, 'a' => fx_bool($in['archived'] ?? false) ? 1 : 0, 'id' => $id, 's' => $space['id']]);
    } else {
        $pdo->prepare('INSERT INTO fx_categories (space_id, name, kind, icon, color, sort) VALUES (:s, :n, :k, :i, :c, 999)')
            ->execute(['s' => $space['id'], 'n' => $name, 'k' => $kind, 'i' => $icon, 'c' => $color]);
        $id = (int) $pdo->lastInsertId();
    }
    return ['ok' => true, 'id' => $id, 'categories' => fx_categories_list($pdo, $space['id'])];
}

function fx_action_delete_category(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $cat = fx_category($pdo, $space['id'], $in['id'] ?? 0);
    $target = fx_category($pdo, $space['id'], $in['move_to'] ?? null, $cat['kind']);
    $pdo->prepare('UPDATE fx_transactions SET category_id = :t WHERE space_id = :s AND category_id = :c')
        ->execute(['t' => $target['id'] ?? null, 's' => $space['id'], 'c' => $cat['id']]);
    $pdo->prepare('UPDATE fx_recurring SET category_id = :t WHERE space_id = :s AND category_id = :c')
        ->execute(['t' => $target['id'] ?? null, 's' => $space['id'], 'c' => $cat['id']]);
    $pdo->prepare('DELETE FROM fx_rules WHERE space_id = :s AND category_id = :c')->execute(['s' => $space['id'], 'c' => $cat['id']]);
    $pdo->prepare('DELETE FROM fx_categories WHERE id = :id')->execute(['id' => $cat['id']]);
    return ['ok' => true, 'categories' => fx_categories_list($pdo, $space['id'])];
}

// ─────────────────────────────────────────────────────────────────────────
// Lancamentos
// ─────────────────────────────────────────────────────────────────────────

/** @return array<string, mixed> */
function fx_tx_payload(array $t): array
{
    return [
        'id' => (int) $t['id'],
        'kind' => $t['kind'],
        'amount' => fx_to_cents($t['amount']),
        'date' => $t['date'],
        'description' => $t['description'],
        'notes' => $t['notes'],
        'account_id' => (int) $t['account_id'],
        'to_account_id' => $t['to_account_id'] !== null ? (int) $t['to_account_id'] : null,
        'category_id' => $t['category_id'] !== null ? (int) $t['category_id'] : null,
        'status' => $t['status'],
        'invoice_month' => $t['invoice_month'],
        'inst_no' => $t['inst_no'] !== null ? (int) $t['inst_no'] : null,
        'inst_total' => $t['inst_total'] !== null ? (int) $t['inst_total'] : null,
        'inst_group' => $t['inst_group'],
        'recurring_id' => $t['recurring_id'] !== null ? (int) $t['recurring_id'] : null,
        'import_id' => $t['import_id'] !== null ? (int) $t['import_id'] : null,
        'created_by' => $t['created_by'] !== null ? (int) $t['created_by'] : null,
    ];
}

function fx_action_list_transactions(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $q = $_GET;
    $where = ['t.space_id = :s', 't.deleted_at IS NULL'];
    $params = ['s' => $space['id']];
    if (!empty($q['month'])) {
        $month = fx_month($q['month']);
        $where[] = 't.date BETWEEN :from AND :to';
        $params['from'] = $month . '-01';
        $params['to'] = $month . '-' . fx_month_days($month);
    } else {
        if (!empty($q['from'])) {
            $where[] = 't.date >= :from';
            $params['from'] = fx_date($q['from']);
        }
        if (!empty($q['to'])) {
            $where[] = 't.date <= :to';
            $params['to'] = fx_date($q['to']);
        }
    }
    if (!empty($q['account_id'])) {
        $where[] = '(t.account_id = :acc OR t.to_account_id = :acc2)';
        $params['acc'] = $params['acc2'] = (int) fx_int($q['account_id']);
    }
    if (!empty($q['invoice'])) {
        $where[] = 't.invoice_month = :inv';
        $params['inv'] = fx_month($q['invoice']);
    }
    if (!empty($q['category_id'])) {
        if ($q['category_id'] === 'none') {
            $where[] = "t.category_id IS NULL AND t.kind <> 'transfer'";
        } else {
            $where[] = 't.category_id = :cat';
            $params['cat'] = (int) fx_int($q['category_id']);
        }
    }
    if (!empty($q['kind']) && in_array($q['kind'], FX_TX_KINDS, true)) {
        $where[] = 't.kind = :kind';
        $params['kind'] = $q['kind'];
    }
    if (!empty($q['status']) && in_array($q['status'], ['paid', 'pending'], true)) {
        $where[] = 't.status = :st';
        $params['st'] = $q['status'];
    }
    if (!empty($q['member'])) {
        $where[] = 't.created_by = :mem';
        $params['mem'] = (int) fx_int($q['member']);
    }
    if (!empty($q['q'])) {
        $where[] = '(t.description LIKE :q OR t.notes LIKE :q2)';
        $params['q'] = $params['q2'] = '%' . str_replace(['%', '_'], ['\\%', '\\_'], fx_str($q['q'], 80)) . '%';
    }
    $limit = max(1, min(1000, (int) ($q['limit'] ?? 500)));
    $offset = max(0, (int) ($q['offset'] ?? 0));
    $sql = 'SELECT t.* FROM fx_transactions t WHERE ' . implode(' AND ', $where) . ' ORDER BY t.date DESC, t.id DESC LIMIT ' . ($limit + 1) . ' OFFSET ' . $offset;
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    $more = count($rows) > $limit;
    $tot = $pdo->prepare(
        "SELECT SUM(CASE WHEN t.kind = 'income' THEN t.amount ELSE 0 END) AS inc, SUM(CASE WHEN t.kind = 'expense' THEN t.amount ELSE 0 END) AS exp, COUNT(*) AS n
         FROM fx_transactions t WHERE " . implode(' AND ', $where)
    );
    $tot->execute($params);
    $totals = $tot->fetch();
    return [
        'transactions' => array_map('fx_tx_payload', array_slice($rows, 0, $limit)),
        'more' => $more,
        'totals' => ['income' => fx_to_cents($totals['inc'] ?? 0), 'expense' => fx_to_cents($totals['exp'] ?? 0), 'count' => (int) ($totals['n'] ?? 0)],
    ];
}

/**
 * Valida e normaliza um lancamento vindo da API (sem gravar).
 * @return array<string, mixed>
 */
function fx_validate_tx(PDO $pdo, int $spaceId, array $in): array
{
    $kind = in_array($in['kind'] ?? '', FX_TX_KINDS, true) ? (string) $in['kind'] : throw new FxHttpException('invalid_kind', 422);
    $amount = fx_cents($in['amount'] ?? 0);
    if ($amount <= 0) {
        throw new FxHttpException('invalid_amount', 422);
    }
    $date = fx_date($in['date'] ?? '');
    $account = fx_account($pdo, $spaceId, $in['account_id'] ?? 0);
    $tx = [
        'kind' => $kind, 'amount' => $amount, 'date' => $date, 'account' => $account, 'to_account' => null, 'category_id' => null,
        'description' => fx_str($in['description'] ?? '', 200), 'notes' => fx_str($in['notes'] ?? '', 1000),
        'status' => ($in['status'] ?? 'paid') === 'pending' ? 'pending' : 'paid', 'invoice_month' => null,
    ];
    $invoiceOverride = !empty($in['invoice_month']) ? fx_month($in['invoice_month']) : null;
    if ($kind === 'transfer') {
        $to = fx_account($pdo, $spaceId, $in['to_account_id'] ?? 0);
        if ((int) $to['id'] === (int) $account['id']) {
            throw new FxHttpException('same_account', 422);
        }
        $tx['to_account'] = $to;
        if ($to['kind'] === 'credit_card') {
            $tx['invoice_month'] = $invoiceOverride ?? fx_invoice_to_pay($date, max(1, (int) $to['closing_day']));
        }
        if ($tx['description'] === '') {
            $tx['description'] = $to['kind'] === 'credit_card' ? 'Pagamento da fatura ' . $to['name'] : 'Transferência para ' . $to['name'];
        }
    } else {
        $tx['category_id'] = fx_category($pdo, $spaceId, $in['category_id'] ?? null, $kind)['id'] ?? null;
        if ($account['kind'] === 'credit_card') {
            $tx['invoice_month'] = $invoiceOverride ?? fx_invoice_month($date, max(1, (int) $account['closing_day']));
        }
        if ($tx['description'] === '') {
            $tx['description'] = $kind === 'income' ? 'Receita' : 'Despesa';
        }
    }
    return $tx;
}

function fx_insert_tx(PDO $pdo, int $spaceId, int $userId, array $tx, array $extra = []): int
{
    $pdo->prepare(
        'INSERT INTO fx_transactions (space_id, account_id, to_account_id, kind, amount, date, description, notes, category_id, status, invoice_month,
            inst_group, inst_no, inst_total, recurring_id, import_id, fingerprint, created_by, updated_by)
         VALUES (:s, :a, :to, :k, :v, :d, :desc, :notes, :c, :st, :im, :ig, :ino, :it, :rec, :imp, :fp, :u, :u2)'
    )->execute([
        's' => $spaceId, 'a' => $tx['account']['id'], 'to' => $tx['to_account']['id'] ?? null, 'k' => $tx['kind'], 'v' => fx_dec($tx['amount']),
        'd' => $tx['date'], 'desc' => $tx['description'], 'notes' => $tx['notes'], 'c' => $tx['category_id'], 'st' => $tx['status'],
        'im' => $extra['invoice_month'] ?? $tx['invoice_month'], 'ig' => $extra['inst_group'] ?? null, 'ino' => $extra['inst_no'] ?? null,
        'it' => $extra['inst_total'] ?? null, 'rec' => $extra['recurring_id'] ?? null, 'imp' => $extra['import_id'] ?? null,
        'fp' => fx_fingerprint((int) $tx['account']['id'], $tx['date'], $tx['amount'], $tx['description']), 'u' => $userId, 'u2' => $userId,
    ]);
    return (int) $pdo->lastInsertId();
}

function fx_action_save_transaction(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $tx = fx_validate_tx($pdo, $space['id'], $in);
    $id = fx_int($in['id'] ?? null);
    if ($id) {
        $current = $pdo->prepare('SELECT * FROM fx_transactions WHERE id = :id AND space_id = :s AND deleted_at IS NULL');
        $current->execute(['id' => $id, 's' => $space['id']]);
        if (!$current->fetch()) {
            throw new FxHttpException('not_found', 404);
        }
        $pdo->prepare(
            'UPDATE fx_transactions SET account_id = :a, to_account_id = :to, kind = :k, amount = :v, date = :d, description = :desc, notes = :notes,
             category_id = :c, status = :st, invoice_month = :im, fingerprint = :fp, updated_by = :u WHERE id = :id AND space_id = :s'
        )->execute([
            'a' => $tx['account']['id'], 'to' => $tx['to_account']['id'] ?? null, 'k' => $tx['kind'], 'v' => fx_dec($tx['amount']), 'd' => $tx['date'],
            'desc' => $tx['description'], 'notes' => $tx['notes'], 'c' => $tx['category_id'], 'st' => $tx['status'], 'im' => $tx['invoice_month'],
            'fp' => fx_fingerprint((int) $tx['account']['id'], $tx['date'], $tx['amount'], $tx['description']), 'u' => $user['id'], 'id' => $id, 's' => $space['id'],
        ]);
        if ($tx['category_id'] && fx_bool($in['learn'] ?? true)) {
            fx_learn_rule($pdo, $space['id'], $tx['description'], (int) $tx['category_id'], $tx['kind']);
        }
        return ['ok' => true, 'ids' => [$id]];
    }

    $ids = [];
    $installments = max(1, min(48, (int) (fx_int($in['installments'] ?? 1) ?? 1)));
    if ($installments > 1 && $tx['kind'] === 'expense' && $tx['account']['kind'] === 'credit_card') {
        // Parcelado: o valor informado e o total; cada parcela cai um mes depois da anterior (data e fatura),
        // assim o resumo do mes mostra so a parcela daquele mes, como nos apps de banco.
        $group = bin2hex(random_bytes(8));
        $base = intdiv($tx['amount'], $installments);
        $first = $tx['invoice_month'];
        for ($k = 0; $k < $installments; $k++) {
            $part = $tx;
            $part['date'] = fx_add_months($tx['date'], $k);
            $part['amount'] = $base + ($k === 0 ? $tx['amount'] - $base * $installments : 0);
            $ids[] = fx_insert_tx($pdo, $space['id'], (int) $user['id'], $part, [
                'invoice_month' => substr(fx_add_months($first . '-01', $k), 0, 7), 'inst_group' => $group, 'inst_no' => $k + 1, 'inst_total' => $installments,
            ]);
        }
    } elseif (in_array($in['repeat'] ?? '', ['monthly', 'weekly', 'yearly'], true)) {
        // Repetir: vira conta fixa; este lancamento e a primeira ocorrencia e as proximas entram como previstas.
        $recurringId = fx_save_recurring_row($pdo, $space['id'], (int) $user['id'], $tx, (string) $in['repeat'], null);
        $ids[] = fx_insert_tx($pdo, $space['id'], (int) $user['id'], $tx, ['recurring_id' => $recurringId]);
        fx_materialize_rule($pdo, fx_recurring_row($pdo, $space['id'], $recurringId));
    } else {
        $ids[] = fx_insert_tx($pdo, $space['id'], (int) $user['id'], $tx);
    }
    if ($tx['category_id'] && fx_bool($in['learn'] ?? true)) {
        fx_learn_rule($pdo, $space['id'], $tx['description'], (int) $tx['category_id'], $tx['kind']);
    }
    return ['ok' => true, 'ids' => $ids];
}

/** Exclusao suave (permite desfazer). scope=group apaga todas as parcelas; scope=future apaga esta e as proximas previstas da recorrencia. */
function fx_action_delete_transaction(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $stmt = $pdo->prepare('SELECT * FROM fx_transactions WHERE id = :id AND space_id = :s AND deleted_at IS NULL');
    $stmt->execute(['id' => (int) fx_int($in['id'] ?? 0), 's' => $space['id']]);
    $tx = $stmt->fetch() ?: throw new FxHttpException('not_found', 404);
    $scope = (string) ($in['scope'] ?? 'one');
    if ($scope === 'group' && $tx['inst_group']) {
        $ids = $pdo->prepare('SELECT id FROM fx_transactions WHERE inst_group = :g AND space_id = :s AND deleted_at IS NULL');
        $ids->execute(['g' => $tx['inst_group'], 's' => $space['id']]);
    } elseif ($scope === 'future' && $tx['recurring_id']) {
        $ids = $pdo->prepare("SELECT id FROM fx_transactions WHERE recurring_id = :r AND space_id = :s AND deleted_at IS NULL AND date >= :d AND (status = 'pending' OR id = :id)");
        $ids->execute(['r' => $tx['recurring_id'], 's' => $space['id'], 'd' => $tx['date'], 'id' => $tx['id']]);
        $pdo->prepare('UPDATE fx_recurring SET active = 0 WHERE id = :r AND space_id = :s')->execute(['r' => $tx['recurring_id'], 's' => $space['id']]);
    } else {
        $ids = null;
    }
    $list = $ids ? array_map('intval', $ids->fetchAll(PDO::FETCH_COLUMN)) : [(int) $tx['id']];
    fx_soft_delete($pdo, $space['id'], $list);
    return ['ok' => true, 'ids' => $list];
}

/** @param list<int> $ids */
function fx_soft_delete(PDO $pdo, int $spaceId, array $ids): void
{
    if ($ids === []) {
        return;
    }
    $marks = implode(',', array_fill(0, count($ids), '?'));
    $pdo->prepare("UPDATE fx_transactions SET deleted_at = NOW() WHERE space_id = ? AND id IN ($marks)")->execute([$spaceId, ...$ids]);
}

function fx_action_restore_transactions(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $ids = array_values(array_filter(array_map('fx_int', (array) (fx_input()['ids'] ?? []))));
    if ($ids) {
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $pdo->prepare("UPDATE fx_transactions SET deleted_at = NULL WHERE space_id = ? AND id IN ($marks)")->execute([$space['id'], ...$ids]);
    }
    return ['ok' => true];
}

/** Acoes em lote: categoria, status ou exclusao. */
function fx_action_bulk_transactions(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $ids = array_slice(array_values(array_filter(array_map('fx_int', (array) ($in['ids'] ?? [])))), 0, 2000);
    if ($ids === []) {
        return ['ok' => true, 'ids' => []];
    }
    $marks = implode(',', array_fill(0, count($ids), '?'));
    switch ($in['op'] ?? '') {
        case 'delete':
            fx_soft_delete($pdo, $space['id'], $ids);
            break;
        case 'status':
            $pdo->prepare("UPDATE fx_transactions SET status = ?, updated_by = ? WHERE space_id = ? AND kind IS NOT NULL AND id IN ($marks)")
                ->execute([($in['status'] ?? '') === 'pending' ? 'pending' : 'paid', $user['id'], $space['id'], ...$ids]);
            break;
        case 'category':
            $cat = fx_category($pdo, $space['id'], $in['category_id'] ?? null);
            $pdo->prepare("UPDATE fx_transactions SET category_id = ?, updated_by = ? WHERE space_id = ? AND kind = ? AND id IN ($marks)")
                ->execute([$cat['id'] ?? null, $user['id'], $space['id'], $cat['kind'] ?? 'expense', ...$ids]);
            if ($cat) {
                $rows = $pdo->prepare("SELECT description FROM fx_transactions WHERE space_id = ? AND kind = ? AND id IN ($marks)");
                $rows->execute([$space['id'], $cat['kind'], ...$ids]);
                foreach (array_unique($rows->fetchAll(PDO::FETCH_COLUMN)) as $desc) {
                    fx_learn_rule($pdo, $space['id'], (string) $desc, (int) $cat['id'], (string) $cat['kind']);
                }
            }
            break;
        default:
            throw new FxHttpException('invalid_op', 422);
    }
    return ['ok' => true, 'ids' => $ids];
}

/** Descricoes ja usadas (autocompletar do formulario), com a ultima categoria/conta de cada uma. */
function fx_action_suggestions(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $stmt = $pdo->prepare(
        "SELECT t.description, t.kind, t.category_id, t.account_id, t.amount FROM fx_transactions t
         JOIN (SELECT MAX(id) AS id FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL AND description <> '' GROUP BY description, kind ORDER BY MAX(id) DESC LIMIT 400) last
           ON last.id = t.id"
    );
    $stmt->execute(['s' => $space['id']]);
    return ['items' => array_map(static fn(array $r): array => [
        'description' => $r['description'], 'kind' => $r['kind'], 'category_id' => $r['category_id'] !== null ? (int) $r['category_id'] : null,
        'account_id' => (int) $r['account_id'], 'amount' => fx_to_cents($r['amount']),
    ], $stmt->fetchAll())];
}

// ─────────────────────────────────────────────────────────────────────────
// Regras de categoria aprendidas
// ─────────────────────────────────────────────────────────────────────────

/** Chave do estabelecimento: descricao normalizada sem numeros, ate 4 palavras. */
function fx_rule_key(string $description): string
{
    $words = array_filter(explode(' ', preg_replace('/\b\d+\b/', ' ', fx_norm($description)) ?? ''), static fn(string $w): bool => strlen($w) > 1);
    $stop = ['de', 'da', 'do', 'das', 'dos', 'e', 'pelo', 'pela', 'para', 'compra', 'no', 'na', 'debito', 'credito', 'transferencia', 'enviada', 'recebida', 'pix', 'ltda', 'sa', 'me', 'eireli'];
    $words = array_values(array_filter($words, static fn(string $w): bool => !in_array($w, $stop, true)));
    return mb_substr(implode(' ', array_slice($words, 0, 4)), 0, 80);
}

function fx_learn_rule(PDO $pdo, int $spaceId, string $description, int $categoryId, string $kind): void
{
    $key = fx_rule_key($description);
    if ($key === '' || !in_array($kind, ['expense', 'income'], true)) {
        return;
    }
    $pdo->prepare(
        'INSERT INTO fx_rules (space_id, pattern, category_id, kind) VALUES (:s, :p, :c, :k)
         ON DUPLICATE KEY UPDATE category_id = VALUES(category_id), hits = hits + 1'
    )->execute(['s' => $spaceId, 'p' => $key, 'c' => $categoryId, 'k' => $kind]);
}

// ─────────────────────────────────────────────────────────────────────────
// Contas fixas (recorrencias)
// ─────────────────────────────────────────────────────────────────────────

/** @return array<string, mixed> */
function fx_recurring_row(PDO $pdo, int $spaceId, int $id): array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_recurring WHERE id = :id AND space_id = :s');
    $stmt->execute(['id' => $id, 's' => $spaceId]);
    return $stmt->fetch() ?: throw new FxHttpException('not_found', 404);
}

function fx_next_occurrence(array $rule, string $from): string
{
    $start = (string) $rule['start_date'];
    $from = max($from, $start);
    if ($rule['freq'] === 'weekly') {
        $d = new DateTimeImmutable($from);
        $diff = ((int) (new DateTimeImmutable($start))->format('N') - (int) $d->format('N') + 7) % 7;
        return $d->modify('+' . $diff . ' day')->format('Y-m-d');
    }
    if ($rule['freq'] === 'yearly') {
        $candidate = substr($from, 0, 4) . substr($start, 4);
        if (!checkdate((int) substr($candidate, 5, 2), (int) substr($candidate, 8, 2), (int) substr($candidate, 0, 4))) {
            $candidate = substr($candidate, 0, 8) . '28';
        }
        return $candidate >= $from ? $candidate : fx_add_months($candidate, 12, (int) substr($start, 8, 2));
    }
    $day = max(1, min(31, (int) $rule['day']));
    $candidate = fx_add_months(substr($from, 0, 7) . '-01', 0, $day);
    return $candidate >= $from ? $candidate : fx_add_months(substr($from, 0, 7) . '-01', 1, $day);
}

function fx_step_occurrence(array $rule, string $date): string
{
    return match ($rule['freq']) {
        'weekly' => (new DateTimeImmutable($date))->modify('+7 day')->format('Y-m-d'),
        'yearly' => fx_add_months($date, 12, (int) substr((string) $rule['start_date'], 8, 2)),
        default => fx_add_months($date, 1, (int) $rule['day']),
    };
}

/** Cria como "previstas" as ocorrencias da regra ate 40 dias a frente (sem duplicar). */
function fx_materialize_rule(PDO $pdo, array $rule): int
{
    if (!(int) $rule['active']) {
        return 0;
    }
    $until = (new DateTimeImmutable(fx_today()))->modify('+40 day')->format('Y-m-d');
    $floor = (new DateTimeImmutable(fx_today()))->modify('-92 day')->format('Y-m-d');
    $date = max((string) $rule['next_date'], $floor);
    $date = fx_next_occurrence($rule, $date);
    $exists = $pdo->prepare('SELECT COUNT(*) FROM fx_transactions WHERE recurring_id = :r AND date = :d');
    $account = $pdo->prepare('SELECT * FROM fx_accounts WHERE id = :id');
    $account->execute(['id' => $rule['account_id']]);
    $acc = $account->fetch();
    $to = null;
    if ($rule['to_account_id']) {
        $account->execute(['id' => $rule['to_account_id']]);
        $to = $account->fetch() ?: null;
    }
    if (!$acc || ($rule['kind'] === 'transfer' && !$to)) {
        return 0;
    }
    $created = 0;
    for ($guard = 0; $date <= $until && $guard < 60; $guard++) {
        if ($rule['end_date'] !== null && $date > $rule['end_date']) {
            break;
        }
        $exists->execute(['r' => $rule['id'], 'd' => $date]);
        if ((int) $exists->fetchColumn() === 0) {
            $tx = [
                'kind' => $rule['kind'], 'amount' => fx_to_cents($rule['amount']), 'date' => $date, 'account' => $acc, 'to_account' => $to,
                'category_id' => $rule['category_id'] !== null ? (int) $rule['category_id'] : null, 'description' => $rule['description'], 'notes' => '',
                'status' => 'pending',
                'invoice_month' => $acc['kind'] === 'credit_card' && $rule['kind'] !== 'transfer' ? fx_invoice_month($date, max(1, (int) $acc['closing_day']))
                    : ($to && $to['kind'] === 'credit_card' ? fx_invoice_to_pay($date, max(1, (int) $to['closing_day'])) : null),
            ];
            fx_insert_tx($pdo, (int) $rule['space_id'], (int) ($rule['created_by'] ?? 0), $tx, ['recurring_id' => (int) $rule['id']]);
            $created++;
        }
        $date = fx_step_occurrence($rule, $date);
    }
    $pdo->prepare('UPDATE fx_recurring SET next_date = :d WHERE id = :id')->execute(['d' => $date, 'id' => $rule['id']]);
    return $created;
}

function fx_save_recurring_row(PDO $pdo, int $spaceId, int $userId, array $tx, string $freq, ?int $id, ?string $endDate = null, ?int $remind = null): int
{
    $data = [
        'a' => $tx['account']['id'], 'to' => $tx['to_account']['id'] ?? null, 'k' => $tx['kind'], 'v' => fx_dec($tx['amount']),
        'desc' => $tx['description'], 'c' => $tx['category_id'], 'f' => $freq, 'day' => (int) substr($tx['date'], 8, 2),
        'sd' => $tx['date'], 'ed' => $endDate, 'rd' => $remind,
    ];
    if ($id) {
        $pdo->prepare(
            'UPDATE fx_recurring SET account_id = :a, to_account_id = :to, kind = :k, amount = :v, description = :desc, category_id = :c, freq = :f, day = :day,
             start_date = :sd, end_date = :ed, remind_days = :rd, active = 1 WHERE id = :id AND space_id = :s'
        )->execute($data + ['id' => $id, 's' => $spaceId]);
        return $id;
    }
    $pdo->prepare(
        'INSERT INTO fx_recurring (space_id, account_id, to_account_id, kind, amount, description, category_id, freq, day, start_date, end_date, next_date, remind_days, created_by)
         VALUES (:s, :a, :to, :k, :v, :desc, :c, :f, :day, :sd, :ed, :nd, :rd, :u)'
    )->execute($data + ['s' => $spaceId, 'nd' => $tx['date'], 'u' => $userId]);
    return (int) $pdo->lastInsertId();
}

/** @return array<string, mixed> */
function fx_recurring_payload(array $r): array
{
    return [
        'id' => (int) $r['id'], 'kind' => $r['kind'], 'amount' => fx_to_cents($r['amount']), 'description' => $r['description'],
        'account_id' => (int) $r['account_id'], 'to_account_id' => $r['to_account_id'] !== null ? (int) $r['to_account_id'] : null,
        'category_id' => $r['category_id'] !== null ? (int) $r['category_id'] : null, 'freq' => $r['freq'], 'day' => (int) $r['day'],
        'start_date' => $r['start_date'], 'end_date' => $r['end_date'], 'next_date' => $r['next_date'],
        'remind_days' => $r['remind_days'] !== null ? (int) $r['remind_days'] : null, 'active' => (bool) $r['active'],
    ];
}

function fx_action_list_recurring(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $stmt = $pdo->prepare('SELECT * FROM fx_recurring WHERE space_id = :s ORDER BY active DESC, day, description');
    $stmt->execute(['s' => $space['id']]);
    return ['items' => array_map('fx_recurring_payload', $stmt->fetchAll())];
}

function fx_action_save_recurring(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $tx = fx_validate_tx($pdo, $space['id'], $in + ['date' => $in['start_date'] ?? '']);
    $freq = in_array($in['freq'] ?? '', ['monthly', 'weekly', 'yearly'], true) ? (string) $in['freq'] : 'monthly';
    $id = fx_int($in['id'] ?? null);
    if ($id) {
        fx_recurring_row($pdo, $space['id'], $id);
        // Previstos ainda nao pagos seguem a regra nova (apaga e recria).
        $pdo->prepare("DELETE FROM fx_transactions WHERE recurring_id = :r AND space_id = :s AND status = 'pending' AND date >= :d")
            ->execute(['r' => $id, 's' => $space['id'], 'd' => fx_today()]);
    }
    $remind = array_key_exists('remind_days', $in) && $in['remind_days'] !== null && $in['remind_days'] !== '' ? max(0, min(15, (int) fx_int($in['remind_days']))) : null;
    $id = fx_save_recurring_row($pdo, $space['id'], (int) $user['id'], $tx, $freq, $id, fx_date($in['end_date'] ?? '', false), $remind);
    // Gera a partir do primeiro vencimento informado (se ja passou, as ocorrencias recentes entram como "a pagar").
    $pdo->prepare('UPDATE fx_recurring SET next_date = start_date WHERE id = :id')->execute(['id' => $id]);
    fx_materialize_rule($pdo, fx_recurring_row($pdo, $space['id'], $id));
    return ['ok' => true, 'id' => $id] + fx_action_list_recurring($pdo);
}

function fx_action_delete_recurring(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $rule = fx_recurring_row($pdo, $space['id'], (int) fx_int(fx_input()['id'] ?? 0));
    $pdo->prepare("DELETE FROM fx_transactions WHERE recurring_id = :r AND space_id = :s AND status = 'pending'")->execute(['r' => $rule['id'], 's' => $space['id']]);
    $pdo->prepare('UPDATE fx_transactions SET recurring_id = NULL WHERE recurring_id = :r AND space_id = :s')->execute(['r' => $rule['id'], 's' => $space['id']]);
    $pdo->prepare('DELETE FROM fx_recurring WHERE id = :id')->execute(['id' => $rule['id']]);
    return fx_action_list_recurring($pdo);
}

// ─────────────────────────────────────────────────────────────────────────
// Vencimentos e painel
// ─────────────────────────────────────────────────────────────────────────

/**
 * Proximos vencimentos do espaco: lancamentos previstos e faturas fechadas ainda nao pagas.
 * @return list<array<string, mixed>>
 */
function fx_upcoming(PDO $pdo, int $spaceId, int $daysAhead = 30, int $daysBack = 45): array
{
    $today = fx_today();
    $stmt = $pdo->prepare(
        "SELECT t.* FROM fx_transactions t WHERE t.space_id = :s AND t.deleted_at IS NULL AND t.status = 'pending'
         AND t.date BETWEEN :a AND :b ORDER BY t.date, t.id LIMIT 200"
    );
    $stmt->execute([
        's' => $spaceId,
        'a' => (new DateTimeImmutable($today))->modify('-' . $daysBack . ' day')->format('Y-m-d'),
        'b' => (new DateTimeImmutable($today))->modify('+' . $daysAhead . ' day')->format('Y-m-d'),
    ]);
    $items = [];
    foreach ($stmt->fetchAll() as $t) {
        $items[] = ['type' => 'tx', 'date' => $t['date'], 'overdue' => $t['date'] < $today, 'transaction' => fx_tx_payload($t)];
    }
    $cards = $pdo->prepare("SELECT * FROM fx_accounts WHERE space_id = :s AND kind = 'credit_card' AND archived = 0 AND closing_day IS NOT NULL AND due_day IS NOT NULL");
    $cards->execute(['s' => $spaceId]);
    $limit = (new DateTimeImmutable($today))->modify('+' . $daysAhead . ' day')->format('Y-m-d');
    foreach ($cards->fetchAll() as $card) {
        foreach (fx_card_invoices($pdo, $card) as $inv) {
            $remaining = $inv['total'] - $inv['paid'];
            if (in_array($inv['status'], ['closed', 'overdue'], true) && $remaining > 0 && $inv['due_on'] <= $limit) {
                $items[] = [
                    'type' => 'invoice', 'date' => $inv['due_on'], 'overdue' => $inv['status'] === 'overdue',
                    'invoice' => $inv + ['account_id' => (int) $card['id'], 'remaining' => $remaining, 'card_name' => $card['name']],
                ];
            }
        }
    }
    usort($items, static fn(array $a, array $b): int => strcmp($a['date'], $b['date']));
    return $items;
}

function fx_action_upcoming(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    return ['items' => fx_upcoming($pdo, $space['id'], max(1, min(120, (int) ($_GET['days'] ?? 45))))];
}

function fx_action_dashboard(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $month = !empty($_GET['month']) ? fx_month($_GET['month']) : substr(fx_today(), 0, 7);
    $from = $month . '-01';
    $to = $month . '-' . fx_month_days($month);
    $s = $space['id'];

    $tot = $pdo->prepare(
        "SELECT SUM(CASE WHEN kind = 'income' THEN amount ELSE 0 END) AS inc, SUM(CASE WHEN kind = 'expense' THEN amount ELSE 0 END) AS exp,
                SUM(CASE WHEN kind = 'income' AND status = 'pending' THEN amount ELSE 0 END) AS inc_p,
                SUM(CASE WHEN kind = 'expense' AND status = 'pending' THEN amount ELSE 0 END) AS exp_p
         FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL AND date BETWEEN :a AND :b"
    );
    $tot->execute(['s' => $s, 'a' => $from, 'b' => $to]);
    $t = $tot->fetch();

    $cats = $pdo->prepare(
        "SELECT category_id, SUM(amount) AS total, COUNT(*) AS n FROM fx_transactions
         WHERE space_id = :s AND deleted_at IS NULL AND kind = 'expense' AND date BETWEEN :a AND :b GROUP BY category_id ORDER BY total DESC"
    );
    $cats->execute(['s' => $s, 'a' => $from, 'b' => $to]);

    // Fluxo diario das contas que entram no saldo (cartoes ficam de fora: pesam quando a fatura e paga).
    $daily = $pdo->prepare(
        "SELECT t.date,
            SUM(CASE WHEN t.kind = 'income' AND a.in_total = 1 AND a.kind <> 'credit_card' THEN t.amount ELSE 0 END) AS inc,
            SUM(CASE WHEN t.kind = 'expense' AND a.in_total = 1 AND a.kind <> 'credit_card' THEN t.amount ELSE 0 END) AS exp,
            SUM(CASE WHEN t.kind = 'transfer' THEN
                (CASE WHEN a.in_total = 1 AND a.kind <> 'credit_card' THEN -t.amount ELSE 0 END)
              + (CASE WHEN b.in_total = 1 AND b.kind <> 'credit_card' THEN t.amount ELSE 0 END) ELSE 0 END) AS trf
         FROM fx_transactions t JOIN fx_accounts a ON a.id = t.account_id LEFT JOIN fx_accounts b ON b.id = t.to_account_id
         WHERE t.space_id = :s AND t.deleted_at IS NULL AND t.date BETWEEN :a AND :b GROUP BY t.date ORDER BY t.date"
    );
    $daily->execute(['s' => $s, 'a' => $from, 'b' => $to]);

    $start = $pdo->prepare(
        "SELECT COALESCE(SUM(x.v), 0) FROM (
            SELECT initial_balance AS v FROM fx_accounts WHERE space_id = :s1 AND in_total = 1 AND kind <> 'credit_card'
            UNION ALL
            SELECT CASE WHEN t.kind = 'income' THEN t.amount ELSE -t.amount END FROM fx_transactions t JOIN fx_accounts a ON a.id = t.account_id
              WHERE t.space_id = :s2 AND t.deleted_at IS NULL AND t.status = 'paid' AND t.date < :d1 AND a.in_total = 1 AND a.kind <> 'credit_card'
            UNION ALL
            SELECT t.amount FROM fx_transactions t JOIN fx_accounts b ON b.id = t.to_account_id
              WHERE t.space_id = :s3 AND t.deleted_at IS NULL AND t.status = 'paid' AND t.kind = 'transfer' AND t.date < :d2 AND b.in_total = 1 AND b.kind <> 'credit_card'
         ) x"
    );
    $start->execute(['s1' => $s, 's2' => $s, 's3' => $s, 'd1' => $from, 'd2' => $from]);

    $months = $pdo->prepare(
        "SELECT DATE_FORMAT(date, '%Y-%m') AS m, SUM(CASE WHEN kind = 'income' THEN amount ELSE 0 END) AS inc,
                SUM(CASE WHEN kind = 'expense' THEN amount ELSE 0 END) AS exp
         FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL AND date BETWEEN :a AND :b GROUP BY m ORDER BY m"
    );
    $months->execute(['s' => $s, 'a' => fx_add_months($from, -5), 'b' => $to]);

    // Ultimos lancamentos: so ate hoje (os futuros ficam em Proximos vencimentos). Parcelada aparece uma vez so (a 1a parcela).
    $recent = $pdo->prepare('SELECT * FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL AND (inst_no IS NULL OR inst_no = 1) AND date <= :today ORDER BY date DESC, created_at DESC, id DESC LIMIT 6');
    $recent->execute(['s' => $s, 'today' => fx_today()]);

    return [
        'month' => $month,
        'totals' => [
            'income' => fx_to_cents($t['inc'] ?? 0), 'expense' => fx_to_cents($t['exp'] ?? 0),
            'income_pending' => fx_to_cents($t['inc_p'] ?? 0), 'expense_pending' => fx_to_cents($t['exp_p'] ?? 0),
        ],
        'categories' => array_map(static fn(array $c): array => [
            'category_id' => $c['category_id'] !== null ? (int) $c['category_id'] : null, 'total' => fx_to_cents($c['total']), 'count' => (int) $c['n'],
        ], $cats->fetchAll()),
        'start_balance' => fx_to_cents($start->fetchColumn()),
        'daily' => array_map(static fn(array $d): array => [
            'date' => $d['date'], 'income' => fx_to_cents($d['inc']), 'expense' => fx_to_cents($d['exp']), 'transfer' => fx_to_cents($d['trf']),
        ], $daily->fetchAll()),
        'months' => array_map(static fn(array $m): array => ['month' => $m['m'], 'income' => fx_to_cents($m['inc']), 'expense' => fx_to_cents($m['exp'])], $months->fetchAll()),
        'upcoming' => array_slice(fx_upcoming($pdo, $s, 21, 30), 0, 8),
        'recent' => array_map('fx_tx_payload', $recent->fetchAll()),
        'accounts' => fx_accounts_with_balances($pdo, $s),
    ];
}
