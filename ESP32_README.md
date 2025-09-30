# Code ESP32 gửi dữ liệu lên server

## Cài đặt thư viện
Trong Arduino IDE, cài đặt các thư viện:
- **ArduinoJson** (bởi Benoit Blanchon)
- **HTTPClient** (có sẵn trong ESP32)

## Cấu hình
1. Thay đổi thông tin WiFi:
```cpp
const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";
```

2. Thay đổi địa chỉ server:
```cpp
const char* serverURL = "http://192.168.1.100:3001"; // IP máy chạy server
```

3. Cấu hình thiết bị:
```cpp
const char* deviceSecret = "changeme"; // Secret từ server
const int deviceId = 1; // ID thiết bị (1-4)
```

## Dữ liệu gửi
Code gửi 3 giá trị random:
- `leakage_mA`: 0.00 - 1.20 mA
- `temperature_C`: 20 - 50°C  
- `humidity_pct`: 30 - 90%

## Tần suất gửi
Mặc định gửi mỗi 10 giây. Thay đổi:
```cpp
const unsigned long sendInterval = 10000; // 10 giây
```

## Kiểm tra
1. Mở Serial Monitor (115200 baud)
2. Xem log kết nối WiFi và gửi dữ liệu
3. Kiểm tra trên web: `device.html?id=1`

## Xử lý lỗi
- Tự động kết nối lại WiFi nếu mất kết nối
- Hiển thị lỗi HTTP nếu server không phản hồi
- Test kết nối server khi khởi động
