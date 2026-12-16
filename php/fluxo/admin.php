<?php
declare(strict_types=1);

/** Painel do dono: chaves (Anthropic, bot do Telegram), modelo/limites da IA, saude da rotina e numeros gerais. */

function fx_require_admin(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    if (!fx_is_admin($user)) {
        throw new FxHttpException('forbidden', 403);
    }
    return $user;
}

function fx_mask(string $secret): string
{
    return $secret === '' ? '' : substr($secret, 0, 7) . '…' . substr($secret, -4);
}

function fx_action_admin_overview(PDO $pdo): array
{
    fx_require_admin($pdo);
    $count = static fn(string $sql): int => (int) $pdo->query($sql)->fetchColumn();
    $ai = fx_anthropic_key($pdo);
    $usage = $pdo->query("SELECT COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0) AS cost, COALESCE(SUM(pages), 0) AS pages FROM fx_ai_usage WHERE created_at >= DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-01')")->fetch();
    $last = (int) fx_setting($pdo, 'cron_last_run');
    return [
        'stats' => [
            'users' => $count('SELECT COUNT(*) FROM fx_users WHERE email_verified_at IS NOT NULL'),
            'spaces' => $count('SELECT COUNT(*) FROM fx_spaces'),
            'shared_spaces' => $count('SELECT COUNT(*) FROM (SELECT space_id FROM fx_members GROUP BY space_id HAVING COUNT(*) > 1) x'),
            'transactions' => $count('SELECT COUNT(*) FROM fx_transactions WHERE deleted_at IS NULL'),
            'imports' => $count("SELECT COUNT(*) FROM fx_imports WHERE status = 'done'"),
            'telegram_users' => $count('SELECT COUNT(*) FROM fx_users WHERE telegram_chat_id IS NOT NULL'),
            'ai_calls_month' => (int) $usage['calls'], 'ai_cost_month' => round((float) $usage['cost'], 4), 'ai_pages_month' => (int) $usage['pages'],
        ],
        'settings' => [
            'anthropic_key' => fx_mask($ai['key']), 'anthropic_source' => $ai['source'],
            'ai_model' => fx_setting($pdo, 'ai_model'), 'ai_models' => FX_AI_MODELS, 'ai_effort' => fx_setting($pdo, 'ai_effort'),
            'ai_pages_month' => (int) fx_setting($pdo, 'ai_pages_month'),
            'telegram_bot' => fx_setting($pdo, 'telegram_bot_username'), 'telegram_token' => fx_mask(fx_tg_token($pdo)),
        ],
        'cron' => ['last_run' => $last > 0 ? gmdate('Y-m-d\TH:i:s\Z', $last) : null, 'healthy' => $last > time() - 3 * 3600],
    ];
}

function fx_action_admin_save(PDO $pdo): array
{
    fx_require_admin($pdo);
    $in = fx_input();
    if (array_key_exists('anthropic_key', $in)) {
        $key = fx_str($in['anthropic_key'], 300);
        if ($key !== '' && !preg_match('/^sk-ant-[A-Za-z0-9_\-]{20,}$/', $key)) {
            throw new FxHttpException('invalid_key', 422);
        }
        fx_setting_set($pdo, 'anthropic_api_key', $key, true);
    }
    if (isset($in['ai_model']) && in_array($in['ai_model'], FX_AI_MODELS, true)) {
        fx_setting_set($pdo, 'ai_model', (string) $in['ai_model']);
    }
    if (isset($in['ai_effort']) && in_array($in['ai_effort'], ['low', 'medium', 'high'], true)) {
        fx_setting_set($pdo, 'ai_effort', (string) $in['ai_effort']);
    }
    if (isset($in['ai_pages_month'])) {
        fx_setting_set($pdo, 'ai_pages_month', (string) max(0, min(100000, (int) fx_int($in['ai_pages_month']))));
    }
    if (array_key_exists('telegram_token', $in)) {
        $token = fx_str($in['telegram_token'], 120);
        $old = fx_tg_token($pdo);
        if ($token === '') {
            if ($old !== '') {
                try {
                    fx_tg_call($old, 'deleteWebhook');
                } catch (Throwable) {
                    // segue limpando
                }
            }
            fx_setting_set($pdo, 'telegram_bot_token', '', true);
            fx_setting_set($pdo, 'telegram_bot_username', '');
        } else {
            if (!preg_match('/^\d{5,15}:[A-Za-z0-9_\-]{30,60}$/', $token)) {
                throw new FxHttpException('invalid_token', 422);
            }
            try {
                $me = fx_tg_call($token, 'getMe');
                if (!($me['ok'] ?? false)) {
                    throw new FxHttpException('telegram_bad_token', 422);
                }
                $hook = fx_tg_call($token, 'setWebhook', [
                    'url' => fx_origin() . '/php/fluxo/telegram.php',
                    'secret_token' => fx_tg_secret(),
                    'allowed_updates' => ['message'],
                    'drop_pending_updates' => true,
                ]);
                if (!($hook['ok'] ?? false)) {
                    throw new FxHttpException('telegram_webhook_failed', 502, ['detail' => mb_substr((string) ($hook['description'] ?? ''), 0, 200)]);
                }
                fx_tg_call($token, 'setMyCommands', ['commands' => [
                    ['command' => 'proximos', 'description' => 'Vencimentos dos próximos dias'],
                    ['command' => 'desconectar', 'description' => 'Parar os lembretes neste chat'],
                ]]);
            } catch (FxHttpException $e) {
                throw $e;
            } catch (Throwable $e) {
                error_log('fluxo telegram setup: ' . $e->getMessage());
                throw new FxHttpException('telegram_unreachable', 502);
            }
            fx_setting_set($pdo, 'telegram_bot_token', $token, true);
            fx_setting_set($pdo, 'telegram_bot_username', (string) ($me['result']['username'] ?? ''));
        }
    }
    return fx_action_admin_overview($pdo);
}

/** Envia um aviso de teste para o proprio admin (e-mail e, se conectado, Telegram). */
function fx_action_admin_test(PDO $pdo): array
{
    $user = fx_require_admin($pdo);
    $result = ['email' => false, 'telegram' => null];
    try {
        fx_send_reminder_email((string) $user['email'], (string) $user['name'], [['title' => 'Teste de lembrete', 'body' => 'Se você recebeu isto, os e-mails do Fluxo91 estão funcionando.']], fx_url('app'));
        $result['email'] = true;
    } catch (Throwable $e) {
        error_log('fluxo admin test mail: ' . $e->getMessage());
    }
    if ($user['telegram_chat_id']) {
        $result['telegram'] = fx_tg_send($pdo, (string) $user['telegram_chat_id'], '🔔 <b>Teste de lembrete</b>' . "\nOs avisos do Fluxo91 pelo Telegram estão funcionando.");
    }
    return $result;
}

function fx_action_admin_cron(PDO $pdo): array
{
    fx_require_admin($pdo);
    return fx_cron_run($pdo, true);
}
