# Local Graph Studio

혼자 로컬에서 쓰는 Orca 코드 그래프 플러그인입니다.

## 무엇을 가져왔고 무엇을 직접 만들었나

| 부분 | 출처 |
| --- | --- |
| 화면(`studio-ui/src`의 컴포넌트·CSS·타입 정의) | [graphify-studio](https://github.com/adamrussak/graphify-studio) `d5abecf`에서 복사 (MIT, `studio-ui/LICENSE`) |
| Orca 연결부(`studio-ui/src/bridge/index.ts`) | 직접 작성 |
| 그래프 엔진·배치·워커·MCP(`src`) | 직접 작성, 외부 패키지 없음 |

화면은 원본과 같은 소스로 빌드합니다. 빌드 결과에 네트워크를 호출하는 코드는 없습니다. 원본을 자동으로 따라가지 않으므로 화면을 갱신하려면 변경 내용을 읽고 직접 복사합니다.

## 설치

private 레포라 그 컴퓨터의 Git이 이 레포를 읽을 수 있어야 합니다. 그래프 분석에는 `graphify`가 필요합니다.

```sh
uv tool install graphifyy==0.9.130
orca plugin install git@github.com:casentino/orca-plugin.git
```

처음에는 `approval_required`와 함께 승인 명령이 나옵니다. 내용을 확인하고 그 명령을 실행합니다. 업데이트는 `orca plugin update casentino.graph-studio`입니다. GitHub 계정을 여러 개 쓰는 컴퓨터에서는 `github.com` 대신 `~/.ssh/config`의 호스트 이름을 씁니다.

## 개발

```sh
cd studio-ui && npm ci --ignore-scripts && npm run build   # ../studio 생성
cd .. && orca plugin test . --json && orca plugin check . --json
orca plugin dev load "$PWD" --json    # 폴더를 연결하면 저장할 때마다 다시 불러옵니다
```

`studio`는 빌드 결과지만 Orca가 레포에서 바로 읽으므로 커밋합니다. 새 버전을 내려면 `orca-plugin.json`의 `version`을 올리고 푸시합니다.

## 사용

- **Scan** 전체 분석(`graphify extract --force`), **Sync** 바뀐 파일만 분석(`graphify extract`), **Reload** 저장된 그래프 다시 읽기. 둘 다 `--code-only`라 LLM을 쓰지 않고, API 키가 없는 환경으로 실행합니다. 버튼 설명에 보이는 명령은 원본 문구입니다.
- 결과는 `~/.local/share/local-graph-studio/projects/<이름>-<경로 해시>/graphify-out/`에 저장하며 프로젝트 안에는 쓰지 않습니다. 여기에 없으면 프로젝트의 기존 `graphify-out/graph.json`을 읽기만 합니다.
- 심볼이 5,000개를 넘으면 커뮤니티 단위로 그리고, 커뮤니티를 고르면 심볼을 보여 줍니다.
- **별도 창으로 보기**: 패널 위쪽의 새 창 버튼(↗)이나 명령 팔레트의 **Graph Studio: 새 창으로 열기**를 누릅니다. 다른 프로젝트를 더 열면 같은 창에 탭으로 추가되고, 각 탭은 자기 프로젝트를 계속 보여줍니다. Orca 워크스페이스 목록에 `Graph Studio` 폴더가 하나 추가됩니다. 이 버튼은 원본 화면에 없던 것입니다.
- **워크트리 우클릭으로 열기**: Orca에는 플러그인이 우클릭 메뉴를 추가하는 API가 없어, **다음에서 열기** 메뉴에 앱으로 한 번 등록해 씁니다. 워크트리를 우클릭하고 **다음에서 열기 → 앱 맞춤설정...** 에서 앱을 추가한 뒤, 메뉴 라벨에 `Graph Studio`, 터미널 명령에 `/Users/<사용자>/.local/share/local-graph-studio/app/open-graph`를 넣습니다. 이 스크립트와 MCP 서버는 플러그인이 켜질 때 그 폴더로 복사되므로 업데이트해도 경로가 같습니다. 설치 직후에는 패널을 한 번 열어야 생깁니다.
- Orca가 편집기 탭의 ID를 알려주지 않아, 탭을 창으로 옮길 때 Orca의 로컬 DB(`profile-state.db`)를 읽기 전용으로 조회합니다. Orca 업데이트로 저장 형식이 바뀌면 단독 창 대신 `Graph Studio` 폴더 창이 열립니다.
- **Ask / Send**는 에이전트 터미널에만 보냅니다. 일반 셸에는 보내지 않고, 에이전트가 답변이나 승인을 기다리는 중이면 거부합니다. 전송한 내용은 그 에이전트의 모델 제공자로 갑니다.
- `graph.json`을 열 때 Local Graph Studio 에디터를 고르면 그 파일을 바로 봅니다.
- MCP(`graphify_focus_node`, `graphify_show_path`, `graphify_show_community`)로 조회하면 열린 패널이 몇 초 안에 그 위치로 이동합니다. MCP 실행 경로는 이 컴퓨터의 절대 경로입니다.

## 한계

- 이 컴퓨터의 워크스페이스만 지원합니다(SSH·원격 제외).
- Orca의 파일 열기 API에 줄 번호가 없어, 파일을 연 뒤 이동할 줄을 알려 줍니다.
- 그래프 파일은 200 MB까지 읽습니다.
