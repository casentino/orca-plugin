// The structure of local MySQL databases: read once from information_schema, then laid over the tables the code names.
// Pure apart from `readMysql`, which is handed the command runner. No data is ever read, only names and types.
export const SCHEMA_VERSION = 1;
const SYSTEM = "'mysql','information_schema','performance_schema','sys'";
export const COLUMNS_SQL = `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA NOT IN (${SYSTEM}) ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`;
export const REFERENCES_SQL = `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE REFERENCED_TABLE_NAME IS NOT NULL AND TABLE_SCHEMA NOT IN (${SYSTEM})`;
const SYSTEM_NAMES = new Set(['mysql', 'information_schema', 'performance_schema', 'sys']);
const MAX_COLUMNS = 40;

const rows = text => String(text ?? '').split('\n').filter(Boolean).map(line => line.split('\t'));

/** `{version, databases:{name:{tables:{table:[[column, type, key]]}, references:[[table, column, toDatabase, toTable, toColumn]]}}}`. `only` keeps those databases. */
export function readSchema(columns, references, only = null) {
  const wanted = only?.length ? new Set(only) : null, databases = {};
  const keep = name => !SYSTEM_NAMES.has(name) && (!wanted || wanted.has(name));
  for (const [database, table, column, type, key] of rows(columns)) {
    if (!keep(database) || !table || !column) continue;
    const tables = (databases[database] ??= {tables:{}, references:[]}).tables;
    (tables[table] ??= []).push([column, type ?? '', key ?? '']);
  }
  for (const [database, table, column, toDatabase, toTable, toColumn] of rows(references))
    if (databases[database]) databases[database].references.push([table, column, toDatabase, toTable, toColumn]);
  return {version:SCHEMA_VERSION, databases};
}

/** A second server's databases are added; a database read again replaces what was read before. */
export function joinSchema(saved, read) {
  if (!saved?.databases) return read;
  return {version:SCHEMA_VERSION, databases:{...saved.databases, ...read.databases}};
}

/** The database holding most of these tables; none when two hold as many. */
export function pickDatabase(names, schema) {
  const counts = Object.entries(schema?.databases ?? {}).map(([name, d]) => [name, names.filter(t => Object.hasOwn(d.tables, t)).length]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return counts.length && (counts.length === 1 || counts[0][1] > counts[1][1]) ? counts[0][0] : null;
}

/** What backend.py wrote, with each table's database and the foreign keys between the tables the code uses. */
export function withSchema(backend, schema) {
  if (!backend || !schema?.databases) return backend;
  const tables = (backend.nodes ?? []).filter(n => n._origin === 'table'), matched = pickDatabase(tables.map(n => n.label), schema);
  const holding = name => Object.entries(schema.databases).filter(([, d]) => Object.hasOwn(d.tables, name)).map(([database]) => database);
  const databaseOf = name => matched && Object.hasOwn(schema.databases[matched].tables, name) ? matched : holding(name).length === 1 ? holding(name)[0] : null;
  const placed = new Map();
  const nodes = (backend.nodes ?? []).map(n => {
    if (n._origin !== 'table') return n;
    const database = databaseOf(n.label);
    if (database) placed.set(`${database}.${n.label}`, n.id);
    return database ? {...n, database} : n;
  });
  const links = [];
  for (const [database, {references}] of Object.entries(schema.databases)) for (const [table, column, toDatabase, toTable, toColumn] of references) {
    const source = placed.get(`${database}.${table}`), target = placed.get(`${toDatabase}.${toTable}`);
    if (source && target && source !== target) links.push({source, target, relation:'references', confidence:'EXTRACTED', context:`${column} → ${toColumn}`, weight:1});
  }
  return {...backend, nodes, links:[...(backend.links ?? []), ...links]};
}

/** A table's columns for its card in a drawing: name, type, PK, and the table.column a foreign key points to. Without a known database, the first that has the table. */
export const MAX_CARD_COLUMNS = 80;
export function tableColumns(name, database, schema) {
  const [found, value] = Object.entries(schema?.databases ?? {}).find(([d, v]) => (!database || d === database) && Object.hasOwn(v.tables, name)) ?? [];
  if (!found) return null;
  const refs = new Map(value.references.filter(([table]) => table === name).map(([, column, toDatabase, toTable, toColumn]) => [column, `${toDatabase === found ? '' : `${toDatabase}.`}${toTable}.${toColumn}`]));
  const all = value.tables[name];
  return {database:found, count:all.length, list:all.slice(0, MAX_CARD_COLUMNS).map(([column, type, key]) => ({name:column, type, pk:key === 'PRI', ref:refs.get(column) ?? null}))};
}

/** A table's columns, for where code shows its comment. Without a known database, each one that has the table. */
export function tableComment(name, database, schema) {
  const list = Object.entries(schema?.databases ?? {}).filter(([d, value]) => (!database || d === database) && Object.hasOwn(value.tables, name));
  if (!list.length) return null;
  return list.map(([d, value]) => {
    const columns = value.tables[name];
    return [`DB ${d} · 컬럼 ${columns.length}개`, ...columns.slice(0, MAX_COLUMNS).map(([column, type, key]) => `${column} ${type}${key === 'PRI' ? ' (PK)' : ''}`),
      ...(columns.length > MAX_COLUMNS ? [`… 외 ${columns.length - MAX_COLUMNS}개`] : [])].join('\n');
  }).join('\n\n');
}

/**
 * Runs the two queries with the `mysql` client on this machine, or inside a Docker container when one is named.
 * The password travels in MYSQL_PWD (or on the container's standard input), never on a command line.
 * `exec(command, args, {env, input})` resolves to stdout.
 */
export async function readMysql({host = '127.0.0.1', port = 3306, user, password, container, databases}, exec) {
  const login = ['--protocol=TCP', '-h', host, '-P', String(port), '-u', user, '-B', '-N', '--connect-timeout=10'];
  const query = sql => container
    ? exec('docker', ['exec', '-i', container, 'sh', '-c', 'read -r MYSQL_PWD; export MYSQL_PWD; exec mysql "$@"', 'sh', ...login, '-e', sql], {input:`${password ?? ''}\n`})
    : exec('mysql', [...login, '-e', sql], {env:password ? {MYSQL_PWD:password} : {}});
  return readSchema(await query(COLUMNS_SQL), await query(REFERENCES_SQL), databases);
}

/** One line on what was read, for the tools panel. */
export function schemaSummary(read, saved) {
  const names = Object.keys(read.databases), tables = names.reduce((sum, name) => sum + Object.keys(read.databases[name].tables).length, 0);
  return `데이터베이스 ${names.length}개, 테이블 ${tables}개를 읽었습니다: ${names.join(', ')}\n저장된 데이터베이스는 모두 ${Object.keys(saved.databases).length}개입니다. 그래프를 다시 열면 테이블에 컬럼과 외래 키가 붙습니다.`;
}
