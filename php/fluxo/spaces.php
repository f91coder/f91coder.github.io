<?php
declare(strict_types=1);

/**
 * Espacos compartilhados: cada usuario tem o seu espaco pessoal e pode criar outros (ex.: "Casa") e convidar pessoas.
 * Papeis: owner (tudo, inclusive membros), editor (lanca e edita), viewer (so consulta).
 * O convite so pode ser aceito pela conta com o mesmo e-mail convidado (sao dados financeiros).
 */

const FX_ROLE_LABELS = ['owner' => 'dono', 'editor' => 'editor', 'viewer' => 'leitor'];

function fx_space_name(mixed $value): string
{
    $name = fx_str($value, 80);
    if ($name === '') {
        throw new FxHttpException('name_required', 422);
    }
    return $name;
}

function fx_action_create_space(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    fx_throttle($pdo, 'space_new', (string) $user['id'], 20, 86400);
    $spaceId = fx_create_space($pdo, (int) $user['id'], fx_space_name(fx_input()['name'] ?? ''));
    $pdo->prepare('UPDATE fx_users SET active_space_id = :s WHERE id = :u')->execute(['s' => $spaceId, 'u' => $user['id']]);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $user['id']));
}

function fx_action_switch_space(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $spaceId = (int) fx_int(fx_input()['space_id'] ?? 0);
    if (fx_space_role($pdo, (int) $user['id'], $spaceId) === null) {
        throw new FxHttpException('forbidden', 403);
    }
    $pdo->prepare('UPDATE fx_users SET active_space_id = :s WHERE id = :u')->execute(['s' => $spaceId, 'u' => $user['id']]);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $user['id']));
}

function fx_action_rename_space(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'owner');
    $pdo->prepare('UPDATE fx_spaces SET name = :n WHERE id = :s')->execute(['n' => fx_space_name(fx_input()['name'] ?? ''), 's' => $space['id']]);
    return fx_me_payload($pdo, $user);
}

function fx_action_delete_space(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'owner');
    $count = $pdo->prepare('SELECT COUNT(*) FROM fx_members WHERE user_id = :u');
    $count->execute(['u' => $user['id']]);
    if ((int) $count->fetchColumn() <= 1) {
        throw new FxHttpException('last_space', 409);
    }
    $pdo->prepare('DELETE FROM fx_spaces WHERE id = :s')->execute(['s' => $space['id']]);
    $pdo->prepare('UPDATE fx_users SET active_space_id = NULL WHERE active_space_id = :s')->execute(['s' => $space['id']]);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $user['id']));
}

function fx_action_leave_space(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'viewer');
    $stmt = $pdo->prepare("SELECT COUNT(*) FROM fx_members WHERE space_id = :s AND role = 'owner' AND user_id <> :u");
    $stmt->execute(['s' => $space['id'], 'u' => $user['id']]);
    if ($space['role'] === 'owner' && (int) $stmt->fetchColumn() === 0) {
        throw new FxHttpException('last_owner', 409);
    }
    $count = $pdo->prepare('SELECT COUNT(*) FROM fx_members WHERE user_id = :u');
    $count->execute(['u' => $user['id']]);
    if ((int) $count->fetchColumn() <= 1) {
        throw new FxHttpException('last_space', 409);
    }
    $pdo->prepare('DELETE FROM fx_members WHERE space_id = :s AND user_id = :u')->execute(['s' => $space['id'], 'u' => $user['id']]);
    $pdo->prepare('UPDATE fx_users SET active_space_id = NULL WHERE id = :u')->execute(['u' => $user['id']]);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $user['id']));
}

function fx_action_members(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user);
    $stmt = $pdo->prepare(
        'SELECT u.id, u.name, u.email, m.role, m.created_at FROM fx_members m JOIN fx_users u ON u.id = m.user_id WHERE m.space_id = :s
         ORDER BY FIELD(m.role, \'owner\', \'editor\', \'viewer\'), m.created_at'
    );
    $stmt->execute(['s' => $space['id']]);
    $members = array_map(static fn(array $m): array => [
        'id' => (int) $m['id'], 'name' => $m['name'], 'email' => $m['email'], 'role' => $m['role'], 'since' => fx_iso($m['created_at']),
    ], $stmt->fetchAll());
    $invites = [];
    if ($space['role'] === 'owner') {
        $inv = $pdo->prepare('SELECT id, email, role, expires_at, created_at FROM fx_invites WHERE space_id = :s AND accepted_at IS NULL AND expires_at > NOW() ORDER BY id DESC');
        $inv->execute(['s' => $space['id']]);
        $invites = array_map(static fn(array $i): array => [
            'id' => (int) $i['id'], 'email' => $i['email'], 'role' => $i['role'], 'expires_at' => fx_iso($i['expires_at']),
        ], $inv->fetchAll());
    }
    return ['members' => $members, 'invites' => $invites, 'role' => $space['role']];
}

