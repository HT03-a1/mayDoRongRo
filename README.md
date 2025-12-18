## Giám sát dòng rò – Hướng dẫn chạy dự án (SPA React)

### 1. Cấu trúc dự án

- **Backend**: thư mục `server/` (Express server, API, đọc dữ liệu thiết bị…).
- **Frontend**: thư mục `frontend/` (Vite + React + TypeScript + Tailwind, SPA).
- **Legacy UI**: các file `*.html` và `style.css` ở thư mục gốc **chỉ để tham khảo**, KHÔNG dùng để chạy giao diện nữa.

### 2. Yêu cầu môi trường

- Node.js LTS (>= 18).
- npm (đi kèm Node).

### 3. Cài đặt dependencies

Trong thư mục gốc repo:

```bash
cd server
npm install

cd ../frontend
npm install
```

### 4. Chạy môi trường development

Mở **2 terminal**:

- **Terminal 1 – Backend**:

```bash
cd server
npm run dev      # hoặc npm start
```

Backend mặc định chạy ở `http://localhost:3001` (xem / chỉnh trong `server.js` nếu cần).

- **Terminal 2 – Frontend**:

```bash
cd frontend
npm run dev
```

Frontend chạy tại `http://localhost:5173`.

> Lưu ý: KHÔNG mở trực tiếp các file `index.html`, `devices.html`, … trong trình duyệt. Luôn truy cập qua `http://localhost:5173` để sử dụng SPA React.

### 5. Build & chạy production

1. **Build frontend**:

```bash
cd frontend
npm run build
```

2. **Chạy backend ở chế độ production**:

```bash
cd ../server
npm run start:prod   # hoặc npm start trên server của bạn
```

Phiên bản production của frontend được build vào `frontend/dist/`. Bạn có thể cấu hình `server/server.js` serve static từ thư mục này (hoặc dùng reverse proxy như Nginx) để mọi route SPA (`/`, `/devices`, `/device-management`, `/device/:id`, `/settings`, `/research`, `/about`) đều trả về `index.html` của React.


