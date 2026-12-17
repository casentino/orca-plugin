# Local Graph Studio

혼자 로컬에서 쓰는 Orca 코드 그래프 플러그인입니다.

## 무엇을 가져왔고 무엇을 직접 만들었나

| 부분 | 출처 |
| --- | --- |
| 화면(`studio-ui/src`의 컴포넌트·CSS·타입 정의) | [graphify-studio](https://github.com/adamrussak/graphify-studio) `d5abecf`에서 복사 (MIT, `studio-ui/LICENSE`) |
| Orca 연결부(`studio-ui/src/bridge/index.ts`) | 직접 작성 |
| 그래프 엔진·워커·MCP(`src`) | 직접 작성, 외부 패키지 없음 |

화면은 복사한 소스를 고쳐 빌드합니다. 원본의 Community Map은 알아보기 어려워 뺐고, 기능 탭이 먼저 열립니다. 빌드 결과에 네트워크를 호출하는 코드는 없습니다. 원본을 자동으로 따라가지 않으므로 화면을 갱신하려면 변경 내용을 읽고 직접 복사합니다.

## 설치

private 레포라 그 컴퓨터의 Git이 이 레포를 읽을 수 있어야 합니다. 그래프 분석에는 `graphify`가 필요합니다.

```sh
uv tool install graphifyy==0.9.130
orca plugin install git@github.com:casentino/orca-plugin.git --ref main
```

처음에는 `approval_required`와 함께 승인 명령이 나옵니다. 내용을 확인하고 그 명령을 실행합니다. 업데이트는 `orca plugin update casentino.graph-studio`입니다. `--ref main`을 빼면 설치한 커밋에 고정되어 업데이트되지 않습니다. GitHub 계정을 여러 개 쓰는 컴퓨터에서는 `github.com` 대신 `~/.ssh/config`의 호스트 이름을 씁니다.

0.11.0부터는 패널이나 창이 열려 있는 동안 1시간에 한 번 위 명령을 스스로 실행합니다. Orca의 자동 업데이트는 카탈로그로 설치한 플러그인에만 적용되기 때문입니다. `main`에 푸시한 코드가 묻지 않고 설치되며, 새 버전이 더 많은 권한을 요청하면 설치하지 않고 **도구** 맨 아래에 알립니다. 같은 곳에서 끄거나 바로 확인할 수 있습니다. 폴더로 설치했거나 개발 중인 플러그인은 건드리지 않습니다.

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
- **백엔드 연결(Django·FastAPI)**: Sync와 Scan 뒤에 `src/backend.py`가 Python 파일을 한 번 더 읽어 graphify가 빠뜨리는 연결을 더합니다. 코드는 파싱만 하고 실행하지 않습니다. 결과는 `graph.json` 옆의 `backend.json`에 따로 저장합니다.
  - `routes_to` API 주소 → 처리 함수. `POST /api/orders/`처럼 주소로 검색할 수 있습니다. Django URL, DRF 라우터, FastAPI 외에 `{("GET", "/v1/status"): 함수}` 형태의 주소표(AWS Lambda)도 읽습니다.
  - `depends_on` FastAPI `Depends`, `enqueues` Celery·`BackgroundTasks`·`on_commit`, `schedules` Celery beat
  - `triggers` 모델 → signal 핸들러, `sends_signal` 직접 만든 signal, `related_to` 모델 간 관계, `queries` 함수 → 모델
  - `calls_api` HTTP 호출 → API 주소. 주소 문자열로 짝지은 추정이라 INFERRED로 표시하고, 후보가 둘 이상이면 호출한 코드와 가장 가까운 폴더의 것을 고르고, 그래도 정해지지 않으면 잇지 않습니다. 테스트의 `client.get(...)`과 Django `reverse("이름")`도 여기에 들어갑니다.
- **기능**: 프로젝트를 일하는 단위로 나눠 보는 탭입니다. Sync와 Scan 뒤에 `src/features.py`가 그래프와 일부 파일을 글자로만 읽어 만들고, AI를 쓰지 않습니다. 예전 그래프는 탭을 처음 열 때 나눕니다.
  - 서버(Django·FastAPI)는 **도메인**, iOS·Android·React Native는 **지면**, 프론트 monorepo는 **워크스페이스 → 페이지**, 단독 프론트는 **라우터 페이지**로 나눕니다.
  - 하나를 고르면 그것을 가운데 두고 **들어오는 호출**과 **나가는 호출**을 도메인 단위로 보여줍니다. 이름을 누르면 어떤 함수를 어디서 부르는지, 표적 버튼을 누르면 그 도메인이 가운데로 옵니다. import만 하는 관계, API 주소 연결, 테스트는 세지 않습니다. 이름으로 짐작한 호출은 **추정**으로 표시합니다.
  - API 주소, 코드 파일, 테스트, import까지 포함한 관계는 아래에 접혀 있습니다.
  - 합쳐 보기에서는 레포별 요약만 읽으므로 흐름 탭으로는 열 수 없는 큰 조합도 볼 수 있습니다. 레포 사이의 API 연결은 아직 없습니다.
- **흐름**: 코드 하나에서 시작해 그것이 실행하는 것만, 코드에 적힌 순서대로 위에서 아래로 보여주는 탭입니다. 검색 결과를 고르거나, 기능 탭의 흐름 버튼이나 코드 상세의 **흐름**을 눌러 시작합니다.
  - **누가 쓰나**를 누르면 반대로 그 코드에 닿는 API 주소와 화면까지 거슬러 올라갑니다.
  - 로그인 확인, 예외, 유틸처럼 여러 곳에서 쓰는 공통 코드는 접어 두고 이름만 보여줍니다. 폴더·파일 이름과 부르는 파일 수로 고르므로 틀릴 수 있습니다.
  - 줄마다 종류(처리·서비스·모델 등, 파일 경로로 추정)와 도메인이나 지면을 표시합니다. 같은 코드가 또 나오면 **펼친 곳 보기**로 건너뜁니다.
  - 타입으로만 쓰는 것, 콜백이나 설정 문자열로 정해지는 호출은 빠질 수 있습니다.
- **관련 테스트**: 코드나 API 주소를 고르면 오른쪽에 그것을 실행하는 테스트를 가까운 순서로 보여줍니다. **Ask / Send**로 보내는 내용에도 들어갑니다. pytest fixture로만 이어지는 테스트는 빠질 수 있습니다.
- **질문으로 찾기**: 검색창에 `아이콘은 어디서 검색해?`처럼 문장으로 쓰면 이름과 코드 설명(docstring)에서 가까운 코드를 찾습니다. 낱말을 비교하는 방식이고 AI를 쓰지 않습니다. 영어 한 낱말은 예전처럼 이름과 파일로 찾습니다.
- **합쳐 보기**: 위쪽의 **합치기**에서 프로젝트를 2~12개 고르면 한 그래프로 보여주고, 서비스 사이의 API 호출과 Celery 태스크를 잇습니다. 최근 5개 조합은 프로젝트 목록에 남습니다. 이 버튼은 원본 화면에 없던 것입니다.
- **자동 Sync**: 한 번이라도 Scan이나 Sync를 한 Git 프로젝트는, 화면에 떠 있는 동안 코드 파일이나 커밋이 바뀌면 편집이 멈춘 뒤 스스로 Sync합니다. Git이 아닌 폴더는 직접 Sync합니다.
- 심볼이 5,000개를 넘으면 커뮤니티 단위로 그리고, 커뮤니티를 고르면 심볼을 보여 줍니다.
- **별도 창으로 보기**: 패널 위쪽의 새 창 버튼(↗)이나 명령 팔레트의 **Graph Studio: 새 창으로 열기**를 누릅니다. 다른 프로젝트를 더 열면 같은 창에 탭으로 추가되고, 각 탭은 자기 프로젝트를 계속 보여줍니다. Orca 워크스페이스 목록에 `Graph Studio` 폴더가 하나 추가됩니다. 이 버튼은 원본 화면에 없던 것입니다.
- **워크트리 우클릭으로 열기**: Orca에는 플러그인이 우클릭 메뉴를 추가하는 API가 없어, **다음에서 열기** 메뉴에 앱으로 한 번 등록해 씁니다. 워크트리를 우클릭하고 **다음에서 열기 → 앱 맞춤설정...** 에서 앱을 추가한 뒤, 메뉴 라벨에 `Graph Studio`, 터미널 명령에 `/Users/<사용자>/.local/share/local-graph-studio/app/open-graph`를 넣습니다. 이 스크립트와 MCP 서버는 플러그인이 켜질 때 그 폴더로 복사되므로 업데이트해도 경로가 같습니다. 설치 직후에는 패널을 한 번 열어야 생깁니다.
- Orca가 편집기 탭의 ID를 알려주지 않아, 탭을 창으로 옮길 때 Orca의 로컬 DB(`profile-state.db`)를 읽기 전용으로 조회합니다. Orca 업데이트로 저장 형식이 바뀌면 단독 창 대신 `Graph Studio` 폴더 창이 열립니다.
- **도구**: 위쪽 렌치 버튼을 누르면 `extract` 말고 다른 graphify 명령을 골라 씁니다.
  - 조회: 바꾸면 영향받는 곳, 부르는 곳, 테스트, 두 코드 사이의 연결, 호출 순서, 파일 목차, 순환 import 등. 결과의 `파일:줄`을 누르면 그 파일이 열립니다. API 주소와 `Depends` 연결까지 넣은 그래프에서 찾으므로 터미널에서 graphify를 직접 쓸 때보다 많이 나옵니다.
  - 내보내기: 웹 문서(호출 흐름, 지도, 폴더 트리), Obsidian, 위키, GraphML, Neo4j. 프로젝트 밖 `~/.local/share/local-graph-studio/` 아래에 만듭니다. 웹 문서는 열 때 화면용 스크립트를 외부 사이트(jsdelivr, unpkg, d3js.org)에서 받습니다.
  - PR 현황: `gh`로 GitHub에서 읽기만 합니다.
  - AI로 묶음 이름 짓기: 누를 때만 실행됩니다. 묶음마다 함수·클래스·파일 이름을 최대 12개씩 고른 계정의 Claude로 보내고, 코드 본문은 보내지 않습니다. 이름은 Sync로 묶음 번호가 바뀌어도 코드를 따라갑니다.
  - 빼 둔 것: 레포나 에이전트 설정을 고치는 명령(`install`, `hook`, `claude install` 등), 외부 서버로 그래프를 보내는 명령(`--push`), 문서까지 AI로 읽는 `extract`, matplotlib이 필요한 `export svg`.
- **Ask / Send**는 에이전트 터미널에만 보냅니다. 일반 셸에는 보내지 않고, 에이전트가 답변이나 승인을 기다리는 중이면 거부합니다. 전송한 내용은 그 에이전트의 모델 제공자로 갑니다.
- `graph.json`을 열 때 Local Graph Studio 에디터를 고르면 그 파일을 바로 봅니다.
- MCP(`graphify_focus_node`, `graphify_show_path`, `graphify_show_community`)로 조회하면 열린 패널이 몇 초 안에 그 위치로 이동합니다. MCP 실행 경로는 이 컴퓨터의 절대 경로입니다.

## 한계

- 이 컴퓨터의 워크스페이스만 지원합니다(SSH·원격 제외).
- Orca의 파일 열기 API에 줄 번호가 없어, 파일을 연 뒤 이동할 줄을 알려 줍니다.
- 그래프 파일은 300 MB까지 읽습니다. 합쳐 볼 때 흐름·연결·검색은 합계 200 MB, 심볼 20만 개까지이고 기능 탭에는 이 제한이 없습니다.
- 백엔드 연결은 코드에 적힌 것만 찾습니다. 실행 중에 만들어지는 주소나 설정값으로 정해지는 태스크 이름은 빠지거나 `{이름}`으로 보입니다.
- MCP는 합친 그래프가 아니라 에이전트가 있는 프로젝트의 그래프만 조회합니다.
