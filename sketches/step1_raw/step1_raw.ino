// =====================================================================
// 1단계: MPU-6050 원시값 읽기
//  - 라이브러리 없이 Wire(I2C)로 레지스터를 직접 읽는다.
//  - 배선: VCC-5V, GND-GND, SCL-A5, SDA-A4, I2C 주소 0x68
//  - 시리얼 115200 baud
// =====================================================================
#include <Wire.h>

// ---- MPU-6050 I2C 주소와 레지스터 번호 (데이터시트 Register Map) ----
const uint8_t MPU_ADDR     = 0x68; // AD0 핀이 GND(또는 미연결)일 때 주소
const uint8_t REG_PWR_MGMT_1 = 0x6B; // 전원 관리. 전원 인가 직후 SLEEP 비트(6번)=1 → 잠든 상태
const uint8_t REG_GYRO_CONFIG  = 0x1B; // 자이로 측정 범위(FS_SEL) 설정
const uint8_t REG_ACCEL_CONFIG = 0x1C; // 가속도 측정 범위(AFS_SEL) 설정
const uint8_t REG_ACCEL_XOUT_H = 0x3B; // 여기서부터 14바이트가 연속된 측정값
const uint8_t REG_WHO_AM_I     = 0x75; // 칩 확인용. 정상이면 0x68을 돌려줌

// ---- 스케일 값: 원시값(정수, LSB) → 물리 단위 ----
// 센서 내부 ADC는 16비트 부호 있는 정수(-32768 ~ +32767)를 낸다.
// 측정 범위를 ±2g로 두면 +2g가 약 +32768에 대응 → 1g = 32768/2 = 16384 LSB
const float ACCEL_LSB_PER_G   = 16384.0; // ±2g 범위일 때 [LSB/g]
// 자이로를 ±250°/s 범위로 두면 250°/s가 약 32768에 대응 → 1°/s = 32768/250 ≈ 131 LSB
const float GYRO_LSB_PER_DPS  = 131.0;   // ±250°/s 범위일 때 [LSB/(°/s)]

// 레지스터 하나에 1바이트 쓰기
void writeReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);    // 먼저 "몇 번 레지스터에" 쓸지 보내고
  Wire.write(value);  // 이어서 값을 보낸다
  Wire.endTransmission();
}

// 레지스터 하나에서 1바이트 읽기
uint8_t readReg(uint8_t reg) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.endTransmission(false);           // false = 연결을 끊지 않고(Repeated Start) 바로 읽기로 전환
  Wire.requestFrom(MPU_ADDR, (uint8_t)1);
  return Wire.available() ? Wire.read() : 0xFF;
}

// 상위 바이트(H)와 하위 바이트(L)를 합쳐 16비트 부호 있는 정수로
int16_t readInt16() {
  uint8_t hi = Wire.read();
  uint8_t lo = Wire.read();
  return (int16_t)((hi << 8) | lo);      // MPU-6050은 빅엔디언(상위 바이트가 먼저 옴)
}

void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.setClock(400000);                 // I2C 400kHz(Fast mode). 기본 100kHz보다 빠르게 읽음

  // 칩이 응답하는지 확인 (배선 문제 진단용)
  uint8_t who = readReg(REG_WHO_AM_I);
  Serial.print(F("WHO_AM_I = 0x"));
  Serial.print(who, HEX);
  Serial.println(who == 0x68 ? F("  (정상)") : F("  (배선/주소 확인 필요!)"));

  writeReg(REG_PWR_MGMT_1, 0x00);        // SLEEP 비트를 0으로 → 센서 깨우기 (클럭: 내부 8MHz 오실레이터)
  delay(100);                            // 깨어난 뒤 안정화 대기
  writeReg(REG_ACCEL_CONFIG, 0x00);      // AFS_SEL=0 → ±2g     (16384 LSB/g)
  writeReg(REG_GYRO_CONFIG,  0x00);      // FS_SEL=0  → ±250°/s (131 LSB/(°/s))

  Serial.println(F("ax,ay,az(raw) | gx,gy,gz(raw) | ax,ay,az[g] | gx,gy,gz[deg/s] | temp[C]"));
}

void loop() {
  // 0x3B부터 14바이트를 한 번에 읽는다. (한 번에 읽어야 같은 시점의 값이 보장됨)
  // 순서: ACCEL_X, ACCEL_Y, ACCEL_Z, TEMP, GYRO_X, GYRO_Y, GYRO_Z (각 2바이트)
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(REG_ACCEL_XOUT_H);
  Wire.endTransmission(false);
  Wire.requestFrom(MPU_ADDR, (uint8_t)14);
  if (Wire.available() < 14) {
    Serial.println(F("I2C 읽기 실패"));
    delay(500);
    return;
  }

  int16_t ax = readInt16();
  int16_t ay = readInt16();
  int16_t az = readInt16();
  int16_t tr = readInt16();   // 온도 원시값
  int16_t gx = readInt16();
  int16_t gy = readInt16();
  int16_t gz = readInt16();

  // 물리 단위로 변환
  float axg = ax / ACCEL_LSB_PER_G;      // [g]  1g ≈ 9.81 m/s²
  float ayg = ay / ACCEL_LSB_PER_G;
  float azg = az / ACCEL_LSB_PER_G;
  float gxd = gx / GYRO_LSB_PER_DPS;     // [°/s] 각속도
  float gyd = gy / GYRO_LSB_PER_DPS;
  float gzd = gz / GYRO_LSB_PER_DPS;
  float tempC = tr / 340.0 + 36.53;      // 데이터시트 공식 [°C] (칩 내부 온도라 실온보다 조금 높음)

  // 원시값
  Serial.print(ax); Serial.print(',');
  Serial.print(ay); Serial.print(',');
  Serial.print(az); Serial.print(F(" | "));
  Serial.print(gx); Serial.print(',');
  Serial.print(gy); Serial.print(',');
  Serial.print(gz); Serial.print(F(" | "));
  // 물리 단위
  Serial.print(axg, 2); Serial.print(',');
  Serial.print(ayg, 2); Serial.print(',');
  Serial.print(azg, 2); Serial.print(F(" | "));
  Serial.print(gxd, 1); Serial.print(',');
  Serial.print(gyd, 1); Serial.print(',');
  Serial.print(gzd, 1); Serial.print(F(" | "));
  Serial.println(tempC, 1);

  delay(100); // 약 10Hz 출력 (눈으로 읽기 편한 속도)
}
