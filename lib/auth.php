<?php
defined('SMARTLAB') or exit;

const COOKIE = 'smartlab_sid';
const SESSION_HOURS = 12;
const MAX_FAILS = 8;
const FAIL_MINUTES = 10;

// di-SHA256 dulu karena bcrypt hanya membaca 72 byte pertama
function prepass(string $pw): string
{
    return base64_encode(hash('sha256', $pw, true));
}
function hashPassword(string $pw): string
{
    return password_hash(prepass($pw), PASSWORD_BCRYPT);
}
function checkPassword($pw): string
{
    if (!is_string($pw) || mb_strlen($pw) < 8) {
        throw bad('Password minimal 8 karakter.');
    }
    if (mb_strlen($pw) > 200) {
        throw bad('Password terlalu panjang.');
    }
    return $pw;
}

function setSessionCookie(string $value, int $maxAge): void
{
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    setcookie(COOKIE, $value, [
        'expires' => $maxAge > 0 ? time() + $maxAge : 1,
        'path' => '/', 'httponly' => true, 'samesite' => 'Strict', 'secure' => $https,
    ]);
}
function tokenHash(): ?string
{
    $t = $_COOKIE[COOKIE] ?? null;
    return is_string($t) && $t !== '' ? hash('sha256', $t) : null;
}
function startSession(int $userId): void
{
    $token = bin2hex(random_bytes(32));
    run('DELETE FROM sl_sessions WHERE expires < NOW()');
    run('INSERT INTO sl_sessions(token_hash,user_id,expires) VALUES(?,?,DATE_ADD(NOW(), INTERVAL ' . SESSION_HOURS . ' HOUR))', hash('sha256', $token), $userId);
    setSessionCookie($token, SESSION_HOURS * 3600);
}
function userFromRequest(): ?array
{
    $h = tokenHash();
    return $h === null ? null : one('SELECT u.* FROM sl_sessions s JOIN sl_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>NOW()', $h);
}
function publicUser(array $u): array
{
    return [
        'id' => (int)$u['id'], 'username' => $u['username'], 'role' => $u['role'], 'name' => $u['name'], 'status' => $u['status'],
        'nim' => $u['nim'], 'jurusan' => $u['jurusan'], 'phone' => $u['phone'], 'email' => $u['email'], 'created' => $u['created'],
    ];
}

function adminUsername(): string
{
    return strtolower((string)config('ADMIN_USERNAME'));
}
function hasAdmin(): bool
{
    return (bool)one("SELECT 1 AS x FROM sl_users WHERE role='admin' LIMIT 1");
}
// Admin pertama, dari config.php. Tidak ada password bawaan.
function ensureAdmin(): void
{
    $pw = (string)config('ADMIN_PASSWORD');
    if (hasAdmin() || strlen($pw) < 8) {
        return;
    }
    run('DELETE s FROM sl_sessions s JOIN sl_users u ON u.id=s.user_id WHERE u.username=?', adminUsername());
    run(
        "INSERT INTO sl_users(username,pass_hash,role,name) VALUES(?,?,'admin','Admin Lab') ON DUPLICATE KEY UPDATE role='admin', pass_hash=VALUES(pass_hash)",
        adminUsername(), hashPassword($pw)
    );
}

function login(array $b): array
{
    ensureAdmin();
    // masuk memakai nama (username lama tetap diterima sebagai cadangan)
    $rawName = is_string($b['name'] ?? null) ? $b['name'] : (is_string($b['username'] ?? null) ? $b['username'] : '');
    $rawName = trim($rawName);
    $username = strtolower($rawName);
    $password = is_string($b['password'] ?? null) ? $b['password'] : '';
    $key = hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . '|' . $username);

    run('DELETE FROM sl_login_attempts WHERE at < DATE_SUB(NOW(), INTERVAL ' . FAIL_MINUTES . ' MINUTE)');
    if ((int)one('SELECT COUNT(*) AS c FROM sl_login_attempts WHERE k=?', $key)['c'] >= MAX_FAILS) {
        throw new HttpError(429, 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.');
    }
    if ($username === adminUsername() && !hasAdmin()) {
        throw new HttpError(503, 'Akun admin belum dibuat. Isi ADMIN_PASSWORD (minimal 8 karakter) di config.php.');
    }
    $u = null;
    if ($rawName !== '') {
        $u = one('SELECT * FROM sl_users WHERE name=? ORDER BY id LIMIT 1', $rawName)
            ?: one('SELECT * FROM sl_users WHERE username=?', $username);
    }
    $dummy = '$2y$10$usesomesillystringforsalt0000000000000000000000000000';
    $ok = password_verify(prepass($password), $u ? $u['pass_hash'] : $dummy);
    if (!$u || !$ok) {
        run('INSERT INTO sl_login_attempts(k,at) VALUES(?,NOW())', $key);
        throw new HttpError(401, 'Nama atau password salah.');
    }
    run('DELETE FROM sl_login_attempts WHERE k=?', $key);
    startSession((int)$u['id']);
    return ['user' => publicUser($u)];
}

function register(array $b): array
{
    if (!config('ALLOW_REGISTER')) {
        throw new HttpError(403, 'Pendaftaran dinonaktifkan. Hubungi admin lab.');
    }
    ensureAdmin();
    $b['role'] = 'user'; // peran dari pengirim selalu diabaikan
    if (is_string($b['name'] ?? null) && strtolower(trim($b['name'])) === adminUsername()) {
        throw new HttpError(409, 'Nama sudah dipakai.');
    }
    $u = createUser($b, true);
    startSession((int)$u['id']);
    return ['user' => $u];
}

function logout(): array
{
    $h = tokenHash();
    if ($h !== null) {
        run('DELETE FROM sl_sessions WHERE token_hash=?', $h);
    }
    setSessionCookie('', 0);
    return ['ok' => true];
}
