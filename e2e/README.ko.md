# E2E 테스트 실행 가이드

iOS와 Android 모두 [Speedrun](https://github.com/hubastard/speedrun)을 사용하는 `react-native-code-push` E2E 테스트입니다. 플로우는 Maestro YAML 형식으로 작성되어 있으며, Speedrun이 그대로 실행합니다.

## 사전 요구사항

- **Node.js** (v18 이상)
- **Speedrun** (CI는 v0.4.19 고정) — `curl -fsSL https://raw.githubusercontent.com/hubastard/speedrun/v0.4.19/install.sh | SPEEDRUN_VERSION=v0.4.19 bash`
- **iOS**: Xcode 및 부팅된 iOS 시뮬레이터
- **Android**: Android SDK 및 실행 중인 에뮬레이터 또는 연결된 기기
- `Examples/` 디렉토리에 설정된 예제 앱 (예: `RN0840`)
- Expo SDK 54–56 앱은 Node.js 20.19 이상, SDK 57은 Node.js 22.13 이상이 필요합니다. SDK 56/57 iOS 빌드에는 iOS 16.4 이상과 Xcode 26.4 이상이 필요합니다.

## 빠른 시작

```bash
# 전체 실행 (빌드 + 테스트)
npm run e2e -- --app RN0840 --platform ios

# 빌드 생략, 테스트 플로우만 실행
npm run e2e -- --app RN0840 --platform ios --maestro-only

# 부팅된 시뮬레이터와 연결된 안드로이드 기기에서 두 플랫폼을 동시에 실행
npm run e2e -- --app RN0840 --platform both
```

### Expo 예제 앱

```bash
# Expo SDK 57 예제 앱 전체 실행
npm run e2e -- --app Expo57 --framework expo --platform ios

# Expo 예제 앱 플로우만 실행
npm run e2e -- --app Expo55Beta --framework expo --platform ios --maestro-only
```

### 두 플랫폼 동시 실행

`--platform both`는 하나의 체크아웃에서 두 플랫폼의 시나리오를 나란히 실행합니다. 각 플랫폼이 자기
디바이스를 구동하므로 부팅된 iOS 시뮬레이터와 실행 중인 안드로이드 에뮬레이터 또는 연결된 기기가
동시에 필요합니다.

실행이 기록하는 자원은 모두 플랫폼별로 나뉘어 있습니다. 앱 엔트리(`App.ios.tsx`, `App.android.tsx`),
mock 서버 포트(18081, 18082)와 서빙 데이터, 아티팩트 기록, 앱의 `build/` 아래 CLI 출력 루트, 그리고
CLI 호출마다 사용하는 임시 디렉터리가 각각 분리됩니다. 두 파이프라인 사이에 직렬화하는 구간은 없습니다.

순차로 남겨 둔 작업은 두 가지입니다. 앱 디렉터리와 `node_modules`를 공유하는 네이티브 빌드, 그리고
한 번만 수행하는 watchman 초기화와 라이브러리 동기화입니다.

두 파이프라인이 같은 터미널에 출력합니다. 러너의 단계 배너와 mock 서버 로그에는 플랫폼이 붙지만,
그들이 띄우는 gradle, xcodebuild, speedrun의 출력은 그대로 섞여 나옵니다. 한 플랫폼이 실패해도 다른
플랫폼은 끝까지 실행하며, 두 결과를 모두 보고하고 어느 한쪽이라도 실패하면 0이 아닌 코드로 종료합니다.

동시 실행은 벽시계 시간을 절반 가까이 줄이는 대신 한 머신의 CPU를 시뮬레이터 두 대와 번들러 두 개,
Speedrun 에이전트 두 개가 나눠 씁니다. 이 부하에서 타이밍 민감 시나리오가 흔들리면
`--exclude-timing-sensitive`와 `--retry-count`로 조절하세요.

## CLI 옵션

| 옵션 | 필수 | 설명 |
|---|---|---|
| `--app <name>` | 예 | 예제 앱 디렉토리 이름 (예: `RN0840`) |
| `--platform <type>` | 예 | `ios`, `android`, 또는 두 플랫폼을 나란히 실행하는 `both` |
| `--framework <type>` | 아니오 | Expo 예제 앱인 경우 `expo` 지정 |
| `--simulator <name>` | 아니오 | iOS 시뮬레이터 이름 또는 UDID (부팅된 시뮬레이터 자동 감지, 기본값 "iPhone 16"). 앱 빌드와 플로우 실행 모두 이 시뮬레이터를 사용합니다 |
| `--maestro-only` | 아니오 | 빌드 단계 생략, 테스트 플로우만 실행 (Maestro를 쓰던 시기의 이름을 유지) |
| `--exclude-timing-sensitive` | 아니오 | 타이밍 민감 optional 시나리오(`03`, `04`, `06`)를 제외합니다. 기본값: 비활성, 즉 로컬 실행에는 기본 포함 |

## 실행 과정

테스트 러너(`e2e/run.ts`)는 다음 단계를 순서대로 실행합니다:

### Phase 1 — 기본 플로우 (`flows/`)

1. **설정 준비** — `App.tsx`를 읽어 해당 플랫폼의 로컬 mock 서버를 가리키는 `App.<platform>.tsx`를 작성하고, `code-push.config.local.ts`를 앱 디렉토리에 복사합니다. Metro가 플랫폼 확장자를 일반 이름보다 먼저 해석하므로 `App.tsx` 자체는 수정하지 않으며, 두 플랫폼이 서로의 엔트리를 건드리지 않습니다.
2. **앱 빌드** — 예제 앱을 Release 모드로 빌드하여 시뮬레이터/에뮬레이터에 설치합니다. export 훅이 이 빌드 안에서 실행되므로, 훅이 내보낸 번들을 빌드된 앱 안의 번들과 비교하고 옆에 놓인 `binary-patch-base.json` 기록도 같은 해시와 바이너리 버전인지 확인합니다. 이 검사는 해당 플랫폼의 훅을 적용한 앱에서만 실행합니다(`android/app/build.gradle`의 `codepush-export.gradle`, Xcode 빌드 페이즈의 `export-embedded-bundle.sh`). 지금은 `RN0840`만 적용했고 나머지 앱은 로그를 남기고 건너뜁니다. 훅을 적용한 앱에서 export가 없거나 내용이 어긋나면 실행이 실패합니다. `--maestro-only` 실행은 빌드 산출물이 없으니 export를 찾지 못하면 마찬가지로 건너뜁니다.
3. **번들 준비** — `npx code-push release`로 릴리스 히스토리를 생성하고 v1.0.1을 번들링합니다.
4. **Mock 서버 시작** — 번들과 릴리스 히스토리 JSON을 서빙하는 로컬 HTTP 서버를 시작합니다. iOS는 포트 18081, 안드로이드는 18082를 사용합니다.
5. **테스트 플로우 실행** — 두 플랫폼 모두 `speedrun test`를 사용합니다. iOS는 `--animations normal`로 실행하며, 실패하면 Speedrun 디버그 출력이 `e2e/reports/debug/<platform>/`에 남습니다:
   - `01-app-launch` — 앱 실행 및 UI 요소 존재 확인
   - `02-restart-no-crash` — 재시작 탭 후 크래시 없음 확인
   - `03-update-flow` — 이전 업데이트 초기화, sync 트리거, 업데이트 설치 확인("UPDATED!" 표시) 및 메타데이터 `METADATA_V1.0.1` 확인

### Phase 2 — 바이너리로 롤백 (`flows-rollback/`)

6. **릴리스 비활성화** — `npx code-push update-history -e false`로 v1.0.1을 비활성화합니다.
7. **롤백 플로우 실행** — `01-rollback`: 업데이트가 설치된 상태에서 앱을 실행하고 sync를 트리거합니다. 라이브러리가 비활성화된 릴리스를 감지하여 자동으로 바이너리 버전으로 롤백합니다.

### Phase 3 — 부분 롤백 (`flows-partial-rollback/`)

8. **두 개의 릴리스 준비** — 릴리스 마커를 사용하여 서로 다른 해시를 가진 v1.0.1과 v1.0.2를 번들링합니다.
9. **최신 버전으로 업데이트** — `01-update-to-latest`: 바이너리에서 시작하여 v1.0.2로 sync, `METADATA_V1.0.2` 확인
10. **v1.0.2만 비활성화** — `npx code-push update-history`로 v1.0.2만 비활성화합니다.
11. **이전 업데이트로 롤백** — `02-rollback-to-previous`: v1.0.2에서 v1.0.1로 롤백되는 것을 확인합니다 (바이너리가 아닌 이전 업데이트로).

### Phase 4 — Optional Install Mode 검증 (`flows-optional/`)

12. **시나리오별 optional 릴리스 준비** — 각 시나리오마다 히스토리를 다시 만들고 `npx code-push release -m false`로 not mandatory 릴리스를 배포합니다. `05`와 `06` 시나리오는 `--minimum-background-duration`도 함께 넘겨 릴리스 자체에 대기 시간을 기록합니다.
13. **optional 업데이트 플로우 실행** — 아래 조건에서 업데이트가 적용되는지 확인합니다.
   - `01-optional-update-on-relaunch` — 앱을 종료 후 재실행할 때
   - `02-optional-update-on-restart-button` — 앱 내 "Restart app" 버튼을 누를 때
   - `03-optional-update-on-resume-after-20s` — 앱이 백그라운드에 20초 이상 머문 뒤 포그라운드로 돌아올 때 `ON_NEXT_RESUME`으로 업데이트가 적용되는지 확인합니다. `--exclude-timing-sensitive`를 주지 않으면 실행됩니다.
   - `04-optional-update-on-suspend-after-20s` — 앱이 백그라운드에 20초 이상 머무는 동안 `ON_NEXT_SUSPEND`로 업데이트가 적용되고, 다음 포그라운드 진입 시 반영된 번들이 보이는지 확인합니다. `--exclude-timing-sensitive`를 주지 않으면 실행됩니다.
   - `05-optional-update-on-resume-history-0s-over-sync-20s` — 앱의 `sync`가 20초를 요청했더라도 `--minimum-background-duration 0`으로 배포한 릴리스가 처음 포그라운드로 돌아올 때 적용되는지 확인합니다. 릴리스에 적힌 값이 sync 옵션보다 우선합니다.
   - `06-optional-update-on-resume-history-20s-over-sync-0s` — 앱의 `sync`가 대기 없음을 요청했더라도 `--minimum-background-duration 20`으로 배포한 릴리스가 백그라운드 2초 뒤에는 적용되지 않고 20초 뒤에 적용되는지 확인합니다. `--exclude-timing-sensitive`를 주지 않으면 실행됩니다.

### Phase 6 — 바이너리 패치 업데이트 (`flows-binary-patch/`)

14. **베이스 번들 추출** — 기기에 설치된 앱에서 JS 번들을 꺼냅니다(Android는 APK의 `assets/`, iOS는 `.app`). 바이너리 패치는 바이너리에 실린 바로 그 바이트에만 적용되므로 다른 것으로 대체할 수 없습니다.
15. **시나리오별 릴리스와 설치** — 각 시나리오는 `--binary-bundle-path`로 릴리스한 뒤 필요한 지점만 고장 내고, `01-install-update`로 업데이트를 설치해 `UPDATED!`와 `METADATA_V<version>`을 확인합니다.
   - `1.3.1` — 앱 바이너리 위에 patch 업데이트가 설치됩니다.
   - `1.3.2` — 이미지 asset을 포함한 patch 업데이트가 설치됩니다.
   - `1.3.3` — 낡은 베이스 번들로 만든 patch는 full 업데이트로 fallback합니다.
   - `1.3.4` — 압축 본문이 손상된 patch는 fallback합니다.
   - `1.3.9` — manifest가 설명하지 않는 번들을 복원하는 patch는 fallback합니다.
   - `1.3.5` — 헤더가 손상된 patch는 fallback합니다.
   - `1.3.6` — 다른 플랫폼용으로 만들어진 patch archive는 fallback합니다.
   - `1.3.7` — 한 번 만든 번들(`bundle` 1회 + `release --skip-bundle` 2회, 한쪽에만 베이스 번들 전달)이 patch URL이 실린 히스토리에서는 patch로, 실리지 않은 히스토리에서는 full로 설치됩니다.
   - `1.3.8` — `02-ui-responsive-during-install`: patch를 내려받아 적용하는 동안에도 앱이 탭에 반응합니다. `--exclude-timing-sensitive`를 주지 않으면 실행됩니다.

patch 설치와 full archive fallback은 같은 내용을 설치하므로 화면만으로는 구분되지 않습니다. 둘을 가르는 것은 앱이 서버에 요청한 archive의 순서이며, 모든 시나리오가 이를 검증합니다: patch 설치는 `[binary-patch]`, fallback은 `[binary-patch, full]`, patch 없이 배포된 릴리스는 `[full]`입니다.

### Phase 7 — Asset Diff 업데이트 (`flows-asset-diff/`)

16. **베이스 업데이트 설치** — 바이너리 패치와 asset을 포함한 베이스 버전을 릴리스하고, Phase 6의 설치 플로우로 기기에 설치합니다. 이 phase의 모든 릴리스는 서로 공유하는 64KB asset 하나와 자기만의 작은 asset 하나를 함께 싣습니다. 따라서 베이스와 업데이트는 언제나 asset 하나를 공유하고, 하나는 서로 다르며, 하나는 업데이트에서 사라집니다.
17. **업데이트와 asset diff 발행** — 다음 릴리스는 같은 히스토리에 합류합니다. 로컬 설정이 `bundleDownloader`를 제공하므로, 릴리스는 베이스의 full archive를 내려받아 full·patch archive와 함께 asset diff archive를 발행하고, 히스토리에 `diffPackages`로 기록합니다. 러너는 설치 전에 diff archive 자체를 검증합니다: 공유 asset은 빠져 있고, 새 asset은 실려 있으며, 삭제 manifest(`hotcodepush.json`)가 업데이트에서 사라진 asset을 지목하는지 확인합니다.
   - `1.4.1 → 1.4.2` — 베이스를 실행 중인 클라이언트가 `01-update-from-installed`로 업데이트를 설치하며, diff archive만 내려받습니다. 병합된 내용물이 릴리스된 package hash를 그대로 재현해야 하므로, 이 성공이 곧 삭제와 덮어쓰기가 기기에서 실제로 수행되었다는 증거가 됩니다.
   - 바이너리에서 `1.4.2` 설치 — diff 릴리스가 그대로 있는 상태에서, 바이너리부터 다시 시작하는 클라이언트는 설치된 업데이트가 없으므로 diff가 발행된 적 없다는 듯 patch archive로 설치합니다.
   - `1.4.3 → 1.4.4` — 실려 있는 asset이 손상된 diff는 다운로드와 병합까지 진행되지만 package 검증에 실패하고, patch archive로 fallback합니다. asset 쪽 실패이므로, 모든 asset을 실은 patch archive에는 책임이 없기 때문입니다.
   - `1.4.5 → 1.4.6` — 번들 patch가 manifest에 약속되지 않은 번들을 복원하는 diff는 두 archive가 바이트 단위로 공유하는 부분에서 실패한 것이므로, patch archive를 건너뛰고 full archive를 내려받습니다.
   - `1.4.7 → 1.4.8` — 삭제할 파일을 지목하지 않는 manifest는 CLI가 모든 릴리스에 그 키를 쓰기 때문에 병합을 통과시키지 않고 거부합니다. 이 역시 asset 쪽 실패이므로 다음 단은 patch archive입니다.

diff 설치와 그 fallback들 역시 같은 내용을 설치하므로, 모든 시나리오가 내려받은 archive를 다시 검증합니다: diff 설치는 `[asset-diff]`, diff가 서빙할 수 없는 클라이언트는 `[binary-patch]`, asset 쪽 fallback은 `[asset-diff, binary-patch]`, 번들 쪽 fallback은 `[asset-diff, full]`입니다. 또한 모든 시나리오가 앱의 `onUpdateArchiveResult` 콜백이 전달받은 결과를 시도별 archive와 fallback 사유까지 검증합니다: 준비 단계에서 주입되는 프로브가 결과를 mock 서버에 요청으로 보고하므로, 설치에 뒤따르는 재시작이 결과를 지우지 못합니다.

## 아키텍처

```
e2e/
├── run.ts                  # 메인 오케스트레이션 스크립트
├── config.ts               # 경로, 포트, 호스트 설정
├── tsconfig.json
├── mock-server/
│   └── server.ts           # 플랫폼별 Express 정적 파일 서버 (18081/18082), 모든 요청 기록
├── templates/
│   └── code-push.config.local.ts  # 파일시스템 기반 CodePush 설정
├── helpers/
│   ├── prepare-config.ts   # App.<platform>.tsx 작성(호스트, E2E 버튼, archive 결과 프로브), 설정 복사
│   ├── prepare-bundle.ts   # code-push CLI로 번들 생성
│   ├── build-app.ts        # iOS/Android Release 빌드
│   ├── artifact-storage.ts # CLI가 번들과 릴리스 히스토리를 저장한 위치 검증
│   ├── download-order.ts   # 서버 요청 기록을 앱이 내려받은 archive 순서로 변환
│   ├── binary-patch-fixtures.ts  # 베이스 번들 추출과 손상된 patch archive
│   ├── binary-patch-phase.ts     # 바이너리 패치 시나리오 매트릭스
│   ├── asset-diff-fixtures.ts    # 발행된 diff archive 검증과 손상 픽스처
│   ├── asset-diff-phase.ts       # Asset diff 시나리오 매트릭스
│   └── embedded-bundle-export.ts # export 훅이 바이너리에 담긴 번들을 내보냈는지 검증
├── flows/                  # Phase 1: 기본 플로우
├── flows-rollback/         # Phase 2: 바이너리로 롤백
├── flows-partial-rollback/ # Phase 3: 부분 롤백 (v1.0.2 → v1.0.1)
├── flows-optional/         # Phase 4: optional 설치 모드 검증
├── flows-binary-patch/     # Phase 6: 바이너리 패치 설치와 fallback
├── flows-asset-diff/       # Phase 7: 설치된 업데이트 위에 asset diff 설치
└── scripts/
    └── sleep.js            # runScript 대기 헬퍼
```

### Mock 서버

실제 CodePush 서버 대신, 로컬 Express 서버가 다음을 서빙합니다:
- **번들**: `mock-server/data/{platform}/bundles/{platform}/{identifier}/full-bundle/{packageHash}`와 `mock-server/data/{platform}/bundles/{platform}/{identifier}/{artifactType}/{targetBinaryVersion}/`
- **릴리스 히스토리**: `mock-server/data/{platform}/histories/{platform}/{identifier}/{version}.json`

플랫폼마다 서빙 루트를 따로 두어서, 두 플랫폼을 함께 실행하더라도 한쪽이 시나리오 사이에 데이터를 비울 때 다른 쪽 데이터가 함께 지워지지 않습니다.

`code-push.config.local.ts` 템플릿은 모든 CLI 작업(업로드, 히스토리 읽기/쓰기)을 로컬 파일시스템으로 라우팅하며, 앱의 `CODEPUSH_HOST`는 mock 서버를 가리키도록 패치됩니다. 업로더가 전달한 artifact metadata로 스토리지 키를 만들므로 archive 파일명에 의존하지 않습니다.

서버는 응답한 모든 요청을 기록합니다. 러너는 이 기록을 되읽어, 화면으로는 구분할 수 없는 것 — 앱이 어떤 업데이트 archive를 어떤 순서로 내려받았는지, 그리고 앱의 `onUpdateArchiveResult` 콜백이 무엇을 전달받았는지 — 를 검증합니다. 콜백 결과는 주입된 프로브가 별도의 요청으로 보고합니다.

`E2E_ARTIFACT_LOG_PATH`가 주어지면 템플릿은 저장한 모든 artifact도 (서빙 디렉터리 바깥에) 기록하며, 러너는 이를 되읽어 번들과 릴리스 히스토리가 metadata 기반 경로에 저장되는지 검증합니다.

### 릴리스 마커

동일한 소스 코드로 여러 릴리스(예: v1.0.1과 v1.0.2)를 생성하면 번들 JavaScript의 해시가 동일해져 CodePush가 같은 업데이트로 인식합니다. 이를 방지하기 위해 러너는 각 릴리스 전에 `App.<platform>.tsx`에 `console.log("E2E_MARKER_{version}")`를 주입합니다. 이 코드는 미니피케이션 후에도 유지되어 고유한 번들 해시를 생성합니다.

## 문제 해결

- **iOS 빌드 시 서명 오류**: setup 스크립트가 `SUPPORTED_PLATFORMS = iphonesimulator`를 설정하고 코드 서명을 비활성화합니다. `scripts/setupExampleApp`으로 예제 앱이 설정되었는지 확인하세요.
- **Speedrun이 앱을 찾지 못함**: 실행 전에 시뮬레이터/에뮬레이터가 부팅되어 있는지 확인하세요. iOS의 경우 스크립트가 부팅된 시뮬레이터를 자동 감지합니다.
- **Android 네트워크 오류**: Android 에뮬레이터는 호스트 머신의 localhost에 접근하기 위해 `10.0.2.2`를 사용합니다. 설정에서 자동으로 처리됩니다. adb로 연결한 실기기에는 이 별칭이 없으므로, 러너가 mock 서버 포트를 기기로 포워딩(`adb reverse`)하고 앱이 기기 자신의 localhost를 보도록 합니다. 두 기본값 모두 `E2E_ANDROID_MOCK_SERVER_HOST`로 덮어쓸 수 있습니다.
- **업데이트가 적용되지 않음**: Mock 서버가 실행 중인지(iOS는 18081, 안드로이드는 18082), `mock-server/data/{platform}/`에 예상되는 번들과 히스토리 파일이 있는지 확인하세요.
