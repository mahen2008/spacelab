<?php
// SmartLab - REST API (PHP). Semua permintaan: api.php?r=/nama-endpoint
define('SMARTLAB', true);
ini_set('display_errors', '0');
ob_start(); // teks nyasar (BOM, baris kosong, peringatan) tidak boleh merusak jawaban JSON

require __DIR__ . '/lib/database.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/aksi.php';
require __DIR__ . '/lib/akun.php';

function kirim(int $status, array $data): void
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
}

// [metode, pola, akses, fungsi($m, $body, $me), status sukses]
// akses: public = tanpa login, login = semua akun, user = khusus user, admin = khusus admin
$routes = [
    ['POST',   '/login',                'public', fn($m, $b, $u) => login($b), 200],
    ['POST',   '/register',             'public', fn($m, $b, $u) => register($b), 201],
    ['POST',   '/logout',               'public', fn($m, $b, $u) => logout(), 200],
    ['GET',    '/me',                   'login',  fn($m, $b, $u) => ['user' => publicUser($u)], 200],
    ['GET',    '/state',                'login',  fn($m, $b, $u) => getState($u), 200],
    ['GET',    '/sync',                 'login',  fn($m, $b, $u) => getSync($u), 200],
    ['POST',   '/profile',              'login',  fn($m, $b, $u) => saveProfile((int)$u['id'], $b, $u['role'] === 'user'), 200],
    ['POST',   '/password',             'login',  fn($m, $b, $u) => changeOwnPassword($b, $u), 200],
    ['POST',   '/bookings',             'user',   fn($m, $b, $u) => addBooking($b, $u), 201],
    ['POST',   '/bookings/checkin',      'user',   fn($m, $b, $u) => checkinByCode($b, $u), 200],
    ['POST',   '/bookings/(\d+)/checkin', 'admin', fn($m, $b, $u) => checkinManual((int)$m[1]), 200],
    ['POST',   '/labs/(\d+)/token',    'admin',  fn($m, $b, $u) => resetLabToken((int)$m[1]), 200],
    ['POST',   '/bookings/(\d+)/approve', 'admin', fn($m, $b, $u) => approveBooking((int)$m[1]), 200],
    ['POST',   '/bookings/(\d+)/finish', 'login', fn($m, $b, $u) => finishBooking((int)$m[1], $u), 200],
    ['POST',   '/bookings/(\d+)/issue',  'admin', fn($m, $b, $u) => setIssue((int)$m[1], $b), 200],
    ['DELETE', '/bookings/(\d+)',       'login',  fn($m, $b, $u) => cancelBooking((int)$m[1], $u), 200],
    ['POST',   '/reports',              'user',   fn($m, $b, $u) => addReport($b, $u), 201],
    ['POST',   '/maps/(\d+)',          'admin',  fn($m, $b, $u) => saveLabMap((int)$m[1], $b), 200],
    ['POST',   '/reports/(\d+)/status', 'admin',  fn($m, $b, $u) => setReportStatus((int)$m[1], $b), 200],
    ['POST',   '/labs',                 'admin',  fn($m, $b, $u) => saveLab(null, $b), 201],
    ['POST',   '/labs/(\d+)',           'admin',  fn($m, $b, $u) => saveLab((int)$m[1], $b), 200],
    ['DELETE', '/labs/(\d+)',           'admin',  fn($m, $b, $u) => deleteLab((int)$m[1]), 200],
    ['POST',   '/users',                'admin',  fn($m, $b, $u) => addUser($b), 201],
    ['POST',   '/users/(\d+)/role',     'admin',  fn($m, $b, $u) => changeRole((int)$m[1], $b, $u), 200],
    ['POST',   '/users/(\d+)/password', 'admin',  fn($m, $b, $u) => resetPassword((int)$m[1], $b), 200],
    ['DELETE', '/users/(\d+)',          'admin',  fn($m, $b, $u) => deleteUser((int)$m[1], $u), 200],
];

try {
    $path = isset($_GET['r']) && is_string($_GET['r']) ? $_GET['r'] : '';
    $method = $_SERVER['REQUEST_METHOD'];
    $isPost = $method === 'POST';
    // InfinityFree hanya mengizinkan GET dan POST, jadi DELETE dikirim sebagai POST + header override
    if ($isPost && ($_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'] ?? '') === 'DELETE') {
        $method = 'DELETE';
    }

    foreach ($routes as [$verb, $pattern, $access, $fn, $ok]) {
        if ($verb !== $method || !preg_match('#^' . $pattern . '$#D', $path, $m)) {
            continue;
        }
        // lapisan anti-CSRF di atas SameSite=Strict: lintas situs tidak bisa mengirim JSON tanpa preflight
        $contentType = (string)($_SERVER['CONTENT_TYPE'] ?? '');
        $isUpload = $isPost && in_array($path, ['/reports', '/bookings'], true) && strpos($contentType, 'multipart/form-data') === 0;
        if ($isPost && strpos($contentType, 'application/json') !== 0 && !$isUpload) {
            throw new HttpError(415, 'Content-Type harus application/json.');
        }
        if ($isUpload) {
            $origin = parse_url($_SERVER['HTTP_ORIGIN'] ?? '', PHP_URL_HOST);
            if ($origin && $origin !== parse_url('http://' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST)) throw new HttpError(403, 'Permintaan lintas situs ditolak.');
        }
        ensureSchema();
        $user = null;
        if ($access !== 'public') {
            $user = userFromRequest();
            if (!$user) {
                throw new HttpError(401, 'Silakan login terlebih dahulu.');
            }
            if ($access !== 'login' && $user['role'] !== $access) {
                throw new HttpError(403, $access === 'admin' ? 'Hanya admin yang boleh melakukan ini.' : 'Fitur ini untuk akun user.');
            }
        }
        $body = [];
        if ($isUpload) {
            $body = $_POST;
        } elseif ($isPost) {
            $raw = (string)file_get_contents('php://input', false, null, 0, 100001);
            if (strlen($raw) > 100000) {
                throw new HttpError(413, 'Data terlalu besar.');
            }
            if ($raw !== '') {
                $body = json_decode($raw, true);
                if (json_last_error() !== JSON_ERROR_NONE) {
                    throw new HttpError(400, 'Format JSON tidak valid.');
                }
                if (!is_array($body)) {
                    $body = [];
                }
            }
        }
        kirim($ok, $fn($m, $body, $user));
        exit;
    }
    kirim(404, ['error' => 'Endpoint tidak ditemukan.']);
} catch (HttpError $e) {
    kirim($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('SmartLab: ' . $e);
    $msg = $e instanceof PDOException && $db === null
        ? 'Tidak bisa terhubung ke database. Periksa isi config.php.'
        : 'Terjadi kesalahan pada server.';
    kirim(500, ['error' => $msg]);
}
