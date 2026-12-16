# Local Graph Studio

개인용 Orca 코드 그래프 뷰어. 외부 패키지·네트워크 호출 없이 별도 작성했습니다.

## 실행

```sh
orca plugin validate /Users/casentino/orca/projects/orca-plugin/graph-studio --json
orca plugin test /Users/casentino/orca/projects/orca-plugin/graph-studio --json
orca plugin check /Users/casentino/orca/projects/orca-plugin/graph-studio --json
orca plugin dev load /Users/casentino/orca/projects/orca-plugin/graph-studio --json
```

마지막 명령은 권한 승인을 요청합니다. 검토 후 Orca가 출력한 정확한 승인 명령을 사용하세요. 승인 후 `orca plugin open local.graph-studio --panel graph-studio --json`으로 엽니다.

현재 프로젝트의 graphify-out/graph.json을 읽거나 JSON 파일을 가져옵니다. 예제 버튼으로 데이터를 확인할 수 있습니다.

## 구현

커뮤니티 배치, 심볼·파일 검색, 언어·커뮤니티·추론 관계 필터, 1–3 hop 연결·역방향 영향 범위, 메타데이터, 핀, 방향을 무시한 최단 경로, 연결 수 기준 검토 후보, 컨텍스트 생성 및 SVG 저장.

프로젝트 읽기는 700 KB, 직접 가져오기는 20 MB 한도입니다. 최대 20,000개 노드·100,000개 관계를 받아 화면에는 350개 노드·1,800개 관계까지만 그립니다. 검색·탐색은 전체 인덱스를 사용합니다. 변경 후 다시 읽어야 합니다.

## 0.2.0

현재 워크스페이스에서 로컬 graphify 실행 파일로 전체·증분 분석을 실행합니다. 에디터에서 graph.json을 열면 문서 변경을 반영합니다. 폴더·관계 필터와 소스 열기, PNG 저장, 질문 유형 선택, 새 Codex에서 컨텍스트 열기를 제공합니다. Codex 전송은 사용자가 확인할 때 실행되며 에이전트의 모델 제공자 설정을 따릅니다.

워커는 workspace:read, workspace:write, agent:read, agent:launch, terminal:send 권한을 요청합니다. 에이전트를 선택해 초안을 입력하거나 전송할 수 있습니다. 수동으로 프로젝트를 읽은 패널은 그래프 파일의 변경과 MCP 탐색 요청을 확인합니다. 로컬 stdio MCP는 실행 디렉터리의 그래프를 읽습니다. MCP 실행 파일 경로는 이 컴퓨터의 설치 위치를 사용합니다.

커뮤니티가 다른 추론 관계와 내부 관계 비율, import 순환, 연결 수 상위 심볼을 표시합니다. 연결과 영향 범위는 단계별로 배치합니다. 노드 5,000개 초과 시 커뮤니티 단위로 요약합니다. 렌더러는 SVG를 사용합니다. 워커의 직접 읽기는 700 KB로 제한되므로 큰 파일은 가져오기를 사용하세요. Orca의 소스 열기 API는 파일 위치만 받습니다.

검증 범위는 Orca 정적 검사와 그래프 엔진 테스트입니다. 에이전트 전송과 현재 Orca 인스턴스 안의 패널 동작은 실행 승인이 필요합니다.
