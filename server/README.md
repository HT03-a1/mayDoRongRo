## Server nhận dữ liệu thiết bị (Express)

Chạy server:

```bash
cd server
npm install
npm run dev # hoặc npm start
```

Biến môi trường (tuỳ chọn):
- `PORT` (mặc định 3001)
- `DEVICE_SECRET` (mặc định `changeme`). Thiết bị phải gửi header `X-Device-Secret` đúng.

Endpoints:
- `POST /api/devices/:id/measurements`
  - Body JSON: `{ leakage_mA:number, temperature_C?:number, humidity_pct?:number, power_kWh?:number, ts?:ISO8601 }`
  - Header: `X-Device-Secret: <DEVICE_SECRET>`
  - Lưu `latest.json` và ghi `history.jsonl`

- `GET /api/devices/:id/latest`
- `GET /api/devices/:id/history?limit=200`
- `GET /health`

Ví dụ gửi từ phần cứng (HTTP):

```bash
curl -X POST http://localhost:3001/api/devices/1/measurements \
  -H "Content-Type: application/json" \
  -H "X-Device-Secret: changeme" \
  -d '{"leakage_mA":0.12,"temperature_C":25,"humidity_pct":60,"power_kWh":0.5}'
```

Lưu trữ dữ liệu theo thư mục: `server/data/<deviceId>/`
- `latest.json`: bản ghi mới nhất
- `history.jsonl`: mỗi dòng một JSON bản ghi lịch sử


