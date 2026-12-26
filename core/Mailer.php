<?php

namespace Core;

use PHPMailer\PHPMailer\PHPMailer;
use PHPMailer\PHPMailer\Exception;

require_once __DIR__ . '/PHPMailer/Exception.php';
require_once __DIR__ . '/PHPMailer/PHPMailer.php';
require_once __DIR__ . '/PHPMailer/SMTP.php';

/**
 * Mailer - Utility to send emails via PHPMailer
 */
class Mailer
{
    /**
     * Gửi email OTP hoặc thông báo
     * Hỗ trợ 3 tham số: send($to, $subject, $body)
     * HOẶC 4 tham số: send($to, $name, $subject, $body)
     */
    public static function send(string $to, string $arg2, string $arg3, string $arg4 = null): bool
    {
        if ($arg4 !== null) {
            // 4 tham số: $to, $name, $subject, $body
            $toName = $arg2;
            $subject = $arg3;
            $body = $arg4;
        } else {
            // 3 tham số: $to, $subject, $body
            $toName = '';
            $subject = $arg2;
            $body = $arg3;
        }

        // Gửi qua HTTPS (Google Apps Script) khi có MAIL_HTTP_URL + MAIL_HTTP_SECRET.
        // Dùng trên Railway: nền tảng chặn kết nối SMTP ra ngoài (cổng 587/465 bị timeout).
        $httpUrl = self::env('MAIL_HTTP_URL');
        $httpSecret = self::env('MAIL_HTTP_SECRET');
        if ($httpUrl !== '' && $httpSecret !== '') {
            return self::sendViaHttp($httpUrl, $httpSecret, $to, $subject, $body);
        }

        $mail = new PHPMailer(true);

        // Nạp cấu hình từ .env
        $host = $_ENV['MAIL_HOST'] ?? 'smtp.gmail.com';
        $user = $_ENV['MAIL_USER'] ?? '';
        $pass = $_ENV['MAIL_PASS'] ?? '';
        $port = $_ENV['MAIL_PORT'] ?? 587;
        
        // Chưa cấu hình SMTP (MAIL_USER/MAIL_PASS):
        // - máy dev/demo: ghi cả nội dung thư (kèm mã OTP / link) vào storage/logs/mock_mail.log
        //   để vẫn đăng ký, xác minh được. File nằm ngoài web root và đã gitignore (V6-001).
        // - production: báo thất bại thật, không giả vờ "đã gửi" khiến người dùng chờ mã không bao giờ tới.
        if (empty($user) || empty($pass)) {
            $env = $_ENV['APP_ENV'] ?? (getenv('APP_ENV') ?: 'production');
            if (!in_array($env, ['local', 'development', 'testing', 'demo'], true)) {
                error_log('Mail not sent: MAIL_USER/MAIL_PASS are not configured.');
                return false;
            }
            $logDir = ROOT . '/storage/logs';
            if (!is_dir($logDir)) {
                mkdir($logDir, 0755, true);
            }
            $text = trim((string)preg_replace('/\s+/u', ' ', html_entity_decode(
                strip_tags((string)preg_replace('/<(br|\/p|\/div|\/tr|\/h\d)\b[^>]*>/i', "\n", $body)),
                ENT_QUOTES | ENT_HTML5,
                'UTF-8'
            )));
            $log = date('Y-m-d H:i:s') . " [MOCK MAIL]: To=$to, Subject=$subject\n    $text\n";
            file_put_contents($logDir . '/mock_mail.log', $log, FILE_APPEND);
            return true;
        }

        try {
            //Server settings
            $mail->isSMTP();
            $mail->Host       = $host;
            $mail->SMTPAuth   = true;
            $mail->Username   = $user;
            $mail->Password   = $pass;
            $mail->SMTPSecure = PHPMailer::ENCRYPTION_STARTTLS;
            $mail->Port       = $port;
            $mail->CharSet    = 'UTF-8';
            // Giới hạn thời gian chờ SMTP để không treo request (mặc định PHPMailer là 300s)
            $mail->Timeout    = 15;

            //Recipients
            $mail->setFrom($user, 'SinhVienMarket');
            if ($toName) {
                $mail->addAddress($to, $toName);
            } else {
                $mail->addAddress($to);
            }

            //Content
            $mail->isHTML(true);
            $mail->Subject = $subject;
            $mail->Body    = $body;

            $mail->send();
            return true;
        } catch (Exception $e) {
            error_log("Mail error: {$mail->ErrorInfo}");
            return false;
        }
    }

    private static function env(string $key): string
    {
        $value = $_ENV[$key] ?? getenv($key);
        return is_string($value) ? trim($value) : '';
    }

    /**
     * POST thư dạng JSON tới ứng dụng web Google Apps Script (xem docs/huong-dan/GUI_MAIL_APPS_SCRIPT.md).
     * Script kiểm tra mã bí mật rồi gửi bằng MailApp từ tài khoản Gmail đã triển khai nó,
     * trả về {"ok":true} khi gửi được. Apps Script trả 302 sang googleusercontent.com nên phải theo chuyển hướng.
     */
    private static function sendViaHttp(string $url, string $secret, string $to, string $subject, string $body): bool
    {
        if (!filter_var($to, FILTER_VALIDATE_EMAIL) || !preg_match('#^https://script\.google\.com/#', $url)) {
            error_log('Mail not sent: invalid recipient or MAIL_HTTP_URL.');
            return false;
        }
        $payload = json_encode(['secret' => $secret, 'to' => $to, 'subject' => $subject, 'html' => $body], JSON_UNESCAPED_UNICODE);
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $payload,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 25,
        ]);
        $response = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $curlError = curl_error($ch);

        $json = is_string($response) ? json_decode($response, true) : null;
        if ($status === 200 && is_array($json) && ($json['ok'] ?? false) === true) {
            return true;
        }
        // Không ghi URL hay mã bí mật vào log.
        $reason = is_array($json) ? (string)($json['error'] ?? 'unknown') : ($curlError !== '' ? $curlError : 'non-JSON response');
        error_log("Mail error (HTTP): status=$status reason=" . substr($reason, 0, 200));
        return false;
    }

    /**
     * Như send() nhưng ném lỗi khi không gửi được, cho các luồng mà người dùng phải nhận được thư
     * (OTP, đặt lại mật khẩu): API trả lỗi rõ ràng thay vì báo "đã gửi".
     */
    public static function sendOrFail(string $to, string $subject, string $body): void
    {
        if (!self::send($to, $subject, $body)) {
            throw new \RuntimeException('Mail delivery failed');
        }
    }
}
