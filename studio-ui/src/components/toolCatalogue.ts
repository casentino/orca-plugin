// Written for this plugin: every graphify command the Tools panel offers, in words.
export interface ToolField {
  key: string;
  label: string;
  /** Without one, a symbol or file picked from the graph. */
  kind?: 'text' | 'long' | 'number' | 'secret' | 'flag' | 'choice';
  hint?: string;
  of?: Array<[value: string, label: string]>;
  /** A choice that can also be typed: what to call that. */
  other?: string;
}
export interface Tool {
  id: string;
  label: string;
  about: string;
  fields?: ToolField[];
  options?: ToolField[];
  opens?: 'page' | 'folder' | 'file';
  /** What it changes or sends away. It runs only once the person has agreed to this. */
  asks?: string;
  /** The graph on screen is another one afterwards. */
  fresh?: boolean;
}

const AGENTS = ['claude', 'codex', 'cursor', 'gemini', 'opencode', 'kilo', 'aider', 'amp', 'copilot', 'vscode', 'claw', 'droid', 'trae', 'trae-cn', 'antigravity', 'hermes', 'kiro', 'pi', 'devin', 'codebuddy'];
const PLATFORMS = ['claude', 'codex', 'opencode', 'kilo', 'aider', 'copilot', 'claw', 'droid', 'trae', 'trae-cn', 'hermes', 'kiro', 'pi', 'codebuddy', 'antigravity', 'kimi', 'minimax', 'amp', 'agents', 'devin', 'gemini', 'cursor'];
// graphify leaves these out unless asked for at its own installation.
const needs = (name: string): string => `graphify에 ${name}가 더 있어야 하고, 없으면 설치 명령을 알려줍니다.`;
const login: ToolField[] = [
  { key: 'user', label: '사용자', kind: 'text' },
  { key: 'password', label: '비밀번호 (저장하지 않음)', kind: 'secret' }
];
const symbol: ToolField = { key: 'node', label: '함수·클래스·API 주소' };
const fromTo: ToolField[] = [
  { key: 'node', label: '시작' },
  { key: 'to', label: '도착' }
];
export const file: ToolField = { key: 'node', label: '파일' };
export const GROUPS: Array<{ name: string; tools: Tool[] }> = [
  {
    name: '코드 하나 살펴보기',
    tools: [
      { id: 'affected', label: '바꾸면 영향받는 곳', about: '이 코드를 고치면 영향을 받을 수 있는 코드를 거슬러 찾습니다.', fields: [symbol], options: [{ key: 'depth', label: '몇 단계까지', kind: 'number', hint: '4' }] },
      { id: 'def', label: '정의된 곳', about: '이 이름이 정의된 파일과 줄을 찾습니다.', fields: [symbol] },
      { id: 'callers', label: '부르는 곳', about: '이 코드를 호출하는 줄을 모두 찾고, 글자 검색 결과와 비교합니다.', fields: [symbol], options: [{ key: 'depth', label: '몇 단계까지', kind: 'number', hint: '1' }] },
      { id: 'callees', label: '안에서 부르는 것', about: '이 코드가 호출하는 것을 찾습니다.', fields: [symbol] },
      { id: 'tests', label: '테스트', about: '이 코드를 직접 부르는 테스트의 위치를 찾습니다.', fields: [symbol] },
      { id: 'explain', label: '연결 설명', about: '이 코드가 무엇과 어떻게 연결되는지 글로 보여줍니다.', fields: [symbol], options: [{ key: 'all', label: '연결을 모두 보여주기 (원래는 20개)', kind: 'flag' }] }
    ]
  },
  {
    name: '둘 사이와 파일',
    tools: [
      { id: 'path', label: '가장 짧은 연결', about: '두 코드가 어떻게 이어지는지 찾습니다. API 주소와 모델 사이도 됩니다.', fields: fromTo, options: [{ key: 'undirected', label: '방향을 따지지 않기', kind: 'flag' }] },
      { id: 'chain', label: '호출 순서', about: '시작에서 도착까지 호출만 따라갑니다. 줄마다 실제 코드가 나옵니다.', fields: fromTo },
      { id: 'importers', label: '이 파일을 쓰는 파일', about: '이 파일을 import하는 파일을 찾습니다.', fields: [file] },
      { id: 'outline', label: '파일 목차', about: '파일에 든 함수와 클래스를 줄 번호와 함께 보여줍니다.', fields: [file] },
      { id: 'query', label: '낱말로 주변 모으기', about: '낱말이 든 코드와 그 주변을 모읍니다. 코드 이름에 쓰인 영어 낱말로 찾으세요.', fields: [{ key: 'text', label: '찾을 낱말', kind: 'text', hint: 'payment refund' }], options: [{ key: 'seed', label: '여기서 시작' }, { key: 'depth', label: '몇 단계까지', kind: 'number', hint: '2' }, { key: 'budget', label: '답의 최대 토큰', kind: 'number', hint: '2000' }, { key: 'context', label: '이 종류의 연결만', kind: 'text', hint: 'call' }, { key: 'dfs', label: '한 갈래를 깊게 따라가기', kind: 'flag' }] },
      { id: 'section', label: '문서의 한 절', about: 'Markdown 문서에서 제목 하나와 그 아래 글을 보여줍니다. AI로 문서 읽기를 먼저 해야 나옵니다.', fields: [{ key: 'text', label: '제목', kind: 'text', hint: 'docs/api.md#인증' }], options: [{ key: 'chars', label: '최대 글자 수', kind: 'number', hint: '8000' }] }
    ]
  },
  {
    name: '프로젝트 전체',
    tools: [
      { id: 'god-nodes', label: '가장 많이 연결된 코드', about: '연결이 많은 순서로 보여줍니다.', options: [{ key: 'top', label: '몇 개', kind: 'number', hint: '30' }] },
      { id: 'cycles', label: '순환 import', about: '서로를 import하며 도는 파일 묶음을 찾습니다.', options: [{ key: 'length', label: '한 바퀴의 최대 파일 수', kind: 'number', hint: '5' }, { key: 'top', label: '몇 개', kind: 'number', hint: '20' }] },
      { id: 'diagnose', label: '그래프 점검', about: '그래프에 빠지거나 겹친 연결이 있는지 봅니다.', options: [{ key: 'examples', label: '보여줄 예의 수', kind: 'number', hint: '5' }] },
      { id: 'benchmark', label: '토큰 절약량', about: '코드를 통째로 읽을 때와 그래프를 쓸 때의 토큰 수를 어림해 비교합니다.' },
      { id: 'recluster', label: '묶음 다시 나누기', about: 'Risk Radar의 코드 묶음을 처음부터 다시 나눕니다. AI는 쓰지 않습니다.', fresh: true },
      { id: 'check-update', label: '다시 읽을 문서', about: 'git 훅이 다시 읽어야 한다고 표시해 둔 문서가 있는지 봅니다.' }
    ]
  },
  {
    name: '내보내기',
    tools: [
      { id: 'callflow', label: '호출 흐름 문서', about: '묶음별 호출 흐름도와 표를 담은 웹 문서를 만듭니다.', opens: 'page' },
      { id: 'html', label: '지도', about: '브라우저에서 여는 지도를 만듭니다.', opens: 'page', options: [{ key: 'limit', label: '그릴 최대 코드 수', kind: 'number', hint: '5000' }] },
      { id: 'tree', label: '폴더 트리', about: '폴더, 파일, 함수를 펼쳐 보는 웹 문서를 만듭니다.', opens: 'page' },
      { id: 'obsidian', label: 'Obsidian', about: '코드마다 노트 한 개씩 든 Obsidian 보관함을 만듭니다. 노트가 수천 개일 수 있습니다.', opens: 'folder' },
      { id: 'wiki', label: '위키', about: '묶음마다 Markdown 글을 만듭니다.', opens: 'folder' },
      { id: 'graphml', label: 'GraphML', about: 'Gephi나 yEd에서 여는 파일을 만듭니다.', opens: 'file' },
      { id: 'neo4j', label: 'Neo4j', about: 'Neo4j에 넣는 Cypher 파일을 만듭니다. 서버로 보내지는 않습니다.', opens: 'file' },
      { id: 'falkordb', label: 'FalkorDB', about: 'FalkorDB에 넣는 Cypher 파일을 만듭니다. 서버로 보내지는 않습니다.', opens: 'file' },
      { id: 'svg', label: 'SVG 그림', about: `그래프 전체를 그림 한 장으로 만듭니다. 큰 프로젝트에서는 오래 걸립니다. ${needs('matplotlib')}`, opens: 'file' },
      { id: 'graph-json', label: 'graph.json', about: '지금 보는 그래프를 파일로 줍니다. 여러 프로젝트를 합쳤으면 합친 그래프입니다.', opens: 'file' },
      { id: 'neo4j-push', label: 'Neo4j에 넣기', about: `그래프를 Neo4j 서버에 바로 넣습니다. ${needs('neo4j')}`, asks: '함수·클래스·파일 이름과 연결을 아래 주소의 서버로 보냅니다.', fields: [{ key: 'uri', label: '서버 주소', kind: 'text', hint: 'bolt://localhost:7687' }], options: login },
      { id: 'falkordb-push', label: 'FalkorDB에 넣기', about: `그래프를 FalkorDB 서버에 바로 넣습니다. ${needs('falkordb')}`, asks: '함수·클래스·파일 이름과 연결을 아래 주소의 서버로 보냅니다.', fields: [{ key: 'uri', label: '서버 주소', kind: 'text', hint: 'falkordb://localhost:6379' }], options: login }
    ]
  },
  {
    name: '다시 읽기',
    tools: [
      { id: 'extract', label: '읽는 방법 바꾸기', about: '무엇을 읽고 뺄지 정해서 프로젝트를 다시 읽습니다. 뺄 경로와 .gitignore 설정은 다음 Sync에도 그대로 쓰입니다.', fresh: true, options: [{ key: 'exclude', label: '뺄 경로 (쉼표로 여러 개)', kind: 'text', hint: 'legacy/, **/migrations/' }, { key: 'workers', label: '동시에 쓸 CPU 수', kind: 'number' }, { key: 'gitignore', label: '.gitignore에 적힌 파일도 읽기', kind: 'flag' }, { key: 'cargo', label: 'Rust Cargo.toml의 의존 관계도 읽기', kind: 'flag' }, { key: 'force', label: '처음부터 모두 다시 읽기', kind: 'flag' }, { key: 'reset', label: '전에 정한 뺄 경로·.gitignore 설정 지우기', kind: 'flag' }] },
      { id: 'documents', label: 'AI로 문서 읽기', about: '문서, PDF, 그림까지 AI로 읽어 그래프에 더합니다. 한 번 읽은 내용은 Sync해도 남습니다.', fresh: true, asks: '이 프로젝트의 문서·PDF·그림 내용을 아래에 고른 AI 서비스로 보냅니다. 문서가 많으면 사용량이 크게 듭니다.', options: [{ key: 'backend', label: 'AI 서비스', kind: 'choice', of: [['', 'Claude Code 계정'], ['claude', 'Claude API'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['deepseek', 'DeepSeek'], ['kimi', 'Kimi'], ['ollama', 'Ollama (이 컴퓨터)']], other: '직접 등록한 서비스 이름' }, { key: 'key', label: 'API 키 (저장하지 않음)', kind: 'secret' }, { key: 'model', label: '모델', kind: 'text', hint: 'haiku' }, { key: 'budget', label: '한 번에 보낼 최대 토큰', kind: 'number', hint: '60000' }, { key: 'parallel', label: '동시에 보낼 수', kind: 'number', hint: '4' }, { key: 'seconds', label: '답을 기다릴 시간(초)', kind: 'number', hint: '600' }, { key: 'deep', label: '추정 연결을 더 많이 찾기', kind: 'flag' }, { key: 'google', label: 'Google 문서 바로가기도 내려받아 읽기', kind: 'flag' }, { key: 'force', label: '처음부터 모두 다시 읽기', kind: 'flag' }] },
      { id: 'mysql', label: 'MySQL 구조 읽기', about: '로컬 MySQL의 테이블, 컬럼, 외래 키를 읽어 둡니다. 데이터는 읽지 않습니다. 코드가 쓰는 테이블에 컬럼이 주석처럼 붙고, 외래 키가 선으로 이어집니다. 데이터베이스가 여러 개면 코드가 쓰는 테이블이 가장 많은 곳에 맞춥니다. 서버가 여러 대면 한 대씩 읽으면 모두 쌓입니다. 모든 프로젝트에 함께 쓰입니다.', asks: '아래 MySQL에 접속해 information_schema에서 이름과 형식만 읽습니다. 비밀번호는 저장하지 않습니다.', fresh: true, fields: [{ key: 'user', label: '사용자', kind: 'text', hint: 'root' }], options: [{ key: 'password', label: '비밀번호 (저장하지 않음)', kind: 'secret' }, { key: 'host', label: '서버', kind: 'text', hint: '127.0.0.1' }, { key: 'port', label: '포트', kind: 'number', hint: '3306' }, { key: 'container', label: 'Docker 컨테이너 (mysql 명령이 그 안에만 있을 때)', kind: 'text' }, { key: 'databases', label: '데이터베이스만 (쉼표로, 비우면 전부)', kind: 'text' }] },
      { id: 'postgres', label: 'PostgreSQL 구조 더하기', about: `데이터베이스의 테이블, 뷰, 함수, 외래 키를 그래프에 더합니다. 데이터는 읽지 않습니다. ${needs('psycopg')}`, fresh: true, asks: '아래 데이터베이스에 읽기 전용으로 접속합니다. 운영 데이터베이스보다 개발용을 쓰세요.', fields: [{ key: 'host', label: '서버', kind: 'text', hint: 'localhost' }, { key: 'database', label: '데이터베이스', kind: 'text' }, { key: 'user', label: '사용자', kind: 'text' }], options: [{ key: 'port', label: '포트', kind: 'number', hint: '5432' }, { key: 'password', label: '비밀번호 (저장하지 않음)', kind: 'secret' }] },
      { id: 'add', label: '웹 문서 가져오기', about: '웹 페이지를 프로젝트에 저장합니다. 그래프에 넣으려면 AI로 문서 읽기를 이어서 하세요.', asks: '웹 페이지를 내려받아 프로젝트 안 raw 폴더에 파일로 저장합니다. git에는 새 파일로 나옵니다.', fields: [{ key: 'url', label: '주소', kind: 'text', hint: 'https://…' }], options: [{ key: 'folder', label: '저장할 폴더', kind: 'text', hint: 'raw' }, { key: 'author', label: '글쓴이', kind: 'text' }, { key: 'contributor', label: '가져온 사람', kind: 'text' }] }
    ]
  },
  {
    name: '작업 기억',
    tools: [
      { id: 'save-result', label: '알아낸 것 적기', about: '질문과 답을 적어 두면 배운 것 모으기에서 정리해 줍니다. 프로젝트 밖에 저장합니다.', fields: [{ key: 'question', label: '질문', kind: 'long' }, { key: 'answer', label: '답', kind: 'long' }], options: [{ key: 'node', label: '관련된 코드' }, { key: 'outcome', label: '결과', kind: 'choice', of: [['', '고르지 않음'], ['useful', '도움이 됨'], ['dead_end', '헛수고'], ['corrected', '틀려서 바로잡음']] }, { key: 'correction', label: '바로잡은 내용', kind: 'long' }] },
      { id: 'reflect', label: '배운 것 모으기', about: '적어 둔 것을 모아 무엇이 도움이 됐고 무엇이 헛수고였는지 보여줍니다.', options: [{ key: 'days', label: '며칠마다 무게를 반으로', kind: 'number', hint: '30' }, { key: 'least', label: '몇 번 도움이 돼야 추천', kind: 'number', hint: '2' }] }
    ]
  },
  {
    name: '여러 저장소',
    tools: [
      { id: 'clone', label: 'GitHub에서 받기', about: 'GitHub 저장소를 내려받습니다. 받은 폴더를 Orca에 추가하면 여기서 볼 수 있습니다.', asks: '홈 폴더의 ~/.graphify/repos 아래에 저장소를 내려받습니다. 이미 있으면 git pull을 합니다.', fields: [{ key: 'url', label: '저장소 주소', kind: 'text', hint: 'https://github.com/…/…' }], options: [{ key: 'branch', label: '브랜치', kind: 'text' }] },
      { id: 'global-list', label: '전역 그래프 보기', about: '전역 그래프에 어떤 저장소가 들어 있는지 봅니다. 다른 도구나 에이전트가 함께 쓰는 그래프입니다. 여기서 함께 보는 데는 위의 합치기를 쓰세요.' },
      { id: 'global-add', label: '전역 그래프에 넣기', about: '지금 프로젝트를 전역 그래프에 넣거나 새로 고칩니다.', asks: '홈 폴더의 ~/.graphify/global-graph.json에 이 프로젝트의 그래프를 더합니다.', options: [{ key: 'tag', label: '저장소 이름표', kind: 'text' }] },
      { id: 'global-remove', label: '전역 그래프에서 빼기', about: '이름표로 저장소 하나를 전역 그래프에서 뺍니다.', asks: '홈 폴더의 ~/.graphify/global-graph.json에서 그 저장소를 지웁니다.', fields: [{ key: 'tag', label: '저장소 이름표', kind: 'text' }] }
    ]
  },
  {
    name: 'git 훅 · 에이전트',
    tools: [
      { id: 'hook-status', label: '훅 상태', about: '이 저장소에 graphify git 훅이 있는지 봅니다.' },
      { id: 'hook-install', label: '훅 설치', about: '커밋할 때마다 graphify가 그래프를 새로 만들게 합니다. 이 패널은 파일이 바뀌면 스스로 Sync하므로 패널만 쓴다면 필요 없습니다.', asks: '이 저장소의 git 훅 4개(post-commit, post-checkout, post-merge, post-rewrite)와 .gitattributes, git 설정을 바꿉니다. 그 뒤로 커밋할 때 프로젝트 안에 graphify-out 폴더가 생길 수 있습니다.' },
      { id: 'hook-uninstall', label: '훅 제거', about: 'graphify가 넣은 git 훅을 뺍니다.', asks: '이 저장소의 git 훅과 .gitattributes, git 설정에서 graphify가 넣은 부분만 지웁니다.' },
      { id: 'agent-install', label: '에이전트에 알리기', about: '에이전트가 코드를 찾을 때 graphify를 쓰라는 안내를 이 프로젝트에 넣습니다.', asks: '이 프로젝트의 에이전트 안내 파일(CLAUDE.md, AGENTS.md 등)과 설정을 고칩니다. 일부 에이전트는 홈 폴더에도 파일을 둡니다.', fields: [{ key: 'agent', label: '에이전트', kind: 'choice', of: AGENTS.map((name) => [name, name]) }] },
      { id: 'agent-uninstall', label: '에이전트 안내 빼기', about: '위에서 넣은 안내를 뺍니다.', asks: '이 프로젝트의 에이전트 안내 파일과 설정에서 graphify 부분을 지웁니다. 빈 설정 파일은 남을 수 있습니다. 일부 에이전트는 홈 폴더의 파일도 지웁니다.', fields: [{ key: 'agent', label: '에이전트', kind: 'choice', of: AGENTS.map((name) => [name, name]) }] },
      { id: 'skill-install', label: '스킬 설치', about: '에이전트에서 /graphify를 쓸 수 있게 스킬을 넣습니다.', asks: '홈 폴더에 있는 그 에이전트의 설정 폴더에 graphify 스킬을 넣고, ~/.claude/CLAUDE.md 같은 전역 안내 파일도 고칩니다. 모든 프로젝트에 적용됩니다.', fields: [{ key: 'platform', label: '에이전트', kind: 'choice', of: PLATFORMS.map((name) => [name, name]) }] },
      { id: 'skill-uninstall', label: '스킬 모두 제거', about: '모든 에이전트에서 graphify를 뺍니다.', asks: '홈 폴더에서 모든 에이전트의 graphify 스킬과 안내를 지우고, 이 프로젝트의 안내도 지웁니다.', options: [{ key: 'purge', label: '이 프로젝트의 graphify-out 폴더도 지우기', kind: 'flag' }] },
      { id: 'provider-list', label: 'AI 서비스 목록', about: '직접 등록한 AI 서비스를 봅니다. 이름을 넣으면 자세히 봅니다.', options: [{ key: 'name', label: '이름', kind: 'text' }] },
      { id: 'provider-add', label: 'AI 서비스 등록', about: 'OpenAI와 같은 방식의 AI 서비스를 등록해 AI로 문서 읽기에 씁니다. 키는 저장하지 않고 이름만 적습니다.', asks: '홈 폴더의 ~/.graphify/providers.json에 이 서비스를 적습니다.', fields: [{ key: 'name', label: '이름', kind: 'text', hint: 'my-llm' }, { key: 'url', label: '주소', kind: 'text', hint: 'https://…/v1' }, { key: 'model', label: '기본 모델', kind: 'text' }, { key: 'key', label: '키가 든 환경변수 이름', kind: 'text', hint: 'MY_LLM_API_KEY' }], options: [{ key: 'input', label: '입력 100만 토큰 가격($)', kind: 'number' }, { key: 'output', label: '출력 100만 토큰 가격($)', kind: 'number' }] },
      { id: 'provider-remove', label: 'AI 서비스 지우기', about: '직접 등록한 AI 서비스를 지웁니다.', asks: '홈 폴더의 ~/.graphify/providers.json에서 이 서비스를 지웁니다.', fields: [{ key: 'name', label: '이름', kind: 'text' }] }
    ]
  },
  {
    name: 'GitHub · AI',
    tools: [
      { id: 'prs', label: 'PR 현황', about: '열린 PR의 CI와 리뷰 상태를 gh로 GitHub에서 읽어 옵니다. 번호를 넣으면 그 PR이 건드리는 코드까지 봅니다.', options: [{ key: 'number', label: 'PR 번호', kind: 'number' }, { key: 'base', label: '합칠 브랜치', kind: 'text', hint: 'develop' }] },
      { id: 'prs-conflicts', label: '겹치는 PR', about: '같은 묶음의 코드를 고치는 PR을 찾습니다. PR마다 GitHub에 물어 시간이 걸립니다. 고친 파일이 300개를 넘는 PR은 GitHub가 목록을 주지 않아 빠집니다.' },
      { id: 'prs-worktrees', label: '워크트리와 PR', about: '워크트리마다 어떤 PR이 열려 있는지 보여줍니다.' },
      { id: 'label', label: 'AI로 묶음 이름 짓기', about: 'Claude Code가 묶음마다 알아보기 쉬운 이름을 붙입니다.', fresh: true, options: [{ key: 'missing', label: '이름 없는 묶음만', kind: 'flag' }] }
    ]
  }
];
