<?php
// Booking, laporan kerusakan, ruang lab
defined('SMARTLAB') or exit;

const JENIS_ALAT = ['Komputer', 'Proyektor', 'Jaringan', 'Printer', 'Lainnya'];
const TINGKAT = ['Ringan', 'Sedang', 'Berat'];
const STATUS_LAPORAN = ['Baru', 'Diproses', 'Selesai'];
// pilihan pada tombol Kendala di halaman admin; ubah di sini bila perlu
const KENDALA = ['Listrik padam', 'Internet bermasalah', 'Komputer / alat rusak', 'Lab sedang dibersihkan', 'Lab sedang diperbaiki', 'Dipakai acara kampus'];
// batas cek-in: booking disetujui yang tidak di-cek-in dalam sekian menit sejak jam mulai dibatalkan otomatis
const GRACE_MIN = 15;
const HARI = [1 => 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

function toInt($v): ?int
{
    return is_numeric($v) && (float)$v == (int)$v ? (int)$v : null;
}
function isDate($s): bool
{
    return is_string($s) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $s, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}
function lockLab($id): int
{
    $id = toInt($id);
    if ($id === null || !one('SELECT id FROM sl_labs WHERE id=? FOR UPDATE', $id)) {
        throw bad('Ruang lab tidak valid.');
    }
    return $id;
}

// "09:30" -> 570 (menit sejak tengah malam); null bila format salah
function menit($v): ?int
{
    return is_string($v) && preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/D', $v, $m) ? (int)$m[1] * 60 + (int)$m[2] : null;
}
function menitSekarang(): int
{
    return (int)date('G') * 60 + (int)date('i');
}
// menunggu = belum disetujui admin, akan = disetujui & belum mulai, berjalan = sedang dipakai, selesai = sudah ditandai selesai atau waktunya habis
function statusBooking(string $date, int $from, int $to, ?string $finished, string $approval = 'disetujui'): string
{
    $today = date('Y-m-d');
    if ($finished !== null || $date < $today) {
        return 'selesai';
    }
    $now = menitSekarang();
    if ($date === $today && $now >= $to) {
        return 'selesai';
    }
    if ($approval !== 'disetujui') {
        return 'menunggu';
    }
    if ($date > $today) {
        return 'akan';
    }
    return $now >= $from ? 'berjalan' : 'akan';
}
function angka(array $rows, array $keys): array
{
    foreach ($rows as &$r) {
        foreach ($keys as $k) {
            $r[$k] = $r[$k] === null ? null : (int)$r[$k];
        }
    }
    return $rows;
}

/* Admin melihat semuanya. User hanya melihat miliknya, plus jam terisi tanpa nama pemesan. */
function getState(array $me): array
{
    sweepNoShow();
    $admin = $me['role'] === 'admin';
    $mine = $admin ? '' : ' WHERE x.user_id=?';
    $args = $admin ? [] : [$me['id']];
    $state = [
        'ver' => syncVersion(),
        'me' => publicUser($me),
        'labs' => angka(q('SELECT id, name, room, capacity, open_min AS `open`, close_min AS `close`, max_dur AS maxDur, days, max_ahead AS maxAhead' . ($admin ? ', checkin_token AS token' : '') . ' FROM sl_labs ORDER BY name'), ['id', 'capacity', 'open', 'close', 'maxDur', 'maxAhead']),
        'bookings' => angka(q("SELECT x.id, x.lab_id AS lab, x.user_id AS uid, COALESCE(u.name, x.booked_by) AS `by`, u.status AS ustatus, x.date, x.time_from AS `from`, x.time_to AS `to`, x.purpose, x.evidence_path AS evidence, x.approval, x.issue, x.finished_at AS fin, x.checkin_at AS cin, x.noshow FROM sl_bookings x LEFT JOIN sl_users u ON u.id=x.user_id$mine ORDER BY x.date, x.time_from", ...$args), ['id', 'lab', 'uid', 'from', 'to']),
        'reports' => angka(q("SELECT x.id, x.lab_id AS lab, x.user_id AS uid, COALESCE(u.name, x.reported_by) AS `by`, u.status AS ustatus, x.item_type AS type, x.item_name AS item, x.severity AS sev, x.description AS `desc`, x.evidence_path AS evidence, x.status, x.created FROM sl_reports x LEFT JOIN sl_users u ON u.id=x.user_id$mine ORDER BY x.id DESC", ...$args), ['id', 'lab', 'uid']),
        'maps' => q('SELECT lab_id AS lab, layout_json AS layout, updated_at FROM sl_lab_maps'),
        // alat yang sedang dilaporkan rusak (tanpa nama pelapor) agar terlihat merah di denah semua orang
        'broken' => angka(q("SELECT lab_id AS lab, item_name AS item, severity AS sev FROM sl_reports WHERE status<>'Selesai'"), ['lab']),
        'kendala' => KENDALA,
        'now' => ['date' => date('Y-m-d'), 'min' => menitSekarang(), 'sec' => (int)date('s'), 'ts' => time()],
    ];
    foreach ($state['bookings'] as &$bk) {
        $bk['approval'] = ($bk['approval'] ?? 'disetujui') === 'menunggu' ? 'menunggu' : 'disetujui';
        $bk['st'] = statusBooking($bk['date'], $bk['from'], $bk['to'], $bk['fin'], $bk['approval']);
        $bk['fin'] = $bk['fin'] === null ? null : substr($bk['fin'], 11, 5);
        $bk['cin'] = $bk['cin'] === null ? null : substr($bk['cin'], 11, 5);
        $bk['noshow'] = (int)$bk['noshow'] === 1;
    }
    unset($bk);
    if ($admin) {
        $state['users'] = array_map('publicUser', q('SELECT * FROM sl_users ORDER BY role, name'));
    } else {
        // jadwal mingguan untuk user: termasuk nama pemesan dan keperluan
        $state['jadwal'] = angka(q('SELECT x.id, x.lab_id AS lab, x.date, x.time_from AS `from`, x.time_to AS `to`, x.approval, COALESCE(u.name, x.booked_by) AS `by`, x.purpose FROM sl_bookings x LEFT JOIN sl_users u ON u.id=x.user_id WHERE x.date>=? AND x.noshow=0 AND x.finished_at IS NULL ORDER BY x.date, x.time_from', date('Y-m-d', strtotime('-90 days'))), ['id', 'lab', 'from', 'to']);
        $state['slots'] = angka(q('SELECT lab_id AS lab, date, time_from AS `from`, time_to AS `to` FROM sl_bookings WHERE date>=? AND finished_at IS NULL', date('Y-m-d')), ['lab', 'from', 'to']);
    }
    return $state;
}

function hasTimeTransition(array $me, string $prevDate, int $prevMin, string $curDate, int $curMin): bool
{
    if ($prevDate === '' || $prevMin < 0) {
        return false;
    }
    if ($prevDate !== $curDate) {
        return true;
    }
    if ($curMin <= $prevMin) {
        return false;
    }
    $sql = 'SELECT 1 AS x FROM sl_bookings WHERE date=? AND finished_at IS NULL AND ((time_from>? AND time_from<=?) OR (time_to>? AND time_to<=?) OR (time_from+' . GRACE_MIN . '>? AND time_from+' . GRACE_MIN . '<=?))';
    $params = [$curDate, $prevMin, $curMin, $prevMin, $curMin, $prevMin, $curMin];
    if ($me['role'] !== 'admin') {
        $sql .= ' AND user_id=?';
        $params[] = (int)$me['id'];
    }
    $sql .= ' LIMIT 1';
    return (bool)one($sql, ...$params);
}

function getSync(array $me): array
{
    sweepNoShow();
    $ver = syncVersion();
    $curDate = date('Y-m-d');
    $curMin = menitSekarang();
    $clientVer = isset($_GET['v']) && is_numeric($_GET['v']) ? (int)$_GET['v'] : 0;
    $prevDate = isset($_GET['d']) && isDate($_GET['d']) ? $_GET['d'] : '';
    $prevMin = isset($_GET['m']) && is_numeric($_GET['m']) ? (int)$_GET['m'] : -1;

    if ($clientVer === $ver && !hasTimeTransition($me, $prevDate, $prevMin, $curDate, $curMin)) {
        return [
            'changed' => false,
            'ver' => $ver,
            'now' => ['date' => $curDate, 'min' => $curMin, 'sec' => (int)date('s'), 'ts' => time()],
        ];
    }

    return [
        'changed' => true,
        'ver' => $ver,
        'state' => getState($me),
    ];
}

function jamTeks(int $m): string
{
    return sprintf('%02d:%02d', intdiv($m, 60), $m % 60);
}
// aturan booking tiap ruang, diatur admin di menu Ruang Lab
function cekAturan(int $lab, string $date, int $from, int $to): void
{
    $r = one('SELECT open_min, close_min, max_dur, days, max_ahead FROM sl_labs WHERE id=?', $lab);
    $hari = (int)date('N', strtotime($date));
    if (strpos($r['days'], (string)$hari) === false) {
        throw bad('Ruang lab tidak bisa dibooking pada hari ' . HARI[$hari] . '.');
    }
    if ((int)$r['max_ahead'] > 0 && $date > date('Y-m-d', strtotime('+' . (int)$r['max_ahead'] . ' days'))) {
        throw bad('Booking paling jauh ' . (int)$r['max_ahead'] . ' hari ke depan.');
    }
    if ($from < (int)$r['open_min'] || $to > (int)$r['close_min']) {
        throw bad('Jam booking harus antara ' . jamTeks((int)$r['open_min']) . ' dan ' . jamTeks((int)$r['close_min']) . '.');
    }
    if ((int)$r['max_dur'] > 0 && $to - $from > (int)$r['max_dur']) {
        throw bad('Lama booking maksimal ' . ((int)$r['max_dur'] / 60) . ' jam.');
    }
}

function addBooking(array $b, array $me): array
{
    $date = $b['date'] ?? null;
    if (!isDate($date) || $date < date('Y-m-d')) {
        throw bad('Tanggal booking tidak valid atau sudah lewat.');
    }
    $from = menit($b['from'] ?? null);
    $to = menit($b['to'] ?? null);
    if ($from === null || $to === null) {
        throw bad('Isi jam mulai dan jam selesai dengan benar.');
    }
    if ($from >= $to) {
        throw bad('Jam selesai harus setelah jam mulai.');
    }
    if ($date === date('Y-m-d') && $to <= menitSekarang()) {
        throw bad('Jam yang dipilih sudah lewat.');
    }
    $purpose = str($b['purpose'] ?? null, 'Keperluan', 150);
    return transaction(function () use ($b, $me, $date, $from, $to, $purpose) {
        $lab = lockLab($b['lab'] ?? null);
        cekAturan($lab, $date, $from, $to);
        if (one('SELECT 1 AS x FROM sl_bookings WHERE lab_id=? AND date=? AND finished_at IS NULL AND time_from<? AND time_to>? LIMIT 1', $lab, $date, $to, $from)) {
            throw new HttpError(409, 'Jam yang dipilih sudah dipesan.');
        }
        $evidence = simpanBukti();
        if ($evidence === null) {
            throw bad('Upload bukti Keperluan terlebih dahulu.');
        }
        try {
            run("INSERT INTO sl_bookings(lab_id,user_id,booked_by,date,time_from,time_to,purpose,evidence_path,approval) VALUES(?,?,?,?,?,?,?,?,'menunggu')", $lab, $me['id'], $me['name'], $date, $from, $to, $purpose, $evidence);
        } catch (Throwable $e) {
            hapusBukti([['evidence_path' => $evidence]]);
            throw $e;
        }
        $newId = (int)db()->lastInsertId();
        bumpSync();
        return ['id' => $newId];
    });
}

function cancelBooking(int $id, array $me): array
{
    $bk = one('SELECT user_id, evidence_path, checkin_at, finished_at FROM sl_bookings WHERE id=?', $id);
    if (!$bk) {
        throw new HttpError(404, 'Booking tidak ditemukan.');
    }
    if ($me['role'] !== 'admin' && (int)$bk['user_id'] !== (int)$me['id']) {
        throw new HttpError(403, 'Anda hanya bisa membatalkan booking milik sendiri.');
    }
    if ($bk['checkin_at'] !== null && $bk['finished_at'] === null) {
        throw bad('Booking yang sudah cek-in tidak bisa dibatalkan. Tandai selesai bila sudah tidak dipakai.');
    }
    run('DELETE FROM sl_bookings WHERE id=?', $id);
    hapusBukti([$bk]);
    bumpSync();
    return ['ok' => true];
}

// $kendala kosong = hapus kendala
function setIssue(int $id, array $b): array
{
    $kendala = $b['issue'] ?? null;
    if ($kendala !== '' && !in_array($kendala, KENDALA, true)) {
        throw bad('Pilihan kendala tidak valid.');
    }
    if (!one('SELECT 1 AS x FROM sl_bookings WHERE id=?', $id)) {
        throw new HttpError(404, 'Booking tidak ditemukan.');
    }
    run('UPDATE sl_bookings SET issue=? WHERE id=?', $kendala, $id);
    bumpSync();
    return ['ok' => true];
}

function approveBooking(int $id): array
{
    $bk = one('SELECT date, time_from, time_to, finished_at, approval FROM sl_bookings WHERE id=?', $id);
    if (!$bk) {
        throw new HttpError(404, 'Booking tidak ditemukan.');
    }
    $st = statusBooking($bk['date'], (int)$bk['time_from'], (int)$bk['time_to'], $bk['finished_at'], $bk['approval'] ?? 'disetujui');
    if ($st === 'selesai') {
        throw bad('Booking ini sudah selesai.');
    }
    if (($bk['approval'] ?? 'disetujui') === 'disetujui') {
        throw bad('Booking ini sudah disetujui.');
    }
    run("UPDATE sl_bookings SET approval='disetujui', approved_at=NOW() WHERE id=?", $id);
    bumpSync();
    return ['ok' => true];
}

// Pemesan menandai bahwa lab sudah tidak dipakai; sisa jamnya kembali kosong untuk orang lain
function finishBooking(int $id, array $me): array
{
    $bk = one('SELECT user_id, date, time_from, time_to, finished_at, approval FROM sl_bookings WHERE id=?', $id);
    if (!$bk) {
        throw new HttpError(404, 'Booking tidak ditemukan.');
    }
    if ($me['role'] === 'admin' || (int)$bk['user_id'] !== (int)$me['id']) {
        throw new HttpError(403, 'Hanya pemesan yang bisa menyelesaikan booking.');
    }
    $st = statusBooking($bk['date'], (int)$bk['time_from'], (int)$bk['time_to'], $bk['finished_at'], $bk['approval'] ?? 'disetujui');
    if ($st === 'menunggu') {
        throw bad('Booking ini belum disetujui admin. Gunakan Batalkan bila tidak jadi dipakai.');
    }
    if ($st === 'akan') {
        throw bad('Booking ini belum dimulai. Gunakan Batalkan bila tidak jadi dipakai.');
    }
    if ($st === 'selesai') {
        throw bad('Booking ini sudah selesai.');
    }
    run('UPDATE sl_bookings SET finished_at=NOW() WHERE id=? AND finished_at IS NULL', $id);
    bumpSync();
    return ['ok' => true];
}

// booking disetujui yang tidak di-cek-in dalam GRACE_MIN menit dari jam mulai dibatalkan otomatis (slot kembali kosong)
function sweepNoShow(): void
{
    $now = menitSekarang();
    $rows = q("SELECT id, time_from, approved_at FROM sl_bookings WHERE date=? AND approval='disetujui' AND finished_at IS NULL AND checkin_at IS NULL AND time_from+? <= ?", date('Y-m-d'), GRACE_MIN, $now);
    $n = 0;
    foreach ($rows as $r) {
        $base = (int)$r['time_from'];
        // disetujui setelah jam mulai: masa tunggu dihitung sejak disetujui
        if ($r['approved_at'] !== null && substr($r['approved_at'], 0, 10) === date('Y-m-d')) {
            $base = max($base, (int)substr($r['approved_at'], 11, 2) * 60 + (int)substr($r['approved_at'], 14, 2));
        }
        if ($now >= $base + GRACE_MIN) {
            $n += run('UPDATE sl_bookings SET finished_at=NOW(), noshow=1 WHERE id=? AND checkin_at IS NULL AND finished_at IS NULL', $r['id'])->rowCount();
        }
    }
    if ($n > 0) {
        bumpSync();
    }
}

// user memindai QR / memasukkan kode lab, lalu booking miliknya yang sedang berlaku ditandai hadir
function checkinByCode(array $b, array $me): array
{
    $lab = toInt($b['lab'] ?? null);
    $token = is_string($b['token'] ?? null) ? strtoupper(trim($b['token'])) : '';
    if ($lab === null || $token === '') {
        throw bad('Kode cek-in tidak lengkap.');
    }
    $l = one('SELECT name, checkin_token FROM sl_labs WHERE id=?', $lab);
    if (!$l || !hash_equals((string)$l['checkin_token'], $token)) {
        throw bad('Kode cek-in tidak valid. Pindai ulang QR di pintu lab.');
    }
    sweepNoShow();
    $now = menitSekarang();
    $bk = one("SELECT id, time_from, time_to, checkin_at FROM sl_bookings WHERE lab_id=? AND user_id=? AND date=? AND approval='disetujui' AND finished_at IS NULL AND time_to>? AND time_from<=? ORDER BY time_from LIMIT 1", $lab, $me['id'], date('Y-m-d'), $now, $now + GRACE_MIN);
    if (!$bk) {
        throw bad('Tidak ada booking aktif milik Anda di ' . $l['name'] . ' saat ini. Cek-in dibuka ' . GRACE_MIN . ' menit sebelum jam mulai.');
    }
    if ($bk['checkin_at'] !== null) {
        return ['ok' => true, 'already' => true, 'lab' => $l['name']];
    }
    run('UPDATE sl_bookings SET checkin_at=NOW() WHERE id=? AND checkin_at IS NULL', $bk['id']);
    bumpSync();
    return ['ok' => true, 'lab' => $l['name']];
}

// admin menandai hadir secara manual
function checkinManual(int $id): array
{
    $bk = one('SELECT date, time_from, time_to, finished_at, approval, checkin_at FROM sl_bookings WHERE id=?', $id);
    if (!$bk) {
        throw new HttpError(404, 'Booking tidak ditemukan.');
    }
    if ($bk['approval'] !== 'disetujui') {
        throw bad('Setujui booking ini terlebih dahulu.');
    }
    if ($bk['finished_at'] !== null || $bk['date'] !== date('Y-m-d') || menitSekarang() >= (int)$bk['time_to']) {
        throw bad('Booking ini sudah tidak aktif.');
    }
    if ($bk['checkin_at'] === null) {
        run('UPDATE sl_bookings SET checkin_at=NOW() WHERE id=?', $id);
        bumpSync();
    }
    return ['ok' => true];
}

function resetLabToken(int $id): array
{
    lockLab($id);
    run('UPDATE sl_labs SET checkin_token=? WHERE id=?', newCheckinToken(), $id);
    bumpSync();
    return ['ok' => true];
}

// simpan file "evidence" yang diunggah; null bila tidak ada file
function simpanBukti(): ?string
{
    if (!isset($_FILES['evidence']) || $_FILES['evidence']['error'] === UPLOAD_ERR_NO_FILE) return null;
    $f = $_FILES['evidence'];
    if ($f['error'] === UPLOAD_ERR_INI_SIZE || $f['error'] === UPLOAD_ERR_FORM_SIZE) throw bad('Ukuran bukti maksimal 5 MB.');
    if ($f['error'] !== UPLOAD_ERR_OK) throw bad('Upload bukti gagal. Coba pilih file kembali.');
    if ($f['size'] > 5 * 1024 * 1024) throw bad('Ukuran bukti maksimal 5 MB.');
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
    $allowed = ['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp','application/pdf'=>'pdf'];
    if (!isset($allowed[$mime])) throw bad('Bukti harus berupa JPG, PNG, WEBP, atau PDF.');
    $dir = __DIR__ . '/../uploads/evidence';
    if (!is_dir($dir) && !mkdir($dir, 0755, true)) throw new HttpError(500, 'Folder bukti tidak dapat dibuat.');
    $filename = bin2hex(random_bytes(16)) . '.' . $allowed[$mime];
    if (!move_uploaded_file($f['tmp_name'], $dir . '/' . $filename)) throw new HttpError(500, 'File bukti gagal disimpan.');
    return 'uploads/evidence/' . $filename;
}

// hapus file bukti milik booking yang barisnya sudah dihapus
function hapusBukti(array $rows): void
{
    foreach ($rows as $r) {
        if (preg_match('#^uploads/evidence/[a-f0-9]{32}\.(jpg|png|webp|pdf)$#D', (string)$r['evidence_path'])) {
            @unlink(__DIR__ . '/../' . $r['evidence_path']);
        }
    }
}

function addReport(array $b, array $me): array
{
    $type = $b['type'] ?? null;
    if (!in_array($type, JENIS_ALAT, true)) throw bad('Jenis alat tidak valid.');
    $sev = $b['sev'] ?? null;
    if (!in_array($sev, TINGKAT, true)) throw bad('Tingkat kerusakan tidak valid.');
    $item = str($b['item'] ?? null, 'Nama atau nomor alat', 100);
    $desc = str($b['desc'] ?? null, 'Penjelasan kerusakan', 1000);
    $lab = lockLab($b['lab'] ?? null);
    $evidence = simpanBukti();
    run('INSERT INTO sl_reports(lab_id,user_id,reported_by,item_type,item_name,severity,description,evidence_path) VALUES(?,?,?,?,?,?,?,?)',
        $lab, $me['id'], $me['name'], $type, $item, $sev, $desc, $evidence);
    $newId = (int)db()->lastInsertId();
    bumpSync();
    return ['id' => $newId];
}

function saveLabMap(int $labId, array $b): array
{
    if (!one('SELECT id FROM sl_labs WHERE id=?', $labId)) throw new HttpError(404, 'Ruang lab tidak ditemukan.');
    $raw = $b['layout'] ?? null;
    if (!is_array($raw) || !isset($raw['width'], $raw['height'], $raw['items']) ||
        !is_numeric($raw['width']) || !is_numeric($raw['height']) ||
        (int)$raw['width'] < 4 || (int)$raw['width'] > 20 ||
        (int)$raw['height'] < 3 || (int)$raw['height'] > 14 ||
        !is_array($raw['items']) || count($raw['items']) > 100) {
        throw bad('Denah tidak valid. Ukuran maksimal 20 × 14 kotak dan 100 objek.');
    }
    $items = [];
    foreach ($raw['items'] as $it) {
        if (!is_array($it) || !isset($it['x'],$it['y'],$it['label'])) continue;
        $x=(int)$it['x']; $y=(int)$it['y']; $label=trim((string)$it['label']);
        if ($x<0 || $x>=(int)$raw['width'] || $y<0 || $y>=(int)$raw['height'] || $label==='') continue;
        $color = (isset($it['color']) && is_string($it['color']) && preg_match('/^#[0-9a-fA-F]{6}$/D', $it['color'])) ? strtolower($it['color']) : '#334155';
        $tid = (isset($it['t']) && is_string($it['t']) && preg_match('/^[a-z0-9_]{1,12}$/D', $it['t'])) ? $it['t'] : '';
        $items[]=['x'=>$x,'y'=>$y,'label'=>mb_substr($label,0,40),'color'=>$color,'t'=>$tid];
    }
    $types = [];
    if (isset($raw['types']) && is_array($raw['types'])) {
        foreach (array_slice($raw['types'], 0, 30) as $t) {
            if (!is_array($t) || !isset($t['name'])) continue;
            $nm = trim((string)$t['name']);
            if ($nm === '') continue;
            $c = (isset($t['color']) && is_string($t['color']) && preg_match('/^#[0-9a-fA-F]{6}$/D', $t['color'])) ? strtolower($t['color']) : '#334155';
            $tid = (isset($t['id']) && is_string($t['id']) && preg_match('/^[a-z0-9_]{1,12}$/D', $t['id'])) ? $t['id'] : 't' . (count($types) + 1);
            $types[] = ['id'=>$tid,'name'=>mb_substr($nm,0,40),'color'=>$c];
        }
    }
    $layout=['width'=>(int)$raw['width'],'height'=>(int)$raw['height'],'items'=>$items,'types'=>$types];
    run('INSERT INTO sl_lab_maps(lab_id,layout_json) VALUES(?,?) ON DUPLICATE KEY UPDATE layout_json=VALUES(layout_json)', $labId, json_encode($layout, JSON_UNESCAPED_UNICODE));
    bumpSync();
    return ['ok'=>true];
}

function setReportStatus(int $id, array $b): array
{
    $status = $b['status'] ?? null;
    if (!in_array($status, STATUS_LAPORAN, true)) {
        throw bad('Status tidak valid.');
    }
    if (!one('SELECT 1 AS x FROM sl_reports WHERE id=?', $id)) {
        throw new HttpError(404, 'Laporan tidak ditemukan.');
    }
    run('UPDATE sl_reports SET status=? WHERE id=?', $status, $id);
    bumpSync();
    return ['ok' => true];
}

// $id null = ruang baru
function saveLab(?int $id, array $b): array
{
    $name = str($b['name'] ?? null, 'Nama lab', 100);
    $room = str($b['room'] ?? null, 'Lokasi ruang', 100);
    $cap = toInt($b['capacity'] ?? 0);
    if ($cap === null || $cap < 0 || $cap > 1000) {
        throw bad('Kapasitas harus 0 sampai 1000.');
    }
    if ($id !== null && !one('SELECT 1 AS x FROM sl_labs WHERE id=?', $id)) {
        throw new HttpError(404, 'Ruang lab tidak ditemukan.');
    }
    $open = menit($b['open'] ?? null);
    $close = menit($b['close'] ?? null);
    if ($open === null || $close === null || $open >= $close) {
        throw bad('Jam tutup harus setelah jam buka.');
    }
    $jam = $b['maxHours'] ?? '';
    $jam = $jam === '' ? 0 : (is_numeric($jam) ? (float)$jam : -1);
    if ($jam < 0 || $jam > 24) {
        throw bad('Maksimal lama booking harus 0 sampai 24 jam.');
    }
    $ahead = $b['maxAhead'] ?? '';
    $ahead = $ahead === '' ? 0 : toInt($ahead);
    if ($ahead === null || $ahead < 0 || $ahead > 365) {
        throw bad('Batas hari ke depan harus 0 sampai 365.');
    }
    $days = '';
    foreach (array_keys(HARI) as $h) {
        if (!empty($b['day' . $h])) {
            $days .= $h;
        }
    }
    if ($days === '') {
        throw bad('Pilih minimal satu hari buka.');
    }
    $aturan = [$open, $close, (int)round($jam * 60), $days, $ahead];
    try {
        if ($id === null) {
            run('INSERT INTO sl_labs(name,room,capacity,open_min,close_min,max_dur,days,max_ahead,checkin_token) VALUES(?,?,?,?,?,?,?,?,?)', $name, $room, $cap, ...array_merge($aturan, [newCheckinToken()]));
            $id = (int)db()->lastInsertId();
        } else {
            run('UPDATE sl_labs SET name=?, room=?, capacity=?, open_min=?, close_min=?, max_dur=?, days=?, max_ahead=? WHERE id=?', $name, $room, $cap, ...array_merge($aturan, [$id]));
        }
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            throw new HttpError(409, 'Nama lab sudah ada.');
        }
        throw $e;
    }
    bumpSync();
    return ['id' => $id];
}

function deleteLab(int $id): array
{
    $files = [];
    $hasil = transaction(function () use ($id, &$files) {
        lockLab($id);
        $files = q('SELECT evidence_path FROM sl_bookings WHERE lab_id=?', $id);
        run('DELETE FROM sl_bookings WHERE lab_id=?', $id);
        run('DELETE FROM sl_reports WHERE lab_id=?', $id);
        run('DELETE FROM sl_lab_maps WHERE lab_id=?', $id);
        run('DELETE FROM sl_labs WHERE id=?', $id);
        bumpSync();
        return ['ok' => true];
    });
    hapusBukti($files);
    return $hasil;
}
