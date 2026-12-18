-- phpMyAdmin SQL Dump
-- version 5.2.3
-- https://www.phpmyadmin.net/
--
-- Host: sql203.infinityfree.com
-- Generation Time: Dec 18, 2026 at 08:47 AM
-- Server version: 11.8.10-MariaDB
-- PHP Version: 8.4.28

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `if0_43703504_spacelab`
--

-- --------------------------------------------------------

--
-- Table structure for table `sl_users`
--

CREATE TABLE `sl_users` (
  `id` int(11) NOT NULL,
  `username` varchar(40) NOT NULL,
  `pass_hash` varchar(255) NOT NULL,
  `role` enum('admin','user') NOT NULL DEFAULT 'user',
  `name` varchar(80) NOT NULL,
  `status` varchar(10) NOT NULL DEFAULT '',
  `nim` varchar(30) NOT NULL DEFAULT '',
  `jurusan` varchar(80) NOT NULL DEFAULT '',
  `phone` varchar(20) NOT NULL DEFAULT '',
  `email` varchar(100) NOT NULL DEFAULT '',
  `created` datetime NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `sl_users`
--

INSERT INTO `sl_users` (`id`, `username`, `pass_hash`, `role`, `name`, `status`, `nim`, `jurusan`, `phone`, `email`, `created`) VALUES
(1, 'admin', '$2y$12$C8LJEZyaBhbCicOn1QRL0u8Hw7uAtJUFcnqrVOWDcthWSktkOXXAS', 'admin', 'Admin Lab', '', '', '', '', '', '2026-12-14 19:43:28'),
(2, 'mahen', '$2y$12$eO24HPcEMBD6OrD9ffYuO.EoRmBfXOXgQeh.GyrlMQTALdwN1VMjO', 'user', 'Mahendra Bagas Nurrofiq', 'Mahasiswa', '2605090066', 'PTIK', '085864923309', 'mahendrabagas843@gmail.com', '2026-12-14 20:42:15'),
(3, 'rehan', '$2y$12$PCVHxGySVA0mtZ/3CkzDKu7eSsj8yZjaFPHYbv6/Du21VuKAVhwAa', 'user', 'Roichan Naasik', 'Mahasiswa', '2605090067', 'PTIK', '085864923309', 'mahendrabagas843@gmail.com', '2026-12-14 20:44:33'),
(4, 'ria', '$2y$12$GBGYOYT./yBdbNWeBpba8.QWcdKdvmdMTjCQrgK0nMcDXbgXLq.Tq', 'user', 'Ria Ramadhan Fitri', 'Dosen', '2605090008', 'TE', '085864923309', 'mahendrabagas843@gmail.com', '2026-12-14 21:15:14'),
(6, 'qwerty', '$2y$12$WHW8Om6enc7K67/GyZpYtewsckZHGBfipUGRnmC/EPMBK7uBDTtCe', 'user', 'qwerty', 'Dosen', '123456', '', '', '', '2026-12-17 19:47:41'),
(7, 'dodi.haryanto', '$2y$12$Jf.Ga4IURJxDjfeADcVaz.8D5DwVZIQgwHvzPT.SQumCJzi2N46ry', 'user', 'Dodi Haryanto', 'Mahasiswa', '2605089790', '', '', 'mahendrabagas843@gmail.com', '2026-12-17 21:19:36'),
(8, 'alhamdu', '$2y$12$tXTLdpjd1UuySlbYQz3HauIcPVBHhxhRJXAWO.4Chh1l8jrUpP9c.', 'user', 'alhamdu', 'Mahasiswa', '35431326', '', '', '', '2026-12-18 10:43:15'),
(9, 'roihan', '$2y$12$cX7NfwLGd6s0DjyTVZT47uDIQnIERgV/Bpwc9hExz9rZQuXw2.UhC', 'user', 'roihan', 'Mahasiswa', '25656516515', '', '', '', '2026-12-18 17:03:37');

--
-- Indexes for dumped tables
--

--
-- Indexes for table `sl_users`
--
ALTER TABLE `sl_users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `username` (`username`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `sl_users`
--
ALTER TABLE `sl_users`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=10;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
