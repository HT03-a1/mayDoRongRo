#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

const char* ssid = "MSI-Gaming";
const char* password = "12345678";

// Cấu hình server
const char* serverURL = "http://192.168.1.21:3001"; // Thay IP server của bạn
const char* deviceSecret = "changeme"; // Thay secret nếu đã đổi

// Serial cố định của thiết bị (được set khi sản xuất)
const char* deviceSerial = "LR-6F4H-1Z9C-4HHH"; // Thay serial thực tế của thiết bị

// Cấu hình gửi dữ liệu
unsigned long sendInterval = 120000; // Gửi mỗi 10 giây (sẽ được cập nhật từ server)
unsigned long lastSendTime = 0;
unsigned long lastIntervalCheck = 0;
const unsigned long intervalCheckPeriod = 30000; // Kiểm tra chu kỳ mỗi 30 giây
unsigned long lastResetCheck = 0;
const unsigned long resetCheckPeriod = 20000; // Kiểm tra cờ reset mỗi 20 giây

void setup() {
  Serial.begin(115200);
  randomSeed(analogRead(0));
  
  // Kết nối WiFi
  WiFi.begin(ssid, password);
  Serial.print("Đang kết nối WiFi");
  
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  
  Serial.println();
  Serial.println("WiFi đã kết nối!");
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
  Serial.print("Device Serial: ");
  Serial.println(deviceSerial);
  
  // Test kết nối server
  testServerConnection();
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) {
    // Kiểm tra chu kỳ cập nhật từ server
    if (millis() - lastIntervalCheck >= intervalCheckPeriod) {
      checkUpdateInterval();
      lastIntervalCheck = millis();
    }
    // Kiểm tra cờ reset từ server
    if (millis() - lastResetCheck >= resetCheckPeriod) {
      checkResetFlag();
      lastResetCheck = millis();
    }
    
    // Gửi dữ liệu sensor
    if (millis() - lastSendTime >= sendInterval) {
      sendSensorData();
      lastSendTime = millis();
    }
  } else {
    Serial.println("WiFi mất kết nối, đang thử kết nối lại...");
    WiFi.reconnect();
    delay(5000);
  }
  
  delay(1000);
}

void sendSensorData() {
  // Tạo dữ liệu random
  float leakage_mA = random(0, 120) / 100.0; // 0.00 - 1.20 mA
  float temperature_C = random(20, 50); // 20-50°C
  float humidity_pct = random(30, 90); // 30-90%
  
  // Tạo JSON payload
  DynamicJsonDocument doc(1024);
  doc["serial"] = deviceSerial;
  doc["leakage_mA"] = leakage_mA;
  doc["temperature_C"] = temperature_C;
  doc["humidity_pct"] = humidity_pct;
  
  String jsonString;
  serializeJson(doc, jsonString);
  
  Serial.println("Gửi dữ liệu:");
  Serial.println(jsonString);
  
  // Gửi HTTP POST
  HTTPClient http;
  String url = String(serverURL) + "/api/devices/measurements";
  
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Secret", deviceSecret);
  
  int httpResponseCode = http.POST(jsonString);
  
  if (httpResponseCode > 0) {
    String response = http.getString();
    Serial.print("HTTP Response Code: ");
    Serial.println(httpResponseCode);
    Serial.print("Response: ");
    Serial.println(response);

    // Kiểm tra cờ reset trả về trực tiếp trong response
    DynamicJsonDocument respDoc(1024);
    DeserializationError err = deserializeJson(respDoc, response);
    if (!err) {
      bool needReset = respDoc["reset"] | false;
      if (needReset) {
        Serial.println("⚠️ Server yêu cầu RESET ngay. Restart sau 1s...");
        http.end();
        delay(1000);
        ESP.restart();
        return;
      }
    }
  } else {
    Serial.print("Lỗi HTTP: ");
    Serial.println(httpResponseCode);
  }
  
  http.end();
}

void testServerConnection() {
  HTTPClient http;
  String url = String(serverURL) + "/health";
  
  http.begin(url);
  int httpResponseCode = http.GET();
  
  if (httpResponseCode > 0) {
    String response = http.getString();
    Serial.println("Server kết nối OK:");
    Serial.println(response);
  } else {
    Serial.print("Không thể kết nối server. Code: ");
    Serial.println(httpResponseCode);
  }
  
  http.end();
}


void checkUpdateInterval() {
  HTTPClient http;
  String url = String(serverURL) + "/api/devices/" + String(deviceSerial) + "/interval";
  
  Serial.println("=== KIỂM TRA CHU KỲ ===");
  Serial.print("URL: ");
  Serial.println(url);
  Serial.print("Chu kỳ hiện tại: ");
  Serial.print(sendInterval / 1000);
  Serial.println(" giây");
  
  http.begin(url);
  int httpResponseCode = http.GET();
  
  if (httpResponseCode > 0) {
    String response = http.getString();
    Serial.println("Response từ server:");
    Serial.println(response);
    
    // Parse JSON response
    DynamicJsonDocument doc(1024);
    DeserializationError error = deserializeJson(doc, response);
    
    if (!error) {
      if (doc.containsKey("interval_seconds")) {
        unsigned long intervalSeconds = doc["interval_seconds"];
        unsigned long newInterval = intervalSeconds * 1000; // Chuyển giây thành ms
        
        Serial.print("Chu kỳ từ server: ");
        Serial.print(intervalSeconds);
        Serial.println(" giây");
        
        if (newInterval != sendInterval && newInterval >= 10000) { // Tối thiểu 10 giây
          sendInterval = newInterval;
          Serial.print("✅ CHU KỲ ĐÃ CẬP NHẬT: ");
          Serial.print(intervalSeconds);
          Serial.println(" giây");
        } else {
          Serial.println("❌ Chu kỳ không thay đổi hoặc quá nhỏ");
        }
      } else {
        Serial.println("❌ Không tìm thấy interval_seconds trong response");
      }
    } else {
      Serial.print("❌ Lỗi parse JSON: ");
      Serial.println(error.c_str());
    }
  } else {
    Serial.print("❌ Lỗi HTTP: ");
    Serial.println(httpResponseCode);
  }
  
  http.end();
  Serial.println("=== KẾT THÚC KIỂM TRA ===");
}

// Kiểm tra cờ reset từ server. Nếu có, thực hiện ESP.restart()
void checkResetFlag() {
  HTTPClient http;
  String url = String(serverURL) + "/api/devices/" + String(deviceSerial) + "/reset-flag";

  Serial.println("=== KIỂM TRA RESET FLAG ===");
  Serial.print("URL: "); Serial.println(url);

  http.begin(url);
  int httpResponseCode = http.GET();
  if (httpResponseCode > 0) {
    String response = http.getString();
    Serial.print("Reset-flag HTTP "); Serial.println(httpResponseCode);
    Serial.println(response);
    
    DynamicJsonDocument doc(512);
    DeserializationError err = deserializeJson(doc, response);
    if (!err) {
      bool needReset = doc["reset"] | false;
      if (needReset) {
        Serial.println("⚠️ Nhận cờ reset từ server. Restart sau 1s...");
        http.end();
        delay(1000);
        ESP.restart();
      }
    } else {
      Serial.print("Parse JSON reset-flag lỗi: "); Serial.println(err.c_str());
    }
  } else {
    Serial.print("Lỗi HTTP reset-flag: "); Serial.println(httpResponseCode);
  }
  http.end();
  Serial.println("=== KẾT THÚC KIỂM TRA RESET ===");
}
