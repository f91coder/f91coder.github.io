<?php
declare(strict_types=1);

/**
 * Fluxo91 — compras de mercado.
 *
 * Uma lista (fx_shop_lists) tem itens (fx_shop_items) com quantidade, unidade e preco unitario (o da gondola).
 * Ao finalizar, o usuario informa o valor pago no caixa (que pode ter desconto sobre a soma) e a conta:
 * vira uma despesa normal em fx_transactions e a lista fica "done" (somente leitura; "Reabrir" desfaz o lancamento).
 * Os itens marcados das listas finalizadas formam o historico de precos usado nas dicas e nas analises.
 */

const FX_SHOP_UNITS = ['un', 'kg', 'L', 'pct', 'cx', 'dz', 'fd'];
const FX_SHOP_SECTIONS = ['hortifruti', 'acougue', 'padaria', 'frios', 'mercearia', 'bebidas', 'congelados', 'limpeza', 'higiene', 'bebe', 'pet', 'outros'];
const FX_SHOP_MAX_ITEMS = 400;

function fx_shop_list_row(PDO $pdo, int $spaceId, mixed $id, bool $lock = false): array
{
    $stmt = $pdo->prepare('SELECT * FROM fx_shop_lists WHERE id = :id AND space_id = :s' . ($lock ? ' FOR UPDATE' : ''));
    $stmt->execute(['id' => (int) fx_int($id), 's' => $spaceId]);
    return $stmt->fetch() ?: throw new FxHttpException('list_not_found', 404);
}

/** Centavos ou null (preco/orcamento em branco). */
function fx_shop_cents_or_null(mixed $v): ?int
{
    return $v === null || $v === '' ? null : fx_cents($v);
}

function fx_shop_qty(mixed $v): float
{
    $q = is_numeric($v) ? round((float) $v, 3) : 1.0;
    if ($q <= 0 || $q > 99999) {
        throw new FxHttpException('invalid_qty', 422);
    }
    return $q;
}

/** @return array<string, mixed> */
function fx_shop_item_payload(array $i): array
{
    return [
        'id' => (int) $i['id'], 'name' => $i['name'], 'key' => $i['name_key'], 'section' => $i['section'],
        'qty' => (float) $i['qty'], 'unit' => $i['unit'], 'price' => $i['price'] !== null ? fx_to_cents($i['price']) : null,
        'checked' => (bool) $i['checked'], 'sort' => (int) $i['sort'], 'note' => $i['note'],
    ];
}

/** Soma em centavos de qty x preco (arredonda por linha, como o caixa). */
function fx_shop_line(array $i): int
{
    return $i['price'] === null ? 0 : (int) round((float) $i['qty'] * fx_to_cents($i['price']));
}

/** @return array<string, mixed> */
function fx_shop_list_payload(array $l, array $agg = []): array
{
    return [
        'id' => (int) $l['id'], 'name' => $l['name'], 'store' => $l['store'], 'status' => $l['status'],
        'budget' => $l['budget'] !== null ? fx_to_cents($l['budget']) : null,
        'date' => $l['shop_date'], 'paid' => $l['paid_amount'] !== null ? fx_to_cents($l['paid_amount']) : null,
        'items_amount' => $l['items_amount'] !== null ? fx_to_cents($l['items_amount']) : null,
        'account_id' => $l['account_id'] !== null ? (int) $l['account_id'] : null,
        'category_id' => $l['category_id'] !== null ? (int) $l['category_id'] : null,
        'transaction_id' => $l['transaction_id'] !== null ? (int) $l['transaction_id'] : null,
        'created_at' => fx_iso($l['created_at']), 'updated_at' => fx_iso($l['updated_at']), 'finished_at' => fx_iso($l['finished_at']),
    ] + $agg;
}

/** Totais de varias listas de uma vez: n de itens, marcados, soma da lista e do carrinho. */
function fx_shop_aggregates(PDO $pdo, array $listIds): array
{
    if ($listIds === []) {
        return [];
    }
    $marks = implode(',', array_fill(0, count($listIds), '?'));
    $stmt = $pdo->prepare("SELECT list_id, qty, price, checked FROM fx_shop_items WHERE list_id IN ($marks)");
    $stmt->execute(array_values($listIds));
    $out = [];
    foreach ($stmt->fetchAll() as $i) {
        $id = (int) $i['list_id'];
        $out[$id] ??= ['n_items' => 0, 'n_checked' => 0, 'n_priced' => 0, 'sum_list' => 0, 'sum_cart' => 0];
        $line = fx_shop_line($i);
        $out[$id]['n_items']++;
        $out[$id]['sum_list'] += $line;
        if ($i['price'] !== null) {
            $out[$id]['n_priced']++;
        }
        if ((int) $i['checked'] === 1) {
            $out[$id]['n_checked']++;
            $out[$id]['sum_cart'] += $line;
        }
    }
    return $out;
}

