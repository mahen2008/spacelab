<?php
defined('SMARTLAB') or exit;

class HttpError extends Exception
{
    public $status;
    public function __construct(int $status, string $message)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}
function bad(string $message): HttpError
{
    return new HttpError(400, $message);
}

function config(string $key)
{
    static $cfg = null;
    if ($cfg === null) {
        ob_start();
        $isi = require __DIR__ . '/../config.php';
        ob_end_clean();
        if (!is_array($isi)) {
            throw new HttpError(500, 'Isi config.php rusak. Baris pertama harus <?php dan pengaturannya harus diawali return [');
        }
        $cfg = $isi;
        date_default_timezone_set($cfg['TIMEZONE']);
    }
    return $cfg[$key];
}

$db = null;

function db(): PDO
{
    global $db;
    if ($db === null) {
        $dsn = 'mysql:host=' . config('DB_HOST') . ';port=' . config('DB_PORT') . ';dbname=' . config('DB_NAME') . ';charset=utf8mb4';
        $pdo = new PDO($dsn, config('DB_USER'), config('DB_PASSWORD'), [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $pdo->exec("SET time_zone = '" . date('P') . "'");
        $db = $pdo;
    }
    return $db;
}
function run(string $sql, ...$params): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}
function q(string $sql, ...$params): array
{
    return run($sql, ...$params)->fetchAll();
}
function one(string $sql, ...$params): ?array
{
    $row = run($sql, ...$params)->fetch();
    return $row === false ? null : $row;
}
function transaction(callable $fn)
{
    db()->beginTransaction();
    try {
        $result = $fn();
        db()->commit();
        return $result;
    } catch (Throwable $e) {
        if (db()->inTransaction()) {
            db()->rollBack();
        }
        throw $e;
    }
}

/* Tabel dibuat otomatis saat web pertama kali dibuka. Awalan sl_ agar tidak bentrok dengan tabel versi lama. */
const OPSI_TABEL = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const SKEMA = [
    "CREATE TABLE IF NOT EXISTS sl_users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(40) NOT NULL UNIQUE,
  pass_hash VARCHAR(255) NOT NULL,
  role ENUM('admin','user') NOT NULL DEFAULT 'user',
  name VARCHAR(80) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT '',
  nim VARCHAR(30) NOT NULL DEFAULT '',
  jurusan VARCHAR(80) NOT NULL DEFAULT '',
  phone VARCHAR(20) NOT NULL DEFAULT '',
  email VARCHAR(100) NOT NULL DEFAULT '',
  created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)",
    "CREATE TABLE IF NOT EXISTS sl_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  expires DATETIME NOT NULL,
  INDEX (user_id)
)",
    "CREATE TABLE IF NOT EXISTS sl_login_attempts (
  k CHAR(64) NOT NULL,
  at DATETIME NOT NULL,
  INDEX (k, at)
)",
    "CREATE TABLE IF NOT EXISTS sl_labs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  room VARCHAR(100) NOT NULL,
  capacity INT NOT NULL DEFAULT 0,
  open_min SMALLINT NOT NULL DEFAULT 480,
  close_min SMALLINT NOT NULL DEFAULT 1020,
  max_dur SMALLINT NOT NULL DEFAULT 0,
  days VARCHAR(7) NOT NULL DEFAULT '1234567',
  max_ahead SMALLINT NOT NULL DEFAULT 0,
  checkin_token VARCHAR(16) NOT NULL DEFAULT ''
)",
    "CREATE TABLE IF NOT EXISTS sl_bookings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  lab_id INT NOT NULL,
  user_id INT NULL,
  booked_by VARCHAR(80) NOT NULL,
  date DATE NOT NULL,
  time_from SMALLINT NOT NULL,
  time_to SMALLINT NOT NULL,
  purpose VARCHAR(150) NOT NULL,
  evidence_path VARCHAR(255) NULL,
  approval ENUM('menunggu','disetujui') NOT NULL DEFAULT 'menunggu',
  finished_at DATETIME NULL,
  issue VARCHAR(60) NOT NULL DEFAULT '',
  checkin_at DATETIME NULL,
  approved_at DATETIME NULL,
  noshow TINYINT(1) NOT NULL DEFAULT 0,
  INDEX (lab_id, date)
)",
    "CREATE TABLE IF NOT EXISTS sl_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  lab_id INT NOT NULL,
  user_id INT NULL,
  reported_by VARCHAR(80) NOT NULL,
  item_type VARCHAR(20) NOT NULL,
  item_name VARCHAR(100) NOT NULL,
  severity ENUM('Ringan','Sedang','Berat') NOT NULL,
  description VARCHAR(1000) NOT NULL,
  evidence_path VARCHAR(255) NULL,
  status ENUM('Baru','Diproses','Selesai') NOT NULL DEFAULT 'Baru',
  created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (user_id)
)",
    "CREATE TABLE IF NOT EXISTS sl_lab_maps (
  lab_id INT PRIMARY KEY,
  layout_json LONGTEXT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
)",
    "CREATE TABLE IF NOT EXISTS sl_sync (
  id TINYINT UNSIGNED PRIMARY KEY,
  ver BIGINT UNSIGNED NOT NULL DEFAULT 1,
  schema_ver SMALLINT UNSIGNED NOT NULL DEFAULT 5,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
)",
];
const SCHEMA_VER = 5;
const LAB_AWAL = [
    ['Lab Jaringan', 'Gedung B · Ruang 201', 30],
    ['Lab Multimedia', 'Gedung B · Ruang 202', 30],
    ['Lab Pemrograman', 'Gedung C · Ruang 105', 30],
];

function kolomAda(string $tabel, string $kolom): bool
{
    return (bool)one('SHOW COLUMNS FROM ' . $tabel . " LIKE '" . $kolom . "'");
}

