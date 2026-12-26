<?php

namespace App\Controllers;

use App\Models\Auction;
use App\Models\BankAccount;
use App\Models\Category;
use App\Models\Conversation;
use App\Models\LoginAttempt;
use App\Models\LoginSession;
use App\Models\Message;
use App\Models\Notification;
use App\Models\Product;
use App\Models\Rating;
use App\Models\Report;
use App\Models\Transaction;
use App\Models\User;
use App\Models\Wishlist;
use App\Services\AIModerationService;
use App\Services\EmailTemplate;
use App\Services\MomoService;
use App\Services\NotificationService;
use App\Services\VietQRService;
use App\Services\ZaloPayService;
use Config\Database;
use Core\ApiController;
use Core\Mailer;

/**
 * JSON adapters for the migrated Next.js user flows.
 * These endpoints use the existing PHP session, models and marketplace rules.
 */
class NextApiController extends ApiController
{
    private const BUMP_COST = 50;
    private const BUMP_COOLDOWN_HOURS = 6;

    public function csrf(): void
    {
        $this->success(['token' => $this->csrfToken()]);
    }

    public function register(): void
    {
        $this->requireCsrf();
        $data = $this->requestData();
        $name = trim($this->text($data, 'name'));
        $email = filter_var(trim($this->text($data, 'email')), FILTER_SANITIZE_EMAIL);
        $phone = trim($this->text($data, 'phone'));
        $password = $this->text($data, 'password');
        $passwordConfirm = $this->text($data, 'passwordConfirm', $this->text($data, 'password_confirm'));
        $question = $this->text($data, 'securityQuestion', $this->text($data, 'security_question'));
        $answer = trim($this->text($data, 'securityAnswer', $this->text($data, 'security_answer')));

        $ipKey = md5($this->clientIp());
        $countKey = 'reg_attempts_' . $ipKey;
        $firstAtKey = 'reg_first_at_' . $ipKey;
        $count = (int)($_SESSION[$countKey] ?? 0);
        $firstAt = (int)($_SESSION[$firstAtKey] ?? 0);
        if ($firstAt > 0 && time() - $firstAt >= 600) {
            $count = 0;
            unset($_SESSION[$countKey], $_SESSION[$firstAtKey]);
        }
        if ($count >= 3) {
            $this->error('RATE_LIMITED', 'Bạn đã tạo quá nhiều tài khoản. Vui lòng thử lại sau.', 429);
        }

        if (mb_strlen($name) < 2 || mb_strlen($name) > 100
            || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || ($phone !== '' && !preg_match('/^(0|\+84)[0-9]{8,10}$/', $phone))
            || strlen($password) < 8 || !preg_match('/[A-Z]/', $password) || !preg_match('/[0-9]/', $password)
            || $password !== $passwordConfirm
            || !in_array($question, ['q1', 'q2', 'q3'], true) || $answer === '') {
            $this->validationError('Thông tin đăng ký không hợp lệ.');
        }

        $users = new User();
        if ($users->findByEmail($email)) {
            $this->error('EMAIL_EXISTS', 'Email này đã tồn tại.', 409);
        }

        $otp = sprintf('%06d', random_int(100000, 999999));
        $expiresAt = date('Y-m-d H:i:s', time() + 900);
        $userId = $users->create($name, $email, $password, $phone, $question, $answer, $otp, $expiresAt);
        if ($userId < 1) {
            $this->error('REGISTRATION_FAILED', 'Không thể tạo tài khoản lúc này.', 500);
        }

        $_SESSION[$firstAtKey] = $count === 0 ? time() : $firstAt;
        $_SESSION[$countKey] = $count + 1;
        $_SESSION['verify_email'] = $email;
        $_SESSION['verify_role'] = 'student';
        unset($_SESSION['otp_fail_count'], $_SESSION['otp_resend_count'], $_SESSION['otp_resend_first_at']);
        try {
            Mailer::sendOrFail($email, 'Xác minh tài khoản SinhVienMarket', EmailTemplate::otpVerify($name, $otp, 15));
        } catch (\Throwable $e) {
            error_log('API registration OTP mail failed for user ' . $userId . ': ' . $e->getMessage());
            $this->error('OTP_DELIVERY_FAILED', 'Tài khoản đã được tạo nhưng không thể gửi mã xác minh. Vui lòng thử đăng nhập để gửi lại mã.', 503);
        }
        $this->created([
            'status' => 'verify_otp',
            'email' => $email,
            'message' => 'Đăng ký thành công. Vui lòng nhập mã OTP đã gửi đến email.',
        ], 'Đăng ký thành công.');
    }

    public function me(): void
    {
        if (!$this->isLoggedIn()) {
            $this->success(null);
        }
        $user = $this->requireAuthenticatedUser();
        $this->success($this->authDto($user));
    }

    public function lockedInfo(): void
    {
        $sessionUser = $this->currentUser();
        if (!$sessionUser || empty($sessionUser['id'])) {
            $this->error('NOT_AUTHENTICATED', 'Bạn cần đăng nhập để truy cập thông tin khóa tài khoản.', 401);
        }
        $user = (new User())->findById((int)$sessionUser['id']);
        if (!$user || ($user['role'] ?? '') !== 'student') {
            $this->unauthorized();
        }
        if ((int)($user['is_locked'] ?? 0) !== 1) {
            unset($_SESSION['user']['is_locked'], $_SESSION['user']['lock_reason'], $_SESSION['user']['locked_at'], $_SESSION['user']['locked_until']);
            $this->error('NOT_LOCKED', 'Tài khoản không bị khóa.', 409);
        }
        $_SESSION['user']['is_locked'] = 1;
        $_SESSION['user']['lock_reason'] = $user['lock_reason'] ?? null;
        $_SESSION['user']['locked_at'] = $user['locked_at'] ?? null;
        $_SESSION['user']['locked_until'] = $user['locked_until'] ?? null;
        $this->success([
            'name' => (string)$user['name'],
            'email' => (string)$user['email'],
            'reason' => $user['lock_reason'] ?? null,
            'lockedAt' => $user['locked_at'] ?? null,
            'lockedUntil' => $user['locked_until'] ?? null,
        ]);
    }

    public function login(): void
    {
        $this->requireCsrf();
        $data = $this->requestData();
        $role = $this->text($data, 'role', 'student');
        if (!in_array($role, ['student', 'admin'], true)) {
            $this->error('WRONG_ROLE', 'Cổng đăng nhập không hợp lệ.', 403);
        }
        $email = filter_var(trim($this->text($data, 'email')), FILTER_SANITIZE_EMAIL);
        $password = $this->text($data, 'password');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '') {
            $this->validationError('Email hoặc mật khẩu không hợp lệ.');
        }

        $ip = $this->clientIp();
        $attempts = new LoginAttempt();
        // Two counters: 5 failures per (IP, email) stop guessing one account without locking out
        // everybody behind the same dorm Wi-Fi; 30 per IP still stops spraying many accounts.
        $pairKey = 'u:' . substr(hash('sha256', $ip . '|' . strtolower($email)), 0, 40);
        $ipKey = 'i:' . substr(hash('sha256', $ip), 0, 40);
        if ($attempts->getCount($pairKey, 15) >= 5 || $attempts->getCount($ipKey, 15) >= 30) {
            $this->error('RATE_LIMITED', 'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau.', 429);
        }

        $users = new User();
        $user = $users->findByEmail($email);
        // BUG-03: KTX staff (dorm_manager / service_staff) are student accounts with extra roles.
        // The admin portal is their workplace, so it accepts them as well as real admins; the
        // student portal still accepts only students. Staff land in the KTX console, not /admin.
        $staffRoles = [];
        if ($user && ($user['role'] ?? '') === 'student') {
            $staffRoles = array_values(array_intersect(
                (new \App\Models\AccessControl())->rolesForUser((int)$user['id']),
                ['dorm_manager', 'service_staff']
            ));
        }
        $portalOk = $user && (
            ($user['role'] ?? '') === $role
            || ($role === 'admin' && $staffRoles !== [])
        );
        if (!$user || !$portalOk || !password_verify($password, $user['password'])) {
            $attempts->increment($pairKey);
            $attempts->increment($ipKey);
            $this->error('INVALID_CREDENTIALS', 'Email hoặc mật khẩu không chính xác.', 401);
        }
        if ((int)$user['is_locked'] === 1) {
            if ($role === 'admin') {
                $this->error('ACCOUNT_LOCKED', 'Tài khoản quản trị đang bị khóa.', 423);
            }
            // Mirror the existing HTML locked-account flow: permit only a
            // restricted session so the client can retrieve lock information.
            session_regenerate_id(true);
            $_SESSION['user'] = [
                'id' => (int)$user['id'],
                'name' => $user['name'],
                'email' => $user['email'],
                'role' => $user['role'],
                'is_locked' => 1,
                'lock_reason' => $user['lock_reason'] ?? null,
                'locked_at' => $user['locked_at'] ?? null,
                'locked_until' => $user['locked_until'] ?? null,
            ];
            unset($_SESSION['session_token']);
            $this->success([
                'status' => 'locked',
                'lock' => [
                    'name' => $user['name'],
                    'email' => $user['email'],
                    'reason' => $user['lock_reason'] ?? null,
                    'lockedAt' => $user['locked_at'] ?? null,
                    'lockedUntil' => $user['locked_until'] ?? null,
                ],
            ]);
        }

        if ((int)($user['is_verified'] ?? 0) !== 1) {
            $otp = sprintf('%06d', random_int(100000, 999999));
            $users->updateOtp((int)$user['id'], $otp, date('Y-m-d H:i:s', time() + 900));
            $_SESSION['verify_email'] = $email;
            $_SESSION['verify_role'] = $role;
            unset($_SESSION['otp_fail_count'], $_SESSION['otp_resend_count'], $_SESSION['otp_resend_first_at']);
            try {
                Mailer::sendOrFail($email, 'Xác minh tài khoản SinhVienMarket', EmailTemplate::otpVerify($user['name'], $otp, 15));
            } catch (\Throwable $e) {
                error_log('API OTP mail failed for user ' . (int)$user['id'] . ': ' . $e->getMessage());
                $this->error('OTP_DELIVERY_FAILED', 'Không thể gửi mã xác minh. Vui lòng thử lại hoặc dùng trang xác minh.', 503);
            }
            $this->success(['status' => 'verify_otp', 'email' => $email, 'message' => 'Cần xác minh OTP trước khi đăng nhập.']);
        }