function fx_action_shop_lists(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $open = $pdo->prepare("SELECT * FROM fx_shop_lists WHERE space_id = :s AND status = 'open' ORDER BY updated_at DESC, id DESC LIMIT 50");
    $open->execute(['s' => $space['id']]);
    $done = $pdo->prepare("SELECT * FROM fx_shop_lists WHERE space_id = :s AND status = 'done' ORDER BY shop_date DESC, id DESC LIMIT 240");
    $done->execute(['s' => $space['id']]);
    $lists = [...$open->fetchAll(), ...$done->fetchAll()];
    $agg = fx_shop_aggregates($pdo, array_map(static fn(array $l): int => (int) $l['id'], $lists));
    $empty = ['n_items' => 0, 'n_checked' => 0, 'n_priced' => 0, 'sum_list' => 0, 'sum_cart' => 0];
    return ['lists' => array_map(static fn(array $l): array => fx_shop_list_payload($l, $agg[(int) $l['id']] ?? $empty), $lists)];
}

/**
 * Ultimo preco pago de cada item (por nome normalizado + unidade) antes desta lista, para mostrar se subiu ou caiu.
 * @param list<string> $keys
 * @return array<string, array{price:int, unit:string, date:string, store:string}>
 */
function fx_shop_last_prices(PDO $pdo, int $spaceId, array $keys, ?array $before = null): array
{
    $keys = array_values(array_unique(array_filter($keys)));
    if ($keys === []) {
        return [];
    }
    $marks = implode(',', array_fill(0, count($keys), '?'));
    $sql = "SELECT i.name_key, i.unit, i.price, l.shop_date, l.store FROM fx_shop_items i JOIN fx_shop_lists l ON l.id = i.list_id
            WHERE i.space_id = ? AND l.status = 'done' AND i.checked = 1 AND i.price IS NOT NULL AND i.name_key IN ($marks)";
    $params = [$spaceId, ...$keys];
    if ($before !== null) {
        $sql .= ' AND l.id <> ? AND (l.shop_date < ? OR (l.shop_date = ? AND l.id < ?))';
        array_push($params, $before['id'], $before['date'], $before['date'], $before['id']);
    }
    $sql .= ' ORDER BY l.shop_date DESC, l.id DESC';
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $out = [];
    foreach ($stmt->fetchAll() as $r) {
        $k = $r['name_key'] . '|' . $r['unit'];
        $out[$k] ??= ['price' => fx_to_cents($r['price']), 'unit' => $r['unit'], 'date' => $r['shop_date'], 'store' => $r['store']];
    }
    return $out;
}

function fx_shop_list_full(PDO $pdo, int $spaceId, int $id): array
{
    $list = fx_shop_list_row($pdo, $spaceId, $id);
    $items = $pdo->prepare('SELECT * FROM fx_shop_items WHERE list_id = :l ORDER BY sort, id');
    $items->execute(['l' => $id]);
    $rows = $items->fetchAll();
    $before = $list['status'] === 'done' && $list['shop_date'] ? ['id' => (int) $list['id'], 'date' => $list['shop_date']] : null;
    $last = fx_shop_last_prices($pdo, $spaceId, array_column($rows, 'name_key'), $before);
    $tx = null;
    if ($list['transaction_id'] !== null) {
        $t = $pdo->prepare('SELECT id, amount, date, account_id, deleted_at FROM fx_transactions WHERE id = :id AND space_id = :s');
        $t->execute(['id' => $list['transaction_id'], 's' => $spaceId]);
        if ($r = $t->fetch()) {
            $tx = ['id' => (int) $r['id'], 'amount' => fx_to_cents($r['amount']), 'date' => $r['date'], 'account_id' => (int) $r['account_id'], 'deleted' => $r['deleted_at'] !== null];
        }
    }
    $agg = fx_shop_aggregates($pdo, [$id])[$id] ?? ['n_items' => 0, 'n_checked' => 0, 'n_priced' => 0, 'sum_list' => 0, 'sum_cart' => 0];
    return [
        'list' => fx_shop_list_payload($list, $agg),
        'items' => array_map(static function (array $i) use ($last): array {
            $p = fx_shop_item_payload($i);
            $p['last'] = $last[$i['name_key'] . '|' . $i['unit']] ?? null;
            return $p;
        }, $rows),
        'transaction' => $tx,
    ];
}