function fx_action_invite(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'owner');
    $in = fx_input();
    $email = fx_email($in['email'] ?? '');
    $role = in_array($in['role'] ?? '', ['editor', 'viewer'], true) ? (string) $in['role'] : 'editor';
    fx_throttle($pdo, 'invite', (string) $user['id'], 30, 86400);
    $already = $pdo->prepare('SELECT COUNT(*) FROM fx_members m JOIN fx_users u ON u.id = m.user_id WHERE m.space_id = :s AND u.email = :e');
    $already->execute(['s' => $space['id'], 'e' => $email]);
    if ((int) $already->fetchColumn() > 0) {
        throw new FxHttpException('already_member', 409);
    }
    $token = bin2hex(random_bytes(24));
    $pdo->prepare('DELETE FROM fx_invites WHERE space_id = :s AND email = :e AND accepted_at IS NULL')->execute(['s' => $space['id'], 'e' => $email]);
    $pdo->prepare('INSERT INTO fx_invites (space_id, email, role, token_hash, invited_by, expires_at) VALUES (:s, :e, :r, :t, :u, (NOW() + INTERVAL 14 DAY))')
        ->execute(['s' => $space['id'], 'e' => $email, 'r' => $role, 't' => hash('sha256', $token), 'u' => $user['id']]);
    $spaceName = $pdo->prepare('SELECT name FROM fx_spaces WHERE id = :s');
    $spaceName->execute(['s' => $space['id']]);
    try {
        fx_send_invite_email($email, (string) $user['name'], (string) $spaceName->fetchColumn(), FX_ROLE_LABELS[$role], fx_url('app/convite/' . $token));
    } catch (Throwable $e) {
        error_log('fluxo mail (invite) failed: ' . $e->getMessage());
        throw new FxHttpException('mail_failed', 502);
    }
    return fx_action_members($pdo);
}

function fx_action_revoke_invite(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'owner');
    $pdo->prepare('DELETE FROM fx_invites WHERE id = :id AND space_id = :s')->execute(['id' => (int) fx_int(fx_input()['id'] ?? 0), 's' => $space['id']]);
    return fx_action_members($pdo);
}

/** @return array<string, mixed>|null */
function fx_invite_by_token(PDO $pdo, string $token): ?array
{
    $stmt = $pdo->prepare(
        'SELECT i.*, s.name AS space_name, u.name AS inviter FROM fx_invites i JOIN fx_spaces s ON s.id = i.space_id LEFT JOIN fx_users u ON u.id = i.invited_by
         WHERE i.token_hash = :t AND i.accepted_at IS NULL AND i.expires_at > NOW()'
    );
    $stmt->execute(['t' => hash('sha256', $token)]);
    return $stmt->fetch() ?: null;
}

/** Informacoes publicas do convite (tela de "voce foi convidado" antes do login). */
function fx_action_invite_info(PDO $pdo): array
{
    $invite = fx_invite_by_token($pdo, fx_str($_GET['token'] ?? fx_input()['token'] ?? '', 64));
    if (!$invite) {
        throw new FxHttpException('invite_invalid', 404);
    }
    [$local, $domain] = explode('@', (string) $invite['email']) + [1 => ''];
    return [
        'space' => $invite['space_name'],
        'inviter' => $invite['inviter'] ?? '',
        'role' => $invite['role'],
        'email' => $invite['email'],
        'email_hint' => mb_substr($local, 0, 2) . str_repeat('•', max(2, mb_strlen($local) - 2)) . '@' . $domain,
    ];
}

function fx_action_accept_invite(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $invite = fx_invite_by_token($pdo, fx_str(fx_input()['token'] ?? '', 64));
    if (!$invite) {
        throw new FxHttpException('invite_invalid', 404);
    }
    if (strtolower((string) $invite['email']) !== strtolower((string) $user['email'])) {
        throw new FxHttpException('invite_email_mismatch', 403, ['email' => $invite['email']]);
    }
    $pdo->prepare('INSERT IGNORE INTO fx_members (space_id, user_id, role) VALUES (:s, :u, :r)')
        ->execute(['s' => $invite['space_id'], 'u' => $user['id'], 'r' => $invite['role']]);
    $pdo->prepare('UPDATE fx_invites SET accepted_at = NOW() WHERE id = :id')->execute(['id' => $invite['id']]);
    $pdo->prepare('UPDATE fx_users SET active_space_id = :s WHERE id = :u')->execute(['s' => $invite['space_id'], 'u' => $user['id']]);
    return fx_me_payload($pdo, fx_user_row($pdo, (int) $user['id']));
}

function fx_action_change_role(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'owner');
    $in = fx_input();
    $target = (int) fx_int($in['user_id'] ?? 0);
    $role = (string) ($in['role'] ?? '');
    if (!isset(FX_ROLES[$role]) || fx_space_role($pdo, $target, $space['id']) === null) {
        throw new FxHttpException('invalid_member', 422);
    }
    if ($role !== 'owner') {
        $owners = $pdo->prepare("SELECT COUNT(*) FROM fx_members WHERE space_id = :s AND role = 'owner' AND user_id <> :t");
        $owners->execute(['s' => $space['id'], 't' => $target]);
        if ((int) $owners->fetchColumn() === 0) {
            throw new FxHttpException('last_owner', 409);
        }
    }
    $pdo->prepare('UPDATE fx_members SET role = :r WHERE space_id = :s AND user_id = :t')->execute(['r' => $role, 's' => $space['id'], 't' => $target]);
    return fx_action_members($pdo);
}

function fx_action_remove_member(PDO $pdo): array
{
    $user = fx_require_user($pdo);
    $space = fx_space_access($pdo, $user, 'owner');
    $target = (int) fx_int(fx_input()['user_id'] ?? 0);
    if ($target === (int) $user['id']) {
        throw new FxHttpException('use_leave', 409);
    }
    $pdo->prepare('DELETE FROM fx_members WHERE space_id = :s AND user_id = :t')->execute(['s' => $space['id'], 't' => $target]);
    $pdo->prepare('UPDATE fx_users SET active_space_id = NULL WHERE id = :t AND active_space_id = :s')->execute(['t' => $target, 's' => $space['id']]);
    return fx_action_members($pdo);
}
