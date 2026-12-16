<?php
declare(strict_types=1);

/**
 * E-mails do Fluxo91 (codigo de verificacao, redefinicao de senha, convite de compartilhamento e lembretes).
 * Usa o mesmo SMTP do site (php/mail-config.php + mail-config.local.php no servidor), remetente noreply@f91.tech.
 */

function fx_mail_esc(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES, 'UTF-8');
}

/**
 * @param array{url: string, label: string}|null $button
 * @return array{html: string, text: string}
 */
function fx_mail_layout(string $title, string $bodyHtml, string $bodyText, ?array $button = null): array
{
    $buttonHtml = $button === null ? '' : '<tr><td style="padding:22px 0 4px;"><a href="' . fx_mail_esc($button['url'])
        . '" style="display:inline-block;background:#0E0F0C;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;font-family:Arial,Helvetica,sans-serif;">'
        . fx_mail_esc($button['label']) . '</a></td></tr>';
    $html = '<!doctype html><html><body style="margin:0;padding:0;background:#F4F4F1;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F4F1;padding:32px 12px;"><tr><td align="center">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #E6E6E1;">'
        . '<tr><td style="padding:26px 32px 4px;font-family:Arial,Helvetica,sans-serif;">'
        . '<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#C5E83A;margin-right:8px;vertical-align:middle;"></span>'
        . '<span style="font-size:18px;font-weight:700;color:#0E0F0C;letter-spacing:-.02em;vertical-align:middle;">fluxo91</span></td></tr>'
        . '<tr><td style="padding:14px 32px 28px;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        . '<tr><td style="font-size:19px;font-weight:700;color:#0E0F0C;padding-bottom:10px;letter-spacing:-.01em;">' . fx_mail_esc($title) . '</td></tr>'
        . '<tr><td style="font-size:14.5px;line-height:1.65;color:#4A4B46;">' . $bodyHtml . '</td></tr>' . $buttonHtml
        . '</table></td></tr>'
        . '<tr><td style="padding:16px 32px 22px;border-top:1px solid #F0F0EC;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#8A8B84;">'
        . 'Fluxo91 · controle financeiro pessoal · f91.tech/fluxo91</td></tr>'
        . '</table></td></tr></table></body></html>';
    $text = $title . "\n\n" . $bodyText . ($button ? "\n\n" . $button['label'] . ': ' . $button['url'] : '') . "\n\n--\nFluxo91 · f91.tech/fluxo91";
    return ['html' => $html, 'text' => $text];
}

/** @param array{html: string, text: string} $content */
function fx_send_mail(string $toEmail, string $toName, string $subject, array $content): void
{
    if (!fx_config()['mail_enabled']) {
        // Desenvolvimento/testes: grava o e-mail num arquivo local em vez de enviar.
        $log = (string) fx_config()['mail_log'];
        if ($log !== '') {
            file_put_contents($log, json_encode(['to' => $toEmail, 'subject' => $subject, 'text' => $content['text']], JSON_UNESCAPED_UNICODE) . "\n", FILE_APPEND | LOCK_EX);
        }
        return;
    }
    $mailConfig = require __DIR__ . '/../mail-config.php';
    foreach (['host', 'username', 'password', 'from_email'] as $key) {
        if (empty($mailConfig[$key])) {
            throw new RuntimeException('Configuracao de e-mail incompleta: ' . $key);
        }
    }
    require_once __DIR__ . '/../phpmailer/src/Exception.php';
    require_once __DIR__ . '/../phpmailer/src/PHPMailer.php';
    require_once __DIR__ . '/../phpmailer/src/SMTP.php';

    $mail = new PHPMailer\PHPMailer\PHPMailer(true);
    $mail->isSMTP();
    $mail->Host = $mailConfig['host'];
    $mail->SMTPAuth = true;
    $mail->Username = $mailConfig['username'];
    $mail->Password = $mailConfig['password'];
    $mail->Port = (int) $mailConfig['port'];
    $mail->Timeout = 20;
    $encryption = strtolower((string) $mailConfig['encryption']);
    if (in_array($encryption, ['ssl', 'smtps'], true)) {
        $mail->SMTPSecure = PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_SMTPS;
    } elseif (!in_array($encryption, ['none', 'off'], true)) {
        $mail->SMTPSecure = PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_STARTTLS;
    }
    $mail->CharSet = 'UTF-8';
    $mail->setFrom($mailConfig['from_email'], 'Fluxo91');
    $mail->addAddress($toEmail, $toName);
    $mail->isHTML(true);
    $mail->Subject = $subject;
    $mail->Body = $content['html'];
    $mail->AltBody = $content['text'];
    $mail->send();
}

