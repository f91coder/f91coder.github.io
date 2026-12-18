<?php
declare(strict_types=1);

/**
 * API do Fluxo91: /php/fluxo/api.php?action=<nome>. JSON na entrada e na saida; valores em centavos.
 * Escritas (POST) exigem a mesma origem (CSRF) e sessao valida, exceto as de cadastro/login.
 */

ob_start();
require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/mail.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/spaces.php';
require_once __DIR__ . '/finance.php';
require_once __DIR__ . '/imports.php';
require_once __DIR__ . '/shopping.php';
require_once __DIR__ . '/analytics.php';
require_once __DIR__ . '/notify.php';
require_once __DIR__ . '/admin.php';
require_once __DIR__ . '/ai.php';

/** acao => [metodo, funcao] */
const FX_ROUTES = [
    'me' => ['GET', 'fx_action_me'],
    'signup' => ['POST', 'fx_action_signup'],
    'verify' => ['POST', 'fx_action_verify'],
    'resendCode' => ['POST', 'fx_action_resend_code'],
    'login' => ['POST', 'fx_action_login'],
    'logout' => ['POST', 'fx_action_logout'],
    'forgot' => ['POST', 'fx_action_forgot'],
    'resetPassword' => ['POST', 'fx_action_reset_password'],
    'updateProfile' => ['POST', 'fx_action_update_profile'],
    'changePassword' => ['POST', 'fx_action_change_password'],
    'deleteAccount' => ['POST', 'fx_action_delete_account'],
    'telegramLink' => ['POST', 'fx_action_telegram_link'],
    'telegramUnlink' => ['POST', 'fx_action_telegram_unlink'],

    'createSpace' => ['POST', 'fx_action_create_space'],
    'switchSpace' => ['POST', 'fx_action_switch_space'],
    'renameSpace' => ['POST', 'fx_action_rename_space'],
    'deleteSpace' => ['POST', 'fx_action_delete_space'],
    'leaveSpace' => ['POST', 'fx_action_leave_space'],
    'members' => ['GET', 'fx_action_members'],
    'invite' => ['POST', 'fx_action_invite'],
    'revokeInvite' => ['POST', 'fx_action_revoke_invite'],
    'inviteInfo' => ['GET', 'fx_action_invite_info'],
    'acceptInvite' => ['POST', 'fx_action_accept_invite'],
    'changeRole' => ['POST', 'fx_action_change_role'],
    'removeMember' => ['POST', 'fx_action_remove_member'],

    'spaceData' => ['GET', 'fx_action_space_data'],
    'dashboard' => ['GET', 'fx_action_dashboard'],
    'upcoming' => ['GET', 'fx_action_upcoming'],
    'saveAccount' => ['POST', 'fx_action_save_account'],
    'archiveAccount' => ['POST', 'fx_action_archive_account'],
    'deleteAccountFin' => ['POST', 'fx_action_delete_account_fin'],
    'reorderAccounts' => ['POST', 'fx_action_reorder_accounts'],
    'setMainAccount' => ['POST', 'fx_action_set_main_account'],
    'saveCategory' => ['POST', 'fx_action_save_category'],
    'deleteCategory' => ['POST', 'fx_action_delete_category'],
    'transactions' => ['GET', 'fx_action_list_transactions'],
    'saveTransaction' => ['POST', 'fx_action_save_transaction'],
    'deleteTransaction' => ['POST', 'fx_action_delete_transaction'],
    'restoreTransactions' => ['POST', 'fx_action_restore_transactions'],
    'bulkTransactions' => ['POST', 'fx_action_bulk_transactions'],
    'suggestions' => ['GET', 'fx_action_suggestions'],
    'cardInvoices' => ['GET', 'fx_action_card_invoices'],
    'payInvoice' => ['POST', 'fx_action_pay_invoice'],
    'recurring' => ['GET', 'fx_action_list_recurring'],
    'saveRecurring' => ['POST', 'fx_action_save_recurring'],
    'deleteRecurring' => ['POST', 'fx_action_delete_recurring'],
    'analytics' => ['GET', 'fx_action_analytics'],

    'shopLists' => ['GET', 'fx_action_shop_lists'],
    'shopList' => ['GET', 'fx_action_shop_list'],
    'shopSaveList' => ['POST', 'fx_action_shop_save_list'],
    'shopSaveItem' => ['POST', 'fx_action_shop_save_item'],
    'shopDeleteItem' => ['POST', 'fx_action_shop_delete_item'],
    'shopCheckAll' => ['POST', 'fx_action_shop_check_all'],
    'shopFinish' => ['POST', 'fx_action_shop_finish'],
    'shopReopen' => ['POST', 'fx_action_shop_reopen'],
    'shopDeleteList' => ['POST', 'fx_action_shop_delete_list'],
    'shopSuggest' => ['GET', 'fx_action_shop_suggest'],
    'shopStats' => ['GET', 'fx_action_shop_stats'],

    'importAi' => ['POST', 'fx_action_import_ai'],
    'importPrepare' => ['POST', 'fx_action_import_prepare'],
    'importGet' => ['GET', 'fx_action_import_get'],
    'importUpdate' => ['POST', 'fx_action_import_update'],
    'importCommit' => ['POST', 'fx_action_import_commit'],
    'importCancel' => ['POST', 'fx_action_import_cancel'],
    'imports' => ['GET', 'fx_action_imports_list'],
    'export' => ['GET', 'fx_action_export'],
    'restoreBackup' => ['POST', 'fx_action_restore_backup'],

    'notifications' => ['GET', 'fx_action_notifications'],
    'notificationsRead' => ['POST', 'fx_action_notifications_read'],

    'adminOverview' => ['GET', 'fx_action_admin_overview'],
    'adminSave' => ['POST', 'fx_action_admin_save'],
    'adminTest' => ['POST', 'fx_action_admin_test'],
    'adminCron' => ['POST', 'fx_action_admin_cron'],
];

$action = (string) ($_GET['action'] ?? '');
$method = (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET');

try {
    $route = FX_ROUTES[$action] ?? throw new FxHttpException('not_found', 404);
    if ($method !== $route[0]) {
        throw new FxHttpException('method_not_allowed', 405);
    }
    if ($method === 'POST') {
        fx_require_same_origin();
    }
    $pdo = fx_pdo();
    $result = ($route[1])($pdo);
    // Carona: quem usa o app ajuda a manter os lembretes em dia (a rotina se limita a 1x a cada poucos minutos).
    if (in_array($action, ['me', 'dashboard'], true) && (int) fx_setting($pdo, 'cron_last_run') < time() - 600) {
        fx_after_response(static fn() => fx_cron_run(fx_pdo()));
    }
    fx_json($result);
} catch (FxHttpException $e) {
    $payload = ['error' => $e->errorCode];
    foreach ($e->extra as $k => $v) {
        if (!str_starts_with((string) $k, '_')) {
            $payload[$k] = $v;
        }
    }
    if ($e->status === 503) {
        header('Retry-After: 3');
    }
    fx_json($payload, $e->status);
} catch (Throwable $e) {
    error_log('fluxo api [' . $action . ']: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    fx_json(['error' => 'server_error'], 500);
}
