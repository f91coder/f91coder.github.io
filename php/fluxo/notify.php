<?php
declare(strict_types=1);

/**
 * Lembretes: notificacoes no app, e-mail e Telegram.
 *
 * fx_cron_run() roda a cada poucos minutos (agendamento do GitHub Actions, cron da hospedagem, ou carona nas
 * requisicoes do app) e e idempotente: cada aviso tem uma chave unica (usuario + item + etapa) e nunca repete.
 * Etapas: "soon" (faltam N dias, N = preferencia do usuario), "today" (vence hoje) e "late" (venceu e segue aberto).
 * E-mail e Telegram so saem entre 7h e 21h30 (horario de Brasilia); fora disso ficam na fila.
 */

const FX_CRON_MIN_INTERVAL = 240;

// ─────────────────────────────────────────────────────────────────────────
// Notificacoes no app
// ─────────────────────────────────────────────────────────────────────────

function fx_action_notifications(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $stmt = $pdo->prepare('SELECT * FROM fx_notifications WHERE user_id = :u ORDER BY created_at DESC, id DESC LIMIT 60');
    $stmt->execute(['u' => $user['id']]);
    $unread = $pdo->prepare('SELECT COUNT(*) FROM fx_notifications WHERE user_id = :u AND read_at IS NULL');
    $unread->execute(['u' => $user['id']]);
    return [
        'items' => array_map(static fn(array $n): array => [
            'id' => (int) $n['id'], 'kind' => $n['kind'], 'title' => $n['title'], 'body' => $n['body'], 'url' => $n['url'],
            'space_id' => $n['space_id'] !== null ? (int) $n['space_id'] : null, 'due_date' => $n['due_date'], 'read' => $n['read_at'] !== null,
            'created_at' => fx_iso($n['created_at']),
        ], $stmt->fetchAll()),
        'unread' => (int) $unread->fetchColumn(),
    ];
}

function fx_action_notifications_read(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $ids = array_values(array_filter(array_map('fx_int', (array) (fx_input()['ids'] ?? []))));
    if ($ids === []) {
        $pdo->prepare('UPDATE fx_notifications SET read_at = NOW() WHERE user_id = :u AND read_at IS NULL')->execute(['u' => $user['id']]);
    } else {
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $pdo->prepare("UPDATE fx_notifications SET read_at = NOW() WHERE user_id = ? AND id IN ($marks)")->execute([$user['id'], ...$ids]);
    }
    return fx_action_notifications($pdo);
}

// ─────────────────────────────────────────────────────────────────────────
// Telegram
// ─────────────────────────────────────────────────────────────────────────

/** @return array<string, mixed> */
function fx_tg_call(string $token, string $method, array $params = []): array
{
    $url = rtrim((string) fx_config()['telegram_api_base'], '/') . '/bot' . $token . '/' . $method;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($params, JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_CONNECTTIMEOUT => 8,
    ]);
    $body = curl_exec($ch);
    $error = curl_error($ch);
    curl_close($ch);
    $data = is_string($body) ? json_decode($body, true) : null;
    if (!is_array($data)) {
        throw new RuntimeException('telegram: ' . ($error !== '' ? $error : 'resposta invalida'));
    }
    return $data;
}

function fx_tg_token(PDO $pdo): string
{
    return fx_setting($pdo, 'telegram_bot_token');
}

function fx_tg_secret(): string
{
    return substr(fx_hash('telegram-webhook'), 0, 48);
}

function fx_tg_send(PDO $pdo, string $chatId, string $html): bool
{
    $token = fx_tg_token($pdo);
    if ($token === '' || $chatId === '') {
        return false;
    }
    try {
        $res = fx_tg_call($token, 'sendMessage', ['chat_id' => $chatId, 'text' => $html, 'parse_mode' => 'HTML', 'disable_web_page_preview' => true]);
        return (bool) ($res['ok'] ?? false);
    } catch (Throwable $e) {
        error_log('fluxo telegram send: ' . $e->getMessage());
        return false;
    }
}

/** Gera o link de conexao (t.me/<bot>?start=<codigo>), valido por 30 minutos. */
function fx_action_telegram_link(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $bot = fx_setting($pdo, 'telegram_bot_username');
    if ($bot === '' || fx_tg_token($pdo) === '') {
        throw new FxHttpException('telegram_not_configured', 503);
    }
    $code = bin2hex(random_bytes(12));
    $pdo->prepare('UPDATE fx_users SET telegram_code = :c, telegram_code_expires = (NOW() + INTERVAL 30 MINUTE) WHERE id = :id')
        ->execute(['c' => hash('sha256', $code), 'id' => $user['id']]);
    return ['url' => 'https://t.me/' . $bot . '?start=' . $code, 'bot' => $bot];
}

