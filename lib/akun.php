<?php
// Akun dan profil
defined('SMARTLAB') or exit;

const ROLES = ['admin', 'user'];
const STATUS_AKUN = ['Dosen', 'Mahasiswa'];

function str($v, string $name, int $max, bool $required = true): string
{
    $s = is_string($v) ? trim($v) : '';
    if ($required && $s === '') {
        throw bad($name . ' wajib diisi.');
    }
    if (mb_strlen($s) > $max) {
        throw bad($name . ' maksimal ' . $max . ' karakter.');
    }
    return $s;
}

function profil(array $b, bool $lengkap): array
{
    $status = is_string($b['status'] ?? null) ? trim($b['status']) : '';
    if ($status === '' && $lengkap) {
        throw bad('Status (Dosen / Mahasiswa) wajib dipilih.');
    }
    if ($status !== '' && !in_array($status, STATUS_AKUN, true)) {
        throw bad('Status harus Dosen atau Mahasiswa.');
    }
    $p = [
        'name' => str($b['name'] ?? null, 'Nama', 80),
        'status' => $status,
        'nim' => str($b['nim'] ?? null, 'NIM / NIP', 30, $lengkap),
        'jurusan' => str($b['jurusan'] ?? null, 'Jurusan / kelas', 80, false),
        'phone' => str($b['phone'] ?? null, 'No. HP', 20, false),
        'email' => str($b['email'] ?? null, 'Email', 100, false),
    ];
    if ($p['phone'] !== '' && !preg_match('/^[0-9+ ()-]{6,20}$/D', $p['phone'])) {
        throw bad('No. HP hanya boleh berisi angka, spasi, +, -, dan kurung.');
    }
    if ($p['email'] !== '' && !filter_var($p['email'], FILTER_VALIDATE_EMAIL)) {
        throw bad('Format email tidak valid.');
    }
    return $p;
}

function findUser(int $id): array
{
    $u = one('SELECT * FROM sl_users WHERE id=?', $id);
    if (!$u) {
        throw new HttpError(404, 'Akun tidak ditemukan.');
    }
    return $u;
}

// nama dipakai untuk masuk, jadi tidak boleh kembar
function assertNameFree(string $name, int $exceptId = 0): void
{
    if (one('SELECT id FROM sl_users WHERE name=? AND id<>? LIMIT 1', $name, $exceptId)) {
        throw new HttpError(409, 'Nama sudah dipakai akun lain. Tambahkan nama belakang atau inisial.');
    }
}
// username internal dibuat otomatis dari nama
function makeUsername(string $name): string
{
    $t = function_exists('iconv') ? @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $name) : $name;
    $base = strtolower(trim(preg_replace('/[^a-z0-9]+/i', '.', (string)$t), '.'));
    if (strlen($base) < 3) {
        $base = 'user';
    }
    $base = substr($base, 0, 30);
    $cand = $base;
    for ($i = 0; $i < 50 && one('SELECT id FROM sl_users WHERE username=?', $cand); $i++) {
        $cand = $base . '.' . random_int(100, 99999);
    }
    return $cand;
}

// pendaftaran sendiri wajib profil lengkap; akun buatan admin cukup nama
function createUser(array $b, bool $lengkap): array
{
    $role = $b['role'] ?? null;
    if (!in_array($role, ROLES, true)) {
        throw bad('Peran tidak valid.');
    }
    $p = profil($b, $lengkap);
    assertNameFree($p['name']);
    $username = makeUsername($p['name']);
    $hash = hashPassword(checkPassword($b['password'] ?? null));
    try {
        run('INSERT INTO sl_users(username,pass_hash,role,name,status,nim,jurusan,phone,email) VALUES(?,?,?,?,?,?,?,?,?)', $username, $hash, $role, ...array_values($p));
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            throw new HttpError(409, 'Nama sudah dipakai.');
        }
        throw $e;
    }
    $newUser = publicUser(findUser((int)db()->lastInsertId()));
    bumpSync();
    return $newUser;
}

// admin boleh membuat akun tanpa data profil; user melengkapinya sendiri
function addUser(array $b): array
{
    return ['user' => createUser($b, false)];
}

function saveProfile(int $id, array $b, bool $lengkap): array
{
    $p = profil($b, $lengkap);
    assertNameFree($p['name'], $id);
    run('UPDATE sl_users SET name=?, status=?, nim=?, jurusan=?, phone=?, email=? WHERE id=?', ...array_merge(array_values($p), [$id]));
    bumpSync();
    return ['user' => publicUser(findUser($id))];
}

function changeOwnPassword(array $b, array $me): array
{
    $old = is_string($b['old'] ?? null) ? $b['old'] : '';
    if (!password_verify(prepass($old), $me['pass_hash'])) {
        throw bad('Password lama salah.');
    }
    run('UPDATE sl_users SET pass_hash=? WHERE id=?', hashPassword(checkPassword($b['password'] ?? null)), $me['id']);
    run('DELETE FROM sl_sessions WHERE user_id=? AND token_hash<>?', $me['id'], tokenHash());
    return ['ok' => true];
}

function resetPassword(int $id, array $b): array
{
    $hash = hashPassword(checkPassword($b['password'] ?? null));
    findUser($id);
    run('UPDATE sl_users SET pass_hash=? WHERE id=?', $hash, $id);
    run('DELETE FROM sl_sessions WHERE user_id=?', $id);
    return ['ok' => true];
}

// mengunci semua baris admin agar admin terakhir tidak bisa hilang
function guardLastAdmin(array $u): void
{
    if ($u['role'] === 'admin' && count(q("SELECT id FROM sl_users WHERE role='admin' FOR UPDATE")) <= 1) {
        throw bad('Admin terakhir tidak bisa dihapus atau diturunkan.');
    }
}

function changeRole(int $id, array $b, array $me): array
{
    if ($id === (int)$me['id']) {
        throw bad('Anda tidak bisa mengubah peran akun sendiri.');
    }
    $role = $b['role'] ?? null;
    if (!in_array($role, ROLES, true)) {
        throw bad('Peran tidak valid.');
    }
    return transaction(function () use ($id, $role) {
        $u = findUser($id);
        if ($role !== 'admin') {
            guardLastAdmin($u);
        }
        run('UPDATE sl_users SET role=? WHERE id=?', $role, $id);
        bumpSync();
        return ['ok' => true];
    });
}

// booking yang akan datang dibatalkan; riwayat dan laporan tetap ada dengan nama pemiliknya
function deleteUser(int $id, array $me): array
{
    if ($id === (int)$me['id']) {
        throw bad('Anda tidak bisa menghapus akun yang sedang dipakai.');
    }
    $files = [];
    $hasil = transaction(function () use ($id, &$files) {
        guardLastAdmin(findUser($id));
        $files = q('SELECT evidence_path FROM sl_bookings WHERE user_id=? AND date>=?', $id, date('Y-m-d'));
        run('DELETE FROM sl_bookings WHERE user_id=? AND date>=?', $id, date('Y-m-d'));
        run('UPDATE sl_bookings SET user_id=NULL WHERE user_id=?', $id);
        run('UPDATE sl_reports SET user_id=NULL WHERE user_id=?', $id);
        run('DELETE FROM sl_sessions WHERE user_id=?', $id);
        run('DELETE FROM sl_users WHERE id=?', $id);
        bumpSync();
        return ['ok' => true];
    });
    hapusBukti($files);
    return $hasil;
}