function fx_send_code_email(string $email, string $name, string $code): void
{
    $hello = $name !== '' ? 'Olá, ' . $name . '!' : 'Olá!';
    $codeHtml = '<div style="margin:18px 0;font-size:30px;font-weight:700;letter-spacing:.3em;color:#0E0F0C;background:#F7F9EC;border:1px solid #DDEBA4;border-radius:12px;padding:14px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;">'
        . fx_mail_esc($code) . '</div>';
    $content = fx_mail_layout(
        'Seu código de verificação',
        '<p style="margin:0;">' . fx_mail_esc($hello) . ' Use o código abaixo para confirmar seu e-mail no Fluxo91.</p>' . $codeHtml
        . '<p style="margin:0;font-size:13px;color:#8A8B84;">O código vale por 30 minutos. Se você não criou uma conta, ignore este e-mail.</p>',
        $hello . " Use o código abaixo para confirmar seu e-mail no Fluxo91.\n\n" . $code . "\n\nO código vale por 30 minutos."
    );
    fx_send_mail($email, $name, $code . ' é seu código do Fluxo91', $content);
}

function fx_send_reset_email(string $email, string $name, string $url): void
{
    $content = fx_mail_layout(
        'Redefinir sua senha',
        '<p style="margin:0 0 6px;">Recebemos um pedido para redefinir a senha da sua conta no Fluxo91. O link vale por 1 hora.</p>'
        . '<p style="margin:0;font-size:13px;color:#8A8B84;">Se não foi você, ignore este e-mail: sua senha continua a mesma.</p>',
        "Recebemos um pedido para redefinir a senha da sua conta no Fluxo91. O link vale por 1 hora.",
        ['url' => $url, 'label' => 'Criar nova senha']
    );
    fx_send_mail($email, $name, 'Redefinir sua senha do Fluxo91', $content);
}

function fx_send_invite_email(string $email, string $inviterName, string $spaceName, string $roleLabel, string $url): void
{
    $who = $inviterName !== '' ? $inviterName : 'Alguém';
    $content = fx_mail_layout(
        $who . ' quer compartilhar as finanças com você',
        '<p style="margin:0;">' . fx_mail_esc($who) . ' convidou você para o espaço <strong>' . fx_mail_esc($spaceName) . '</strong> no Fluxo91, como '
        . fx_mail_esc($roleLabel) . '. Lá vocês acompanham juntos contas, cartões e lançamentos.</p>'
        . '<p style="margin:12px 0 0;font-size:13px;color:#8A8B84;">O convite vale por 14 dias. Se você ainda não tem conta, é só criar uma com este e-mail.</p>',
        $who . ' convidou você para o espaço "' . $spaceName . '" no Fluxo91, como ' . $roleLabel . '. O convite vale por 14 dias.',
        ['url' => $url, 'label' => 'Aceitar convite']
    );
    fx_send_mail($email, '', $who . ' convidou você para o Fluxo91', $content);
}

/** @param list<array{title: string, body: string}> $items */
function fx_send_reminder_email(string $email, string $name, array $items, string $url): void
{
    $count = count($items);
    $title = $count === 1 ? $items[0]['title'] : $count . ' contas pedem sua atenção';
    $listHtml = '';
    $listText = '';
    foreach ($items as $item) {
        $listHtml .= '<tr><td style="padding:10px 0;border-bottom:1px solid #F0F0EC;"><div style="font-weight:600;color:#0E0F0C;">' . fx_mail_esc($item['title'])
            . '</div><div style="font-size:13px;color:#6B6B66;">' . fx_mail_esc($item['body']) . '</div></td></tr>';
        $listText .= '- ' . $item['title'] . ' — ' . $item['body'] . "\n";
    }
    $content = fx_mail_layout(
        $title,
        '<p style="margin:0 0 6px;">' . fx_mail_esc($name !== '' ? 'Olá, ' . $name . '.' : 'Olá.') . ' Estes vencimentos estão chegando:</p>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' . $listHtml . '</table>',
        "Estes vencimentos estão chegando:\n\n" . $listText,
        ['url' => $url, 'label' => 'Abrir o Fluxo91']
    );
    fx_send_mail($email, $name, $count === 1 ? 'Lembrete: ' . $items[0]['title'] : 'Lembrete: ' . $count . ' vencimentos chegando', $content);
}