/* Database versi lama: tambah kolom Status, jam dalam menit, dan penanda selesai. Aman dijalankan ulang. */
function migrasi(): void
{
    if (!kolomAda('sl_reports', 'evidence_path')) {
        db()->exec("ALTER TABLE sl_reports ADD evidence_path VARCHAR(255) NULL AFTER description");
    }
    db()->exec("CREATE TABLE IF NOT EXISTS sl_lab_maps (lab_id INT PRIMARY KEY, layout_json LONGTEXT NOT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)" . OPSI_TABEL);
    if (!kolomAda('sl_users', 'status')) {
        db()->exec("ALTER TABLE sl_users ADD status VARCHAR(10) NOT NULL DEFAULT '' AFTER name");
    }
    if (!kolomAda('sl_bookings', 'time_from')) {
        db()->exec('ALTER TABLE sl_bookings ADD time_from SMALLINT NOT NULL DEFAULT 0, ADD time_to SMALLINT NOT NULL DEFAULT 0');
    }
    if (!kolomAda('sl_bookings', 'finished_at')) {
        db()->exec('ALTER TABLE sl_bookings ADD finished_at DATETIME NULL');
    }
    if (!kolomAda('sl_bookings', 'issue')) {
        db()->exec("ALTER TABLE sl_bookings ADD issue VARCHAR(60) NOT NULL DEFAULT ''");
    }
    if (!kolomAda('sl_bookings', 'approval')) {
        db()->exec("ALTER TABLE sl_bookings ADD approval ENUM('menunggu','disetujui') NOT NULL DEFAULT 'disetujui' AFTER purpose");
    }
    if (!kolomAda('sl_labs', 'open_min')) {
        db()->exec("ALTER TABLE sl_labs ADD open_min SMALLINT NOT NULL DEFAULT 480, ADD close_min SMALLINT NOT NULL DEFAULT 1020, ADD max_dur SMALLINT NOT NULL DEFAULT 0, ADD days VARCHAR(7) NOT NULL DEFAULT '1234567', ADD max_ahead SMALLINT NOT NULL DEFAULT 0");
    }
    if (kolomAda('sl_bookings', 'hour_from')) {
        db()->exec('UPDATE sl_bookings SET time_from=hour_from*60, time_to=hour_to*60');
        db()->exec('ALTER TABLE sl_bookings DROP COLUMN hour_from, DROP COLUMN hour_to');
    }
    if (!kolomAda('sl_bookings', 'checkin_at')) {
        db()->exec('ALTER TABLE sl_bookings ADD checkin_at DATETIME NULL, ADD approved_at DATETIME NULL, ADD noshow TINYINT(1) NOT NULL DEFAULT 0');
    }
    if (!kolomAda('sl_labs', 'checkin_token')) {
        db()->exec("ALTER TABLE sl_labs ADD checkin_token VARCHAR(16) NOT NULL DEFAULT ''");
    }
    if (!kolomAda('sl_bookings', 'evidence_path')) {
        db()->exec('ALTER TABLE sl_bookings ADD evidence_path VARCHAR(255) NULL AFTER purpose');
    }
    ensureLabTokens();
    db()->exec("CREATE TABLE IF NOT EXISTS sl_sync (id TINYINT UNSIGNED PRIMARY KEY, ver BIGINT UNSIGNED NOT NULL DEFAULT 1, schema_ver SMALLINT UNSIGNED NOT NULL DEFAULT 2, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)" . OPSI_TABEL);
    run('INSERT INTO sl_sync(id,ver,schema_ver) VALUES(1,1,?) ON DUPLICATE KEY UPDATE schema_ver=VALUES(schema_ver)', SCHEMA_VER);
}

// kode cek-in tiap lab (dipakai pada QR di pintu lab)
function newCheckinToken(): string
{
    return strtoupper(bin2hex(random_bytes(4)));
}
function ensureLabTokens(): void
{
    foreach (q("SELECT id FROM sl_labs WHERE checkin_token=''") as $r) {
        run('UPDATE sl_labs SET checkin_token=? WHERE id=?', newCheckinToken(), $r['id']);
    }
}

function syncVersion(): int
{
    $row = one('SELECT ver FROM sl_sync WHERE id=1');
    return $row ? (int)$row['ver'] : 1;
}

function bumpSync(): void
{
    run('INSERT INTO sl_sync(id,ver,schema_ver) VALUES(1,2,?) ON DUPLICATE KEY UPDATE ver=ver+1', SCHEMA_VER);
}

function ensureSchema(): void
{
    static $checked = false;
    if ($checked) {
        return;
    }
    try {
        $sync = one('SELECT schema_ver FROM sl_sync WHERE id=1');
        if ($sync && (int)$sync['schema_ver'] >= SCHEMA_VER) {
            $checked = true;
            return;
        }
    } catch (Throwable $e) {
        // tabel sl_sync belum ada; lanjutkan ke pembuatan / migrasi
    }
    if (one("SHOW TABLES LIKE 'sl\\_reports'")) {
        // penanda database lama: kolom hour_from masih ada
        migrasi();
        $checked = true;
        return;
    }
    foreach (SKEMA as $sql) {
        db()->exec($sql . OPSI_TABEL);
    }
    run('INSERT IGNORE INTO sl_sync(id,ver,schema_ver) VALUES(1,1,?)', SCHEMA_VER);
    if (!one('SELECT 1 AS x FROM sl_labs LIMIT 1')) {
        foreach (LAB_AWAL as $lab) {
            run('INSERT IGNORE INTO sl_labs(name,room,capacity,checkin_token) VALUES(?,?,?,?)', ...array_merge($lab, [newCheckinToken()]));
        }
    }
    $checked = true;
}
