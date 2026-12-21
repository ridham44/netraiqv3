// NetraIQ IoT sensor example: ESP32 + DHT22 (AM2302) for temperature and humidity.
// Any other sensor works the same way: send the numbers it measures, e.g. {"co2": 820, "pm25": 12, "noise": 48}.
// Known names (temperature, humidity, co2, pm25, pm10, tvoc, aqi, pressure, noise, light, motion, power, energy,
// battery) get units and labels on the dashboard; other names are shown as sent.
//
// 1. On the website: Setup -> IoT sensors -> Add IoT sensor. Copy the token (shown once).
// 2. Fill in WIFI_SSID, WIFI_PASSWORD, SERVER and TOKEN below.
// 3. Arduino IDE: board "ESP32 Dev Module"; library "DHT sensor library" (Adafruit). Upload.
// Wiring: DHT22 VCC -> 3V3, GND -> GND, DATA -> GPIO 4 (10 kOhm pull-up to 3V3 if the module has none).
//
// It sends {"temperature": <°C>, "humidity": <%>} to SERVER/api/sensors/readings once a minute.
// The dashboard shows the IoT card after the first reading arrives.

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <DHT.h>

const char* WIFI_SSID     = "office-wifi";
const char* WIFI_PASSWORD = "wifi-password";
const char* SERVER        = "https://netraiq.example.com";   // the website's address, no trailing slash
const char* TOKEN         = "nqs_...";                       // from the Setup page

const int DHT_PIN = 4;
const unsigned long EVERY_MS = 60UL * 1000;

DHT dht(DHT_PIN, DHT22);

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(500);
  Serial.println(WiFi.status() == WL_CONNECTED ? "WiFi connected: " + WiFi.localIP().toString() : String("WiFi not connected"));
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  connectWifi();
}

void loop() {
  connectWifi();
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t) && isnan(h)) {
    Serial.println("DHT22: no reading (check wiring)");
  } else if (WiFi.status() == WL_CONNECTED) {
    String body = "{";
    if (!isnan(t)) body += "\"temperature\":" + String(t, 2);
    if (!isnan(t) && !isnan(h)) body += ",";
    if (!isnan(h)) body += "\"humidity\":" + String(h, 2);
    body += "}";

    String url = String(SERVER) + "/api/sensors/readings";
    HTTPClient http;
    WiFiClientSecure tls;
    if (url.startsWith("https")) {
      tls.setInsecure();               // simplest setup; for production pin the server's CA with tls.setCACert(...)
      http.begin(tls, url);
    } else {
      http.begin(url);
    }
    http.addHeader("Content-Type", "application/json");
    http.addHeader("Authorization", String("Bearer ") + TOKEN);
    int code = http.POST(body);
    Serial.printf("sent %s -> HTTP %d\n", body.c_str(), code);
    http.end();
  }
  delay(EVERY_MS);
}
