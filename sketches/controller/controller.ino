// =====================================================================
// 3단계: 비행 컨트롤러
//  - 상보 필터 roll/pitch + 스로틀(가변저항) + 버튼 2개를 약 50Hz로 전송
//    형식: roll,pitch,throttle,cal,boost\n
//      roll/pitch : 도[°], 소수 1자리 (영점 기준)
//      throttle   : 0~100 [%]
//      cal, boost : 버튼 눌림 1 / 안 눌림 0
//    ('#'으로 시작하는 줄은 안내 메시지 — 게임은 무시)
//  - D2 버튼: 누르는 순간의 자세를 영점(0°,0°)으로 설정
//  - PC에서 "B\n" 수신 → D9 부저로 짧은 효과음
//  - 배선: MPU-6050(SCL-A5, SDA-A4), D2/D3 버튼(→GND), A0 가변저항, D9 패시브 부저
// =====================================================================
#include <Wire.h>
#include <math.h>

// ---- 핀 ----
const uint8_t PIN_CAL      = 2;   // 영점 버튼 (INPUT_PULLUP: 평소 HIGH, 누르면 LOW)
const uint8_t PIN_BOOST    = 3;   // 부스트 버튼
const uint8_t PIN_THROTTLE = A0;  // 가변저항 가운데 핀 (0~5V → 0~1023)
const uint8_t PIN_BUZZER   = 9;   // 패시브 부저 (tone()으로 주파수를 만들어야 소리가 남)

// ---- MPU-6050 레지스터 ----
const uint8_t MPU_ADDR         = 0x68;
const uint8_t REG_CONFIG       = 0x1A;
const uint8_t REG_GYRO_CONFIG  = 0x1B;
const uint8_t REG_ACCEL_CONFIG = 0x1C;
const uint8_t REG_ACCEL_XOUT_H = 0x3B;
const uint8_t REG_PWR_MGMT_1   = 0x6B;

// ---- 스케일과 오프셋 ----
const float   ACCEL_LSB_PER_G  = 16384.0; // ±2g    [LSB/g]
const float   GYRO_LSB_PER_DPS = 131.0;   // ±250°/s [LSB/(°/s)]
const int16_t ACCEL_X_OFFSET   = 0;       // [LSB]
const int16_t ACCEL_Y_OFFSET   = 0;
const int16_t ACCEL_Z_OFFSET   = -3450;   // 1단계 측정값

// ---- 조정 수치 ----
const float    ALPHA         = 0.98;   // 상보 필터 계수 (τ ≈ 0.5초 @100Hz)
const uint32_t LOOP_US       = 10000;  // 계산 주기 10ms = 100Hz
const uint8_t  SEND_EVERY    = 2;      // 2번 계산마다 전송 → 50Hz
const int      CALIB_SAMPLES = 500;    // 자이로 바이어스 샘플 수
const uint32_t DEBOUNCE_MS   = 30;     // 버튼 채터링(접점 떨림) 무시 시간 [ms]
const int      THROTTLE_MIN_RAW = 0;   // 가변저항 끝까지 돌렸을 때 값 (필요하면 실측해서 조정)
const int      THROTTLE_MAX_RAW = 1023;
const unsigned BEEP_FREQ_HZ  = 1760;   // 효과음 주파수 [Hz] (A6 음)
const unsigned BEEP_MS       = 60;     // 효과음 길이 [ms]

const float RAD_TO_DEG_F = 57.29578;

float gyroBiasX = 0, gyroBiasY = 0;   // [°/s]
float cfRoll = 0, cfPitch = 0;        // 상보 필터 결과 [°] (센서 절대 자세)
float zeroRoll = 0, zeroPitch = 0;    // 영점 [°] — 전송값 = cf - zero

uint32_t lastMicros;
uint8_t  sendCount = 0;

// 영점 버튼 디바운스 상태
bool     calStable = HIGH;            // 안정된 핀 상태
bool     calLastRead = HIGH;
uint32_t calChangedAt = 0;

// 시리얼 수신 버퍼 (한 줄)
char    rxBuf[8];
uint8_t rxLen = 0;

// ---------------------------------------------------------------------
void writeReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  Wire.endTransmission();
}

int16_t readInt16() {
  uint8_t hi = Wire.read();
  uint8_t lo = Wire.read();
  return (int16_t)((hi << 8) | lo);
}

// 가속도 [g], 자이로 [°/s] (바이어스 미보정)
bool readSensor(float &ax, float &ay, float &az, float &gx, float &gy) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(REG_ACCEL_XOUT_H);
  Wire.endTransmission(false);
  Wire.requestFrom(MPU_ADDR, (uint8_t)14);
  if (Wire.available() < 14) return false;

  int16_t rax = readInt16();
  int16_t ray = readInt16();
  int16_t raz = readInt16();
  readInt16();                           // 온도
  int16_t rgx = readInt16();
  int16_t rgy = readInt16();
  readInt16();                           // 자이로 Z(요)는 이 게임에서 안 씀

  ax = (rax - ACCEL_X_OFFSET) / ACCEL_LSB_PER_G;
  ay = (ray - ACCEL_Y_OFFSET) / ACCEL_LSB_PER_G;
  az = (raz - ACCEL_Z_OFFSET) / ACCEL_LSB_PER_G;
  gx = rgx / GYRO_LSB_PER_DPS;
  gy = rgy / GYRO_LSB_PER_DPS;
  return true;
}

