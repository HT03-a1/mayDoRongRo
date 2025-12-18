// Monitoring script cho 100 thiết bị (dùng SQLite)
import fs from 'fs';
import path from 'path';
import db, { countDevices, countTotalRecords } from './db.js';

const DATA_DIR = path.join(process.cwd(), 'data');

function getSystemStats() {
  const stats = {
    timestamp: new Date().toISOString(),
    devices: 0,
    totalRecords: 0,
    diskUsage: 0,
    memoryUsage: process.memoryUsage(),
    uptime: process.uptime()
  };

  // Đếm số thiết bị và tổng số bản ghi từ SQLite
  try {
    stats.devices = countDevices();
    stats.totalRecords = countTotalRecords();
  } catch (e) {
    console.error('Lỗi đọc thống kê từ SQLite:', e);
  }

  // Tính dung lượng thư mục data (db + các file khác)
  stats.diskUsage = getDirectorySize(DATA_DIR);

  return stats;
}

function getDirectorySize(dirPath) {
  let totalSize = 0;
  
  function calculateSize(itemPath) {
    const stats = fs.statSync(itemPath);
    if (stats.isDirectory()) {
      const files = fs.readdirSync(itemPath);
      files.forEach(file => {
        calculateSize(path.join(itemPath, file));
      });
    } else {
      totalSize += stats.size;
    }
  }
  
  if (fs.existsSync(dirPath)) {
    calculateSize(dirPath);
  }
  
  return totalSize;
}

// Log stats mỗi 5 phút
setInterval(() => {
  const stats = getSystemStats();
  console.log('=== SYSTEM STATS ===');
  console.log(`Devices: ${stats.devices}`);
  console.log(`Total Records: ${stats.totalRecords}`);
  console.log(`Disk Usage: ${(stats.diskUsage / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Memory Usage: ${(stats.memoryUsage.heapUsed / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Uptime: ${Math.floor(stats.uptime / 3600)}h ${Math.floor((stats.uptime % 3600) / 60)}m`);
  console.log('==================');
}, 300000); // 5 phút

export { getSystemStats };
