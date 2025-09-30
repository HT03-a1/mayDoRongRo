// Monitoring script cho 100 thiết bị
import fs from 'fs';
import path from 'path';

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

  // Đếm số thiết bị
  if (fs.existsSync(DATA_DIR)) {
    const deviceDirs = fs.readdirSync(DATA_DIR).filter(dir => {
      const fullPath = path.join(DATA_DIR, dir);
      return fs.statSync(fullPath).isDirectory();
    });
    
    stats.devices = deviceDirs.length;
    
    // Đếm tổng số records
    deviceDirs.forEach(deviceId => {
      const historyFile = path.join(DATA_DIR, deviceId, 'history.jsonl');
      if (fs.existsSync(historyFile)) {
        const content = fs.readFileSync(historyFile, 'utf-8');
        const lines = content.split('\n').filter(line => line.trim());
        stats.totalRecords += lines.length;
      }
    });
    
    // Tính disk usage
    stats.diskUsage = getDirectorySize(DATA_DIR);
  }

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
