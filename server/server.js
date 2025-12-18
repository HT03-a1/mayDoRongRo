import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { nanoid } from 'nanoid';
import * as db from './db.js';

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

    // Lưu vào SQLite (bảng tinHieu_<deviceId>)
    db.insertMeasurement(record);

    console.log(`✅ Dữ liệu từ thiết bị ${device.name} (${serial}): ${leakage_mA}mA, ${temperature_C}°C, ${humidity_pct}%`);

    // Nếu có cờ reset đang chờ, trả về ngay trong response để thiết bị reset tức thì
    const resetFlag = consumeResetFlag(device.id);
    return res.json({ ok: true, record, device: { id: device.id, name: device.name }, reset: !!resetFlag.reset });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:id/latest
app.get('/api/devices/:id/latest', (req, res) => {
  try {
    const deviceId = req.params.id;
    const latest = db.getLatestMeasurement(deviceId);
    if (!latest) return res.status(404).json({ error: 'No data' });
    return res.json(latest);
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
    
    const records = db.getMeasurements(deviceId, { fromDate, toDate, limit });
    return res.json({ records });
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

// POST /api/devices/:id/reset - Yêu cầu thiết bị reset
// Cách hoạt động: server ghi cờ reset vào data/<id>/reset.flag.json.
// ESP32 định kỳ gọi GET /api/devices/:serial/reset-flag để kiểm tra, nếu có thì tự reset và server xóa cờ.
app.post('/api/devices/:id/reset', (req, res) => {
  try {
    const deviceId = parseInt(req.params.id);
    const device = findDeviceById(deviceId);
    if (!device) return res.status(404).json({ error: 'Device not found' });

    const payload = setResetFlag(deviceId);
    console.log(`🔁 Yêu cầu reset thiết bị ${device.name} (ID ${deviceId})`);
    return res.json({ ok: true, device: { id: deviceId, name: device.name }, reset: payload });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/devices/:serial/reset-flag - ESP32 kiểm tra cờ reset (one-shot)
app.get('/api/devices/:serial/reset-flag', (req, res) => {
  try {
    const serial = req.params.serial;
    const device = findDeviceBySerial(serial);
    if (!device) return res.status(404).json({ error: 'Device not found' });

    const flag = consumeResetFlag(device.id);
    return res.json(flag);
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

// Lấy thiết bị theo ID (từ SQLite)
function findDeviceById(deviceId) {
  try {
    return db.findDeviceById(deviceId);
  } catch (e) {
    console.error('Lỗi đọc thiết bị từ SQLite:', e);
  }
  return null;
}

// Đặt cờ reset cho thiết bị (để ESP32 đọc và tự reset)
function setResetFlag(deviceId) {
  const dir = ensureDeviceDir(deviceId);
  const flagFile = path.join(dir, 'reset.flag.json');
  const payload = { reset: true, requested_at: new Date().toISOString() };
  fs.writeFileSync(flagFile, JSON.stringify(payload, null, 2));
  return payload;
}

// Lấy và tiêu thụ (xóa) cờ reset nếu có
function consumeResetFlag(deviceId) {
  const dir = ensureDeviceDir(deviceId);
  const flagFile = path.join(dir, 'reset.flag.json');
  if (fs.existsSync(flagFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(flagFile, 'utf-8'));
      // one-shot: xóa sau khi đọc để tránh reset lặp lại
      fs.rmSync(flagFile, { force: true });
      return { reset: true, requested_at: data.requested_at };
    } catch {
      fs.rmSync(flagFile, { force: true });
      return { reset: true };
    }
  }
  return { reset: false };
}

// Kiểm tra serial có tồn tại không (SQLite)
function findDeviceBySerial(serial) {
  try {
    return db.findDeviceBySerial(serial);
  } catch (e) {
    console.error('Lỗi đọc thiết bị từ SQLite:', e);
  }
  return null;
}

// Đọc danh sách thiết bị từ SQLite
function getDevicesList() {
  try {
    return db.getDevices();
  } catch (e) {
    console.error('Lỗi đọc thiết bị từ SQLite:', e);
  }
  return [];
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
    
    // Kiểm tra serial đã tồn tại chưa trong SQLite
    const existing = findDeviceBySerial(serial);
    if (existing) {
      return res.status(400).json({ error: 'Serial number already exists' });
    }
    
    // Nếu thiếu code/name/location thì tự sinh giống logic cũ
    const devices = getDevicesList();
    const maxId = devices.length ? Math.max(...devices.map(d => d.id)) : 0;
    const finalName = name || `Thiết bị ${maxId + 1}`;
    const finalCode = code || `DEV${String(maxId + 1).padStart(3, '0')}`;
    const finalLocation = location || 'Chưa xác định';
    const finalDescription = description || '';

    const newDevice = db.addDevice({
      name: finalName,
      code: finalCode,
      serial,
      location: finalLocation,
      description: finalDescription
    });
    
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
    
    // Disable thiết bị & xóa bảng tín hiệu trong SQLite
    db.deleteDevice(deviceId);
    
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
    
    // Xóa toàn bộ dữ liệu trong bảng tinHieu_<id> nhưng giữ lại thiết bị
    db.clearDeviceData(deviceId);
    console.log(`🗑️ Xóa dữ liệu thiết bị ${deviceId} trong SQLite`);
    return res.json({ ok: true, message: `Đã xóa dữ liệu thiết bị ${deviceId}` });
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


