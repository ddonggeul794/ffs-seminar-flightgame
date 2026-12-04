// =====================================================================
// 2단계: 각도 계산과 상보 필터
//  - 시작 시 자이로 바이어스(가만히 있어도 나오는 값) 측정 → 이후 빼 줌
//  - 세 가지 방법으로 roll/pitch를 구해 한 줄에 같이 출력
//      acc  : 가속도계(중력 방향)만으로 구한 각도  → 노이즈 많음, 드리프트 없음
//      gyro : 자이로 각속도를 시간 적분한 각도     → 매끄러움, 드리프트 있음
//      cf   : 상보 필터(두 방법을 섞음)            → 둘의 장점만
//  - 출력은 "이름:값" 형식이라 Arduino IDE 시리얼 플로터로 그래프를 볼 수 있음
//  - 배선: VCC-5V, GND-GND, SCL-A5, SDA-A4, 시리얼 115200 baud
// =====================================================================
#include <Wire.h>
#include <math.h>

// ---- MPU-6050 레지스터 (1단계와 동일) ----
const uint8_t MPU_ADDR         = 0x68;
const uint8_t REG_CONFIG       = 0x1A; // 내장 디지털 저역통과필터(DLPF) 설정
const uint8_t REG_GYRO_CONFIG  = 0x1B;
const uint8_t REG_ACCEL_CONFIG = 0x1C;
const uint8_t REG_ACCEL_XOUT_H = 0x3B;
const uint8_t REG_PWR_MGMT_1   = 0x6B;

// ---- 스케일 ----
const float ACCEL_LSB_PER_G  = 16384.0; // ±2g    [LSB/g]
const float GYRO_LSB_PER_DPS = 131.0;   // ±250°/s [LSB/(°/s)]

// ---- 가속도 오프셋 [LSB] ----
// 1단계에서 측정: 평평 +13100, 뒤집음 -20000 → 오프셋 = (13100 + -20000)/2 ≈ -3450
// 측정값에서 이 값을 빼면 평평할 때 약 16384(=1g)가 됨. X/Y도 같은 방법으로 재서 넣을 수 있음
const int16_t ACCEL_X_OFFSET = 0;
const int16_t ACCEL_Y_OFFSET = 0;
const int16_t ACCEL_Z_OFFSET = -3450;

// ---- 조정해 볼 수치 ----
const float   ALPHA          = 0.98;  // 상보 필터 계수: 자이로를 믿는 비율 (0~1)
const uint32_t LOOP_US       = 10000; // 계산 주기 10ms = 100Hz
const uint8_t PRINT_EVERY    = 5;     // 5번 계산마다 1번 출력 → 20Hz (시리얼이 계산을 늦추지 않게)
const int     CALIB_SAMPLES  = 500;   // 자이로 바이어스 측정 샘플 수 (약 1초)

const float RAD_TO_DEG_F = 57.29578;  // 180/π, atan2 결과(라디안)를 도로

// 자이로 바이어스 [°/s] — setup()에서 측정
float gyroBiasX = 0, gyroBiasY = 0, gyroBiasZ = 0;

// 세 가지 방법의 각도 상태 [°]
float gyroRoll = 0, gyroPitch = 0;    // 자이로 적분만
float cfRoll   = 0, cfPitch   = 0;    // 상보 필터

uint32_t lastMicros;
uint8_t printCount = 0;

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

// 센서를 읽어 물리 단위로 돌려줌. 가속도 [g], 자이로 [°/s] (바이어스는 아직 안 뺌)
bool readSensor(float &ax, float &ay, float &az, float &gx, float &gy, float &gz) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(REG_ACCEL_XOUT_H);
  Wire.endTransmission(false);
  Wire.requestFrom(MPU_ADDR, (uint8_t)14);
  if (Wire.available() < 14) return false;

  int16_t rax = readInt16();
  int16_t ray = readInt16();
  int16_t raz = readInt16();
  readInt16();                           // 온도는 버림
  int16_t rgx = readInt16();
  int16_t rgy = readInt16();
  int16_t rgz = readInt16();

  ax = (rax - ACCEL_X_OFFSET) / ACCEL_LSB_PER_G;
  ay = (ray - ACCEL_Y_OFFSET) / ACCEL_LSB_PER_G;
  az = (raz - ACCEL_Z_OFFSET) / ACCEL_LSB_PER_G;
  gx = rgx / GYRO_LSB_PER_DPS;
  gy = rgy / GYRO_LSB_PER_DPS;
  gz = rgz / GYRO_LSB_PER_DPS;
  return true;
}

