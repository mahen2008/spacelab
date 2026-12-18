<?php
// Data contoh (dipakai tombol "Reset data contoh")
defined('SMARTLAB') or exit;

function addDays(int $n): string
{
    return (new DateTime('today'))->modify(($n >= 0 ? '+' : '') . $n . ' days')->format('Y-m-d');
}

function seed(): void
{
    $labs = [
        ['L1', 'Lab Jaringan', 'Gedung B · Ruang 201'],
        ['L2', 'Lab Multimedia', 'Gedung B · Ruang 202'],
        ['L3', 'Lab Pemrograman', 'Gedung C · Ruang 105'],
    ];
    $techs = ['Budi Santoso', 'Rina Wulandari', 'Agus Prasetyo'];

    foreach (['ticket_history', 'reports', 'maintenance', 'tickets', 'bookings', 'devices', 'counters'] as $table) {
        run('DELETE FROM ' . $table);
    }
    foreach ($labs as $l) {
        run('INSERT IGNORE INTO labs(id,name,room) VALUES(?,?,?)', ...$l);
    }
    foreach ($techs as $t) {
        run('INSERT IGNORE INTO technicians(name) VALUES(?)', $t);
    }

    $specs = ['Intel Core i5-12400 · 16 GB RAM · SSD 512 GB', 'Intel Core i5-12400 · 16 GB RAM · SSD 512 GB', 'Intel Core i7-12700 · 32 GB RAM · SSD 1 TB'];
    $devices = [];
    $add = function (string $id, string $lab, string $type, string $name, string $spec, string $status, int $bought, int $last) use (&$devices) {
        $devices[] = ['id' => $id, 'lab' => $lab, 'type' => $type, 'name' => $name, 'spec' => $spec, 'status' => $status, 'bought' => addDays($bought), 'last' => addDays($last)];
    };
    foreach ($labs as $li => $l) {
        for ($i = 1; $i <= 10; $i++) {
            $idx = $li * 10 + $i;
            $st = 'Baik';
            if ($idx % 11 === 3) {
                $st = 'Rusak';
            } elseif ($idx % 13 === 4) {
                $st = 'Dalam Perbaikan';
            } elseif ($idx % 7 === 5) {
                $st = 'Perlu Perawatan';
            }
            $no = sprintf('%02d', $i);
            $add("PC-{$l[0]}-$no", $l[0], 'PC', ($li === 1 ? 'Workstation ' : 'Komputer ') . $no, $specs[$li === 1 ? 2 : $i % 2], $st, -(300 + $idx * 11), -(8 + ($idx * 13) % 130));
        }
        $add("PRJ-{$l[0]}-01", $l[0], 'PRJ', 'Proyektor Epson', '3600 lumen · HDMI/VGA', $li === 2 ? 'Perlu Perawatan' : 'Baik', -700, $li === 2 ? -110 : -40);
    }
    $add('SW-L1-01', 'L1', 'SW', 'Switch Managed 24 Port', 'Gigabit · PoE', 'Baik', -900, -60);
    foreach ($devices as $d) {
        run('INSERT INTO devices(id,lab_id,type,name,spec,status,bought,last_maint) VALUES(?,?,?,?,?,?,?,?)', ...array_values($d));
    }

    $hist = function (string $tid, string $date, string $note) {
        run('INSERT INTO ticket_history(ticket_id,date,note) VALUES(?,?,?)', $tid, $date, $note);
    };
    $n = 0;
    foreach ($devices as $d) {
        if ($d['status'] !== 'Rusak' && $d['status'] !== 'Dalam Perbaikan') {
            continue;
        }
        $n++;
        $busy = $d['status'] === 'Dalam Perbaikan';
        $tid = nextId('TK', 't');
        $rid = nextId('LP', 'r');
        $created = addDays(-(2 + $n % 4));
        $tech = $techs[$n % 3];
        run('INSERT INTO tickets(id,device_id,title,priority,status,tech,created) VALUES(?,?,?,?,?,?,?)', $tid, $d['id'], $busy ? 'Layar berkedip, restart sendiri' : 'Perangkat tidak menyala', $busy ? 'Sedang' : 'Tinggi', $busy ? 'Dikerjakan' : 'Baru', $busy ? $tech : '', $created);
        $hist($tid, $created, 'Tiket dibuat dari laporan kerusakan.');
        if ($busy) {
            $hist($tid, addDays(-1), 'Ditugaskan ke ' . $tech . '.');
            $hist($tid, addDays(0), 'Pengerjaan dimulai.');
        }
        run('INSERT INTO reports(id,device_id,severity,description,reported_by,date,ticket_id) VALUES(?,?,?,?,?,?,?)', $rid, $d['id'], $busy ? 'Sedang' : 'Berat', $busy ? 'Layar berkedip dan sering restart sendiri.' : 'Tidak mau menyala, tidak ada indikator daya.', 'Dosen praktikum', $created, $tid);
    }

    $insM = function (string $dev, string $date, string $type, string $tech, string $note) {
        run('INSERT INTO maintenance(id,device_id,date,type,tech,note) VALUES(?,?,?,?,?,?)', nextId('PM', 'm'), $dev, $date, $type, $tech, $note);
    };
    $mt = [['Perawatan rutin', 'Pembersihan debu dan cek kipas.'], ['Pembaruan perangkat lunak', 'Update Windows dan antivirus.'], ['Penggantian komponen', 'Ganti SSD lama dengan SSD baru.'], ['Pembersihan', 'Pembersihan keyboard dan mouse.']];
    foreach (array_slice($devices, 0, 14) as $i => $d) {
        $insM($d['id'], $d['last'], $mt[$i % 4][0], $techs[$i % 3], $mt[$i % 4][1]);
    }
    $insM('PC-L1-02', addDays(-150), 'Perawatan rutin', $techs[0], 'Penggantian thermal paste prosesor.');

    $bookings = [['L1', 0, 9, 11, 'Praktikum Jaringan Komputer', 'Dr. Hendra'], ['L1', 0, 13, 15, 'Ujian Tengah Semester', 'Bu Siti'], ['L2', 0, 10, 12, 'Editing Video', 'Pak Dimas'], ['L3', 1, 8, 10, 'Pemrograman Web', 'Bu Laila'], ['L3', 1, 13, 16, 'Workshop Python', 'Pak Rudi'], ['L1', 2, 8, 11, 'Praktikum Cisco', 'Dr. Hendra']];
    foreach ($bookings as $b) {
        run('INSERT INTO bookings(id,lab_id,date,hour_from,hour_to,purpose,booked_by) VALUES(?,?,?,?,?,?,?)', nextId('BK', 'b'), $b[0], addDays($b[1]), $b[2], $b[3], $b[4], $b[5]);
    }
}

function resetData(): array
{
    transaction('seed');
    return ['ok' => true];
}