void accelAngles(float ax, float ay, float az, float &roll, float &pitch) {
  roll  = atan2(ay, az) * RAD_TO_DEG_F;
  pitch = atan2(-ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG_F;
}

void beep() {
  tone(PIN_BUZZER, BEEP_FREQ_HZ, BEEP_MS); // 길이를 주면 기다리지 않고 바로 반환 (타이머가 알아서 끔)
}

// 영점 버튼: "누르는 순간"(HIGH→LOW)을 한 번만 감지
// 기계식 버튼은 눌릴 때 수 ms 동안 붙었다 떨어졌다를 반복(채터링) → 일정 시간 안정돼야 인정
bool calPressedEdge() {
  bool r = digitalRead(PIN_CAL);
  uint32_t now = millis();
  if (r != calLastRead) { calLastRead = r; calChangedAt = now; }
  if (now - calChangedAt >= DEBOUNCE_MS && r != calStable) {
    calStable = r;
    return calStable == LOW;
  }
  return false;
}

// PC에서 오는 명령 처리. 한 줄이 "B"이면 효과음
void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      rxBuf[rxLen] = '\0';
      if (rxLen > 0 && rxBuf[rxLen - 1] == '\r') rxBuf[--rxLen] = '\0'; // Windows식 "\r\n" 대비
      if (strcmp(rxBuf, "B") == 0) beep();
      rxLen = 0;
    } else if (rxLen < sizeof(rxBuf) - 1) {
      rxBuf[rxLen++] = c;
    }
  }
}

// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  pinMode(PIN_CAL, INPUT_PULLUP);
  pinMode(PIN_BOOST, INPUT_PULLUP);
  pinMode(PIN_BUZZER, OUTPUT);

  Wire.begin();
  Wire.setClock(400000);
  writeReg(REG_PWR_MGMT_1, 0x00);
  delay(100);
  writeReg(REG_CONFIG, 0x03);            // DLPF 약 44Hz: 조종용이라 이제는 고주파 노이즈를 칩에서 미리 걸러냄
  writeReg(REG_ACCEL_CONFIG, 0x00);
  writeReg(REG_GYRO_CONFIG,  0x00);

  // 자이로 바이어스 측정 (2단계와 동일)
  Serial.println(F("# calibrating gyro, keep still"));
  float sx = 0, sy = 0;
  int n = 0;
  float ax, ay, az, gx, gy;
  while (n < CALIB_SAMPLES) {
    if (readSensor(ax, ay, az, gx, gy)) { sx += gx; sy += gy; n++; }
    delay(2);
  }
  gyroBiasX = sx / n;
  gyroBiasY = sy / n;

  readSensor(ax, ay, az, gx, gy);
  accelAngles(ax, ay, az, cfRoll, cfPitch);

  Serial.println(F("# ready"));
  beep();                                // 준비 완료 신호 (부저 배선 확인용)
  lastMicros = micros();
}

void loop() {
  handleSerial();                        // 수신은 매 loop마다 (주기와 무관하게 빨리 반응)

  uint32_t now = micros();
  if (now - lastMicros < LOOP_US) return;
  float dt = (now - lastMicros) * 1e-6;  // [s]
  lastMicros = now;

  // ---- 자세 계산 (상보 필터) ----
  float ax, ay, az, gx, gy;
  if (readSensor(ax, ay, az, gx, gy)) {
    float accRoll, accPitch;
    accelAngles(ax, ay, az, accRoll, accPitch);
    cfRoll  = ALPHA * (cfRoll  + (gx - gyroBiasX) * dt) + (1 - ALPHA) * accRoll;
    cfPitch = ALPHA * (cfPitch + (gy - gyroBiasY) * dt) + (1 - ALPHA) * accPitch;
  }

  // ---- 영점 설정 ----
  if (calPressedEdge()) {
    zeroRoll  = cfRoll;
    zeroPitch = cfPitch;
    beep();
  }

  // ---- 전송 (50Hz) ----
  if (++sendCount < SEND_EVERY) return;
  sendCount = 0;

  // 스로틀: 10비트 ADC 값(0~1023, 0V~5V)을 0~100%로
  int raw = analogRead(PIN_THROTTLE);
  int throttle = map(raw, THROTTLE_MIN_RAW, THROTTLE_MAX_RAW, 0, 100);
  throttle = constrain(throttle, 0, 100);

  // 버튼: 풀업이라 눌렸을 때 LOW → 1로 뒤집어 보냄
  int cal   = digitalRead(PIN_CAL)   == LOW ? 1 : 0;
  int boost = digitalRead(PIN_BOOST) == LOW ? 1 : 0;

  Serial.print(cfRoll  - zeroRoll, 1);  Serial.print(',');
  Serial.print(cfPitch - zeroPitch, 1); Serial.print(',');
  Serial.print(throttle);               Serial.print(',');
  Serial.print(cal);                    Serial.print(',');
  Serial.println(boost);                // println → "\r\n"으로 끝남 (게임에서 \r 제거)
}
