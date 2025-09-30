import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { nanoid } from 'nanoid';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;
const DATA_DIR = path.join(__dirname, 'data');
const SECRET = process.env.DEVICE_SECRET || 'changeme';

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Cấu hình tối ưu cho 100 thiết bị
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Logging tối ưu
if (process.env.NODE_ENV === 'production') {
  app.use(morgan('combined'));
} else {
  app.use(morgan('dev'));
}

// Rate limiting cho 100 thiết bị
const rateLimit = new Map();
app.use((req, res, next) => {
  const ip = req.ip || req.connection.remoteAddress;
  const now = Date.now();
  const windowMs = 60000; // 1 phút
  const maxRequests = 100; // 100 requests/phút cho mỗi IP
  
  if (!rateLimit.has(ip)) {
    rateLimit.set(ip, { count: 1, resetTime: now + windowMs });
  } else {
    const data = rateLimit.get(ip);
    if (now > data.resetTime) {
      data.count = 1;
      data.resetTime = now + windowMs;
    } else {
      data.count++;
      if (data.count > maxRequests) {
        return res.status(429).json({ error: 'Too many requests' });
      }
    }
  }
  next();
});

// Phục vụ file tĩnh (frontend) như khi hosting thật
// Thư mục gốc dự án chứa các file HTML: index.html, devices.html, resreach.html, ...
const STATIC_DIR = path.join(__dirname, '..');
app.use(express.static(STATIC_DIR, {
  index: 'index.html',
  extensions: ['html'],
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    // Tránh cache HTML để thấy thay đổi ngay
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

function ensureDeviceDir(deviceId) {
  const dir = path.join(DATA_DIR, String(deviceId));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Simple auth middleware via header X-Device-Secret
function auth(req, res, next) {
  const token = req.header('X-Device-Secret');
  if (!token || token !== SECRET) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// POST /api/devices/measurements - Nhận dữ liệu từ ESP32 (xác thực bằng serial)
// Body: { serial:string, leakage_mA:number, temperature_C:number, humidity_pct:number, power_kWh:number, ts?:isoString }
app.post('/api/devices/measurements', auth, (req, res) => {
  try {
    const { serial, leakage_mA, temperature_C, humidity_pct, power_kWh, ts } = req.body || {};
    
    // Xác thực serial
    if (!serial) {
      return res.status(400).json({ error: 'Serial is required' });
    }
    
    const device = findDeviceBySerial(serial);
    if (!device) {
      return res.status(403).json({ error: 'Invalid serial number' });
    }
    
    // Validate dữ liệu
    if (typeof leakage_mA !== 'number') return res.status(400).json({ error: 'leakage_mA required number' });

    const timestamp = ts ? new Date(ts).toISOString() : new Date().toISOString();
    const record = { 
      id: nanoid(8), 
      timestamp, 
      device_id: device.id,
      device_serial: serial,
      leakage_mA, 
      temperature_C, 
      humidity_pct, 
      power_kWh 
    };

    const dir = ensureDeviceDir(device.id);
    const historyFile = path.join(dir, 'history.jsonl');
    fs.appendFileSync(historyFile, JSON.stringify(record) + '\n');

    fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(record, null, 2));

    console.log(`✅ Dữ liệu từ thiết bị ${device.name} (${serial}): ${leakage_mA}mA, ${temperature_C}°C, ${humidity_pct}%`);

    return res.json({ ok: true, record, device: { id: device.id, name: device.name } });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:id/latest
app.get('/api/devices/:id/latest', (req, res) => {
  try {
    const deviceId = req.params.id;
    const file = path.join(ensureDeviceDir(deviceId), 'latest.json');
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'No data' });
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return res.json(data);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:id/history?limit=200&from=2024-01-01T00:00:00.000Z&to=2024-01-02T00:00:00.000Z
app.get('/api/devices/:id/history', (req, res) => {
  try {
    const deviceId = req.params.id;
    const limit = Math.min(parseInt(req.query.limit || '200', 10), 5000);
    const fromDate = req.query.from ? new Date(req.query.from) : null;
    const toDate = req.query.to ? new Date(req.query.to) : null;
    
    const file = path.join(ensureDeviceDir(deviceId), 'history.jsonl');
    if (!fs.existsSync(file)) return res.json({ records: [] });
    
    const lines = fs.readFileSync(file, 'utf-8').trim().split(/\r?\n/).filter(Boolean);
    let records = lines.map(l => JSON.parse(l));
    
    // Filter theo thời gian nếu có
    if (fromDate || toDate) {
      records = records.filter(record => {
        const recordDate = new Date(record.timestamp);
        if (fromDate && recordDate < fromDate) return false;
        if (toDate && recordDate > toDate) return false;
        return true;
      });
    }
    
    // Giới hạn số lượng
    const slice = records.slice(-limit);
    return res.json({ records: slice });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/devices/:id/interval - Cập nhật chu kỳ từ web (bằng ID)
app.put('/api/devices/:id/interval', (req, res) => {
  try {
    const deviceId = req.params.id;
    const { interval_seconds } = req.body || {};
    if (typeof interval_seconds !== 'number' || interval_seconds < 10) {
      return res.status(400).json({ error: 'interval_seconds required (min 10s)' });
    }

    const dir = ensureDeviceDir(deviceId);
    const config = { interval_seconds, updated_at: new Date().toISOString() };
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config, null, 2));
    
    return res.json({ ok: true, config });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/devices/:serial/interval - Cập nhật chu kỳ từ web (bằng serial)
app.put('/api/devices/:serial/interval', (req, res) => {
  try {
    const serial = req.params.serial;
    const { interval_seconds } = req.body || {};
    
    if (typeof interval_seconds !== 'number' || interval_seconds < 10) {
      return res.status(400).json({ error: 'interval_seconds required (min 10s)' });
    }

    // Tìm device theo serial
    const device = findDeviceBySerial(serial);
    if (!device) {
      return res.status(404).json({ error: 'Device not found' });
    }

    const dir = ensureDeviceDir(device.id);
    const config = { interval_seconds, updated_at: new Date().toISOString() };
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config, null, 2));
    
    console.log(`✅ Cập nhật chu kỳ thiết bị ${device.name} (${serial}): ${interval_seconds}s`);
    
    return res.json({ ok: true, config, device: { id: device.id, name: device.name } });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:id/interval - ESP32 lấy chu kỳ hiện tại (bằng ID)
app.get('/api/devices/:id/interval', (req, res) => {
  try {
    const deviceId = req.params.id;
    const file = path.join(ensureDeviceDir(deviceId), 'config.json');
    
    if (!fs.existsSync(file)) {
      // Mặc định 10 giây nếu chưa có config
      const defaultConfig = { interval_seconds: 10, updated_at: new Date().toISOString() };
      fs.writeFileSync(file, JSON.stringify(defaultConfig, null, 2));
      return res.json(defaultConfig);
    }
    
    const config = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return res.json(config);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:serial/interval - ESP32 lấy chu kỳ hiện tại (bằng serial)
app.get('/api/devices/:serial/interval', (req, res) => {
  try {
    const serial = req.params.serial;
    
    // Tìm device theo serial
    const device = findDeviceBySerial(serial);
    if (!device) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    const file = path.join(ensureDeviceDir(device.id), 'config.json');
    
    if (!fs.existsSync(file)) {
      // Mặc định 10 giây nếu chưa có config
      const defaultConfig = { interval_seconds: 10, updated_at: new Date().toISOString() };
      fs.writeFileSync(file, JSON.stringify(defaultConfig, null, 2));
      return res.json(defaultConfig);
    }
    
    const config = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return res.json(config);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:id/serial - ESP32 lấy serial của mình
app.get('/api/devices/:id/serial', (req, res) => {
  try {
    const deviceId = parseInt(req.params.id);
    const devices = getDevicesList();
    const device = devices.find(d => d.id === deviceId);
    
    if (!device) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    return res.json({ 
      device_id: deviceId,
      serial: device.serial,
      name: device.name 
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// Tạo serial từ device ID (giống ESP32)
function generateSerialFromId(deviceId) {
  const idHex = deviceId.toString(16).toUpperCase();
  const timeHex = (Date.now() % 10000).toString(16).toUpperCase();
  const randomHex = Math.floor(Math.random() * 10000).toString(16).toUpperCase();
  
  return `LR-${idHex}-${timeHex}-${randomHex}`;
}

// Tạo serial ngẫu nhiên (cho thiết bị mới)
function generateSerial() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let serial = 'LR-';
  
  // Tạo 4 nhóm, mỗi nhóm 4 ký tự
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      serial += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    if (i < 3) serial += '-';
  }
  
  return serial;
}

// Kiểm tra serial có tồn tại không
function findDeviceBySerial(serial) {
  try {
    const devicesFile = path.join(__dirname, 'devices.json');
    if (fs.existsSync(devicesFile)) {
      const data = JSON.parse(fs.readFileSync(devicesFile, 'utf-8'));
      return data.devices.find(device => device.serial === serial && device.enabled);
    }
  } catch (e) {
    console.error('Lỗi đọc devices.json:', e);
  }
  return null;
}

// Đọc danh sách thiết bị từ file cấu hình
function getDevicesList() {
  try {
    const devicesFile = path.join(__dirname, 'devices.json');
    if (fs.existsSync(devicesFile)) {
      const data = JSON.parse(fs.readFileSync(devicesFile, 'utf-8'));
      return data.devices.filter(device => device.enabled);
    }
  } catch (e) {
    console.error('Lỗi đọc devices.json:', e);
  }
  // Fallback nếu không đọc được file
  return [
    { id: 1, name: "Thiết bị 1", code: "DEV001", serial: "LR-7K9M-2X4P-8Q1R", location: "Tầng 1, Khu A" },
    { id: 2, name: "Thiết bị 2", code: "DEV002", serial: "LR-3B7N-9Y2Q-5W8T", location: "Tầng 2, Khu B" },
    { id: 3, name: "Thiết bị 3", code: "DEV003", serial: "LR-6F4H-1Z9C-3V7X", location: "Tầng 3, Khu C" },
    { id: 4, name: "Thiết bị 4", code: "DEV004", serial: "LR-8D2J-4A6L-9S5M", location: "Tầng 4, Khu D" }
  ];
}

// GET /api/devices/status - Lấy trạng thái tất cả thiết bị
app.get('/api/devices/status', (req, res) => {
  try {
    const devices = getDevicesList();
    const status = [];
    
    for (const device of devices) {
      const deviceId = device.id;
      const dir = path.join(__dirname, 'data', `${deviceId}`);
      const latestFile = path.join(dir, 'latest.json');
      
      if (fs.existsSync(latestFile)) {
        const data = JSON.parse(fs.readFileSync(latestFile, 'utf-8'));
        const timeDiff = Date.now() - new Date(data.timestamp).getTime();
        const minutesAgo = Math.floor(timeDiff / 60000);
        
        // Lấy chu kỳ cập nhật từ config
        let intervalMinutes = 10; // mặc định 10 phút
        try {
          const configFile = path.join(dir, 'config.json');
          if (fs.existsSync(configFile)) {
            const config = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
            intervalMinutes = Math.ceil(config.interval_seconds / 60); // chuyển giây thành phút
          }
        } catch (e) {
          // Sử dụng mặc định nếu lỗi
        }
        
        // Xác định trạng thái dựa trên dòng rò và thời gian cập nhật
        let statusBadge = 'bg-success'; // Hoạt động
        let statusText = 'Hoạt động';
        
        // Kiểm tra thiết bị có offline không (timeout = chu kỳ + 2 phút buffer)
        const timeoutMinutes = intervalMinutes + 2;
        if (minutesAgo > timeoutMinutes) {
          statusBadge = 'bg-secondary';
          statusText = 'Không kết nối';
        } else if (data.leakage_mA > 5) {
          statusBadge = 'bg-danger'; // Lỗi
          statusText = 'Lỗi';
        } else if (data.leakage_mA > 2) {
          statusBadge = 'bg-warning'; // Cảnh báo
          statusText = 'Cảnh báo';
        }
        
        status.push({
          id: deviceId,
          name: device.name,
          code: device.code,
          location: device.location,
          description: device.description,
          leakage_mA: data.leakage_mA,
          temperature_C: data.temperature_C,
          humidity_pct: data.humidity_pct,
          lastUpdate: data.timestamp,
          minutesAgo: minutesAgo,
          statusBadge: statusBadge,
          statusText: statusText
        });
      } else {
        // Thiết bị chưa có dữ liệu
        status.push({
          id: deviceId,
          name: device.name,
          code: device.code,
          location: device.location,
          description: device.description,
          leakage_mA: 0,
          temperature_C: 0,
          humidity_pct: 0,
          lastUpdate: null,
          minutesAgo: null,
          statusBadge: 'bg-secondary',
          statusText: 'Không kết nối'
        });
      }
    }
    
    return res.json({ devices: status });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices - Lấy danh sách thiết bị
app.get('/api/devices', (req, res) => {
  try {
    const devices = getDevicesList();
    return res.json({ devices });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/devices - Thêm thiết bị mới
app.post('/api/devices', (req, res) => {
  try {
    const { name, code, serial, location, description } = req.body;
    
    if (!name || !code || !serial || !location) {
      return res.status(400).json({ error: 'Name, code, serial, and location are required' });
    }
    
    // Đọc danh sách hiện tại
    const devicesFile = path.join(__dirname, 'devices.json');
    let data = { devices: [] };
    if (fs.existsSync(devicesFile)) {
      data = JSON.parse(fs.readFileSync(devicesFile, 'utf-8'));
    }
    
    // Kiểm tra serial đã tồn tại chưa
    if (data.devices.some(d => d.serial === serial)) {
      return res.status(400).json({ error: 'Serial number already exists' });
    }
    
    // Tìm ID lớn nhất
    const maxId = Math.max(...data.devices.map(d => d.id), 0);
    
    const newDevice = {
      id: maxId + 1,
      name: name || `Thiết bị ${maxId + 1}`,
      code: code || `DEV${String(maxId + 1).padStart(3, '0')}`,
      serial: serial, // Sử dụng serial từ web
      location: location || 'Chưa xác định',
      description: description || '',
      enabled: true,
      created_at: new Date().toISOString()
    };
    
    data.devices.push(newDevice);
    fs.writeFileSync(devicesFile, JSON.stringify(data, null, 2));
    
    // Xóa dữ liệu cũ nếu có (để tránh hiển thị dữ liệu cũ)
    const deviceDataDir = path.join(DATA_DIR, newDevice.id.toString());
    if (fs.existsSync(deviceDataDir)) {
      fs.rmSync(deviceDataDir, { recursive: true, force: true });
      console.log(`🗑️ Xóa dữ liệu cũ cho thiết bị ${newDevice.id}`);
    }
    
    console.log(`✅ Thêm thiết bị mới: ${newDevice.name} (${newDevice.serial})`);
    
    return res.json({ ok: true, device: newDevice });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/devices/:id - Xóa thiết bị
app.delete('/api/devices/:id', (req, res) => {
  try {
    const deviceId = parseInt(req.params.id);
    const devicesFile = path.join(__dirname, 'devices.json');
    
    if (fs.existsSync(devicesFile)) {
      const data = JSON.parse(fs.readFileSync(devicesFile, 'utf-8'));
      data.devices = data.devices.filter(d => d.id !== deviceId);
      fs.writeFileSync(devicesFile, JSON.stringify(data, null, 2));
    }
    
    // Xóa dữ liệu của thiết bị
    const deviceDataDir = path.join(DATA_DIR, deviceId.toString());
    if (fs.existsSync(deviceDataDir)) {
      fs.rmSync(deviceDataDir, { recursive: true, force: true });
      console.log(`🗑️ Xóa dữ liệu thiết bị ${deviceId}`);
    }
    
    return res.json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/devices/:id/data - Xóa dữ liệu của thiết bị (giữ lại thiết bị)
app.delete('/api/devices/:id/data', (req, res) => {
  try {
    const deviceId = parseInt(req.params.id);
    const deviceDataDir = path.join(DATA_DIR, deviceId.toString());
    
    if (fs.existsSync(deviceDataDir)) {
      fs.rmSync(deviceDataDir, { recursive: true, force: true });
      console.log(`🗑️ Xóa dữ liệu thiết bị ${deviceId}`);
      return res.json({ ok: true, message: `Đã xóa dữ liệu thiết bị ${deviceId}` });
    } else {
      return res.json({ ok: true, message: `Thiết bị ${deviceId} chưa có dữ liệu` });
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

app.get('/health', (_req, res) => res.json({ ok: true }));

// Fallback: nếu không khớp API và không phải file thật, trả index.html (SPA-like)
app.get(/^(?!\/api\/).*/, (req, res, next) => {
  // Nếu request trỏ tới file có thật, express.static sẽ xử lý trước rồi.
  // Tại đây, ta fallback các route không phải API về index.html
  res.sendFile(path.join(STATIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
  console.log('POST with header X-Device-Secret to /api/devices/:id/measurements');
  console.log('PUT /api/devices/:id/interval to set update interval');
  console.log('GET /api/devices/:id/interval for ESP32 to get interval');
  console.log('GET /api/devices/status for devices list status');
});