// 가속도 벡터(=중력 방향)로부터 기울기 계산 [°]
// 가만히 있을 때 센서가 느끼는 가속도는 중력 1g뿐 → 그 방향이 곧 "아래"
//  roll : X축 기준 회전. Y-Z 평면에서 중력이 얼마나 Y쪽으로 기울었나
//  pitch: Y축 기준 회전. X 성분 대 (Y,Z 합성) 성분의 비
void accelAngles(float ax, float ay, float az, float &roll, float &pitch) {
  roll  = atan2(ay, az) * RAD_TO_DEG_F;
  pitch = atan2(-ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG_F;
}

// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.setClock(400000);

  writeReg(REG_PWR_MGMT_1, 0x00);        // 깨우기
  delay(100);
  writeReg(REG_CONFIG, 0x00);            // DLPF 끔(대역폭 약 260Hz) → 가속도 노이즈를 있는 그대로 보기 위해
  writeReg(REG_ACCEL_CONFIG, 0x00);      // ±2g
  writeReg(REG_GYRO_CONFIG,  0x00);      // ±250°/s

  // ---- 자이로 바이어스 측정 ----
  // 가만히 있으면 진짜 각속도는 0 → 이때 나오는 평균값이 곧 센서의 오차(바이어스)
  Serial.println(F("# 자이로 보정 중... 센서를 움직이지 마세요 (약 1초)"));
  float sx = 0, sy = 0, sz = 0;
  int n = 0;
  float ax, ay, az, gx, gy, gz;
  while (n < CALIB_SAMPLES) {
    if (readSensor(ax, ay, az, gx, gy, gz)) {
      sx += gx; sy += gy; sz += gz;
      n++;
    }
    delay(2);
  }
  gyroBiasX = sx / n;
  gyroBiasY = sy / n;
  gyroBiasZ = sz / n;
  Serial.print(F("# 바이어스 [deg/s] x="));
  Serial.print(gyroBiasX, 2); Serial.print(F(" y="));
  Serial.print(gyroBiasY, 2); Serial.print(F(" z="));
  Serial.println(gyroBiasZ, 2);

  // 시작 각도는 가속도계 값으로 맞춤 (자이로는 "변화량"만 알기 때문에 출발점이 필요)
  readSensor(ax, ay, az, gx, gy, gz);
  float r, p;
  accelAngles(ax, ay, az, r, p);
  gyroRoll = cfRoll = r;
  gyroPitch = cfPitch = p;

  lastMicros = micros();
}

void loop() {
  // 일정한 주기(LOOP_US)로 돌도록 대기
  uint32_t now = micros();
  if (now - lastMicros < LOOP_US) return;
  float dt = (now - lastMicros) * 1e-6;  // 지난 계산 이후 흐른 시간 [s]
  lastMicros = now;

  float ax, ay, az, gx, gy, gz;
  if (!readSensor(ax, ay, az, gx, gy, gz)) return;

  // 바이어스 제거 → 진짜 각속도 [°/s]
  float rollRate  = gx - gyroBiasX;      // X축 회전 속도 = roll 변화율
  float pitchRate = gy - gyroBiasY;      // Y축 회전 속도 = pitch 변화율

  // (1) 가속도계만
  float accRoll, accPitch;
  accelAngles(ax, ay, az, accRoll, accPitch);

  // (2) 자이로 적분만: 각도 = 이전 각도 + 각속도[°/s] × 시간[s]
  gyroRoll  += rollRate  * dt;
  gyroPitch += pitchRate * dt;

  // (3) 상보 필터: 자이로로 예측한 값 98% + 가속도계 값 2%
  cfRoll  = ALPHA * (cfRoll  + rollRate  * dt) + (1 - ALPHA) * accRoll;
  cfPitch = ALPHA * (cfPitch + pitchRate * dt) + (1 - ALPHA) * accPitch;

  // 출력 (20Hz). "이름:값" 탭 구분 → 시리얼 플로터에서 선 6개로 보임
  if (++printCount >= PRINT_EVERY) {
    printCount = 0;
    Serial.print(F("accR:"));   Serial.print(accRoll, 1);
    Serial.print(F("\tgyroR:")); Serial.print(gyroRoll, 1);
    Serial.print(F("\tcfR:"));   Serial.print(cfRoll, 1);
    Serial.print(F("\taccP:"));  Serial.print(accPitch, 1);
    Serial.print(F("\tgyroP:")); Serial.print(gyroPitch, 1);
    Serial.print(F("\tcfP:"));   Serial.println(cfPitch, 1);
  }
}