function fx_action_shop_list(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    return fx_shop_list_full($pdo, $space['id'], (int) fx_int($_GET['id'] ?? 0));
}

function fx_action_shop_save_list(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $id = fx_int($in['id'] ?? null);
    $name = fx_str($in['name'] ?? '', 80);
    if ($name === '') {
        throw new FxHttpException('name_required', 422);
    }
    $data = ['n' => $name, 'st' => fx_str($in['store'] ?? '', 80), 'b' => ($b = fx_shop_cents_or_null($in['budget'] ?? null)) !== null ? fx_dec($b) : null];
    $pdo->beginTransaction();
    try {
        if ($id) {
            fx_shop_list_row($pdo, $space['id'], $id, true);
            $pdo->prepare('UPDATE fx_shop_lists SET name = :n, store = :st, budget = :b WHERE id = :id AND space_id = :s')
                ->execute($data + ['id' => $id, 's' => $space['id']]);
        } else {
            $pdo->prepare("INSERT INTO fx_shop_lists (space_id, name, store, budget, status, created_by) VALUES (:s, :n, :st, :b, 'open', :u)")
                ->execute($data + ['s' => $space['id'], 'u' => $user['id']]);
            $id = (int) $pdo->lastInsertId();
            // "Repetir lista": copia os itens (com o ultimo preco como referencia), todos desmarcados.
            if ($from = fx_int($in['copy_from'] ?? null)) {
                $src = fx_shop_list_row($pdo, $space['id'], $from);
                $onlyBought = ($in['copy_mode'] ?? 'all') === 'bought' && $src['status'] === 'done';
                $pdo->prepare(
                    'INSERT INTO fx_shop_items (list_id, space_id, name, name_key, section, qty, unit, price, checked, sort, note)
                     SELECT :l, space_id, name, name_key, section, qty, unit, price, 0, sort, note FROM fx_shop_items
                     WHERE list_id = :src' . ($onlyBought ? ' AND checked = 1' : '') . ' ORDER BY sort, id'
                )->execute(['l' => $id, 'src' => $src['id']]);
            } elseif (is_array($in['items'] ?? null)) {
                // Lista sugerida (modelo basico): itens sem preco.
                $ins = $pdo->prepare(
                    'INSERT INTO fx_shop_items (list_id, space_id, name, name_key, section, qty, unit, sort) VALUES (:l, :s, :n, :k, :sec, :q, :u, :so)'
                );
                foreach (array_slice(array_values($in['items']), 0, 100) as $n => $it) {
                    $iname = fx_str(is_array($it) ? ($it['name'] ?? '') : '', 80);
                    if ($iname === '') {
                        continue;
                    }
                    $ins->execute([
                        'l' => $id, 's' => $space['id'], 'n' => $iname, 'k' => mb_substr(fx_norm($iname), 0, 80) ?: mb_substr(mb_strtolower($iname), 0, 80),
                        'sec' => in_array($it['section'] ?? '', FX_SHOP_SECTIONS, true) ? $it['section'] : 'outros',
                        'q' => fx_shop_qty($it['qty'] ?? 1), 'u' => in_array($it['unit'] ?? '', FX_SHOP_UNITS, true) ? $it['unit'] : 'un', 'so' => $n + 1,
                    ]);
                }
            }
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['ok' => true, 'id' => $id];
}

function fx_action_shop_save_item(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $id = fx_int($in['id'] ?? null);
    if ($id) {
        $stmt = $pdo->prepare('SELECT * FROM fx_shop_items WHERE id = :id AND space_id = :s');
        $stmt->execute(['id' => $id, 's' => $space['id']]);
        $item = $stmt->fetch() ?: throw new FxHttpException('item_not_found', 404);
        $list = fx_shop_list_row($pdo, $space['id'], $item['list_id']);
    } else {
        $list = fx_shop_list_row($pdo, $space['id'], $in['list_id'] ?? 0);
        $count = $pdo->prepare('SELECT COUNT(*), COALESCE(MAX(sort), 0) FROM fx_shop_items WHERE list_id = :l');
        $count->execute(['l' => $list['id']]);
        [$n, $maxSort] = $count->fetch(PDO::FETCH_NUM);
        if ((int) $n >= FX_SHOP_MAX_ITEMS) {
            throw new FxHttpException('too_many_items', 422);
        }
        $item = ['name' => '', 'section' => 'outros', 'qty' => 1, 'unit' => 'un', 'price' => null, 'checked' => 0, 'sort' => (int) $maxSort + 1, 'note' => ''];
    }
    if ($list['status'] !== 'open') {
        throw new FxHttpException('list_done', 409);
    }
    $set = [];
    if (array_key_exists('name', $in) || !$id) {
        $set['name'] = fx_str($in['name'] ?? '', 80);
        if ($set['name'] === '') {
            throw new FxHttpException('name_required', 422);
        }
        $set['name_key'] = mb_substr(fx_norm($set['name']), 0, 80) ?: mb_substr(mb_strtolower($set['name']), 0, 80);
    }
    if (array_key_exists('section', $in)) {
        $set['section'] = in_array($in['section'], FX_SHOP_SECTIONS, true) ? (string) $in['section'] : 'outros';
    }
    if (array_key_exists('qty', $in)) {
        $set['qty'] = fx_shop_qty($in['qty']);
    }
    if (array_key_exists('unit', $in)) {
        $set['unit'] = in_array($in['unit'], FX_SHOP_UNITS, true) ? (string) $in['unit'] : 'un';
    }
    if (array_key_exists('price', $in)) {
        $set['price'] = ($p = fx_shop_cents_or_null($in['price'])) !== null ? fx_dec($p) : null;
    }
    if (array_key_exists('checked', $in)) {
        $set['checked'] = fx_bool($in['checked']) ? 1 : 0;
    }
    if (array_key_exists('note', $in)) {
        $set['note'] = fx_str($in['note'], 120);
    }
    if ($id) {
        if ($set) {
            $cols = implode(', ', array_map(static fn(string $k): string => "$k = :$k", array_keys($set)));
            $pdo->prepare("UPDATE fx_shop_items SET $cols WHERE id = :id")->execute($set + ['id' => $id]);
        }
    } else {
        $row = $set + $item;
        $pdo->prepare(
            'INSERT INTO fx_shop_items (list_id, space_id, name, name_key, section, qty, unit, price, checked, sort, note)
             VALUES (:l, :s, :name, :name_key, :section, :qty, :unit, :price, :checked, :sort, :note)'
        )->execute([
            'l' => $list['id'], 's' => $space['id'], 'name' => $row['name'], 'name_key' => $row['name_key'], 'section' => $row['section'],
            'qty' => $row['qty'], 'unit' => $row['unit'], 'price' => $row['price'], 'checked' => $row['checked'], 'sort' => $row['sort'], 'note' => $row['note'],
        ]);
        $id = (int) $pdo->lastInsertId();
    }
    $pdo->prepare('UPDATE fx_shop_lists SET updated_at = NOW() WHERE id = :id')->execute(['id' => $list['id']]);
    $stmt = $pdo->prepare('SELECT * FROM fx_shop_items WHERE id = :id');
    $stmt->execute(['id' => $id]);
    $saved = $stmt->fetch();
    $payload = fx_shop_item_payload($saved);
    $payload['last'] = fx_shop_last_prices($pdo, $space['id'], [$saved['name_key']])[$saved['name_key'] . '|' . $saved['unit']] ?? null;
    return ['ok' => true, 'item' => $payload];
}

function fx_action_shop_delete_item(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $stmt = $pdo->prepare('SELECT i.id, l.status FROM fx_shop_items i JOIN fx_shop_lists l ON l.id = i.list_id WHERE i.id = :id AND i.space_id = :s');
    $stmt->execute(['id' => (int) fx_int(fx_input()['id'] ?? 0), 's' => $space['id']]);
    $item = $stmt->fetch() ?: throw new FxHttpException('item_not_found', 404);
    if ($item['status'] !== 'open') {
        throw new FxHttpException('list_done', 409);
    }
    $pdo->prepare('DELETE FROM fx_shop_items WHERE id = :id')->execute(['id' => $item['id']]);
    return ['ok' => true];
}

/** Marca ou desmarca todos os itens da lista. */
function fx_action_shop_check_all(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $list = fx_shop_list_row($pdo, $space['id'], $in['id'] ?? 0);
    if ($list['status'] !== 'open') {
        throw new FxHttpException('list_done', 409);
    }
    $pdo->prepare('UPDATE fx_shop_items SET checked = :c WHERE list_id = :l')->execute(['c' => fx_bool($in['checked'] ?? true) ? 1 : 0, 'l' => $list['id']]);
    return ['ok' => true];
}

/** Categoria "Mercado" do espaco (a padrao), se ainda existir. */
function fx_shop_default_category(PDO $pdo, int $spaceId): ?int
{
    $stmt = $pdo->prepare("SELECT id, name FROM fx_categories WHERE space_id = :s AND kind = 'expense' AND archived = 0 ORDER BY sort, id");
    $stmt->execute(['s' => $spaceId]);
    foreach ($stmt->fetchAll() as $c) {
        if (in_array(fx_norm((string) $c['name']), ['mercado', 'supermercado', 'compras de mercado'], true)) {
            return (int) $c['id'];
        }
    }
    return null;
}

/**
 * Finaliza a compra: grava o valor pago no caixa como despesa na conta escolhida.
 * Sem nenhum item marcado, entende que tudo da lista foi comprado.
 */
function fx_action_shop_finish(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $pdo->beginTransaction();
    try {
        $list = fx_shop_list_row($pdo, $space['id'], $in['id'] ?? 0, true);
        if ($list['status'] !== 'open') {
            throw new FxHttpException('list_done', 409);
        }
        $checked = $pdo->prepare('SELECT COUNT(*) FROM fx_shop_items WHERE list_id = :l AND checked = 1');
        $checked->execute(['l' => $list['id']]);
        if ((int) $checked->fetchColumn() === 0) {
            $pdo->prepare('UPDATE fx_shop_items SET checked = 1 WHERE list_id = :l')->execute(['l' => $list['id']]);
        }
        $sum = fx_shop_aggregates($pdo, [(int) $list['id']])[(int) $list['id']]['sum_cart'] ?? 0;
        $categoryId = array_key_exists('category_id', $in) ? fx_int($in['category_id']) : fx_shop_default_category($pdo, $space['id']);
        $description = fx_str($in['description'] ?? '', 200);
        if ($description === '') {
            $description = $list['store'] !== '' ? 'Mercado · ' . $list['store'] : 'Mercado · ' . $list['name'];
        }
        $tx = fx_validate_tx($pdo, $space['id'], [
            'kind' => 'expense', 'amount' => $in['paid'] ?? 0, 'date' => $in['date'] ?? fx_today(), 'account_id' => $in['account_id'] ?? 0,
            'category_id' => $categoryId, 'description' => $description, 'status' => 'paid',
            'notes' => 'Lista de compras "' . $list['name'] . '" · soma dos itens ' . number_format($sum / 100, 2, ',', '.'),
        ]);
        if ($tx['account']['archived']) {
            throw new FxHttpException('invalid_account', 422);
        }
        $txId = fx_insert_tx($pdo, $space['id'], (int) $user['id'], $tx);
        $pdo->prepare(
            "UPDATE fx_shop_lists SET status = 'done', shop_date = :d, paid_amount = :p, items_amount = :ia, account_id = :a, category_id = :c,
             transaction_id = :t, finished_at = NOW() WHERE id = :id"
        )->execute([
            'd' => $tx['date'], 'p' => fx_dec($tx['amount']), 'ia' => fx_dec($sum), 'a' => $tx['account']['id'], 'c' => $tx['category_id'],
            't' => $txId, 'id' => $list['id'],
        ]);
        if ($tx['category_id']) {
            fx_learn_rule($pdo, $space['id'], $description, (int) $tx['category_id'], 'expense');
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['ok' => true, 'transaction_id' => $txId, 'accounts' => fx_accounts_with_balances($pdo, $space['id'])];
}

/** Volta a lista para "aberta" e remove (lixeira) o lancamento que a finalizacao criou. */
function fx_action_shop_reopen(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $pdo->beginTransaction();
    try {
        $list = fx_shop_list_row($pdo, $space['id'], fx_input()['id'] ?? 0, true);
        if ($list['status'] === 'done') {
            if ($list['transaction_id'] !== null) {
                fx_soft_delete($pdo, $space['id'], [(int) $list['transaction_id']]);
            }
            $pdo->prepare("UPDATE fx_shop_lists SET status = 'open', transaction_id = NULL, finished_at = NULL WHERE id = :id")->execute(['id' => $list['id']]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return ['ok' => true, 'accounts' => fx_accounts_with_balances($pdo, $space['id'])];
}

function fx_action_shop_delete_list(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'editor');
    $in = fx_input();
    $list = fx_shop_list_row($pdo, $space['id'], $in['id'] ?? 0);
    if ($list['transaction_id'] !== null && fx_bool($in['delete_transaction'] ?? false)) {
        fx_soft_delete($pdo, $space['id'], [(int) $list['transaction_id']]);
    }
    $pdo->prepare('DELETE FROM fx_shop_lists WHERE id = :id')->execute(['id' => $list['id']]);
    return ['ok' => true, 'accounts' => fx_accounts_with_balances($pdo, $space['id'])];
}

/** Itens ja usados no espaco (para o autocompletar): nome mais recente, secao, unidade e ultimo preco pago. */
function fx_action_shop_suggest(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $stmt = $pdo->prepare(
        "SELECT i.name, i.name_key, i.section, i.unit, i.price, i.checked, l.status, COALESCE(l.shop_date, DATE(l.created_at)) AS d
         FROM fx_shop_items i JOIN fx_shop_lists l ON l.id = i.list_id WHERE i.space_id = :s ORDER BY d DESC, i.id DESC LIMIT 6000"
    );
    $stmt->execute(['s' => $space['id']]);
    $out = [];
    foreach ($stmt->fetchAll() as $r) {
        $k = $r['name_key'];
        if (!isset($out[$k])) {
            $out[$k] = ['name' => $r['name'], 'key' => $k, 'section' => $r['section'], 'unit' => $r['unit'], 'price' => null, 'date' => null, 'times' => 0];
        }
        if ($r['status'] === 'done' && (int) $r['checked'] === 1) {
            $out[$k]['times']++;
            if ($out[$k]['price'] === null && $r['price'] !== null) {
                $out[$k]['price'] = fx_to_cents($r['price']);
                $out[$k]['date'] = $r['d'];
                $out[$k]['price_unit'] = $r['unit'];
            }
        }
    }
    $items = array_values($out);
    usort($items, static fn(array $a, array $b): int => $b['times'] <=> $a['times'] ?: strcmp($a['key'], $b['key']));
    return ['items' => array_slice($items, 0, 600)];
}

/** Compras finalizadas num periodo e os itens comprados nelas (as analises sao calculadas no app). */
function fx_action_shop_stats(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $from = fx_date($_GET['from'] ?? '', false) ?? '1990-01-01';
    $to = fx_date($_GET['to'] ?? '', false) ?? '2100-12-31';
    $lists = $pdo->prepare(
        "SELECT id, name, store, shop_date, paid_amount, items_amount, account_id FROM fx_shop_lists
         WHERE space_id = :s AND status = 'done' AND shop_date BETWEEN :a AND :b ORDER BY shop_date, id"
    );
    $lists->execute(['s' => $space['id'], 'a' => $from, 'b' => $to]);
    $rows = $lists->fetchAll();
    $items = [];
    if ($rows) {
        $ids = array_map(static fn(array $l): int => (int) $l['id'], $rows);
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $stmt = $pdo->prepare("SELECT list_id, name, name_key, section, qty, unit, price FROM fx_shop_items WHERE list_id IN ($marks) AND checked = 1 AND price IS NOT NULL ORDER BY list_id, sort, id");
        $stmt->execute($ids);
        foreach ($stmt->fetchAll() as $i) {
            $items[] = [(int) $i['list_id'], $i['name_key'], $i['name'], $i['section'], (float) $i['qty'], $i['unit'], fx_to_cents($i['price'])];
        }
    }
    return [
        'lists' => array_map(static fn(array $l): array => [
            'id' => (int) $l['id'], 'name' => $l['name'], 'store' => $l['store'], 'date' => $l['shop_date'],
            'paid' => fx_to_cents($l['paid_amount']), 'items_amount' => fx_to_cents($l['items_amount']),
            'account_id' => $l['account_id'] !== null ? (int) $l['account_id'] : null,
        ], $rows),
        'items' => $items,
    ];
}
