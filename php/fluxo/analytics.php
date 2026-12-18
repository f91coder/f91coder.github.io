<?php
declare(strict_types=1);

/**
 * Fluxo91 — dados para a pagina de Analises.
 *
 * Devolve os lancamentos (receitas e despesas; transferencias ficam de fora, como no Inicio) do periodo em formato
 * compacto. Filtros, agrupamentos e comparativos sao calculados no app, sem novas idas ao servidor.
 */

const FX_ANALYTICS_MAX_ROWS = 60000;

function fx_action_analytics(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $s = $space['id'];

    $bounds = $pdo->prepare("SELECT MIN(date), MAX(date) FROM fx_transactions WHERE space_id = :s AND deleted_at IS NULL AND kind <> 'transfer'");
    $bounds->execute(['s' => $s]);
    [$min, $max] = $bounds->fetch(PDO::FETCH_NUM);

    $from = fx_date($_GET['from'] ?? '', false) ?? ($min ?: fx_today());
    $to = fx_date($_GET['to'] ?? '', false) ?? ($max ?: fx_today());
    if ($from > $to) {
        [$from, $to] = [$to, $from];
    }
    $stmt = $pdo->prepare(
        "SELECT id, date, kind, amount, account_id, category_id, description, status, created_by FROM fx_transactions
         WHERE space_id = :s AND deleted_at IS NULL AND kind <> 'transfer' AND date BETWEEN :a AND :b
         ORDER BY date, id LIMIT " . (FX_ANALYTICS_MAX_ROWS + 1)
    );
    $stmt->execute(['s' => $s, 'a' => $from, 'b' => $to]);
    $rows = [];
    $truncated = false;
    while ($t = $stmt->fetch(PDO::FETCH_NUM)) {
        if (count($rows) >= FX_ANALYTICS_MAX_ROWS) {
            $truncated = true;
            break;
        }
        // [id, data, tipo (e/i), centavos, conta, categoria, descricao, pendente (0/1), quem lancou]
        $rows[] = [
            (int) $t[0], $t[1], $t[2] === 'income' ? 'i' : 'e', fx_to_cents($t[3]), (int) $t[4],
            $t[5] !== null ? (int) $t[5] : null, (string) $t[6], $t[7] === 'pending' ? 1 : 0, $t[8] !== null ? (int) $t[8] : null,
        ];
    }
    return ['from' => $from, 'to' => $to, 'min' => $min, 'max' => $max, 'rows' => $rows, 'truncated' => $truncated];
}
