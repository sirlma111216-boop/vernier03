# Firebase 연결 안내

현재 코드는 학생 검사 기록을 Firebase Firestore에 저장하고, 별도 `teacher.html`에서 5개 반 검사 데이터를 읽어 대시보드로 표시합니다. 로컬 `.env.local`은 `linear-77c79` 프로젝트에 연결됐고, 익명 로그인·Google 로그인·서울 리전 Firestore·검사 규칙을 설정했습니다. Firebase 값이 없는 다른 빌드에서는 `이 기기 전용 연습`으로 표시합니다. 모둠 공유는 아직 Firebase로 이전되지 않았습니다.

## 1. 새 프로젝트 만들기

1. [Firebase 콘솔](https://console.firebase.google.com/)에서 새 프로젝트를 만듭니다. 기존 Supabase 프로젝트를 재사용하지 않습니다.
2. 프로젝트 개요에서 **웹 앱(</>)**을 등록합니다. 앱 별칭을 정하고, 표시되는 웹 앱 구성 객체에서 `apiKey`, `authDomain`, `projectId`, `appId`를 복사합니다. 웹 앱 구성값은 비밀 관리자 키가 아니지만, 저장소에는 `.env`를 올리지 마세요.
3. **Authentication → Sign-in method → Anonymous**를 켭니다. 교사 대시보드를 사용할 때는 **Google** 제공업체도 켭니다. 현재 학생 식별은 이 브라우저의 익명 Firebase UID입니다. 브라우저 데이터를 지우거나 다른 기기로 옮기면 동일 학생으로 자동 연결되지 않습니다.
4. **Firestore Database**를 만듭니다. 운영 모드와 지역을 선택합니다. 개방형 테스트 규칙을 운영에 남기지 마세요.

## 2. 프로젝트에 구성값 넣기

저장소 루트에서 `.env.example`을 `.env.local`로 복사하고 값을 채웁니다.

```dotenv
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=....firebaseapp.com
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_APP_ID=...
```

Cloudflare Pages에는 **Settings → Variables and Secrets**에 같은 네 환경변수를 추가하고 재배포합니다. `VITE_` 변수는 빌드 시 클라이언트에 포함됩니다. 서비스 계정 JSON이나 관리자 비밀 키를 `VITE_` 변수에 넣지 마세요.

## 3. Firestore 규칙 적용

이 저장소의 [`firestore.rules`](../firestore.rules)를 Firebase 콘솔의 **Firestore Database → Rules**에 붙여넣어 게시합니다. 또는 Firebase CLI에서 대상 프로젝트를 확인한 뒤 다음을 실행합니다.

```bash
npx firebase-tools login
npx firebase-tools use --add
npx firebase-tools deploy --only firestore:rules
```

CLI 배포는 콘솔의 현재 규칙을 파일 내용으로 덮어쓸 수 있습니다. **새 프로젝트의 ID가 맞는지 먼저 확인**하세요. 이 규칙은 학생 본인 UID 아래의 최초 검사 제출만 허용하고, 수정·삭제 및 다른 학생 기록 조회를 막습니다. `motion_*` 8개 컬렉션은 `firestore.rules`에 지정된 Google 계정만 읽을 수 있고, 쓰기는 허용하지 않습니다. 교사 계정을 바꾸려면 규칙의 이메일과 `src/teacher.ts`의 `teacherEmail`을 함께 수정하고 규칙을 다시 게시하세요.

## 교사 대시보드

`/teacher.html`을 열어 지정된 Google 계정으로 로그인합니다. 전체·반·모둠 범위의 학생 수, 사전·사후 완료와 평균, 짝지은 학생의 점수 향상, 누락 건수, 문항별 정답률·모름 비율·정오 전이·답과 까닭을 함께 맞힌 비율, 학생별 결과를 볼 수 있습니다. 각 지표의 분모를 화면에 표시합니다. **원자료 열람**에서 8개 컬렉션의 문서를 50건씩 확인할 수 있습니다. `localhost`는 승인된 도메인에 등록되어 있으며, 별도로 배포할 도메인은 Firebase Authentication의 승인된 도메인에 추가해야 합니다. 현재 대시보드는 `motion_student_results` 등 가져온 자료를 읽으며, 앱의 새 학생 제출(`students/{uid}/assessments`) 통계는 포함하지 않습니다.

## 4. 동작 확인

1. `npm ci`, `npm run dev`로 앱을 열고 익명 학생 코드와 수업 코드를 입력합니다.
2. 사전 검사 10문항과 까닭 3개를 제출합니다. Firebase 콘솔에서 `students/{uid}/assessments/motion-concept-pre-v1.0` 생성 여부를 확인합니다.
3. 동일 문서를 수정하거나 다른 익명 사용자로 조회하려 하면 규칙이 거부되어야 합니다.
4. 사전 제출 없이 사후 문서를 직접 만들려는 시도도 거부되어야 합니다.
5. 실제 수업 배포 전에는 두 브라우저와 Firebase Emulator에서 권한·재접속·누락 검사를 수행하세요.

## 이전 데이터

기존 Supabase 공유 호출과 설정 API는 코드에서 제거했습니다. 기존 Supabase 클라우드 테이블·키·자료는 삭제하지 않았습니다. 필요한 경우 Supabase에서 별도 백업한 후 이전 계획을 세우세요. 옛 6자리 공유 코드는 새 앱에서 사용할 수 없습니다. 과거 검사나 AI 피드백을 새 사전·사후 점수로 변환하지 않습니다.
