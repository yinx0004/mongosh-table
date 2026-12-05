# DBA 常用命令

**中文** | [English](../en/commands.md) · [← README](../../README.md)

`mt` 下面带了一组只读的快捷命令，对应 MySQL 的 `SHOW ...`。`mt.cmds()` 按类别列出全部（运行状态、慢查询和执行计划、存储和索引、复制），每条都有对应的 MySQL 命令和说明；`mt.help('ps')`（也可以写 `mt.cmds('ps')`、`mt.help('mt.ps()')`）看某个命令的详细用法、选项、输出的每一列和注意事项：

```
> mt.cmds()
true
── 运行状态 ──
+------------------------------+-----------------+--------------------------------------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                      | cost            | mysql                                                        | description                                                                                                                                                                 |
+------------------------------+-----------------+--------------------------------------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.check({quick, issues})    | L3 (quick L2)   | mysqltuner / pt-summary                                      | 一键体检：复制、oplog、缓存、连接、长操作、长事务、TTL、冗余 / 没用的索引等，每项给 OK / WARN / CRIT / UNKNOWN 和建议；quick 跳过逐个集合的检查，issues 只看有问题的        |
| mt.status({interval})        | L1              | SHOW GLOBAL STATUS                                           | 版本、角色、ops/s、连接、缓存等关键指标                                                                                                                                     |
| mt.engine({interval})        | L1              | SHOW ENGINE INNODB STATUS                                    | 存储引擎（WiredTiger）：缓存用量、脏数据、驱逐、检查点、读写票据、日志和磁盘读写；interval 采样秒数，0 = 启动以来累计                                                       |
| mt.host({all})               | L1              | SHOW VARIABLES LIKE 'version%'                               | 机器和进程：CPU、内存、操作系统、文件句柄数、mongod 版本和编译信息、存储引擎、启动参数；all 列出全部启动参数                                                                |
| mt.mem()                     | L1              | sys.memory_global_by_current_bytes                           | 内存都花在哪：常驻内存分成 WiredTiger 缓存、缓存以外的分配、tcmalloc 留着的空闲和 tcmalloc 以外；提示内存快满、缓存设得太大、脏数据多、空闲内存没还给系统                   |
| mt.vars('pattern', {group})  | L1              | SHOW VARIABLES                                               | 运行参数（getParameter）：名字、当前值、能不能在运行时改（4.2 起）；可传关键字、通配符或正则过滤，如 mt.vars('ttl')；{group: 'timeouts'} 是整理好的超时参数，带默认值和说明 |
| mt.ps({secs, ns, all, sort}) | L2              | SHOW PROCESSLIST                                             | 正在执行的操作；secs 最短秒数，ns 库或集合，all 含空闲连接，sort: 'desc' 运行最久的在前（默认）/ 'asc' / 'opid'                                                             |
| mt.cursors({secs, ns})       | L2              | SHOW PROCESSLIST WHERE Command = 'Sleep'                     | 打开着的游标：总数、noTimeout、超时回收的；每个空闲游标的集合、空闲多久、读了多少、原始查询（4.2 起）；可传 secs、ns                                                        |
| mt.conns({groupBy, all})     | L2 (all L3)     | PROCESSLIST GROUP BY host / program_name                     | 连接来源：按客户端 IP（默认）、appName 或驱动汇总连接数、正在执行的、其中读 / 写 / 长操作各几个；groupBy: 'app' / 'driver'                                                  |
| mt.pool({interval, all})     | L1              | ProxySQL stats_mysql_connection_pool                         | 连出去的连接池（mongos 到各分片、成员之间），按目标主机汇总；all 再按连接池列出；interval 看每秒新建、借出、慢等待                                                          |
| mt.users('db')               | L2              | SELECT * FROM mysql.user                                     | 用户和自定义角色：每个用户的库、角色、登录方式，自定义角色的权限和被几个用户直接用到；提示没开认证、权限过大、只能用 SHA-1、没有角色的用户；可传 'db'                       |
| mt.locks({all})              | L2              | sys.innodb_lock_waits                                        | 谁在等锁、锁被谁占着；all 显示所有被占用的锁                                                                                                                                |
| mt.waits({interval, all})    | L2              | performance_schema.events_waits_summary_global_by_event_name | 各种等待放在一张表里：锁、读写票据、flow control、写冲突、应用线程驱逐 / 等缓存 / 读写盘、WiredTiger 内部的锁；各行口径不同，不相加                                         |
| mt.conflicts('ns', {quick})  | L2              | SHOW STATUS LIKE 'Innodb_row_lock%'                          | 写冲突：整台每秒多少次、执行中冲突过的操作、最近有冲突的操作按集合、操作和写法分组；quick 只看前两项                                                                        |
| mt.hot('ns', {history})      | L2 (history L3) | performance_schema.data_lock_waits                           | 热点：各集合每秒写入多少，这一刻同时在改同一个文档、用同一种写法的写操作；history 再读 oplog，看最近被写得最多的文档                                                        |
| mt.txns({secs, sort})        | L2              | INFORMATION_SCHEMA.INNODB_TRX                                | 未提交的事务：开了多久、空闲多久、多久后自动中止；secs 最短秒数，sort: 'desc' / 'asc'                                                                                       |
| mt.top({interval, ns})       | L1              | sys.schema_table_statistics                                  | 各集合读写耗时，忙的在前；interval 采样秒数，0 = 启动以来累计；ns 库或集合                                                                                                  |
| mt.latency('db', {interval}) | L3 (quick L1)   | sys.statement_analysis                                       | 读 / 写 / 命令的平均延迟（毫秒），整台和各集合；interval 采样秒数，0 = 启动以来；quick 只看整台；默认所有用户库                                                             |
| mt.builds()                  | L2              | ALTER TABLE progress                                         | 正在建的索引：哪个集合、哪个索引、在哪个阶段、进度、已经跑了多久                                                                                                            |
+------------------------------+-----------------+--------------------------------------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

── 慢查询和执行计划 ──
+----------------------------------+-----------------+------------------------------------------+----------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                          | cost            | mysql                                    | description                                                                                                                                              |
+----------------------------------+-----------------+------------------------------------------+----------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.slow({ms, ns, sort})          | L2              | mysql.slow_log                           | 慢查询（system.profile）；默认当前库，可传 'db'；ms 最短毫秒数，ns 集合，sort: 'desc' 新的在前（默认）/ 'asc' / 'ms' 最慢的在前                          |
| mt.profile('db')                 | L2              | SHOW VARIABLES LIKE 'slow_query%'        | profiler 设置：每个库的级别、过滤条件，system.profile 存了多少、最早一条是什么时候；slowms、sampleRate 是整个实例共用的；默认所有库，可传 'db'           |
| mt.digest('ns', {minutes, sort}) | L2              | pt-query-digest / sys.statement_analysis | 慢操作汇总：profiler / 慢日志里最近的记录按集合、操作和写法汇总次数、耗时（合计、平均、p95）、扫描和返回；sort: 'totalMs'（默认）/ 'count' / 'avgMs' ... |
| mt.qstats({interval})            | L1              | SHOW STATUS LIKE 'Handler%'              | 查询效率：扫描的键和文档、返回的文档、每返回 1 条扫了几条、全表扫描、内存排序、写冲突、计划缓存命中；interval 采样秒数，0 = 启动以来累计                 |
| mt.cmdstats({groupBy})           | L1              | SHOW STATUS LIKE 'Com_%'                 | 各种命令每秒执行多少次、失败多少、占多少；groupBy: 'category' 按类别汇总                                                                                 |
| mt.bigops('ns', {history})       | L2 (history L3) | sys.statement_analysis (rows_sent)       | 搬运大量数据的读写：profiler / 慢日志里返回或读盘多的读，按写法汇总；history 再看 oplog 里大的写入（4.4 起）                                             |
| mt.log({n, grep, sev})           | L2              | performance_schema.error_log             | 最近的日志（getLog）；n 行数，grep 关键字或正则，sev: 'W' 只看警告及以上，startup 启动警告                                                               |
| mt.explain(cursor)               | L2 (analyze L4) | EXPLAIN [ANALYZE]                        | 执行计划排成表：每个阶段的索引、扫描和返回行数、耗时，标出全表扫描、内存排序；默认只看计划、不执行，analyze: true 执行一遍看扫描数和耗时                 |
| mt.explainLog(n | line)          | L2 (analyze L4) | EXPLAIN on a slow log query              | 对慢日志里的查询做 explain：先列出日志里记下的实际执行情况，再看现在的计划，计划变了会提示；n 是 mt.slow() / mt.log() 的行号，也可以传整行日志、命令     |
| mt.logQuery(n | line)            | L0              | slow log → SQL                           | 把慢日志里的查询转成可以直接运行的 mongosh 语句（不执行），类型照原样保留                                                                                |
| mt.planCache('coll')             | L2              | performance_schema digests               | 集合的计划缓存：每种查询形状缓存了哪个计划、是否生效、works；hash 按 queryHash / planCacheKey 过滤                                                       |
+----------------------------------+-----------------+------------------------------------------+----------------------------------------------------------------------------------------------------------------------------------------------------------+

── 存储和索引 ──
+-----------------------------+------+----------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------+
| command                     | cost | mysql                            | description                                                                                                                             |
+-----------------------------+------+----------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------+
| mt.dbs()                    | L2   | SHOW DATABASES                   | 各库占用的磁盘空间                                                                                                                      |
| mt.colls('db')              | L3   | SHOW TABLE STATUS                | 各集合文档数、数据和索引大小，大的在前；默认当前库                                                                                      |
| mt.desc('coll')             | L3   | DESC t                           | 集合的字段结构：抽样文档，列出每个字段的类型、出现比例和示例（数组列出抽到的最长有几项），加上集合选项、校验规则和索引；sample 抽样条数 |
| mt.bigdocs('coll', {minKB}) | L3   | AVG_ROW_LENGTH / blob sizes      | 集合里的大文档：抽样看文档大小的分布（p50、p95、最大）和最大的几个 _id；sample 抽样条数，minKB 只列这么大以上的                         |
| mt.frag('db')               | L3   | TABLES.DATA_FREE                 | 各集合删数据后可回收的磁盘空间，多的在前；默认当前库                                                                                    |
| mt.cache('db')              | L3   | sys.innodb_buffer_stats_by_table | 各集合占用的 WiredTiger 缓存，多的在前；默认所有库                                                                                      |
| mt.idx('coll')              | L2   | SHOW INDEX FROM t                | 索引的键、大小、使用次数和选项                                                                                                          |
| mt.unusedIdx('db')          | L3   | sys.schema_unused_indexes        | 没被用过的索引（ops = 0），大的在前；默认所有用户库                                                                                     |
| mt.dupIdx('db')             | L3   | sys.schema_redundant_indexes     | 冗余索引：键是另一个索引的前缀，如 {a: 1} 被 {a: 1, b: 1} 覆盖；默认所有用户库                                                          |
| mt.ttl('db', {detail})      | L3   | information_schema.EVENTS        | TTL 索引：过期时间，以及 TTL 线程的状态；detail 再取各索引最早的一条、超期了多久；interval 看整个实例每秒删了多少；默认所有库           |
+-----------------------------+------+----------------------------------+-----------------------------------------------------------------------------------------------------------------------------------------+

── 复制 ──
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| command                       | cost                                  | mysql                                                        | description                                                                                                                                                                                                                        |
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| mt.repl({interval})           | L2                                    | SHOW SLAVE STATUS                                            | 副本集成员状态、复制延迟（秒）、同步源、按实际同步源算的 oplog 余量；interval ≥ 5 时看延迟在变大还是变小                                                                                                                           |
| mt.rsconf({failures, remove}) | L1                                    | SHOW SLAVE HOSTS                                             | 副本集配置（rs.conf()）：每个成员的优先级、投票、隐藏、延迟、标签和现在的状态，选举设置、默认读写关注，选举 / majority 写入 / 数据副本各能容忍几个；failures、unavailable、remove、domain 模拟成员或机房不可用、移除成员以后会怎样 |
| mt.elections({history})       | L2 (history L3, history, hours: 0 L4) | MHA / orchestrator failover history                          | 选举：谁什么时候当的主、为什么、多久后可写，启动以来按原因分的选举次数；history: true 看 oplog 里的换主历史                                                                                                                        |
| mt.concern()                  | L2                                    | SHOW VARIABLES LIKE 'rpl_semi_sync%' / transaction_isolation | 读写关注的各层：服务端默认（来源）、写关注模式、当前连接的设置、各级别的使用次数（写关注要启动参数打开）、正在执行的操作带的读写关注                                                                                               |
| mt.flow({interval})           | L2                                    | Group Replication flow control                               | flow control：是否开着、是否正在限流、多数派落后多少、等了多久（每秒）、进入过几次限流；各成员落后多少；被拖住的操作和等待次数                                                                                                     |
| mt.initialSync({interval})    | L2                                    | CLONE plugin progress (clone_status)                         | 初始同步的进度：同步源、阶段、已复制多少、剩余估算（4.2 起）、oplog 起止和缓冲、应用了多少、失败和重试；各库、正在复制的集合；all 列出所有集合；同步中的成员上还有磁盘用量，interval 看磁盘能撑多久、有没有进展                    |
| mt.oplog()                    | L2                                    | SHOW BINARY LOGS                                             | oplog 大小和能覆盖多长时间                                                                                                                                                                                                         |
| mt.shards('db')               | L3 ('db' L2)                          | sh.status()                                                  | 分片集群（要连 mongos）：均衡器、各分片的排空、区域、块数、数据量、哪些库的主分片，各分片集合的分片键和块分布；可传 'db' 只看一个库的集合                                                                                          |
| mt.balancer('ns', {hours, n}) | L2                                    | sh.status() migration results                                | 均衡器和最近的块迁移：每次迁移的集合、从哪到哪、范围、文档数、耗时、结果，正在进行的迁移，均衡轮次；hours 看多久（默认 24），n 最多几条，ns 库或集合；要连 mongos                                                                  |
+-------------------------------+---------------------------------------+--------------------------------------------------------------+------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

cost 是开销等级（静态的，按命令执行的东西定）：L0 纯客户端处理；L1 实例级的轻量状态命令；L2 有界的诊断读取；L3 开销较高、有上限（逐个集合遍历、oplog 历史、文档抽样）；L4 可能大范围扫描。括号里是加了这个选项时的等级，mt.help('名字') 里有每个命令读了什么；L3、L4 的路径在服务器压力大时降级或不执行（压力保护），{ignorePressure: true} 照样执行
都可以加 t() 的选项，如 {cols: ...}、{vertical: true}；mt.config({showCmd: false}) 不打印原生命令
mt.help('ps') 看某个命令的详细用法、选项和输出的每一列
```

