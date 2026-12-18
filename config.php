<?php
// ============================================================
//  PENGATURAN SMARTLAB - isi bagian ini sebelum diunggah
// ============================================================
defined('SMARTLAB') or exit;

return [
    // Lihat menu "MySQL Databases" di control panel InfinityFree
    'DB_HOST'     => 'sql203.infinityfree.com',   // MySQL Hostname
    'DB_PORT'     => 3306,
    'DB_NAME'     => 'if0_43703504_spacelab',     // nama database
    'DB_USER'     => 'if0_43703504',              // MySQL Username
    'DB_PASSWORD' => 'lNjzetZaom4PRBd',                          // MySQL Password

    // Akun admin pertama. Dibuat saat login pertama, hanya bila belum ada admin.
    // Password WAJIB diisi, minimal 8 karakter.
    'ADMIN_USERNAME' => 'admin',
    'ADMIN_PASSWORD' => '12345678',

    'ALLOW_REGISTER' => true,      // false = user tidak bisa daftar sendiri
    'TIMEZONE'       => 'Asia/Jakarta',
];