        $attempts->reset($pairKey);
        session_regenerate_id(true);
        $this->establishSession($user, $users);
        $csrf = $this->csrfToken();
        try {
            (new LoginSession())->record((int)$user['id'], $ip, $_SERVER['HTTP_USER_AGENT'] ?? '');
        } catch (\Throwable $e) {
            error_log('API LoginSession error: ' . $e->getMessage());
        }
        $this->success([
            'status' => 'ok',
            'user' => $this->authDto($user),
            'redirectTo' => $role !== 'admin' ? '/products'
                : (($user['role'] ?? '') === 'admin' ? '/admin' : '/admin/residence'),
            'message' => 'Đăng nhập thành công.',
            'csrfToken' => $csrf,
        ]);
    }

    /**
     * Public setting for the Android app: the OAuth client ID it must request
     * Google ID tokens for (the same Web client ID the website uses).
     */
    public function googleMobileConfig(): void
    {
        $clientId = $this->googleClientId();
        $this->success(['enabled' => $clientId !== '', 'serverClientId' => $clientId !== '' ? $clientId : null]);
    }

    /**
     * Google sign-in from the Android app. The app sends the Google ID token; the
     * server checks its signature, issuer, audience (our client ID) and expiry with
     * Google's public keys, then applies the same account rules as the website:
     * find by Google ID, else link to the account with the same verified email,
     * else create a new student account.
     */
    public function googleTokenLogin(): void
    {
        $this->requireCsrf();
        $clientId = $this->googleClientId();
        if ($clientId === '') {
            $this->error('GOOGLE_DISABLED', 'Máy chủ chưa bật đăng nhập Google.', 503);
        }
        $idToken = trim($this->text($this->requestData(), 'idToken'));
        if ($idToken === '' || strlen($idToken) > 4096) {
            $this->validationError('Thiếu mã đăng nhập Google.');
        }

        $ip = $this->clientIp();
        $attempts = new LoginAttempt();
        $ipKey = 'i:' . substr(hash('sha256', $ip), 0, 40);
        if ($attempts->getCount($ipKey, 15) >= 30) {
            $this->error('RATE_LIMITED', 'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau.', 429);
        }

        $payload = false;
        try {
            $payload = (new \Google\Client(['client_id' => $clientId]))->verifyIdToken($idToken);
        } catch (\Throwable $e) {
            error_log('Google token login: verification error ' . get_class($e));
        }
        if (!is_array($payload)) {
            $attempts->increment($ipKey);
            $this->error('GOOGLE_TOKEN_INVALID', 'Không xác thực được tài khoản Google. Vui lòng thử lại.', 401);
        }

        $googleId = (string)($payload['sub'] ?? '');
        $email = trim((string)($payload['email'] ?? ''));
        $emailVerified = in_array($payload['email_verified'] ?? false, [true, 'true'], true);
        // Linking by email is safe only when Google proves the user owns the mailbox.
        if ($googleId === '' || !$emailVerified || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $this->error('GOOGLE_EMAIL_UNVERIFIED', 'Email của tài khoản Google này chưa được Google xác minh nên không thể dùng để đăng nhập.', 403);
        }
        $name = trim((string)($payload['name'] ?? '')) ?: $email;
        $avatarUrl = (string)($payload['picture'] ?? '');

        $users = new User();
        $user = $users->findByGoogleId($googleId) ?? $users->findByEmail($email);
        if ($user) {
            $users->linkGoogle((int)$user['id'], $googleId, $avatarUrl);
            $user = $users->findById((int)$user['id']);
        } else {
            $user = $users->findById($users->createFromGoogle(mb_substr($name, 0, 100), $email, $googleId, $avatarUrl));
        }
        if (!$user) {
            $this->error('LOGIN_FAILED', 'Không thể đăng nhập lúc này.', 500);
        }

        // Same rules as the website's Google login.
        if ((int)($user['is_locked'] ?? 0) === 1) {
            $this->error('ACCOUNT_LOCKED', 'Tài khoản đang bị khóa. Mở website để xem chi tiết.', 423);
        }
        if (($user['role'] ?? 'student') !== 'student') {
            $this->error('WRONG_ROLE', 'Tài khoản quản trị đăng nhập qua cổng Admin.', 403);
        }
        $user['is_student_verified'] = (int)$users->grantStudentBadgeIfEligible($user, true);

        session_regenerate_id(true);
        $this->establishSession($user, $users);
        $csrf = $this->csrfToken();
        try {
            (new LoginSession())->record((int)$user['id'], $ip, $_SERVER['HTTP_USER_AGENT'] ?? '');
        } catch (\Throwable $e) {
            error_log('API LoginSession error: ' . $e->getMessage());
        }
        $this->success([
            'status' => 'ok',
            'user' => $this->authDto($user),
            'redirectTo' => '/products',
            'message' => 'Đăng nhập thành công.',
            'csrfToken' => $csrf,
        ]);
    }

    private function googleClientId(): string
    {
        $value = getenv('GOOGLE_CLIENT_ID') ?: ($_ENV['GOOGLE_CLIENT_ID'] ?? '');
        $value = trim((string)$value);
        return ($value === '' || $value === 'your_google_client_id') ? '' : $value;
    }

    public function logout(): void
    {
        // Any signed-in account (student, admin, dorm staff) must be able to log
        // out; requireUser() is student-only and made admin logout return 403.
        // Logging out an already-expired session is a no-op success.
        $this->requireCsrf();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'], $params['secure'], $params['httponly']);
        }
        session_destroy();
        $this->success(['message' => 'Đã đăng xuất.']);
    }

    public function otpSession(): void
    {
        if (empty($_SESSION['verify_email'])) {
            $this->error('NO_VERIFY_SESSION', 'Không có phiên xác minh OTP đang hoạt động.', 401);
        }
        $count = (int)($_SESSION['otp_resend_count'] ?? 0);
        $this->success([
            'email' => (string)$_SESSION['verify_email'],
            'role' => ($_SESSION['verify_role'] ?? 'student') === 'admin' ? 'admin' : 'student',
            'resendRemaining' => max(0, 3 - $count),
        ]);
    }

    public function verifyOtp(): void
    {
        $this->requireCsrf();
        $email = (string)($_SESSION['verify_email'] ?? '');
        $role = (string)($_SESSION['verify_role'] ?? 'student');
        if ($email === '') {
            $this->error('NO_VERIFY_SESSION', 'Không có phiên xác minh OTP đang hoạt động.', 401);
        }
        $failCount = (int)($_SESSION['otp_fail_count'] ?? 0);
        if ($failCount >= 5) {
            unset($_SESSION['verify_email'], $_SESSION['verify_role'], $_SESSION['otp_fail_count'], $_SESSION['otp_resend_count'], $_SESSION['otp_resend_first_at']);
            $this->error('OTP_SESSION_CANCELLED', 'Phiên xác minh bị hủy do nhập sai quá nhiều lần.', 429);
        }
        $otp = $this->text($this->requestData(), 'otp', $this->text($this->requestData(), 'otp_code'));
        if (!preg_match('/^\d{6}$/', $otp)) {
            $this->validationError('Mã OTP phải gồm 6 chữ số.');
        }
        $model = new User();
        $user = $model->findByEmail($email);
        if (!$user || !hash_equals((string)($user['otp_code'] ?? ''), $otp)) {
            $_SESSION['otp_fail_count'] = $failCount + 1;
            if ($_SESSION['otp_fail_count'] >= 5) {
                unset($_SESSION['verify_email'], $_SESSION['verify_role'], $_SESSION['otp_fail_count'], $_SESSION['otp_resend_count'], $_SESSION['otp_resend_first_at']);
                $this->error('OTP_SESSION_CANCELLED', 'Phiên xác minh bị hủy do nhập sai quá nhiều lần.', 429);
            }
            $this->error('OTP_INVALID', 'Mã OTP không chính xác.', 422);
        }
        if (empty($user['otp_expires_at']) || strtotime($user['otp_expires_at']) < time()) {
            $this->error('OTP_EXPIRED', 'Mã OTP đã hết hạn. Vui lòng gửi lại mã.', 422);
        }
        if (($user['role'] ?? '') !== $role) { $this->forbidden('Phiên xác minh không hợp lệ.'); }
        if ((int)($user['is_locked'] ?? 0) === 1) { $this->error('ACCOUNT_LOCKED', 'Tài khoản đang bị khóa.', 423); }
        $model->verifyOtp((int)$user['id']);
        if ($role === 'student' && User::isStudentEmail($user['email'])) {
            $model->verifyStudent((int)$user['id']);
            $user['is_student_verified'] = 1;
        }
        unset($_SESSION['verify_email'], $_SESSION['verify_role'], $_SESSION['otp_fail_count'], $_SESSION['otp_resend_count'], $_SESSION['otp_resend_first_at']);
        session_regenerate_id(true);
        $this->establishSession($user, $model);
        $this->success([
            'user' => $this->authDto($user),
            'redirectTo' => $role !== 'admin' ? '/products'
                : (($user['role'] ?? '') === 'admin' ? '/admin' : '/admin/residence'),
            'message' => 'Xác minh thành công.',
            'csrfToken' => $this->csrfToken(),
        ]);
    }

    public function resendOtp(): void
    {
        $this->requireCsrf();
        $email = (string)($_SESSION['verify_email'] ?? '');
        $role = (string)($_SESSION['verify_role'] ?? 'student');
        if ($email === '') {
            $this->error('NO_VERIFY_SESSION', 'Không có phiên xác minh OTP đang hoạt động.', 401);
        }
        $count = (int)($_SESSION['otp_resend_count'] ?? 0);
        $firstAt = (int)($_SESSION['otp_resend_first_at'] ?? 0);
        if ($firstAt > 0 && time() - $firstAt >= 600) {
            $count = 0;
            $firstAt = 0;
        }
        if ($count >= 3) {
            $this->error('RATE_LIMITED', 'Đã gửi lại OTP quá nhiều lần.', 429);
        }
        $model = new User();
        $user = $model->findByEmail($email);
        if (!$user) {
            $this->error('NO_VERIFY_SESSION', 'Tài khoản xác minh không còn tồn tại.', 401);
        }
        if (($user['role'] ?? '') !== $role) {
            $this->forbidden('Phiên xác minh không hợp lệ.');
        }
        $otp = sprintf('%06d', random_int(100000, 999999));
        $model->updateOtp((int)$user['id'], $otp, date('Y-m-d H:i:s', time() + 900));
        $_SESSION['otp_resend_first_at'] = $firstAt ?: time();
        $_SESSION['otp_resend_count'] = $count + 1;
        try {
            Mailer::sendOrFail($email, 'Xác minh tài khoản SinhVienMarket', EmailTemplate::otpVerify($user['name'], $otp, 15));
        } catch (\Throwable $e) {
            error_log('API OTP resend failed for user ' . (int)$user['id'] . ': ' . $e->getMessage());
            $this->error('OTP_DELIVERY_FAILED', 'Không thể gửi lại mã xác minh.', 503);
        }
        $this->success(['resendRemaining' => max(0, 3 - ($count + 1)), 'message' => 'Đã gửi lại mã OTP.']);
    }

    public function forgotPasswordQuestion(): void
    {
        $data = $this->requestData();
        $email = filter_var(trim($this->text($data, 'email')), FILTER_SANITIZE_EMAIL);
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $this->validationError('Email không hợp lệ.');
        }
        $user = (new User())->findByEmail($email);
        if (!$user) {
            $this->error('EMAIL_NOT_FOUND', 'Email không tồn tại.', 404);
        }
        $labels = [
            'q1' => 'Tên trường cấp 1 của bạn là gì?',
            'q2' => 'Tên thú cưng đầu tiên của bạn?',
            'q3' => 'Bạn thân thời thơ ấu của bạn tên gì?',
        ];
        $question = $labels[$user['security_question'] ?? ''] ?? null;
        if ($question === null || empty($user['security_answer'])) {
            $this->error('NO_SECURITY_QUESTION', 'Email chưa cài đặt câu hỏi bảo mật.', 404);
        }
        $this->success(['email' => $email, 'question' => $question]);
    }

    public function forgotPasswordAnswer(): void
    {
        $this->requireCsrf();
        $data = $this->requestData();
        $email = filter_var(trim($this->text($data, 'email')), FILTER_SANITIZE_EMAIL);
        $answer = trim($this->text($data, 'securityAnswer', $this->text($data, 'security_answer')));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $answer === '') {
            $this->validationError('Email hoặc câu trả lời bảo mật không hợp lệ.');
        }

        // Bound guessing within a session; do not reveal or return the reset token to the browser.
        $attemptKey = 'reset_answer_' . hash('sha256', strtolower($email));
        $attempt = $_SESSION[$attemptKey] ?? ['count' => 0, 'firstAt' => time()];
        if (time() - (int)$attempt['firstAt'] >= 900) {
            $attempt = ['count' => 0, 'firstAt' => time()];
        }
        if ((int)$attempt['count'] >= 5) {
            $this->error('RATE_LIMITED', 'Quá nhiều lần thử câu trả lời. Vui lòng thử lại sau.', 429);
        }
        // Server-side limits that a new session cannot reset: 5 answers per account and
        // 20 per IP every 15 minutes.
        $limiter = new \App\Models\RateLimiter();
        if (!$limiter->hit('reset_answer_user', strtolower($email), 5, 900)
            || !$limiter->hit('reset_answer_ip', $this->clientIp(), 20, 900)) {
            $this->error('RATE_LIMITED', 'Quá nhiều lần thử câu trả lời. Vui lòng thử lại sau 15 phút.', 429);
        }

        $model = new User();
        $user = $model->findByEmail($email);
        if (!$user) {
            $this->error('EMAIL_NOT_FOUND', 'Email không tồn tại.', 404);
        }
        if (empty($user['security_question']) || empty($user['security_answer'])) {
            $this->error('NO_SECURITY_QUESTION', 'Email chưa cài đặt câu hỏi bảo mật.', 404);
        }
        if (!password_verify(mb_strtolower($answer), (string)$user['security_answer'])) {
            $attempt['count'] = (int)$attempt['count'] + 1;
            $_SESSION[$attemptKey] = $attempt;
            $this->error('SECURITY_ANSWER_INCORRECT', 'Câu trả lời bảo mật không chính xác.', 400);
        }

        unset($_SESSION[$attemptKey]);
        $token = bin2hex(random_bytes(16));
        $model->updateOtp((int)$user['id'], $token, date('Y-m-d H:i:s', time() + 900));
        $appUrl = rtrim((string)($_ENV['APP_URL'] ?? 'http://localhost/sinhvien-market'), '/');
        $resetLink = $appUrl . '/reset-password?token=' . rawurlencode($token) . '&email=' . rawurlencode($email);
        try {
            Mailer::sendOrFail($email, 'Khôi phục mật khẩu SinhVienMarket', EmailTemplate::resetPassword($user['name'], $resetLink));
        } catch (\Throwable $e) {
            error_log('API password reset mail failed for user ' . (int)$user['id'] . ': ' . $e->getMessage());
            $this->error('RESET_EMAIL_FAILED', 'Không thể gửi liên kết đặt lại mật khẩu. Vui lòng thử lại.', 503);
        }
        $this->success(['message' => 'Hãy kiểm tra email để lấy liên kết đổi mật khẩu.']);
    }

    public function resetPassword(): void
    {
        $this->requireCsrf();
        $data = $this->requestData();
        $email = filter_var(trim($this->text($data, 'email')), FILTER_SANITIZE_EMAIL);
        $token = $this->text($data, 'token');
        $password = $this->text($data, 'password');
        $confirm = $this->text($data, 'passwordConfirm', $this->text($data, 'password_confirm'));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $token === ''
            || strlen($password) < 8 || !preg_match('/[A-Z]/', $password) || !preg_match('/[0-9]/', $password)
            || $password !== $confirm) {
            $this->validationError('Thông tin đặt lại mật khẩu không hợp lệ.');
        }
        $model = new User();
        $user = $model->findByEmail($email);
        if (!$user || empty($user['otp_code']) || !hash_equals((string)$user['otp_code'], $token)
            || empty($user['otp_expires_at']) || strtotime($user['otp_expires_at']) < time()) {
            $this->error('RESET_LINK_INVALID', 'Liên kết hết hạn hoặc không hợp lệ.', 400);
        }
        $model->updatePassword((int)$user['id'], $password);
        // Every session opened before the reset is revoked (its token no longer matches).
        $model->setSessionToken((int)$user['id'], bin2hex(random_bytes(16)));
        $this->success(['message' => 'Đổi mật khẩu thành công! Bạn có thể đăng nhập ngay.']);
    }

    public function profileMe(): void
    {
        $sessionUser = $this->requireUser();
        $user = (new User())->findById((int)$sessionUser['id']);
        if (!$user) {
            $this->notFound('Không tìm thấy tài khoản.');
        }
        $bank = (new BankAccount())->findByUserId((int)$user['id']);
        $rank = (new User())->getRankLevel((int)$user['id']);
        $history = [];
        try {
            $history = (new LoginSession())->getByUser((int)$user['id'], 15);
        } catch (\Throwable $e) {}
        $avatar = null;
        if (!empty($user['avatar'])) {
            $blob = (new User())->getAvatarBlob((int)$user['id']);
            if ($blob && !empty($blob['data'])) {
                $avatar = 'data:' . $blob['mime'] . ';base64,' . base64_encode($blob['data']);
            }
        } elseif (!empty($user['avatar_url'])) {
            $avatar = $user['avatar_url'];
        }
        $this->success([
            'id' => (int)$user['id'], 'name' => $user['name'], 'email' => $user['email'],
            'phone' => $user['phone'] ?? '', 'university' => $user['university'] ?? '',
            'studentId' => $user['student_id'] ?? '', 'dormitoryAddress' => $user['dormitory_address'] ?? '',
            'socialContact' => $user['social_contact'] ?? '', 'bio' => $user['bio'] ?? '',
            'availableTime' => $user['available_time'] ?? '', 'avatarDataUrl' => $avatar,
            'createdAt' => $user['created_at'] ?? null, 'emailVerified' => (bool)($user['is_verified'] ?? false),
            'studentVerified' => (bool)($user['is_student_verified'] ?? false), 'coins' => (int)($user['coins'] ?? 0),
            'rankName' => $rank['name'], 'rankIcon' => $rank['icon'], 'rankColor' => $rank['color'],
            'securityQuestion' => $user['security_question'] ?? null,
            'bankAccount' => $bank ? [
                'bankName' => $bank['bank_name'],
                'bankCode' => $bank['bank_code'],
                'accountNo' => $bank['account_no'],
                'accountName' => $bank['account_name'],
            ] : null,
            'loginHistory' => array_map(static fn(array $item): array => [
                'id' => (int)$item['id'], 'loggedAt' => $item['logged_at'],
                'ipAddress' => $item['ip_address'], 'deviceInfo' => $item['device_info'],
                'isCurrent' => false, 'isNewDevice' => (bool)$item['is_new_device'],
            ], $history),
        ]);
    }

    public function publicProfile(): void
    {
        $id = $this->integer($_GET['id'] ?? null, 'id');
        $user = $id > 0 ? (new User())->findById($id) : null;
        if (!$user || ($user['role'] ?? '') !== 'student' || (int)($user['is_locked'] ?? 0) === 1) {
            $this->notFound('Không tìm thấy hồ sơ.');
        }
        $ratings = (new \App\Models\Rating())->getByRatee($id);
        $stats = (new \App\Models\Rating())->getStats($id);
        $avatar = null;
        if (!empty($user['avatar'])) {
            $blob = (new User())->getAvatarBlob($id);
            if ($blob && !empty($blob['data'])) { $avatar = 'data:' . $blob['mime'] . ';base64,' . base64_encode($blob['data']); }
        } else {
            $avatar = $user['avatar_url'] ?? null;
        }
        $activeProducts = array_values(array_filter((new Product())->getByUser($id), static fn(array $p): bool => $p['status'] === 'active'));
        $this->success([
            'id' => (int)$user['id'],
            'name' => (string)$user['name'],
            'avatarDataUrl' => $avatar,
            'studentVerified' => (bool)($user['is_student_verified'] ?? false),
            'createdAt' => $user['created_at'] ?? null,
            'bio' => $user['bio'] ?? '', 'university' => $user['university'] ?? '',
            'dormitoryAddress' => $user['dormitory_address'] ?? '',
            'residence' => \App\Models\ResidentStatus::publicFields($id, (new \App\Models\ResidentStatus())->buildingsFor([$id])),
            'socialContact' => $user['social_contact'] ?? '', 'availableTime' => $user['available_time'] ?? '',
            'averageRating' => $stats['avg'], 'ratingCount' => $stats['count'],
            'reviews' => array_map(static fn(array $r): array => [
                'id' => (int)$r['id'], 'raterName' => $r['rater_name'], 'productTitle' => $r['product_title'],
                'stars' => (int)$r['stars'], 'comment' => $r['comment'], 'createdAt' => $r['created_at'],
            ], $ratings),
            'activeProducts' => array_map(fn(array $p): array => $this->productDto($p, $user), $activeProducts),
        ]);
    }

    public function updateProfile(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $name = trim($this->text($data, 'name'));
        if (mb_strlen($name) < 2 || mb_strlen($name) > 100) {
            $this->validationError('Họ tên phải từ 2 đến 100 ký tự.');
        }
        $phone = trim($this->text($data, 'phone'));
        if ($phone !== '' && !preg_match('/^(0|\+84)[0-9]{8,10}$/', $phone)) {
            $this->validationError('Số điện thoại không hợp lệ.');
        }
        $profile = [];
        $limits = [
            'university' => ['university', 200, 'Tên trường'], 'student_id' => ['studentId', 30, 'Mã số sinh viên'],
            'dormitory_address' => ['dormitoryAddress', 255, 'Địa chỉ KTX'], 'social_contact' => ['socialContact', 255, 'Liên hệ mạng xã hội'],
            'bio' => ['bio', 2000, 'Giới thiệu'], 'available_time' => ['availableTime', 100, 'Thời gian rảnh'],
        ];
        foreach ($limits as $key => [$camel, $max, $label]) {
            $profile[$key] = trim($this->text($data, $camel, $this->text($data, $key)));
            if (mb_strlen($profile[$key]) > $max) {
                $this->validationError("{$label} tối đa {$max} ký tự.");
            }
        }
        try {
            (new User())->updateProfile((int)$user['id'], array_merge($profile, ['name' => $name, 'phone' => $phone]));
        } catch (\PDOException $e) {
            if ($e->getCode() === '23000') {
                $this->error('STUDENT_NUMBER_EXISTS', 'Mã số sinh viên đã được sử dụng.', 409);
            }
            throw $e;
        }
        $_SESSION['user']['name'] = $name;
        $fresh = (new User())->findById((int)$user['id']);
        $this->success($this->ownProfileDto($fresh ?? array_merge($user, ['name' => $name])), 'Cập nhật hồ sơ thành công.');
    }

    public function updatePassword(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $model = new User();
        $fresh = $model->findById((int)$user['id']);
        $old = $this->text($data, 'currentPassword', $this->text($data, 'old_password'));
        $new = $this->text($data, 'newPassword', $this->text($data, 'new_password'));
        $confirm = $this->text($data, 'confirmPassword', $this->text($data, 'confirm_password'));
        if (!$fresh || !password_verify($old, $fresh['password'])) {
            $this->error('INVALID_PASSWORD', 'Mật khẩu hiện tại không chính xác.', 422);
        }
        if (strlen($new) < 8 || !preg_match('/[A-Z]/', $new) || !preg_match('/[0-9]/', $new)) {
            $this->validationError('Mật khẩu mới cần ít nhất 8 ký tự, gồm chữ hoa và chữ số.');
        }
        if ($new !== $confirm) {
            $this->validationError('Mật khẩu xác nhận không khớp.');
        }
        $model->updatePassword((int)$user['id'], $new);
        // Sign out every other session; this one gets the new token and stays signed in.
        $token = bin2hex(random_bytes(16));
        $model->setSessionToken((int)$user['id'], $token);
        $_SESSION['session_token'] = $token;
        $this->success(null, 'Đổi mật khẩu thành công.');
    }

    public function saveBank(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $keys = ['bank_name' => 'bankName', 'bank_code' => 'bankCode', 'account_no' => 'accountNo', 'account_name' => 'accountName'];
        $v = [];
        foreach ($keys as $key => $camel) {
            $v[$key] = trim($this->text($data, $camel, $this->text($data, $key)));
            if ($v[$key] === '') {
                $this->validationError('Vui lòng điền đầy đủ thông tin tài khoản ngân hàng.');
            }
        }
        if (mb_strlen($v['bank_name']) > 100 || mb_strlen($v['account_name']) > 100) {
            $this->validationError('Tên ngân hàng và tên chủ tài khoản tối đa 100 ký tự.');
        }
        if (!preg_match('/^[A-Za-z0-9]{2,20}$/', $v['bank_code'])) {
            $this->validationError('Mã ngân hàng chỉ gồm chữ và số, 2–20 ký tự (ví dụ VCB hoặc mã BIN 970436).');
        }
        if (!preg_match('/^[0-9]{6,30}$/', $v['account_no'])) {
            $this->validationError('Số tài khoản chỉ gồm chữ số, 6–30 ký tự.');
        }
        (new BankAccount())->save((int)$user['id'], $v['bank_name'], strtoupper($v['bank_code']), $v['account_no'], $v['account_name']);
        $this->success(null, 'Đã lưu tài khoản ngân hàng.');
    }

    public function saveSecurityQuestion(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $question = $this->text($data, 'securityQuestion', $this->text($data, 'security_question'));
        $answer = trim($this->text($data, 'securityAnswer', $this->text($data, 'security_answer')));
        if (!in_array($question, ['q1', 'q2', 'q3'], true) || $answer === '') {
            $this->validationError('Câu hỏi và câu trả lời bảo mật không hợp lệ.');
        }
        (new User())->setSecurityQuestion((int)$user['id'], $question, $answer);
        $this->success(null, 'Đã cập nhật câu hỏi bảo mật.');
    }

    public function uploadAvatar(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $file = $_FILES['avatar'] ?? null;
        if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || ($file['size'] ?? 0) > 10 * 1024 * 1024) {
            $this->validationError('Vui lòng chọn ảnh có kích thước tối đa 10 MB.');
        }
        $mime = $this->validImageMime($file['tmp_name']);
        $model = new User();
        $model->saveAvatarImage((int)$user['id'], file_get_contents($file['tmp_name']), $mime);
        $model->changeAvatar((int)$user['id'], 'db');
        $_SESSION['user']['avatar'] = 'db';
        $this->success(['avatarUrl' => $this->avatarUrl((int)$user['id'], ['avatar' => 'db'])], 'Cập nhật ảnh đại diện thành công.');
    }

    public function products(): void
    {
        $user = $this->requireUser();
        // Publish this seller's listings whose AI review window has passed.
        try { \App\Services\ListingModerationQueue::processDue(10, (int)$user['id']); } catch (\Throwable $e) { error_log('Moderation queue: ' . $e->getMessage()); }
        $rows = (new Product())->getByUser((int)$user['id']);
        $holds = [];
        try { $holds = \App\Services\ListingModerationQueue::statusFor(array_column($rows, 'id')); } catch (\Throwable $e) {}
        $this->success(array_map(function (array $p) use ($user, $holds): array {
            $dto = $this->productDto($p, $user);
            $hold = $holds[(int)$p['id']] ?? null;
            $dto['moderation'] = $hold !== null && $hold['status'] === 'holding' && $p['status'] === 'pending' ? $hold : null;
            return $dto;
        }, $rows));
    }

    public function createProduct(): void
    {
        // Up to 3 Gemini calls (photo embedding 15 s, moderation 20 s, search embedding 15 s):
        // a slow AI must leave the listing pending, never end in a PHP timeout (HTTP 500).
        @set_time_limit(60);
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $title = trim($this->text($data, 'title'));
        $description = trim($this->text($data, 'description'));
        $categoryValue = $data['categoryId'] ?? $data['category_id'] ?? null;
        $categoryId = (is_string($categoryValue) || is_int($categoryValue))
            ? filter_var($categoryValue, FILTER_VALIDATE_INT)
            : false;
        $type = $this->text($data, 'type', 'sale');
        $condition = $this->text($data, 'condition', 'used');
        if (mb_strlen($title) < 5 || mb_strlen($title) > 200 || mb_strlen($description) < 10 || mb_strlen($description) > 5000) {
            $this->validationError('Tiêu đề phải từ 5 đến 200 ký tự và mô tả từ 10 đến 5000 ký tự.');
        }
        // Listing text is plain text: HTML tags or javascript: URLs are refused outright (the AI
        // review is not deterministic enough to be the only guard; rendering escapes them anyway).
        if (preg_match('~</?[a-z][a-z0-9-]*(\s[^<>]*)?/?>|<!--|javascript\s*:~i', $title . ' ' . $description)) {
            $this->validationError('Tiêu đề và mô tả không được chứa mã HTML.');
        }
        if (!$categoryId || !(new Category())->findById((int)$categoryId)) {
            $this->validationError('Danh mục không hợp lệ.');
        }
        if (!in_array($type, ['sale', 'exchange', 'auction'], true) || !in_array($condition, ['new', 'like_new', 'used', 'worn'], true)) {
            $this->validationError('Loại hoặc tình trạng sản phẩm không hợp lệ.');
        }
        $price = $type === 'sale' ? $this->money($data['price'] ?? null) : null;
        $start = $floor = $decrease = null;
        $stepValue = $data['stepMinutes'] ?? $data['step_minutes'] ?? 10;
        if (!is_string($stepValue) && !is_int($stepValue)) {
            $this->validationError('Chu kỳ đấu giá không hợp lệ.');
        }
        $step = (int)$stepValue;
        if ($type === 'sale' && !$this->priceInRange($price)) {
            $this->validationError('Giá bán phải là số nguyên từ 1.000đ đến 1.000.000.000đ.');
        }
        if ($type === 'auction') {
            $start = $this->money($data['startPrice'] ?? $data['start_price'] ?? null);
            $floor = $this->money($data['floorPrice'] ?? $data['floor_price'] ?? null);
            $decrease = $this->money($data['decreaseAmount'] ?? $data['decrease_amount'] ?? null);
            if (!$this->priceInRange($start) || !$this->priceInRange($floor) || !$this->priceInRange($decrease)
                || $floor >= $start || $step < 1 || $step > 10080) {
                $this->validationError('Thông số đấu giá không hợp lệ (giá từ 1.000đ đến 1.000.000.000đ, giá sàn nhỏ hơn giá khởi điểm).');
            }
        }
        $image = null;
        $mime = null;
        if (isset($_FILES['image']) && ($_FILES['image']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            $file = $_FILES['image'];
            if (($file['error'] ?? UPLOAD_ERR_OK) !== UPLOAD_ERR_OK || ($file['size'] ?? 0) > 3 * 1024 * 1024) {
                $this->validationError('Ảnh không hợp lệ hoặc vượt quá 3 MB.');
            }
            $mime = $this->validImageMime($file['tmp_name']);
            $image = file_get_contents($file['tmp_name']);
        }

        $products = new Product();
        $productId = $products->create([
            'user_id' => (int)$user['id'], 'category_id' => (int)$categoryId,
            'title' => $title, 'description' => $description, 'image' => $image !== null ? 'db' : null,
            'type' => $type, 'price' => $price, 'condition' => $condition,
        ]);
        if ($image !== null) {
            $products->saveImage($productId, $image, $mime);
        }
        if ($type === 'auction') {
            (new Auction())->createAuction($productId, $start, $floor, $decrease, $step);
        }

        // Image screening from the photo's embedding (duplicate photo, restricted look-alike).
        // The vector is stored now and reused by AI search on approval: no extra API call.
        $screening = null;
        if ($image !== null) {
            try {
                $screening = (new \App\Services\Matching\ListingImageGuard())->screen($productId, (int)$user['id'], $image, (string)$mime);
            } catch (\Throwable $e) {
                error_log('Image screening failed: ' . $e->getMessage());
            }
        }
        try {
            // Text and photo reviewed together in ONE Gemini call.
            $review = AIModerationService::reviewProduct($title, $description, $image, $mime);
        } catch (\Throwable $e) {
            error_log('API product moderation failed: ' . $e->getMessage());
            $review = ['status' => 'suspicious', 'reason' => 'Không thể xác minh tự động; cần Admin duyệt.', 'flags' => []];
        }
        $review = AIModerationService::combine($review, $screening);
        // Deterministic rules (state-banned goods, 18+/violence) back up the AI.
        $policy = \App\Services\LocalContentPolicy::check($title, $description);
        $review = AIModerationService::stricter($review, $policy);
        $products->updateAiReview($productId, $review['status'], $review['reason'] ?? '');
        $status = 'pending';
        $hold = null;
        if ($review['status'] === 'safe' && \App\Services\ListingModerationQueue::enabled()) {
            // Clean on the first pass: wait for the review window (1–3 / 3–5 min) before going live.
            $hold = \App\Services\ListingModerationQueue::hold($productId, (int)$user['id'], $review, $image !== null, $type, $price);
        } elseif ($review['status'] === 'safe') {
            $status = 'active';
            $products->updateStatus($productId, 'active');
            // Auto-approved by AI moderation: embed now so AI search finds it immediately (best effort).
            try { (new \App\Services\Matching\SmartSearchService())->indexProduct($productId); } catch (\Throwable $e) { error_log('Embedding on approval failed: ' . $e->getMessage()); }
            try { NotificationService::notifyProductApproved((int)$user['id'], $user['email'], $user['name'], $productId, $title); } catch (\Throwable $e) {}
        } elseif ($review['status'] === 'violation') {
            $status = 'cancelled';
            $products->updateStatus($productId, 'cancelled');
            try { NotificationService::notifyProductRejected((int)$user['id'], $user['email'], $user['name'], $productId, $title, ($review['reason'] ?? '') !== '' ? (string)$review['reason'] : 'AI phát hiện nội dung vi phạm.'); } catch (\Throwable $e) {}
        }
        $created = null;
        foreach ($products->getByUser((int)$user['id']) as $row) {
            if ((int)$row['id'] === $productId) { $created = $row; break; }
        }
        $created ??= ['id' => $productId, 'user_id' => $user['id'], 'title' => $title, 'description' => $description, 'category_id' => $categoryId, 'type' => $type, 'price' => $price, 'condition' => $condition, 'status' => $status];
        $dto = $this->productDto($created, $user);
        $message = 'Đã tiếp nhận bài đăng.';
        if ($hold !== null) {
            $dto['moderation'] = \App\Services\ListingModerationQueue::statusFor([$productId])[$productId] ?? null;
            $message = 'AI đang kiểm duyệt tin của bạn — dự kiến lên sàn sau '
                . $hold['etaMinutes'][0] . '–' . $hold['etaMinutes'][1] . ' phút.';
        } elseif ($status === 'cancelled') {
            $message = 'Tin bị từ chối: ' . ($review['reason'] ?? 'vi phạm chính sách nội dung.');
        }
        $this->created($dto, $message);
    }

    public function deleteProduct(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $id = $this->integer($_GET['id'] ?? $this->requestData()['id'] ?? null, 'id');
        $productModel = new Product();
        $product = $id > 0 ? $productModel->findById($id) : null;
        if (!$product || (int)$product['user_id'] !== (int)$user['id']) {
            $this->notFound('Không tìm thấy bài đăng của bạn.');
        }
        if ($product['status'] === 'sold') {
            $this->error('LISTING_SOLD', 'Không thể thu hồi sản phẩm đã bán.', 409);
        }
        if ($productModel->hasTransactions($id)) {
            $this->error('LISTING_HAS_TRANSACTION', 'Không thể thu hồi sản phẩm đã có giao dịch.', 409);
        }
        $productModel->updateStatus($id, 'cancelled');
        $this->success(['id' => $id, 'message' => 'Đã thu hồi bài đăng.']);
    }

    public function conversations(): void
    {
        $user = $this->requireUser();
        $rows = (new Conversation())->getByUser((int)$user['id']);
        $buildings = (new \App\Models\ResidentStatus())->buildingsFor([...array_column($rows, 'buyer_id'), ...array_column($rows, 'seller_id')]);
        $this->success(array_map(fn(array $c): array => $this->conversationDto($c, (int)$user['id'], $buildings), $rows));
    }

    public function startConversation(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $productId = $this->integer($data['productId'] ?? $data['product_id'] ?? null, 'productId');
        $product = $productId > 0 ? (new Product())->findById($productId) : null;
        if (!$product || $product['status'] !== 'active') {
            $this->notFound('Không tìm thấy sản phẩm đang hoạt động.');
        }
        if ((int)$product['user_id'] === (int)$user['id']) {
            $this->validationError('Không thể bắt đầu hội thoại với chính mình.');
        }
        $id = (new Conversation())->findOrCreate($productId, (int)$user['id'], (int)$product['user_id']);
        $offer = $this->integer($data['offer_price'] ?? null, 'offer_price');
        if ($offer > 0) {
            (new Message())->sendOffer($id, (int)$user['id'], $offer);
        }
        $conversation = null;
        foreach ((new Conversation())->getByUser((int)$user['id']) as $row) {
            if ((int)$row['id'] === $id) { $conversation = $row; break; }
        }
        $this->created($conversation ? $this->conversationDto($conversation, (int)$user['id']) : ['id' => $id], 'Đã mở hội thoại.');
    }

    public function transactions(): void
    {
        $user = $this->requireUser();
        $rows = (new Transaction())->getByUser((int)$user['id']);
        $stmt = Database::getInstance()->prepare('SELECT transaction_id, stars FROM ratings WHERE rater_id = ?');
        $stmt->execute([(int)$user['id']]);
        $rated = $stmt->fetchAll(\PDO::FETCH_KEY_PAIR);
        $this->success(array_map(fn(array $tx): array => $this->transactionDto($tx, (int)$user['id'])
            + ['myRating' => isset($rated[$tx['id']]) ? (int)$rated[$tx['id']] : null], $rows));
    }

    public function transactionPaymentInfo(): void
    {
        $user = $this->requireUser();
        $id = $this->integer($_GET['id'] ?? null, 'id');
        $transaction = (new Transaction())->findById($id);
        if (!$transaction || (int)$transaction['buyer_id'] !== (int)$user['id']) {
            $this->notFound('Không tìm thấy giao dịch cần thanh toán.');
        }

        $bankAccount = null;
        $qrUrl = null;
        if ($transaction['payment_method'] === 'banking') {
            $bankAccount = (new BankAccount())->findByUserId((int)$transaction['seller_id']);
            if ($bankAccount) {
                $qrUrl = VietQRService::generateQRUrl(
                    (string)$bankAccount['bank_code'],
                    (string)$bankAccount['account_no'],
                    (int)$transaction['amount'],
                    'DH ' . (int)$transaction['id'],
                    (string)$bankAccount['account_name']
                );
            }
        }

        $this->success([
            'id' => (int)$transaction['id'],
            'amount' => (int)$transaction['amount'],
            'paymentMethod' => $transaction['payment_method'],
            'paymentStatus' => $transaction['payment_status'],
            'orderStatus' => $transaction['order_status'],
            'hasPaymentProof' => !empty($transaction['payment_proof']),
            'bankAccount' => $bankAccount ? [
                'bankName' => $bankAccount['bank_name'],
                'bankCode' => $bankAccount['bank_code'],
                'accountNo' => $bankAccount['account_no'],
                'accountName' => $bankAccount['account_name'],
                'qrUrl' => $qrUrl,
            ] : null,
        ]);
    }

    public function startTransactionPayment(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $id = $this->integer($data['id'] ?? null, 'id');
        $transaction = (new Transaction())->findById($id);
        if (!$transaction || (int)$transaction['buyer_id'] !== (int)$user['id']) {
            $this->notFound('Không tìm thấy giao dịch cần thanh toán.');
        }
        if (!in_array($transaction['payment_method'], ['zalopay', 'momo'], true)) {
            $this->validationError('Giao dịch này không sử dụng cổng thanh toán trực tuyến.');
        }
        if ($transaction['payment_status'] === 'paid' || $transaction['order_status'] !== 'pending') {
            $this->error('PAYMENT_NOT_AVAILABLE', 'Giao dịch không còn chờ thanh toán.', 409);
        }

        $result = $transaction['payment_method'] === 'zalopay'
            ? ZaloPayService::createPayment(
                $id,
                (int)$transaction['amount'],
                'Thanh toán SinhVienMarket #' . $id
            )
            : MomoService::createPayment(
                $id,
                (int)$transaction['amount'],
                'SinhVienMarket ĐH #' . $id
            );

        $paymentUrl = $result['payUrl'] ?? '';
        $parts = is_string($paymentUrl) ? parse_url($paymentUrl) : false;
        if (empty($result['success']) || $parts === false
            || strtolower((string)($parts['scheme'] ?? '')) !== 'https'
            || empty($parts['host'])) {
            $this->error(
                'PAYMENT_PROVIDER_ERROR',
                (string)($result['message'] ?? 'Không thể khởi tạo thanh toán. Vui lòng thử lại.'),
                502
            );
        }

        $this->success(['redirectUrl' => $paymentUrl]);
    }

    public function uploadTransactionPaymentProof(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $id = $this->integer($_POST['id'] ?? null, 'id');
        $transaction = (new Transaction())->findById($id);
        if (!$transaction || (int)$transaction['buyer_id'] !== (int)$user['id']) {
            $this->notFound('Không tìm thấy giao dịch cần thanh toán.');
        }
        if ($transaction['payment_method'] !== 'banking'
            || $transaction['payment_status'] !== 'pending'
            || $transaction['order_status'] !== 'pending') {
            $this->error('PAYMENT_NOT_AVAILABLE', 'Giao dịch không còn chờ xác nhận chuyển khoản.', 409);
        }

        $file = $_FILES['proof'] ?? null;
        if (!is_array($file) || !isset($file['error'], $file['tmp_name'], $file['size'])
            || (int)$file['error'] !== UPLOAD_ERR_OK) {
            $this->validationError('Vui lòng chọn ảnh biên lai chuyển khoản hợp lệ.');
        }
        if ((int)$file['size'] < 1 || (int)$file['size'] > 3 * 1024 * 1024
            || !is_uploaded_file((string)$file['tmp_name'])) {
            $this->validationError('Ảnh biên lai phải nhỏ hơn 3 MB.');
        }

        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $mime = $finfo->file((string)$file['tmp_name']);
        $image = @getimagesize((string)$file['tmp_name']);
        $allowedMime = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (!is_string($mime) || !in_array($mime, $allowedMime, true)
            || $image === false || $image['mime'] !== $mime) {
            $this->validationError('Tệp tải lên phải là ảnh JPG, PNG, WEBP hoặc GIF.');
        }

        $bytes = file_get_contents((string)$file['tmp_name']);
        if ($bytes === false) {
            $this->error('UPLOAD_FAILED', 'Không thể đọc ảnh biên lai. Vui lòng thử lại.', 500);
        }
        $transactionModel = new Transaction();
        $transactionModel->saveProofImage($id, $bytes, $mime);
        $transactionModel->updatePaymentProof($id, 'db');
        $this->success(['hasPaymentProof' => true], 'Đã gửi biên lai. Đang chờ người bán xác nhận.');
    }

    public function confirmTransactionBankPayment(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $id = $this->integer($data['id'] ?? null, 'id');
        $db = Database::getInstance();

        try {
            $db->beginTransaction();
            $stmt = $db->prepare('SELECT * FROM transactions WHERE id = ? FOR UPDATE');
            $stmt->execute([$id]);
            $transaction = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$transaction || (int)$transaction['seller_id'] !== (int)$user['id']) {
                $db->rollBack();
                $this->notFound('Không tìm thấy giao dịch cần xác nhận.');
            }
            if ($transaction['payment_method'] !== 'banking'
                || $transaction['payment_status'] !== 'pending'
                || $transaction['order_status'] !== 'pending') {
                $db->rollBack();
                $this->error('PAYMENT_NOT_AVAILABLE', 'Giao dịch không còn chờ xác nhận chuyển khoản.', 409);
            }
            $proofStmt = $db->prepare('SELECT 1 FROM transaction_proofs WHERE transaction_id = ? LIMIT 1');
            $proofStmt->execute([$id]);
            if (!$proofStmt->fetchColumn()) {
                $db->rollBack();
                $this->error('PAYMENT_PROOF_REQUIRED', 'Người mua chưa tải lên biên lai chuyển khoản.', 409);
            }

            $db->prepare(
                'UPDATE transactions
                 SET payment_status = "paid", payment_confirmed_at = NOW(), order_status = "shipping"
                 WHERE id = ?'
            )->execute([$id]);
            $db->prepare('UPDATE products SET status = "sold" WHERE id = ?')->execute([$transaction['product_id']]);
            $db->commit();
        } catch (\Throwable $e) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $e;
        }

        $this->success(['message' => 'Đã xác nhận nhận tiền và chuyển đơn hàng sang trạng thái đang giao.']);
    }

    public function updateTransactionStatus(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $id = $this->integer($data['id'] ?? null, 'id');
        $status = $this->text($data, 'status');
        if (!in_array($status, ['shipping', 'delivered', 'cancelled', 'completed'], true)) {
            $this->validationError('Trạng thái giao dịch không hợp lệ.');
        }
        $db = Database::getInstance();
        try {
            $db->beginTransaction();
            $stmt = $db->prepare('SELECT * FROM transactions WHERE id = ? FOR UPDATE');
            $stmt->execute([$id]);
            $tx = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$tx) {
                $db->rollBack();
                $this->notFound('Không tìm thấy giao dịch.');
            }
            $isBuyer = (int)$tx['buyer_id'] === (int)$user['id'];
            $isSeller = (int)$tx['seller_id'] === (int)$user['id'];
            $current = $tx['order_status'];
            $sellerAllowed = ($status === 'shipping' && $current === 'pending')
                || ($status === 'delivered' && $current === 'shipping')
                || ($status === 'cancelled' && in_array($current, ['pending', 'shipping'], true));
            // BUG-09: the buyer may withdraw an order only while the seller has not confirmed it yet
            // (still 'pending'); once it is shipping the seller has acted and must cancel it themselves.
            $buyerAllowed = $isBuyer && (
                ($status === 'completed' && in_array($current, ['shipping', 'delivered'], true))
                || ($status === 'cancelled' && $current === 'pending')
            );
            if (!(($isSeller && $sellerAllowed) || $buyerAllowed)) {
                $db->rollBack();
                $this->error('INVALID_TRANSITION', 'Không được phép chuyển giao dịch sang trạng thái này.', 409);
            }
            if ($status === 'shipping'
                && $tx['payment_method'] !== 'cod'
                && $tx['payment_status'] !== 'paid') {
                $db->rollBack();
                $this->error('PAYMENT_NOT_CONFIRMED', 'Chỉ có thể giao đơn sau khi đã xác nhận thanh toán.', 409);
            }
            if ($status === 'cancelled'
                && ($tx['payment_status'] === 'paid' || !empty($tx['payment_proof']))) {
                $db->rollBack();
                $this->error('PAYMENT_NOT_AVAILABLE', 'Không thể hủy đơn sau khi đã có biên lai hoặc thanh toán được xác nhận.', 409);
            }
            $db->prepare('UPDATE transactions SET order_status = ? WHERE id = ?')->execute([$status, $id]);
            if ($status === 'cancelled') {
                $db->prepare('UPDATE products SET status = "active" WHERE id = ? AND status = "sold"')->execute([$tx['product_id']]);
            }
            $db->commit();
        } catch (\Throwable $e) {
            if ($db->inTransaction()) { $db->rollBack(); }
            throw $e;
        }
        if ($status === 'cancelled') {
            $otherId = $isBuyer && !$isSeller ? (int)$tx['seller_id'] : (int)$tx['buyer_id'];
            $title = (new Product())->findById((int)$tx['product_id'])['title'] ?? 'sản phẩm';
            try {
                (new Notification())->create($otherId, 'transaction', 'Đơn hàng đã bị hủy',
                    ($isBuyer && !$isSeller ? 'Người mua' : 'Người bán') . ' đã hủy đơn hàng "' . $title . '".', '/transactions');
            } catch (\Throwable $e) {
                error_log('Cancel notification failed for transaction ' . $id . ': ' . $e->getMessage());
            }
        }
        $this->success(['message' => $status === 'cancelled' ? 'Đã hủy đơn hàng.' : 'Đã cập nhật trạng thái giao dịch.']);
    }

    public function checkout(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $kind = $this->text($data, 'type', 'sale');
        $productId = $this->integer($data['productId'] ?? $data['target_id'] ?? null, 'productId');
        if (!array_key_exists('type', $data) && $productId > 0) {
            $candidate = (new Product())->findById($productId);
            if (($candidate['type'] ?? '') === 'exchange') {
                $this->error('EXCHANGE_UNSUPPORTED', 'Giao dịch trao đổi chưa được hỗ trợ; chưa có quy trình chấp nhận và hoàn tất trao đổi.', 422);
            }
            if (($candidate['type'] ?? '') === 'auction') {
                $kind = 'auction';
            }
        }
        if ($kind === 'exchange') {
            $this->error('EXCHANGE_UNSUPPORTED', 'Giao dịch trao đổi chưa được hỗ trợ; chưa có quy trình chấp nhận và hoàn tất trao đổi.', 422);
        }
        if ($kind === 'auction') {
            $auctionId = $this->integer($data['auction_id'] ?? $data['target_id'] ?? null, 'auction_id');
            if ($auctionId === 0 && $productId > 0) {
                $auctionId = (int)((new Auction())->findByProduct($productId)['id'] ?? 0);
            }
            $auctionModel = new Auction();
            $auction = $auctionModel->findById($auctionId);
            if (!$auction || $auction['status'] !== 'active') {
                $this->notFound('Phiên đấu giá không còn hoạt động.');
            }
            $product = (new Product())->findById((int)$auction['product_id']);
            if (!$product || $product['status'] !== 'active' || $product['type'] !== 'auction'
                || (int)$product['user_id'] === (int)$user['id']) {
                $this->error('INVALID_PURCHASE', 'Không thể mua phiên đấu giá này.', 409);
            }
            $txId = $auctionModel->lockAndBuy($auctionId, (int)$user['id']);
            if (!$txId) {
                $this->error('AUCTION_ENDED', 'Phiên đấu giá vừa kết thúc hoặc đã có người mua.', 409);
            }
            $lockedTransaction = (new Transaction())->findById($txId);
            if (!$lockedTransaction) {
                $this->error('TRANSACTION_NOT_FOUND', 'Không thể tải giao dịch vừa tạo.', 500);
            }
            $price = (int)$lockedTransaction['amount'];
            try {
                $seller = (new User())->findById((int)$product['user_id']);
                if ($seller) {
                    NotificationService::notifyItemSold((int)$seller['id'], $seller['email'], $seller['name'], (int)$product['id'], $product['title'], $user['name'], $price);
                }
            } catch (\Throwable $e) {
                error_log('API auction notification failed: ' . $e->getMessage());
            }
            $this->created($this->findTransactionDto($txId, (int)$user['id']), 'Đã chốt mua đấu giá.');
        }
        if ($kind !== 'sale') {
            $this->validationError('Loại giao dịch không hợp lệ.');
        }
        $targetId = $productId;
        $method = $this->text($data, 'paymentMethod', $this->text($data, 'payment_method', 'cod'));
        if (!in_array($method, ['cod', 'banking', 'zalopay', 'momo'], true)) {
            $this->validationError('Phương thức thanh toán không hợp lệ.');
        }
        $db = Database::getInstance();
        try {
            $db->beginTransaction();
            $productModel = new Product();
            $product = $productModel->findByIdForUpdate($targetId);
            if (($product['type'] ?? '') === 'exchange') {
                $db->rollBack();
                $this->error('EXCHANGE_UNSUPPORTED', 'Giao dịch trao đổi chưa được hỗ trợ; chưa có quy trình chấp nhận và hoàn tất trao đổi.', 422);
            }
            if (!$product || $product['status'] !== 'active' || $product['type'] !== 'sale') {
                $db->rollBack();
                $this->error('PRODUCT_UNAVAILABLE', 'Sản phẩm không còn bán hoặc không hỗ trợ mua trực tiếp.', 409);
            }
            if ((int)$product['user_id'] === (int)$user['id']) {
                $db->rollBack();
                $this->validationError('Không thể mua sản phẩm của chính mình.');
            }
            $amount = (int)$product['price'];
            // Giá đã thỏa thuận qua chat (người bán chấp nhận đề nghị) được ưu tiên nếu thấp hơn giá niêm yết.
            $agreed = (new Message())->acceptedOfferPrice($targetId, (int)$user['id']);
            if ($agreed !== null && $agreed < $amount) {
                $amount = $agreed;
            }
            $sellerId = (int)$product['user_id'];
            // Every method reserves the item, MoMo included: otherwise several buyers could open
            // pending MoMo orders for the same listing. An unpaid order is released by cancelling it.
            $productModel->updateStatus($targetId, 'sold');
            $shippingAddress = trim($this->text($data, 'shippingAddress', $this->text($data, 'shipping_address')));
            if (mb_strlen($shippingAddress) < 8) {
                $db->rollBack();
                $this->validationError('Địa chỉ giao hàng phải có ít nhất 8 ký tự.');
            }
            $txId = (new Transaction())->createTransaction((int)$user['id'], $sellerId, $targetId, $amount, $method, $shippingAddress);
            $db->commit();
        } catch (\Throwable $e) {
            if ($db->inTransaction()) { $db->rollBack(); }
            throw $e;
        }
        $this->created($this->findTransactionDto($txId, (int)$user['id']), 'Đã tạo giao dịch.');
    }

    public function notifications(): void
    {
        $user = $this->requireUser();
        $model = new Notification();
        $items = $model->getByUser((int)$user['id'], 100);
        $this->success(array_map(static fn(array $n): array => [
            'id' => (int)$n['id'], 'title' => $n['title'], 'body' => $n['body'] ?? '',
            'type' => $n['type'], 'href' => $n['link'], 'isRead' => (bool)$n['is_read'],
            'createdAt' => $n['created_at'],
        ], $items));
    }

    public function markNotificationRead(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $model = new Notification();
        if (!empty($data['mark_all'])) {
            $model->markAllRead((int)$user['id']);
        } else {
            $id = $this->integer($data['id'] ?? null, 'id');
            if ($id < 1) { $this->validationError('Mã thông báo không hợp lệ.'); }
            $model->markRead($id, (int)$user['id']);
        }
        $this->success(null, 'Đã cập nhật thông báo.');
    }

    public function rewards(): void
    {
        $user = $this->requireUser();
        $model = new User();
        $fresh = $model->findById((int)$user['id']);
        $last = $fresh['last_checkin'] ?? null;
        $streak = (int)($fresh['checkin_streak'] ?? 0);
        if ($last && $last !== date('Y-m-d') && $last !== date('Y-m-d', strtotime('-1 day'))) { $streak = 0; }
        $this->success([
            'balance' => (int)($fresh['coins'] ?? 0), 'checkinStreak' => $streak,
            'checkedInToday' => $last === date('Y-m-d'),
            'nextCheckinReward' => $streak === 6 ? 50 : 10,
        ]);
    }

    public function checkin(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $model = new User();
        if (!$model->canCheckin((int)$user['id'])) {
            $this->error('ALREADY_CHECKED_IN', 'Bạn đã điểm danh hôm nay.', 409);
        }
        $result = $model->doCheckin((int)$user['id']);
        if ($result['bonus'] === 0) { $this->error('ALREADY_CHECKED_IN', 'Bạn đã điểm danh hôm nay.', 409); }
        $coins = $model->getCoins((int)$user['id']);
        $_SESSION['user']['coins'] = $coins;
        $this->success([
            'balance' => $coins, 'checkinStreak' => $result['streak'],
            'checkedInToday' => true, 'nextCheckinReward' => $result['streak'] === 6 ? 50 : 10,
        ], 'Điểm danh thành công.');
    }

    public function bump(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $rewardData = $this->requestData();
        $productId = $this->integer($rewardData['productId'] ?? $rewardData['product_id'] ?? null, 'productId');
        $db = Database::getInstance();
        try {
            $db->beginTransaction();
            $productModel = new Product();
            $product = $productModel->findByIdForUpdate($productId);
            if (!$product || (int)$product['user_id'] !== (int)$user['id']) {
                $db->rollBack();
                $this->notFound('Không tìm thấy bài đăng của bạn.');
            }
            if ($product['status'] !== 'active') {
                $db->rollBack();
                $this->error('LISTING_INACTIVE', 'Chỉ có thể đẩy bài đăng đang hoạt động.', 409);
            }
            if (!empty($product['bumped_at']) && (time() - strtotime($product['bumped_at'])) < self::BUMP_COOLDOWN_HOURS * 3600) {
                $db->rollBack();
                $this->error('BUMP_COOLDOWN', 'Bài đăng đang trong thời gian chờ trước lần đẩy tiếp theo.', 409);
            }
            if (!(new User())->spendCoins((int)$user['id'], self::BUMP_COST)) {
                $db->rollBack();
                $this->error('INSUFFICIENT_COINS', 'Bạn không đủ xu để đẩy tin.', 422);
            }
            $productModel->bump($productId);
            $db->commit();
        } catch (\Throwable $e) {
            if ($db->inTransaction()) { $db->rollBack(); }
            throw $e;
        }
        $coins = (new User())->getCoins((int)$user['id']);
        $_SESSION['user']['coins'] = $coins;
        $fresh = (new User())->findById((int)$user['id']);
        $streak = (int)($fresh['checkin_streak'] ?? 0);
        $this->success([
            'balance' => $coins, 'checkinStreak' => $streak,
            'checkedInToday' => ($fresh['last_checkin'] ?? null) === date('Y-m-d'),
            'nextCheckinReward' => $streak === 6 ? 50 : 10,
        ], 'Đã đẩy bài đăng.');
    }

    public function wishlist(): void
    {
        $user = $this->requireUser();
        $rows = (new Wishlist())->getByUser((int)$user['id']);
        $this->success(array_map(fn(array $w): array => $this->wishlistDto($w), $rows));
    }

    public function toggleWishlist(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $toggleData = $this->requestData();
        $productId = $this->integer($toggleData['productId'] ?? $toggleData['product_id'] ?? null, 'productId');
        $product = $productId > 0 ? (new Product())->findById($productId) : null;
        if (!$product || $product['status'] !== 'active') { $this->notFound('Không tìm thấy sản phẩm đang hoạt động.'); }
        $model = new Wishlist();
        if ($model->exists((int)$user['id'], $productId)) {
            $model->remove((int)$user['id'], $productId);
            $this->success(['action' => 'removed', 'productId' => $productId]);
        }
        $model->add((int)$user['id'], $productId, !empty($product['price']) ? (int)$product['price'] : null);
        $this->success(['action' => 'added', 'productId' => $productId]);
    }

    public function rateTransaction(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $id = $this->integer($data['transactionId'] ?? $data['id'] ?? null, 'transactionId');
        $stars = $this->integer($data['stars'] ?? null, 'stars');
        $comment = trim($this->text($data, 'comment'));
        if ($stars < 1 || $stars > 5) { $this->validationError('Số sao phải từ 1 đến 5.'); }
        if (mb_strlen($comment) > 1000) { $this->validationError('Nhận xét tối đa 1000 ký tự.'); }
        $tx = $id > 0 ? (new Transaction())->findById($id) : null;
        if (!$tx || (int)$tx['buyer_id'] !== (int)$user['id']) {
            $this->notFound('Không tìm thấy giao dịch của bạn.');
        }
        if ($tx['order_status'] !== 'completed') {
            $this->error('NOT_COMPLETED', 'Chỉ đánh giá được sau khi đã xác nhận nhận hàng.', 409);
        }
        $ratings = new Rating();
        if ($ratings->existsForTransaction($id)
            || !$ratings->create($id, (int)$user['id'], (int)$tx['seller_id'], (int)$tx['product_id'], $stars, $comment)) {
            $this->error('ALREADY_RATED', 'Bạn đã đánh giá giao dịch này.', 409);
        }
        (new Notification())->create((int)$tx['seller_id'], 'rating', 'Bạn nhận được đánh giá mới',
            $user['name'] . ' đã đánh giá ' . $stars . ' sao cho "' . ((new Product())->findById((int)$tx['product_id'])['title'] ?? 'sản phẩm') . '".', '/users/' . (int)$tx['seller_id']);
        http_response_code(201);
        $this->created(['transactionId' => $id, 'stars' => $stars], 'Cảm ơn bạn đã đánh giá.');
    }

    public function reportListing(): void
    {
        $user = $this->requireUser();
        $this->requireCsrf();
        $data = $this->requestData();
        $productId = $this->integer($data['productId'] ?? null, 'productId');
        $reason = trim($this->text($data, 'reason'));
        $description = trim($this->text($data, 'description'));
        $allowed = ['Hàng cấm / vi phạm pháp luật', 'Lừa đảo / giả mạo', 'Sai danh mục / thông tin sai',
            'Nội dung phản cảm', 'Spam / đăng trùng', 'Khác'];
        if (!in_array($reason, $allowed, true)) { $this->validationError('Lý do báo cáo không hợp lệ.'); }
        $len = mb_strlen($description);
        if ($len < 10 || $len > 1000) { $this->validationError('Mô tả cần từ 10 đến 1000 ký tự.'); }
        $product = $productId > 0 ? (new Product())->findById($productId) : null;
        if (!$product) { $this->notFound('Không tìm thấy tin đăng.'); }
        if ((int)$product['user_id'] === (int)$user['id']) {
            $this->validationError('Bạn không thể báo cáo tin của chính mình.');
        }
        $db = Database::getInstance();
        $dup = $db->prepare('SELECT id FROM reports WHERE reporter_id = ? AND product_id = ? AND status = "pending" LIMIT 1');
        $dup->execute([(int)$user['id'], $productId]);
        if ($dup->fetchColumn()) {
            $this->error('ALREADY_REPORTED', 'Bạn đã báo cáo tin này, quản trị viên đang xem xét.', 409);
        }
        $reportId = (new Report())->createReport((int)$user['id'], (int)$product['user_id'], $productId, $reason, $description);
        http_response_code(201);
        $this->created(['id' => $reportId], 'Đã gửi báo cáo. Quản trị viên sẽ xem xét sớm.');
    }

    private function requireUser(): array
    {
        $user = $this->requireAuthenticatedUser();
        if (($user['role'] ?? '') !== 'student') {
            $this->forbidden('API này chỉ dành cho tài khoản sinh viên.');
        }
        return $user;
    }

    private function requireAuthenticatedUser(): array
    {
        $session = $this->currentUser();
        if (!$session || empty($session['id'])) { $this->unauthorized(); }
        $model = new User();
        $user = $model->findById((int)$session['id']);
        if (!$user) { $this->unauthorized(); }
        if ((int)($user['is_locked'] ?? 0) === 1) { $this->error('ACCOUNT_LOCKED', 'Tài khoản đang bị khóa.', 423); }
        $dbToken = (string)($user['session_token'] ?? '');
        $sessionToken = (string)($_SESSION['session_token'] ?? '');
        if ($sessionToken !== '' && $dbToken !== '' && !hash_equals($dbToken, $sessionToken)) {
            $this->unauthorized('Phiên đăng nhập đã bị thay thế.');
        }
        if ($sessionToken === '' && $dbToken !== '') {
            // A session without a token cannot take over an account that already has one
            // (e.g. a session left over from before a password reset).
            $this->unauthorized('Phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập lại.');
        }
        if ($sessionToken === '') {
            $sessionToken = bin2hex(random_bytes(16));
            $_SESSION['session_token'] = $sessionToken;
            $model->setSessionToken((int)$user['id'], $sessionToken);
        } elseif ($dbToken === '') {
            $model->setSessionToken((int)$user['id'], $sessionToken);
        }
        return $user;
    }

    private function establishSession(array $user, User $model): void
    {
        $token = bin2hex(random_bytes(16));
        $model->setSessionToken((int)$user['id'], $token);
        $_SESSION['session_token'] = $token;
        $_SESSION['user'] = [
            'id' => (int)$user['id'], 'name' => $user['name'], 'email' => $user['email'],
            'avatar' => $user['avatar'] ?? null, 'avatar_url' => $user['avatar_url'] ?? null,
            'role' => $user['role'], 'is_locked' => 0,
            'is_student_verified' => (int)($user['is_student_verified'] ?? 0),
            'coins' => $model->getCoins((int)$user['id']),
        ];
    }

    private function authDto(array $user): array
    {
        return [
            'id' => (int)$user['id'], 'name' => $user['name'],
            'email' => $user['email'], 'role' => $user['role'],
            'roles' => (new \App\Models\AccessControl())->rolesForUser((int)$user['id']),
            // "Cư dân KTX" / "Ngoài KTX" badge in the header, from the assigned bed.
            'residence' => ($user['role'] ?? '') === 'student'
                ? (new \App\Models\ResidentStatus())->forUser((int)$user['id'])
                : null,
        ];
    }

    private function ownProfileDto(array $user): array
    {
        $bank = (new BankAccount())->findByUserId((int)$user['id']);
        $rank = (new User())->getRankLevel((int)$user['id']);
        $avatar = null;
        if (!empty($user['avatar'])) {
            $blob = (new User())->getAvatarBlob((int)$user['id']);
            if ($blob && !empty($blob['data'])) { $avatar = 'data:' . $blob['mime'] . ';base64,' . base64_encode($blob['data']); }
        } elseif (!empty($user['avatar_url'])) {
            $avatar = $user['avatar_url'];
        }
        return [
            'id' => (int)$user['id'], 'name' => $user['name'], 'email' => $user['email'],
            'phone' => $user['phone'] ?? '', 'university' => $user['university'] ?? '',
            'studentId' => $user['student_id'] ?? '', 'dormitoryAddress' => $user['dormitory_address'] ?? '',
            'socialContact' => $user['social_contact'] ?? '', 'bio' => $user['bio'] ?? '',
            'availableTime' => $user['available_time'] ?? '', 'avatarDataUrl' => $avatar,
            'createdAt' => $user['created_at'] ?? '', 'emailVerified' => (bool)($user['is_verified'] ?? false),
            'studentVerified' => (bool)($user['is_student_verified'] ?? false), 'coins' => (int)($user['coins'] ?? 0),
            'rankName' => $rank['name'], 'rankIcon' => $rank['icon'], 'rankColor' => $rank['color'],
            'securityQuestion' => $user['security_question'] ?? null,
            'bankAccount' => $bank ? [
                'bankName' => $bank['bank_name'], 'bankCode' => $bank['bank_code'],
                'accountNo' => $bank['account_no'], 'accountName' => $bank['account_name'],
            ] : null,
            'loginHistory' => $this->loginHistory((int)$user['id']),
        ];
    }

    private function loginHistory(int $userId): array
    {
        try {
            $history = (new LoginSession())->getByUser($userId, 15);
        } catch (\Throwable $e) {
            return [];
        }
        return array_map(static fn(array $item): array => [
            'id' => (int)$item['id'], 'loggedAt' => $item['logged_at'],
            'ipAddress' => $item['ip_address'], 'deviceInfo' => $item['device_info'],
            'isCurrent' => false, 'isNewDevice' => (bool)$item['is_new_device'],
        ], $history);
    }

    private function avatarUrl(int $id, array $user): ?string
    {
        if (!empty($user['avatar'])) {
            return '/users/avatar?id=' . $id; // relative: served through the Next.js rewrite
        }
        return !empty($user['avatar_url']) ? (string)$user['avatar_url'] : null;
    }

    private function productDto(array $p, ?array $owner = null): array
    {
        $price = isset($p['price']) ? (int)$p['price'] : null;
        if ($price === null && $p['type'] === 'auction' && isset($p['start_price'])) { $price = (int)$p['start_price']; }
        $currentPrice = null;
        $isAtFloor = null;
        if (($p['type'] ?? '') === 'auction' && ($p['auction_status'] ?? '') === 'active' && !empty($p['started_at'])) {
            $auctionPrice = Auction::calculateCurrentPrice($p);
            $currentPrice = $auctionPrice['current_price'];
            $isAtFloor = $auctionPrice['is_at_floor'];
        }
        return [
            'id' => (int)$p['id'], 'title' => $p['title'],
            'categoryId' => (int)$p['category_id'], 'categoryName' => $p['category_name'] ?? '',
            'sellerId' => (int)($p['user_id'] ?? $owner['id'] ?? 0),
            'sellerName' => $p['seller_name'] ?? $owner['name'] ?? '',
            'type' => $p['type'], 'status' => $p['status'], 'price' => $price,
            'condition' => $p['condition'], 'imageUrl' => !empty($p['image']) ? $this->publicUrl('/products/image?id=' . (int)$p['id']) : null,
            'createdAt' => $p['created_at'] ?? date('c'), 'sellerVerified' => (bool)($owner['is_student_verified'] ?? false),
            'currentPrice' => $currentPrice, 'isAtFloor' => $isAtFloor,
            'hasTransactions' => (new Product())->hasTransactions((int)$p['id']),
            'rejectionReason' => $p['ai_review_note'] ?? null, 'description' => $p['description'] ?? '',
        ];
    }

    private function conversationDto(array $c, int $userId, ?array $buildings = null): array
    {
        $isBuyer = (int)$c['buyer_id'] === $userId;
        $otherId = $isBuyer ? (int)$c['seller_id'] : (int)$c['buyer_id'];
        $buildings ??= (new \App\Models\ResidentStatus())->buildingsFor([$otherId]);
        return [
            'id' => (int)$c['id'], 'ownerId' => $userId,
            // The viewer's side of the deal: only the buyer may send price offers.
            'myRole' => $isBuyer ? 'buyer' : 'seller',
            'productId' => (int)$c['product_id'], 'productTitle' => $c['product_title'],
            'otherUserId' => $isBuyer ? (int)$c['seller_id'] : (int)$c['buyer_id'],
            'otherUserName' => $isBuyer ? $c['seller_name'] : $c['buyer_name'],
            'otherUserResident' => isset($buildings[$otherId]),
            'otherUserBuilding' => $buildings[$otherId] ?? null,
            'lastMessage' => $c['last_message'] ?? '',
            'updatedAt' => $c['last_message_at'] ?? $c['created_at'],
            'unreadCount' => (int)$c['unread_count'],
        ];
    }

    private function transactionDto(array $tx, int $userId): array
    {
        return [
            'id' => (int)$tx['id'], 'productId' => (int)$tx['product_id'],
            'productTitle' => $tx['product_title'] ?? '[Sản phẩm đã xóa]',
            'buyerId' => (int)$tx['buyer_id'], 'buyerName' => $tx['buyer_name'] ?? '',
            'sellerId' => (int)$tx['seller_id'], 'sellerName' => $tx['seller_name'] ?? '',
            'type' => ($tx['type'] ?? '') === 'auction' ? 'auction' : 'sale',
            'amount' => (int)$tx['amount'], 'paymentMethod' => $tx['payment_method'],
            'orderStatus' => $tx['order_status'], 'createdAt' => $tx['created_at'],
            'paymentStatus' => $tx['payment_status'] ?? 'pending',
            'hasPaymentProof' => !empty($tx['payment_proof']),
            'role' => (int)$tx['buyer_id'] === $userId ? 'buyer' : 'seller',
            'shippingAddress' => $tx['shipping_address'] ?? '',
        ];
    }

    private function findTransactionDto(int $id, int $userId): array
    {
        foreach ((new Transaction())->getByUser($userId) as $row) {
            if ((int)$row['id'] === $id) { return $this->transactionDto($row, $userId); }
        }
        $this->error('TRANSACTION_NOT_FOUND', 'Không thể tải giao dịch vừa tạo.', 500);
    }

    private function wishlistDto(array $w): array
    {
        $currentPrice = isset($w['current_price']) ? (int)$w['current_price'] : null;
        $isAtFloor = null;
        if (($w['type'] ?? '') === 'auction' && ($w['auction_status'] ?? '') === 'active' && !empty($w['started_at'])) {
            $price = Auction::calculateCurrentPrice($w);
            $currentPrice = $price['current_price'];
            $isAtFloor = $price['is_at_floor'];
        }
        return [
            'id' => (int)$w['product_id'], 'title' => $w['title'],
            'categoryId' => (int)$w['category_id'], 'categoryName' => $w['category_name'],
            'sellerId' => (int)$w['user_id'], 'sellerName' => $w['seller_name'],
            'type' => $w['type'], 'price' => $currentPrice,
            'condition' => $w['condition'], 'status' => $w['status'],
            'hasTransactions' => (new Product())->hasTransactions((int)$w['product_id']), 'rejectionReason' => null,
            'createdAt' => $w['product_created_at'], 'imageUrl' => !empty($w['image']) ? $this->publicUrl('/products/image?id=' . (int)$w['product_id']) : null,
            'sellerVerified' => (bool)$w['seller_verified'], 'currentPrice' => $currentPrice, 'isAtFloor' => $isAtFloor,
            'savedAt' => $w['created_at'],
        ];
    }

    /**
     * Whole VND only: "150000", "150.000" or "150,000" (thousand groups). A decimal such as
     * "12345.67" used to become 1234567 (dots stripped); it is now rejected.
     */
    private function money(mixed $value): ?int
    {
        if (is_int($value)) { return $value; }
        if (is_float($value)) { return floor($value) === $value ? (int)$value : null; }
        if (!is_string($value)) { return null; }
        $text = trim($value);
        if (preg_match('/^[0-9]{1,13}$/', $text)) { return (int)$text; }
        if (preg_match('/^[0-9]{1,3}([.,][0-9]{3})+$/', $text) && strlen($text) <= 17) {
            return (int)str_replace(['.', ','], '', $text);
        }
        return null;
    }

    private const MIN_PRICE = 1000;
    private const MAX_PRICE = 1000000000;

    private function priceInRange(?int $price): bool
    {
        return $price !== null && $price >= self::MIN_PRICE && $price <= self::MAX_PRICE;
    }

    /** The file must decode as the image type it claims (broken or disguised files are rejected). */
    private function validImageMime(string $tmp): string
    {
        $mime = mime_content_type($tmp);
        $allowed = ['image/jpeg' => IMAGETYPE_JPEG, 'image/png' => IMAGETYPE_PNG, 'image/webp' => IMAGETYPE_WEBP, 'image/gif' => IMAGETYPE_GIF];
        if (!isset($allowed[$mime])) {
            $this->validationError('Định dạng ảnh không được hỗ trợ.');
        }
        $info = @getimagesize($tmp);
        if (!$info || ($info[0] ?? 0) < 1 || ($info[1] ?? 0) < 1 || ($info[2] ?? null) !== $allowed[$mime]) {
            $this->validationError('Tệp ảnh bị hỏng hoặc không đúng định dạng.');
        }
        return $mime;
    }

    private function text(array $data, string $key, string $default = ''): string
    {
        $value = $data[$key] ?? $default;
        if (!is_string($value) && !is_int($value) && !is_float($value)) {
            $this->validationError('Trường "' . $key . '" không hợp lệ.');
        }
        return (string)$value;
    }

    private function integer(mixed $value, string $field, int $default = 0): int
    {
        if ($value === null) { return $default; }
        if (!is_string($value) && !is_int($value)) {
            $this->validationError('Trường "' . $field . '" phải là số nguyên.');
        }
        $parsed = filter_var($value, FILTER_VALIDATE_INT);
        if ($parsed === false || $parsed < 0) {
            $this->validationError('Trường "' . $field . '" không hợp lệ.');
        }
        return (int)$parsed;
    }

    /** Image paths stay relative so they go through the Next.js rewrite on every deployment. */
    private function publicUrl(string $path): string
    {
        return $path;
    }

    private function clientIp(): string
    {
        $candidate = $_SERVER['REMOTE_ADDR'] ?? '';
        return filter_var($candidate, FILTER_VALIDATE_IP) ? $candidate : '0.0.0.0';
    }
}