function fx_action_telegram_unlink(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    if ($user['telegram_chat_id']) {
        fx_tg_send($pdo, (string) $user['telegram_chat_id'], 'Lembretes do Fluxo91 desativados neste chat.');
    }
    $pdo->prepare('UPDATE fx_users SET telegram_chat_id = NULL, telegram_username = NULL, telegram_code = NULL WHERE id = :id')->execute(['id' => $user['id']]);
    return fx_me_payload($pdo, $user);
}

/** Webhook do bot: /start <codigo> conecta, /proximos lista vencimentos, /desconectar desliga. */
function fx_telegram_webhook(PDO $pdo, array $update): void
{
    $msg = $update['message'] ?? null;
    if (!is_array($msg) || !isset($msg['chat']['id'])) {
        return;
    }
    $chatId = (string) $msg['chat']['id'];
    $text = trim((string) ($msg['text'] ?? ''));
    $find = $pdo->prepare('SELECT * FROM fx_users WHERE telegram_chat_id = :c');
    $find->execute(['c' => $chatId]);
    $linked = $find->fetch() ?: null;

    if (preg_match('/^\/start(?:\s+([a-f0-9]{24}))?/', $text, $m)) {
        if (!empty($m[1])) {
            $stmt = $pdo->prepare('SELECT * FROM fx_users WHERE telegram_code = :c AND telegram_code_expires > NOW()');
            $stmt->execute(['c' => hash('sha256', $m[1])]);
            $user = $stmt->fetch();
            if ($user) {
                $pdo->prepare('UPDATE fx_users SET telegram_chat_id = NULL WHERE telegram_chat_id = :c')->execute(['c' => $chatId]);
                $pdo->prepare('UPDATE fx_users SET telegram_chat_id = :c, telegram_username = :u, telegram_code = NULL, notify_telegram = 1 WHERE id = :id')
                    ->execute(['c' => $chatId, 'u' => mb_substr((string) ($msg['from']['username'] ?? ''), 0, 64) ?: null, 'id' => $user['id']]);
                fx_tg_send($pdo, $chatId, '✅ <b>Pronto, ' . htmlspecialchars((string) $user['name']) . "!</b>\nVocê vai receber aqui os lembretes de vencimento do Fluxo91.\n\nComandos: /proximos · /desconectar");
                return;
            }
            fx_tg_send($pdo, $chatId, 'Esse link expirou. Gere um novo em Configurações › Notificações, no Fluxo91.');
            return;
        }
        fx_tg_send($pdo, $chatId, $linked ? 'Este chat já está conectado ao Fluxo91. Use /proximos para ver os vencimentos.' : 'Para conectar, abra o Fluxo91 › Configurações › Notificações › Conectar Telegram.');
        return;
    }
    if (!$linked) {
        fx_tg_send($pdo, $chatId, 'Este chat ainda não está conectado. Abra o Fluxo91 › Configurações › Notificações › Conectar Telegram.');
        return;
    }
    if (str_starts_with($text, '/desconectar')) {
        $pdo->prepare('UPDATE fx_users SET telegram_chat_id = NULL, telegram_username = NULL WHERE id = :id')->execute(['id' => $linked['id']]);
        fx_tg_send($pdo, $chatId, 'Lembretes desativados. Para voltar, conecte de novo pelo app.');
        return;
    }
    if (str_starts_with($text, '/proximos') || str_starts_with($text, '/hoje')) {
        $lines = [];
        $spaces = $pdo->prepare("SELECT s.id, s.name FROM fx_spaces s JOIN fx_members m ON m.space_id = s.id AND m.user_id = :u AND m.role <> 'viewer'");
        $spaces->execute(['u' => $linked['id']]);
        foreach ($spaces->fetchAll() as $space) {
            foreach (array_slice(fx_upcoming($pdo, (int) $space['id'], 15, 10), 0, 10) as $item) {
                $lines[] = '• ' . htmlspecialchars(fx_reminder_text($pdo, $item)['line']);
            }
        }
        fx_tg_send($pdo, $chatId, $lines ? "<b>Próximos vencimentos</b>\n" . implode("\n", $lines) : 'Nada vencendo nos próximos 15 dias. 🎉');
        return;
    }
    fx_tg_send($pdo, $chatId, "Comandos do Fluxo91:\n/proximos — vencimentos dos próximos dias\n/desconectar — parar os lembretes aqui");
}