```
> mt.help('ps')
mt.ps() — 正在执行的操作    MySQL: SHOW PROCESSLIST

用法：
  mt.ps()                     // 运行最久的在前
  mt.ps({secs: 5})            // 只看运行超过 5 秒的
  mt.ps({ns: 'shop.orders'})  // 只看某个集合；'shop' 匹配整个库
  mt.ps({all: true})          // 包括空闲连接和内部线程
  mt.ps({sort: 'opid'})       // 排序：'desc'（默认）、'asc'、'opid'，或 {ns: 1, secs: -1}

选项：
  secs   只看运行超过这么多秒的
  ns     库或 库.集合
  all    true：同 currentOp 的 $all，包括空闲连接和内部线程
  sort   'desc' / 'asc' / 'opid' / 按列名的排序文档
  limit  最多列几个，默认 20（不跟 mt.config() 的 limit），0 = 全部

开销：
  默认  L2 有界的诊断读取 — $currentOp

输出：
  opid          操作 ID，db.killOp(opid) 用它
  secs          已经运行的秒数
  op            query / getmore / insert / update / remove / command；空闲连接是 idle
  ns            库.集合
  client / app  客户端、appName
  lock          在等锁时显示 WAIT
  plan          计划摘要，COLLSCAN 是全表扫描
  command       命令，去掉了驱动加的字段

说明：
  - 执行的是 $currentOp 聚合，分批返回；不用 currentOp 命令，因为它的结果装在一个文档里，连接、会话很多时超过 16MB 就失败
  - 过滤（active、secs、ns）、排序和条数都在服务端做，只传回要显示的那些：最多 limit 条（默认 20），多取一条看还有没有更多，有就在表下写明（不知道总数）；{limit: 0} 全部取回。按 secs、opid、ns 以外的列排序时全部取回来在 shell 里排
  - $currentOp 不用读写票据：票据用完、别的命令都在排队时 mt.ps() 照样能用（实测 4.4～8.0）
  - 默认不显示空闲连接、内部线程、驱动的心跳长轮询和 mt.ps() 自己

都可以加 t() 的选项（cols、exclude、limit、vertical、table、tz...）；mt.config({showCmd: false}) 不打印原生命令
另见：mt.locks()、mt.txns()、mt.conns()、mt.cursors()
```

