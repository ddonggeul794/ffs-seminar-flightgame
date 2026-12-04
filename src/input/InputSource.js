// 입력 추상화 (명세 5.4): 게임은 이 인터페이스만 본다.
// 모든 입력 소스는 같은 값을 내보낸다.
//   roll     : -1(왼쪽) ~ +1(오른쪽)
//   pitch    : -1(기수 내림) ~ +1(기수 올림)
//   throttle : 0 ~ 1
//   quizAnswer : 퀴즈 답 (보기 번호 0~3) — takeQuizAnswer()로 한 번만 꺼내 씀
export class InputSource {
  constructor() {
    this.roll = 0;
    this.pitch = 0;
    this.throttle = 0;
    this.quizAnswer = null;
    this._restart = false;
  }

  /** 매 프레임 호출. dt [s] */
  update(dt) {}

  /** 조종 입력이 지금 살아 있나 (폰: 0.5초 안에 데이터가 왔나) */
  get ready() { return true; }

  /** 퀴즈 답을 꺼냄 (없으면 null). 꺼내면 비워짐 */
  takeQuizAnswer() {
    const a = this.quizAnswer;
    this.quizAnswer = null;
    return a;
  }

  /** "다시 시작" 요청이 있었나. 꺼내면 비워짐 (1단계 테스트용, 이후 게임 오버 → 다시 도전 흐름에 사용) */
  takeRestart() {
    const r = this._restart;
    this._restart = false;
    return r;
  }

  /** PC → 컨트롤러로 알림 (진동, 상태). 키보드는 할 일 없음 */
  notify(msg) {}

  /** 스로틀을 0으로 (새 판 시작·다시 시작) */
  resetThrottle() {
    this.throttle = 0;
  }

  /** 조종값을 중립으로 (스로틀은 유지 — 0으로 떨어뜨리면 실속해서 추락하므로) */
  neutral() {
    this.roll = 0;
    this.pitch = 0;
  }
}
