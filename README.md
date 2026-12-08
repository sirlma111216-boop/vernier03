# 등속 운동하는 물체의 운동 그래프 (파스코 척척박사)

PASCO Wireless Motion Sensor **PS-3219** 호환 교육용 웹앱. 중학생이 초음파 운동 센서로
장난감 자동차의 운동을 측정해 **시간–이동 거리 그래프**와 **시간–속력 그래프**를 만들고
등속 운동을 탐구합니다. labbitory.com 파스코 척척박사 시리즈의 실험 앱입니다.

## 특징

- 입장 → 사전 검사 → 예상 → 준비 → 측정 → 분석 → 결론 → 사후 검사 → 탐구 노트
- **Web Bluetooth**로 브라우저에서 직접 PASCO 운동 센서 연결 (Chrome/Edge, HTTPS)
- 실시간 시간–이동 거리 / 시간–속력 그래프 (Chart.js)
- 자동 표 생성(1초 간격), 회귀 기울기·R²·평균 속력 등 결정론적 분석
- 1·2차 측정 비교, 교사용 측정 설정 및 PASCO 연결 진단 패널
- **센서 없이 시연(데모) 모드**, 인쇄용 보고서 / PDF 저장
- 사전·사후 개념 검사 (연구자 개발 초안 v1.0)

## 개발

```bash
npm install
npm run dev      # 로컬 개발 서버 (secure context = localhost)
npm run lint
npm run test     # Vitest 단위 테스트
npm run build    # tsc --noEmit && vite build  → dist/
```

## 배포 (Cloudflare Pages)

- 빌드 명령: `npm run build`, 출력 디렉터리: `dist`
- Functions: `functions/` (자동 인식)

### 검사 기록과 Firebase

- 사전·사후 검사: 연구자 개발 초안 `motion-concept` v1.0, 동일한 10개 문항과 3개 까닭 문항.
- 학생용 생성형 AI 피드백은 운영 흐름에서 제거했습니다. `/api/feedback`은 외부 요청 없이 503을 반환합니다.
- Firebase가 설정되면 검사 최초 제출을 Firestore에 기록합니다. 미설정이면 이 기기 전용 연습입니다.
- 기존 Supabase 공유 호출은 중단했습니다. 모둠 공유·교사 화면의 Firebase 이전은 아직 완료되지 않았습니다.
- 설정 순서와 현재 범위: [Firebase 연결 안내](docs/FIREBASE_SETUP.md).
## 문서

- [docs/PASCO_MOTION_EXPERIMENT_NOTES.md](docs/PASCO_MOTION_EXPERIMENT_NOTES.md) — 아키텍처·BLE 구현 상태·데이터 처리 규칙·한계
- [docs/PASCO_MOTION_HARDWARE_TEST_CHECKLIST.md](docs/PASCO_MOTION_HARDWARE_TEST_CHECKLIST.md) — 실제 PS-3219 점검표
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — 제3자 고지 및 상표

> PASCO 및 관련 제품명은 해당 권리자의 상표입니다. 이 웹앱은 PASCO의 공식 제품 또는 공식
> 승인 서비스가 아닙니다.