// ─────────────────────────────────────────────────────────────────────────
// Lembretes
// ─────────────────────────────────────────────────────────────────────────

function fx_brl(int $cents): string
{
    return 'R$ ' . number_format(abs($cents) / 100, 2, ',', '.');
}

function fx_br_date(string $ymd): string
{
    return substr($ymd, 8, 2) . '/' . substr($ymd, 5, 2);
}

/** @return array{title: string, body: string, line: string, ref: string, date: string} */
function fx_reminder_text(PDO $pdo, array $item): array
{
    $today = fx_today();
    $when = static fn(string $d): string => $d === $today ? 'vence hoje' : ($d < $today ? 'venceu em ' . fx_br_date($d) : 'vence em ' . fx_br_date($d));
    if ($item['type'] === 'invoice') {
        $inv = $item['invoice'];
        $title = 'Fatura ' . $inv['card_name'] . ' ' . $when($inv['due_on']);
        return ['title' => $title, 'body' => fx_brl($inv['remaining']) . ' em aberto', 'line' => $title . ' — ' . fx_brl($inv['remaining']),
            'ref' => 'inv:' . $inv['account_id'] . ':' . $inv['month'], 'date' => $inv['due_on']];
    }
    $t = $item['transaction'];
    $verb = $t['kind'] === 'income' ? 'A receber' : ($t['kind'] === 'transfer' ? 'Transferência' : 'A pagar');
    $title = $t['description'] . ' ' . $when($t['date']);
    return ['title' => $title, 'body' => $verb . ': ' . fx_brl($t['amount']), 'line' => $title . ' — ' . fx_brl($t['amount']), 'ref' => 'tx:' . $t['id'], 'date' => $t['date']];
}

/** Cria os avisos devidos (sem repetir) para todos os membros com permissao de edicao. */
function fx_generate_reminders(PDO $pdo): int
{
    $today = fx_today();
    $created = 0;
    $spaces = $pdo->query('SELECT DISTINCT space_id FROM fx_members')->fetchAll(PDO::FETCH_COLUMN);
    $members = $pdo->prepare("SELECT u.id, u.remind_days FROM fx_members m JOIN fx_users u ON u.id = m.user_id WHERE m.space_id = :s AND m.role <> 'viewer' AND u.email_verified_at IS NOT NULL");
    $insert = $pdo->prepare(
        'INSERT IGNORE INTO fx_notifications (user_id, space_id, kind, title, body, url, ref_key, due_date) VALUES (:u, :s, :k, :t, :b, :url, :ref, :d)'
    );
    foreach ($spaces as $spaceId) {
        $members->execute(['s' => $spaceId]);
        $people = $members->fetchAll();
        if ($people === []) {
            continue;
        }
        $maxDays = max(array_map(static fn(array $p): int => (int) $p['remind_days'], $people));
        foreach (fx_upcoming($pdo, (int) $spaceId, max(1, $maxDays), 3) as $item) {
            $txt = fx_reminder_text($pdo, $item);
            $days = (int) round((strtotime($txt['date']) - strtotime($today)) / 86400);
            foreach ($people as $p) {
                $remind = (int) $p['remind_days'];
                if (($item['transaction']['recurring_id'] ?? null) !== null) {
                    $ruleDays = $pdo->prepare('SELECT remind_days FROM fx_recurring WHERE id = :id');
                    $ruleDays->execute(['id' => $item['transaction']['recurring_id']]);
                    $rd = $ruleDays->fetchColumn();
                    $remind = $rd !== null && $rd !== false ? (int) $rd : $remind;
                }
                $stage = $days < 0 ? 'late' : ($days === 0 ? 'today' : ($days <= $remind ? 'soon' : null));
                if ($stage === null) {
                    continue;
                }
                $insert->execute([
                    'u' => $p['id'], 's' => $spaceId, 'k' => $item['type'] === 'invoice' ? 'invoice' : 'due', 't' => mb_substr($txt['title'], 0, 160),
                    'b' => $txt['body'], 'url' => $item['type'] === 'invoice' ? 'cartoes' : 'agenda', 'ref' => $txt['ref'] . ':' . $stage, 'd' => $txt['date'],
                ]);
                $created += $insert->rowCount();
            }
        }
    }
    return $created;
}