所有命令的共同点：

- **先打印原生命令**：第一行 `-- ...`（终端里是灰色）是它实际执行的 MongoDB 命令，方便复制、核对；`mt.config({showCmd: false})` 关掉。
- **选项和 `t()` 通用**：`cols`、`exclude`、`limit`、`vertical`、`table`、`tz` 都能用，例如 `mt.ps({secs: 5, cols: 'opid,secs,ns,command'})`、`mt.idx('orders', {vertical: true})`。
- **只读**：不会改任何设置，`mt.slow()` 也不会打开 profiler。`mt.explain()` / `mt.explainLog()` 默认只取执行计划，加 `{analyze: true}` 才真正执行一遍查询。CI 里在每个版本上打开命令日志，把每个 `mt` 命令跑一遍，再按服务端日志检查它发出的每一条命令都在只读命令的清单里（没有写入、没有带 `$out` / `$merge` 的聚合、`profile` 只用 `-1` 查看），见[兼容性测试](testing.md)。
- **生产上的保护**：
  - 要读票据的命令都带 `maxTimeMS`（默认 10 秒，`0` 不限）：列库、列集合和索引、读 oplog 和 `system.profile`、逐集合的 `$collStats` / `$indexStats`、`mt.desc()` 的抽样、查用户和角色等，`$currentOp` 也带。读票据用完时（压力大，或者有操作一直占着），这些命令不带 `maxTimeMS` 会一直等下去；带了就按时报“xxx 没在 10000 ms 内返回（maxTimeMS）”。`mt.check()` 和逐个集合查的命令有一条超时就停下，不再一条条等。
  - 不让写入排队：4.4 之前 `profile` 命令要拿库锁，库上有没提交的事务或长写入时会让这个库的写入排队。`mt.check()` 在 4.4 之前不查 profiler；`mt.profile()` / `mt.slow()` 先用 `$currentOp` 看有没有占着写锁的操作，有就不查这个库，没有才查、最多等 1 秒。
  - 读票据用完时还能用的：`$currentOp`、`serverStatus`、`replSetGetStatus`、`top`、`lockInfo`、`getLog`、`getParameter` 不用票据（实测 4.4～8.0），所以 `mt.ps()`、`mt.locks()`、`mt.conns()`、`mt.status()`、`mt.engine()`、`mt.repl()` 照常出结果，可以用来看是谁占着票据。
  - 逐个集合查的命令（`mt.colls()`、`mt.frag()`、`mt.cache()`、`mt.ttl()`、`mt.unusedIdx()`、`mt.dupIdx()`、`mt.latency()`、`mt.check()`）默认最多查 1000 个集合、30 秒（`maxColls`、`budgetMs`；`mt.config()` 或这一次的选项可以改，`0` = 不限），没查全时表下注明“只查了前 N/M 个集合”。
    - `budgetMs` 从开始准备列集合算起：读打开文件数上限、分片键，每个库的 `listCollections` 和它的 getMore，再到逐个集合查，都算在里面；每个库列集合之前、每次 getMore 之前、每查一个集合之前各看一次（软预算，打断不了正在执行的命令）。
    - 列集合时用完了就停：后面的库不再列，列到一半的关掉游标，表下写明哪些库没列全，集合总数写成 `M+`（只算列出来的），没列出来的不代表没有；`mt.check()` 里这几项写 UNKNOWN。实测 3000 个集合的 `listCollections` 只要 12～29 ms，所以通常不会停在这里。
    - 列集合不另设数量上限：`maxColls` 已经限制了实际查的个数，再限制列出的个数，“N/M”里的 M 就不知道了。
  - 打开的文件和连接快到上限（`maxOpenFiles`）的 80% 时也会停，这一条不能关。多久看一次按离 80% 还剩多少定：一个集合最多打开 65 个文件（集合本身和最多 64 个索引），余量不到 65 个就停，所以 MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过），余量大时很少看。拿不到上限或打开文件数时（不是 Linux、连的是 mongos），表下会写明这层保护不可用。原因是：`$collStats` 会让 WiredTiger 打开平时关着的集合和索引文件，实测 3000 个集合时，`mt.cache()` 让 mongod 打开的文件从 48 个涨到 9051 个，集合再多可能超过上限（Too many open files）。
  - 查运行中的操作（`mt.ps()`、`mt.conns()`、`mt.locks()`、`mt.txns()`、`mt.builds()` 等）用 `$currentOp` 聚合分批取：`currentOp` 命令的结果装在一个文档里，连接、会话很多时超过 16MB 就失败。
    - 只取用得到的：每个命令在服务端按它用到的条件过滤（`mt.txns()` 只取带事务的，`mt.builds()` 只取建索引的，`mt.check()` 只取超过阈值的长操作、在等锁的、带事务的和建索引的），不取空闲连接；空闲的事务在 `idleSessions` 里，照样看得到。4.0 上 1000 个空闲连接加一个空闲事务实测：`mt.txns()` 传回 1 条，原来是 1028 条。4.4 起驱动的心跳长轮询算活跃操作，所以只关掉空闲连接不够，要按条件过滤。`mt.ps()` 的过滤、排序和条数也在服务端做，连接风暴时只传回要显示的几十条（默认 20 条）。
    - 最多读 `maxEntries` 条（默认 1 万，`0` = 不限；`mt.conns()` 用 `enumLimit`，`mt.hot()` 等的 `maxEntries` 另有含义，`$currentOp` 用固定的 1 万）。多取一条判断是不是真的截断了，读到上限就停、关掉游标，表下写明“只读到前 N 条”，没列出的不代表没有；`mt.check()` 里用到它的几项有发现照常报，没发现是 UNKNOWN。`limit` 是显示几行，`maxEntries` 是安全上限，`limit: 0` 也受它限制。
    - `budgetMs` 只在两批结果之间检查，打断不了正在执行的命令；getMore 不能带 `maxTimeMS`（3.6～8.0.4 都报 BadValue）。
    - 只在版本不支持时（3.6 不认 `idleSessions`）退回 `currentOp` 命令，带上同样的过滤条件；超时、网络错误等不退回，不再把全部操作枚举一遍，直接报出来。
  - `mt.conns()` 要枚举所有连接（`$currentOp` 带空闲连接）。当前连接数到了 `enumLimit`（默认 10000），或者压力大时（和压力保护同样的五项、同样的 CRIT 阈值，默认路径也算），只显示表头、不枚举。`{all: true}` 只绕过连接数阈值，`{ignorePressure: true}` 只绕过压力保护。取结果超过 `budgetMs` 时停下并关掉游标。
  - **超时管得到和管不到的**（[test/bench/bounds.sh](../../test/bench/bounds.sh)，3.6、4.0、4.4、8.0.4 实测）：
    - `maxTimeMS` 只加在第一条命令上（find、aggregate、listCollections 等），getMore 不能带（报 BadValue）。find 的 `maxTimeMS` 也管它后面的 getMore：算的是服务端执行的时间，跨 getMore 累计，两次 getMore 之间的空闲不算。实测每条文档 100 ms、每批 2 条、`maxTimeMS: 1500` 的 find，读到第 10～14 条时 getMore 报 MaxTimeMSExpired；而每次 getMore 前等 1.5 秒、`maxTimeMS: 1000` 的快查询照样读完。
    - 服务端只在可以中断的地方检查有没有超时，时间到了要等到下一个这样的地方才停，不是精确到毫秒。
    - `listCollections` 和 `$currentOp` 的结果在第一条命令里就全部生成了，后面的 getMore 只是分批取：实测第一批之后新建的集合、新开的连接都不在结果里。所以它们在服务端的开销都在第一条命令上，`maxTimeMS` 管的就是这一段；两批之间检查 `budgetMs` 只能少传、少处理，省不下服务端已经做了的。
    - `budgetMs` 是客户端的软预算：只在两条命令之间看，打断不了正在等回复的命令。一条命令在服务端最多执行多久由 `maxTimeMS` 管；不带 `maxTimeMS` 的（`serverStatus`、`replSetGetStatus`、`top`、`getLog` 这些不用读票据的状态命令）没有服务端的超时。
    - MongoTab 只用 shell 现有的连接，不另开连接，不改 `socketTimeoutMS`、`serverSelectionTimeoutMS`、`readPreference`（`mt.concern()` 只读出来显示）。网络断了、节点卡住时 shell 等多久，看连接串和 shell 自己的设置。
    - 所以**不承诺每个命令都在 `budgetMs` 内返回**：`budgetMs` 限的是逐个集合查的总时间，`maxTimeMS` 限的是每条命令在服务端执行的时间，两个都限不住网络上的等待和不带 `maxTimeMS` 的命令。
  - `mt.desc()` 在视图和时序集合上不做会全表扫描的 `$sample`，见 [mt.desc()](storage.md#mtdesc集合的字段结构)。
- **采样两次的命令**（`mt.status()`、`mt.engine()`、`mt.qstats()`、`mt.cmdstats()`、`mt.top()`、`mt.hot()`、`mt.latency()`、`mt.flow()`）：两次之间连到了别的节点（切主后 shell 重连到新的主节点），或者 mongod 重启过（`uptime` 比第一次的加上中间过的时间少），计数器不能相减，这时改用第二次取到的启动以来累计值，开头写明原因，不会算出负数或者离谱的速率。逐集合的计数变小了（集合删掉重建过）时，这些集合不列出，表下写明。老的 mongo shell 在 mongod 重启后不会自动重连，这时直接报网络错误。
- **大小分逻辑和磁盘**：列名里带 `logical` 的是未压缩的数据量（BSON 大小），带 `disk` 的是磁盘上实际占的（WiredTiger 压缩后），带 `cached` 的是在内存缓存里占的（解压后）。同一份数据三者可以差好几倍。
- **权限**：需要监控类权限，如 `clusterMonitor` 角色。权限不够、在单机上执行 `mt.repl()` / `mt.oplog()`、在 mongos 上执行 `mt.slow()` / `mt.top()` / `mt.locks()` / `mt.cache()` 时，只打印一行说明，不抛异常。
- **版本**：老的 mongo shell 和 mongosh 都能用，CI 里在副本集上逐个版本测过。每个命令也在单机、副本集和 mongos 上各执行一次，核对[适用的部署](#适用的部署runson)；经 mongos 时 `mt.shards()`、`mt.balancer()`、`mt.pool()`（包括有分片连不上时）、`mt.cursors()`、`mt.hot()` 等还有更细的检查。

## 开销等级：cost

`mt.cmds()` 的 `cost` 列和 `mt.help('名字')` 的“开销”一段，标出每个命令会对实例做多少事。等级是静态的，按命令实际执行的东西定，不看实例当时的状态；也不只看用不用读票据，`$currentOp`、`serverStatus` 在大实例上同样要 CPU 和序列化。

| 等级 | 含义 | 例子 |
|---|---|---|
| L0 | 纯客户端处理，不访问数据库 | `mt.logQuery()`；`t()` / `g()` / `mt.csv()` 处理已经拿到的数据（传游标时开销是那个查询自己的） |
| L1 | 实例级的轻量状态命令 | `mt.status()`、`mt.engine()`、`mt.top()`、`mt.vars()`、`mt.rsconf()` |
| L2 | 有界的诊断读取：`$currentOp`、profiler、内存日志、少量元数据和文档 | `mt.ps()`、`mt.waits()`、`mt.slow()`、`mt.digest()`、`mt.repl()`、`mt.explain()`（只取计划） |
| L3 | 开销较高，有上限：逐个集合遍历、oplog 历史、文档抽样 | `mt.check()`、`mt.colls()`、`mt.desc()`、`mt.bigdocs()`、`mt.hot({history: true})` |
| L4 | 可能大范围扫描 | `mt.explain({analyze: true})`（真的执行查询）、`mt.elections({history: true, hours: 0})`（扫整个 oplog） |

加了选项会变的写在括号里，比如 `L2 (history L3)`、`L3 (quick L1)`。

## 适用的部署：runsOn

`mt.cmds()` 的 `runsOn` 列和 `mt.help('名字')` 的“适用”一段，标出每个命令能连到哪里执行。连的地方不对时不会出错，只打印一行说明，比如“mt.slow() 要连到 mongod（副本集成员或单机）上执行，当前连的是 mongos；分片集群里连到各分片的成员上”。

| 标记 | 能连到 | 命令 |
|---|---|---|
| 全部 | 单机、副本集成员、mongos | `mt.ps()`、`mt.cursors()`、`mt.latency()`、`mt.txns()`、`mt.hot()`、`mt.builds()`、`mt.explain()`、`mt.explainLog()`、`mt.logQuery()`、`mt.dbs()`、`mt.colls()`、`mt.frag()`、`mt.desc()`、`mt.bigdocs()`、`mt.idx()`、`mt.planCache()`、`mt.unusedIdx()`、`mt.dupIdx()`、`mt.ttl()`、`mt.concern()`、`mt.users()`、`mt.check()`，以及带 \* 的 `mt.status()`、`mt.host()`、`mt.mem()`、`mt.vars()`、`mt.cmdstats()`、`mt.conns()`、`mt.pool()`、`mt.log()` |
| mongod | 单机或副本集成员；不能经 mongos，分片集群里连到各分片的成员上 | `mt.engine()`、`mt.cache()`、`mt.top()`、`mt.locks()`、`mt.waits()`、`mt.conflicts()`、`mt.slow()`、`mt.profile()`、`mt.digest()`、`mt.qstats()`、`mt.bigops()` |
| 副本集 | 只能连副本集成员；单机和 mongos 都不行 | `mt.repl()`、`mt.rsconf()`、`mt.elections()`、`mt.flow()`、`mt.initialSync()`、`mt.oplog()` |
| mongos | 只能连 mongos（分片集群） | `mt.shards()`、`mt.balancer()` |

- **带 \* 的只看这个 mongos 自己**：在 mongos 上，`mt.status()`、`mt.host()`、`mt.mem()`、`mt.vars()`、`mt.cmdstats()`、`mt.log()` 读的是 mongos 进程自己的 `serverStatus`、`hostInfo`、参数和日志，`mt.conns()` 是连到这个 mongos 的客户端，`mt.pool()` 是它连出去的连接池，都不看各分片。其余标“全部”的命令经 mongos 时会查到各分片或整个集群，见各命令的说明。
- **部分功能有条件**：`mt.hot()` 在 mongos 上没有各集合的写入速率；`mt.hot({history: true})` 要读 oplog，单机和 mongos 上这一部分不执行，`mt.bigops({history: true})` 在单机上也一样，其余照常。`mt.check()` 在单机上复制那一组是 SKIP；在 mongos 上只看这个 mongos 和它看到的集群（配置服务器、各分片能不能连上、其他 mongos、均衡器、配置服务器上的元数据），不进各分片，存储引擎、复制、集合等 mongod 才有的项不出现，见 [mt.check() 在 mongos 上](activity.md#在-mongos-上)；直连配置服务器时多一组分片集群（成员数、提交点、元数据），见[在配置服务器上](activity.md#在配置服务器上)。
- **CI 里核对**：每个命令在真实的单机（`test/auth.sh`）、副本集（`test/run.sh`）、mongos（`test/shard.sh`）上各执行一次，按 `mt.cmds()` 的标记，不适用的要被拒绝，适用的不能被拒绝。

## 压力保护

实际执行的是 L3、L4 的路径时，命令先执行一次 `serverStatus`，看和 `mt.check()` 一样的五项：缓存使用率、缓存脏数据、读写票据、等锁队列、连接数，阈值也一样（CRIT 那一档，`mt.config({checkThresholds})` 和 `{thresholds}` 能改）。这些是 MongoTab 自己的判断线：缓存两项的 CRIT 对齐 WiredTiger 默认的驱逐触发线（95%、20%），但不读实例实际配置的值，实际的看 `mt.engine()` 的 `thresholds`。有一项是 CRIT 时，能降级的降级，不能降级的不执行：

| 命令 | 压力大时 |
|---|---|
| `mt.hot({history: true})`、`mt.bigops({history: true})` | 不读 oplog，只看当前的（L2） |
| `mt.elections({history: true})` | 不扫 oplog（L2） |
| `mt.explain({analyze: true})`、`mt.explainLog({analyze: true})` | 只取计划，不执行查询（L2） |
| `mt.latency()` | 改成 `{quick: true}`，只看整台（L1） |
| `mt.colls()`、`mt.desc()`、`mt.bigdocs()`、`mt.frag()`、`mt.cache()`、`mt.unusedIdx()`、`mt.dupIdx()`、`mt.ttl()`、`mt.shards()`（不指定库时） | 不执行 |
| `mt.check()` | 跳过逐个集合的检查，其余照常（原来就是这样） |

降级和不执行都在开头写明原因、要求的和实际执行的，不会悄悄换掉。下面这台 8.0 的缓存只有 0.25 GB，为了演示把 `cacheUsed` 的 CRIT 阈值调到了 60%：

```
> mt.frag('shop', {thresholds: {cacheUsed: [50, 60]}})
pressureGuard: cacheUsed 78.0%（CRIT ≥ 60%）
    requested: L3 逐个集合的存储统计
     executed: 没有执行
     override: 加 {ignorePressure: true} 照样执行：只跳过压力保护，maxTimeMS、maxColls / budgetMs、打开文件数、maxEntries 等限制照旧

> mt.hot({history: true, thresholds: {cacheUsed: [50, 60]}})
pressureGuard: cacheUsed 78.0%（CRIT ≥ 60%）
    requested: {history: true} L3 再读最近 seconds 秒的 oplog（有条数上限）
     executed: L2 top 两次、$currentOp
     override: 加 {ignorePressure: true} 照样执行：只跳过压力保护，maxTimeMS、maxColls / budgetMs、打开文件数、maxEntries 等限制照旧

-- db.adminCommand({top: 1})，间隔 1 秒采样两次，带 /s 的是每秒的量; db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true}}, {$match: {active: true}}])
── 各集合的写入（top） ──
...
```

- **`{ignorePressure: true}` 照样执行**：只跳过压力保护，`maxTimeMS`、`maxColls` / `budgetMs`、打开文件数、`maxEntries`、`maxBytes` 这些限制照旧。`mt.desc()`、`mt.bigdocs()` 原有的 `force` 是跳过抽样前的检查，和这个无关，也不绕过压力保护。`mt.check()` 原来的 `{deep: true}` 还能用。
- **看的是连上的这个节点**：L3、L4 的命令也在它上面执行，所以到从节点上跑时看的是从节点的压力。
- **mongos 上只看了 mongos 自己**：mongos 的 `serverStatus` 只有连接数，8.0 起还有它自己的锁队列（3.6～8.0.4 实测）。缓存和票据在各分片上，8.0 之前也没有锁队列，这几项在 mongos 上**不适用**，写在表头的 `scope` 一行里，不算进 `unknown`。L3 / L4 的命令在 mongos 上**放行时也会打出** `pressureGuard: 没到 CRIT：…` 和 `scope` 两行，写明只看了这个 mongos、没看各分片：**它不代表各分片的压力**，而经 mongos 逐个集合的命令（`mt.colls()`、`mt.frag()` 等）会发到各分片。要看分片的压力，连到分片的成员上执行；MongoTab 不会自动去各分片查。`mt.conns()` 看的就是这个 mongos 的客户端，放行时不打。`mt.shards()` 读的是配置服务器。
- **不适用和拿不到分开**：mongos 上没有的项、存储引擎不是 WiredTiger（比如 mmapv1）时的缓存和票据是不适用，写在 `scope` 里；本应有却拿不到的项写在 `unknown` 里。个别项拿不到不拦，按拿到的几项判断，但**放行时也会打出** `pressureGuard` 和 `unknown` 两行，说明只查了其余几项，不代表实例的压力没问题。
- **整个检查做不了时是 UNKNOWN，和 CRIT 一样处理**：`serverStatus` 失败（超时、网络错误、没有权限），或者适用的几项一项都拿不到时，看不出压力，就不当作没有压力：能降级的降级，不能降级的不执行，表头的 `pressureGuard` 写 `UNKNOWN` 和原因。确实要执行时加 `{ignorePressure: true}`，其他限制照旧。
- 检查本身是一次 `serverStatus`（不取 `repl`、`metrics`、`locks` 这几段），开销是 L1。五项都拿到、都没到 CRIT 的 mongod 上什么都不多打印。
- `mt.help('名字')` 的“开销”一段里有一行“压力大时”，写明这个命令会怎么做。