/** Envia por e-mail/Telegram os avisos ainda nao entregues (um resumo por pessoa). */
function fx_deliver_reminders(PDO $pdo): int
{
    $hour = (int) (new DateTimeImmutable('now', new DateTimeZone('America/Sao_Paulo')))->format('Gi');
    if ($hour < 700 || $hour > 2130) {
        return 0;
    }
    $stmt = $pdo->query(
        'SELECT n.*, u.email, u.name, u.notify_email, u.notify_telegram, u.telegram_chat_id FROM fx_notifications n JOIN fx_users u ON u.id = n.user_id
         WHERE (n.email_sent_at IS NULL OR n.telegram_sent_at IS NULL) AND n.created_at > (NOW() - INTERVAL 3 DAY) ORDER BY n.user_id, n.due_date, n.id LIMIT 500'
    );
    $byUser = [];
    foreach ($stmt->fetchAll() as $n) {
        $byUser[$n['user_id']][] = $n;
    }
    $markEmail = $pdo->prepare('UPDATE fx_notifications SET email_sent_at = NOW() WHERE id = :id');
    $markTg = $pdo->prepare('UPDATE fx_notifications SET telegram_sent_at = NOW() WHERE id = :id');
    $sent = 0;
    foreach ($byUser as $items) {
        $u = $items[0];
        $emailItems = array_values(array_filter($items, static fn(array $n): bool => $n['email_sent_at'] === null));
        if ($emailItems) {
            $ok = true;
            if ((int) $u['notify_email'] === 1) {
                try {
                    fx_send_reminder_email((string) $u['email'], (string) $u['name'], array_map(static fn(array $n): array => ['title' => $n['title'], 'body' => $n['body']], $emailItems), fx_url('app/agenda'));
                    $sent++;
                } catch (Throwable $e) {
                    $ok = false;
                    error_log('fluxo reminder mail: ' . $e->getMessage());
                }
            }
            if ($ok) {
                foreach ($emailItems as $n) {
                    $markEmail->execute(['id' => $n['id']]);
                }
            }
        }
        $tgItems = array_values(array_filter($items, static fn(array $n): bool => $n['telegram_sent_at'] === null));
        if ($tgItems) {
            $ok = true;
            if ((int) $u['notify_telegram'] === 1 && $u['telegram_chat_id']) {
                $lines = array_map(static fn(array $n): string => '• <b>' . htmlspecialchars((string) $n['title']) . '</b> — ' . htmlspecialchars((string) $n['body']), $tgItems);
                $ok = fx_tg_send($pdo, (string) $u['telegram_chat_id'], "🔔 <b>Lembretes do Fluxo91</b>\n" . implode("\n", $lines));
                $sent += $ok ? 1 : 0;
            }
            if ($ok) {
                foreach ($tgItems as $n) {
                    $markTg->execute(['id' => $n['id']]);
                }
            }
        }
    }
    return $sent;
}

/** Rotina periodica (idempotente). Sem $force, roda no maximo a cada 4 minutos. @return array<string, mixed> */
function fx_cron_run(PDO $pdo, bool $force = false): array
{
    $last = (int) fx_setting($pdo, 'cron_last_run');
    if (!$force && $last > time() - FX_CRON_MIN_INTERVAL) {
        return ['skipped' => true, 'last_run' => $last];
    }
    fx_setting_set($pdo, 'cron_last_run', (string) time());
    $materialized = 0;
    foreach ($pdo->query('SELECT * FROM fx_recurring WHERE active = 1')->fetchAll() as $rule) {
        try {
            $materialized += fx_materialize_rule($pdo, $rule);
        } catch (Throwable $e) {
            error_log('fluxo cron materialize ' . $rule['id'] . ': ' . $e->getMessage());
        }
    }
    $created = fx_generate_reminders($pdo);
    $sent = fx_deliver_reminders($pdo);
    // Faxina: sessoes vencidas, tentativas antigas, lixeira com mais de 30 dias, importacoes abandonadas.
    $pdo->exec('DELETE FROM fx_sessions WHERE expires_at < NOW()');
    $pdo->exec('DELETE FROM fx_attempts WHERE created_at < (NOW() - INTERVAL 2 DAY)');
    $pdo->exec('DELETE FROM fx_transactions WHERE deleted_at IS NOT NULL AND deleted_at < (NOW() - INTERVAL 30 DAY)');
    $pdo->exec("DELETE FROM fx_imports WHERE status IN ('review', 'cancelled') AND created_at < (NOW() - INTERVAL 14 DAY)");
    $pdo->exec('DELETE FROM fx_notifications WHERE created_at < (NOW() - INTERVAL 120 DAY)');
    return ['skipped' => false, 'materialized' => $materialized, 'notifications' => $created, 'deliveries' => $sent];
}
