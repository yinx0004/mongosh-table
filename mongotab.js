// SPDX-License-Identifier: MIT
// MongoTab https://github.com/yinx0004/mongosh-table
// Copyright (c) 2026 Sherry Yin. Released under the MIT License: https://github.com/yinx0004/mongosh-table/blob/main/LICENSE
//
// MongoTab (mongotab.js) — 在 mongosh 里把结果排成 MySQL 风格的表格 / \G 竖排
// 也能在老的 mongo shell（MongoDB 5.0 及更早版本自带的 mongo 命令）里用。
//
//   load('/path/to/mongotab.js')
//   t(db.orders.find({status: 'PAID'}))          // 表格（太宽自动竖排）
//   g(db.orders.findOne())                         // 竖排，相当于 MySQL 的 \G
//   t(rs.status().members, 'name,stateStr,health,optimeDate')
//   mt.ps() / mt.repl() / mt.colls() ...           // DBA 常用命令，mt.cmds() 列出全部
//   mt.help()
//
// 只新增三个全局函数 t、g、mt（名字已被占用就跳过，并提示改用 mongotab.xxx），
// 不改 shell 的任何对象、prototype 和配置；退出会话即失效。
//
// 写法约定：mongosh 加载脚本时要改写其中每个函数（让数据库调用能同步地写），这一步的耗时
// 随文件里函数个数的平方增长（680 个函数约 5 秒，410 个约 2.4 秒；老 mongo shell 不受影响）。
// 所以尽量少写函数：遍历用 for 循环而不是 forEach / map 回调；提示信息写成带 {0} 的字符串；
// 常用操作用 pluck、attempt、matchAny、dropBlank 这些现成的小工具。
(function () {
  'use strict';

  var VERSION = '1.1.0';
  var MARK = '__mongotab__';

  // mongosh 跑在 Node 上，有 globalThis / process / Intl；老的 mongo shell 都没有：
  // 全局对象用 Function('return this') 拿，环境变量只有 4.4 起的 _getEnv 能读，时区名（Intl）不支持。
  var root = typeof globalThis !== 'undefined' ? globalThis : Function('return this')();
  function getEnv(name) {
    var v = safe(function () { return process.env[name]; });
    if (v == null && typeof _getEnv === 'function') v = safe(function () { return _getEnv(name); });
    return v ? String(v) : '';
  }

  // ───────────────────────── 配置 ─────────────────────────
  var cfg = {
    limit: 50,          // 游标 / 数组最多显示多少行
    maxCol: 40,         // 表格单列最大显示宽度
    tz: 'UTC',          // 'UTC' | 'local' | '+08:00' | 'Asia/Shanghai'
    nullText: 'NULL',
    missingText: null,  // 字段不存在时的显示；null = 跟随语言：(无字段) / (missing)
    color: null,        // null = 终端里自动开启
    width: null,        // 终端宽度，null = 自动检测
    depth: null,        // 嵌套展开层数，null = 全部展开
    showCmd: true,      // mt.ps() 等 DBA 命令先打印等价的原生命令
    // 生产上的保护（0 = 不限），每次调用也可以单独给，如 mt.cache({maxColls: 5000})
    maxTimeMS: 10000,   // 要读票据的命令（列库 / 集合 / 索引、读 oplog、$collStats / $indexStats、$sample...）和 $currentOp 每次最多执行多久
    maxColls: 1000,     // 逐个集合查的命令（mt.cache()、mt.unusedIdx()...）最多查多少个集合
    budgetMs: 30000,    // 逐个集合查的命令最多花多少毫秒，从开始列集合算起；mt.conns() 取 $currentOp 的结果也算在里面（软预算，只在两批结果之间检查）
    enumLimit: 10000,   // mt.conns() 当前连接数到了这么多就不枚举连接（$currentOp），{all: true} 照样枚举；必须是正整数，没有“0 = 不限”
    checkThresholds: null,   // mt.check() 改过的阈值（只存改过的键），见 CHECK_TH
    lang: detectLang()  // 'zh' | 'en'：MONGOTAB_LANG > LC_ALL / LC_MESSAGES / LANG > 系统区域
  };

  // mongosh 的异步改写下，try 里直接 return 一个调用的结果，失败时 catch 接不住（返回的是还没完成的 Promise），
  // 所以先赋值再 return：改写后赋值处会 await，错误在 try 里抛出
  function safe(fn, dflt) { try { var r = fn(); return r; } catch (e) { return dflt; } }
  // safe 的不用写回调的版本：attempt(runCmd, a, cmd)、attempt(JSON.parse, s)、attempt(getProp, v, '_bsontype')
  function safeT(fn, dflt) { try { var r = fn(); return r; } catch (e) { if (isTimeout(e)) throw e; return dflt; } }   // 同 safe()，但超时照常抛出
  // 参数按实际个数传（老 shell 的 Timestamp 等会检查 arguments.length）；直接调用，不用 apply（mongosh 改写函数时要直接调用才会 await）
  function attempt(fn, a, b, c, d) { try { var n = arguments.length, r = n > 4 ? fn(a, b, c, d) : n > 3 ? fn(a, b, c) : fn(a, b); return r; } catch (e) { return undefined; } }
  function getProp(o, k) { return o[k]; }
  // 常用的几个数组操作写成循环，省掉回调（mongosh 加载时每个函数都要改写，函数越少越快）
  function pluck(arr, k) { var out = []; for (var i = 0; i < arr.length; i++) out.push(arr[i][k]); return out; }
  function fill(n, v) { var out = []; for (var i = 0; i < n; i++) out.push(v); return out; }
  function matchAny(key, pats) { for (var i = 0; pats && i < pats.length; i++) if (matchCol(key, pats[i])) return true; return false; }
  // 子表 key 下的列：['members.name', 'x'] → ['name']
  function childPats(key, pats) {
    var out = [];
    for (var i = 0; pats && i < pats.length; i++) if (pats[i].indexOf(key + '.') === 0) out.push(pats[i].slice(key.length + 1));
    return out;
  }
  // 某一列在所有行里都是 ''（这个版本没有这项）就去掉
  function dropBlank(rows, keys) {
    for (var i = 0; i < keys.length; i++) {
      var blank = true;
      for (var j = 0; j < rows.length && blank; j++) if (rows[j][keys[i]] !== '') blank = false;
      if (blank) for (j = 0; j < rows.length; j++) delete rows[j][keys[i]];
    }
  }

  // ───────────────────────── 提示信息（中 / 英） ─────────────────────────
  function normLang(l) { return /^zh/i.test(String(l || '')) ? 'zh' : 'en'; }
  function detectLang() {
    var v = getEnv('MONGOTAB_LANG') || getEnv('LC_ALL') || getEnv('LC_MESSAGES') || getEnv('LANG');
    if (!v) v = safe(function () { return Intl.DateTimeFormat().resolvedOptions().locale; }, '');
    return normLang(v);
  }
  function helpRow(label, desc) { var w = dw(label); return '  ' + (w < 29 ? label + ' '.repeat(29 - w) : label + '   ') + desc; }   // 按显示宽度对齐（中文占 2 列）
  var HELP_EXAMPLES = [
    "    t(db.orders.find({status: 'PAID'}).sort({_id: -1}))",
    "    t(rs.status().members, 'name,stateStr,health,optimeDate,syncSourceHost')",
    "    t(db.currentOp({active: true}).inprog, 'opid,secs_running,op,ns,client,desc')",
    "    t(db.serverStatus(), 'connections,opcounters,mem')",
    '    t(db.adminCommand({listDatabases: 1}).databases)',
    '    t(db.orders.getIndexes())'
  ];
  var MSG = {
    zh: {
      badTz: "mongotab: 无法识别的时区 '{0}'，可用 'UTC'、'local'、'+08:00'、'Asia/Shanghai'",
      noIntl: "mongotab: 老的 mongo shell 不支持时区名 '{0}'，请用 'UTC'、'local' 或 '+08:00' 这样的偏移",
      more: '(只显示前 {0} 行，还有更多；用 {2}(x, {limit: {1}}) 看更多)',
      partial: '(共 {1} 行，只显示前 {0} 行)',
      missing: '(无字段)',
      noDb: '没有连接数据库',
      unauthorized: '没有执行 {0} 的权限，需要 clusterMonitor 角色（或 root）',
      cmdFailed: '{0} 执行失败：{1}',
      timedOut: '{0} 没在 {1} ms 内返回（maxTimeMS）：服务器可能很忙，或者读票据用完了；mt.ps()、mt.status() 不用票据，还能看',
      psMore: '只列了前 {0} 个，还有更多：{limit: 0} 全部列出，或者用 secs、ns 缩小范围',
      cfActive: '执行中、发生过写冲突的操作',
      cfActiveOld: '4.2 之前 $currentOp 里没有写冲突次数，这一段看不到',
      cfNone0: '没有',
      cfRecent: '最近 {0} 分钟有写冲突的操作（按集合、操作和写法）',
      cfSrcProfile: '来源：profiler（{0|、}），倒着读了 {1} 条，其中 {2} 条在这段时间里，最早的是 {3}',
      cfSrcLog: '来源：慢日志（getLog 只有最近的 {0} 行，最早的是 {1}）',
      cfNoProfile: '；要查的库没有开 profiler 或这段时间没有记录，所以用的是慢日志',
      cfCapped: '读到上限就停了（全局 maxEntries {0}、每个库 maxEntriesPerDb {1}）：更早的记录没看，覆盖的时间可能比要求的短',
      cfUnknownShape: '（看不出条件）',
      cfConc: function (ns, p1, shape, p2, id) { return '冲突集中在：集合 ' + ns + '（' + p1 + '），写法 ' + shape + '（' + p2 + '）' + (id ? '，_id ' + id : '') + '；只算记录下来的操作'; },
      cfFailed: 'failed 是有冲突、最后也失败了的条数，errors 是失败的原因；超时等失败不一定是冲突造成的',
      cfNone: '最近 {0} 分钟记录下来的操作里没有写冲突',
      cfSlowOnly: 'profiler level 1 和慢日志都只记录慢操作（还受 sampleRate、filter 影响）：冲突了但不慢的不在下面，只计入上面的整台冲突数',
      cfRatio: 'conflicts/updated 只是两个速率的比值，不是有冲突的请求占比：一个请求可以冲突多次，冲突也可能来自删除和事务',
      csNoMetrics: 'serverStatus() 里没有 metrics.commands',
      csBadGroup: "groupBy 只能是 'category'，不是 {0}",
      csBadSort: "sort 可以是 'ops'（默认，最多的在前）、'failed'、'failed%'、'name'，不是 {0}",
      csBadCat: '没有类别 {0}，可以是：{1|、}',
      csNone: function (smp, filt) { return (filt ? '没有符合条件的命令' : '没有命令') + (smp ? '在采样期间执行过' : '执行过'); },
      csDown: '这些命令两次采样之间计数变小了，不能相减，没有算进来：{0|、}',
      hotTotals: '，启动以来累计',
      hotWrites: '各集合的写入（top）',
      hotNoWrites: function (smp) { return smp ? '采样期间没有写入' : '启动以来没有写入'; },
      hotTopMongos: '各集合的写入速率要连 mongod 看（mongos 上没有 top 命令），这里只看执行中的写入',
      hotSameDoc: '这一刻同时在改同一个文档的写操作',
      hotSameShape: '这一刻同一种写法的并发写操作',
      hotNoDoc: '没有两个以上的写操作在改同一个文档',
      hotNoShape: '没有两个以上的写操作用同一种写法',
      hotTrunc: '{0} 个写操作的命令太长被截断了，看不出改的是哪个文档，没有算进来',
      hotSnap: '只看这一刻正在执行的写操作；写入都很快时很难碰上，可以多跑几次，或用 mt.conflicts() 看记录下来的写冲突',
      hotSnapHist: '只看这一刻正在执行的写操作；写入都很快时很难碰上，下面看最近一段时间的 oplog',
      rp: {
        title: '复制链路（连的这个节点）',
        onPrimary: '这是主节点：拉取、回放、buffer 在从节点上，连从节点执行 mt.repl() 看',
        notSecondary: '这个节点是 {0}，没有在复制；拉取、回放要连从节点看',
        applySlow: '回放跟不上拉取：buffer 每秒多 {0} 条。瓶颈可能在这个节点的回放（锁如 fsyncLock、磁盘、索引多、大事务），不太像是网络',
        applyStalled: '回放停住了：buffer 里有 {0} 条，这段时间一条也没回放，也没在拉取。可能是这个节点上有锁（如 fsyncLock）或者磁盘卡住了',
        bufFull: 'buffer 用了 {0}：满了会暂停拉取',
        fetchSlow: '这个节点落后 {0}，buffer 却是空的：拉取跟不上，瓶颈可能在拉取这一侧（网络、同步源 {1} 的负载）',
        noSource: '这个节点没有同步源（syncSource 是空的），不在拉取：连不上别的成员，或者正在挑同步源；看上面成员表里谁不健康',
        margin: '{0} 的余量只剩 {1}，不到 oplog 窗口（{2}）的一半：继续落后的话可能掉出同步源的窗口，那样就要重新初始同步（它的同步源是这个节点，按这个节点的 oplog 算）',
        marginApplied: '；余量按它回放到的位置算，它写进 oplog 的位置可能更新，所以是保守估算',
        marginNoCfg: '；rs.conf() 没读到，不知道它是不是延迟成员：是的话，落后里有一部分是设定的延迟',
        marginDelayed: '延迟成员 {0} 比设定的延迟（{1}）多落后了 {2}，余量只剩 {3}，不到 oplog 窗口（{4}）的一半：多出来的这部分是复制没跟上，继续落后的话可能掉出同步源的窗口，那样就要重新初始同步',
        delayCap: '{0} 是延迟成员，设定延迟 {1}，占了这个节点 oplog 窗口（{2}）的 {3}：这是 oplog 大小和延迟设置的容量问题，不是复制异常；写入变多、窗口短到不足 {1} 时它会掉出窗口。可以加大 oplog，或者调小延迟',
        cfgWhen: '（有成员的余量不到窗口一半时读，看延迟设置）',
        marginCov: '（{0}；算了 {1} 个从这个节点同步的成员，{2} 个的同步源在别的节点）',
        elsewhere: '这些成员的同步源不是这个节点，余量要到同步源上执行 mt.repl() 看：{0|、}',
        stale: '服务端说这些成员的数据太旧了（too stale），要重新初始同步：{0|；}',
        termChanged: '采样期间 term 变了（发生了选举）：延迟趋势都写 UNKNOWN',
        idle: '主节点这段时间没有新写入：延迟只会变小或不变，趋势只反映这段时间',
        catchUp: 'catchUpIn 是按这段时间的速度估算的，假设主节点的写入量和这段时间一样；写入变多时会更久',
        trendUnknown: 'trend 是 UNKNOWN 的成员：两次采样之间状态或同步源变了、重启了、心跳没更新、换了主节点，或者复制位置倒退了',
        trendRes: '延迟只精确到秒：lagChange/s 按这 {0} 秒算，变化在 1 秒以内算 STABLE；延迟成员按 excessLag（延迟 − targetDelay）算'
      },
      bd: {
        firstOnly: '只看了前 {0} 条：这里没有大文档不代表整个集合没有',
        shellSize: '，4.4 之前没有 $bsonSize：把文档读回来在 shell 里算大小',
        dist: '大小分布（抽到的）',
        top: '抽到的最大的文档',
        topMin: '抽到的 {0} 以上的文档',
        noneMin: '抽到的没有 {0} 以上的',
        near16: '超过 8 MB，离 16 MB 的上限不远了',
        byCap: '按平均大小只抽了 {0} 条（要的是 {1} 条）：{2}（maxBytes）÷ 平均大小；{maxBytes: 0} 不限',
        capped: '抽到的加起来 {0}，到了 maxBytes（{3}）就停了，只有 {1} 条，不是 {2} 条：有特别大的文档；服务端已经读了的撤销不了',
        sampleMax: 'sampleMax、p95 只是抽到的这些里的，不是全集合的最大值；抽样找不到很少的几条大文档，可以多抽一些或者按条件查',
        biased: '抽到的平均（{0}）是全集合平均（{1}）的 {2} 倍：$sample 偏向大文档，上面的分布、p50、p95 都偏大；适合用来找大文档，不适合估算大文档占多少'
      },
      bg: {
        reads: '最近 {0} 分钟记录下来的大读（单条 {1} 以上）',
        noneReads: '没有单条 {0} 以上的读',
        readSum: '按集合和写法汇总（合计 {0} 以上）',
        noneSum: '没有合计 {0} 以上的',
        slowOnly: 'profiler level 1 和慢日志只记录慢操作（还受 sampleRate、filter 影响）：返回很多但很快的读不在这里',
        writes: '最近 {0} 秒 oplog 里大的写入（单条 {1} 以上）',
        noneWrites: '没有单条 {0} 以上的写入',
        writeSum: '按集合和类型汇总（合计 {0} 以上）',
        mongos: '经 mongos 看不了 oplog：连各分片的成员（最好是从节点）执行 mt.bigops({history: true})',
        old: '4.4 起才能在服务端算 oplog 条目的大小（$bsonSize）；更早的版本要把整条 oplog 读回来，不做',
        payload: 'oplogUpdatePayload 是 oplog 里 update 的修改内容，不是写盘的量：几十字节的修改可能落在很大的文档上',
        inApply: '其中 {0} 次写入在 applyOps 里（事务、8.0 起的批量插入等），按每一项算；跨分片事务按 prepare 时写的算，不看有没有提交'
      },
      // 压力保护：L3 / L4 的路径先看实例的压力
      pg: {
        crit: '{0} {1}（CRIT ≥ {2}）',
        stop: '没有执行',
        unknown: '{0|、}（拿不到，没算）',
        override: '加 {ignorePressure: true} 照样执行：只跳过压力保护，maxTimeMS、maxColls / budgetMs、打开文件数、maxEntries 等限制照旧',
        forced: '按 {ignorePressure: true} 照样执行',
        noCheck: 'UNKNOWN：serverStatus 失败（{0}），看不出实例的压力，按 CRIT 一样处理',
        noFields: 'UNKNOWN：serverStatus 里缓存、票据、锁队列、连接数一项都没有，看不出实例的压力，按 CRIT 一样处理',
        pass: '没到 CRIT：{0}',
        unknownPass: '{0|、}（拿不到，没算）：只查了其余几项，不代表实例的压力没问题',
        mongosScope: function (keys, queueVer, shards) {
          return '只看了这个 mongos 自己' + (shards ? '，没看各分片，而这个命令会经 mongos 发到各分片' : '') +
            '；mongos 上没有 ' + keys.join('、') + (queueVer ? '（queue 8.0 起才有）' : '') + '，这几项不适用';
        },
        engineScope: '存储引擎是 {0}，没有 {1|、}，这几项不适用'
      },
      wt: {
        rate: 'waitMs/s 是这段时间里所有线程等的时间加起来 ÷ 秒数，1000 大约相当于一直有 1 个线程在等；waits/s 是这段时间里的等待次数',
        avg: 'avgMs = waitMs ÷ waits，是按这段时间的增量估算的，不是已经结束的等待的平均时长：锁的次数在开始等时记、时间边等边记，跨采样边界的等待让它偏大或偏小；票据的次数和时间都在排完队时记',
        overlap: '各行口径不同，同一个操作可能同时算在几行里（比如等锁时也在等票据），不能相加，也不说明谁是原因',
        totals: '{interval: 0}：上面是启动以来的累计值（waitMs 是所有线程等待时间的合计），适合和之前的结果比，看不出现在的情况',
        oldTickets: '7.0 之前没有票据排队的次数和时间，只看得到现在用了几个（now：用了几个 / 一共几个）',
        ticketsOut: '{0} 票据现在全用完了，新的操作要排队：用 mt.ps() 看是哪些操作占着',
        lagged: 'flow control 正在限流（isLagged）：多数派提交点落后太多，主节点的写入被限速，用 mt.flow() 看',
        cacheFull: '缓存用了 {0}，到了 MongoTab 的判断线 95%（WiredTiger 默认的 eviction_trigger 也是 95%，实际配置的看 mt.engine() 的 thresholds）：过了实际的触发线，应用线程要帮忙驱逐，这部分时间算在它们自己的耗时里',
        cacheDirty: '脏数据占缓存的 {0}，到了 MongoTab 的判断线 20%（WiredTiger 默认的 eviction_dirty_trigger 也是 20%，实际配置的看 mt.engine() 的 thresholds）：过了实际的触发线，应用线程要帮忙把脏页写回',
        cacheTimeout: '有操作等缓存空间等到了超时（timedOutForCache）',
        more: '细看：锁 mt.locks()，票据和缓存 mt.engine()，flow control mt.flow()，写冲突 mt.conflicts()，正在执行的操作 mt.ps()'
      },
      dg: {
        title: '最近 {0} 分钟记下来的操作，按集合、操作和写法汇总',
        none: '最近 {0} 分钟没有记下来的操作',
        badSort: "sort 可以是 'totalMs'（默认，合计耗时最多的在前）、'count'、'avgMs'、'p95Ms'、'maxMs'、'docsExamined'、'keysExamined'，不是 {0}",
        cut: "{0} 行慢日志被 getLog 截断了（4.4 之前每行只留前 512 个字符，4.2 是 1024 个，行尾的耗时没了），没算进去：命令长的用 profiler（{source: 'profile'}）或看 mongod 的日志文件",
        plans: '有的写法用了不止一个计划（plan 列里逗号隔开）：条件里的值不同走了不同的索引，或者计划缓存换过计划，用 mt.planCache() 看',
        slowOnly: '只统计 profiler / 慢日志记下来的操作：慢于 slowms（现在是 {0} 毫秒）的，还受 sampleRate、filter 影响。totalMs 不是整台的负载，快但次数很多的操作不在这里，用 mt.cmdstats()、mt.top() 看',
        sampled: 'sampleRate 是 {0}：慢操作只记了大约这个比例，count、totalMs 跟着偏小，avgMs、p95Ms 不受影响',
        ratios: '放大倍数是 Σ扫描 ÷ Σ分母：读按返回的条数（…PerReturned），写按匹配的条数（…PerMatched，update 和 findAndModify 用 nMatched，delete 用 ndeleted），返回 0 条的也算在里面，分母合计是 0 写 —；zeroResultOps 是其中返回或匹配 0 条的次数。aggregate 的返回条数是管道的输出，不等于匹配的文档数，count、distinct 没有返回条数不算，所以只在同一种操作里比，不是统一的效率评分；这些也只代表记下来的慢样本，慢的往往扫得更多',
        sortStage: 'sortStage% 是计划里有阻塞排序（SORT）阶段的样本比例（find、aggregate、findAndModify）：没用上索引的顺序，要先取齐再排；数据多时可能落盘（usedDisk），看能不能建一个带排序字段的索引'
      },
      hotHist: {
        title: function (secs, op) { return '最近 ' + secs + ' 秒 oplog 里' + ({ update: '被更新得最多的文档', insert: '插入的文档', 'delete': '被删除的文档', write: '被写得最多的文档' })[op]; },
        badOp: "op 可以是 'update'（默认）、'insert'、'delete'、'write'，不是 {0}",
        mongos: '经 mongos 看不了 oplog：连各分片的成员（最好是从节点）执行 mt.hot({history: true})',
        noRs: '不是副本集成员，没有 oplog',
        arbiter: '仲裁节点没有 oplog',
        none: '这段时间 oplog 里没有符合条件的写入',
        cut: '读到 maxEntries（{0} 条）就停了，只覆盖了 {1}；要看更长可以调大 maxEntries，或缩短 seconds',
        timeout: '读 oplog 超过 maxTimeMS（{0} ms），只统计了读到的 {1}',
        tailCmd: "local.oplog.rs.find().sort({$natural: -1})（从新往旧读到 now - {0}s 为止，最多 {1} 条）",
        cutNew: '区间里超过 maxEntries（{0} 条），只统计了最新的 {0} 条，覆盖最近 {1}；要看更长可以调大 maxEntries，或缩短 seconds',
        timeoutNew: '读 oplog 超过 maxTimeMS（{0} ms），只统计了读到的最近 {1}',
        maxEvents: '写入数到了 maxEvents（{0}）就停了，只统计了 {1}',
        oplogShort: 'oplog 只保留了最近 {0}，比 seconds 短',
        txn: '其中 {0} 次写入来自 {1} 个事务（applyOps 展开）',
        unresolved: '{0} 次写入属于还没看到提交的事务（跨分片事务 prepare 了、提交不在读到的范围里，或者大事务没读全），没有算进来',
        unparsed: '{0} 条 oplog 看不出改的是哪个文档，没有算进来',
        primary: '读 oplog 在主节点上也有开销，可以连从节点跑（从节点上的 oplog 一样）'
      },
      dsCapped: '读到 {0} 就停了（maxBytes），只分析了 {1} 条，不是 {2} 条：文档很大时少抽一些，如 {sample: 100}；{maxBytes: 0} 不限',
      pfTxn: '没提交的事务（开了 {0}）',
      pfOp: 'opid {0} {1} {2}（{3}）',
      pfNoOps: '看不了正在执行的操作，不知道库上有没有占着写锁的操作',
      pfPartial: '正在执行的操作只取到前 {0} 条（$currentOp 没读完），不知道库上有没有占着写锁的操作',
      pfWait: '1 秒内没拿到库锁',
      pfSkip: '这些库没查 level：{0|；}。4.4 之前 profile 命令要拿库锁，库上有占着写锁的操作或者没提交的事务时，它和后面这个库的写入都会排队；等这些操作结束再查',
      slSkip: 'profiler 的设置没查（{0}）：4.4 之前 profile 命令要拿库锁，库上有占着写锁的操作或者没提交的事务时会让这个库的写入排队；下面的慢查询照常列出',
      psHidden: function (all) { return all ? '，去掉 $currentOp 自己' : '，去掉 $currentOp 自己、内部线程和驱动心跳的长轮询'; },
      onMongos: '{0} 要连到副本集成员上执行，当前连的是 mongos',
      onMongosD: '{0} 要连到 mongod（副本集成员或单机）上执行，当前连的是 mongos；分片集群里连到各分片的成员上',
      notRs: '{0} 只适用于副本集，当前是单机（standalone）',
      needColl: "mt.idx() 需要集合名，例如 mt.idx('orders')、mt.idx('shop.orders') 或 mt.idx(db.orders)",
      noColl: '集合 {0} 不存在',
      ixFiles: '数据文件（dbPath 下，是这个节点上的：同一个集合在别的成员上文件名不一样）',
      ixFilesShard: '数据文件（各分片主节点 dbPath 下的：分片的其他成员上文件名不一样）',
      clFileNone: "mt.colls({file}) 需要文件名，例如 mt.colls({file: 'collection-7-3934045586231029179.wt'})；也可以是数组，或直接贴 ls 的输出",
      clFileMongos: 'mt.colls({file}) 要直连文件所在的 mongod：文件名每个节点不一样，当前连的是 mongos',
      clWt: {
        wt: 'WiredTiger 的元数据和检查点信息', turtle: 'WiredTiger.wt 的元数据', lock: 'WiredTiger 的锁文件', ver: 'WiredTiger 的版本标记',
        hs: '旧版本数据（history store，4.4 起）', las: '旧版本数据溢出表（lookaside，4.0～4.2）', catalog: 'MongoDB 目录：集合、索引和文件的对应',
        sizer: '各集合的文档数和数据量', mlock: 'mongod 的锁文件（里面是 pid）', sbson: '存储引擎的启动设置', journal: '日志（journal）目录', log: '日志（journal）文件',
        ftdc: '诊断数据（FTDC）', tmp: '内部临时表（如建索引时用），用完就删', tmpdir: '排序、聚合落盘的临时文件目录'
      },
      clMiss: '没找到',
      clNoCatalog: '$listCatalog 用不了（{0}），改为逐个集合查 $collStats',
      clCatalogAuth: '没有权限：要 readAnyDatabase 或 backup 角色',
      clSkipped: '跳过了 {0} 个不像数据文件名的：{1}',
      clMissCut: '没查完所有集合（见上一行）；',
      clMissWhy: function (n, me, cut, ver) {
        return '没找到的 ' + n + ' 个可能是：' + cut + '别的节点上的文件（同一个集合在各成员上文件名不一样，节点重启后新建的集合换一个后缀；要连到这块磁盘所在的节点上查' + (me ? '，当前是 ' + me : '') + '）；' +
          '刚删掉的集合（删掉后文件还会在磁盘上留到' + dropLinger(ver, 'zh') + '，这期间已经查不到）';
      },
      noOplog: 'local.oplog.rs 是空的',
      total: '合计 {0}',
      sampled: '，间隔 {0} 秒采样两次算 ops/s',
      topSampled: '，间隔 {0} 秒采样两次，显示这段时间内的耗时（毫秒）',
      topTotals: '，启动以来累计（毫秒）',
      profOff: '没有开 profiler（level 0），可用 db.setProfilingLevel(1, {slowms: 100}) 打开',
      badSort: '{0} 的 sort 可以是 {1}，或排序文档如 {2}',
      sortChoices: {
        slow: "'desc'（默认，最新的在前）、'asc'（最早的在前）、'ms'（最慢的在前）",
        ps: "'desc'（默认，运行最久的在前）、'asc'（最短的在前）、'opid'",
        txns: "'desc'（默认，开得最久的在前）、'asc'（最短的在前）"
      },
      noLockWait: '没有在等锁的操作',
      noTxn: '没有未提交的事务',
      badSev: "mt.log() 的 sev 可以是 'F'、'E'、'W'、'I'、'D'：只看这个级别及更严重的",
      logTail: '(共 {1} 行，只显示最后 {0} 行)',
      fragTotal: '合计可回收 {0}（数据 {1}，索引 {2}）',
      cacheSum: '以上集合在缓存里合计 {0}，占已用缓存的 {1}',
      noTtl: '没有 TTL 索引',
      ttlSkip: { hidden: 'hidden，不能 hint', multikey: 'multikey，要读完整个日期范围', plan: '计划不是有界的索引扫描' },
      ttlSkipped: '这些 TTL 索引没取最早的一条（会读太多）：{0|、}',
      ttlDetail: '默认不查各 TTL 索引最早的一条；要看 oldest、overdueSecs 用 mt.ttl({detail: true})（每个 TTL 索引先 explain，计划有界才查）',
      ttlNoDeletes: '这 {0} 秒里没观察到 TTL 删除：不代表没有过期的数据，也不代表 TTL 线程卡住了；看各索引的 overdueSecs（detail: true）和 ttlMonitorEnabled',
      ttlShortIv: 'interval（{0} 秒）比 ttlMonitorSleepSecs（{1} 秒）短：TTL 线程每 {1} 秒才跑一轮，这段时间可能一轮都没碰上',
      ttlSmpReset: '采样期间 TTL 的计数变小了（重启了？），删除速率不算',
      ttlScope: 'deleted/s 是整个实例的删除速率，不能据此判断是哪个集合在删、哪个集合积压',
      noUnused: '没有没被用过的索引',
      unusedYoung: '另有 {0} 个索引计数开始不到 {1} 天（since 太近），没列出；{days: 0} 全部列出',
      unusedNode: '计数只是本节点 {0} 的：只被从节点读用到的索引在这里也是 0 次，副本集每个成员都要各查一次',
      unusedMongos: '经 mongos 时是各分片接到请求的那个节点（通常是主节点）的计数，从节点上的使用看不到',
      unusedHide: function (hide) { return hide ? "确认各成员都没用后，先 db.集合.hideIndex('名字') 观察一段时间，再 dropIndex" : '确认各成员都没用后再 dropIndex（4.4 起可以先 hideIndex 观察）'; },
      noDocs: '集合是空的，没有可以抽样的文档',
      dsViewBlock: function (stages, base) {
        return '视图的管道里有 ' + stages + '：要先读完 ' + base + ' 的全部数据才出得了结果，抽样等于全表扫描。确定要做就加 {force: true}；或者看底层集合：mt.desc(' + jsStr(base) + ')';
      },
      dsBigSample: '要抽 {0} 条，不少于集合 {1} 条的 5%：这时 $sample 会扫描全表（{2}）再随机排序。少抽一些，如 {sample: {3}}，或者加 {force: true}',
      dsBigShard: '要抽 {0} 条：经 mongos 时每个分片都按 {0} 条抽，分片 {1} 只有 {2} 条（{3}），不少于它的 5%，这个分片会扫描全部数据再随机排序。少抽一些，如 {sample: {4}}，或者加 {force: true}',
      dsFirst: '取的是前 {0} 条，不是随机抽样：视图和时序集合上 $sample 会全表扫描，所以默认这样取；{force: true} 改用 $sample',
      dsNoStats: '取的是前 {0} 条，不是随机抽样：拿不到集合的条数和大小（$collStats 里没有 count / size），判断不了 $sample 会不会扫全表；{force: true} 改用 $sample',
      dsNoType: '看不到 {0} 的类型（listCollections 失败）：不知道是不是视图，没有抽样。确定是普通集合可以加 {force: true}',
      dsViewChain: '视图 {0} 依赖的视图读不全（viewOn 链在 {1} 断了，或超过 20 层）：确认不了管道里没有要读完全部数据的阶段，没有抽样。可以看底层集合，或者加 {force: true}',
      noVar: '没有名字里含 {0} 的参数',
      // mt.vars({group: 'timeouts'})
      vg: {
        none: function (g, where) { return '这里（' + where + '）没有 ' + g + ' 这一组的参数' + (g === 'sharding' ? '：不是分片集群，或者这一组在别的进程上（迁移的在分片上，均衡器的在配置服务器上）' : where === 'mongos' ? '：在 mongod 上看' : ''); },
        noOpts: 'getCmdLineOpts 读不到（没有权限？）：启动配置那几行和按进程角色列的参数没列',
        defaults: 'default 是 3.6～8.0 各版本最新补丁的官方镜像上实测的（mongos、分片、配置服务器上也测过）；— 是没核实的（没测过的版本，或者同一版本各补丁不一样，比如 6.0 的读写票据数），这些不判断 changed。“没设”只说明启动配置里没有这一项',
        security: '这里只列配置的事实，不推断安全状态：authorization 没设时，keyFile、clusterAuthMode 等配置也可能让授权打开；实际有没有开认证，用一个没有权限的连接试一下最准',
        shardOnMongos: '迁移和清理孤儿文档的参数在分片的主节点上看，balancerMigrationsThrottlingMs 在配置服务器的主节点上看',
        shardElsewhere: '有的参数只在别的角色上列：迁移和清理孤儿文档的在分片上，balancerMigrationsThrottlingMs 在配置服务器上',
        mongosSkip: 'mongos 也报复制、存储的参数，但在它上面不起作用，这两组在 mongod 上看',
        mean: {
          maxIndexBuildMemoryUsageMegabytes: '建索引最多用多少内存（MB），超了就写临时文件',
          internalQueryExecMaxBlockingSortBytes: '内存排序最多用多少字节（4.2 及以前），超了就报错，除非 allowDiskUse',
          internalQueryMaxBlockingSortMemoryUsageBytes: '内存排序最多用多少字节（4.4 起），超了要落盘（allowDiskUse）或报错',
          internalDocumentSourceGroupMaxMemoryBytes: '$group 最多用多少内存，超了要落盘或报错',
          allowDiskUseByDefault: 'true：排序、$group 等超了内存上限时默认可以落盘（6.0 起）',
          maxNumActiveUserIndexBuilds: '同时进行的建索引最多几个（4.4 起），多的排队',
          maxSessions: '同时缓存的会话最多几个，满了新会话会失败',
          chainingAllowed: 'true：从节点可以从别的从节点同步（链式复制）',
          replWriterThreadCount: '从节点回放 oplog 的线程上限',
          replBatchLimitOperations: '从节点每批回放最多几条 oplog',
          replBatchLimitBytes: '从节点每批回放最多多少字节（4.0 起）',
          enableFlowControl: 'true：多数派落后太多时主节点限制写入（4.2 起）',
          flowControlTargetLagSeconds: '限流的目标：多数派提交点最多落后几秒',
          maxNumSyncSourceChangesPerHour: '每小时最多换几次同步源（5.0 起）',
          initialSyncTransientErrorRetryPeriodSeconds: '初始同步遇到暂时性错误时重试多久才放弃（4.4 起）',
          oplogFetcherUsesExhaust: 'true：拉取 oplog 用 exhaust 游标（4.4 起，流式复制）',
          'storage.wiredTiger.engineConfig.cacheSizeGB': '启动配置里的缓存大小（GB）；没设时按内存算默认值',
          syncdelay: '检查点间隔（秒）',
          journalCommitInterval: '日志刷盘间隔（毫秒）；0 = 用内置的默认值',
          wiredTigerConcurrentReadTransactions: '同时执行的读的上限（读票据）；7.0 起 0 = 自动调整',
          wiredTigerConcurrentWriteTransactions: '同时执行的写的上限（写票据）；7.0 起 0 = 自动调整',
          storageEngineConcurrencyAdjustmentAlgorithm: '票据数怎么调整（7.0 起）：throughputProbing = 自动，fixedConcurrentTransactions = 按上面两个固定',
          wiredTigerEngineRuntimeConfig: '运行时 setParameter 给 WiredTiger 的配置字符串（只保留最后一次）',
          wiredTigerEvictionDirtyTargetGB: '脏数据驱逐的目标（GB，6.0 起）；0 = 用 WiredTiger 的默认比例',
          wiredTigerEvictionDirtyMaxGB: '脏数据驱逐的触发线（GB，6.0 起）；0 = 用 WiredTiger 的默认比例',
          minSnapshotHistoryWindowInSeconds: '快照读能读多久以前的数据（5.0 起），越大历史存储越大',
          ShardingTaskExecutorPoolMaxSize: '到每个主机的连接池最多几个连接',
          ShardingTaskExecutorPoolMinSize: '到每个主机的连接池最少保持几个连接',
          chunkMigrationConcurrency: '一次迁移里复制文档的线程数（5.0 起，在分片上）',
          migrateCloneInsertionBatchSize: '迁移时每批插入几条；0 = 不限（按 16 MB）',
          migrateCloneInsertionBatchDelayMS: '迁移时两批插入之间停多久（毫秒），用来减轻目标分片的压力',
          orphanCleanupDelaySecs: '迁移完成后等多久才开始删源分片上的孤儿文档',
          rangeDeleterBatchSize: '删孤儿文档每批删几条；4.4 起 2147483647 = 不限',
          rangeDeleterBatchDelayMS: '删孤儿文档两批之间停多久（毫秒）',
          balancerMigrationsThrottlingMs: '均衡器两次迁移之间至少隔多久（毫秒，5.0 起，在配置服务器上）',
          'security.authorization': '启动配置里的 authorization',
          'security.keyFile': '启动配置里的 keyFile（副本集 / 分片成员之间认证用）',
          'net.bindIp': '启动配置里监听的地址；没设时只听 localhost',
          'net.bindIpAll': '启动配置里的 bindIpAll：true = 所有地址都听',
          authenticationMechanisms: '允许的认证机制',
          scramIterationCount: 'SCRAM-SHA-1 的迭代次数',
          scramSHA256IterationCount: 'SCRAM-SHA-256 的迭代次数（4.0 起）',
          enableLocalhostAuthBypass: 'true：还没有用户时，从 localhost 连上来可以建第一个用户',
          tlsMode: 'TLS 模式（4.2 起）',
          sslMode: 'TLS 模式（4.2 之前的名字）',
          clusterAuthMode: '成员之间怎么认证；undefined = 没设'
        }
      },
      vt: {
        badGroup: "group 可以是 'timeouts'、'limits'、'replication'、'storage'、'sharding'、'security'，不是 {0}",
        layers: { query: '查询', cursor: '游标', session: '会话', txn: '事务', election: '选举', writeConcern: '写关注', sharding: '分片', shutdown: '关机' },
        unset: '没设',
        mean: {
          'defaultMaxTimeMS.readOperations': '读操作没带 maxTimeMS 时用的上限（8.0 起的集群参数），0 = 不限',
          cursorTimeoutMillis: '空闲游标多久后被回收；4.4 起会话里的游标另看 enableTimeoutOfInactiveSessionCursors',
          enableTimeoutOfInactiveSessionCursors: 'true：会话里的空闲游标也按 cursorTimeoutMillis 回收',
          localLogicalSessionTimeoutMinutes: '会话多久不用就过期，会话里的游标随之回收；只能启动时设',
          transactionLifetimeLimitSeconds: '事务开始后超过这么久就被中止',
          maxTransactionLockRequestTimeoutMillis: '事务里的操作等锁超过这么久就失败，事务中止；-1 = 等到事务超时',
          electionTimeoutMillis: '联系不上主节点多久后发起选举',
          heartbeatTimeoutSecs: '心跳多久没有回应，就把那个成员当作不可达',
          catchUpTimeoutMillis: '新主节点当选后追数据最多等多久，-1 = 一直等到追上',
          catchUpTakeoverDelayMillis: '数据比新主节点新的从节点等多久后抢主，-1 = 不抢',
          'defaultWriteConcern.wtimeout': '默认写关注等确认的上限（4.4 起），0 = 一直等',
          ShardingTaskExecutorPoolHostTimeoutMS: '连接池里到一个主机的连接多久没用就全部关掉',
          ShardingTaskExecutorPoolRefreshTimeoutMS: '检查池里的连接是否可用时，多久没回应算失败',
          shutdownTimeoutMillisForSignaledShutdown: '收到 SIGTERM 后最多等多久再关，这段时间里告诉驱动它要关了',
          mongosShutdownTimeoutMillisForSignaledShutdown: '同上，mongos 的'
        },
        client: '客户端自己的超时在服务端看不到：connectTimeoutMS、socketTimeoutMS、serverSelectionTimeoutMS、waitQueueTimeoutMS，以及每个查询带的 maxTimeMS，要看应用的连接串和驱动配置',
        changed: 'changed 是和默认值不一样的：默认值是官方 3.6～8.0 实测的，定制版本的默认值可能不同，只作参考'
      },
      blLimit: '记录太多，只看了最近 {0} 条（config.changelog / actionlog）：缩短 hours，或者只看一个集合',
      shNotMongos: '{0} 要连 mongos（分片集群的路由）；单机和副本集没有分片',
      shTitleShards: '── 分片 ──',
      shTitleColls: '── 分片的集合 ──',
      shNoColls: '没有分片的集合',
      shBalancerOff: '均衡器关着：块不会自动迁移，各分片的数据可能越来越不均匀；sh.startBalancer() 打开',
      shDraining: '{0|、} 正在排空（removeShard 之后）：块迁走之前不能删掉；均衡器关着时不会迁',
      shJumbo: '有 {0} 个 jumbo 块：太大、分不开也迁不走，会让分片不均匀；看看分片键的取值是不是太集中',
      shSkew: 'max/min {0}，max/avg {1}（{2} / {3} 个分片）',
      shSkewPart: 'skew 只算没在排空的分片（{0} / {1} 个）：排空中的分片正在把数据迁走，算进去会把最小值拉低',
      shSkewNote: 'skew 是数据分布：只算分片集合、不含孤儿文档，没考虑 zone 的放置要求；size 是未压缩的逻辑数据量（ownedSizeBytes），不是磁盘占用。它不代表读写负载倾斜，也不代表均衡器有故障，这里不判断是否异常；集合表里的 sizeSkew / chunkSkew 是这个集合的 max/avg',
      shSkewNew: '。6.0.3 起均衡器按数据量均衡，块数不均是正常的',
      shSkewOld: '。这个版本没有 $shardedDataDistribution（6.0.3 起才有），只按块数算',
      shSkewFail: '。$shardedDataDistribution 没取到，数据量和文档数算不了（UNKNOWN）',
      pfLevel2: 'level 2 的库（{0|、}）会记录所有操作，影响性能；不是有意开的，在这些库里改回 db.setProfilingLevel(1, {slowms: 100})',
      pfShort: 'system.profile 已经满了、只存了不到 1 小时（{0|、}）：慢查询很快就被覆盖。默认只有 1 MB，可以先停掉 profiler，再用 db.createCollection(\'system.profile\', {capped: true, size: ...}) 重建大一点的',
      pfSlow0: 'slowms 是 0：所有操作都算慢操作，都会写进日志（不论 profiler 级别），日志会很大',
      rsEven: '有投票权的成员是偶数个（{0} 个）：能容忍挂掉的个数和少一个成员时一样，建议改成奇数个',
      rsWriteNone: '有仲裁节点，有投票权的数据节点只有 {0} 个，w: \'majority\' 的写入要 {1} 个确认：任何一个数据节点挂掉或者跟不上，majority 写入就等不到确认，多数派提交点也停住、缓存压力变大；能把仲裁节点换成数据节点最好',
      // mt.rsconf() 的故障模拟；状态词 OK / DELAYED / UNAVAILABLE / UNKNOWN / INVALID 不翻译
      rs: {
        sep: '、', paren: '（{0}）', nMembers: '{0} 个', votes: '{0}，要 {1}', votesRange: '{0}～{1}，要 {2}', ack: '确认 {0} / {1}',
        noPrimary: '没有主节点', noQuorum: '能投票的 {0} 个，要 {1}', noCand: '没有合格的候选人', wait: '要等 {0|、}，{1}',
        unknownBy: '{0|、} 的能力不明', maybe: '可能还有 {0|、}', rmBad: '移除后的配置 MongoDB 不会接受：{0}', plusDelayed: '+延迟 {0}', elecTol: '还能挂 {0} 个（按票数 {1}、按候选人 {2}）', canLose: '还能挂 {0} 个', sp: ' ',
        tolLine: '选举{0}，majority 写入{1}，数据副本{2}', electable: '配置：{0}；现在：{1}', cfgNow: '配置：{0}；现在：{1}', sameAsCfg: '同配置',
        titleFailures: '每个成员单独不可用（failures: 1）', titleUnavail: '这些成员不可用（unavailable）', titleRemove: '移除 {0|、} 以后（remove）',
        titleDomain: '每个故障域整体不可用（domain: {0}）', rowNow: '现在', rowCfg: '配置（rs.status() 取不到）', rowDown: '{0} 不可用',
        rowGroup: '{0} 不可用（{1|、}）', rowRemove: '移除 {0|、} 后', tagArbiter: '（仲裁）', tagDelayed: '（延迟）', tagNoVote: '（votes 0）',
        tagUnknown: '（状态不明）', tagNoKey: '（没有 {0} 标签）',
        nTol: 'tolerance 是这个场景下还能再坏几个：选举 / majority 写入 / 数据副本，— 是已经 UNAVAILABLE；a～b 是有成员拿不准时的范围',
        nStatic: 'OK 是按配置和票数算的，假设剩下的成员彼此连通：不保证真的选得出主、写得进去',
        nNoTag: '{0|、} 没有 {1} 标签，各自单独算一个故障域；它们实际如果和别的成员在同一个机房，结果会更差',
        nNoStatus: 'rs.status() 取不到（{0}）：现在的状态不明，场景按配置算',
        nNewly: '{0|、} 是新加的成员，初始同步完成前不投票（rs.status() 的投票成员数里没有它们），现在按不投票算',
        nVerUnknown: 'rs.status() 里这个成员的配置版本是 {0}，rs.conf() 的是 {1}：两次读取之间配置变了（或者确认不了），现在的选举、majority 写入和场景模拟都写 UNKNOWN；稍后再看一次',
        nVmcMissing: function (v) { return (v ? '服务端是 ' + v + '，rs.status() 却没有 votingMembersCount（4.4 起应该有）' : '不知道服务端版本，rs.status() 里也没有 votingMembersCount') + '：看不出新加的成员是不是还在初始同步、暂时不投票，现在的选举和 majority 写入写 UNKNOWN'; },
        nNewlyUnknown: 'rs.status() 的投票成员数是 {0}，配置里是 {1}，分不出是哪个新加的成员还没同步完：现在的选举和 majority 写入写 UNKNOWN',
        nUnknown: '{0|、} 拿不准（不在 rs.status() 里、配置版本不同、状态认不出，或者是 RECOVERING / ROLLBACK，能不能确认写入要看原因）：有关的项按能、不能各算一遍，不一样就写 UNKNOWN',
        nCount: 'rs.status() 的 majorityVoteCount / writeMajorityCount 是 {0} / {1}，这里算的是 {2} / {3}，以服务端为准',
        rmNone: '一个成员都不剩', rmNoVoter: '不剩有投票权的成员', rmOnlyArb: '只剩仲裁节点', rmNoPrio: '不剩 priority > 0 的成员',
        rmTooMany: '投票成员超过 7 个或成员超过 50 个', rmTagGone: '写关注模式 {0} 用到的标签 {1} 一个成员都没有了',
        rmTagShort: '写关注模式 {0} 要 {1} 个不同的 {2} 标签值，移除后只剩 {3} 个：配置能改，但用这个模式的写入会失败',
        rmSteps: '移除了 {0} 个投票成员：4.4 起一次 reconfig 只能改变一个投票成员，要分 {0} 次',
        rmPrimary: '{0} 是现在的主节点：先 rs.stepDown()，再移除',
        rmImplicitW: '移除后隐含的默认写关注会从 {0} 变成 {1}：5.0 起这样的 reconfig 会被拒绝，要先用 setDefaultRWConcern 设好集群的默认写关注',
        rmOk: '结果配置合法；一次 reconfig 就行',
        errOne: '故障模拟一次只能用一个选项（failures、unavailable、remove、domain），给了 {0|、}：请分开跑',
        errFailures: 'failures 只能是 1：每个成员单独不可用算一个场景', errMember: '找不到成员 {0}；现有成员：{1|、}',
        errDomain: '没有成员有 {0} 标签；配置里的标签键：{1|、}', errNoTags: '没有成员有 {0} 标签，配置里也没有任何标签'
      },
      rsDelayAlways: '延迟成员有投票权（{0|、}）：w: \'majority\' 的写入要 {1} 个有投票权的数据节点确认，不延迟的只有 {2} 个，所以每次都要等延迟成员，至少多等 {3}；建议设成 votes: 0',
      rsDelayLater: '延迟成员有投票权（{0|、}）：不延迟的数据节点挂掉 {1} 个后，w: \'majority\' 的写入就要等延迟成员，至少多等 {2}；建议设成 votes: 0',
      usTitleUsers: '── 用户 ──',
      usTitleRoles: '── 自定义角色 ──',
      usNone: '没有用户',
      usNoPriv: '没有查看用户的权限（usersInfo）：需要 userAdminAnyDatabase 或 root，或者一个带 viewUser、viewRole 的角色',
      usNoAuth: '没开认证（security.authorization）：能连上的人都能读写所有数据，用户和密码不起作用',
      usPower: '能给自己授予任何权限的用户：{0|、}；越少越好，应用不要用这些账号',
      usSha1: '只能用 SCRAM-SHA-1 登录的用户：{0|、}；改密码时加上 mechanisms: [\'SCRAM-SHA-256\']',
      usNoRoles: '没有任何角色的用户：{0|、}；登录后什么都做不了，可能是忘了授权或者已经不用了',
      blTitleRunning: '── 正在迁移（config.migrations）──',
      blTitleNoBal: '── 不参与自动均衡的集合（noBalance）──',
      blNoBal: 'noBalance 的集合均衡器不会自动搬它们的块（sh.disableBalancing），手动 moveChunk 等迁移仍然可以做；数据不均时先确认是不是故意关的，sh.enableBalancing() 恢复',
      blOffMigr: '均衡器关着，但 config.migrations 里还有迁移记录：关之前开始的迁移会做完，也可能是手动 moveChunk',
      blTitleRecent: '── 最近 {0} 小时的迁移 ──',
      blNone: '最近 {0} 小时没有迁移',
      blAborted: '{0} 次迁移没有成功：原因在源分片（from）主节点的日志里，搜 moveChunk',
      blRoundErr: '{0} 轮均衡出错，最近一次：{1}',
      plTitlePools: '── 各连接池 ──',
      plNone: '没有连出去的连接（单机、单节点副本集通常就是这样）',
      plUnset: '{0}（未设上限）',
      plSame: '{0}（同上）',
      plCores: '{0}（= CPU 核数）',
      plParamsHead: '── 连到其他节点的连接池设置（ShardingTaskExecutorPool*）──',
      plParams: 'ShardingTaskExecutorPool* 是 mongos（和分片上的 mongod）连到各分片、配置服务器的连接池设置，按“每个连接池、每个主机”生效（连接池的个数是 taskExecutorPoolSize，8.0 起没有这个参数）：不是整个进程的总上限，不能拿 MaxSize 和 inUse 比；-1 是没有显式设上限，不代表容量无限（还受打开文件数、对方的 maxIncomingConnections 和内存限制）；也不是业务驱动的 maxPoolSize',
      plDown: '复制集监视器连不上 {0|、}：发往那里的请求会失败或卡住，检查网络、防火墙和对方的 mongod',
      plNoPrimary: '副本集 {0|、} 没有主节点（复制集监视器看到的）：发往它的写入和默认读会失败',
      plSlow: '取连接等了 100 ms 以上有 {0} 次（启动以来）：连接池可能不够用，或者对方响应慢；看各主机的 inUse 和 slowWaits，以及 ShardingTaskExecutorPoolMaxSize / MaxConnecting',
      plSlowIv: '这 {1} 秒里取连接等了 100 ms 以上有 {0} 次，占取连接次数的 {2}（{3|、}）：连接池可能不够用，或者对方响应慢；看这些主机的 inUse，以及 ShardingTaskExecutorPool* 的设置',
      plChanged: '采样期间新出现或消失的连接池：{0|、}，这几行的速率写 —',
      plReset: '采样期间计数变小（连接池重建或节点重启）：{0|、}，速率写 —；同一主机的连接池重建后计数又涨回来时认不出，只是尽力识别',
      mmTitle: '── 常驻内存的去向 ──',
      mmCache: '占上限 {0}，脏数据 {1}',
      mmOther: '连接 {0} 个、查询、排序 / 聚合、索引构建等',
      mmPlan: '；其中计划缓存约 {0}',
      mmFree: '页堆 {0}，各级缓存 {1}',
      mmOutside: '线程栈、程序代码、分配器元数据等',
      mmUnmapped: '已还给系统，不占物理内存',
      mmNoTc: '没有 tcmalloc 的统计，分不出更细',
      mmHigh: '常驻内存占可用内存的 {0}：再涨可能被系统的 OOM killer 杀掉；看上表哪一部分最大',
      mmBigCache: '缓存上限占可用内存的 {0}：缓存以外的连接、查询和操作系统的文件缓存也要内存；MongoDB 建议不要调得比默认值（内存减 1 GB 后的一半）大',
      mmDirty: '脏数据占缓存上限的 {0}：超过 20% 时应用线程可能要帮忙写回，写入可能变慢；写入压力大或磁盘跟不上，看 mt.engine()（20% 是 TOOL_THRESHOLD：MongoTab 的判断线，这里没读配置，实际的驱逐阈值看 mt.engine() 的 thresholds）',
      mmRoomOf: '（容器限制 {0} − 常驻 {1}）',
      mmRoom: 'limitMinusResident 不是系统实际可用的内存：同一个容器里还可能有别的进程和页缓存，内存也可能被别的东西占着',
      mmFreeBig: 'tcmalloc 手里有 {0} 空闲内存没还给系统（占 {1}）：常见于删了大量数据、跑过大查询或连接数突增之后，常驻内存看着大但不是泄漏；归还的快慢由参数 tcmallocReleaseRate 控制',
      mmOtherBig: '缓存以外的分配占了常驻内存的 {0}：常见原因是连接太多、大的排序 / 聚合或索引构建；对照 mt.conns() 和 mt.ps()',
      flTitleMembers: '── 各成员落后主节点 ──',
      flTitleOps: '── 被 flow control 拖住的操作 ──',
      flOld: 'flow control 4.2 起才有',
      flNotPrimary: 'flow control 只在主节点上起作用，这里是 {0}；到主节点上看',
      flOff: 'flow control 关着（enableFlowControl: false）：从节点跟不上时主节点不会减速，多数派提交点会越落越远，缓存压力会变大',
      flLagged: '正在限流：多数派提交点落后 {0}，超过了 {1}；主节点每秒只发 {2} 张写入票据',
      flWaited: '。采样期间写入每秒一共等了 {0} ms 票据（几个写入的加起来）',
      flNoWait: '。采样期间没有看到写入等票据',
      flRecent: '采样期间写入每秒一共等了 {0} ms 票据（几个写入的加起来），第二次采样时已经不在限流',
      flSlow: '。落后的有投票权的成员：{0|、}',
      flHist: '启动以来进入过 {0} 次限流（结束的几次共 {1}）：从节点曾经跟不上；写入一共等了多久看 waitTotal',
      el: {
        titleLast: '── 最近一次选举（这个主节点当选）──',
        titleVote: '── 这个成员最近一次投票 ──',
        titleCounts: '── 这个成员启动以来自己发起的选举 ──',
        titleHist: '── 最近 {0} 小时的换主（oplog 里成功当选的记录，新的在前）──',
        titleHistAll: '── 换主（整个 oplog 里成功当选的记录，新的在前）──',
        noPrimary: '（现在没有主节点）',
        voters: '{0} 个有投票权，选主要 {1} 票',
        yes: '投了赞成', no: '没投赞成',
        reasons: { electionTimeout: '联系不上主节点，超过了 electionTimeoutMillis', priorityTakeover: '优先级比主节点高，追上数据后抢主',
          stepUpRequest: '收到 replSetStepUp 命令（手动让它当主）', stepUpRequestSkipDryRun: '旧主节点退位时把主交给它（rs.stepDown() 或正常关机）',
          catchupTakeover: '新主节点还在追数据，它的数据更新，抢主', singleNodePromptElection: '单成员副本集，直接当选' },
        causes: { electionTimeout: '看不到主节点（挂了、卡住、网络断了，或者刚建好、整个重启）', priorityTakeover: '优先级比主节点高，抢主',
          catchUpTakeover: '新主节点追数据时它的数据更新，抢主', stepUpCmd: '收到 replSetStepUp：旧主节点退位时交接，或手动',
          freezeTimeout: 'rs.freeze() 到期后参选' },
        catchUps: '{0} 次（已经是最新 {1}，追上 {2}，跳过 {3}，超时 {4}，失败 {5}）',
        sinceNow: '（至今）',
        noNewer: '（之后没有换主记录，它现在不是主节点）',
        old: '这个版本没有选举的原因和统计（serverStatus 里没有 electionMetrics，4.0 后期版本起才有）',
        noHist: '这段时间 oplog 里没有换主的记录',
        nHistory: '换主记录用 mt.elections({history: true}) 看：扫最近 24 小时的 oplog（hours 改范围），带 maxTimeMS；oplog 很大时到从节点上看',
        nNotPrimary: '这里是 {0}：最近一次选举的原因、多久后可写只在主节点上有，到主节点上看',
        nLastTimeout: '这次是因为联系不上主节点（{0}）才选举的：看它那时的日志，是挂了、卡住了还是网络断了',
        nSlowMajority: '当选后 {0} 才能 w: \'majority\' 写入：从节点追上新主节点慢，这段时间 majority 写入要等',
        nTimeout: '这个成员因为一段时间看不到主节点发起过 {0} 次选举并当选：副本集刚建好、整个副本集重启时也算在这里，除此之外就是主节点挂过、卡住过或网络断过，看当时的日志',
        nPriority: '优先级高的成员追上后又抢了 {0} 次主：一次故障会换两次主；不需要固定主节点时把优先级设成一样',
        nCatchUpTakeover: '新主节点追数据时被数据更新的成员抢了 {0} 次主',
        nCatchUpFail: '当选后追数据没完成 {0} 次（超时看 catchUpTimeoutMillis）：旧主节点上没同步出去的写入可能被回滚；有没有真的回滚，看那个成员日志里的 rollback',
        nHigherTerm: '这个成员当主节点时看到更高的 term、退位 {0} 次：别的成员在它当主时发起了选举，可能是网络分区，或者它卡住了',
        nFlap: '24 小时内换了 {0} 次主：反复选举，看日志里的心跳失败和各成员的网络、负载',
        nArbiter: '仲裁节点没有 oplog，看不到换主记录：到数据成员上用 {history: true}',
        nCut: '扫 oplog 超过了 maxTimeMS（{0} ms），没有列出：缩小 hours，或者到从节点上加大 maxTimeMS',
        nWindow: 'oplog 从 {0} 开始，只有 {1}：更早的换主已经不在 oplog 里了'
      },
      isTitleDbs: '── 各库 ──',
      isTitleCopying: '── 正在复制的集合 ──',
      isTitleColls: '── 各集合 ──',
      isTitleAttempts: '── 之前的尝试 ──',
      isNone: '这个节点没有在初始同步',
      isStarting: '这个节点在 STARTUP2，但还没有初始同步的进度（刚开始，或者在找同步源）',
      isNoDbs: '还没开始复制数据',
      isPhStarting: '准备中（选同步源、记下 oplog 起点）',
      isPhCloning: '复制数据：{0|、}',
      isPhCopy: '复制数据',
      isPhApplying: '数据复制完了，在应用复制期间的 oplog',
      isPhFinishing: '这一轮已经完成，正在收尾',
      isPhFinished: '已完成',
      isPhUnreachable: '同步源连不上，在等它恢复',
      isSince: '已经 {0}（现在连不上）',
      isFailed: '已经失败 {0} 次（最多 {1} 次，用完这次初始同步就失败了）；最近一次：{2}',
      isUnreach: '同步源 {0} 连不上已经 {1}：检查网络和同步源；恢复后会接着复制',
      isBuffer: 'oplog 缓冲（local.temp_oplog_buffer）已经 {0}：复制数据期间同步源上的写入先存在这里，数据复制完才应用；写入多、复制慢时它会一直涨，磁盘也跟着涨',
      isStorage: '（磁盘上 {0}）',
      isDisk: '已用 {0} / {1}（{2}），local 所在的文件系统',
      isDiskHigh: '这个文件系统已经用了 {0}（工具阈值 90%）：初始同步还在往里写，先腾空间或者换大盘',
      isDirs: '开了 directoryPerDB 或 directoryForIndexes：上面的 disk 是 local 所在的文件系统，业务库或索引可能在别的文件系统上，那些要在机器上看（初始同步中别的库执行不了 dbStats）',
      isSmpGone: '采样期间这个节点不再做初始同步（完成了、失败了或者状态变了），速度不算',
      isSmpRetry: '采样期间初始同步重新开始了（失败后重试）：速度不算，看下面的尝试记录',
      isSmpFs: '采样期间文件系统的总大小变了（扩容了？），磁盘增长不算',
      isRunwayEta: '按这段时间的增长速度，磁盘大约 {0} 后用完，比服务端估计的同步完成时间（{1}）早：可能撑不到同步完成（两个都是估算，继续观察）',
      isRunwayShort: '按这段时间的增长速度，磁盘大约 {0} 后用完（工具阈值：不到 1 小时就提示；估算，继续观察）',
      isPhaseChanged: '采样期间换了阶段（复制数据 → 应用 oplog 等），这次不判断有没有进展：PHASE_CHANGED',
      isNoProgress: 'NO_PROGRESS_OBSERVED：这 {0} 秒里没看到进展（复制阶段复制量没变，或者回放阶段缓冲里有数据却一条也没回放）。只说明观察的这段时间，不等于卡死；拉长 interval 再看，同时看同步源和这台机器的负载',
      isDiskShared: 'diskGrowth 是整个文件系统的增长，同一个文件系统上别的写入（日志、别的进程）也算在里面',
      isOther: '正在初始同步的成员：{0|、}；进度要连到它上面看（directConnection=true）',
      cnTitleConn: '── 当前连接（这个 shell） ──',
      cnTitleW: '── 写关注的使用次数（启动以来） ──',
      cnTitleR: '── 读关注的使用次数（启动以来） ──',
      cnTitleOps: '── 正在执行、指定了读写关注的操作 ──',
      cnBuiltin: '(内置默认)',
      cnUnset: '没设，用服务端的默认值',
      cnNoWcc: '写关注没有计数：要在启动时加 --setParameter reportOpWriteConcernCountersInServerStatus=true（不能运行时改）',
      cnOldWcc: '4.4 之前没有写关注的计数',
      cnNoRcc: '没有读关注的计数',
      cnImplicitW1: '有 {0} 个仲裁节点，隐含的默认写关注是 w: 1：主节点挂掉时，已经确认的写入可能回滚；可以用 setDefaultRWConcern 显式设置（设成 majority 后，一个数据节点挂掉时写入会等不到确认）',
      cnW0: '有 {0} 次写入是 w: 0：不等任何确认，写失败了应用也不知道',
      cnNoJournal: 'writeConcernMajorityJournalDefault 是 false：w: majority 的写入不等写进日志就确认，多个节点同时断电时可能丢',
      cuTitle: '── 空闲的游标 ──',
      cuNone: '没有空闲的游标',
      cuOld: '4.2 之前 $currentOp 列不出空闲的游标，只有上面的计数',
      cuNoPriv: '没有查看所有操作的权限（inprog），列不出空闲的游标，只有上面的计数',
      openFiles: '打开的文件和连接 {0} 已接近上限 {1} 的 80%',
      walkLimited: function (seen, total, why, kind) {
        return '只查了前 ' + seen + '/' + total + ' 个集合（' + why + '）：' + (kind === 'files' ? '再查下去可能超过打开文件数上限（Too many open files），这一条不能关；在业务低峰时一次只查一个库'
          : kind === 'stall' ? '有命令没在 maxTimeMS 内返回，后面的多半也一样，所以停下；服务器可能很忙或者读票据用完了，先用 mt.ps()、mt.status() 看看'
          : '可以调大 maxColls / budgetMs（0 = 不限；只对这一次：{maxColls: 0}），或者只查一个库');
      },
      walkMissed: '{0} 个集合没查到（超时或出错），如 {1}',
      walkEnumCut: '列集合时用完了 budgetMs（{0} ms）：{1|、} 没列全，集合总数只算了列出来的（写成 N+），没列出来的不代表没有；列集合的游标已经尽量关掉。可以调大 budgetMs，或者只查一个库',
      listCut: '用完了 budgetMs，只列出了前 {0} 个',
      cuNoTimeout: '有 {0} 个 noCursorTimeout 的游标：不受 cursorTimeout 限制，程序不读完也不关就可能一直留在服务端；确认没用了可以用 killCursors 关掉',
      cuTimedOut: '启动以来有 {0} 个游标空闲超过 {1} 被回收了：程序打开游标后没读完也没关，或者处理一批数据太慢、两次读取隔得太久',
      qsNoMetrics: '没有查询执行的统计（serverStatus().metrics.queryExecutor）；mt.qstats() 要连 mongod',
      qsDocsRatio: '平均每返回 1 条文档要扫 {0} 条：可能缺索引，用 mt.slow() 或 mt.log(\'Slow query\') 找出具体的查询',
      qsCollScan: '每秒有 {0} 次全表扫描：用 mt.log(\'COLLSCAN\') 或 mt.slow() 找出来',
      qsSpill: '每秒有 {0} 次排序用到了磁盘：排序超过了内存上限，考虑给排序字段建索引',
      engNoWt: '没有 WiredTiger 的统计：存储引擎是 {0}，或者连的是 mongos（mt.engine() 要连 mongod）',
      engSampled: '，间隔 {0} 秒采样两次，带 /s 的是每秒的量',
      engUsed: '缓存用了 {0}，到了 eviction_trigger（默认 95%）：应用线程可能要帮忙驱逐页面，读写可能变慢；应用线程实际驱逐了多少页，看上面 cache 里的 appEvicted',
      engDirty: '脏数据占缓存的 {0}，到了 eviction_dirty_trigger（默认 20%）：应用线程可能要帮忙写脏页，写入可能变慢；应用线程实际驱逐了多少页，看上面 cache 里的 appEvicted',
      engUpdates: '更新占缓存的 {0}，到了 eviction_updates_trigger（默认 10%）：应用线程可能要帮忙驱逐',
      engAppEvict: '应用线程每秒驱逐 {0} 个页面：缓存压力大，请求在帮着腾地方，花的时间算在请求自己的耗时里；延迟有没有上去看 mt.latency()',
      engCkpt: '最近一次检查点用了 {0}，比检查点间隔（默认 60 秒）还长',
      thr: {
        at: '（阈值 {0}）',
        fromRuntime: '（运行时 setParameter）', fromStart: '（启动配置字符串）', fromMaxGB: '（wiredTigerEvictionDirtyMaxGB）', fromBoth: '（启动配置字符串和 wiredTigerEvictionDirtyMaxGB 一样）',
        conflict: '：{0|，}，两处都设了，没核实哪个生效',
        half: '，eviction_dirty_trigger 的一半', halfOf: '{0} 的一半', unparsed: '（配置值认不出来）',
        configured: 'CONFIGURED 是读到的配置，不保证就是现在生效的值：运行时设过的只看得到最后一次 setParameter 的字符串，启动配置也可能在运行时被改过',
        runtime: '；现在的 wiredTigerEngineRuntimeConfig 不是空的，更早的 setParameter 设过什么看不到',
        versionDefault: 'VERSION_DEFAULT 是没读到显式配置时，按版本推定的 WiredTiger 默认值（3.6～8.0 各版本的源码核对过）',
        tool: 'TOOL_THRESHOLD 是 MongoTab 自己的判断线，不一定是 WiredTiger 的实际阈值：{0}',
        noRead: '读不到 {0}，不知道有没有显式配置', noVer: '{0} 这个版本的默认值没核对过（核对过的是 3.6～8.0 的正式版本）', badVal: '配置值认不出来'
      },
      lowFiles: '{0}（建议至少 64000）',
      plat: { container: '容器', vm: '虚拟机', onVm: '，运行在虚拟机上', physical: '可能是物理机', unknown: '物理机或无法判断',
        memLimit: '内存限制 {0}', cpu: 'CPU 可用 {0} / {1}', pid1: 'mongod 是 1 号进程',
        hyper: 'CPU 标志 hypervisor', kernel: '内核 {0}', sockets: '{0} 路 CPU', numa: '{0} 个 NUMA 节点',
        join: '，', open: '（', close: '）' },
      bigCache: '{0}（超过可用内存的 80%，容易 OOM）',
      oldCache: '{0}（4.4 之前看不到容器的内存限制，缓存按宿主机内存算，请确认没有超过容器内存）',
      latSampled: '，间隔 {0} 秒采样两次，显示这段时间内的平均延迟（毫秒）',
      smpHost: '两次采样连到了不同的节点（{0} → {1}）',
      smpRestart: '两次采样之间 {0} 重启过',
      smpReset: '{0}：计数器不能相减，下面是第二次取到的启动以来的累计值',
      smpGone: '这些集合两次采样之间计数器变小了（删掉重建过，或者计数清零了），不能相减，没有列出：{0|、}',
      latWindow: '各集合两次探测之间隔了 {0}～{1} 秒（逐个集合探两次，集合多时比 interval 长）：次数是这段时间内的，平均延迟不受影响',
      latTotals: '，启动以来累计（平均延迟，毫秒）',
      noPlanCache: '计划缓存是空的（重启、建删索引后会清空；查询跑过才会缓存）',
      sbePlan: '(SBE 计划)',
      ck: {
        names: { startup: '启动警告', fsync: '写入被锁（fsyncLock）', fcv: 'FCV 版本', members: '副本集成员', lag: '复制延迟', oplog: 'oplog 窗口',
          cacheUsed: '缓存使用率', cacheDirty: '缓存脏数据', tickets: '读写并发票据', queue: '等锁队列', conns: '连接数', disk: '磁盘空间（数据目录）', longOps: '长时间运行的操作',
          lockWait: '等锁的操作', txns: '长事务', builds: '正在建的索引', ttlMon: 'TTL 线程', profiler: 'profiler', ttlOverdue: 'TTL 超期',
          dupIdx: '冗余索引', unusedIdx: '没被用过的索引', frag: '可回收的磁盘空间',
          cfgsvr: '配置服务器', cfgMembers: '配置服务器成员数', cfgCommit: '配置服务器提交点', shards: '分片', catalog: '路由表刷新', routers: '其他 mongos', balancer: '均衡器',
          migrations: '近 24 小时的迁移', cfgMeta: '元数据规模', distLocks: '分布式锁' },
        n: '{0} 条',
        count: '{0} 个',
        sizeOf: '{0} 个，共 {1}',
        notRs: '不是副本集', locked: '已锁', unlocked: '未锁', running: '运行中', stopped: '已停止', none: '没有',
        fcv: 'FCV {0}，二进制 {1}',
        members: function (n, bad) { return n + ' 个成员' + (bad.length ? '，异常：' + bad.join('、') : '，都正常'); },
        longOps: function (n, max, lim) { return n ? n + ' 个超过 ' + lim + '，最长 ' + max : '没有超过 ' + lim + '的'; },
        txns: function (n, max, lim) { return n ? n + ' 个开了 ' + lim + '以上，最长 ' + max : '没有开了 ' + lim + '以上的'; },
        ttlOverdue: function (n, max, lim) { return n ? n + ' 个超期 ' + lim + '以上，最多 ' + max : '没有超期 ' + lim + '以上的'; },
        level2: function (dbs) { return dbs.length ? 'level 2：' + dbs.join('、') : '没有库是 level 2'; },
        young: '只运行了 {0}，统计不够，满 7 天再看',
        unusedYoung: '没有；另有 {0} 个计数不满 7 天',
        frag: '{0} / {1}（{2}）',
        adv: { fsync: '确认不是备份等有意加的锁后：db.fsyncUnlock()', fcv: "升级完成后提升 FCV：db.adminCommand({setFeatureCompatibilityVersion: '版本'})", oplog: 'mt.oplog()；要调大用 replSetResizeOplog（每个成员各自改）',
          ttlMon: '确认不是有意停的后：setParameter ttlMonitorEnabled: true', profiler: 'level 2 记录所有操作、影响性能；不是有意开的就改回 level 1',
          frag: 'mt.frag()；要回收用 compact（低峰、一个成员一个成员来）', unused: function (hide) { return 'mt.unusedIdx()；各成员都确认没用后' + (hide ? '先 hideIndex 观察再删' : '再删'); }, limited: "调大 maxColls / budgetMs（0 = 不限），或用 mt.dupIdx('库') 等单独查",
          limitedFiles: "打开文件数快到上限，这一条不能关：低峰时用 mt.dupIdx('库') 等一次查一个库", stall: '服务器可能很忙或读票据用完了：mt.ps()、mt.status()',
          cfg: 'mt.pool()；到配置服务器上看 mt.repl()', shards: 'mt.pool()；到这个分片上看 mt.repl()', catalog: 'mt.status() 看每秒的量',
          routers: '到那台机器上看 mongos 进程和日志', routersVer: '确认是不是升级做到一半', bal: '确认不是有意关的后：sh.startBalancer()',
          cfgMembers: '至少要 3 个能投票的成员，否则挂一个就没有主节点', cfgCommit: '多数派确认不了写入：mt.repl() 看各成员',
          migrations: 'mt.balancer() 看每一次迁移和报错', distLocks: '还在跑就等它做完；持有者很久没 ping 的看它的日志' },
        tmo: '{0} 超过 maxTimeMS（{1} ms）',
        stall: '没查：前面的 {0} 已经超过 maxTimeMS（{1} ms）',
        stalled: '（有命令超过 maxTimeMS，跳过了逐个集合的检查）',
        profOld: '4.4 之前查 profile 要拿库锁，可能让写入排队',
        partial: function (ok, n, f, dbf, dbUnit) {
          var x = '查了 ' + ok + '/' + n + (dbUnit ? ' 个库' : ' 个集合');
          if (f) x += '，' + f + ' 个失败';
          if (dbf) x += '，' + dbf + ' 个库列不出集合';
          return x;
        },
        noWt: '不是 WiredTiger',
        noSs: 'serverStatus 里没有 {0}',
        noFs: 'dbStats 里没有 fsTotalSize',
        limited: '只查了前 {0}/{1} 个集合（{2}）',
        enumCut: '列集合时用完了 budgetMs，{0|、} 没列全',
        scanned: '（逐个集合的检查：{0}/{1} 个集合）',
        pressure: function (keys, unk) { return '（' + (unk ? '看不出服务器的压力：' + keys.join('、') + ' 都是 UNKNOWN' : '服务器压力大：' + keys.join('、') + ' 是 CRIT') + '，跳过了逐个集合的检查；mt.check({ignorePressure: true}) 照样做）'; },
        oplogEst: '{0}，还没写满（用了 {2}），估计写满后约 {1}',
        oplogShort: '{0}，还没写满（用了 {1}），时间太短估不出写满后能覆盖多久',
        delayed: '延迟成员，设定 {0}',
        lagDelayed: '（延迟成员只算超出设定延迟的部分）',
        summary: '{0|，}',
        noIssue: '没有发现问题',
        quick: '（quick: true，没有检查索引、TTL 和可回收的磁盘空间）',
        dom: { sharding: '分片集群', concurrency: '并发', connections: '连接', transactions: '事务', storage: '存储引擎', replication: '复制', config: '实例配置', collections: '集合' },
        badDomain: function (d, list) { return 'domain 可以是 ' + list.map(function (x) { return "'" + x + "'"; }).join('、') + '（逗号隔开可以选几个），不是 ' + d; },
        domHead: '── 按领域 ──',
        nextHead: '── 下一步（只读的诊断命令，不会自动执行）──',
        nextLine: function (n, dom, sev, cmds) { return '  ' + n + '. ' + dom + '（' + sev + '）：' + cmds; },
        afterPressure: '（L3，等压力缓解后再执行）',
        incomplete: function (n, unk) { return '检查不完整：' + n + ' 项没查' + (unk ? '（UNKNOWN ' + unk + '）' : '') + '，不能据此说没有问题；原因见“按领域”的 detail'; },
        skipQuick: 'quick: true，没查',
        skipPressure: function (keys, unk) { return unk ? '看不出服务器的压力（' + keys.join('、') + ' 都是 UNKNOWN），没查' : '服务器压力大（' + keys.join('、') + ' 是 CRIT），没查'; },
        covered: '集合遍历：查了 {0}/{1} 个集合',
        covNone: '集合遍历：没做',
        noShown: '没有要显示的项',
        scopeMs: 'mongos 上只看这个 mongos 自己，以及它连到的配置服务器、各分片能不能连上，不进各分片；存储引擎、复制、集合、FCV、TTL 线程、profiler 要连到各分片的主节点上用 mt.check() 看',
        cfg: function (set, ok, n, prim, lag) { return set + '：' + ok + '/' + n + ' 个成员连得上，' + (prim ? '有主节点' : '没有主节点') + (lag == null ? '' : '，' + lag + ' 前通信过'); },
        cfgNoSet: 'serverStatus 里没有 sharding.configsvrConnectionString',
        noMon: 'connPoolStats 里没有 {0} 的监视信息',
        shards: function (n, bad) { return n + ' 个分片' + (bad.length ? '：' + bad.join('；') : '，都有主节点'); },
        shDown: '{0} 都连不上', shNoPrim: '{0} 没有主节点', shPart: '{0} 有 {1}/{2} 个成员连不上', shNoMon: '{0} 没有监视信息',
        shFromPool: '（没读到 listShards，分片取自 connPoolStats）',
        cfgShard: '；config 是配置服务器兼做的分片（config shard），它的负载会影响元数据的读写',
        catalog: function (act, stale, failed, wait) { return (act ? '正在刷新 ' + act + ' 个；' : '') + '启动以来 StaleConfig ' + stale + ' 次，失败 ' + failed + ' 次，等了 ' + wait; },
        routers: function (alive, stale, old, vers) {
          var x = alive + ' 个在 ping';
          if (stale.length) x += '；' + stale.length + ' 个超过 1 分钟没 ping：' + stale.slice(0, 3).join('、') + (stale.length > 3 ? '…' : '');
          if (old) x += '；' + old + ' 个超过 24 小时没 ping（多半已下线）';
          if (vers.length > 1) x += '；版本不一致：' + vers.join('、');
          return x;
        },
        bal: function (mode, inRound) { return mode + (inRound ? '，在一轮均衡里' : ''); },
        cfgSkip: '没查：配置服务器的成员都连不上',
        emptyMongos: 'config.mongos 是空的',
        scopeCfg: '配置服务器：分片集群一节只看这个副本集和 config 库的元数据；路由、各分片、均衡器要连 mongos 用 mt.check() 看',
        cfgMembers: function (n, vote) { return n + ' 个成员' + (vote != null && vote !== n ? '，' + vote + ' 个能投票' : ''); },
        cfgCommit: '提交点落后最新写入 {0}',
        cfgOnPrim: '只在主节点上算',
        cfgOnPrimDb: '在主节点上看',
        migr: function (n, bad, last, part) { return (part ? '最近 ' + part + '：' : '') + (n ? n + ' 次' : '没有迁移') + (bad ? '，失败 ' + bad + ' 次：' + last : ''); },
        migrCut: '只读了最近 {0} 条 changelog',
        cfgMeta: function (ch, chs, co, cl, clMax) { return 'chunks ' + ch + '（' + chs + '）；collections ' + co + '；changelog ' + cl + (clMax ? ' / ' + clMax : ''); },
        locks: function (n, held, gone) { return n ? n + ' 个持有中，最久 ' + held + (gone.length ? '；' + gone.join('、') + ' 很久没 ping' : '') : '没有持有中的'; },
        noLocks: '7.0 起 DDL 锁不在 config.locks 里',
        noUserColl: '配置服务器上没有用户集合',
        noLocalOps: 'mongos 3.6 的 $currentOp 不支持 localOps',
        noTxnMs: '4.2 起才能经 mongos 开事务',
        colon: '：', semi: '；', paren: function (x) { return x ? '（' + x + '）' : ''; },
        th: {
          units: { s: '秒', h: '小时', n: '个', '%': '%', GB: 'GB' },
          desc: { oplog: 'oplog 窗口（越低越坏）', longOps: '操作运行了多久', txns: '事务开了多久', ttlOverdue: 'TTL 超期多久',
            cacheUsed: '缓存使用率。MongoTab 的判断线（压力保护用同一档 CRIT），默认对齐 WiredTiger 默认的 eviction_trigger 95%，不读实际配置；实际的看 mt.engine()',
            cacheDirty: '缓存脏数据。MongoTab 的判断线（压力保护用同一档 CRIT），默认对齐 WiredTiger 默认的 eviction_dirty_trigger 20%，不读实际配置；实际的看 mt.engine()',
            frag: '可回收空间占比', fragMinGB: '可回收空间至少这么大才报', cfgLag: 'mongos 上：多久没和配置服务器通信（lastSeenConfigServerOpTime，和本机时间比）；配置服务器的主节点上：提交点落后最新写入多久',
            distLock: '分布式锁持有了多久（config.locks，3.6～6.0）' },
          head: '阈值（WARN / CRIT；只有一个数的只报 WARN）：',
          was: '（默认 {0}）',
          notObj: '{0} 要写成对象，如 {lag: [30, 300], oplog: [48, 6]}',
          unknown: '没有叫 {0} 的阈值，可以用：{1|、}',
          pair: '{0} 要写成 [WARN, CRIT]，如 [{1|, }]',
          one: '{0} 只有 WARN 一档，写一个数，如 {1|, }',
          num: '{0} 的值要是 ≥ 0 的数字',
          pct: '{0} 是百分比，不能超过 100',
          order: function (k, low) { return k + (low ? ' 越低越坏，WARN 要大于等于 CRIT' : ' 的 WARN 不能大于 CRIT'); },
          custom: '改过的阈值：{0|，}'
        }
      },
      noBuild: '没有正在建的索引',
      buildWaiting: '等待中',
      noDup: '没有冗余索引',
      needExplain: "mt.explain() 需要游标或 explain 的结果，例如 mt.explain(db.orders.find({status: 'PAID'}))；慢日志里的查询用 mt.explainLog(...)",
      useExplainLog: 'mt.explain() 只接受游标或 explain 的结果；慢日志里的行号、日志行、命令请用 mt.explainLog(...)，想转成查询语句用 mt.logQuery(...)',
      needLog: "mt.explainLog() / mt.logQuery() 需要慢日志里的东西：mt.slow() / mt.log() 的行号、日志里的整行、命令（从 { 开始）、profile 文档，或命令对象如 {find: 'orders', filter: {...}}",
      noRow: '没有第 {0} 行：行号用的是上一次 mt.slow() 或 mt.log() 列出的行',
      recLine: '// 慢日志：{0|，}',
      writeWarn: '// 注意：这是写操作，执行会修改数据',
      writeExplain: '// 注意：原语句是写操作，执行会修改数据。下面是只看执行计划、不执行的 explain；原语句注释在最后，{raw: true} 才输出可以直接执行的语句',
      slMore: '只列了前 {0} 条，还有更多：{limit: 0} 全部列出，{count: true} 算出总数',
      exDropped: 'explain 时去掉了 {0|、}：会话、事务、读写关注和分片路由用的字段，不影响选哪个索引，但读关注、事务里看到的数据可能不一样',
      opNotFull: 'oplog 还没写满（用了 {0}）：窗口是从最早一条到现在，还会变长；按这段时间的平均写入量估算，写满后约能覆盖 {1}（写入量变了就不准）',
      opShort: 'oplog 还没写满（用了 {0}）：窗口是从最早一条到现在，还会变长；不到 1 小时，估不出写满后能覆盖多久',
      ot: {
        title: 'oplog 截断',
        behind: '（落后最新一条 {0}）',
        none: '还没有',
        on: '开', off: '关',
        trunc: '{0} 次，共 {1}（启动以来，已运行 {2}）',
        noTrunc: '（这个版本的 serverStatus 没有 oplogTruncation）',
        fs: '已用 {0} / {1}（{2}）',
        fsOplog: '；oplog 在磁盘上 {0}（占 {1}）',
        sizeDefault: '（没设：默认是磁盘可用空间的 5%，990 MB～50 GB）',
        resized: '（现在的上限是 {0}：用 replSetResizeOplog 改过）',
        noPriv: '（读不到：没有 {0} 的权限）',
        failed: '（读不到：{0} 失败：{1}）',
        over: 'oplog 是配置上限的 {0} 倍',
        heldCommit: '提交点落后最新一条 {0}：4.0 起 oplog 不删提交点之后的条目；看 mt.repl() 的 majorityLagSecs，mt.rsconf() 看能投票、存数据的成员够不够 majority',
        heldCkpt: '稳定 checkpoint 落后最新一条 {0}：4.0 起 oplog 不删它之后的条目；提交点是新的，看 mongod 日志里和 checkpoint 有关的报错',
        heldRet: '设了 oplogMinRetentionHours = {0}：不到 {0} 小时的条目不删，oplog 会超出上限',
        noCause: '官方版本里会挡住截断的原因都不成立：提交点、稳定 checkpoint 都是新的，也没设 oplogMinRetentionHours',
        noTruncSec: '这个版本的 serverStatus 没有 oplogTruncation（官方 3.6～8.0 都有），截断的逻辑可能改过',
        checkLog: '截断要等再写满一个截断点（上限的 1/100～1/10）才触发，大量写入以后没有新写入时会暂时超出；一直这样就看 mongod 日志里和 oplog 截断有关的报错',
        unknown: '读不到 {0|、}，判断不了是什么挡住了截断',
        willGrow: '{0}落后最新一条 {1}：oplog 不删它之后的条目，写入继续下去会超出配置的上限',
        cpName: '提交点', ckName: '稳定 checkpoint',
        other: 'otherParams 里的参数不在官方 3.6～8.0 的参数名单里，可能改变了 oplog 的上限规则：fill 按 maxSize 算，不一定是真正的上限'
      },
      walkNoGuard: '打开文件数保护不可用（{0}）：集合很多时留意 mongod 的打开文件数',
      ngNoMax: 'hostInfo 里没有 maxOpenFiles，只有 Linux 上有',
      ngNoFiles: 'serverStatus 里没有 WiredTiger 打开的文件数：连的是 mongos，或者存储引擎不是 WiredTiger',
      rowNoCmd: '第 {0} 行没有可以 explain 的命令（或者日志行太长被截断了；可以改用 mt.slow()）',
      notJson: "解析不了这段文字：mt.slow() / mt.log() 表格里显示的命令去掉了引号，不能直接粘贴；请用行号，或者传日志里的整行（4.4 起的 JSON 行、之前的文本行都可以）、命令文档",
      cantExplain: '{0} 命令不能 explain，支持 find、aggregate、count、distinct、update、delete、findAndModify',
      exWrite: '命令里有 {0}（会写数据）：不做 explain，不发给服务端。4.0 上 executionStats 会真的写入（实测），所以哪种 verbosity、加不加 ignorePressure 都一样',
      exDeep: '命令嵌套太深，确认不了里面有没有 $out / $merge：不做 explain，不发给服务端',
      exCut: '日志里的这条命令被截断了（太长），解析出来的不是原来的命令：不做 explain，不发给服务端',
      exNoCmd: '认不出这个游标的命令，确认不了它只读，也加不上 maxTimeMS：不做 explain。可以把命令传给 mt.explainLog()，例如 mt.explainLog({find: \'orders\', filter: {status: \'PAID\'}, $db: \'shop\'})，或者传 explain 的结果',
      exPartial: 'PARTIAL：执行在中途停下了（{0}），上面的数字只是停下之前的部分，不能拿来判断查询效率；可以调大 maxTimeMS 再试',
      recTitle: '慢日志里记录的执行情况（当时实际跑的）：',
      planChanged: '注意：慢日志里用的是 {0}，现在的计划是 {1}（索引、数据分布或计划缓存可能变了）',
      exNote: { fullScan: '全表扫描', memSort: '内存排序', spilled: '用到了磁盘', postFilter: '取出后再过滤', multikey: '多键索引' },
      exNotes: '注意：{0|；}',
      cmdDesc: {
        ps: "正在执行的操作；secs 最短秒数，ns 库或集合，all 含空闲连接，sort: 'desc' 运行最久的在前（默认）/ 'asc' / 'opid'",
        slow: "慢查询（system.profile）；默认当前库，可传 'db'；ms 最短毫秒数，ns 集合，sort: 'desc' 新的在前（默认）/ 'asc' / 'ms' 最慢的在前",
        top: '各集合读写耗时，忙的在前；interval 采样秒数，0 = 启动以来累计；ns 库或集合',
        locks: '谁在等锁、锁被谁占着；all 显示所有被占用的锁',
        waits: '各种等待放在一张表里：锁、读写票据、flow control、写冲突、应用线程驱逐 / 等缓存 / 读写盘、WiredTiger 内部的锁；各行口径不同，不相加',
        conflicts: '写冲突：整台每秒多少次、执行中冲突过的操作、最近有冲突的操作按集合、操作和写法分组；quick 只看前两项',
        cmdstats: '各种命令每秒执行多少次、失败多少、占多少；groupBy: \'category\' 按类别汇总',
        hot: '热点：各集合每秒写入多少，这一刻同时在改同一个文档、用同一种写法的写操作；history 再读 oplog，看最近被写得最多的文档',
        bigops: '搬运大量数据的读写：profiler / 慢日志里返回或读盘多的读，按写法汇总；history 再看 oplog 里大的写入（4.4 起）',
        digest: "慢操作汇总：profiler / 慢日志里最近的记录按集合、操作和写法汇总次数、耗时（合计、平均、p95）、扫描和返回；sort: 'totalMs'（默认）/ 'count' / 'avgMs' ...",
        txns: "未提交的事务：开了多久、空闲多久、多久后自动中止；secs 最短秒数，sort: 'desc' / 'asc'",
        frag: '各集合删数据后可回收的磁盘空间，多的在前；默认当前库',
        cache: '各集合占用的 WiredTiger 缓存，多的在前；默认所有库',
        ttl: 'TTL 索引：过期时间，以及 TTL 线程的状态；detail 再取各索引最早的一条、超期了多久；interval 看整个实例每秒删了多少；默认所有库',
        unusedIdx: '没被用过的索引（ops = 0），大的在前；默认所有用户库',
        dupIdx: '冗余索引：键是另一个索引的前缀，如 {a: 1} 被 {a: 1, b: 1} 覆盖；默认所有用户库',
        builds: '正在建的索引：哪个集合、哪个索引、在哪个阶段、进度、已经跑了多久',
        profile: "profiler 设置：每个库的级别、过滤条件，system.profile 存了多少、最早一条是什么时候；slowms、sampleRate 是整个实例共用的；默认所有库，可传 'db'",
        shards: "分片集群（要连 mongos）：均衡器、各分片的排空、区域、块数、数据量、哪些库的主分片，各分片集合的分片键和块分布；可传 'db' 只看一个库的集合",
        rsconf: '副本集配置（rs.conf()）：每个成员的优先级、投票、隐藏、延迟、标签和现在的状态，选举设置、默认读写关注，选举 / majority 写入 / 数据副本各能容忍几个；failures、unavailable、remove、domain 模拟成员或机房不可用、移除成员以后会怎样',
        elections: '选举：谁什么时候当的主、为什么、多久后可写，启动以来按原因分的选举次数；history: true 看 oplog 里的换主历史',
        qstats: '查询效率：扫描的键和文档、返回的文档、每返回 1 条扫了几条、全表扫描、内存排序、写冲突、计划缓存命中；interval 采样秒数，0 = 启动以来累计',
        engine: '存储引擎（WiredTiger）：缓存用量、脏数据、驱逐、检查点、读写票据、日志和磁盘读写；interval 采样秒数，0 = 启动以来累计',
        vars: "运行参数（getParameter）：名字、当前值、能不能在运行时改（4.2 起）；可传关键字、通配符或正则过滤，如 mt.vars('ttl')；{group: 'timeouts'} 是整理好的超时参数，带默认值和说明",
        host: '机器和进程：CPU、内存、操作系统、文件句柄数、mongod 版本和编译信息、存储引擎、启动参数；all 列出全部启动参数',
        latency: '读 / 写 / 命令的平均延迟（毫秒），整台和各集合；interval 采样秒数，0 = 启动以来；quick 只看整台；默认所有用户库',
        desc: '集合的字段结构：抽样文档，列出每个字段的类型、出现比例和示例（数组列出抽到的最长有几项），加上集合选项、校验规则和索引；sample 抽样条数',
        bigdocs: '集合里的大文档：抽样看文档大小的分布（p50、p95、最大）和最大的几个 _id；sample 抽样条数，minKB 只列这么大以上的',
        planCache: '集合的计划缓存：每种查询形状缓存了哪个计划、是否生效、works；hash 按 queryHash / planCacheKey 过滤',
        explain: '执行计划排成表：每个阶段的索引、扫描和返回行数、耗时，标出全表扫描、内存排序；默认只看计划、不执行，analyze: true 执行一遍看扫描数和耗时',
        explainLog: '对慢日志里的查询做 explain：先列出日志里记下的实际执行情况，再看现在的计划，计划变了会提示；n 是 mt.slow() / mt.log() 的行号，也可以传整行日志、命令',
        logQuery: '把慢日志里的查询转成可以直接运行的 mongosh 语句（不执行），类型照原样保留',
        log: "最近的日志（getLog）；n 行数，grep 关键字或正则，sev: 'W' 只看警告及以上，startup 启动警告",
        repl: '副本集成员状态、复制延迟（秒）、同步源、按实际同步源算的 oplog 余量；interval ≥ 5 时看延迟在变大还是变小',
        dbs: '各库占用的磁盘空间',
        colls: '各集合文档数、数据和索引大小，大的在前；默认当前库；{file} 按数据文件名找集合',
        idx: '索引的键、大小、使用次数和选项，以及数据文件',
        conns: "连接来源：按客户端 IP（默认）、appName 或驱动汇总连接数、正在执行的、其中读 / 写 / 长操作各几个；groupBy: 'app' / 'driver'",
        users: '用户和自定义角色：每个用户的库、角色、登录方式，自定义角色的权限和被几个用户直接用到；提示没开认证、权限过大、只能用 SHA-1、没有角色的用户；可传 \'db\'',
        balancer: '均衡器和最近的块迁移：每次迁移的集合、从哪到哪、范围、文档数、耗时、结果，正在进行的迁移，均衡轮次；hours 看多久（默认 24），n 最多几条，ns 库或集合；要连 mongos',
        pool: '连出去的连接池（mongos 到各分片、成员之间），按目标主机汇总；all 再按连接池列出；interval 看每秒新建、借出、慢等待',
        flow: 'flow control：是否开着、是否正在限流、多数派落后多少、等了多久（每秒）、进入过几次限流；各成员落后多少；被拖住的操作和等待次数',
        concern: '读写关注的各层：服务端默认（来源）、写关注模式、当前连接的设置、各级别的使用次数（写关注要启动参数打开）、正在执行的操作带的读写关注',
        initialSync: '初始同步的进度：同步源、阶段、已复制多少、剩余估算（4.2 起）、oplog 起止和缓冲、应用了多少、失败和重试；各库、正在复制的集合；all 列出所有集合；同步中的成员上还有磁盘用量，interval 看磁盘能撑多久、有没有进展',
        cursors: '打开着的游标：总数、noTimeout、超时回收的；每个空闲游标的集合、空闲多久、读了多少、原始查询（4.2 起）；可传 secs、ns',
        mem: '内存都花在哪：常驻内存分成 WiredTiger 缓存、缓存以外的分配、tcmalloc 留着的空闲和 tcmalloc 以外；提示内存快满、缓存设得太大、脏数据多、空闲内存没还给系统',
        oplog: 'oplog 大小和能覆盖多长时间',
        status: '版本、角色、ops/s、连接、缓存等关键指标',
        check: '一键体检：复制、oplog、缓存、连接、长操作、长事务、TTL、冗余 / 没用的索引等，每项给 OK / WARN / CRIT / UNKNOWN 和建议；quick 跳过逐个集合的检查，issues 只看有问题的'
      },
      cnBadGroup: "groupBy 可以是 'client'（默认，按客户端 IP）、'app'（appName）、'driver'（驱动名和版本），不是 {0}",
      cnNone: { client: '', app: '（没有 appName）', driver: '（没有 clientMetadata）' },
      cnScope: '这个 mongos 的入站连接（$currentOp 加 localOps）',
      cnEnumBad: 'enumLimit 必须是正整数（默认 10000），不是 {0}；要不受这个限制，用 {all: true}',
      cnSkipLimit: '当前连接数 {0} ≥ {1}（enumLimit），没有枚举连接，所以没有列出客户端分布：$currentOp 要给每个连接生成一条记录；加 {all: true} 照样列出',
      cnHeadOnly: '只显示表头，不枚举连接',
      opTmo: '$currentOp 没在 {0} ms 内返回（maxTimeMS）：服务器可能很忙。没有退回 currentOp 命令再枚举一遍（代价差不多，压力大时更糟）；可以调大 maxTimeMS，整体情况看 mt.status()、mt.engine()',
      opPartial: '$currentOp 只读到前 {0} 条（{1}）：下面的结果可能不完整，没列出的不代表没有',
      opWhy: { budget: '用完了 budgetMs {0} ms', max: '到了 maxEntries {0}，可以调大（0 = 不限）', getMore: '取后续结果失败：{0}' },
      cnPartial: { max: '取 $currentOp 的结果到了 maxEntries（{0}），只统计了前 {1} 条记录；游标已经关掉', budget: '取 $currentOp 的结果用完了 budgetMs（{0} ms），只统计了前 {1} 条记录；游标已经关掉', getMore: '取 $currentOp 的后续结果失败（{0}），只统计了前 {1} 条记录' },
      cnNoLocal: '3.6 的 mongos 不支持 $currentOp 的 localOps，看不到连到这个 mongos 的客户端，所以没有列出客户端分布；分片上看到的连接是 mongos 自己连过去的，不拿来代替。要看客户端，升级到 4.0 以上，或者看应用那边的连接',
      // 表头的连接上限：current + available 就是实际上限；来源是 maxIncomingConnections，或者没设时由打开文件数上限决定
      cnLim: { set: '{0}（maxIncomingConnections）', capped: '{0}（maxIncomingConnections 设的是 {1}，被打开文件数上限压住了）', fd: '{0}（没设 maxIncomingConnections，由打开文件数上限决定）' },
      cnUnlimited: '不限',
      cnRate: '{0}，突发 {1}，排队上限 {2}',
      cnPerSec: '每秒 {0} 个',
      cnSecs: '{0} 秒',
      cnNoRate: '速率不限',
      cnHigh: '连接数用了 {0}（≥ {1}）：到上限后新连接会被拒绝（rejected 会涨）。下面的表看是哪个客户端连得多；每个应用最多建多少连接由驱动的 maxPoolSize × 应用实例数决定，在服务端看不到',
      cnFd: '没设 maxIncomingConnections 时，上限由 mongod 进程的打开文件数上限（ulimit -n）决定，换算比例各版本不同（打开文件数上限 20480 时，实测 3.6、4.4、5.0、8.0.4 是 16384，7.0.48 是 8192）；要调高得先调 ulimit -n',
      cnRejected: '启动以来有 {0} 个连接因为到了上限被拒绝',
      cnLong: 'active / reads / writes / long 只数这一刻正在执行的操作（不含 $currentOp 自己和驱动心跳的长轮询）；long 是已经运行 {0} 秒以上的（longSecs）；分不出读写的（建索引、监控命令等）两边都不算',
      costLegend: 'cost 是开销等级（静态的，按命令执行的东西定）：L0 纯客户端处理；L1 实例级的轻量状态命令；L2 有界的诊断读取；L3 开销较高、有上限（逐个集合遍历、oplog 历史、文档抽样）；L4 可能大范围扫描。括号里是加了这个选项时的等级，mt.help(\'名字\') 里有每个命令读了什么；L3、L4 的路径在服务器压力大时降级或不执行（压力保护），{ignorePressure: true} 照样执行',
      // mt.help('名字') 开销一段里“压力大时”一行：缓存、脏数据、票据、锁队列、连接数有一项是 CRIT 时怎么做
      pgAct: {
        skip: '有 CRIT 时跳过逐个集合的检查；{ignorePressure: true} 照样做',
        quick: '有 CRIT 时改成 {quick: true}，只看整台；{ignorePressure: true} 照样逐个集合看',
        oplog: '{history: true} 时有 CRIT 就不读 oplog，只看当前的；{ignorePressure: true} 照样读',
        scan: '{history: true} 时有 CRIT 就不扫 oplog；{ignorePressure: true} 照样扫',
        plan: '{analyze: true} 时有 CRIT 就只取计划，不执行查询；{ignorePressure: true} 照样执行',
        stop: '有 CRIT 时不执行；{ignorePressure: true} 照样执行',
        stopAll: '不指定库时有 CRIT 就不执行（mongos 上看不到缓存和票据）；{ignorePressure: true} 照样执行',
        enum: '有 CRIT 时只显示表头，不枚举连接（默认和 {all: true} 都一样）；{ignorePressure: true} 照样枚举'
      },
      costLv: { L0: '纯客户端处理', L1: '实例级的轻量状态命令', L2: '有界的诊断读取', L3: '开销较高，有上限', L4: '可能大范围扫描' },
      topoCell: { all: '全部', mongod: 'mongod', rs: '副本集', mongos: 'mongos' },
      topoLegend: 'runsOn 是能连到哪里执行：全部 = 单机、副本集成员、mongos 都可以；mongod = 单机或副本集成员，不能经 mongos（分片集群里连到各分片的成员上）；副本集 = 只能连副本集成员；mongos = 只能连 mongos。带 * 的在 mongos 上只看这个 mongos 进程本身',
      topoHelp: { all: '全部：单机、副本集成员、mongos 都可以', mongod: 'mongod：单机或副本集成员；不能经 mongos，分片集群里连到各分片的成员上', rs: '副本集：只能连副本集成员；单机和 mongos 上不执行，分片集群里连到各分片的成员上', mongos: 'mongos：只能连 mongos（分片集群）' },
      topoLocal: '在 mongos 上只看这个 mongos 进程本身，不看各分片',
      topoNote: { hot: '在 mongos 上没有各集合的写入速率；{history: true} 要读 oplog，单机和 mongos 上这一部分不执行', bigops: '{history: true} 要读 oplog，单机上这一部分不执行', check: '单机上复制那一组是 SKIP' },
      cmdsNote: '都可以加 t() 的选项，如 {cols: ...}、{vertical: true}；mt.config({showCmd: false}) 不打印原生命令',
      cmdsMore: "mt.help('ps') 看某个命令的详细用法、选项和输出的每一列",
      groups: { run: '运行状态', query: '慢查询和执行计划', store: '存储和索引', repl: '复制' },
      hd: { usage: '用法：', opts: '选项：', topo: '适用：', cost: '开销：', costDefault: '默认', pressure: '压力大时', out: '输出：', notes: '说明：', see: '另见：', common: '都可以加 t() 的选项（cols、exclude、limit、vertical、table、tz...）；mt.config({showCmd: false}) 不打印原生命令' },
      noHelp: '没有叫 {0} 的命令。可以看：{1|、}',
      loaded: 'MongoTab {0} 已加载：t(x) 表格 / g(x) 竖排 / mt.help()   时区 {1}',
      skipped: function (names) {
        return '  注意：' + names.join('、') + ' 已被占用，未覆盖；请用 mongotab.table / mongotab.vertical / mongotab.help()';
      },
      help: function (v) {
        return [
          '  表格和竖排：',
          helpRow('t(x)', '表格；太宽自动改竖排。x 可以是游标、数组、单个文档'),
          helpRow('g(x)', '竖排（MySQL \\G），参数和 t() 一样'),
          helpRow('mt.csv(x, ...)', '输出 CSV（贴进 Excel），参数和 t() 一样'),
          '',
          '  选列：',
          helpRow("t(x, 'a,b,c')", "只看这些列，按写的顺序；也可以写数组 ['a', 'b']"),
          helpRow("t(x, 'customer')", '等于 customer 加上 customer.* 全部子字段'),
          helpRow("t(x, '*.name,item?')", '通配：* 任意多个字符，? 一个字符'),
          helpRow("t(x, {exclude: 'big,raw.*'})", '排除列；可以和 cols 一起用'),
          helpRow("t(rs.status(), 'set,members.name')", '单个文档里也能选子表的列'),
          '',
          '  选项（每次调用时传，或者用 mt.config() 改本会话默认值；括号里是当前值）：',
          helpRow('cols / exclude', '选列 / 排除列'),
          helpRow('limit (' + v.limit + ')', '游标、数组最多显示几行，0 = 不限'),
          helpRow('table (false)', '强制表格，不自动改竖排'),
          helpRow('vertical (false)', '强制竖排，g() 就是 vertical: true'),
          helpRow("tz ('" + v.tz + "')", "时区：'UTC'、'local'、'+08:00'、'Asia/Shanghai'"),
          helpRow('maxCol (' + v.maxCol + ')', '表格每格最多显示几个字符宽，0 = 不截断'),
          helpRow('width (' + (v.width || '自动') + ')', '终端宽度，表格超过就改竖排'),
          helpRow('depth (' + (v.depth == null ? '全部' : v.depth) + ')', '嵌套文档展开几层'),
          helpRow('color (' + (v.color == null ? '自动' : v.color) + ')', 'true / false：表头加粗、(无字段) 变暗等'),
          helpRow("nullText ('" + v.nullText + "')", '值为 null 时显示什么'),
          helpRow("missingText ('" + v.missingText + "')", '没有这个字段时显示什么'),
          helpRow("lang ('" + v.lang + "')", "提示和帮助的语言：'zh' / 'en'"),
          helpRow('showCmd (' + v.showCmd + ')', 'DBA 命令先打印等价的原生命令'),
          helpRow('maxTimeMS (' + v.maxTimeMS + ')', '要读票据的命令（列库、列集合和索引、读 oplog、逐集合统计、抽样...）和 currentOp 每次最多执行多久，0 = 不限'),
          helpRow('maxColls (' + v.maxColls + ')', '逐个集合查的命令（mt.cache()、mt.unusedIdx() 等）最多查几个集合，0 = 不限'),
          helpRow('budgetMs (' + v.budgetMs + ')', '逐个集合查的命令最多花多少毫秒，从开始列集合算起（列集合也算在里面），0 = 不限；mt.conns() 取 $currentOp 的结果也算在里面（软预算，只在两批结果之间检查）'),
          helpRow('enumLimit (' + v.enumLimit + ')', 'mt.conns() 当前连接数到了这么多就不枚举连接，{all: true} 照样枚举；正整数'),
          '',
          '  会话设置：',
          helpRow('mt.config()', '查看当前设置'),
          helpRow("mt.config({tz: '+08:00', limit: 100})", '修改，只影响本会话；重新 load() 会恢复默认'),
          helpRow('MONGOTAB_TZ / MONGOTAB_LANG', '环境变量：启动前设，每次都生效，如 MONGOTAB_TZ=+08:00'),
          '',
          '  DBA 常用命令：',
          helpRow('mt.cmds()', '按类别列出全部命令、对应的 MySQL 命令和说明'),
          helpRow("mt.help('ps')", '某个命令的详细用法、选项和输出的每一列，也可以写 mt.cmds("ps")'),
          '',
          '  示例：'
        ].concat(HELP_EXAMPLES, ['', '  显示约定：' + (v.nullText || '空白') + ' = 值为 null；空白 = 空字符串 ""；' +
          (v.missingText || '空白') + ' = 该文档没有这个字段（竖排里直接不显示）。CSV 相同',
          '  控制字符（ESC、BEL 等，字段名里的也一样）显示成 \\xNN，终端不会执行；CSV 里可能被当成公式的字符串前面加 \'']);
      }
    },
    en: {
      badTz: "mongotab: unknown time zone '{0}'; try 'UTC', 'local', '+08:00' or 'Asia/Shanghai'",
      noIntl: "mongotab: the legacy mongo shell does not support time zone names like '{0}'; use 'UTC', 'local' or an offset such as '+08:00'",
      more: '(showing the first {0} rows, more available; use {2}(x, {limit: {1}}) to see more)',
      partial: '(showing the first {0} of {1} rows)',
      missing: '(missing)',
      noDb: 'not connected to a database',
      unauthorized: 'not authorized to run {0}; this needs the clusterMonitor role (or root)',
      cmdFailed: '{0} failed: {1}',
      timedOut: '{0} did not return within {1} ms (maxTimeMS): the server may be busy or out of read tickets; mt.ps() and mt.status() need no ticket and still work',
      psMore: 'only the first {0} are listed and there are more: {limit: 0} lists them all, or narrow down with secs or ns',
      cfActive: 'running operations that have had write conflicts',
      cfActiveOld: 'before 4.2 $currentOp has no write conflict counts, so this part is not available',
      cfNone0: 'none',
      cfRecent: 'operations with write conflicts in the last {0} minutes (by collection, operation and query shape)',
      cfSrcProfile: 'source: the profiler ({0|, }); read {1} entries newest first, {2} of them in this period, the oldest at {3}',
      cfSrcLog: 'source: the slow log (getLog keeps only the last {0} lines, the oldest at {1})',
      cfNoProfile: '; the databases asked about have no profiler or no entries in this period, so the slow log was used',
      cfCapped: 'stopped at the limits (maxEntries {0} in all, maxEntriesPerDb {1} per database): older entries were not read, so less time may be covered than asked',
      cfUnknownShape: '(condition unknown)',
      cfConc: function (ns, p1, shape, p2, id) { return 'conflicts are concentrated in: collection ' + ns + ' (' + p1 + '), query shape ' + shape + ' (' + p2 + ')' + (id ? ', _id ' + id : '') + '; recorded operations only'; },
      cfFailed: 'failed counts operations that had conflicts and then failed, errors gives why; a timeout or other failure is not necessarily caused by the conflicts',
      cfNone: 'no write conflicts among the operations recorded in the last {0} minutes',
      cfSlowOnly: 'profiler level 1 and the slow log record slow operations only (also subject to sampleRate and filter): conflicts in operations that were not slow are not below, only in the server-wide count above',
      cfRatio: 'conflicts/updated is only the ratio of two rates, not the share of requests that had conflicts: one request can conflict many times, and conflicts can also come from deletes and transactions',
      csNoMetrics: 'serverStatus() has no metrics.commands',
      csBadGroup: "groupBy can only be 'category', not {0}",
      csBadSort: "sort can be 'ops' (default, most first), 'failed', 'failed%' or 'name', not {0}",
      csBadCat: 'no category {0}; it can be one of: {1|, }',
      csNone: function (smp, filt) { return (filt ? 'no matching commands ran' : 'no commands ran') + (smp ? ' during the sample' : ''); },
      csDown: 'counters went down between the two samples for these commands, so they cannot be subtracted and are left out: {0|, }',
      hotTotals: '; totals since startup',
      hotWrites: 'writes per collection (top)',
      hotNoWrites: function (smp) { return smp ? 'no writes during the sample' : 'no writes since startup'; },
      hotTopMongos: 'write rates per collection need a mongod (mongos has no top command); only the running writes are shown here',
      hotSameDoc: 'write operations changing the same document right now',
      hotSameShape: 'write operations with the same query shape right now',
      hotNoDoc: 'no two write operations are changing the same document',
      hotNoShape: 'no two write operations share a query shape',
      hotTrunc: '{0} write operations had their command truncated, so their target is unknown and they are left out',
      hotSnap: 'only the write operations running right now are seen; fast writes are hard to catch, so run it a few times, or see recorded write conflicts with mt.conflicts()',
      hotSnapHist: 'only the write operations running right now are seen; fast writes are hard to catch, so see the recent oplog below',
      rp: {
        title: 'replication pipeline (this node)',
        onPrimary: 'this is the primary: fetching, applying and the buffer are on the secondaries, so run mt.repl() on a secondary',
        notSecondary: 'this node is {0} and not replicating; see fetching and applying on a secondary',
        applySlow: 'applying cannot keep up with fetching: the buffer grows by {0} entries a second. The bottleneck may be applying on this node (a lock such as fsyncLock, disk, many indexes, large transactions) rather than the network',
        applyStalled: 'applying has stopped: {0} entries sit in the buffer, none were applied in the period and nothing was fetched. This node may be held up, for example by a lock (fsyncLock) or a stuck disk',
        bufFull: 'the buffer is {0} full: when it is full, fetching pauses',
        fetchSlow: 'this node is {0} behind but its buffer is empty: fetching cannot keep up, so the bottleneck may be on the fetching side (network, load on the sync source {1})',
        noSource: 'this node has no sync source (syncSource is empty) and is not fetching: it cannot reach the other members or is still choosing one; see which member is unhealthy in the table above',
        margin: '{0} has only {1} of margin left, under half the oplog window ({2}): if it keeps falling behind it may drop out of its sync source\'s window and then need a new initial sync (its sync source is this node, worked out from this node\'s oplog)',
        marginApplied: '; the margin uses the position it has applied, and it may already have written newer entries to its oplog, so this is a conservative estimate',
        marginNoCfg: '; rs.conf() could not be read, so it is not known whether this is a delayed member, in which case part of the lag is the configured delay',
        marginDelayed: 'delayed member {0} is {2} behind beyond its configured delay ({1}) and has only {3} of margin left, under half the oplog window ({4}): the extra lag means replication is not keeping up, and if it keeps falling behind it may drop out of its sync source\'s window and then need a new initial sync',
        delayCap: '{0} is a delayed member with a configured delay of {1}, which is {3} of this node\'s oplog window ({2}): this is about the size of the oplog and the delay, not a replication problem; if more writes shrink the window below {1}, it drops out. Make the oplog larger or the delay shorter',
        cfgWhen: ' (read only when a margin is under half the window, for the configured delays)',
        marginCov: ' ({0}; {1} members sync from this one, {2} sync from another member)',
        elsewhere: 'these members sync from another member, so their margin is seen by running mt.repl() on that sync source: {0|, }',
        stale: 'the server says these members are too stale and need a new initial sync: {0|; }',
        termChanged: 'the term changed while sampling (an election): lag trends are UNKNOWN',
        idle: 'the primary had no new writes in this window: lag can only shrink or stay, so the trend covers just this window',
        catchUp: 'catchUpIn is an estimate at this window\'s rate, assuming the primary keeps writing as much; more writes make it longer',
        trendUnknown: 'trend UNKNOWN: between the samples the member changed state or sync source, restarted, sent no new heartbeat, the primary changed, or its position went back',
        trendRes: 'lag is only accurate to the second: lagChange/s is over these {0} seconds and a change within 1 second counts as STABLE; delayed members use excessLag (lag − targetDelay)'
      },
      bd: {
        firstOnly: 'only the first {0} documents were read: no large documents here does not mean the collection has none',
        shellSize: '; no $bsonSize before 4.4: documents are read back and sized in the shell',
        dist: 'size distribution (of the sample)',
        top: 'largest sampled documents',
        topMin: 'sampled documents of {0} or more',
        noneMin: 'no sampled document is {0} or more',
        near16: 'over 8 MB, not far from the 16 MB limit',
        byCap: 'sampled only {0} documents ({1} asked for) by the average size: {2} (maxBytes) ÷ the average; {maxBytes: 0} for no limit',
        capped: 'the sample added up to {0} and reached maxBytes ({3}), so it stopped at {1} documents instead of {2}: some documents are very large; what the server already read cannot be undone',
        sampleMax: 'sampleMax and p95 are of the sample only, not the largest in the collection; a sample can miss a few rare large documents, so sample more or query by condition',
        biased: 'the sample average ({0}) is {2} times the collection average ({1}): $sample favours large documents, so the distribution, p50 and p95 above are skewed upward; good for finding large documents, not for estimating how many there are'
      },
      bg: {
        reads: 'large reads recorded in the last {0} minutes ({1} or more each)',
        noneReads: 'no single read of {0} or more',
        readSum: 'by collection and query shape ({0} or more in total)',
        noneSum: 'nothing with {0} or more in total',
        slowOnly: 'profiler level 1 and the slow log record only slow operations (subject to sampleRate and filter too): reads that return a lot but are fast are not here',
        writes: 'large writes in the last {0} s of the oplog ({1} or more each)',
        noneWrites: 'no single write of {0} or more',
        writeSum: 'by collection and kind ({0} or more in total)',
        mongos: 'the oplog cannot be read through mongos: run mt.bigops({history: true}) on a member of each shard (a secondary if you can)',
        old: 'the size of oplog entries can be computed on the server only from 4.4 ($bsonSize); earlier versions would need the whole oplog read back, so it is not done',
        payload: 'oplogUpdatePayload is the change an update records in the oplog, not the bytes written to disk: a change of a few dozen bytes may land on a very large document',
        inApply: '{0} of the writes were inside applyOps (transactions, batched inserts from 8.0, and so on), each item sized on its own; cross-shard transactions are counted as written at prepare, whether or not they committed'
      },
      // pressure guard: look at the server's pressure before an L3 / L4 path
      pg: {
        crit: '{0} {1} (CRIT ≥ {2})',
        stop: 'not run',
        unknown: '{0|, } (not available, not counted)',
        override: 'add {ignorePressure: true} to run it anyway: that skips only the pressure guard; maxTimeMS, maxColls / budgetMs, the open-file limit, maxEntries and the other limits still apply',
        forced: 'run anyway because of {ignorePressure: true}',
        noCheck: 'UNKNOWN: serverStatus failed ({0}), so the pressure is unknown and handled the same as CRIT',
        noFields: 'UNKNOWN: serverStatus has none of cache, tickets, lock queue or connections, so the pressure is unknown and handled the same as CRIT',
        pass: 'below CRIT: {0}',
        unknownPass: '{0|, } (not available, not counted): only the other items were checked, which does not show the server is fine',
        mongosScope: function (keys, queueVer, shards) {
          return 'checked only this mongos itself' + (shards ? ', not the shards, although this command goes through mongos to the shards' : '') +
            '; mongos has no ' + keys.join(', ') + (queueVer ? ' (queue only from 8.0)' : '') + ', so these do not apply';
        },
        engineScope: 'the storage engine is {0}, which has no {1|, }, so these do not apply'
      },
      wt: {
        rate: 'waitMs/s is the time all threads spent waiting in this period ÷ seconds, so 1000 is about one thread waiting the whole time; waits/s is the number of waits in this period',
        avg: 'avgMs = waitMs ÷ waits, estimated from this period\'s increments, not the average length of waits that ended: a lock wait is counted when it starts and its time accrues while it waits, so waits crossing the sample edges make it high or low; a ticket wait records both count and time when it leaves the queue',
        overlap: 'each row is measured its own way and one operation can count in several rows (waiting for a lock and for a ticket at once), so they must not be added up, and they do not say which one is the cause',
        totals: '{interval: 0}: these are totals since startup (waitMs is the time all threads spent waiting), good for comparing with an earlier run, not for what is happening now',
        oldTickets: 'before 7.0 there are no counts or times for queueing on tickets, only how many are in use now (now: in use / total)',
        ticketsOut: 'all {0} tickets are in use now, so new operations queue: see which operations hold them with mt.ps()',
        lagged: 'flow control is throttling (isLagged): the majority commit point is too far behind, so writes on the primary are rate-limited; see mt.flow()',
        cacheFull: "the cache is {0} full, at MongoTab's 95% line (WiredTiger's default eviction_trigger is also 95%; see thresholds in mt.engine() for the configured one): past the real trigger, application threads have to help evict, and that time counts toward their own duration",
        cacheDirty: "dirty data is {0} of the cache, at MongoTab's 20% line (WiredTiger's default eviction_dirty_trigger is also 20%; see thresholds in mt.engine() for the configured one): past the real trigger, application threads have to help write dirty pages back",
        cacheTimeout: 'some operations timed out waiting for space in the cache (timedOutForCache)',
        more: 'for details: locks mt.locks(), tickets and cache mt.engine(), flow control mt.flow(), write conflicts mt.conflicts(), running operations mt.ps()'
      },
      dg: {
        title: 'operations recorded in the last {0} minutes, summed by collection, operation and query shape',
        none: 'nothing was recorded in the last {0} minutes',
        badSort: "sort can be 'totalMs' (default, most total time first), 'count', 'avgMs', 'p95Ms', 'maxMs', 'docsExamined' or 'keysExamined', not {0}",
        cut: "{0} slow log lines were cut short by getLog (before 4.4 it keeps only the first 512 characters of a line, 1024 on 4.2, and the duration is at the end), so they are not counted: for long commands use the profiler ({source: 'profile'}) or the mongod log file",
        plans: 'some shapes used more than one plan (comma-separated in the plan column): different values in the condition picked different indexes, or the plan cache switched plans; see mt.planCache()',
        slowOnly: 'counts only what the profiler / slow log recorded: operations slower than slowms (now {0} ms), also subject to sampleRate and filter. totalMs is not the server\'s whole load; fast operations that run very often are not here, see mt.cmdstats() and mt.top()',
        sampled: 'sampleRate is {0}: only about that share of slow operations was recorded, so count and totalMs are low by as much; avgMs and p95Ms are not affected',
        ratios: 'amplification is Σexamined ÷ Σdenominator: reads use documents returned (…PerReturned), writes use documents matched (…PerMatched: nMatched for update and findAndModify, ndeleted for delete), operations that returned 0 are included, and a zero total shows —; zeroResultOps counts the ones that returned or matched 0. An aggregate returns pipeline output, not matched documents, and count and distinct report no returned count, so compare only within one kind of operation: this is not a single efficiency score. They also cover only the recorded slow samples, which tend to examine more',
        sortStage: 'sortStage% is the share of samples whose plan had a blocking SORT stage (find, aggregate, findAndModify): the index order was not used, so results are collected and then sorted, and large sorts may spill to disk (usedDisk); consider an index that includes the sort fields'
      },
      hotHist: {
        title: function (secs, op) { return 'documents ' + ({ update: 'updated most', insert: 'inserted', 'delete': 'deleted', write: 'written most' })[op] + ' in the last ' + secs + ' s of the oplog'; },
        badOp: "op can be 'update' (default), 'insert', 'delete' or 'write', not {0}",
        mongos: 'the oplog cannot be read through mongos: run mt.hot({history: true}) on a member of each shard (a secondary if you can)',
        noRs: 'not a replica set member, so there is no oplog',
        arbiter: 'an arbiter has no oplog',
        none: 'no matching writes in the oplog for this period',
        cut: 'stopped at maxEntries ({0} entries), so only {1} is covered; raise maxEntries or shorten seconds to see more',
        timeout: 'reading the oplog exceeded maxTimeMS ({0} ms); only the {1} read are counted',
        tailCmd: 'local.oplog.rs.find().sort({$natural: -1}) (newest first, back to now - {0}s, at most {1})',
        cutNew: 'more than maxEntries ({0}) entries in the range, so only the newest {0} are counted, covering the last {1}; raise maxEntries or shorten seconds to see more',
        timeoutNew: 'reading the oplog exceeded maxTimeMS ({0} ms); only the last {1} read are counted',
        maxEvents: 'stopped at maxEvents ({0} writes); only {1} is counted',
        oplogShort: 'the oplog keeps only the last {0}, less than seconds',
        txn: '{0} of the writes came from {1} transactions (applyOps expanded)',
        unresolved: '{0} writes belong to transactions whose commit was not seen (a cross-shard transaction prepared with its commit outside what was read, or a large transaction not read in full), so they are left out',
        unparsed: '{0} oplog entries do not show which document they changed, so they are left out',
        primary: 'reading the oplog costs the primary too; you can run it on a secondary (its oplog is the same)'
      },
      dsCapped: 'stopped after reading {0} (maxBytes), so only {1} documents were analysed instead of {2}: sample fewer when documents are big, e.g. {sample: 100}; {maxBytes: 0} for no limit',
      pfTxn: 'an open transaction ({0} old)',
      pfOp: 'opid {0} {1} {2} ({3})',
      pfNoOps: 'cannot see running operations, so cannot tell whether one holds a write lock on the database',
      pfPartial: 'only the first {0} running operations were read ($currentOp did not finish), so cannot tell whether one holds a write lock on the database',
      pfWait: 'no database lock within 1 second',
      pfSkip: 'level not read for these databases: {0|; }. Before 4.4 the profile command takes a database lock: while an operation or an open transaction holds a write lock on the database, it queues, and so do the writes to that database behind it; read it again once they finish',
      slSkip: 'profiler settings not read ({0}): before 4.4 the profile command takes a database lock, and while an operation or an open transaction holds a write lock on the database it makes the writes to that database queue; the slow operations below are listed as usual',
      psHidden: function (all) { return all ? ', without $currentOp itself' : ', without $currentOp itself, internal threads and driver heartbeat long-polls'; },
      onMongos: '{0} must run on a replica set member; this is a mongos',
      onMongosD: '{0} must run on a mongod (a replica set member or a standalone); this is a mongos. In a sharded cluster, connect to a member of each shard',
      notRs: '{0} only works on a replica set; this is a standalone server',
      needColl: "mt.idx() needs a collection, e.g. mt.idx('orders'), mt.idx('shop.orders') or mt.idx(db.orders)",
      noColl: 'collection {0} does not exist',
      ixFiles: 'Data files (under dbPath, on this node: the same collection has other file names on other members)',
      ixFilesShard: "Data files (under each shard primary's dbPath: other members of the shard use other file names)",
      clFileNone: "mt.colls({file}) needs file names, e.g. mt.colls({file: 'collection-7-3934045586231029179.wt'}); an array or pasted ls output works too",
      clFileMongos: 'mt.colls({file}) must run on the mongod whose disk holds the file: file names differ on each node, and this is a mongos',
      clWt: {
        wt: 'WiredTiger metadata and checkpoints', turtle: 'metadata of WiredTiger.wt', lock: 'WiredTiger lock file', ver: 'WiredTiger version marker',
        hs: 'older versions (history store, 4.4+)', las: 'older versions spilled (lookaside, 4.0–4.2)', catalog: 'MongoDB catalog: collection / index to file',
        sizer: 'document counts and sizes of collections', mlock: 'mongod lock file (holds the pid)', sbson: 'storage engine startup settings', journal: 'journal directory', log: 'journal file',
        ftdc: 'diagnostic data (FTDC)', tmp: 'internal temporary table (e.g. index builds), dropped after use', tmpdir: 'temporary files of sorts and aggregations'
      },
      clMiss: 'not found',
      clNoCatalog: '$listCatalog is not available ({0}); looking at each collection with $collStats instead',
      clCatalogAuth: 'not authorized: it needs the readAnyDatabase or backup role',
      clSkipped: 'skipped {0} words that do not look like data file names: {1}',
      clMissCut: 'not every collection was looked at (see the line above); ',
      clMissWhy: function (n, me, cut, ver) {
        return n + ' not found. They may be: ' + cut + 'files of another node (the same collection has other file names on each member, and collections created after a restart get a new suffix; look on the node whose disk holds them' + (me ? ', this is ' + me : '') + '); ' +
          'collections dropped recently (the file stays on disk until ' + dropLinger(ver, 'en') + ', and cannot be looked up meanwhile)';
      },
      noOplog: 'local.oplog.rs is empty',
      total: 'Total {0}',
      sampled: ', sampled twice {0}s apart for ops/s',
      topSampled: ', sampled twice {0}s apart; time spent in between (ms)',
      topTotals: ', totals since startup (ms)',
      profOff: 'the profiler is off (level 0); turn it on with db.setProfilingLevel(1, {slowms: 100})',
      badSort: '{0} sort can be {1} or a sort document such as {2}',
      sortChoices: {
        slow: "'desc' (default, newest first), 'asc' (oldest first), 'ms' (slowest first)",
        ps: "'desc' (default, longest running first), 'asc' (shortest first), 'opid'",
        txns: "'desc' (default, open longest first), 'asc' (shortest first)"
      },
      noLockWait: 'no operation is waiting for a lock',
      noTxn: 'no open transactions',
      badSev: "mt.log() sev can be 'F', 'E', 'W', 'I' or 'D': this level and more severe",
      logTail: '(showing the last {0} of {1} rows)',
      fragTotal: 'Total reusable {0} (data {1}, indexes {2})',
      cacheSum: 'These collections hold {0} in the cache, {1} of the cache in use',
      noTtl: 'no TTL indexes',
      ttlSkip: { hidden: 'hidden, cannot be hinted', multikey: 'multikey, would read the whole date range', plan: 'the plan is not a bounded index scan' },
      ttlSkipped: 'the oldest document was not read for these TTL indexes (it would read too much): {0|, }',
      ttlDetail: 'the oldest document of each TTL index is not read by default; for oldest and overdueSecs use mt.ttl({detail: true}) (each TTL index is explained first and read only when the plan is bounded)',
      ttlNoDeletes: 'no TTL deletes seen in these {0} seconds: that does not mean nothing has expired or that the TTL thread is stuck; check overdueSecs per index (detail: true) and ttlMonitorEnabled',
      ttlShortIv: 'interval ({0} s) is shorter than ttlMonitorSleepSecs ({1} s): the TTL thread runs every {1} seconds, so this window may catch no pass at all',
      ttlSmpReset: 'the TTL counters went down while sampling (a restart?), so no delete rate',
      ttlScope: 'deleted/s is for the whole instance: it does not tell which collection is being cleaned or which one is behind',
      noUnused: 'no unused indexes',
      unusedYoung: function (n, days) { return n + (n === 1 ? ' more index has' : ' more indexes have') + ' been counted for less than ' + days + ' days (recent since) and ' + (n === 1 ? 'is' : 'are') + ' not listed; {days: 0} lists all'; },
      unusedNode: 'counts are from this node {0} only: an index used only by secondary reads shows 0 here too; check every replica set member',
      unusedMongos: 'through mongos the counts come from the node each shard routed to (usually the primary); use on secondaries is not visible',
      unusedHide: function (hide) { return hide ? "once no member uses it, db.coll.hideIndex('name') and watch for a while before dropIndex" : 'once no member uses it, dropIndex (from 4.4 you can hideIndex first and watch)'; },
      noDocs: 'the collection is empty; nothing to sample',
      dsViewBlock: function (stages, base) {
        return 'the view pipeline has ' + stages + ', so it must read all of ' + base + ' before it returns anything, and sampling it is a full scan. Add {force: true} if you mean it, or look at the underlying collection: mt.desc(' + jsStr(base) + ')';
      },
      dsBigSample: 'sampling {0} documents is 5% or more of the {1} in the collection, and then $sample scans the whole collection ({2}) and sorts it randomly. Sample fewer, e.g. {sample: {3}}, or add {force: true}',
      dsBigShard: 'sampling {0} documents: through mongos every shard samples {0}, and shard {1} has only {2} ({3}), so that is 5% or more of it and the shard scans all its data and sorts it randomly. Sample fewer, e.g. {sample: {4}}, or add {force: true}',
      dsFirst: 'these are the first {0} documents, not a random sample: $sample scans everything on views and time series collections, so that is the default there; {force: true} uses $sample',
      dsNoStats: 'these are the first {0} documents, not a random sample: the collection count and size are not available ($collStats has no count / size), so there is no telling whether $sample would scan everything; {force: true} uses $sample',
      dsNoType: 'the type of {0} is not available (listCollections failed): it may be a view, so nothing was sampled. If it is a plain collection, add {force: true}',
      dsViewChain: 'the views behind {0} could not all be read (the viewOn chain broke at {1}, or is over 20 deep): there is no telling whether the pipeline reads all its input, so nothing was sampled. Look at the underlying collection, or add {force: true}',
      noVar: 'no parameter matching {0}',
      vg: {
        none: function (g, where) { return 'no ' + g + ' parameters here (' + where + ')' + (g === 'sharding' ? ': not a sharded cluster, or this group is on other processes (migrations on shards, the balancer on the config servers)' : where === 'mongos' ? ': look on a mongod' : ''); },
        noOpts: 'getCmdLineOpts could not be read (no privilege?): the startup settings and the parameters listed per process role are left out',
        defaults: 'default was measured on official images of the latest patch of each version from 3.6 to 8.0 (also on mongos, shards and config servers); — means not verified (an untested version, or patches of one version differ, like the 6.0 ticket counts), and those are not marked changed. "not set" only means the startup settings have no such entry',
        security: 'these are configuration facts, not a verdict on security: with authorization not set, keyFile, clusterAuthMode and the like may still turn authorization on; to know whether authentication is on, try a connection without privileges',
        shardOnMongos: 'migration and orphan cleanup parameters are on the shard primaries, balancerMigrationsThrottlingMs on the config server primary',
        shardElsewhere: 'some parameters are listed only on other roles: migration and orphan cleanup on shards, balancerMigrationsThrottlingMs on config servers',
        mongosSkip: 'a mongos reports replication and storage parameters too, but they do not apply to it; look at these groups on a mongod',
        mean: {
          maxIndexBuildMemoryUsageMegabytes: 'memory an index build may use (MB) before it spills to temporary files',
          internalQueryExecMaxBlockingSortBytes: 'bytes an in-memory sort may use (4.2 and earlier) before it fails, unless allowDiskUse',
          internalQueryMaxBlockingSortMemoryUsageBytes: 'bytes an in-memory sort may use (4.4+) before it spills (allowDiskUse) or fails',
          internalDocumentSourceGroupMaxMemoryBytes: 'memory $group may use before it spills or fails',
          allowDiskUseByDefault: 'true: sorts, $group and the like may spill to disk by default past their memory limit (6.0+)',
          maxNumActiveUserIndexBuilds: 'index builds that may run at once (4.4+); the rest wait',
          maxSessions: 'sessions that may be cached at once; new ones fail when it is full',
          chainingAllowed: 'true: secondaries may sync from other secondaries (chained replication)',
          replWriterThreadCount: 'most threads a secondary uses to apply the oplog',
          replBatchLimitOperations: 'most oplog entries a secondary applies per batch',
          replBatchLimitBytes: 'most bytes a secondary applies per batch (4.0+)',
          enableFlowControl: 'true: the primary throttles writes when the majority falls too far behind (4.2+)',
          flowControlTargetLagSeconds: 'flow control target: how many seconds the majority commit point may lag',
          maxNumSyncSourceChangesPerHour: 'most sync source changes per hour (5.0+)',
          initialSyncTransientErrorRetryPeriodSeconds: 'how long initial sync retries a transient error before giving up (4.4+)',
          oplogFetcherUsesExhaust: 'true: oplog fetching uses an exhaust cursor (4.4+, streaming replication)',
          'storage.wiredTiger.engineConfig.cacheSizeGB': 'cache size in the startup settings (GB); when not set the default follows memory',
          syncdelay: 'checkpoint interval (seconds)',
          journalCommitInterval: 'journal flush interval (ms); 0 = the built-in default',
          wiredTigerConcurrentReadTransactions: 'concurrent reads allowed (read tickets); from 7.0, 0 = adjusted automatically',
          wiredTigerConcurrentWriteTransactions: 'concurrent writes allowed (write tickets); from 7.0, 0 = adjusted automatically',
          storageEngineConcurrencyAdjustmentAlgorithm: 'how ticket counts are adjusted (7.0+): throughputProbing = automatic, fixedConcurrentTransactions = fixed by the two above',
          wiredTigerEngineRuntimeConfig: 'configuration string given to WiredTiger by a runtime setParameter (only the last one is kept)',
          wiredTigerEvictionDirtyTargetGB: 'dirty eviction target (GB, 6.0+); 0 = WiredTiger\'s default share',
          wiredTigerEvictionDirtyMaxGB: 'dirty eviction trigger (GB, 6.0+); 0 = WiredTiger\'s default share',
          minSnapshotHistoryWindowInSeconds: 'how far back snapshot reads may read (5.0+); larger means a bigger history store',
          ShardingTaskExecutorPoolMaxSize: 'most connections in the pool to each host',
          ShardingTaskExecutorPoolMinSize: 'fewest connections kept in the pool to each host',
          chunkMigrationConcurrency: 'threads copying documents in one migration (5.0+, on shards)',
          migrateCloneInsertionBatchSize: 'documents inserted per batch during a migration; 0 = no limit (16 MB)',
          migrateCloneInsertionBatchDelayMS: 'pause between insert batches during a migration (ms), to ease the recipient',
          orphanCleanupDelaySecs: 'how long after a migration before the donor deletes the orphaned documents',
          rangeDeleterBatchSize: 'orphaned documents deleted per batch; from 4.4, 2147483647 = no limit',
          rangeDeleterBatchDelayMS: 'pause between orphan deletion batches (ms)',
          balancerMigrationsThrottlingMs: 'least time between two balancer migrations (ms, 5.0+, on the config servers)',
          'security.authorization': 'authorization in the startup settings',
          'security.keyFile': 'keyFile in the startup settings (authentication between replica set / shard members)',
          'net.bindIp': 'addresses to listen on in the startup settings; when not set, only localhost',
          'net.bindIpAll': 'bindIpAll in the startup settings: true = listen on all addresses',
          authenticationMechanisms: 'authentication mechanisms allowed',
          scramIterationCount: 'SCRAM-SHA-1 iteration count',
          scramSHA256IterationCount: 'SCRAM-SHA-256 iteration count (4.0+)',
          enableLocalhostAuthBypass: 'true: with no users yet, a localhost connection may create the first user',
          tlsMode: 'TLS mode (4.2+)',
          sslMode: 'TLS mode (the name before 4.2)',
          clusterAuthMode: 'how members authenticate to each other; undefined = not set'
        }
      },
      vt: {
        badGroup: "group can be 'timeouts', 'limits', 'replication', 'storage', 'sharding' or 'security', not {0}",
        layers: { query: 'query', cursor: 'cursor', session: 'session', txn: 'transaction', election: 'election', writeConcern: 'write concern', sharding: 'sharding', shutdown: 'shutdown' },
        unset: 'not set',
        mean: {
          'defaultMaxTimeMS.readOperations': 'limit for reads that carry no maxTimeMS (cluster parameter from 8.0); 0 = none',
          cursorTimeoutMillis: 'idle cursor lifetime (session cursors from 4.4: enableTimeoutOfInactiveSessionCursors)',
          enableTimeoutOfInactiveSessionCursors: 'true: idle cursors in a session are reaped by cursorTimeoutMillis too',
          localLogicalSessionTimeoutMinutes: 'how long an unused session lives; its cursors go with it; startup only',
          transactionLifetimeLimitSeconds: 'a transaction running longer than this is aborted',
          maxTransactionLockRequestTimeoutMillis: 'a lock wait longer than this aborts the transaction; -1 = wait until it times out',
          electionTimeoutMillis: 'how long without the primary before an election is called',
          heartbeatTimeoutSecs: 'how long without a heartbeat reply before that member counts as unreachable',
          catchUpTimeoutMillis: 'how long a newly elected primary may catch up; -1 = until it has',
          catchUpTakeoverDelayMillis: 'how long a secondary with newer data waits before taking over; -1 = never',
          'defaultWriteConcern.wtimeout': 'how long writes with the default write concern wait (4.4+); 0 = forever',
          ShardingTaskExecutorPoolHostTimeoutMS: 'connections in the pool to a host unused this long are all closed',
          ShardingTaskExecutorPoolRefreshTimeoutMS: 'how long a check of a pooled connection may take before it counts as failed',
          shutdownTimeoutMillisForSignaledShutdown: 'after SIGTERM, the longest wait before shutting down, telling drivers it is leaving',
          mongosShutdownTimeoutMillisForSignaledShutdown: 'the same, for mongos'
        },
        client: 'timeouts set by clients cannot be seen on the server: connectTimeoutMS, socketTimeoutMS, serverSelectionTimeoutMS, waitQueueTimeoutMS and the maxTimeMS of each query; see the application\'s connection string and driver settings',
        changed: 'changed marks values that differ from the default: the defaults were measured on official 3.6 to 8.0 builds, and a custom build may differ, so treat it as a hint'
      },
      blLimit: 'too many records, only the latest {0} were read (config.changelog / actionlog): use fewer hours, or one collection',
      shNotMongos: '{0} needs a mongos (the sharded cluster router); standalones and replica sets have no shards',
      shTitleShards: '── shards ──',
      shTitleColls: '── sharded collections ──',
      shNoColls: 'no sharded collections',
      shBalancerOff: 'the balancer is off: chunks are not migrated, so data can drift out of balance; turn it on with sh.startBalancer()',
      shDraining: '{0|, } draining (after removeShard): the shard cannot be removed until its chunks move off; nothing moves while the balancer is off',
      shJumbo: '{0} jumbo chunks: too large to split or move, they keep shards out of balance; check whether shard key values are too concentrated',
      shSkew: 'max/min {0}, max/avg {1} ({2} / {3} shards)',
      shSkewPart: 'skew counts only shards that are not draining ({0} / {1}): a draining shard is moving its data off and would pull the minimum down',
      shSkewNote: 'skew is how data is spread: sharded collections only, orphaned documents excluded, zone placement not considered; size is the uncompressed logical data size (ownedSizeBytes), not disk usage. It says nothing about read or write load skew and does not mean the balancer is broken; nothing here is judged abnormal. sizeSkew / chunkSkew in the collections table is max/avg for that collection',
      shSkewNew: '. From 6.0.3 the balancer balances by data size, so uneven chunk counts are normal',
      shSkewOld: '. This version has no $shardedDataDistribution (added in 6.0.3), so only chunk counts are used',
      shSkewFail: '. $shardedDataDistribution failed, so data size and document counts are UNKNOWN',
      pfLevel2: 'databases at level 2 ({0|, }) record every operation, which costs performance; unless that is on purpose, go back with db.setProfilingLevel(1, {slowms: 100}) in them',
      pfShort: 'system.profile is full and holds under an hour ({0|, }): slow queries get overwritten quickly. It is 1 MB by default; stop the profiler and recreate it larger with db.createCollection(\'system.profile\', {capped: true, size: ...})',
      pfSlow0: 'slowms is 0: every operation counts as slow and is written to the log (whatever the profiler level), so the log grows fast',
      rsEven: 'an even number of voting members ({0}): it tolerates no more failures than one member fewer would; use an odd number',
      rsWriteNone: 'there is an arbiter and only {0} voting data-bearing members, while w: \'majority\' writes need {1} acknowledgements: with any data-bearing member down or behind, majority writes cannot be acknowledged, the majority commit point stalls and cache pressure grows; a data-bearing member in place of the arbiter is better',
      rs: {
        sep: ', ', paren: ' ({0})', nMembers: '{0} members', votes: '{0}, need {1}', votesRange: '{0} to {1}, need {2}', ack: 'acks {0} / {1}',
        noPrimary: 'no primary', noQuorum: '{0} can vote, need {1}', noCand: 'no eligible candidate', wait: 'waits for {0|, }, {1}',
        unknownBy: 'unsure about {0|, }', maybe: 'maybe also {0|, }', rmBad: 'MongoDB would not accept the configuration after the removal: {0}', plusDelayed: '+{0} delayed', elecTol: ' can lose {0} (by votes {1}, by candidates {2})', canLose: ' can lose {0}', sp: ' ',
        tolLine: 'election{0}, majority writes{1}, data copies{2}', electable: 'configured: {0}; now: {1}', cfgNow: 'configured: {0}; now: {1}', sameAsCfg: 'same as configured',
        titleFailures: 'each member unavailable on its own (failures: 1)', titleUnavail: 'these members unavailable (unavailable)', titleRemove: 'after removing {0|, } (remove)',
        titleDomain: 'each failure domain unavailable as a whole (domain: {0})', rowNow: 'now', rowCfg: 'configured (no rs.status())', rowDown: '{0} unavailable',
        rowGroup: '{0} unavailable ({1|, })', rowRemove: '{0|, } removed', tagArbiter: ' (arbiter)', tagDelayed: ' (delayed)', tagNoVote: ' (votes 0)',
        tagUnknown: ' (state unknown)', tagNoKey: ' (no {0} tag)',
        nTol: 'tolerance is how many more members can fail in that scenario: election / majority writes / data copies; — means already UNAVAILABLE, a～b is the range when some member is uncertain',
        nStatic: 'OK is worked out from the configuration and the votes, assuming the remaining members reach each other: it does not guarantee a primary is elected or a write gets through',
        nNoTag: '{0|, }: no {1} tag, so each counts as a failure domain of its own; if one shares a site with other members, the real outcome is worse',
        nNoStatus: 'no rs.status() ({0}): the current state is unknown, so the scenarios use the configuration',
        nNewly: '{0|, } were just added and do not vote until their initial sync finishes (rs.status() does not count them as voting members), so they count as non-voting now',
        nVerUnknown: 'rs.status() shows configuration version {0} for this member while rs.conf() has {1}: the configuration changed between the two reads (or cannot be confirmed), so the current election, majority writes and the scenarios are UNKNOWN; look again shortly',
        nVmcMissing: function (v) { return (v ? 'the server is ' + v + ' but rs.status() has no votingMembersCount (expected from 4.4)' : 'the server version is unknown and rs.status() has no votingMembersCount') + ': it cannot be told whether a newly added member is still in initial sync and not voting yet, so the current election and majority writes are UNKNOWN'; },
        nNewlyUnknown: 'rs.status() counts {0} voting members while the configuration has {1}, and it is unclear which newly added member has not finished syncing: the current election and majority writes are UNKNOWN',
        nUnknown: 'unsure about {0|, } (missing from rs.status(), a different config version, an unrecognised state, or RECOVERING / ROLLBACK, where whether it acknowledges writes depends on the cause): what depends on them is worked out both ways, and UNKNOWN where the two differ',
        nCount: 'rs.status() reports majorityVoteCount / writeMajorityCount {0} / {1}, worked out here as {2} / {3}; the server is right',
        rmNone: 'no member left', rmNoVoter: 'no voting member left', rmOnlyArb: 'only arbiters left', rmNoPrio: 'no member with priority > 0 left',
        rmTooMany: 'more than 7 voting members or 50 members', rmTagGone: 'no member has tag {1}, which write concern mode {0} uses',
        rmTagShort: 'write concern mode {0} needs {1} distinct {2} tag values, and only {3} would be left: the reconfig goes through, but writes with that mode fail',
        rmSteps: '{0} voting members removed: from 4.4 one reconfig can change only one voting member, so it takes {0} reconfigs',
        rmPrimary: '{0} is the primary now: rs.stepDown() first, then remove it',
        rmImplicitW: 'the implicit default write concern would change from {0} to {1}: from 5.0 such a reconfig is rejected until a cluster-wide default is set with setDefaultRWConcern',
        rmOk: 'the resulting configuration is valid; one reconfig does it',
        errOne: 'one simulation option at a time (failures, unavailable, remove, domain); got {0|, }: run them separately',
        errFailures: 'failures can only be 1: each member unavailable on its own is one scenario', errMember: 'no member {0}; members: {1|, }',
        errDomain: 'no member has a {0} tag; tag keys in the configuration: {1|, }', errNoTags: 'no member has a {0} tag, and the configuration has no tags at all'
      },
      rsDelayAlways: 'delayed members can vote ({0|, }): w: \'majority\' writes need {1} voting data-bearing members, only {2} of which are not delayed, so every majority write waits for a delayed member, at least {3} longer; consider votes: 0',
      rsDelayLater: function (hosts, n, d) { return 'delayed members can vote (' + hosts.join(', ') + '): once ' + n + ' non-delayed data-bearing ' + (n === 1 ? 'member is' : 'members are') + ' down, w: \'majority\' writes wait for a delayed member, at least ' + d + ' longer; consider votes: 0'; },
      usTitleUsers: '── users ──',
      usTitleRoles: '── custom roles ──',
      usNone: 'no users',
      usNoPriv: 'not authorized to list users (usersInfo): this needs userAdminAnyDatabase or root, or a role with viewUser and viewRole',
      usNoAuth: 'authentication is off (security.authorization): anyone who can connect can read and write everything; users and passwords have no effect',
      usPower: 'users that can grant themselves any privilege: {0|, }; keep them few, and keep applications off them',
      usSha1: 'users that can only log in with SCRAM-SHA-1: {0|, }; add mechanisms: [\'SCRAM-SHA-256\'] when changing their passwords',
      usNoRoles: 'users with no roles: {0|, }; they can do nothing after logging in, so they were probably never granted anything or are no longer used',
      blTitleRunning: '── migrating now (config.migrations) ──',
      blTitleNoBal: '── collections excluded from balancing (noBalance) ──',
      blNoBal: 'the balancer does not move chunks of noBalance collections (sh.disableBalancing); manual moveChunk and other migrations still work. If data is uneven, check whether this was intended; sh.enableBalancing() turns it back on',
      blOffMigr: 'the balancer is off but config.migrations still has records: migrations started before it was turned off run to completion, or someone ran moveChunk by hand',
      blTitleRecent: '── migrations in the last {0} hours ──',
      blNone: 'no migrations in the last {0} hours',
      blAborted: 'migrations that did not succeed: {0}; the reason is in the log of the source (from) shard primary; search for moveChunk',
      blRoundErr: 'failed balancer rounds: {0}; the latest error: {1}',
      plTitlePools: '── per pool ──',
      plNone: 'no outgoing connections (normal for a standalone or a one-member replica set)',
      plUnset: '{0} (no limit set)',
      plSame: '{0} (same as above)',
      plCores: '{0} (= CPU cores)',
      plParamsHead: '── settings of the pools to other members (ShardingTaskExecutorPool*) ──',
      plParams: 'ShardingTaskExecutorPool* are the settings of the pools mongos (and a shard mongod) uses to reach the shards and config servers; they apply per pool and per host (the number of pools is taskExecutorPoolSize, which 8.0 no longer has): not a limit for the whole process, so MaxSize must not be compared with inUse; -1 means no limit was set, not unlimited capacity (open files, the other side\'s maxIncomingConnections and memory still limit it); nor are they the application driver\'s maxPoolSize',
      plDown: 'the replica set monitor cannot reach {0|, }: requests sent there fail or hang; check the network, firewalls and that mongod',
      plNoPrimary: 'replica set {0|, } has no primary (as the replica set monitor sees it): writes and default reads sent there fail',
      plSlow: '{0} connection checkouts waited 100 ms or more (since startup): the pool may be too small or the hosts slow to answer; check inUse and slowWaits per host, and ShardingTaskExecutorPoolMaxSize / MaxConnecting',
      plSlowIv: '{0} connection checkouts in these {1} seconds waited 100 ms or more, {2} of all checkouts ({3|, }): the pool may be too small or the hosts slow to answer; check inUse on these hosts and the ShardingTaskExecutorPool* settings',
      plChanged: 'pools that appeared or went away while sampling: {0|, }; their rates show —',
      plReset: 'counters went down while sampling (a pool rebuilt or the node restarted): {0|, }; rates show —. Best effort: a pool rebuilt and grown back past its old counts goes unnoticed',
      mmTitle: '── where resident memory goes ──',
      mmCache: '{0} of max, dirty {1}',
      mmOther: '{0} connections, queries, sorts, index builds...',
      mmPlan: '; plan cache about {0}',
      mmFree: 'page heap {0}, caches {1}',
      mmOutside: 'thread stacks, code, allocator metadata...',
      mmUnmapped: 'returned to the OS, not resident',
      mmNoTc: 'no tcmalloc statistics to split it further',
      mmHigh: 'resident memory is {0} of the memory available: if it grows the OOM killer may kill mongod; see which part above is biggest',
      mmBigCache: 'cacheMax is {0} of the memory available: connections, queries and the OS file cache need memory outside the cache too; MongoDB advises against raising it above the default (half of memory minus 1 GB)',
      mmDirty: 'dirty data is {0} of cacheMax: above 20% application threads may have to help write it back, so writes may slow down; heavy writes or a slow disk, see mt.engine() (20% is a TOOL_THRESHOLD: MongoTab\'s own line, no configuration is read here; mt.engine() thresholds shows the actual eviction thresholds)',
      mmRoomOf: ' (container limit {0} − resident {1})',
      mmRoom: 'limitMinusResident is not the memory actually available: other processes and the page cache in the same container use memory too, and memory may be held by other things',
      mmFreeBig: 'tcmalloc holds {0} of free memory not returned to the OS ({1}): common after deleting much data, large queries or a burst of connections; resident memory looks big but it is not a leak; tcmallocReleaseRate sets how fast it is returned',
      mmOtherBig: 'allocations outside the cache are {0} of resident memory: usually too many connections, large sorts / aggregations or index builds; compare with mt.conns() and mt.ps()',
      flTitleMembers: '── how far each member is behind the primary ──',
      flTitleOps: '── operations held up by flow control ──',
      flOld: 'flow control needs MongoDB 4.2+',
      flNotPrimary: 'flow control only acts on the primary, and this is {0}; look on the primary',
      flOff: 'flow control is off (enableFlowControl: false): the primary will not slow down when secondaries fall behind, so the majority commit point can fall further and further behind and cache pressure grows',
      flLagged: 'throttling now: the majority commit point is {0} behind, more than {1}; the primary hands out only {2} write tickets per second',
      flWaited: '. During the sample, writes waited {0} ms per second for tickets (summed over writes)',
      flNoWait: '. No write waited for a ticket during the sample',
      flRecent: 'during the sample, writes waited {0} ms per second for tickets (summed over writes); throttling had ended by the second sample',
      flSlow: '. Voting members behind: {0|, }',
      flHist: 'throttled {0} times since startup ({1} in total for the periods that ended): secondaries fell behind; waitTotal shows how long writes waited in total',
      el: {
        titleLast: '── last election (this primary was elected) ──',
        titleVote: '── this member\'s last vote ──',
        titleCounts: '── elections this member called since startup ──',
        titleHist: '── primary changes in the last {0} hours (successful elections recorded in the oplog, newest first) ──',
        titleHistAll: '── primary changes (successful elections recorded in the whole oplog, newest first) ──',
        noPrimary: '(no primary now)',
        voters: '{0} voting, {1} votes needed to elect',
        yes: 'voted yes', no: 'did not vote yes',
        reasons: { electionTimeout: 'could not reach the primary for electionTimeoutMillis', priorityTakeover: 'higher priority than the primary, took over once caught up',
          stepUpRequest: 'got a replSetStepUp command (made primary by hand)', stepUpRequestSkipDryRun: 'the old primary handed over when stepping down (rs.stepDown() or a clean shutdown)',
          catchupTakeover: 'the new primary was still catching up and this member had newer data', singleNodePromptElection: 'single-member replica set, elected right away' },
        causes: { electionTimeout: 'no primary seen (down, stuck, network cut, or a new or restarted set)', priorityTakeover: 'higher priority than the primary, took over',
          catchUpTakeover: 'newer data while the new primary was catching up', stepUpCmd: 'got replSetStepUp: a handover on step-down, or by hand',
          freezeTimeout: 'stood after rs.freeze() ran out' },
        catchUps: '{0} ({1} already up to date, {2} caught up, {3} skipped, {4} timed out, {5} failed)',
        sinceNow: ' (so far)',
        noNewer: ' (no later change recorded; not the primary now)',
        old: 'this version has no election reasons or counts (no electionMetrics in serverStatus; late 4.0 versions and later have them)',
        noHist: 'no primary changes recorded in the oplog for this period',
        nHistory: 'mt.elections({history: true}) lists primary changes: it scans the last 24 hours of the oplog (hours sets the range) with maxTimeMS; for a very large oplog run it on a secondary',
        nNotPrimary: 'this is {0}: the reason for the last election and how soon writes were possible are only on the primary; look there',
        nLastTimeout: 'this election happened because the primary ({0}) could not be reached: check its log from then for a crash, a stall or a network cut',
        nSlowMajority: 'w: \'majority\' writes were possible only {0} after the election: secondaries were slow to catch up with the new primary, and majority writes waited',
        nTimeout: 'elections this member called and won because it saw no primary for a while: {0}. A newly created set or a restart of the whole set counts here too; otherwise the primary went down, stalled or lost the network, so check the logs from then',
        nPriority: 'priority takeovers (a higher-priority member taking over once caught up): {0}. One failure then means two primary changes; give members equal priority unless a fixed primary is needed',
        nCatchUpTakeover: 'catch-up takeovers (a member with newer data taking over while the new primary was catching up): {0}',
        nCatchUpFail: 'catch-ups after an election that did not finish: {0} (for timeouts see catchUpTimeoutMillis). Writes on the old primary that were not replicated may be rolled back; whether they were shows as rollback in that member\'s log',
        nHigherTerm: 'step-downs of this member as primary on seeing a higher term: {0}. Another member called an election while it was primary, possibly a network partition or a stall',
        nFlap: 'primary changes in 24 hours: {0}. Repeated elections; check the logs for heartbeat failures, and the members\' network and load',
        nArbiter: 'an arbiter has no oplog, so no primary changes: use {history: true} on a data-bearing member',
        nCut: 'scanning the oplog exceeded maxTimeMS ({0} ms), so nothing is listed: use fewer hours, or a larger maxTimeMS on a secondary',
        nWindow: 'the oplog starts at {0} and covers only {1}; earlier primary changes are no longer in it'
      },
      isTitleDbs: '── databases ──',
      isTitleCopying: '── collections being copied ──',
      isTitleColls: '── collections ──',
      isTitleAttempts: '── attempts so far ──',
      isNone: 'this node is not in initial sync',
      isStarting: 'this node is in STARTUP2 but has no initial sync progress yet (just started, or looking for a sync source)',
      isNoDbs: 'no data copied yet',
      isPhStarting: 'preparing (choosing a sync source, noting where the oplog starts)',
      isPhCloning: 'copying data: {0|, }',
      isPhCopy: 'copying data',
      isPhApplying: 'data copied; applying the oplog from while it was copied',
      isPhFinishing: 'this attempt is done; finishing up',
      isPhFinished: 'finished',
      isPhUnreachable: 'the sync source cannot be reached; waiting for it',
      isSince: '{0} so far (cannot be reached now)',
      isFailed: 'failed {0} times so far (at most {1}; once they are used up this initial sync fails); the latest: {2}',
      isUnreach: 'sync source {0} has been unreachable for {1}: check the network and the sync source; copying resumes once it is back',
      isBuffer: 'the oplog buffer (local.temp_oplog_buffer) is {0}: writes on the sync source while data is copied are kept here and applied only after the copy; with many writes and a slow copy it keeps growing, and so does the disk',
      isStorage: ' ({0} on disk)',
      isDisk: '{0} / {1} used ({2}), the file system local is on',
      isDiskHigh: 'this file system is {0} full (tool threshold 90%) and initial sync is still writing to it: free some space or move to a larger disk',
      isDirs: 'directoryPerDB or directoryForIndexes is on: disk above is the file system local is on, and user databases or indexes may be on others; check those on the machine (other databases cannot run dbStats during initial sync)',
      isSmpGone: 'this member stopped doing initial sync while sampling (finished, failed or changed state), so no rates',
      isSmpRetry: 'initial sync started over while sampling (a retry after a failure): no rates; see the attempts below',
      isSmpFs: 'the file system size changed while sampling (grown?), so no disk growth',
      isRunwayEta: 'at this rate the disk fills in about {0}, before the server\'s estimate for the sync to finish ({1}): it may not last until the sync finishes (both are estimates; keep watching)',
      isRunwayShort: 'at this rate the disk fills in about {0} (tool threshold: under an hour; an estimate, keep watching)',
      isPhaseChanged: 'the phase changed while sampling (copying data → applying the oplog, ...), so progress is not judged this time: PHASE_CHANGED',
      isNoProgress: 'NO_PROGRESS_OBSERVED: no progress seen in these {0} seconds (nothing copied while copying, or nothing applied while the buffer has entries). It covers only this window and does not mean it is stuck; sample longer and check the load on the sync source and on this machine',
      isDiskShared: 'diskGrowth is the whole file system, so other writes on it (logs, other processes) count too',
      isOther: 'members in initial sync: {0|, }; connect to them to see progress (directConnection=true)',
      cnTitleConn: '── this connection (this shell) ──',
      cnTitleW: '── write concerns used (since startup) ──',
      cnTitleR: '── read concerns used (since startup) ──',
      cnTitleOps: '── running operations that set a read or write concern ──',
      cnBuiltin: '(built-in default)',
      cnUnset: 'not set; the server default applies',
      cnNoWcc: 'no write concern counts: start mongod with --setParameter reportOpWriteConcernCountersInServerStatus=true (it cannot be changed at runtime)',
      cnOldWcc: 'no write concern counts before 4.4',
      cnNoRcc: 'no read concern counts',
      cnImplicitW1: 'with {0} arbiter(s) the implicit default write concern is w: 1: acknowledged writes can be rolled back if the primary fails; set one explicitly with setDefaultRWConcern (with majority, writes cannot be acknowledged while a data-bearing member is down)',
      cnW0: '{0} writes used w: 0: they wait for no acknowledgement, so the application never learns if they failed',
      cnNoJournal: 'writeConcernMajorityJournalDefault is false: w: majority writes are acknowledged before they are journaled, so they can be lost if several members lose power at once',
      cuTitle: '── idle cursors ──',
      cuNone: 'no idle cursors',
      cuOld: 'before 4.2 $currentOp cannot list idle cursors; only the counts above',
      cuNoPriv: 'no privilege to see all operations (inprog), so idle cursors cannot be listed; only the counts above',
      openFiles: 'open files and connections {0} are close to 80% of the limit {1}',
      walkLimited: function (seen, total, why, kind) {
        return 'only the first ' + seen + '/' + total + ' collections looked at (' + why + '): ' + (kind === 'files' ? 'going on could exceed the open file limit (Too many open files), so this stop cannot be turned off; look at one database at a time, off-peak'
          : kind === 'stall' ? 'a command did not return within maxTimeMS and the rest would most likely wait too, so it stopped; the server may be busy or out of read tickets: look with mt.ps() and mt.status() first'
          : 'raise maxColls / budgetMs (0 = no limit; for this call only: {maxColls: 0}), or look at one database');
      },
      walkMissed: '{0} collections could not be read (timed out or failed), e.g. {1}',
      walkEnumCut: 'budgetMs ({0} ms) ran out while listing collections: {1|, } not fully listed, so the collection total counts only those listed (shown as N+), and collections not listed may still exist; the listing cursors were closed where possible. Raise budgetMs, or look at one database',
      listCut: 'budgetMs ran out after listing the first {0}',
      cuNoTimeout: 'noCursorTimeout cursors: {0}; cursorTimeout does not apply to them, so if the program neither reads them to the end nor closes them they may stay on the server; close unused ones with killCursors',
      cuTimedOut: 'cursors closed after being idle for {1} (since startup): {0}; a program opened them and neither read them to the end nor closed them, or took too long between batches',
      qsNoMetrics: 'no query execution statistics (serverStatus().metrics.queryExecutor); mt.qstats() needs a mongod',
      qsDocsRatio: '{0} documents examined per document returned: an index may be missing; find the queries with mt.slow() or mt.log(\'Slow query\')',
      qsCollScan: '{0} collection scans per second: find them with mt.log(\'COLLSCAN\') or mt.slow()',
      qsSpill: '{0} sorts per second spilled to disk: they exceed the memory limit; consider an index on the sort fields',
      engNoWt: 'no WiredTiger statistics: the storage engine is {0}, or this is a mongos (mt.engine() needs a mongod)',
      engSampled: '; sampled twice {0} s apart, /s values are per second',
      engUsed: 'cache is {0} full, at eviction_trigger (95% by default): application threads may have to help evict pages, so reads and writes may slow down; appEvicted under cache above shows how many pages they actually evicted',
      engDirty: 'dirty data is {0} of the cache, at eviction_dirty_trigger (20% by default): application threads may have to help write dirty pages, so writes may slow down; appEvicted under cache above shows how many pages they actually evicted',
      engUpdates: 'updates are {0} of the cache, at eviction_updates_trigger (10% by default): application threads may have to help evict',
      engAppEvict: 'application threads evict {0} pages per second: the cache is under pressure and requests are making room, and that time counts toward their own duration; mt.latency() shows whether latency went up',
      engCkpt: 'the last checkpoint took {0}, longer than the checkpoint interval (60 s by default)',
      thr: {
        at: ' (threshold {0})',
        fromRuntime: ' (runtime setParameter)', fromStart: ' (startup config string)', fromMaxGB: ' (wiredTigerEvictionDirtyMaxGB)', fromBoth: ' (startup config string and wiredTigerEvictionDirtyMaxGB agree)',
        conflict: ': {0|, }; both are set and which one applies was not verified',
        half: ', half of eviction_dirty_trigger', halfOf: 'half of {0}', unparsed: ' (configuration value not recognized)',
        configured: 'CONFIGURED is configuration that was read, not a guarantee of the value in effect: only the last setParameter string is visible, and startup settings may have been changed at runtime',
        runtime: '; wiredTigerEngineRuntimeConfig is not empty, and earlier setParameter calls cannot be seen',
        versionDefault: 'VERSION_DEFAULT is the WiredTiger default for this version, assumed when no explicit setting was read (checked against the source of each version from 3.6 to 8.0)',
        tool: 'TOOL_THRESHOLD is MongoTab\'s own line, not necessarily the WiredTiger threshold: {0}',
        noRead: '{0} could not be read, so explicit settings are unknown', noVer: 'the defaults of version {0} were not checked (checked: 3.6 to 8.0 releases)', badVal: 'a configuration value was not recognized'
      },
      lowFiles: '{0} (64000 or more recommended)',
      plat: { container: 'container', vm: 'virtual machine', onVm: ', on a virtual machine', physical: 'probably physical', unknown: 'physical or unknown',
        memLimit: 'memory limit {0}', cpu: 'CPUs available {0} / {1}', pid1: 'mongod is pid 1',
        hyper: 'CPU flag hypervisor', kernel: 'kernel {0}', sockets: '{0} CPU sockets', numa: '{0} NUMA nodes',
        join: ', ', open: ' (', close: ')' },
      bigCache: '{0} (over 80% of available memory; OOM risk)',
      oldCache: '{0} (before 4.4 the container memory limit is not visible and the cache is sized from host memory; check it fits the container)',
      latSampled: ', sampled twice {0}s apart; average latency in between (ms)',
      smpHost: 'the two samples came from different nodes ({0} → {1})',
      smpRestart: '{0} restarted between the two samples',
      smpReset: '{0}: the counters cannot be subtracted, so below are the cumulative values since startup from the second sample',
      smpGone: 'counters went down between the two samples for these collections (dropped and recreated, or reset), so they cannot be subtracted and are not listed: {0|, }',
      latWindow: 'the two probes of each collection were {0} to {1} seconds apart (each collection is probed twice in turn, which takes longer than interval when there are many): the counts cover that time, and the averages are not affected',
      latTotals: ', totals since startup (average latency, ms)',
      noPlanCache: 'the plan cache is empty (cleared on restart and index changes; filled as queries run)',
      sbePlan: '(SBE plan)',
      ck: {
        names: { startup: 'Startup warnings', fsync: 'Writes locked (fsyncLock)', fcv: 'FCV', members: 'Replica set members', lag: 'Replication lag', oplog: 'Oplog window',
          cacheUsed: 'Cache used', cacheDirty: 'Cache dirty', tickets: 'Read/write tickets', queue: 'Lock queue', conns: 'Connections', disk: 'Disk space (data directory)', longOps: 'Long-running operations',
          lockWait: 'Lock waits', txns: 'Long transactions', builds: 'Index builds', ttlMon: 'TTL thread', profiler: 'Profiler', ttlOverdue: 'TTL overdue',
          dupIdx: 'Redundant indexes', unusedIdx: 'Unused indexes', frag: 'Reusable disk space',
          cfgsvr: 'Config servers', cfgMembers: 'Config server members', cfgCommit: 'Config server commit point', shards: 'Shards', catalog: 'Routing table refreshes', routers: 'Other mongos', balancer: 'Balancer',
          migrations: 'Migrations, last 24 hours', cfgMeta: 'Metadata size', distLocks: 'Distributed locks' },
        n: function (k) { return k + (k === 1 ? ' line' : ' lines'); },
        count: '{0}',
        sizeOf: '{0}, {1} in total',
        notRs: 'not a replica set', locked: 'locked', unlocked: 'not locked', running: 'running', stopped: 'stopped', none: 'none',
        fcv: 'FCV {0}, binary {1}',
        members: function (n, bad) { return n + (n === 1 ? ' member' : ' members') + (bad.length ? ', unhealthy: ' + bad.join(', ') : ', all healthy'); },
        longOps: function (n, max, lim) { return n ? n + ' over ' + lim + ', longest ' + max : 'none over ' + lim; },
        txns: function (n, max, lim) { return n ? n + ' open ' + lim + ' or more, longest ' + max : 'none open ' + lim + ' or more'; },
        ttlOverdue: function (n, max, lim) { return n ? n + ' overdue by over ' + lim + ', worst ' + max : 'none overdue by over ' + lim; },
        level2: function (dbs) { return dbs.length ? 'level 2: ' + dbs.join(', ') : 'no database at level 2'; },
        young: 'up only {0}; check again after 7 days',
        unusedYoung: 'none; {0} more counted for under 7 days',
        frag: '{0} / {1} ({2})',
        adv: { fsync: 'unless a backup or someone meant it: db.fsyncUnlock()', fcv: "after upgrading, raise FCV: db.adminCommand({setFeatureCompatibilityVersion: 'version'})", oplog: 'mt.oplog(); to grow it, replSetResizeOplog (on each member)',
          ttlMon: 'unless stopped on purpose: setParameter ttlMonitorEnabled: true', profiler: 'level 2 records every operation and costs performance; unless on purpose, go back to level 1',
          frag: 'mt.frag(); compact reclaims it (off-peak, one member at a time)', unused: function (hide) { return 'mt.unusedIdx(); once no member uses it, ' + (hide ? 'hideIndex and watch before dropping' : 'drop it'); }, limited: "raise maxColls / budgetMs (0 = no limit), or run mt.dupIdx('db') etc. per database",
          limitedFiles: "close to the open file limit, which cannot be turned off: run mt.dupIdx('db') etc. one database at a time, off-peak", stall: 'the server may be busy or out of read tickets: mt.ps(), mt.status()',
          cfg: 'mt.pool(); mt.repl() on the config servers', shards: 'mt.pool(); mt.repl() on that shard', catalog: 'mt.status() for the rates',
          routers: 'check the mongos process and log on that host', routersVer: 'check for an upgrade left half done', bal: 'if it was not turned off on purpose: sh.startBalancer()',
          cfgMembers: 'with fewer than 3 voting members, losing one leaves no primary', cfgCommit: 'majority writes are not acknowledged: see mt.repl()',
          migrations: 'see each migration and its error with mt.balancer()', distLocks: 'let the holder finish, or check its log if it stopped pinging' },
        tmo: '{0} exceeded maxTimeMS ({1} ms)',
        stall: 'not checked: {0} already exceeded maxTimeMS ({1} ms)',
        stalled: '(a command exceeded maxTimeMS, so the per-collection checks were skipped)',
        profOld: 'before 4.4 reading profile takes a db lock; writes may queue',
        partial: function (ok, n, f, dbf, dbUnit) {
          var x = ok + '/' + n + (dbUnit ? ' databases' : ' collections') + ' checked';
          if (f) x += ', ' + f + ' failed';
          if (dbf) x += ', ' + dbf + (dbf === 1 ? ' database' : ' databases') + ' could not be listed';
          return x;
        },
        noWt: 'not WiredTiger',
        noSs: 'serverStatus has no {0}',
        noFs: 'dbStats has no fsTotalSize',
        limited: 'only the first {0}/{1} collections checked ({2})',
        enumCut: 'budgetMs ran out while listing collections; {0|, } not fully listed',
        scanned: '(per-collection checks: {0}/{1} collections)',
        pressure: function (keys, unk) { return '(' + (unk ? 'the server pressure is unknown: ' + keys.join(', ') + ' all UNKNOWN' : 'the server is under pressure: ' + keys.join(', ') + ' CRIT') + ', so the per-collection checks were skipped; mt.check({ignorePressure: true}) runs them anyway)'; },
        oplogEst: '{0}, not full yet ({2} used), about {1} once full (estimated)',
        oplogShort: '{0}, not full yet ({1} used), too early to estimate how much a full oplog covers',
        delayed: 'delayed member, set to {0}',
        lagDelayed: '(delayed members count only the lag beyond their configured delay)',
        summary: '{0|, }',
        noIssue: 'no issues found',
        dom: { sharding: 'sharding', concurrency: 'concurrency', connections: 'connections', transactions: 'transactions', storage: 'storage', replication: 'replication', config: 'config', collections: 'collections' },
        badDomain: function (d, list) { return 'domain can be ' + list.map(function (x) { return "'" + x + "'"; }).join(', ') + ' (comma-separated for several), not ' + d; },
        domHead: '── by domain ──',
        nextHead: '── next steps (read-only diagnostics, never run automatically) ──',
        nextLine: function (n, dom, sev, cmds) { return '  ' + n + '. ' + dom + ' (' + sev + '): ' + cmds; },
        afterPressure: ' (L3: run it once the pressure eases)',
        incomplete: function (n, unk) { return 'incomplete check: ' + n + ' items not checked' + (unk ? ' (UNKNOWN ' + unk + ')' : '') + ', so this does not show there are no problems; see detail under by domain'; },
        skipQuick: 'quick: true, not checked',
        skipPressure: function (keys, unk) { return unk ? 'server pressure unknown (' + keys.join(', ') + ' all UNKNOWN), not checked' : 'server under pressure (' + keys.join(', ') + ' CRIT), not checked'; },
        covered: 'collection scan: {0}/{1} collections',
        covNone: 'collection scan: not done',
        noShown: 'nothing to show',
        scopeMs: 'On a mongos this checks only this mongos and whether it can reach the config servers and each shard; it does not look inside the shards. Storage, replication, collections, FCV, the TTL thread and the profiler: run mt.check() on each shard\'s primary',
        cfg: function (set, ok, n, prim, lag) { return set + ': ' + ok + '/' + n + ' reachable, ' + (prim ? 'primary up' : 'no primary') + (lag == null ? '' : ', heard from ' + lag + ' ago'); },
        cfgNoSet: 'no sharding.configsvrConnectionString in serverStatus',
        noMon: 'connPoolStats has no monitor for {0}',
        shards: function (n, bad) { return n + (n === 1 ? ' shard' : ' shards') + (bad.length ? ': ' + bad.join('; ') : ', all with a primary'); },
        shDown: '{0} unreachable', shNoPrim: '{0} has no primary', shPart: '{0}: {1}/{2} members unreachable', shNoMon: '{0} not monitored',
        shFromPool: ' (listShards not read; shards taken from connPoolStats)',
        cfgShard: '; config is the config server acting as a shard (config shard): its load affects metadata reads and writes',
        catalog: function (act, stale, failed, wait) { return (act ? act + ' refreshing; ' : '') + 'since start: StaleConfig ' + stale + ', failed ' + failed + ', waited ' + wait; },
        routers: function (alive, stale, old, vers) {
          var x = alive + ' pinging';
          if (stale.length) x += '; ' + stale.length + ' silent for over a minute: ' + stale.slice(0, 3).join(', ') + (stale.length > 3 ? '…' : '');
          if (old) x += '; ' + old + ' silent for over 24 hours (most likely retired)';
          if (vers.length > 1) x += '; mixed versions: ' + vers.join(', ');
          return x;
        },
        bal: function (mode, inRound) { return mode + (inRound ? ', in a balancing round' : ''); },
        cfgSkip: 'not checked: no config server member is reachable',
        emptyMongos: 'config.mongos is empty',
        scopeCfg: 'config server: the sharding section covers only this replica set and the metadata in the config db; for routing, shards and the balancer run mt.check() on a mongos',
        cfgMembers: function (n, vote) { return n + ' member' + (n === 1 ? '' : 's') + (vote != null && vote !== n ? ', ' + vote + ' voting' : ''); },
        cfgCommit: 'the commit point is {0} behind the newest write',
        cfgOnPrim: 'computed on the primary only',
        cfgOnPrimDb: 'see it on the primary',
        migr: function (n, bad, last, part) { return (part ? 'last ' + part + ': ' : '') + (n ? n + ' migration' + (n === 1 ? '' : 's') : 'no migrations') + (bad ? ', ' + bad + ' failed: ' + last : ''); },
        migrCut: 'only the latest {0} changelog entries were read',
        cfgMeta: function (ch, chs, co, cl, clMax) { return 'chunks ' + ch + ' (' + chs + '); collections ' + co + '; changelog ' + cl + (clMax ? ' / ' + clMax : ''); },
        locks: function (n, held, gone) { return n ? n + ' held, longest ' + held + (gone.length ? '; no recent ping: ' + gone.join(', ') : '') : 'none held'; },
        noLocks: 'from 7.0 DDL locks are not in config.locks',
        noUserColl: 'a config server has no user collections',
        noLocalOps: '$currentOp on a 3.6 mongos has no localOps',
        noTxnMs: 'transactions through mongos start in 4.2',
        colon: ': ', semi: '; ', paren: function (x) { return x ? ' (' + x + ')' : ''; },
        quick: '(quick: true, indexes, TTL and reusable disk space not checked)',
        th: {
          units: { s: 's', h: 'h', n: '', '%': '%', GB: 'GB' },
          desc: { oplog: 'Oplog window (lower is worse)', longOps: 'how long an operation has run', txns: 'how long a transaction has been open',
            ttlOverdue: 'how long TTL deletes are overdue', frag: 'share of reusable space', fragMinGB: 'reusable space must be at least this big',
            cfgLag: 'on a mongos: how long since it last heard from the config servers (lastSeenConfigServerOpTime against the local clock); on the config server primary: how far the commit point is behind the newest write',
            distLock: 'how long a distributed lock has been held (config.locks, 3.6-6.0)',
            cacheUsed: "cache used. MongoTab's own line (the pressure guard uses the same CRIT), set to match WiredTiger's default eviction_trigger of 95%; the configured value is not read, see mt.engine()",
            cacheDirty: "dirty cache. MongoTab's own line (the pressure guard uses the same CRIT), set to match WiredTiger's default eviction_dirty_trigger of 20%; the configured value is not read, see mt.engine()" },
          head: 'Thresholds (WARN / CRIT; keys with one number only WARN):',
          was: ' (default {0})',
          notObj: '{0} must be an object, e.g. {lag: [30, 300], oplog: [48, 6]}',
          unknown: 'no threshold named {0}; valid keys: {1|, }',
          pair: '{0} takes [WARN, CRIT], e.g. [{1|, }]',
          one: '{0} has only a WARN level; give one number, e.g. {1|, }',
          num: '{0} takes numbers >= 0',
          pct: '{0} is a percentage and cannot exceed 100',
          order: function (k, low) { return k + (low ? ': lower is worse, so WARN must be >= CRIT' : ': WARN cannot exceed CRIT'); },
          custom: 'Changed thresholds: {0|, }'
        }
      },
      noBuild: 'no index builds in progress',
      buildWaiting: 'waiting',
      noDup: 'no redundant indexes',
      needExplain: "mt.explain() needs a cursor or an explain result, e.g. mt.explain(db.orders.find({status: 'PAID'})); for queries from a slow log use mt.explainLog(...)",
      useExplainLog: 'mt.explain() takes only a cursor or an explain result; for row numbers, log lines and commands from a slow log use mt.explainLog(...), or mt.logQuery(...) to turn them into a query',
      needLog: "mt.explainLog() / mt.logQuery() need something from a slow log: a row number from mt.slow() / mt.log(), a whole log line, a command (from its {), a profile document, or a command object such as {find: 'orders', filter: {...}}",
      noRow: 'there is no row {0}: row numbers refer to the last mt.slow() or mt.log()',
      recLine: '// slow log: {0|, }',
      writeWarn: '// Note: this is a write; running it changes data',
      writeExplain: '// Note: the original statement is a write and running it changes data. Below is an explain that only shows the plan and runs nothing; the original is commented out at the end, and {raw: true} prints it runnable',
      slMore: 'only the first {0} are listed and there are more: {limit: 0} lists them all, {count: true} counts them',
      exDropped: 'removed for explain: {0|, }; session, transaction, read / write concern and shard routing fields do not change which index is chosen, though read concern and transactions can change which data is seen',
      opNotFull: 'the oplog is not full yet ({0} used): the window runs from the oldest entry to now and keeps growing; at the average write rate so far it would cover about {1} once full (an estimate that breaks when the write rate changes)',
      opShort: 'the oplog is not full yet ({0} used): the window runs from the oldest entry to now and keeps growing; under an hour is too short to estimate how much a full oplog would cover',
      ot: {
        title: 'oplog truncation',
        behind: ' ({0} behind the newest entry)',
        none: 'none yet',
        on: 'on', off: 'off',
        trunc: '{0} times, {1} in all (since startup, up {2})',
        noTrunc: '(this build has no oplogTruncation in serverStatus)',
        fs: '{0} / {1} used ({2})',
        fsOplog: '; the oplog takes {0} on disk ({1})',
        sizeDefault: '(not set: the default is 5% of free disk space, 990 MB to 50 GB)',
        resized: ' (the limit is now {0}: changed with replSetResizeOplog)',
        noPriv: '(could not read: no privilege for {0})',
        failed: '(could not read: {0} failed: {1})',
        over: 'the oplog is {0} times its configured limit',
        heldCommit: 'the commit point is {0} behind the newest entry: from 4.0 the oplog keeps every entry after the commit point; see majorityLagSecs in mt.repl(), and mt.rsconf() for whether enough voting, data-bearing members are up for a majority',
        heldCkpt: 'the stable checkpoint is {0} behind the newest entry: from 4.0 the oplog keeps every entry after it; the commit point is recent, so look for checkpoint errors in the mongod log',
        heldRet: 'oplogMinRetentionHours is {0}: entries younger than {0} hours are kept, so the oplog grows past its limit',
        noCause: 'none of the reasons that hold back truncation on official builds applies: the commit point and the stable checkpoint are recent, and oplogMinRetentionHours is not set',
        noTruncSec: 'this build has no oplogTruncation in serverStatus (every official 3.6 to 8.0 build has it), so its truncation may have been changed',
        checkLog: 'truncation only runs once another truncation point (1/100 to 1/10 of the limit) has been written, so after a burst of writes and nothing since, the oplog stays over for a while; if it stays that way, look for oplog truncation errors in the mongod log',
        unknown: 'could not read {0|, }, so what holds back truncation cannot be told',
        willGrow: 'the {0} is {1} behind the newest entry: the oplog keeps every entry after it, and with writes going on it will grow past its configured limit',
        cpName: 'commit point', ckName: 'stable checkpoint',
        other: 'the parameters in otherParams are not in the official 3.6 to 8.0 parameter list and may change how the oplog is capped: fill is measured against maxSize, which may not be the real limit'
      },
      walkNoGuard: 'the open file guard is off ({0}); with many collections, keep an eye on mongod\'s open files',
      ngNoMax: 'hostInfo has no maxOpenFiles, which only Linux reports',
      ngNoFiles: 'serverStatus has no WiredTiger open file count: this is a mongos, or the storage engine is not WiredTiger',
      rowNoCmd: 'row {0} has no command that can be explained (or the log line was truncated for being too long; try mt.slow())',
      notJson: "cannot parse this text: the commands shown in mt.slow() / mt.log() tables drop the quotes and cannot be pasted back; use the row number, or pass a whole log line (a 4.4+ JSON line or an older text line) or a command document",
      cantExplain: 'a {0} command cannot be explained; find, aggregate, count, distinct, update, delete and findAndModify can',
      exWrite: 'the command has {0} (it writes data): not explained and not sent to the server. On 4.0 executionStats really writes (measured), so this holds for every verbosity, with or without ignorePressure',
      exDeep: 'the command is nested too deeply to confirm it has no $out / $merge: not explained and not sent to the server',
      exCut: 'this command was truncated in the log (too long), so what was parsed is not the original command: not explained and not sent to the server',
      exNoCmd: "cannot tell this cursor's command, so it can neither be confirmed read-only nor given a maxTimeMS: not explained. Pass the command to mt.explainLog() instead, e.g. mt.explainLog({find: 'orders', filter: {status: 'PAID'}, $db: 'shop'}), or pass an explain result",
      exPartial: 'PARTIAL: execution stopped part way ({0}); the numbers above cover only the part before it stopped and say nothing about query efficiency; try again with a larger maxTimeMS',
      recTitle: 'Recorded in the slow log (what actually ran):',
      planChanged: 'Note: the slow log used {0}, the current plan is {1} (indexes, data distribution or the plan cache may have changed)',
      exNote: { fullScan: 'full scan', memSort: 'in-memory sort', spilled: 'spilled to disk', postFilter: 'filtered after fetch', multikey: 'multikey' },
      exNotes: 'Note: {0|; }',
      cmdDesc: {
        ps: "Running operations; secs = minimum seconds, ns = db or collection, all = include idle, sort: 'desc' longest running first (default) / 'asc' / 'opid'",
        slow: "Slow operations from system.profile; current db unless you pass 'db'; ms = minimum milliseconds, ns = collection, sort: 'desc' newest first (default) / 'asc' / 'ms' slowest first",
        top: 'Read/write time per collection, busiest first; interval = seconds to sample, 0 = totals since startup; ns = db or collection',
        locks: 'Who is waiting for a lock and who holds it; all = every lock that is held',
        waits: 'Every kind of wait in one table: locks, read / write tickets, flow control, write conflicts, application threads evicting / waiting for cache / reading and writing disk, WiredTiger internal locks; rows are measured differently and are not added up',
        conflicts: 'Write conflicts: per second for the server, running operations that hit them, recent ones grouped by collection, operation and query shape; quick = the first two only',
        cmdstats: 'Commands per second, failures and share by command; groupBy: \'category\' sums by category',
        hot: 'Hot spots: writes per second per collection, write operations changing the same document or using the same query shape right now; history also reads the oplog for the documents written most recently',
        bigops: 'Reads and writes that move a lot of data: reads in the profiler or slow log that returned or read from disk a lot, summed by query shape; history adds large writes in the oplog (4.4+)',
        digest: "Slow operation digest: recent profiler / slow log records summed by collection, operation and query shape: count, time (total, average, p95), examined and returned; sort: 'totalMs' (default) / 'count' / 'avgMs' ...",
        txns: "Open transactions: how long open, how long idle, when they get aborted; secs = minimum seconds, sort: 'desc' / 'asc'",
        frag: 'Disk space each collection can reuse after deletes, most first; current db by default',
        cache: 'WiredTiger cache used by each collection, most first; all databases by default',
        ttl: 'TTL indexes: expiry, and the TTL thread; detail = also the oldest document of each index and how far past expiry; interval = deletes per second for the instance; all databases by default',
        unusedIdx: 'Indexes never used (ops = 0), largest first; all user databases by default',
        dupIdx: 'Redundant indexes whose key is a prefix of another index, e.g. {a: 1} covered by {a: 1, b: 1}; all user databases by default',
        builds: 'Index builds in progress: collection, index, phase, progress and how long they have run',
        profile: "Profiler settings: each database's level and filter, how much system.profile holds and how far back; slowms and sampleRate are instance-wide; all databases by default, or pass 'db'",
        shards: "Sharded cluster (on a mongos): balancer, each shard's draining state, zones, chunks, data size and the databases it is primary for, each sharded collection's key and chunk distribution; pass 'db' for one database's collections",
        rsconf: 'Replica set configuration (rs.conf()): each member\'s priority, votes, hidden, delay, tags and current state, election settings, default read/write concern, and how many failures elections / majority writes / data copies tolerate; failures, unavailable, remove and domain simulate members or a site going down, or members removed',
        elections: 'Elections: who became primary when, why, and how soon writes were possible, plus elections by cause since startup; history: true for the primary changes in the oplog',
        qstats: 'Query efficiency: keys and documents examined, documents returned, examined per returned, collection scans, in-memory sorts, write conflicts, plan cache hits; interval = seconds to sample, 0 = totals since startup',
        engine: 'Storage engine (WiredTiger): cache usage, dirty data, eviction, checkpoints, read/write tickets, journal and disk I/O; interval = seconds to sample, 0 = totals since startup',
        vars: "Runtime parameters (getParameter): name, current value, whether it can be changed at runtime (4.2+); filter with text, a wildcard or a regex, e.g. mt.vars('ttl'); {group: 'timeouts'} lists the curated timeouts with defaults and meanings",
        host: 'Machine and process: CPU, memory, OS, open files limit, mongod version and build, storage engine, startup options; all lists every startup option',
        latency: 'Average latency (ms) of reads / writes / commands, server-wide and per collection; interval = seconds to sample, 0 = since startup; quick = server-wide only; all user databases by default',
        desc: 'Field structure of a collection: samples documents and lists each field with its types, presence and an example (for arrays, the longest length seen), plus options, validator and indexes; sample = documents to sample',
        bigdocs: 'Large documents in a collection: samples document sizes (distribution, p50, p95, largest) and the largest _ids; sample = documents to sample, minKB = list only those this large or more',
        planCache: 'Plan cache of a collection: the cached plan per query shape, whether it is active, works; hash filters by queryHash / planCacheKey',
        explain: 'Query plan as a table: index, rows scanned and returned, and time per stage; flags full scans and in-memory sorts; plan only by default, nothing runs; analyze: true runs it for rows scanned and time',
        explainLog: 'Explain a query from a slow log: first what the log recorded about the real run, then the current plan, noting if the plan changed; n is a row of mt.slow() / mt.log(), or pass a whole log line or a command',
        logQuery: 'Turn a query from a slow log into a mongosh statement you can run (nothing runs), keeping the types',
        log: "Recent log lines (getLog); n = lines, grep = text or regex, sev: 'W' = warnings and worse, startup = startup warnings",
        repl: 'Replica set members, replication lag (seconds), sync source, oplog margin against the actual sync source; from interval 5, whether lag grows or shrinks',
        dbs: 'Disk space used by each database',
        colls: 'Documents, data and index size per collection, largest first; current db by default; {file} finds the collection of a data file',
        idx: 'Index keys, size, usage count, options and data files',
        conns: "Where connections come from: connections, running operations and how many of them are reads / writes / long, by client IP (default), appName or driver; groupBy: 'app' / 'driver'",
        users: 'Users and custom roles: each user\'s database, roles and login mechanisms, each custom role\'s privileges and how many users have it directly; notes authentication being off, overly powerful users, SHA-1 only and users without roles; optional \'db\'',
        balancer: 'Balancer and recent chunk migrations: collection, from / to, range, documents, duration and result of each, migrations in progress, balancer rounds; hours = how far back (24 by default), n = max rows, ns = db or collection; needs a mongos',
        pool: 'Outgoing connection pools (mongos to shards, between members) per target host; all = per pool too; interval = created, checked out and slow waits per second',
        flow: 'Flow control: on or off, throttling or not, majority lag, wait time (per second), times throttled; how far each member is behind; operations held up and how many times they waited',
        concern: 'Read and write concern at each level: server defaults (and where they come from), write concern modes, this connection, how often each level is used (write concerns need a startup option), running operations that set one',
        initialSync: 'Initial sync progress: sync source, phase, data copied, time left (4.2+), oplog start / end and buffer, ops applied, failures and retries; per database and the collections being copied; all = every collection; on the syncing member also disk usage, and with interval how long the disk lasts and whether it progresses',
        cursors: 'Open cursors: totals, noTimeout, timed out; each idle cursor with its collection, idle time, documents returned and the query that opened it (4.2+); options secs, ns',
        mem: 'Where memory goes: resident memory split into the WiredTiger cache, other allocations, free memory tcmalloc keeps and memory outside tcmalloc; notes memory running out, an oversized cache, much dirty data and free memory not returned to the OS',
        oplog: 'Oplog size and how much time it covers',
        status: 'Version, role, ops/s, connections, cache and other key metrics',
        check: 'Health check: replication, oplog, cache, connections, long operations and transactions, TTL, redundant / unused indexes and more, each with OK / WARN / CRIT / UNKNOWN and advice; quick skips per-collection checks, issues shows only problems'
      },
      cnBadGroup: "groupBy can be 'client' (default, by client IP), 'app' (appName) or 'driver' (driver name and version), not {0}",
      cnNone: { client: '', app: '(no appName)', driver: '(no clientMetadata)' },
      cnScope: 'incoming connections of this mongos ($currentOp with localOps)',
      cnEnumBad: 'enumLimit must be a positive integer (10000 by default), not {0}; to go past it, use {all: true}',
      cnSkipLimit: '{0} current connections ≥ {1} (enumLimit), so the connections were not enumerated and no client distribution is listed: $currentOp makes one record per connection; add {all: true} to list them anyway',
      cnHeadOnly: 'the header only; connections not enumerated',
      opTmo: '$currentOp did not return within {0} ms (maxTimeMS): the server may be busy. It was not retried with the currentOp command, which would enumerate everything again at about the same cost (worse under load); raise maxTimeMS, or see the overall picture with mt.status() and mt.engine()',
      opPartial: '$currentOp returned only the first {0} entries ({1}): the results below may be incomplete, and what is not listed may still exist',
      opWhy: { budget: 'budgetMs {0} ms used up', max: 'maxEntries {0} reached; raise it (0 = no limit)', getMore: 'reading more results failed: {0}' },
      cnPartial: { max: 'reading the $currentOp results reached maxEntries ({0}), so only the first {1} records were counted; the cursor was closed', budget: 'reading the $currentOp results used up budgetMs ({0} ms), so only the first {1} records were counted; the cursor was closed', getMore: 'reading more $currentOp results failed ({0}), so only the first {1} records were counted' },
      cnNoLocal: '$currentOp on a 3.6 mongos does not support localOps, so the clients connected to this mongos cannot be seen and no client distribution is listed; the connections seen on the shards are the ones mongos itself opened and are not used instead. To see the clients, upgrade to 4.0 or later, or look from the application side',
      cnLim: { set: '{0} (maxIncomingConnections)', capped: '{0} (maxIncomingConnections is {1}, capped by the open-file limit)', fd: '{0} (maxIncomingConnections not set; the open-file limit decides)' },
      cnUnlimited: 'unlimited',
      cnRate: '{0}, burst {1}, queue up to {2}',
      cnPerSec: '{0} per second',
      cnSecs: '{0} s',
      cnNoRate: 'no rate limit',
      cnHigh: 'connections are {0} used (≥ {1}): once at the limit new connections are refused (rejected goes up). The table below shows which clients hold the most; how many connections each application opens is its driver\'s maxPoolSize × its instances, which the server cannot see',
      cnFd: 'with maxIncomingConnections not set, the limit comes from the mongod process\'s open-file limit (ulimit -n), converted differently by version (with an open-file limit of 20480, measured 16384 on 3.6, 4.4, 5.0 and 8.0.4, 8192 on 7.0.48); raise ulimit -n first to raise it',
      cnRejected: '{0} connections have been refused at the limit since startup',
      cnLong: 'active / reads / writes / long count only operations running right now ($currentOp itself and driver heartbeat long-polls excluded); long means running {0} s or more (longSecs); operations that are neither reads nor writes (index builds, monitoring commands, ...) count as neither',
      costLegend: 'cost is the cost level (static, from what the command runs): L0 client-side only; L1 light server-level status commands; L2 bounded diagnostic reads; L3 heavier, with limits (walking collections, oplog history, document sampling); L4 may scan widely. In parentheses: the level with that option. mt.help(\'name\') says what each command reads; L3 and L4 paths fall back or do not run when the server is under pressure (the pressure guard), and {ignorePressure: true} runs them anyway',
      pgAct: {
        skip: 'with anything CRIT, the per-collection checks are skipped; {ignorePressure: true} runs them anyway',
        quick: 'with anything CRIT, it switches to {quick: true}, the server only; {ignorePressure: true} still goes collection by collection',
        oplog: 'with {history: true} and anything CRIT, the oplog is not read, only the current state; {ignorePressure: true} reads it anyway',
        scan: 'with {history: true} and anything CRIT, the oplog is not scanned; {ignorePressure: true} scans it anyway',
        plan: 'with {analyze: true} and anything CRIT, only the plan is taken and the query is not run; {ignorePressure: true} runs it anyway',
        stop: 'with anything CRIT, it does not run; {ignorePressure: true} runs it anyway',
        stopAll: 'without a database, it does not run when anything is CRIT (mongos has no cache or ticket figures); {ignorePressure: true} runs it anyway',
        enum: 'with anything CRIT, only the header is shown and connections are not enumerated (with or without {all: true}); {ignorePressure: true} enumerates anyway'
      },
      costLv: { L0: 'client-side only', L1: 'light server-level status', L2: 'bounded diagnostic reads', L3: 'heavier, with limits', L4: 'may scan widely' },
      topoCell: { all: 'all', mongod: 'mongod', rs: 'replica set', mongos: 'mongos' },
      topoLegend: 'runsOn is where the command can run: all = a standalone, a replica set member or a mongos; mongod = a standalone or a replica set member, not through mongos (in a sharded cluster, connect to a member of each shard); replica set = replica set members only; mongos = mongos only. Marked *: on a mongos it sees only that mongos process itself',
      topoHelp: { all: 'all: a standalone, a replica set member or a mongos', mongod: 'mongod: a standalone or a replica set member; not through mongos (in a sharded cluster, connect to a member of each shard)', rs: 'replica set: replica set members only; it does not run on a standalone or a mongos (in a sharded cluster, connect to a member of each shard)', mongos: 'mongos: a mongos (sharded cluster) only' },
      topoLocal: 'on a mongos it sees only that mongos process itself, not the shards',
      topoNote: { hot: 'on a mongos there are no per-collection write rates; {history: true} reads the oplog, so that part does not run on a standalone or a mongos', bigops: '{history: true} reads the oplog, so that part does not run on a standalone', check: 'on a standalone the replication checks are SKIP' },
      cmdsNote: 'All accept t() options such as {cols: ...} or {vertical: true}; mt.config({showCmd: false}) hides the native command',
      cmdsMore: "mt.help('ps') shows the detailed usage, options and output columns of one command",
      groups: { run: 'Server activity', query: 'Slow queries and plans', store: 'Storage and indexes', repl: 'Replication' },
      hd: { usage: 'Usage:', opts: 'Options:', topo: 'Runs on:', cost: 'Cost:', costDefault: 'default', pressure: 'under pressure', out: 'Output:', notes: 'Notes:', see: 'See also:', common: 'All take t() options (cols, exclude, limit, vertical, table, tz...); mt.config({showCmd: false}) hides the native command' },
      noHelp: 'No command named {0}. Available: {1|, }',
      loaded: 'MongoTab {0} loaded: t(x) table / g(x) vertical / mt.help()   time zone {1}',
      skipped: function (names) {
        return '  Note: ' + names.join(', ') + ' already defined, left untouched; use mongotab.table / mongotab.vertical / mongotab.help()';
      },
      help: function (v) {
        return [
          '  Tables and vertical output:',
          helpRow('t(x)', 'Table; switches to vertical when too wide. x: cursor, array or a single document'),
          helpRow('g(x)', 'Vertical (like MySQL \\G); same arguments as t()'),
          helpRow('mt.csv(x, ...)', 'Print CSV (paste into Excel); same arguments as t()'),
          '',
          '  Columns:',
          helpRow("t(x, 'a,b,c')", "Only these columns, in this order; an array ['a', 'b'] works too"),
          helpRow("t(x, 'customer')", 'Means customer plus all of customer.*'),
          helpRow("t(x, '*.name,item?')", 'Wildcards: * any characters, ? one character'),
          helpRow("t(x, {exclude: 'big,raw.*'})", 'Exclude columns; works together with cols'),
          helpRow("t(rs.status(), 'set,members.name')", 'Columns of sub-tables in a single document'),
          '',
          '  Options (pass them per call, or change the session defaults with mt.config(); current values in parentheses):',
          helpRow('cols / exclude', 'Pick / exclude columns'),
          helpRow('limit (' + v.limit + ')', 'Max rows for cursors and arrays; 0 = no limit'),
          helpRow('table (false)', 'Always a table, never switch to vertical'),
          helpRow('vertical (false)', 'Always vertical; g() is vertical: true'),
          helpRow("tz ('" + v.tz + "')", "Time zone: 'UTC', 'local', '+08:00', 'Asia/Shanghai'"),
          helpRow('maxCol (' + v.maxCol + ')', 'Max width of a table cell; 0 = never cut'),
          helpRow('width (' + (v.width || 'auto') + ')', 'Terminal width; wider tables switch to vertical'),
          helpRow('depth (' + (v.depth == null ? 'all' : v.depth) + ')', 'How many levels of nested documents to expand'),
          helpRow('color (' + (v.color == null ? 'auto' : v.color) + ')', 'true / false: bold headers, dimmed (missing) and so on'),
          helpRow("nullText ('" + v.nullText + "')", 'What a null value shows as'),
          helpRow("missingText ('" + v.missingText + "')", 'What a missing field shows as'),
          helpRow("lang ('" + v.lang + "')", "Language of messages and help: 'en' / 'zh'"),
          helpRow('showCmd (' + v.showCmd + ')', 'DBA commands print the native command first'),
          helpRow('maxTimeMS (' + v.maxTimeMS + ')', 'time limit for each command that needs a read ticket (listing databases, collections and indexes, oplog reads, per-collection stats, sampling...) and currentOp; 0 = none'),
          helpRow('maxColls (' + v.maxColls + ')', 'how many collections the per-collection commands (mt.cache(), mt.unusedIdx()...) look at; 0 = all'),
          helpRow('budgetMs (' + v.budgetMs + ')', 'how long the per-collection commands may take, in ms, counted from when they start listing collections (the listing counts too); 0 = no limit; also covers reading $currentOp results in mt.conns() (a soft budget, checked between batches)'),
          helpRow('enumLimit (' + v.enumLimit + ')', 'at this many current connections mt.conns() does not enumerate them; {all: true} does anyway; a positive integer'),
          '',
          '  Session settings:',
          helpRow('mt.config()', 'Show the current settings'),
          helpRow("mt.config({tz: '+08:00', limit: 100})", 'Change them for this session; load() again resets them'),
          helpRow('MONGOTAB_TZ / MONGOTAB_LANG', 'Environment variables read at load time, e.g. MONGOTAB_TZ=+08:00'),
          '',
          '  DBA commands:',
          helpRow('mt.cmds()', 'All commands by category, with the matching MySQL command and a description'),
          helpRow("mt.help('ps')", 'Detailed usage, options and output columns of one command; mt.cmds("ps") works too'),
          '',
          '  Examples:'
        ].concat(HELP_EXAMPLES, ['', '  Conventions: ' + (v.nullText || 'blank') + ' = value is null; blank = empty string ""; ' +
          (v.missingText || 'blank') + ' = the document has no such field (omitted in vertical output). Same in CSV',
          '  Control characters (ESC, BEL... in field names too) are shown as \\xNN and never reach the terminal; in CSV, strings a spreadsheet could take as a formula get a leading \'']);
      }
    }
  };
  // 提示信息里带 {0}、{1} 的字符串，加载时变成函数，用法不变：m.noColl(ns)。{1|、} 表示数组用“、”连起来。
  // 少写函数是为了 mongosh 加载快：它要改写每个函数，开销随函数个数的平方增长（680 个函数要 5 秒左右）
  function tplFn(s) {
    return function () {
      var a = arguments;
      return s.replace(/\{(\d)(?:\|([^}]*))?\}/g, function (_, i, sep) {
        var v = a[i];
        v = sep != null && Array.isArray(v) ? v.join(sep) : v;
        return typeof v === 'string' ? escCtl(v, '\t\n') : v;   // 参数可能来自数据（库名、集合名、服务端的错误信息）：控制字符写成转义，换行和 TAB 留着
      });
    };
  }
  function compileMsg(o) {
    for (var ks = Object.keys(o), i = 0; i < ks.length; i++) {
      var k = ks[i];
      var v = o[k];
      if (typeof v === 'string' && /\{\d[}|]/.test(v)) o[k] = tplFn(v);
      else if (v && typeof v === 'object' && !Array.isArray(v)) compileMsg(v);
    }
  }
  compileMsg(MSG);
  function L(lang) { return MSG[normLang(lang)]; }
  function missingText(o) { return o.missingText != null ? String(o.missingText) : L(o.lang).missing; }

  var envTz = getEnv('MONGOTAB_TZ');
  var envTzError = null;
  if (envTz) cfg.tz = envTz;
  try { cfg._tz = parseTz(cfg.tz, cfg.lang); } catch (e) {
    envTzError = e.message;          // MONGOTAB_TZ 写错不影响加载，回退 UTC
    cfg.tz = 'UTC';
    cfg._tz = parseTz('UTC', cfg.lang);
  }

  // ───────────────────────── 类型判断 ─────────────────────────
  var toStr = Object.prototype.toString;
  function isDate(v) { return toStr.call(v) === '[object Date]'; }
  function isRegExp(v) { return toStr.call(v) === '[object RegExp]'; }
  function isBytes(v) { return typeof Uint8Array !== 'undefined' && v instanceof Uint8Array; }
  // 老 mongo shell 的 BSON 值没有 _bsontype，按内部类型标签认，统一成 mongosh 的名字
  var LEGACY_TYPES = {
    NumberLong: 'Long', NumberInt: 'Int32', NumberDecimal: 'Decimal128', ObjectId: 'ObjectId',
    BinData: 'Binary', Timestamp: 'Timestamp', MinKey: 'MinKey', MaxKey: 'MaxKey',
    DBRef: 'DBRef', DBPointer: 'DBPointer', Code: 'Code'
  };
  function bsonType(v) {
    if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return null;
    var bt = attempt(getProp, v, '_bsontype');
    if (typeof bt === 'string') return bt;
    var tag = toStr.call(v).slice(8, -1);
    if (Object.prototype.hasOwnProperty.call(LEGACY_TYPES, tag)) return LEGACY_TYPES[tag];
    // 老 shell 4.2 起，库里读出来的 MinKey / MaxKey 就是这两个函数本身
    if (typeof v === 'function') {
      if (typeof MinKey !== 'undefined' && v === MinKey) return 'MinKey';
      if (typeof MaxKey !== 'undefined' && v === MaxKey) return 'MaxKey';
    }
    return null;
  }
  function isLeaf(v) {
    return v === null || v === undefined || typeof v !== 'object' ||
      isDate(v) || isRegExp(v) || isBytes(v) || bsonType(v) !== null;
  }
  function isDoc(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) && !isLeaf(v); }
  function isDocList(v) {
    if (!Array.isArray(v) || v.length === 0) return false;
    for (var i = 0; i < v.length; i++) if (!isDoc(v[i])) return false;
    return true;
  }
  function isCursor(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v) &&
      typeof v.hasNext === 'function' && typeof v.next === 'function';
  }

  // ───────────────────────── 时区与日期 ─────────────────────────
  function parseTz(s, lang) {
    s = String(s == null ? 'UTC' : s).trim();
    if (/^(utc|gmt|z)$/i.test(s)) return { kind: 'offset', min: 0 };
    if (/^local$/i.test(s)) return { kind: 'local' };
    var m = /^([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(s);
    if (m) return { kind: 'offset', min: (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) };
    if (typeof Intl === 'undefined') throw new Error(L(lang).noIntl(s));
    try {
      return {
        kind: 'intl',
        fmt: new Intl.DateTimeFormat('en-US', {
          timeZone: s, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit'
        })
      };
    } catch (e) {
      throw new Error(L(lang).badTz(s));
    }
  }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function p3(n) { return n < 10 ? '00' + n : n < 100 ? '0' + n : String(n); }
  function dateText(d, tz) {
    var ms = d.getTime();
    if (isNaN(ms)) return 'Invalid Date';
    var Y, M, D, h, mi, s;
    if (tz.kind === 'local') {
      Y = d.getFullYear(); M = d.getMonth() + 1; D = d.getDate();
      h = d.getHours(); mi = d.getMinutes(); s = d.getSeconds();
    } else if (tz.kind === 'offset') {
      var x = new Date(ms + tz.min * 60000);
      Y = x.getUTCFullYear(); M = x.getUTCMonth() + 1; D = x.getUTCDate();
      h = x.getUTCHours(); mi = x.getUTCMinutes(); s = x.getUTCSeconds();
    } else {
      var parts = {};
      var arr = tz.fmt.formatToParts(d);
      for (var i = 0; i < arr.length; i++) parts[arr[i].type] = arr[i].value;
      Y = Number(parts.year); M = Number(parts.month); D = Number(parts.day);
      h = Number(parts.hour) % 24; mi = Number(parts.minute); s = Number(parts.second);
    }
    var out = (Y < 1000 ? ('000' + Y).slice(-4) : Y) + '-' + p2(M) + '-' + p2(D) + ' ' + p2(h) + ':' + p2(mi) + ':' + p2(s);
    var frac = ((ms % 1000) + 1000) % 1000;
    return frac ? out + '.' + p3(frac) : out;
  }

  // ───────────────────────── 值 → 文本 ─────────────────────────
  function tsParts(v) {
    var t = attempt(getProp, v, 't');
    var i = attempt(getProp, v, 'i');
    if (typeof t !== 'number') {
      t = safe(function () { return v.getHighBits() >>> 0; });
      i = safe(function () { return v.getLowBits() >>> 0; });
    }
    if (typeof t !== 'number' && typeof v.high === 'number') { t = v.high >>> 0; i = v.low >>> 0; }
    return [t, i];
  }
  function binText(v) {
    var legacy = typeof v.base64 === 'function';          // 老 shell 的 BinData
    var sub = legacy ? v.subtype() : v.sub_type;
    var hex = safe(function () { return legacy ? v.hex() : v.toString('hex'); }, '');
    if ((sub === 4 || sub === 3) && hex.length === 32) {
      return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
    }
    var b64 = safe(function () { return legacy ? v.base64() : v.toString('base64'); }, '');
    var n = hex.length / 2;
    return 'Binary(' + sub + ', ' + (b64.length > 24 ? b64.slice(0, 24) + '...' : b64) + ', ' + n + ' bytes)';
  }
  // 老 shell 的 NumberLong / NumberDecimal / NumberInt 只能从 NumberLong("123") 这样的文本里取数
  function numText(v) {
    var s = String(v.toString());
    var m = /^Number(?:Long|Decimal|Int)\("?(.*?)"?\)$/.exec(s);
    return m ? m[1] : s;
  }
  function bsonText(v, bt, o) {
    switch (bt) {
      case 'ObjectId': case 'ObjectID': return typeof v.str === 'string' ? v.str : v.toHexString();
      case 'Long': case 'Int32': case 'Double': case 'Decimal128': return numText(v);
      case 'Timestamp': {
        var p = tsParts(v);
        return dateText(new Date(p[0] * 1000), o._tz) + ' (' + p[0] + ':' + p[1] + ')';
      }
      case 'Binary': return binText(v);
      case 'MinKey': return 'MinKey';
      case 'MaxKey': return 'MaxKey';
      case 'BSONRegExp': return '/' + v.pattern + '/' + v.options;
      case 'BSONSymbol': return String(v.value);
      case 'Code': return 'Code(' + String(v.code) + ')';
      case 'DBRef': return 'DBRef(' + (v.collection || v.namespace || v.$ref) + ', ' + valText(v.oid !== undefined ? v.oid : v.$id, true, o) + ')';
      default: return safe(function () { return v.toString(); }, '[' + bt + ']');
    }
  }
  function isNumeric(v) {
    if (typeof v === 'number' || typeof v === 'bigint') return true;
    var bt = bsonType(v);
    return bt === 'Long' || bt === 'Int32' || bt === 'Double' || bt === 'Decimal128';
  }
  var NEED_QUOTE = /[,\[\]{}:"']|^\s|\s$|^$/;
  function valText(v, nested, o) {
    if (v === null || v === undefined) return nested ? 'null' : o.nullText;
    switch (typeof v) {
      case 'string': return nested && NEED_QUOTE.test(v) ? JSON.stringify(v) : v;
      case 'number': case 'bigint': case 'boolean': return String(v);
    }
    if (isDate(v)) return dateText(v, o._tz);
    if (isRegExp(v)) return String(v);
    var bt = bsonType(v);
    if (bt) return bsonText(v, bt, o);
    if (typeof v === 'function') return '[Function]';
    if (isBytes(v)) return 'Bytes(' + v.length + ')';
    var parts = [], i;
    if (Array.isArray(v)) {
      for (i = 0; i < v.length; i++) parts.push(valText(v[i], true, o));
      return '[' + parts.join(', ') + ']';
    }
    var ks = Object.keys(v);
    for (i = 0; i < ks.length; i++) parts.push(ks[i] + ': ' + valText(v[ks[i]], true, o));
    return '{' + parts.join(', ') + '}';
  }
  // 控制字符写成可见的转义（ESC、BEL、OSC 这些不会被终端执行）。keep：原样留下的几个，如 CSV 的 '\t\r\n'。
  // 转出来的 \xNN、\n 在 JS 字符串和正则里也是同一个字符，所以套在可复制的命令上不改变它的意思
  function escCtl(s, keep) {
    return String(s).replace(/\r\n|[\x00-\x1f\x7f]/g, function (c) {
      if (keep && keep.indexOf(c) >= 0) return c;
      if (c === '\n' || c === '\r\n') return '\\n';
      if (c === '\t') return '\\t';
      if (c === '\r') return '\\r';
      return '\\x' + ('0' + c.charCodeAt(0).toString(16)).slice(-2);
    });
  }
  function cellText(v, o) { return escCtl(valText(v, false, o)); }

  // ───────────────────────── 显示宽度（中文占 2 列） ─────────────────────────
  function charW(cp) {
    if (cp < 0x300) return 1;
    if (cp <= 0x36f || cp === 0x200b || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
    if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
        (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1f64f) ||
        (cp >= 0x1f900 && cp <= 0x1f9ff) || (cp >= 0x20000 && cp <= 0x3fffd)) return 2;
    return 1;
  }
  var ASCII = /^[\x20-\x7e]*$/;
  function dw(s) {
    if (ASCII.test(s)) return s.length;
    var w = 0;
    for (var ch of s) w += charW(ch.codePointAt(0));
    return w;
  }
  function clip(s, max) {
    if (!max || dw(s) <= max) return s;
    var out = '', w = 0, lim = Math.max(1, max - 3);
    for (var ch of s) {
      var c = charW(ch.codePointAt(0));
      if (w + c > lim) break;
      out += ch; w += c;
    }
    return out + '...';
  }
  function padR(s, w) { var n = w - dw(s); return n > 0 ? s + ' '.repeat(n) : s; }
  function padL(s, w) { var n = w - dw(s); return n > 0 ? ' '.repeat(n) + s : s; }

  // ───────────────────────── 颜色 ─────────────────────────
  function colorOn(o) {
    if (o.color !== null && o.color !== undefined) return !!o.color;
    return !!safe(function () { return process.stdout.isTTY; }, false);
  }
  function paint(o, code, s) { return o._color ? '\x1b[' + code + 'm' + s + '\x1b[0m' : s; }
  var BOLD = '1', DIM = '2', YELLOW = '33', CYAN = '36';

  function termWidth(o) {
    if (o.width) return o.width;
    var c = safe(function () { return process.stdout.columns; });
    if (c > 0) return c;
    c = Number(getEnv('COLUMNS'));
    return c > 0 ? c : 160;
  }

  // ───────────────────────── 字符串键的 Map ─────────────────────────
  // 老 mongo shell 用自己的 Map 工具类覆盖了内置 Map（方法是 put，没有 set），
  // 所以这里用一个按插入顺序保存、只认字符串键的小实现，两种 shell 通用。
  function StrMap() { this._keys = []; this._vals = Object.create(null); }
  StrMap.prototype.has = function (k) { return k in this._vals; };
  StrMap.prototype.get = function (k) { return this._vals[k]; };
  StrMap.prototype.set = function (k, v) {
    if (!(k in this._vals)) this._keys.push(k);
    this._vals[k] = v;
    return this;
  };
  StrMap.prototype.keys = function () { return this._keys.slice(); };

  // ───────────────────────── 展开 / 选列 ─────────────────────────
  // 嵌套文档展开成 a.b.c；subs 不为空时，把“文档数组”单独收集起来做子表
  function flatten(doc, o, subs) {
    var out = new StrMap();
    (function walk(obj, prefix, depth) {
      var ks = Object.keys(obj);
      for (var i = 0; i < ks.length; i++) {
        var key = prefix + ks[i], v = obj[ks[i]];
        if (isDoc(v) && Object.keys(v).length && (o.depth == null || depth < o.depth)) walk(v, key + '.', depth + 1);
        else if (subs && isDocList(v)) subs.push([key, v]);
        else out.set(key, v);
      }
    })(doc, '', 0);
    return out;
  }
  function splitList(s) {
    if (s == null) return null;
    if (Array.isArray(s)) return s.map(String);
    return String(s).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }
  var reCache = new StrMap();
  function matchCol(col, pat) {
    if (col === pat || col.indexOf(pat + '.') === 0) return true;
    if (pat.indexOf('*') < 0 && pat.indexOf('?') < 0) return false;
    var re = reCache.get(pat);
    if (!re) {
      re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      reCache.set(pat, re);
    }
    return re.test(col);
  }
  function selectCols(cols, inc, exc) {
    if (inc && inc.length) {
      var out = [], seen = new StrMap();
      for (var i = 0; i < inc.length; i++) {
        for (var j = 0; j < cols.length; j++) {
          if (!seen.has(cols[j]) && matchCol(cols[j], inc[i])) { seen.set(cols[j], true); out.push(cols[j]); }
        }
      }
      cols = out;
    }
    if (exc && exc.length) {
      for (var n = 0, keep = []; n < cols.length; n++) if (!matchAny(cols[n], exc)) keep.push(cols[n]);
      cols = keep;
    }
    return cols;
  }
  // 子表 key 的选列：-c members.name → 子表里的 name
  function subPatterns(key, pats) {
    if (!pats || !pats.length) return { all: true, pats: null };
    if (matchAny(key, pats)) return { all: true, pats: null };
    return { all: false, pats: childPats(key, pats) };
  }

  // ───────────────────────── 渲染 ─────────────────────────
  function tableLines(flats, cols, o) {
    var head = cols.map(function (c) { return clip(escCtl(c), o.maxCol); });   // 字段名也可能带控制字符
    var widths = head.map(dw);
    var numeric = fill(cols.length, true);
    var hasNum = fill(cols.length, false);
    var body = flats.map(function (f) {
      return cols.map(function (c, j) {
        if (!f.has(c)) {                     // 字段不存在：显示 (无字段)，变暗
          var m = clip(missingText(o), o.maxCol);
          if (dw(m) > widths[j]) widths[j] = dw(m);
          return { s: m, dim: true };
        }
        var v = f.get(c);
        if (v !== null && v !== undefined) { if (isNumeric(v)) hasNum[j] = true; else numeric[j] = false; }
        var s = clip(cellText(v, o), o.maxCol);
        if (dw(s) > widths[j]) widths[j] = dw(s);
        return { s: s, dim: v === null || v === undefined };
      });
    });
    numeric = numeric.map(function (n, j) { return (n && hasNum[j]) || (o._right ? o._right.indexOf(cols[j]) >= 0 : false); });
    var sep = '+' + widths.map(function (w) { return '-'.repeat(w + 2); }).join('+') + '+';
    var lines = [sep, '| ' + head.map(function (h, j) { return paint(o, BOLD, padR(h, widths[j])); }).join(' | ') + ' |', sep];
    for (var i = 0; i < body.length; i++) {
      var row = body[i];
      lines.push('| ' + row.map(function (cell, j) {
        var p = numeric[j] ? padL(cell.s, widths[j]) : padR(cell.s, widths[j]);
        return cell.dim ? paint(o, DIM, p) : p;
      }).join(' | ') + ' |');
    }
    lines.push(sep);
    return { lines: lines, width: sep.length };
  }
  function kvLines(map, keys, o, out) {
    var kw = 0;
    for (var i = 0; i < keys.length; i++) { var k = escCtl(keys[i]); kw = Math.max(kw, dw(k)); }
    kw = Math.min(kw, 32);   // 个别超长 key 不拖累整列对齐
    for (var j = 0; j < keys.length; j++) {
      var k2 = keys[j];
      var v = map.get(k2), s = cellText(v, o);
      if (v === null || v === undefined) s = paint(o, DIM, s);
      out.push(paint(o, BOLD, padL(escCtl(k2), kw)) + ': ' + s);
    }
  }
  // 提示里写用户能直接再敲一遍的函数名：g() 调的就提示 g(...)；短名被占用时提示 mongotab.xxx
  function callName(o) {
    var fn = o._fn === 'vertical' ? 'vertical' : 'table';
    var short = fn === 'vertical' ? 'g' : 't';
    return skipped.indexOf(short) < 0 ? short : 'mongotab.' + fn;
  }
  function footer(n, total, more, o, out) {
    var msg = n === 0 ? 'Empty set' : n + (n === 1 ? ' row' : ' rows') + ' in set';
    if (more) msg += paint(o, DIM, '  ' + L(o.lang).more(n, Math.max(n * 4, 200), callName(o)));
    else if (total > n) msg += paint(o, DIM, '  ' + L(o.lang).partial(n, total));
    out.push(msg);
  }
  function renderRows(rows, o, out, more, total) {
    var flats = [], cols = [], seen = new StrMap();
    for (var k2 = 0; k2 < rows.length; k2++) {
      var r = rows[k2];
      var f = flatten(isDoc(r) ? r : { value: r }, o, null);
      flats.push(f);
      for (var fk = f.keys(), j = 0; j < fk.length; j++) if (!seen.has(fk[j])) { seen.set(fk[j], true); cols.push(fk[j]); }
    }
    cols = selectCols(cols, o.cols, o.exclude);
    if (!rows.length) { footer(0, 0, false, o, out); return; }
    if (!o.vertical) {
      var tb = tableLines(flats, cols, o);
      if (o.table || tb.width <= termWidth(o)) {
        Array.prototype.push.apply(out, tb.lines);
        footer(rows.length, total, more, o, out);
        return;
      }
    }
    for (var n2 = 0; n2 < flats.length; n2++) {
      var f2 = flats[n2], i = n2;
      var stars = '***************************';
      out.push(paint(o, YELLOW, stars + ' ' + (i + 1) + '. row ' + stars));
      kvLines(f2, cols.filter(function (c) { return f2.has(c); }), o, out);
    }
    footer(rows.length, total, more, o, out);
  }
  function renderDoc(doc, o, out) {
    var subs = [];
    var f = flatten(doc, o, subs);
    var keys = f.keys();
    keys = selectCols(keys, o.cols, o.exclude);
    kvLines(f, keys, o, out);
    for (var i = 0; i < subs.length; i++) {
      var sub = subs[i];
      var key = sub[0], list = sub[1];
      var inc = subPatterns(key, o.cols);
      if (!inc.all && !inc.pats.length) continue;
      if (matchAny(key, o.exclude)) continue;
      var exc = childPats(key, o.exclude);
      var so = Object.assign({}, o, { cols: inc.pats, exclude: exc });
      if (out.length) out.push('');
      out.push(paint(o, CYAN, '── ' + escCtl(key) + ' (' + list.length + ') ──'));
      var shown = limitOf(o) < list.length ? list.slice(0, limitOf(o)) : list;
      renderRows(shown, so, out, false, list.length);
    }
  }
  function limitOf(o) { return o.limit > 0 ? o.limit : Infinity; }

  var CSV_FORMULA = /^[\t\r\n]|^[\s\u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/;
  function csvLines(x, o, out) {
    var rows = Array.isArray(x) ? x : [x];
    var flats = [], cols = [], seen = new StrMap();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var f = flatten(isDoc(r) ? r : { value: r }, o, null);
      flats.push(f);
      for (var fk = f.keys(), j = 0; j < fk.length; j++) if (!seen.has(fk[j])) { seen.set(fk[j], true); cols.push(fk[j]); }
    }
    cols = selectCols(cols, o.cols, o.exclude);
    // 控制字符只留 \t \r \n（按 CSV 规则放在引号里），其余的（含 ESC）写成 \xNN。
    // 可能被电子表格当成公式的字符串（值和表头）前面加 '：以 = + - @ 开头（前面可以有空白，全角的也算），或以 TAB / CR / LF 开头。
    // 只是缓解：不保证所有电子表格、保存后再打开都安全；加了 ' 就和原来的字符串不一样了。数字、日期等不是字符串的不动
    var q = function (s, text) {
      s = escCtl(s, '\t\r\n');
      if (text && CSV_FORMULA.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    out.push(cols.map(function (c) { return q(c, true); }).join(','));
    for (var k2 = 0; k2 < flats.length; k2++) {
      var f2 = flats[k2];
      out.push(cols.map(function (c) {
        if (!f2.has(c)) return q(missingText(o));
        var v = f2.get(c);
        return q(v === null || v === undefined ? String(o.nullText) : valText(v, false, o), typeof v === 'string');
      }).join(','));
    }
  }

  // ───────────────────────── 入口 ─────────────────────────
  function makeOpts(arg, extra) {
    var o = Object.assign({}, cfg);
    if (typeof arg === 'string' || Array.isArray(arg)) o.cols = splitList(arg);
    else if (arg && typeof arg === 'object') Object.assign(o, arg);
    Object.assign(o, extra || {});
    o.cols = splitList(o.cols);
    o.exclude = splitList(o.exclude);
    o._tz = (arg && typeof arg === 'object' && !Array.isArray(arg) && arg.tz) ? parseTz(arg.tz, o.lang) : cfg._tz;
    o._color = colorOn(o);
    return o;
  }
  function unwrap(x) {
    // mongosh 部分 helper 返回 CommandResult { type, value }
    if (x && typeof x === 'object' && x.constructor && x.constructor.name === 'CommandResult' && 'value' in x) return x.value;
    return x;
  }
  function emit(lines) { var s = lines.join('\n'); if (typeof print === 'function') print(s); else console.log(s); }

  function render(x, o) {
    var out = [];
    x = unwrap(x);
    if (isCursor(x)) {
      var rows = [], lim = limitOf(o);
      while (rows.length < lim && x.hasNext()) rows.push(x.next());
      var more = rows.length >= lim && x.hasNext();
      renderRows(rows, o, out, more, rows.length);
    } else if (Array.isArray(x)) {
      var lim2 = limitOf(o);
      renderRows(x.length > lim2 ? x.slice(0, lim2) : x, o, out, false, x.length);
    } else if (isDoc(x)) {
      if (o.vertical === false && o.table) renderRows([x], o, out, false, 1);
      else renderDoc(x, o, out);
    } else {
      out.push(cellText(x, o));
    }
    emit(out);
  }

  function t(x, opts) {
    if (arguments.length === 0) return help();
    render(x, makeOpts(opts, { _fn: 'table' }));
  }
  function g(x, opts) {
    if (arguments.length === 0) return help();
    render(x, makeOpts(opts, { vertical: true, _fn: 'vertical' }));
  }
  function csv(x, opts) {
    var o = makeOpts(opts, { _color: false });
    o._color = false;
    x = unwrap(x);
    if (isCursor(x)) {
      var rows = [], lim = limitOf(o);
      while (rows.length < lim && x.hasNext()) rows.push(x.next());
      x = rows;
    }
    var out = [];
    csvLines(x, o, out);
    emit(out);
  }
  function config(c) {
    if (c && typeof c === 'object') {
      var next = Object.assign({}, cfg, c);
      next.lang = normLang(next.lang);
      next._tz = parseTz(next.tz, next.lang);
      // 阈值按键合并：mt.config({checkThresholds: {lag: [30, 300]}}) 只改 lag；某个键给 null 恢复默认，整个给 null 全部恢复
      if ('checkThresholds' in c) {
        var ct = c.checkThresholds === null ? {} : Object.assign({}, cfg.checkThresholds || {}, thParse(c.checkThresholds, 'checkThresholds', next.lang, true));
        for (var ks = Object.keys(ct), i = 0; i < ks.length; i++) { var k = ks[i]; if (ct[k] === null) delete ct[k]; }
        next.checkThresholds = Object.keys(ct).length ? ct : null;
      }
      if ('enumLimit' in c) next.enumLimit = enumLimitOf(c.enumLimit, next.lang);
      cfg = next;
      return;
    }
    var shown = {};
    for (var list = Object.keys(cfg), j = 0; j < list.length; j++) { var k2 = list[j]; if (k2[0] !== '_') shown[k2] = cfg[k2]; }
    emit([JSON.stringify(shown)]);
  }
  function help(name) {
    if (name != null && name !== '') return cmdHelp(name);
    emit(['MongoTab ' + VERSION + ' — Read-only diagnostics for MongoDB, right in your shell', ''].concat(L(cfg.lang).help({
      limit: cfg.limit, tz: cfg.tz, maxCol: cfg.maxCol, width: cfg.width, depth: cfg.depth, color: cfg.color,
      nullText: String(cfg.nullText), missingText: missingText(cfg), lang: cfg.lang, showCmd: cfg.showCmd !== false,
      maxTimeMS: cfg.maxTimeMS, maxColls: cfg.maxColls, budgetMs: cfg.budgetMs, enumLimit: cfg.enumLimit
    })));
  }
  // enumLimit：正整数。0、负数、小数、字符串都不行；要不受限制用 {all: true}
  function enumLimitOf(v, lang) {
    var n = typeof v === 'number' ? v : v != null && typeof v === 'object' && bsonType(v) ? toNum(v) : NaN;
    if (!(typeof n === 'number' && isFinite(n) && Math.floor(n) === n && n >= 1)) throw new Error('mongotab: ' + L(lang || cfg.lang).cnEnumBad(typeof v === 'string' ? "'" + v + "'" : valText(v, true, {})));
    return n;
  }

  // ───────────────────────── DBA 常用命令 ─────────────────────────
  // mt.ps() / mt.repl() / ...：只读，对应 MySQL 的 SHOW 系列。先打印等价的原生命令
  // （mt.config({showCmd: false}) 关掉），再出表格。选项和 t() 通用（cols、limit、vertical...）。
  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v;
    if (typeof v === 'bigint') return Number(v);
    if (bsonType(v)) return Number(numText(v));
    return Number(v);
  }
  function sizeText(n) {
    n = toNum(n);
    if (n === null || isNaN(n)) return '';
    var u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(1) : String(Math.round(n))) + ' ' + u[i];
  }
  // 一个文档的 BSON 大小（字节）：老 shell 有 Object.bsonsize，mongosh 有全局的 bsonsize；都没有时 null
  function bsonSize(x) {
    var f = typeof Object.bsonsize === 'function' ? Object.bsonsize : root.bsonsize;
    return typeof f === 'function' ? toNum(safe(function () { return f(x); })) : null;
  }
  function durText(sec) {
    sec = Math.max(0, Math.round(toNum(sec) || 0));
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    if (d) return d + 'd ' + h + 'h ' + m + 'm';
    if (h) return h + 'h ' + m + 'm';
    if (m) return m + 'm ' + s + 's';
    return s + 's';
  }
  function fail(msg) { var e = new Error(msg); e.mtFriendly = true; throw e; }
  function M() { return L(cfg.lang); }
  function isAuthErr(r) { return !!r && (r.mtAuth || r.code === 13 || r.codeName === 'Unauthorized' || /not authorized|requires authentication/i.test(String(r.errmsg || r.message || ''))); }
  function curDb() {
    var d = safe(function () { return db; });   // eslint-disable-line no-undef
    if (!d || typeof d.getSiblingDB !== 'function') fail(M().noDb);
    return d;
  }
  function admin() { return curDb().getSiblingDB('admin'); }
  // 要等读票据的命令：读集合、列库 / 集合 / 索引、profile、用户和角色等。票据用完时（压力大，或者有操作一直占着），
  // 不带 maxTimeMS 会一直等下去（实测 4.4～8.0；8.0 起 dbStats、collStats 不用等）。rawCmd / runCmd 给这些命令
  // 带上 maxTimeMS（这次的选项 > mt.config()，0 = 不限）。$currentOp、serverStatus、replSetGetStatus、getLog 等不用票据
  // explain 也带：服务端认的是 explain 外层的 maxTimeMS，被 explain 的命令里的不管用（实测 3.6～8.0）
  var TICKET_CMDS = { find: 1, aggregate: 1, count: 1, distinct: 1, explain: 1, listDatabases: 1, listCollections: 1, listIndexes: 1, profile: 1,
    dbStats: 1, collStats: 1, usersInfo: 1, rolesInfo: 1, planCacheListQueryShapes: 1, planCacheListPlans: 1, getDefaultRWConcern: 1 };
  function withMaxT(cmd, o) {
    var ms = maxT(o);
    if (!ms || cmd.maxTimeMS != null || !TICKET_CMDS[Object.keys(cmd)[0]]) return cmd;
    return Object.assign({}, cmd, { maxTimeMS: ms });
  }
  function isTimeout(r) { return !!r && (r.mtTimeout || r.code === 50 || r.codeName === 'MaxTimeMSExpired' || /exceeded time limit|MaxTimeMSExpired/i.test(String(r.errmsg || r.message || ''))); }
  function rawCmd(d, cmd, o) { var r = unwrap(d.runCommand(withMaxT(cmd, o))); return r; }   // 不检查 ok，失败由调用方看
  function runCmd(d, cmd, o) {
    var r, c = withMaxT(cmd, o);
    try { r = unwrap(d.runCommand(c)); } catch (e) { r = { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    if (!r || !r.ok) cmdFail(Object.keys(cmd)[0], r, c.maxTimeMS);
    return r;
  }
  // 命令失败（mtCmd）：没权限的另标 mtAuth，超时的另标 mtTimeout。tracked() 和原来对 shell 抛出的错误一样记下来，不往外抛
  function cmdFail(name, r, ms) {
    if (isTimeout(r)) throw tmoErr(name, ms);
    var e = new Error(isAuthErr(r) ? M().unauthorized(name) : M().cmdFailed(name, (r && r.codeName ? r.codeName + ': ' : '') + (r && r.errmsg || String(r))));
    e.mtFriendly = e.mtCmd = true;
    if (isAuthErr(r)) e.mtAuth = true;
    throw e;
  }
  function tmoErr(name, ms) {
    var e = new Error(M().timedOut(name, ms || maxT()));
    e.mtFriendly = e.mtCmd = e.mtTimeout = true; e.mtName = name; e.mtMs = ms || maxT();
    return e;
  }
  function asTmo(e, name, o) { return isTimeout(e) && !(e && e.mtTimeout) ? tmoErr(name, maxT(o)) : e; }   // 超时的错误换成上面那种
  // 返回游标的命令（listCollections、listIndexes）：取完所有批次。shell 的 getCollectionInfos() / getIndexes() 带不了
  // maxTimeMS，所以自己发命令；和 shell 一样，集合按名字排序，集合不存在时 listIndexes 返回 []。
  // 逐个集合查的命令里（o.track）每次 getMore 之前看 budgetMs：用完了就停，尽力 killCursors，返回的数组带上
  // partial = {why: 'budget', ms, n}（数组照旧，调用方不看它也不出错；不完整的列表不能当成“没有”）。getMore 不带 maxTimeMS
  // （非 awaitData 游标 3.6～8.0.4 都报 BadValue）。_listBatch 是测试钩子：每批几条
  function cursorAll(d, cmd, o) {
    var bs = o && o._listBatch ? toNum(o._listBatch) : 0;
    if (bs) cmd = Object.assign({}, cmd, { cursor: { batchSize: bs } });
    var r = runCmd(d, cmd, o), cur = r.cursor || {}, docs = (cur.firstBatch || []).slice(), id = cur.id, partial = null;
    var coll = String(cur.ns || '').replace(/^[^.]*\./, '');
    while (toNum(id)) {
      if (overBudget(o)) { partial = { why: 'budget', ms: toNum(o.budgetMs), n: docs.length }; break; }
      var gm = { getMore: id, collection: coll };
      if (bs) gm.batchSize = bs;
      var g = runCmd(d, gm);
      docs = docs.concat(g.cursor.nextBatch || []);
      id = g.cursor.id;
    }
    if (partial) {
      try { var k = rawCmd(d, { killCursors: coll, cursors: [id] }); partial.killed = !!(k && k.ok); } catch (e) { partial.killed = false; }
      docs.partial = partial;
    }
    return docs;
  }
  // 逐个集合查的命令的预算：从 o.track 建起来（开始准备列集合）算起，前置检查、列集合和逐个集合查都算在里面。_now 是测试钩子
  function nowOf(o) { return o && typeof o._now === 'function' ? toNum(o._now()) : Date.now(); }
  function newTrackOf(o) { return { bad: {}, limited: null, t0: nowOf(o) }; }
  function overBudget(o) {
    var b = toNum(o && o.budgetMs) || 0, tk = o && o.track;
    return !!(b > 0 && tk && tk.t0 != null && nowOf(o) - tk.t0 > b);
  }
  // 列集合没列全（用完了 budgetMs）：记下是哪个库，表下说明，集合总数写成 N+
  function enumCut(o, dbName) {
    if (!o || !o.track) return;
    var c = o.track.enumCut || (o.track.enumCut = []);
    if (c.indexOf(dbName) < 0) c.push(dbName);
  }
  function totText(tk, total) { return tk && tk.enumCut ? total + '+' : total; }
  function collInfos(d, filter, o) {
    var cmd = { listCollections: 1 };
    if (filter) cmd.filter = filter;
    return cursorAll(d, cmd, o).sort(function (x, y) { return x.name < y.name ? -1 : x.name > y.name ? 1 : 0; });
  }
  function idxList(c, o) {
    try { return cursorAll(c.getDB(), { listIndexes: c.getName() }, o); } catch (e) {
      if (e && e.mtCmd && /NamespaceNotFound/.test(e.message)) return [];
      throw e;
    }
  }
  // 同 attempt(rawCmd, ...)：失败时返回 undefined 或 {ok: 0} 由调用方看，但超时照常抛出：不能当成“没有”
  function tryCmd(d, cmd, o) {
    var k = Object.keys(cmd)[0], name = k + (typeof cmd[k] === 'string' ? ' ' + d.getName() + '.' + cmd[k] : ''), r;
    try { r = rawCmd(d, cmd, o); } catch (e) { if (isTimeout(e)) throw asTmo(e, name, o); return undefined; }
    if (isTimeout(r)) throw tmoErr(name, maxT(o));
    return r;
  }
  // shell 的游标（find().sort().limit()）带上 maxTimeMS
  function capCur(cur, o) { var ms = maxT(o); return ms ? cur.maxTimeMS(ms) : cur; }
  function srvVer() { return safe(function () { return curDb().version(); }) || ''; }
  // 4.4 之前 profile 命令（哪怕只是 -1 看设置）要拿库锁：库上有写入占着锁时（没提交的事务、不让出锁的长写入）它排队，
  // 后面这个库的新写入也跟着排在它后面（实测 3.6～4.2：插一条从 1 ms 变成 3～5 秒；别的库不受影响；4.4 起不拿锁）。
  // 所以 4.4 之前先用 $currentOp（不用票据、不拿锁）看有没有占着库写锁的操作：这个库上运行超过 1 秒的，以及所有的事务
  // （4.0 / 4.2 里空闲的事务看不出占着哪个库，有就都算）。返回 null = 4.4 起，直接查；否则 {by: {库: [谁]}, any: [谁], none}
  function profGuard(a, o) {
    if (verAtLeast(srvVer(), 4, 4)) return null;
    // $currentOp 只拿到一部分（getMore 失败、预算用完）时，没看到的那部分里可能就有占着写锁的操作：和看不了一样，不查（_pgOps 是测试钩子）
    var g = { by: {}, any: [], none: null }, m = M(), cur = o && o._pgOps !== undefined ? o._pgOps : attempt(curOps, a, true, o, opQ({ budgetMs: o && o.budgetMs }, { idle: false, sess: true, match: [{ 'locks.Database': { $in: ['w', 'W'] } }] })) || {}, ops = cur.inprog;
    if (!Array.isArray(ops)) { g.none = m.pfNoOps; return g; }
    if (cur.partial) { g.none = m.pfPartial(cur.partial.n != null ? cur.partial.n : ops.length); return g; }
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i], dl = (op.locks || {}).Database;
      if ((dl !== 'w' && dl !== 'W') || isSelfOp(op.command || {})) continue;
      // 多文档事务的 parameters 里有 autocommit: false；可重试写入也带 transaction（只有 txnNumber），按普通写入算
      if (isDoc(op.transaction) && (op.transaction.parameters || {}).autocommit === false) { g.any.push(m.pfTxn(durText(Math.round((toNum(op.transaction.timeOpenMicros) || 0) / 1e6)))); continue; }
      if (op.active && toNum(op.secs_running) >= 1 && op.ns) {
        var dn = String(op.ns).split('.')[0];
        (g.by[dn] = g.by[dn] || []).push(m.pfOp(op.opid, op.op || '', op.ns, durText(toNum(op.secs_running))));
      }
    }
    return g;
  }
  // 一个库的 profiler 设置。g 是 profGuard() 的结果：4.4 之前这个库上有占着写锁的操作就不查，返回 {skip: 原因}；
  // 没有才查，maxTimeMS 最多 1 秒：就算刚好来了一个长写入，也最多让这个库的写入多等 1 秒
  function profRead(d, o, g) {
    if (!g) return runCmd(d, { profile: -1 }, o);
    if (g.none) return { skip: g.none };
    var who = (g.by[d.getName()] || []).concat(g.any);
    if (who.length) return { skip: who.slice(0, 3).join(', ') + (who.length > 3 ? ' …' : '') };
    var ms = maxT(o);
    try { return runCmd(d, { profile: -1, maxTimeMS: ms > 0 && ms < 1000 ? ms : 1000 }, o); } catch (e) {
      if (e && e.mtTimeout) return { skip: M().pfWait };
      throw e;
    }
  }
  // 聚合失败时返回 null（权限不够除外），让调用方留空而不是整条命令失败
  function aggArr(coll, pipeline, o, kind) {
    var mt0 = maxT(o);
    try { var r = (mt0 ? coll.aggregate(pipeline, { maxTimeMS: mt0 }) : coll.aggregate(pipeline)).toArray(); return r; } catch (e) {
      if (isAuthErr(e) && !(o && o.authSkip)) fail(M().unauthorized(Object.keys(pipeline[0])[0]));   // authSkip：记下来跳过
      missed(o, kind, coll.getFullName(), e);
      return null;
    }
  }
  // mt.check() 要知道逐库 / 逐集合的检查有没有查全：o.track.bad[种类][ns] = 错误。
  // 种类：list（库列不出集合）、ix（getIndexes）、use（$indexStats）、cs（$collStats）、ttl（TTL 最老文档）、prof（profile）。
  // 几项检查共用一次遍历，各自看自己依赖的种类。没有 o.track 时（单独运行 mt.unusedIdx() 等）出错的跳过
  function errText(e) { return String(e && e.message ? e.message : e).replace(/^mongotab: /, ''); }
  var KIND_CMD = { list: 'listCollections', ix: 'listIndexes', use: '$indexStats', cs: '$collStats', ttl: 'find', prof: 'profile', lat: '$collStats' };
  function missed(o, kind, ns, e) {
    if (!o || !o.track) return;
    var b = o.track.bad[kind || 'x'] || (o.track.bad[kind || 'x'] = {});
    b[ns] = errText(e);
    if (isTimeout(e) && !o.track.stall) o.track.stall = asTmo(e, KIND_CMD[kind] || kind, o);   // 有命令超时：后面多半也一样，walker 停下
  }
  function tracked(o, kind, ns, fn) {   // 出错时记下来并返回 null；mongotab 自己报的错（没权限等）照常抛出
    try { var r = fn(); return r; } catch (e) { if (e && e.mtFriendly && !e.mtCmd) throw e; missed(o, kind, ns, e); return null; }
  }
  // 要读票据的命令每次最多执行多久（毫秒，0 = 不限）：这次的选项 > mt.config()
  function maxT(o) { var v = toNum(o && o.maxTimeMS != null ? o.maxTimeMS : cfg.maxTimeMS); return v > 0 ? v : 0; }
  // 正在执行的操作：用 $currentOp 聚合分批取。currentOp 命令把结果装在一个文档里，超过 16MB 就失败（连接、会话
  // 很多时，比如连接风暴）。返回 {inprog: [...], partial}，inprog 和命令的结果一样。
  var CUROP_ALL = "db.getSiblingDB('admin').aggregate([{$currentOp: {allUsers: true, idleConnections: true}}])";
  // q 决定要哪些操作，不给时按 all：all = true → 空闲连接（idle）、空闲会话（sess）都要，不限 active；all = false → 都不要，只看 active。
  // 三者分开给：关掉空闲连接不会漏掉空闲的事务，它们在 idleSessions 里（4.0、8.0 实测，带着 locks，没有 opid）。
  // match：放到服务端的过滤条件（调用方用到的条件，客户端照旧再判断一遍）；sort / limit（mt.ps() 多取一条判断还有没有）；local（mongos 上只看本地）。
  // max（maxEntries）：最多读多少条，0 = 不限；服务端 $limit 多取一条，读到第 max + 1 条才算截断（正好 max 条不算）。limit 比 max 小时 max 不起作用。
  function curPipe(all, q) {
    var idle = q.idle != null ? !!q.idle : !!all, sess = q.sess != null ? !!q.sess : !!all, act = q.active != null ? !!q.active : !all;
    var spec = { allUsers: true, idleConnections: idle, idleSessions: sess, truncateOps: true };
    if (q.local) spec.localOps = true;   // mongos 4.0 起：只看这个 mongos 自己的，不去各分片上看
    var conds = (act ? [{ active: true }] : []).concat(q.match || []), pipe = [{ $currentOp: spec }];
    if (conds.length) pipe.push({ $match: conds.length === 1 ? conds[0] : { $and: conds } });
    if (q.sort) pipe.push({ $sort: q.sort });
    var max = toNum(q.max) || 0, lim = toNum(q.limit) || 0, byMax = max > 0 && (!lim || lim > max);
    if (byMax || lim) pipe.push({ $limit: byMax ? max + 1 : lim });
    return { pipe: pipe, conds: conds, all: idle || sess || !act, max: byMax ? max : 0 };
  }
  // 读 $currentOp 的命令共用的限制：budgetMs（软预算），maxEntries（最多读多少条，默认 1 万，0 = 不限）。mt.conns() 另有 enumLimit，不用这个默认值
  function opQ(o, x) {
    o = o || {};
    var v = o.maxEntries == null ? NaN : toNum(o.maxEntries);
    return Object.assign({ budgetMs: o.budgetMs, max: isNaN(v) || v < 0 ? 10000 : v }, x);
  }
  function curText(all, q, o) { return "db.getSiblingDB('admin').aggregate(" + valText(curPipe(all, q || {}).pipe, true, o) + ')'; }
  // partial 的一句说明：截断了，下面的结果可能不完整，没列出的不代表没有
  function opPart(p) {
    if (!p) return '';
    var m = M(), w = m.opWhy;
    return m.opPartial(p.n, p.why === 'budget' ? w.budget(p.ms) : p.why === 'max' ? w.max(p.max) : w.getMore(p.err || '?'));
  }
  // budgetMs 是软预算：只在两批结果之间检查，打断不了正在执行的 aggregate / getMore（getMore 不能带 maxTimeMS，非 awaitData 游标 3.6～8.0.4 都报 BadValue）。
  // 提前结束（预算用完、到了 max、getMore 失败）时按 cursor.ns 和 cursor ID 关掉游标，清理失败不覆盖原来的结果；partial 写明原因和读到了几条。
  // 失败时只在确定是版本不支持（3.6 不认 idleSessions / localOps，报 FailedToParse）时退回 currentOp 命令，带上同样的过滤条件；
  // 超时、网络错误和其他错误不重新枚举一遍（代价差不多，压力大时更糟），直接报出来。_curRun（替代 rawCmd）、batchSize、now 是测试钩子
  function curOps(a, all, o, q) {
    q = q || {};
    var cp = curPipe(all, q), max = cp.max, run = o && typeof o._curRun === 'function' ? o._curRun : rawCmd;
    var now = typeof q.now === 'function' ? q.now : function () { return Date.now(); }, t0 = now();
    var cmd = { aggregate: 1, pipeline: cp.pipe, cursor: q.batchSize ? { batchSize: q.batchSize } : {} }, r;
    try { r = run(a, cmd, o); } catch (e) { r = { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    if (r && r.ok && r.cursor) {
      var ops = (r.cursor.firstBatch || []).slice(), id = r.cursor.id, ns = String(r.cursor.ns || 'admin.$cmd.aggregate'), partial = null;
      var dot = ns.indexOf('.'), cdb = dot > 0 ? ns.slice(0, dot) : 'admin', ccoll = dot > 0 ? ns.slice(dot + 1) : '$cmd.aggregate';
      var cd = cdb === 'admin' ? a : a.getSiblingDB(cdb), budget = toNum(q.budgetMs) || 0;
      while (toNum(id) && !(max && ops.length > max)) {
        if (budget && now() - t0 > budget) { partial = { why: 'budget', ms: budget }; break; }
        var g;
        var gm = { getMore: id, collection: ccoll };
        if (q.batchSize) gm.batchSize = q.batchSize;
        try { g = run(cd, gm); } catch (e) { g = { ok: 0, errmsg: e.message, codeName: e.codeName }; }
        if (!g || !g.ok || !g.cursor) { partial = { why: 'getMore', err: g ? String(g.codeName || g.errmsg || '') : '' }; break; }
        ops = ops.concat(g.cursor.nextBatch || []);
        id = g.cursor.id;
      }
      if (max && ops.length > max) { ops.length = max; if (!partial) partial = { why: 'max', max: max }; }
      if (partial) {
        partial.n = ops.length;
        if (toNum(id)) { try { run(cd, { killCursors: ccoll, cursors: [id] }); } catch (e) { partial.killErr = String(e && e.message || e); } }
      }
      return { inprog: ops, partial: partial };
    }
    if (isAuthErr(r)) fail(M().unauthorized('currentOp'));
    if (isTimeout(r)) { var te = tmoErr('$currentOp', maxT(o)); te.message = M().opTmo(maxT(o)); throw te; }
    var compat = !!r && (r.code === 9 || r.codeName === 'FailedToParse' || /Unrecognized (option|pipeline stage)/i.test(String(r.errmsg || '')));
    // mongos 上只看本地时也不退回：currentOp 命令看的是各分片
    if (q.local || !compat) cmdFail('$currentOp', r);
    var fc = { currentOp: 1 };
    if (cp.all) fc.$all = true;
    if (cp.conds.length) fc.$and = cp.conds;
    var f;
    try { f = run(a, fc, o); } catch (e) { f = { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    if (!f || !f.ok) cmdFail('currentOp', f);
    var list = f.inprog || [], fp = null;
    if (max && list.length > max) { list = list.slice(0, max); fp = { why: 'max', max: max, n: max }; }
    return { inprog: list, partial: fp, fsyncLock: f.fsyncLock };
  }
  // ─── 逐个集合查的命令共用的限制：最多 maxColls 个集合、budgetMs 毫秒，以及打开文件数。
  // $collStats、TTL 的查询等会让 WiredTiger 打开集合和索引的数据文件（平时没人用的集合是关着的），集合多时
  // 一下子打开几万个文件，可能超过进程的打开文件数上限（Too many open files）。所以隔一段看一次
  // WiredTiger 打开的文件加上连接数，再查一个集合可能越过上限（hostInfo 的 maxOpenFiles）的 80% 时就停，这一条不能关。
  // 返回的函数在查第 i 个集合之前调用，false = 停下，原因记在 o.track.limited
  function walkOpts(o) { return Object.assign({}, o, { track: newTrackOf(o) }); }
  // 多久看一次打开文件数：按离 80% 还剩多少决定，一个集合最多打开 65 个文件（集合本身和最多 64 个索引），
  // 所以自己打开的文件不会在下一次看之前把它推过 80%，余量不到 65 个就停；别的连接同时打开的不算，只是尽力而为；余量大时很少看，接近时每个集合都看。
  // 拿不到上限或打开文件数时（不是 Linux、连的是 mongos...）这层保护不可用，记在 o.track.noGuard，表下说明
  function walker(o, total, noFiles) {
    var a = admin(), maxColls = toNum(o.maxColls) || 0, budget = toNum(o.budgetMs) || 0, t0 = o.track && o.track.t0 != null ? o.track.t0 : nowOf(o), m = M(), fmax = null, nextAt = 0;
    if (!noFiles) {
      fmax = o._maxOpenFiles != null ? toNum(o._maxOpenFiles) : toNum(((attempt(rawCmd, a, { hostInfo: 1 }) || {}).extra || {}).maxOpenFiles);
      if (!(fmax > 0)) { fmax = null; if (o.track && total) o.track.noGuard = m.ngNoMax; }
    }
    return function (i) {
      var why = maxColls && i >= maxColls ? 'maxColls ' + maxColls : budget && nowOf(o) - t0 > budget ? 'budgetMs ' + budget : '', files = false;
      if (!why && o.track && o.track.stall) why = 'maxTimeMS ' + maxT(o);
      if (!why && fmax && i >= nextAt) {
        var ss = attempt(rawCmd, a, { serverStatus: 1 }) || {};
        var fo = toNum(((ss.wiredTiger || {}).connection || {})['files currently open']), cn = toNum((ss.connections || {}).current) || 0;
        if (fo == null || isNaN(fo)) { fmax = null; if (o.track) o.track.noGuard = m.ngNoFiles; }
        else {
          var room = fmax * 0.8 - (fo + cn);
          if (room < 65) { why = m.openFiles(fo + cn, fmax); files = true; } else nextAt = i + Math.max(1, Math.floor(room / 65));
        }
      }
      if (why && o.track) o.track.limited = { seen: i, total: total, why: why, files: files, stall: !files && !!o.track.stall && why.indexOf('maxTimeMS') === 0 };
      return !why;
    };
  }
  // 表下的说明：没查全（停在哪、为什么），以及没查到的集合（超时、出错）
  // 两次采样能不能相减：要是同一个进程。连的是副本集时 shell 可能在两次之间换到别的节点（切主），
  // mongod 也可能重启过。重启看 uptime 是不是比“第一次的 uptime + 两次之间过的时间”少（留 2 秒误差）：
  // 只看 uptime 变小不够，重启后又跑了一阵就比第一次大了；pid 在容器里总是 1，也不能只看它。
  // 不能相减时返回原因，调用方改用第二次的累计值
  function sampleBreak(s1, s2) {
    if (!s1 || !s2) return null;
    if (s1.host != null && s2.host != null && String(s1.host) !== String(s2.host)) return M().smpHost(s1.host, s2.host);
    var dt = isDate(s1.localTime) && isDate(s2.localTime) ? (s2.localTime.getTime() - s1.localTime.getTime()) / 1000 : 0;
    var u1 = s1.uptimeMillis != null ? toNum(s1.uptimeMillis) / 1000 : toNum(s1.uptime), u2 = s2.uptimeMillis != null ? toNum(s2.uptimeMillis) / 1000 : toNum(s2.uptime);
    if ((s1.pid != null && s2.pid != null && String(s1.pid) !== String(s2.pid)) || u2 + 2 < u1 + dt) return M().smpRestart(s2.host || '');
    return null;
  }
  // 两次 serverStatus 采样（mt.status / mt.flow / mt.engine / mt.qstats / mt.conflicts / mt.cmdstats 共用）。
  // 间隔 o.interval 秒（默认 1；0 或旧 shell 没有 sleep 时只取一次，是启动以来的累计值）；
  // check(s1) 在等之前检查第一次的结果（缺字段直接报错，不白等）。两次不能相减（切主、重启）时加一行说明，退回第二次的累计值。
  // 返回 {s1, s2, cur, dt, sfx, rate, at}：rate(v2, v1) 采样时是每秒的量（一位小数，计数变小时为负，调用方决定怎么办），
  // 否则是 v2；at('a.b') 按路径取 serverStatus 里的计数，负数当 0，没有这一项返回 null
  function sampleIv(o) { var iv = o.interval == null ? 1 : toNum(o.interval) || 0; return iv > 0 && typeof sleep === 'function' ? iv : 0; }   // eslint-disable-line no-undef
  function ssSample(a, o, out, check) {
    // _samples：测试用，直接给两次的 serverStatus 文档（模拟重启、计数变小、不认识的命令）
    var inj = Array.isArray(o._samples) ? o._samples : null, iv = sampleIv(o);
    var s1 = inj ? inj[0] : runCmd(a, { serverStatus: 1 }), s2 = null;
    if (check) check(s1);
    if (inj) s2 = inj[1] || null;
    else if (iv > 0) { sleep(iv * 1000); s2 = runCmd(a, { serverStatus: 1 }); }   // eslint-disable-line no-undef
    var brk = sampleBreak(s1, s2);
    if (brk) { out.push(M().exNotes([M().smpReset(brk)])); s1 = s2; s2 = null; }
    var dt = s2 ? ((s2.localTime - s1.localTime) / 1000 || iv) : 0;
    var rate = function (v2, v1) {
      if (v2 == null || isDoc(v2) && !bsonType(v2)) return null;
      return s2 ? Math.round((toNum(v2) - toNum(v1)) / dt * 10) / 10 : toNum(v2);
    };
    var at = function (path) {
      var ks = path.split('.'), v2 = s2 || s1, v1 = s1;
      for (var i = 0; i < ks.length; i++) { v2 = v2 == null ? null : v2[ks[i]]; v1 = v1 == null ? null : v1[ks[i]]; }
      var r = rate(v2, v1);
      return r == null ? null : Math.max(0, r);
    };
    return { s1: s1, s2: s2, cur: s2 || s1, dt: dt, sfx: s2 ? '/s' : '', rate: rate, at: at };
  }
  // 逐集合的计数器变小了（删掉重建、清零）时不能相减：列出名字，最多 10 个
  function goneNote(names, out) {
    if (names.length) out.push(M().exNotes([M().smpGone(names.length > 10 ? names.slice(0, 10).concat('…') : names)]));
  }
  function walkNotes(o, out) {
    var tk = o.track, m = M(), bad = {};
    if (!tk) return;
    if (tk.limited) out.push(m.walkLimited(tk.limited.seen, totText(tk, tk.limited.total), tk.limited.why, tk.limited.files ? 'files' : tk.limited.stall ? 'stall' : ''));
    if (tk.enumCut) out.push(m.walkEnumCut(toNum(o.budgetMs), tk.enumCut));
    if (tk.noGuard) out.push(m.walkNoGuard(tk.noGuard));
    for (var ks = Object.keys(tk.bad), i = 0; i < ks.length; i++) {
      for (var ns = Object.keys(tk.bad[ks[i]]), j = 0; j < ns.length; j++) if (!(ns[j] in bad)) bad[ns[j]] = tk.bad[ks[i]][ns[j]];
    }
    var list = Object.keys(bad);
    if (list.length) out.push(m.walkMissed(list.length, (list[0] + ': ' + bad[list[0]]).slice(0, 120)));
  }
  function helloDoc(a) {
    var r = attempt(rawCmd, a, { hello: 1 });
    if (!r || !r.ok) r = attempt(rawCmd, a, { isMaster: 1 });
    return r || {};
  }
  function ensureRs(a, name) {
    var h = helloDoc(a);
    if (h.msg === 'isdbgrid') fail(M().onMongos(name));
    if (!h.setName) fail(M().notRs(name));
  }
  // $collStats.storageStats；经 mongos 时每个分片一条，加起来
  function collStats(d, name, o) { return collStatsOf(aggArr(d.getCollection(name), [{ $collStats: { storageStats: {} } }], o, 'cs')); }
  function collStatsOf(docs) {   // $collStats 的结果（经 mongos 时每个分片一条）加起来
    if (!docs || !docs.length) return null;
    // known：每个分片的 count、size 都拿到了。缺了不能当成 0（抽样的检查会以为是空集合），shards 留着每个分片的
    var s = { count: 0, size: 0, storageSize: 0, totalIndexSize: 0, nindexes: 0, maxSize: null, indexSizes: {}, known: true, shards: [] };
    for (var i = 0; i < docs.length; i++) {
      var x = docs[i];
      var st = x.storageStats || {}, c1 = toNum(st.count), z1 = toNum(st.size), ok = c1 != null && z1 != null && !isNaN(c1) && !isNaN(z1);
      if (!ok) s.known = false;
      s.shards.push({ shard: x.shard || null, count: ok ? c1 : null, size: ok ? z1 : null });
      s.count += toNum(st.count) || 0;
      s.size += toNum(st.size) || 0;
      s.storageSize += toNum(st.storageSize) || 0;
      s.totalIndexSize += toNum(st.totalIndexSize) || 0;
      s.nindexes = Math.max(s.nindexes, toNum(st.nindexes) || 0);
      if (st.maxSize != null) s.maxSize = (s.maxSize || 0) + toNum(st.maxSize);
      for (var ks = Object.keys(st.indexSizes || {}), j = 0; j < ks.length; j++) { var k = ks[j]; s.indexSizes[k] = (s.indexSizes[k] || 0) + toNum(st.indexSizes[k]); }
    }
    return s;
  }
  function hostOf(client) {
    var m = /^\[?(.*?)\]?:(\d+)$/.exec(String(client || ''));
    return m ? m[1] : String(client || '');
  }
  // 去掉空值，免得竖排里出现一堆 NULL
  function prune(doc) {
    var out = {};
    for (var ks = Object.keys(doc), i = 0; i < ks.length; i++) {
      var k = ks[i];
      var v = doc[k];
      if (v === null || v === undefined || v === '' || (typeof v === 'number' && isNaN(v))) continue;
      if (isDoc(v)) { v = prune(v); if (!Object.keys(v).length) continue; }
      out[k] = v;
    }
    return out;
  }
  function dbaOpts(opts, right) { return makeOpts(opts, { _fn: 'table', _right: right || [] }); }
  function cmdLine(o, text, out) { if (o.showCmd !== false) out.push(paint(o, DIM, '-- ' + escCtl(text))); }
  function rowsOut(rows, o, out) {
    var lim = limitOf(o);
    renderRows(rows.length > lim ? rows.slice(0, lim) : rows, o, out, false, rows.length);
  }
  function headOut(doc, o, out) {
    var f = flatten(prune(doc), o, null), keys = f.keys();
    kvLines(f, keys, o, out);
  }
  // 包一层：可预期的错误（没权限、不是副本集...）打印一行提示，不抛异常。
  // 直接调用 fn(a, b) 而不是 fn.apply：mongosh 会把调用数据库的函数改写成 async，
  // 只有直接调用才会被自动 await，catch 才接得住。
  function dba(fn) {
    return function (a, b) {
      try { fn(a, b); } catch (e) {
        if (e && e.mtFriendly) { emit(['mongotab: ' + e.message]); return; }
        if (e && /No connected database/i.test(String(e.message))) { emit(['mongotab: ' + M().noDb]); return; }   // mongosh --nodb
        throw e;
      }
    };
  }

  // 驱动心跳的长轮询：带 maxAwaitTimeMS 的 hello / isMaster，会一直挂着等拓扑变化，不是在干活
  function isHeartbeat(c) { return isDoc(c) && !!(c.hello || c.isMaster || c.ismaster) && c.maxAwaitTimeMS != null; }
  function isSelfOp(c) {
    return !!(c.currentOp || (Array.isArray(c.pipeline) && c.pipeline[0] && c.pipeline[0].$currentOp));
  }
  function cleanCmd(c) {
    var out = {};
    for (var ks = Object.keys(c), i = 0; i < ks.length; i++) { var k = ks[i]; if (k[0] !== '$' && k !== 'lsid' && k !== 'txnNumber') out[k] = c[k]; }
    return out;
  }
  // 按排序文档比较两行：{ns: 1, secs: -1}；数字按大小，其余按字符串
  function rowCmp(spec) {
    var ks = Object.keys(spec);
    return function (a, b) {
      for (var i = 0; i < ks.length; i++) {
        var x = a[ks[i]], y = b[ks[i]], d;
        if (typeof x === 'number' && typeof y === 'number') d = x - y;
        else { x = x == null ? '' : String(x); y = y == null ? '' : String(y); d = x < y ? -1 : x > y ? 1 : 0; }
        if (d) return toNum(spec[ks[i]]) < 0 ? -d : d;
      }
      return 0;
    };
  }
  // sort：'desc'（默认）/ 'asc' / 'opid'，或排序文档
  function psSort(s) {
    if (s == null || s === '' || s === 'desc') return null;
    if (s === 'asc') return { secs: 1 };
    if (s === 'opid') return { opid: 1 };
    if (isDoc(s) && Object.keys(s).length) return s;
    fail(M().badSort('mt.ps()', M().sortChoices.ps, '{ns: 1, secs: -1}'));
  }
  // 驱动心跳的长轮询（isHeartbeat）在服务端的条件：4.4 起它们是 active 的操作，连接多时有成百上千条
  var HB_NOR = { $nor: [{ 'command.maxAwaitTimeMS': { $exists: true }, $or: [{ 'command.hello': { $exists: true } }, { 'command.isMaster': { $exists: true } }, { 'command.ismaster': { $exists: true } }] }] };
  // 过滤、排序和条数放到服务端的 $currentOp 聚合里做：操作很多时（连接风暴）只传回要显示的那些。
  // 去掉 $currentOp 自己（这次的和别的监控工具的）；不看 all 时再去掉内部线程（没有 client）和驱动心跳的长轮询 hello。
  // 排序只有 secs / opid / ns 能在服务端做（显示的值和字段一样），按别的列排时全部取回来在客户端排，不截断
  var PS_SORT_FIELDS = { secs: 'secs_running', opid: 'opid', ns: 'ns' };
  function psQuery(o, all, spec, minSecs, ns) {
    var hidden = [{ 'command.currentOp': { $exists: false } }, { 'command.pipeline.0.$currentOp': { $exists: false } }], user = [];
    if (!all) {
      hidden.push({ $or: [{ client: { $exists: true } }, { client_s: { $exists: true } }] });
      hidden.push(HB_NOR);
    }
    if (minSecs > 0) user.push({ secs_running: { $gte: minSecs } });
    if (ns) user.push({ $or: [{ ns: ns }, { ns: { $regex: '^' + ns.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.' } }] });
    var sort = { secs_running: -1 }, lim = limitOf(o);
    if (spec) {
      sort = {};
      for (var ks = Object.keys(spec), i = 0; i < ks.length; i++) {
        if (!PS_SORT_FIELDS[ks[i]]) { sort = null; break; }
        sort[PS_SORT_FIELDS[ks[i]]] = toNum(spec[ks[i]]) < 0 ? -1 : 1;
      }
    }
    return { match: hidden.concat(user), user: user, sort: sort, limit: sort && lim < Infinity ? lim + 1 : 0 };
  }
  // 命令行里显示的管道：用户给的条件、排序和条数照实写，固定去掉的几类操作用一句话说明
  function psCmdText(o, all, q) {
    var shown = [{ $currentOp: all ? { allUsers: true, idleConnections: true } : { allUsers: true } }];
    var user = (all ? [] : [{ active: true }]).concat(q.user), m = {};
    for (var i = 0; i < user.length; i++) Object.assign(m, user[i]);
    if (Object.keys(m).length) shown.push({ $match: m });
    if (q.sort) shown.push({ $sort: q.sort });
    var last = curPipe(all, q).pipe.slice(-1)[0];
    if (last.$limit) shown.push({ $limit: last.$limit });
    return "db.getSiblingDB('admin').aggregate(" + valText(shown, true, o) + ')' + M().psHidden(all);
  }
  function ps(opts) {
    var o = dbaOpts(opts, ['opid', 'secs']), out = [];
    // 默认最多列 20 个：出事时先看运行最久的几个；这一次给了 limit 就按它（0 = 全部），不跟 mt.config() 的 limit
    if (!(opts && typeof opts === 'object' && opts.limit != null)) o.limit = 20;
    var spec = psSort(o.sort);
    var all = !!o.all;
    var minSecs = toNum(o.secs) || 0, ns = o.ns ? String(o.ns) : '';
    var q = opQ(o, psQuery(o, all, spec, minSecs, ns));   // limit 是要显示几条（0 = 全部），maxEntries 是最多读几条，两者分开
    cmdLine(o, psCmdText(o, all, q), out);
    var cur = curOps(admin(), all, o, q), ops = cur.inprog || [];
    var rows = [];
    for (var j = 0; j < ops.length; j++) {
      var op = ops[j], i = j;
      var c = op.command || {};
      if (isSelfOp(c)) continue;
      if (!all) {
        if (!(op.client || op.client_s)) continue;                                         // 内部线程
        if (isHeartbeat(c)) continue;  // 驱动的心跳长轮询
      }
      var secs = toNum(op.secs_running) || 0;
      if (secs < minSecs) continue;
      if (ns && !(op.ns === ns || String(op.ns || '').indexOf(ns + '.') === 0)) continue;
      var cc = cleanCmd(c);
      rows.push({ i: i, row: {
        opid: op.opid != null ? op.opid : '', secs: secs, op: op.active === false ? 'idle' : (op.op || ''),
        ns: op.ns || '', client: op.client || op.client_s || '',
        app: op.appName || '', lock: op.waitingForLock ? 'WAIT' : '', plan: op.planSummary || '',
        command: Object.keys(cc).length ? valText(cc, true, o) : (op.desc || '')
      } });
    }
    // 默认耗时长的在前；同耗时时有客户端的连接排在内部线程前面
    var byDefault = function (a, b) {
      return b.row.secs - a.row.secs || (a.row.client ? 0 : 1) - (b.row.client ? 0 : 1) || a.i - b.i;
    };
    var cmp = spec ? rowCmp(spec) : null;
    rows.sort(function (a, b) { return (cmp ? cmp(a.row, b.row) : 0) || byDefault(a, b); });
    // 服务端截断时多取了一条，有多的就说明还有更多（总数不知道）；没截断（退回 currentOp 命令、按别的列排）时知道总数
    var lim = limitOf(o), more = !!q.limit && rows.length > lim;
    renderRows(pluck(rows.slice(0, lim), 'row'), o, out, false, q.limit || cur.partial ? 0 : rows.length);
    if (more) out.push(M().psMore(lim));
    if (cur.partial) out.push(M().exNotes([opPart(cur.partial)]));
    emit(out);
  }

  // 打开着的游标：serverStatus().metrics.cursor 的计数，加上 $currentOp 列出的空闲游标（idleCursors，4.2 起）。
  // 空闲游标的记录里没有客户端地址，要靠 ns、查询和 comment 找是哪个程序；最多取空闲最久的 1000 个
  function cursors(opts) {
    var o = dbaOpts(opts, ['idleSecs', 'ageSecs', 'docs', 'batches']), out = [], m = M(), a = admin();
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = 60;
    var minSecs = toNum(o.secs) || 0, ns = o.ns ? String(o.ns) : '', match = { type: 'idleCursor' };
    if (ns) match.ns = ns.indexOf('.') < 0 ? { $regex: '^' + ns.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.' } : ns;
    if (minSecs) match['cursor.lastAccessDate'] = { $lte: new Date(Date.now() - minSecs * 1000) };
    cmdLine(o, 'db.serverStatus().metrics.cursor, opcounters.getmore' + (sampleIv(o) > 0 ? m.engSampled(sampleIv(o)) : '') + '; getParameter cursorTimeoutMillis, localLogicalSessionTimeoutMinutes; aggregate([{$currentOp: {allUsers: true, idleCursors: true}}, {$match: {type: \'idleCursor\'}}])', out);
    // 采样两次（同 mt.status()）：getMore（opcounters.getmore，各版本都有）和新开的游标（totalOpened，5.0 起）按每秒算
    var smp = ssSample(a, o, out), mc = (smp.cur.metrics || {}).cursor || {}, op = mc.open || {}, sfx = smp.sfx;
    // 4.4 起会话里打开的游标（新驱动都用会话）不按 cursorTimeoutMillis 回收，会话过期（localLogicalSessionTimeoutMinutes）时才关
    var p = attempt(rawCmd, a, { getParameter: 1, cursorTimeoutMillis: 1, localLogicalSessionTimeoutMinutes: 1 }) || {};
    var tmo = p.ok ? toNum(p.cursorTimeoutMillis) : null, smin = p.ok ? toNum(p.localLogicalSessionTimeoutMinutes) : null;
    var ch = { open: toNum(op.total), noTimeout: toNum(op.noTimeout), pinned: toNum(op.pinned), timedOut: toNum(mc.timedOut), totalOpened: toNum(mc.totalOpened) };
    ch['getMore' + sfx] = smp.at('opcounters.getmore');
    if (mc.totalOpened != null && smp.s2) ch['opened/s'] = smp.at('metrics.cursor.totalOpened');
    ch.cursorTimeout = tmo != null ? durText(tmo / 1000) : null; ch.sessionTimeout = smin != null ? durText(smin * 60) : null;
    headOut(ch, Object.assign({}, o, { cols: null, exclude: null }), out);
    var r;   // mongosh 遇到 ok: 0 会抛异常，老 shell 不会；都转成 {ok: 0, code...}
    try { r = rawCmd(a, { aggregate: 1, pipeline: [{ $currentOp: { allUsers: true, idleCursors: true } }, { $match: match },
      { $sort: { 'cursor.lastAccessDate': 1 } }, { $limit: 1000 }], cursor: { batchSize: 1000 }, maxTimeMS: maxT(o) }); } catch (e) { r = { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    if (r && r.ok && r.cursor && toNum(r.cursor.id)) attempt(rawCmd, a, { killCursors: '$cmd.aggregate', cursors: [r.cursor.id] });   // 别留下自己的游标
    out.push('', paint(o, CYAN, m.cuTitle));
    if (!r || !r.ok) out.push(r && isAuthErr(r) ? m.cuNoPriv : r && r.code === 9 ? m.cuOld : m.cmdFailed('$currentOp', r ? (r.codeName ? r.codeName + ': ' : '') + (r.errmsg || '') : '?'));
    var rows = [], now = Date.now(), noTmo = 0;
    for (var xs = r && r.ok ? r.cursor.firstBatch || [] : [], i = 0; i < xs.length; i++) {
      var x = xs[i], c = x.cursor || {}, fl = [];
      if (c.noCursorTimeout) { fl.push('noTimeout'); noTmo++; }
      if (c.tailable) fl.push('tailable');
      if (c.awaitData) fl.push('awaitData');
      var cc = cleanCmd(c.originatingCommand || {});
      // 经 mongos 时分片上的命令带着 mongos 加的内部字段，去掉，只留客户端发的
      for (var ck = Object.keys(cc), k = 0; k < ck.length; k++) {
        var kk = ck[k], kv = cc[kk];
        if (kk[0] === '_' || /^(shardVersion|databaseVersion|clientOperationKey|runtimeConstants|mayBypassWriteBlocking|fromMongos|fromRouter|needsMerge)$/.test(kk) ||
          (kk === 'singleBatch' && kv === false) || (kk === 'readConcern' && isDoc(kv) && /^implicit/.test(kv.provenance || ''))) delete cc[kk];
        else if (/^(batchSize|cursor|noCursorTimeout|tailable|awaitData)$/.test(kk)) delete cc[kk];   // 游标本身的设置，flags 里有
      }
      if (cc.comment != null) cc = Object.assign({ comment: cc.comment }, cc);   // comment 最能看出是哪个程序，放前面免得被截掉
      rows.push({ cursorId: c.cursorId != null ? numText(c.cursorId) : '', ns: x.ns || '', shard: x.shard || '',
        idleSecs: isDate(c.lastAccessDate) ? Math.max(0, Math.round((now - c.lastAccessDate.getTime()) / 1000)) : '',
        ageSecs: isDate(c.createdDate) ? Math.max(0, Math.round((now - c.createdDate.getTime()) / 1000)) : '',
        docs: toNum(c.nDocsReturned), batches: toNum(c.nBatchesReturned), flags: fl.join(', '), plan: x.planSummary || '',
        command: Object.keys(cc).length ? valText(cc, true, o) : '' });
    }
    rows.sort(function (p1, p2) { return (p2.idleSecs || 0) - (p1.idleSecs || 0); });
    dropBlank(rows, ['shard', 'flags', 'plan']);
    if (rows.length) rowsOut(rows, o, out); else if (r && r.ok) out.push(m.cuNone);
    var notes = [];
    if (toNum(op.noTimeout) > 0) notes.push(m.cuNoTimeout(toNum(op.noTimeout)));
    if (toNum(mc.timedOut) > 0) notes.push(m.cuTimedOut(toNum(mc.timedOut), tmo != null ? durText(tmo / 1000) : '10m 0s'));
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }

  // flow control（4.2 起）：多数派提交点落后超过阈值（flowControlTargetLagSeconds × flowControlThresholdLagPercentage）时，
  // 主节点按票据限制写入。isLaggedCount 是进入限流的次数，isLaggedTimeMicros 只在一段限流结束时才加上；
  // 单个操作等了几次、多久在 currentOp 的 flowControlStats 里
  function flow(opts) {
    var o = dbaOpts(opts, ['votes', 'lagSecs', 'secs', 'waits', 'waitMs']), out = [], m = M(), a = admin();
    var iv = sampleIv(o);
    ensureRs(a, 'mt.flow()');
    cmdLine(o, 'db.serverStatus().flowControl; getParameter flowControl*; rs.status(); currentOp → waitingForFlowControl, flowControlStats' + (iv > 0 ? m.engSampled(iv) : ''), out);
    var smp = ssSample(a, o, out, function (s1) { if (!s1.flowControl) fail(m.flOld); });
    var s1 = smp.s1, s2 = smp.s2, dt = smp.dt, f = smp.cur.flowControl, lagged = !!f.isLagged;
    var p = attempt(rawCmd, a, { getParameter: 1, flowControlTargetLagSeconds: 1, flowControlThresholdLagPercentage: 1 }) || {};
    var tl = p.ok ? toNum(p.flowControlTargetLagSeconds) : null, thr = tl != null && p.ok ? Math.round(tl * toNum(p.flowControlThresholdLagPercentage) * 10) / 10 : null;
    var st = runCmd(a, { replSetGetStatus: 1 }), opt = st.optimes || {}, ms = st.members || [], me = null, pri = null;
    var cfg = (attempt(rawCmd, a, { replSetGetConfig: 1 }) || {}).config || {}, votes = {};
    for (var cm = cfg.members || [], i = 0; i < cm.length; i++) votes[cm[i].host] = cm[i].arbiterOnly ? 'arbiter' : toNum(cm[i].votes);
    for (var j = 0; j < ms.length; j++) if (ms[j].self) me = ms[j];
    pri = rsPrimary(ms);
    var secT = function (x) { return x < 60 ? Math.round(x * 10) / 10 + 's' : durText(x); };
    // 多数派落后多少：主节点最后应用的时间 - 多数派提交点的时间（都是挂钟时间）
    var lag = isDate(opt.lastAppliedWallTime) && isDate(opt.lastCommittedWallTime) && opt.lastCommittedWallTime.getTime() > 0 ?
      Math.max(0, (opt.lastAppliedWallTime.getTime() - opt.lastCommittedWallTime.getTime()) / 1000) : null;
    var fcur = attempt(curOps, a, false, o, opQ(o, { match: [{ $or: [{ waitingForFlowControl: true }, { 'flowControlStats.acquireWaitCount': { $gt: 0 } }] }] })) || {};
    var ops = fcur.inprog || [];
    var waiting = 0, orows = [];
    for (var k = 0; k < ops.length; k++) {
      var x = ops[k], fs = x.flowControlStats || {};
      if (!x.waitingForFlowControl && !(toNum(fs.acquireWaitCount) > 0)) continue;
      if (x.waitingForFlowControl) waiting++;
      orows.push({ opid: x.opid != null ? x.opid : '', secs: toNum(x.secs_running) || 0, op: x.op || '', ns: x.ns || '', client: x.client || x.client_s || '',
        waiting: x.waitingForFlowControl ? true : '', waits: toNum(fs.acquireWaitCount) || 0, waitMs: Math.round((toNum(fs.timeAcquiringMicros) || 0) / 1000) });
    }
    var h = { state: me ? me.stateStr : null, enabled: f.enabled, isLagged: lagged, targetLag: tl != null ? tl + 's' : null, threshold: thr != null ? thr + 's' : null,
      majorityLag: lag != null ? secT(lag) : null, rateLimit: lagged ? toNum(f.targetRateLimit) + '/s' : null };
    if (s2) h['waitMs/s'] = Math.max(0, Math.round((toNum(f.timeAcquiringMicros) - toNum(s1.flowControl.timeAcquiringMicros)) / 1000 / dt));
    h.waitTotal = durText(toNum(f.timeAcquiringMicros) / 1e6); h.laggedCount = toNum(f.isLaggedCount); h.laggedTime = durText(toNum(f.isLaggedTimeMicros) / 1e6);
    h.waitingOps = fcur.partial ? '≥ ' + waiting : waiting;
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 各成员落后主节点多少；有投票权的成员决定多数派提交点
    var rows = [], slow = [], pt = pri && isDate(pri.optimeDate) ? pri.optimeDate.getTime() : null;
    for (var r = 0; r < ms.length; r++) {
      var mb = ms[r], ls = pt != null && isDate(mb.optimeDate) && mb.state !== 7 ? Math.max(0, Math.round((pt - mb.optimeDate.getTime()) / 1000)) : '';
      var vt = votes[mb.name] != null ? votes[mb.name] : '';
      rows.push({ name: mb.name, state: mb.stateStr, votes: vt, lagSecs: ls, self: mb.self ? '*' : '' });
      if (typeof vt === 'number' && vt > 0 && ls !== '' && thr != null && ls >= thr) slow.push(mb.name + ' (' + ls + 's)');
    }
    out.push('', paint(o, CYAN, m.flTitleMembers));
    renderRows(rows, o, out, false, rows.length);
    if (orows.length) {
      orows.sort(function (p1, p2) { return p2.waitMs - p1.waitMs || p2.secs - p1.secs; });
      out.push('', paint(o, CYAN, m.flTitleOps));
      rowsOut(orows, o, out);
    }
    var notes = [];
    if (fcur.partial) notes.push(opPart(fcur.partial));
    if (me && me.state !== 1) notes.push(m.flNotPrimary(me.stateStr));
    else {
      if (f.enabled === false) notes.push(m.flOff);
      // isLagged 是第二次采样那一刻的状态，waitMs/s 是两次之间的：分开说，不从一个推另一个
      var wps = s2 ? h['waitMs/s'] : null;
      if (lagged) {
        notes.push(m.flLagged(lag != null ? secT(lag) : '?', thr != null ? thr + 's' : '?', toNum(f.targetRateLimit)) + (slow.length ? m.flSlow(slow) : '') +
          (wps == null ? '' : wps > 0 ? m.flWaited(wps) : m.flNoWait));
      } else {
        if (wps > 0) notes.push(m.flRecent(wps));
        if (toNum(f.isLaggedCount) > 0) notes.push(m.flHist(toNum(f.isLaggedCount), durText(toNum(f.isLaggedTimeMicros) / 1e6)));
      }
    }
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }

  // 初始同步：replSetGetStatus({initialSync: 1}).initialSyncStatus 只在正在同步的成员上有（3.6 同步完了还留着，4.2 起清掉）。
  // 字节数和剩余时间的估算 4.2 起才有，连不上同步源的时间 4.4 起；同步期间同步源上的写入先存在 local.temp_oplog_buffer
  // 这个节点自己在做初始同步时，还看磁盘：STARTUP2 上只有 local 能执行 dbStats（admin、业务库都报 NotPrimaryOrSecondary，
  // 4.0 / 4.4 / 8.0.4 实测），fsUsedSize / fsTotalSize 是 local 所在的那个文件系统。interval（默认 0，建议 10）再采一次，看磁盘、
  // 缓冲、复制、回放的速度；期间阶段变了、重试了、不再同步、文件系统大小变了，相应的速度不算。
  // 测试注入：_is 是两次 replSetGetStatus({initialSync: 1})，_disk、_buf 是两次 dbStats local、collStats temp_oplog_buffer
  function isPhaseKey(is) { return isDate(is.initialSyncEnd) ? 'done' : isDate(is.syncSourceUnreachableSince) ? 'unreach' : is.initialSyncOplogEnd ? 'apply' : 'copy'; }
  function isCopied(is) {   // 4.4 起有总字节数；之前把各集合复制了的文档数加起来
    if (is.approxTotalBytesCopied != null) return { bytes: true, n: toNum(is.approxTotalBytesCopied) };
    var n = 0, dbs = is.databases || {};
    for (var dk = Object.keys(dbs), i = 0; i < dk.length; i++) {
      if (!isDoc(dbs[dk[i]])) continue;
      for (var ck = Object.keys(dbs[dk[i]]), j = 0; j < ck.length; j++) if (ck[j].indexOf('.') >= 0 && isDoc(dbs[dk[i]][ck[j]])) n += toNum(dbs[dk[i]][ck[j]].documentsCopied) || 0;
    }
    return { bytes: false, n: n };
  }
  function initialSync(opts) {
    var o = dbaOpts(opts, ['docs', 'size', 'pct', 'indexes', 'secs', 'retried']), out = [], m = M(), a = admin(), now = Date.now();
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = 60;   // 失败原因比较长
    var inj = Array.isArray(o._is), iv = o.interval == null ? 0 : inj ? toNum(o.interval) || 0 : sampleIv(o);
    if (!inj) ensureRs(a, 'mt.initialSync()');
    cmdLine(o, 'db.adminCommand({replSetGetStatus: 1, initialSync: 1}).initialSyncStatus; serverStatus().metrics.repl.initialSync; local.temp_oplog_buffer; local dbStats' + (iv > 0 ? m.engSampled(iv) : ''), out);
    var getSt = function (k) { return inj ? o._is[k] || null : runCmd(a, { replSetGetStatus: 1, initialSync: 1 }); };
    var lb = inj ? null : curDb().getSiblingDB('local');
    var getBuf = function (k) {
      var bs = inj ? (o._buf || [])[k] : safe(function () { return collStats(lb, 'temp_oplog_buffer'); });
      return bs && bs.count != null ? { docs: toNum(bs.count), size: toNum(bs.size), storage: bs.storageSize != null ? toNum(bs.storageSize) : null } : null;
    };
    var getDisk = function (k) {   // 没有权限、取不到时 null：只是不显示磁盘
      var r = inj ? (o._disk || [])[k] : attempt(rawCmd, lb, { dbStats: 1 });
      return r && r.ok !== 0 && r.fsTotalSize != null ? { used: toNum(r.fsUsedSize), total: toNum(r.fsTotalSize) } : null;
    };
    var st = getSt(0), is = st.initialSyncStatus, ms = st.members || [], me = {}, others = [];
    for (var i = 0; i < ms.length; i++) {
      if (ms[i].self) me = ms[i];
      else if (ms[i].state === 5) others.push(ms[i].name + (ms[i].syncSourceHost || ms[i].syncingTo ? ' ← ' + (ms[i].syncSourceHost || ms[i].syncingTo) : ''));
    }
    var hist = inj ? null : ((((attempt(rawCmd, a, { serverStatus: 1 }) || {}).metrics || {}).repl || {}).initialSync) || null;
    var since = hist ? 'completed ' + toNum(hist.completed) + ', failedAttempts ' + toNum(hist.failedAttempts) + ', failures ' + toNum(hist.failures) : null;   // 启动以来
    if (!is) {
      headOut({ state: me.stateStr, syncSource: me.syncSourceHost || me.syncingTo || null, sinceStartup: since }, Object.assign({}, o, { cols: null, exclude: null }), out);
      out.push(me.state === 5 ? m.isStarting : m.isNone);
      if (others.length) out.push(m.exNotes([m.isOther(others)]));
      emit(out);
      return;
    }
    // 各库、各集合：databases 里除了 databasesToClone / databasesCloned 是各库，库里键名带点的是集合
    var dbs = is.databases || {}, drows = [], crows = [], cur = [], tot = { c: 0, cc: 0 };
    for (var dk = Object.keys(dbs), j = 0; j < dk.length; j++) {
      var d = dbs[dk[j]];
      if (!isDoc(d)) continue;
      var dsz = 0, dszAll = 0, hasB = false;
      for (var ck = Object.keys(d), k = 0; k < ck.length; k++) {
        var c = d[ck[k]];
        if (ck[k].indexOf('.') < 0 || !isDoc(c)) continue;
        var dc = toNum(c.documentsCopied) || 0, dt = toNum(c.documentsToCopy) || 0, bc = toNum(c.approxBytesCopied), bt = toNum(c.bytesToCopy);
        if (bt != null) { hasB = true; dsz += bc || 0; dszAll += bt; }
        var running = isDate(c.start) && !isDate(c.end);
        if (running) cur.push(ck[k]);
        if (!running && !o.all) continue;
        crows.push({ ns: ck[k], status: running ? 'copying' : isDate(c.end) ? 'done' : 'waiting', docs: dc + ' / ' + dt,
          size: bt != null ? sizeText(bc || 0) + ' / ' + sizeText(bt) : '', pct: bt ? pctText(bc || 0, bt) : dt ? pctText(dc, dt) : '',
          indexes: toNum(c.indexes), secs: c.elapsedMillis != null ? Math.round(toNum(c.elapsedMillis) / 1000) : running ? Math.round((now - c.start.getTime()) / 1000) : '', st: isDate(c.start) ? c.start.getTime() : Infinity });
      }
      tot.c += toNum(d.collections) || 0; tot.cc += toNum(d.clonedCollections) || 0;
      drows.push({ db: dk[j], status: isDate(d.end) ? 'done' : isDate(d.start) ? 'copying' : 'waiting', collections: (toNum(d.clonedCollections) || 0) + ' / ' + (toNum(d.collections) || 0),
        size: hasB ? sizeText(dsz) + ' / ' + sizeText(dszAll) : '', secs: d.elapsedMillis != null ? Math.round(toNum(d.elapsedMillis) / 1000) : isDate(d.start) ? Math.round((now - d.start.getTime()) / 1000) : '' });
    }
    var done = isDate(is.initialSyncEnd), unreach = isDate(is.syncSourceUnreachableSince) ? is.syncSourceUnreachableSince : null;
    var phase = done ? (me.state === 5 ? m.isPhFinishing : m.isPhFinished) : unreach ? m.isPhUnreachable : is.initialSyncOplogEnd ? m.isPhApplying :
      cur.length ? m.isPhCloning(cur) : drows.length ? m.isPhCopy : m.isPhStarting;
    var att = is.initialSyncAttempts || [], failed = toNum(is.failedInitialSyncAttempts) || 0, maxF = toNum(is.maxFailedInitialSyncAttempts);
    var elapsed = is.totalInitialSyncElapsedMillis != null ? toNum(is.totalInitialSyncElapsedMillis) : is.initialSyncElapsedMillis != null ? toNum(is.initialSyncElapsedMillis) :
      isDate(is.initialSyncStart) ? now - is.initialSyncStart.getTime() : null;
    var buf = done ? null : getBuf(0);
    var tb = toNum(is.approxTotalDataSize), cb = toNum(is.approxTotalBytesCopied), rem = toNum(is.remainingInitialSyncEstimatedMillis);
    var h = { state: me.stateStr, phase: phase, syncSource: me.syncSourceHost || me.syncingTo || (att.length ? att[att.length - 1].syncSource : null) || null,
      method: is.method || null, started: isDate(is.initialSyncStart) ? is.initialSyncStart : null, finished: done ? is.initialSyncEnd : null,
      elapsed: elapsed != null ? durText(elapsed / 1000) : null,
      copied: tb != null ? sizeText(cb || 0) + ' / ' + sizeText(tb) + ' (' + (pctText(cb || 0, tb) || '0.0%') + ')' : null,
      remaining: !done && rem != null && !is.initialSyncOplogEnd ? '~' + durText(rem / 1000) : null,
      databases: dbs.databasesCloned != null ? toNum(dbs.databasesCloned) + ' / ' + (toNum(dbs.databasesCloned) + (toNum(dbs.databasesToClone) || 0)) : null,
      collections: drows.length ? tot.cc + ' / ' + tot.c : null,
      oplogStart: is.initialSyncOplogStart ? tsDate(is.initialSyncOplogStart) : null, oplogEnd: is.initialSyncOplogEnd ? tsDate(is.initialSyncOplogEnd) : null,
      appliedOps: toNum(is.appliedOps), fetchedMissingDocs: toNum(is.fetchedMissingDocs) || null,
      oplogBuffer: buf ? buf.docs + ' ops, ' + sizeText(buf.size) + (buf.storage != null ? m.isStorage(sizeText(buf.storage)) : '') : null,
      failedAttempts: failed + (maxF != null ? ' / ' + maxF : ''),
      unreachable: unreach ? m.isSince(durText((now - unreach.getTime()) / 1000)) : toNum(is.totalTimeUnreachableMillis) > 0 ? durText(toNum(is.totalTimeUnreachableMillis) / 1000) : null,
      sinceStartup: since };
    var notes = [], self5 = !done && me.state === 5;
    if (self5) {
      var dk1 = getDisk(0);
      if (dk1) {
        h.disk = m.isDisk(sizeText(dk1.used), sizeText(dk1.total), pctText(dk1.used, dk1.total));
        if (dk1.total > 0 && dk1.used / dk1.total >= 0.9) notes.push(m.isDiskHigh(pctText(dk1.used, dk1.total)));   // 现在就快满了，和趋势分开说
        // 数据可能不在 local 所在的文件系统上：getCmdLineOpts 取不到就不说
        var co = inj ? o._cmdline || null : attempt(rawCmd, a, { getCmdLineOpts: 1 }), sto = co && co.parsed && isDoc(co.parsed.storage) ? co.parsed.storage : {};
        var wt = isDoc(sto.wiredTiger) && isDoc(sto.wiredTiger.engineConfig) ? sto.wiredTiger.engineConfig : {};
        if (sto.directoryPerDB || wt.directoryForIndexes) notes.push(m.isDirs);
      }
      if (iv > 0) {
        if (!inj) sleep(iv * 1000);   // eslint-disable-line no-undef
        var st2 = getSt(1), is2 = st2 && st2.initialSyncStatus, me2 = (st2 && st2.members || []).filter(function (x) { return x.self; })[0] || {};
        var dt = st2 && isDate(st2.date) && isDate(st.date) ? (st2.date - st.date) / 1000 || iv : iv;
        var per = function (x) { return x == null ? null : Math.round(x / dt * 10) / 10; };
        if (!is2 || isDate(is2.initialSyncEnd) || (me2.state != null && me2.state !== 5)) notes.push(m.isSmpGone);
        else if (String(is2.initialSyncStart) !== String(is.initialSyncStart) || (toNum(is2.failedInitialSyncAttempts) || 0) > failed) notes.push(m.isSmpRetry);
        else {
          var dk2 = getDisk(1), b2 = getBuf(1), c1 = isCopied(is), c2 = isCopied(is2), pk1 = isPhaseKey(is), pk2 = isPhaseKey(is2);
          var dGrow = null, ap = toNum(is2.appliedOps) - (toNum(is.appliedOps) || 0);
          if (dk1 && dk2 && dk2.total === dk1.total) dGrow = per(dk2.used - dk1.used);
          else if (dk1 && dk2) notes.push(m.isSmpFs);
          var bGrow = buf && b2 ? per(b2.size - buf.size) : null, cp = c1.bytes === c2.bytes && c2.n >= c1.n ? per(c2.n - c1.n) : null;
          if (dGrow != null) h['diskGrowth/s'] = (dGrow < 0 ? '-' : '') + sizeText(Math.abs(dGrow));
          if (bGrow != null) h['bufferGrowth/s'] = (bGrow < 0 ? '-' : '') + sizeText(Math.abs(bGrow));
          if (cp != null) h[c2.bytes ? 'copied/s' : 'copiedDocs/s'] = c2.bytes ? sizeText(cp) : cp;
          if (ap >= 0) h['appliedOps/s'] = per(ap);
          // 磁盘还能撑多久：只在增长为正时算；不到 1 小时提示（工具阈值），服务端给了预计完成时间时再比一比
          if (dGrow > 0) {
            var run = (dk2.total - dk2.used) / dGrow;
            h.diskRunway = '~' + durText(run);
            if (rem != null && pk2 === 'copy' && run * 1000 < toNum(is2.remainingInitialSyncEstimatedMillis != null ? is2.remainingInitialSyncEstimatedMillis : rem)) notes.push(m.isRunwayEta(durText(run), durText(toNum(is2.remainingInitialSyncEstimatedMillis != null ? is2.remainingInitialSyncEstimatedMillis : rem) / 1000)));
            else if (run < 3600) notes.push(m.isRunwayShort(durText(run)));
          }
          // 进展：阶段变了不判断；复制阶段复制量没动、回放阶段缓冲里有东西却一条也没回放，只说这段时间没看到进展
          var b2docs = b2 ? b2.docs : buf ? buf.docs : 0;
          if (pk1 !== pk2) { h.progress = 'PHASE_CHANGED'; notes.push(m.isPhaseChanged); }
          else if ((pk2 === 'copy' && cp === 0) || (pk2 === 'apply' && ap === 0 && b2docs > 0)) { h.progress = 'NO_PROGRESS_OBSERVED'; notes.push(m.isNoProgress(Math.round(dt))); }
          else if (pk2 === 'copy' || pk2 === 'apply') h.progress = 'progressing';
          if (dGrow != null) notes.push(m.isDiskShared);
        }
      }
    }
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    dropBlank(drows, ['size']);
    out.push('', paint(o, CYAN, m.isTitleDbs));
    if (drows.length) renderRows(drows, o, out, false, drows.length); else out.push(m.isNoDbs);
    if (crows.length) {
      crows.sort(function (p1, p2) { return (p1.status === 'copying' ? 0 : 1) - (p2.status === 'copying' ? 0 : 1) || p1.st - p2.st; });
      for (var q = 0; q < crows.length; q++) delete crows[q].st;
      dropBlank(crows, ['size']);
      out.push('', paint(o, CYAN, o.all ? m.isTitleColls : m.isTitleCopying));
      rowsOut(crows, o, out);
    }
    if (att.length) {
      var arows = [];
      for (var t = 0; t < att.length; t++) {
        var x = att[t];
        arows.push({ attempt: t + 1, secs: x.durationMillis != null ? Math.round(toNum(x.durationMillis) / 1000) : '', status: String(x.status || ''),
          syncSource: x.syncSource || '', retried: x.operationsRetried != null ? toNum(x.operationsRetried) : '' });
      }
      dropBlank(arows, ['retried']);
      out.push('', paint(o, CYAN, m.isTitleAttempts));
      renderRows(arows, o, out, false, arows.length);
    }
    if (failed > 0 && !done) notes.push(m.isFailed(failed, maxF != null ? maxF : '?', att.length ? String(att[att.length - 1].status || '') : ''));
    if (unreach) notes.push(m.isUnreach(h.syncSource || '?', durText((now - unreach.getTime()) / 1000)));
    if (buf && buf.size > 1073741824) notes.push(m.isBuffer(sizeText(buf.size)));
    if (others.length) notes.push(m.isOther(others));
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }

  // 读写关注的各层：服务端默认（getDefaultRWConcern，4.4 起；之前用副本集的 getLastErrorDefaults）、副本集的写关注设置、
  // 当前连接上的设置、serverStatus 里按级别的计数、正在执行的操作带的读写关注。
  // 写关注计数 4.4 起才有，而且要启动参数 reportOpWriteConcernCountersInServerStatus（不能运行时改）；
  // 读关注计数 4.4 及之前是 opReadConcernCounters，5.0 起是 readConcernCounters（分事务内外、没指定时用了哪个默认）。
  // 有仲裁节点时（5.0 起）getDefaultRWConcern 只返回来源 implicit、不返回值，隐含默认是 {w: 1}
  function concern(opts) {
    var o = dbaOpts(opts, ['majority', 'w:0', 'w:1', 'w:2', 'w:3', 'unset', 'local', 'available', 'snapshot', 'linearizable', 'secs']), out = [], m = M(), a = admin();
    cmdLine(o, 'db.adminCommand({getDefaultRWConcern: 1}); rs.conf(); db.getMongo() write / read concern, read preference; serverStatus().opWriteConcernCounters / readConcernCounters; currentOp', out);
    var hl = helloDoc(a), rs = !!hl.setName;
    var rwc = tryCmd(a, { getDefaultRWConcern: 1 }, o);
    if (rwc && !rwc.ok) rwc = null;
    var cfg = rs ? (attempt(rawCmd, a, { replSetGetConfig: 1 }) || {}).config || null : null, st = cfg ? cfg.settings || {} : {};
    var ss = runCmd(a, { serverStatus: 1 }), v50 = Number(String(ss.version || '0').split('.')[0]) >= 5, v44 = verAtLeast(ss.version, 4, 4);
    var gle = isDoc(st.getLastErrorDefaults) ? st.getLastErrorDefaults : null, implicitW1 = false, arbiters = 0;
    for (var cm = cfg ? cfg.members || [] : [], i = 0; i < cm.length; i++) if (cm[i].arbiterOnly) arbiters++;
    var wcText, rcText;
    // 4.4 没有来源字段，但只有设过才返回值，所以就是 global
    if (rwc && rwc.defaultWriteConcern) wcText = valText(rwc.defaultWriteConcern, true, o) + ' (' + (rwc.defaultWriteConcernSource || 'global') + ')';
    else if (rwc && rwc.defaultWriteConcernSource === 'implicit') { wcText = '{w: 1} (implicit)'; implicitW1 = true; }
    else if (gle && !v50) wcText = valText(gle, true, o) + ' (getLastErrorDefaults)';
    else wcText = '{w: 1} ' + m.cnBuiltin;
    if (rwc && rwc.defaultReadConcern) rcText = valText(rwc.defaultReadConcern, true, o) + ' (' + (rwc.defaultReadConcernSource || 'global') + ')';
    else rcText = '{level: local} ' + m.cnBuiltin;
    var h = { defaultWriteConcern: wcText, defaultReadConcern: rcText, defaultsSetAt: rwc && isDate(rwc.updateWallClockTime) ? rwc.updateWallClockTime : null,
      writeConcernModes: isDoc(st.getLastErrorModes) && Object.keys(st.getLastErrorModes).length ? valText(st.getLastErrorModes, true, o) : null,
      majorityJournalDefault: cfg && cfg.writeConcernMajorityJournalDefault != null ? cfg.writeConcernMajorityJournalDefault : null };
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 当前连接：mongosh 认连接串里的 w / readConcernLevel / readPreference；老 shell 只认 setWriteConcern 等设置的
    var cn = curDb().getMongo(), wc = safe(function () { return cn.getWriteConcern ? cn.getWriteConcern() : curDb().getWriteConcern(); });
    var wr = wc && typeof wc.toJSON === 'function' ? wc.toJSON() : wc;
    var rcl = safe(function () { return cn.getReadConcern(); }), rpm = safe(function () { return cn.getReadPrefMode(); }), rpt = safe(function () { return cn.getReadPrefTagSet(); });
    var wd = isDoc(wr) ? prune({ w: wr.w, j: wr.j, wtimeout: wr.wtimeout != null ? wr.wtimeout : wr.wtimeoutMS }) : null;
    out.push('', paint(o, CYAN, m.cnTitleConn));
    headOut({ writeConcern: wd && Object.keys(wd).length ? valText(wd, true, o) : m.cnUnset, readConcern: rcl ? '{level: ' + (isDoc(rcl) ? rcl.level : rcl) + '}' : m.cnUnset,
      readPreference: (rpm || 'primary') + (Array.isArray(rpt) && rpt.length ? ' ' + valText(rpt, true, o) : '') }, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 写关注的计数：每种操作一行；w 是数字的各一列，标签合在一列；没指定的在 5.0 起还分用了全局默认（CWWC）还是隐含默认
    var wcc = ss.opWriteConcernCounters, wrows = [], wkeys = {}, w0 = 0, wsum = function (x) {
      var parts = [];
      if (!isDoc(x)) return parts;
      if (toNum(x.wmajority) > 0) parts.push('majority ' + toNum(x.wmajority));
      for (var nk = Object.keys(x.wnum || {}), q = 0; q < nk.length; q++) if (toNum(x.wnum[nk[q]]) > 0) parts.push('w:' + nk[q] + ' ' + toNum(x.wnum[nk[q]]));
      for (var tk = Object.keys(x.wtag || {}), u = 0; u < tk.length; u++) if (toNum(x.wtag[tk[u]]) > 0) parts.push(tk[u] + ' ' + toNum(x.wtag[tk[u]]));
      return parts;
    };
    out.push('', paint(o, CYAN, m.cnTitleW));
    if (isDoc(wcc)) {
      for (var ok = Object.keys(wcc), j = 0; j < ok.length; j++) {
        var c = wcc[ok[j]];
        if (!isDoc(c)) continue;
        var row = { op: ok[j], majority: toNum(c.wmajority) || 0, nums: {}, tags: [], unset: toNum(c.none) || 0 };
        for (var nk2 = Object.keys(c.wnum || {}), k = 0; k < nk2.length; k++) { row.nums['w:' + nk2[k]] = toNum(c.wnum[nk2[k]]) || 0; wkeys['w:' + nk2[k]] = 1; }
        for (var tk2 = Object.keys(c.wtag || {}), t = 0; t < tk2.length; t++) row.tags.push(tk2[t] + ' ' + toNum(c.wtag[tk2[t]]));
        w0 += row.nums['w:0'] || 0;
        var ni = c.noneInfo || {}, used = [], d1 = wsum(ni.CWWC), d2 = wsum(ni.implicitDefault);
        if (d1.length) used.push('default ' + d1.join(', '));
        if (d2.length) used.push('implicit ' + d2.join(', '));
        row.unsetUsed = used.join('; ');
        wrows.push(row);
      }
      var nkeys = Object.keys(wkeys).sort(function (p1, p2) { return Number(p1.slice(2)) - Number(p2.slice(2)); }), rows = [];
      for (var r = 0; r < wrows.length; r++) {
        var x = wrows[r], rr = { op: x.op, majority: x.majority };
        for (var z1 = 0; z1 < nkeys.length; z1++) rr[nkeys[z1]] = x.nums[nkeys[z1]] || 0;
        rr.tags = x.tags.join(', '); rr.unset = x.unset; rr.unsetUsed = x.unsetUsed;
        rows.push(rr);
      }
      dropBlank(rows, ['tags', 'unsetUsed']);
      renderRows(rows, o, out, false, rows.length);
    } else out.push(v44 ? m.cnNoWcc : m.cnOldWcc);
    // 读关注的计数：5.0 起分事务外 / 事务内；之前只有一行
    var rcc = ss.readConcernCounters, orc = ss.opReadConcernCounters, rrows = [];
    var lvl = function (v) { return isDoc(v) ? (toNum(v.withClusterTime) || 0) + (toNum(v.withoutClusterTime) || 0) : v != null ? toNum(v) : ''; };
    var rsum = function (x, pre) { var parts = []; if (isDoc(x)) for (var lk = Object.keys(x), q = 0; q < lk.length; q++) if (toNum(x[lk[q]]) > 0) parts.push(pre + lk[q] + ' ' + toNum(x[lk[q]])); return parts; };
    if (isDoc(rcc)) {
      var scopes = [['nonTransactionOps', 'outside txn'], ['transactionOps', 'in txn']];
      for (var y = 0; y < scopes.length; y++) {
        var sc = rcc[scopes[y][0]];
        if (!isDoc(sc)) continue;
        var nI = sc.noneInfo || {};
        rrows.push({ scope: scopes[y][1], local: lvl(sc.local), available: lvl(sc.available), majority: lvl(sc.majority), snapshot: lvl(sc.snapshot), linearizable: lvl(sc.linearizable),
          unset: lvl(sc.none), unsetUsed: rsum(nI.CWRC, 'default ').concat(rsum(nI.implicitDefault, 'implicit ')).join(', ') });
      }
    } else if (isDoc(orc)) {
      rrows.push({ scope: 'all', local: lvl(orc.local), available: lvl(orc.available), majority: lvl(orc.majority), snapshot: lvl(orc.snapshot), linearizable: lvl(orc.linearizable), unset: lvl(orc.none) });
    }
    out.push('', paint(o, CYAN, m.cnTitleR));
    if (rrows.length) { dropBlank(rrows, ['available', 'snapshot', 'linearizable', 'unsetUsed']); renderRows(rrows, o, out, false, rrows.length); } else out.push(m.cnNoRcc);
    // 正在执行、自己指定了读写关注的操作
    var ccur = attempt(curOps, a, false, o, opQ(o, { match: [{ $or: [{ 'command.writeConcern': { $exists: true } }, { 'command.readConcern': { $exists: true } }] }] })) || {};
    var ops = ccur.inprog || [], orows = [];
    for (var e = 0; e < ops.length; e++) {
      var op = ops[e], cmd = op.command || {};
      if (isSelfOp(cmd) || !(op.client || op.client_s)) continue;
      var rcv = isDoc(cmd.readConcern) && !/^implicit/.test(cmd.readConcern.provenance || '') ? cmd.readConcern : null;
      if (!cmd.writeConcern && !rcv) continue;
      orows.push({ opid: op.opid != null ? op.opid : '', secs: toNum(op.secs_running) || 0, op: op.op || '', ns: op.ns || '', client: op.client || op.client_s || '',
        writeConcern: cmd.writeConcern ? valText(cleanCmd(cmd.writeConcern), true, o) : '', readConcern: rcv ? valText(cleanCmd(rcv), true, o) : '' });
    }
    if (orows.length) { out.push('', paint(o, CYAN, m.cnTitleOps)); rowsOut(orows, o, out); }
    var notes = [];
    if (ccur.partial) notes.push(opPart(ccur.partial));
    if (implicitW1) notes.push(m.cnImplicitW1(arbiters));
    if (w0 > 0) notes.push(m.cnW0(w0));
    if (cfg && cfg.writeConcernMajorityJournalDefault === false) notes.push(m.cnNoJournal);
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }

  // 成员表：各成员的延迟（相对主节点的回放位置）。interval ≥ 5（建议 10）时开头、结尾各取一次 rs.status()，算延迟的变化：
  // optimeDate 只到秒，太短的间隔算出来全是噪声。远端成员的位置来自心跳，两次之间心跳没更新、状态 / 同步源变了、重启了、
  // 换主或 term 变了、位置倒退了，趋势写 UNKNOWN。延迟成员按 excessLag = 延迟 − 配置的延迟算（要读一次 rs.conf()）。
  // 余量（margin）：成员的位置 − 它的同步源 oplog 最早一条；只能读这个节点自己的 oplog，所以只算同步源是这个节点的成员。
  // 8.0 起有 optimeWritten（已写进成员自己的 oplog）就按它算（marginSource: written），否则按回放位置（applied，保守）。
  // 不预测多久掉出窗口：窗口的起点移动多快取决于写入量。rs.status() 里没有延迟设置（4.0、8.0.4 实测），采样时读一次 rs.conf()；
  // 不采样时只在有成员的余量不到窗口一半、要分清是不是延迟成员时才读。
  // 测试注入：_status / _status2 两次 rs.status()，_members 配置，_first 两次 oplog 最早一条的秒数，_last oplog 最新一条的秒数
  function repl(opts) {
    var o = dbaOpts(opts, ['lagSecs', 'pingMs', 'lagChange/s', 'targetDelay', 'excessLag', 'marginChange/s']), out = [], m0 = M(), rp = m0.rp;
    var a = admin(), iv = sampleIv(o), inj = isDoc(o._status), trend = inj ? isDoc(o._status2) : iv >= 5;
    ensureRs(a, 'mt.repl()');
    cmdLine(o, 'rs.status(); local.oplog.rs first / last; db.serverStatus().metrics.repl; rs.conf()' + (trend ? '' : rp.cfgWhen) + (iv > 0 ? m0.engSampled(iv) : ''), out);
    var st = inj ? o._status : runCmd(a, { replSetGetStatus: 1 });   // _status：测试用，直接给 rs.status()
    var ms = st.members || [], me = ms.filter(function (x) { return x.self; })[0] || {};
    var firstSec = function (k) {
      if (Array.isArray(o._first)) return o._first[k] != null ? toNum(o._first[k]) : null;
      var f = attempt(oplogEdge, 1, o); return f ? tsParts(f.ts)[0] : null;
    };
    var f1 = firstSec(0), last = inj ? (o._last != null ? { ts: Timestamp(toNum(o._last), 1) } : null) : attempt(oplogEdge, -1, o);
    // 采样：从节点上和拉取 / 回放的速度一起采（ssSample 会等 interval 秒），其他节点只等
    var smp = null, st2 = null, f2 = null;
    if (trend) {
      if (!inj && me.state === 2) smp = ssSample(a, o, out);
      else if (!inj) sleep(iv * 1000);   // eslint-disable-line no-undef
      st2 = inj ? o._status2 : runCmd(a, { replSetGetStatus: 1 });
      f2 = firstSec(1);
    }
    // 各成员设定的延迟（按 _id）；rs.conf() 读不到时是 null。只读一次
    var dlMemo;
    var delays = function () {
      if (dlMemo !== undefined) return dlMemo;
      var c = o._members || (inj ? null : ((attempt(rawCmd, a, { replSetGetConfig: 1 }) || {}).config || {}).members);
      dlMemo = Array.isArray(c) && c.length ? {} : null;
      if (dlMemo) c.forEach(function (x) { var d = rsDelay(x); if (d > 0) dlMemo[String(x._id)] = d; });
      return dlMemo;
    };
    var delayOf = trend ? delays() || {} : {};
    var cur = st2 || st, ms2 = cur.members || [];
    var refOf = function (s1) {   // 主节点的位置（毫秒）；没有主节点时用最新的成员
      var r = { t: null, id: null };
      var p0 = rsPrimary(s1.members || []); if (p0 && isDate(p0.optimeDate) && p0.optimeDate.getTime() > 0) { r.t = p0.optimeDate.getTime(); r.id = p0._id; }
      if (r.t === null) (s1.members || []).forEach(function (x) { if (isDate(x.optimeDate) && x.optimeDate.getTime() > 0 && (r.t === null || x.optimeDate.getTime() > r.t)) r.t = x.optimeDate.getTime(); });
      return r;
    };
    var lagOf = function (r, x) { return isDate(x.optimeDate) && x.optimeDate.getTime() > 0 && r.t !== null ? Math.max(0, Math.round((r.t - x.optimeDate.getTime()) / 1000)) : null; };
    var posOf = function (x) {   // 余量用的位置（秒）和来源
      var w = isDoc(x.optimeWritten) && x.optimeWritten.ts != null ? tsParts(x.optimeWritten.ts)[0] : isDate(x.optimeWrittenDate) ? Math.floor(x.optimeWrittenDate.getTime() / 1000) : null;
      if (w != null && w > 0) return { s: w, src: 'written' };
      var ap = isDoc(x.optime) && x.optime.ts != null ? tsParts(x.optime.ts)[0] : isDate(x.optimeDate) ? Math.floor(x.optimeDate.getTime() / 1000) : null;
      return ap != null && ap > 0 ? { s: ap, src: 'applied' } : null;
    };
    var selfName = me.name, srcOf = function (x) { return x.syncSourceHost || x.syncingTo || ''; };
    var marginOf = function (x, fs) { var p = posOf(x); return p && fs != null && srcOf(x) === selfName ? { secs: Math.max(0, p.s - fs), src: p.src } : null; };
    var r1 = refOf(st), r2 = st2 ? refOf(st2) : null, dt = st2 && isDate(st2.date) && isDate(st.date) ? (st2.date - st.date) / 1000 || iv : iv;
    var byId1 = {}; ms.forEach(function (x) { byId1[String(x._id)] = x; });
    var termOk = !st2 || st.term == null || st2.term == null || toNum(st.term) === toNum(st2.term);
    var mins = [], elsewhere = [], stale = [], anyTrend = false;
    headOut({ set: cur.set, date: cur.date }, Object.assign({}, o, { cols: null, exclude: null }), out);
    var rows = ms2.map(function (x) {
      var lag = lagOf(r2 || r1, x), mg = marginOf(x, st2 ? f2 : f1);
      var row = { name: x.name, state: x.stateStr, health: x.health, lagSecs: lag != null ? lag : '', optime: isDate(x.optimeDate) && x.optimeDate.getTime() > 0 ? x.optimeDate : '',
        syncSource: srcOf(x), pingMs: x.pingMs != null ? toNum(x.pingMs) : '', lastHeartbeat: isDate(x.lastHeartbeat) ? x.lastHeartbeat : '', self: x.self ? '*' : '' };
      if (mg) { row.margin = durText(mg.secs) + ' (' + mg.src + ')'; mins.push([mg.secs, x.name, mg.src]); }   // 括号里是 marginSource
      else { row.margin = ''; if (!x.self && srcOf(x) && srcOf(x) !== selfName && x.state !== 7) elsewhere.push(x.name + ' ← ' + srcOf(x)); }
      var why = String(x.infoMessage || '') + ' ' + String(x.lastHeartbeatMessage || '');
      if (x.state === 3 && /stale/i.test(why)) stale.push(x.name + ': ' + why.trim());
      if (trend) {
        var d = delayOf[String(x._id)] || 0, x1 = byId1[String(x._id)], l1 = x1 ? lagOf(r1, x1) : null, ex2 = lag != null ? Math.max(0, lag - d) : null, ex1 = l1 != null ? Math.max(0, l1 - d) : null;
        row.targetDelay = d ? durText(d) : ''; row.excessLag = d && ex2 != null ? ex2 : '';
        var hbOk = x.self || !x1 || (isDate(x.lastHeartbeatRecv) && isDate(x1.lastHeartbeatRecv) && x.lastHeartbeatRecv > x1.lastHeartbeatRecv) || (isDate(x.lastHeartbeat) && isDate(x1.lastHeartbeat) && x.lastHeartbeat > x1.lastHeartbeat);
        var p1 = x1 && isDate(x1.optimeDate) ? x1.optimeDate.getTime() : null, p2 = isDate(x.optimeDate) ? x.optimeDate.getTime() : null;
        var ok = x1 && ex1 != null && ex2 != null && toNum(x.health) === 1 && toNum(x1.health) === 1 && x.stateStr === x1.stateStr && srcOf(x) === srcOf(x1) &&
          !(x.uptime != null && x1.uptime != null && toNum(x.uptime) < toNum(x1.uptime)) && hbOk && r1.id === r2.id && termOk && !(p1 !== null && p2 !== null && p2 < p1);
        if (x.state === 1 || x.state === 7) { row['lagChange/s'] = ''; row.trend = ''; row.catchUpIn = ''; }
        else if (!ok) { row['lagChange/s'] = ''; row.trend = 'UNKNOWN'; row.catchUpIn = ''; }
        else {
          var dd = ex2 - ex1; anyTrend = true;
          row['lagChange/s'] = Math.round(dd / dt * 100) / 100;
          row.trend = Math.abs(dd) <= 1 ? 'STABLE' : dd < 0 ? 'CATCHING_UP' : 'FALLING_BEHIND';
          row.catchUpIn = row.trend === 'CATCHING_UP' && ex2 > 0 ? '~' + durText(ex2 / (-dd / dt)) : '';
        }
        var mg1 = x1 ? marginOf(x1, f1) : null;
        row['marginChange/s'] = mg && mg1 && ok && mg.src === mg1.src ? Math.round((mg.secs - mg1.secs) / dt * 100) / 100 : '';
      }
      return row;
    });
    // 采样时列多：没指定 cols / exclude 就不列 health、optime、pingMs、lastHeartbeat（lagSecs、trend 已经够看），免得表格换成竖排
    if (trend && !(opts && typeof opts === 'object' && (opts.cols != null || opts.exclude != null))) rows.forEach(function (r) { delete r.health; delete r.optime; delete r.pingMs; delete r.lastHeartbeat; });
    dropBlank(rows, ['margin', 'targetDelay', 'excessLag', 'catchUpIn', 'marginChange/s']);
    rowsOut(rows, o, out);
    var pre = { smp: smp, f: f1 != null ? { s: f1 } : null, l: last, mins: mins, elsewhere: elsewhere, notes: [], delays: delays };
    if (stale.length) pre.notes.push(rp.stale(stale));
    if (trend && !termOk) pre.notes.push(rp.termChanged);
    if (trend && r2 && r1.t !== null && r1.t === r2.t && rows.some(function (r) { return r.trend; })) pre.notes.push(rp.idle);
    if (rows.some(function (r) { return r.catchUpIn; })) pre.notes.push(rp.catchUp);
    if (trend && rows.some(function (r) { return r.trend === 'UNKNOWN'; })) pre.notes.push(rp.trendUnknown);
    if (trend && anyTrend) pre.notes.push(rp.trendRes(Math.round(dt)));
    replPipeline(a, cur, rows, o, out, pre);
    emit(out);
  }
  function replPipeline(a, st, rows, o, out, pre) {
    var m = M(), rp = m.rp, notes = [], ms = st.members || [], me = ms.filter(function (x) { return x.self; })[0] || {};
    out.push('', paint(o, CYAN, '── ' + rp.title + ' ──'));
    var sec = function (x) { var t = isDoc(x) && x.ts != null ? x.ts : x; return t != null && typeof t === 'object' ? tsParts(t)[0] : null; };
    var opt = st.optimes || {}, ap = sec(opt.appliedOpTime), lc = sec(opt.lastCommittedOpTime), h = { state: me.stateStr || '' };
    if (ap != null && lc != null && me.state === 1) h.majorityLagSecs = Math.max(0, ap - lc);   // 从节点上提交点可能比它回放的还新，没有意义
    // oplog 窗口（这个节点的）和余量：最慢的成员还差多久就会掉出窗口
    var win = pre.f && pre.l ? Math.max(0, tsParts(pre.l.ts)[0] - pre.f.s) : null;
    var maxLag = rows.reduce(function (mx, r) { return typeof r.lagSecs === 'number' && r.lagSecs > mx ? r.lagSecs : mx; }, 0);
    if (win != null) { h.oplogWindow = durText(win); h.maxLagSecs = maxLag; }
    // 表头的余量：从这个节点同步的成员里最小的那个，带上算了几个、几个的同步源在别的节点（那些要到同步源上看）
    var mins = pre.mins.slice().sort(function (p, q) { return p[0] - q[0]; });
    if (mins.length) h.margin = durText(mins[0][0]) + rp.marginCov(mins[0][1], mins.length, pre.elsewhere.length);
    if (me.state === 2) {
      var smp = pre.smp || ssSample(a, o, out), sfx = smp.sfx, R = 'metrics.repl.';
      var path = function (doc, k) { var v = doc; for (var ks = (R + k).split('.'), i = 0; i < ks.length && v != null; i++) v = v[ks[i]]; return v == null ? null : toNum(v); };
      var at = function (k) { return smp.at(R + k); }, g = function (k) { return path(smp.cur, k); };
      var avg = function (num, ms2) { var n = at(num), t = at(ms2); return n > 0 && t != null ? Math.round(t / n * 100) / 100 : null; };
      h['fetchedOps' + sfx] = at('network.ops'); h['fetched' + sfx] = sizeText(at('network.bytes'));
      h['getMores' + sfx] = at('network.getmores.num'); h.getMoreAvgMs = avg('network.getmores.num', 'network.getmores.totalMillis');
      h['appliedOps' + sfx] = at('apply.batchSize'); h['applyBatches' + sfx] = at('apply.batches.num'); h.applyBatchAvgMs = avg('apply.batches.num', 'apply.batches.totalMillis');
      var bufs = g('buffer.write.maxSizeBytes') != null ? [['writeBuffer', 'buffer.write'], ['applyBuffer', 'buffer.apply']] : [['buffer', 'buffer']], full = 0, cnt = 0, cnt1 = 0;
      bufs.forEach(function (b) {
        var c = g(b[1] + '.count'), sz = g(b[1] + '.sizeBytes'), mx = g(b[1] + '.maxSizeBytes');
        if (c == null) return;
        h[b[0]] = c + ' ops, ' + sizeText(sz) + (mx ? ' / ' + sizeText(mx) + ' (' + pctText(sz, mx) + ')' : '');
        if (mx) full = Math.max(full, sz / mx * 100);
        cnt += c; cnt1 += path(smp.s1, b[1] + '.count') || 0;
      });
      if (smp.s2) h['bufferGrowth/s'] = Math.round((cnt - cnt1) / smp.dt * 10) / 10;
      headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
      var fo = h['fetchedOps' + sfx] || 0, ao = h['appliedOps' + sfx] || 0, myLag = (rows.filter(function (r) { return r.self; })[0] || {}).lagSecs;
      // 三种情况分开说：buffer 在涨（回放慢）；buffer 里有东西但一条也没回放、也不涨（这个节点卡住了，8.0 上拉取也会跟着停）；
      // 落后了 buffer 却是空的（拉取跟不上）。实测 fsyncLock 从节点：4.0 是第一种，8.0 是第二种
      var stalled = smp.s2 && ao === 0 && cnt > 0 && !(h['bufferGrowth/s'] > 0);
      if (smp.s2 && h['bufferGrowth/s'] > 0 && fo > ao) notes.push(rp.applySlow(h['bufferGrowth/s']));
      else if (stalled) notes.push(rp.applyStalled(cnt));
      if (full >= 80) notes.push(rp.bufFull(Math.round(full) + '%'));
      var src = me.syncSourceHost || me.syncingTo || '';
      if (!src) notes.push(rp.noSource);
      else if (smp.s2 && !stalled && cnt === 0 && typeof myLag === 'number' && myLag >= 10) notes.push(rp.fetchSlow(durText(myLag), src));
    } else {
      headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
      notes.push(me.state === 1 ? rp.onPrimary : rp.notSecondary(me.stateStr || '?'));
    }
    // 余量不到窗口的一半的成员，逐个看。非延迟成员落后 1 分钟以上时提示（刚建的副本集窗口只有几秒，空闲时的延迟不算）。
    // 延迟成员本来就落后设定的时间，分开看两件事：设定的延迟占了窗口的多少（容量），超出设定的部分（excessLag，复制没跟上）；
    // 不凭余量小就说延迟占了窗口的大部分。余量按回放位置（applied）算时是保守估算，写明
    var risky = win != null ? mins.filter(function (p) { return p[0] < win / 2; }) : [];
    if (risky.length) {
      var dl = pre.delays(), idOf = {}, lagOf = {};
      ms.forEach(function (x) { idOf[x.name] = String(x._id); });
      rows.forEach(function (r) { lagOf[r.name] = r.lagSecs; });
      risky.forEach(function (p) {
        var lag = lagOf[p[1]], d = dl ? dl[idOf[p[1]]] || 0 : null, cons = p[2] === 'applied' ? rp.marginApplied : '';
        if (typeof lag !== 'number') return;
        if (d > 0) {
          if (d >= win / 2) notes.push(rp.delayCap(p[1], durText(d), durText(win), pctText(d, win)));
          if (lag - d >= 60) notes.push(rp.marginDelayed(p[1], durText(d), durText(lag - d), durText(p[0]), durText(win)) + cons);
        } else if (lag >= 60) notes.push(rp.margin(p[1], durText(p[0]), durText(win)) + (d === null ? rp.marginNoCfg : '') + cons);
      });
    }
    if (pre.elsewhere.length) notes.push(rp.elsewhere(pre.elsewhere));
    notes = pre.notes.concat(notes);
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
  }

  function dbs(opts) {
    var o = dbaOpts(opts, ['disk']), out = [];
    cmdLine(o, 'db.adminCommand({listDatabases: 1})', out);
    var r = runCmd(admin(), { listDatabases: 1 }, o);
    var rows = (r.databases || []).map(function (d) { return { name: d.name, disk: sizeText(d.sizeOnDisk), empty: !!d.empty }; });
    rows.sort(function (x, y) { return x.name < y.name ? -1 : x.name > y.name ? 1 : 0; });
    rowsOut(rows, o, out);
    if (r.totalSize != null) out.push(M().total(sizeText(r.totalSize)));
    emit(out);
  }

  // 库里的集合名（跳过视图）
  function collNames(d, o) {
    var infos;
    if (overBudget(o)) { enumCut(o, d.getName()); return []; }
    try { infos = collInfos(d, null, o); } catch (e) {
      if (isAuthErr(e)) fail(M().unauthorized('listCollections'));
      throw e;
    }
    if (infos.partial) enumCut(o, d.getName());
    return pluck(infos.filter(function (i) { return i.type !== 'view'; }), 'name');
  }
  function isDbHandle(x) { return !!x && typeof x === 'object' && typeof x.getCollectionInfos === 'function' && typeof x.getSiblingDB === 'function'; }
  function colls(dbName, opts) {
    if (dbName && typeof dbName === 'object' && !isDbHandle(dbName)) { opts = dbName; dbName = null; }
    // logical = 未压缩的数据量（BSON），disk = 磁盘上占的（压缩后）
    if (opts && typeof opts === 'object' && opts.file != null) { collsFile(isDbHandle(dbName) ? dbName : dbName ? curDb().getSiblingDB(String(dbName)) : null, opts); return; }
    var o = dbaOpts(opts, ['avgDoc', 'logical', 'disk', 'indexDisk']), out = [];
    if (!pressureGuard(o, out, 'colls', -1, null)) { emit(out); return; }   // 压力大时不执行
    var d = isDbHandle(dbName) ? dbName : dbName ? curDb().getSiblingDB(String(dbName)) : curDb();
    var dn = d.getName();
    cmdLine(o, "db.getSiblingDB(" + jsStr(dn) + ").getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}])", out);
    var rows = [], to = walkOpts(o), ks = collNames(d, to), go = walker(to, ks.length);
    for (var i = 0; i < ks.length && go(i); i++) {
      var name = ks[i];
      var info = { name: name };
      var s = collStats(d, info.name, to);
      rows.push({
        row: {
          // avgDoc = 逻辑大小 / 条数：经 mongos 时是各分片加起来再除，按条数加权；空集合留空
          name: info.name, count: s ? s.count : '', avgDoc: s && s.count > 0 ? sizeText(s.size / s.count) : '', logical: s ? sizeText(s.size) : '', disk: s ? sizeText(s.storageSize) : '',
          indexes: s ? s.nindexes : '', indexDisk: s ? sizeText(s.totalIndexSize) : ''
        },
        w: s ? s.storageSize + s.totalIndexSize : -1
      });
    }
    rows.sort(function (x, y) { return y.w - x.w || (x.row.name < y.row.name ? -1 : 1); });
    rowsOut(pluck(rows, 'row'), o, out);
    walkNotes(to, out);
    emit(out);
  }

  // ─── 文件 → 集合：mt.colls({file: ...})。输入可以是一个文件名、数组，或贴进来的 ls / du 输出（按空白、逗号拆开，
  // 拆出多个时只留像数据文件名的）。去掉 .wt 和路径前缀后，和 ident 相等，或一方是另一方以 / 隔开的结尾就算对上
  // （directoryPerDB 时 /data/db/shop/index/9-….wt 对上 shop/index/9-…，在目录里 ls 出的 9-….wt 也对得上）。
  // 6.0 起一条 $listCatalog（服务端 $match 只留要找的；不打开数据文件，1 万个集合 18 ms，8.0.4 实测），要 readAnyDatabase 或 backup；
  // 之前的版本或没有权限时逐个集合 $collStats，和 mt.cache() 一样受压力保护、maxColls、budgetMs、打开文件数保护，都找到了就停。
  // 不是集合的文件（WiredTiger 自己的、日志）不发命令，直接写说明。mongos 上不能用：文件在某个节点的磁盘上
  var WT_FILES = { 'WiredTiger.wt': 'wt', 'WiredTiger.turtle': 'turtle', 'WiredTiger.lock': 'lock', 'WiredTiger': 'ver', 'WiredTigerHS.wt': 'hs', 'WiredTigerLAS.wt': 'las',
    '_mdb_catalog.wt': 'catalog', 'sizeStorer.wt': 'sizer', 'mongod.lock': 'mlock', 'storage.bson': 'sbson', 'journal': 'journal', 'diagnostic.data': 'ftdc', '_tmp': 'tmpdir' };
  var IDENT_RE = /(^|\/)((collection|index)[-/])?\d+--?\d+$/;
  function fileKey(s) { return String(s).replace(/\\/g, '/').replace(/^(statistics:)?table:/, '').replace(/\.wt$/, '').replace(/\/+$/, ''); }
  function wtFileOf(s) {
    var base = String(s).replace(/\\/g, '/').replace(/\/+$/, '').replace(/^.*\//, '');
    if (WT_FILES[base]) return WT_FILES[base];
    if (/^WiredTiger(Log|PreplogCopy|Preplog|TmplogCopy)\.\d+$/.test(base)) return 'log';
    if (/^metrics\.(\d|interim)/.test(base)) return 'ftdc';
    if (/^internal-\d+--?\d+(\.wt)?$/.test(base)) return 'tmp';
    return null;
  }
  function fileArgs(v) {
    var list = Array.isArray(v) ? v : [v], toks = [], keep = [], skipped = [];
    list.forEach(function (x) { String(x == null ? '' : x).split(/[\s,]+/).forEach(function (t) { t = t.replace(/^['"]+|['"]+$/g, ''); if (t && t !== '.' && t !== '..') toks.push(t); }); });
    toks.forEach(function (t) {
      // 只有一个时照原样查；多个（贴的 ls -l、du 输出）时去掉大小、日期、权限这些
      if (toks.length === 1 || /\.wt$/.test(t) || IDENT_RE.test(fileKey(t)) || wtFileOf(t)) keep.push(t); else skipped.push(t);
    });
    var seen = {}, out = [];
    keep.forEach(function (t) { var k = fileKey(t); if (!seen[k]) { seen[k] = true; out.push({ raw: t, key: k, hit: null }); } });
    return { files: out, skipped: skipped };
  }
  function fileMatch(key, ident) {
    if (!ident) return false;
    return key === ident || key.slice(-ident.length - 1) === '/' + ident || ident.slice(-key.length - 1) === '/' + key;
  }
  function reQuote(s) { return String(s).replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }
  function collsFile(d, opts) {
    var o = dbaOpts(opts, []), out = [], m = M(), a = admin();
    if (typeof o.file !== 'string' && !Array.isArray(o.file)) fail(m.clFileNone);
    var args = fileArgs(o.file), files = args.files;
    if (!files.length) fail(m.clFileNone);
    if (helloDoc(a).msg === 'isdbgrid') fail(m.clFileMongos);
    var want = files.filter(function (f) {
      var w = wtFileOf(f.raw);
      if (w) f.hit = { kind: 'internal', note: m.clWt[w] };
      return !w;
    });
    var left = function () { return want.filter(function (f) { return !f.hit; }); };
    var mark = function (ns, kind, index, ident) {
      left().forEach(function (f) { if (fileMatch(f.key, ident)) f.hit = { ns: ns, kind: kind, index: index, ident: ident }; });
    };
    var how = '', notes = [], to = walkOpts(o), walked = false;
    if (want.length && !pressureGuard(o, out, 'colls', -1, null)) { emit(out); return; }   // 压力大时不执行
    if (want.length && verAtLeast(srvVer(), 6, 0)) {
      // 每个要找的：它的各级结尾（对上完整路径）用 $in，比它长的 ident（只给了文件名）用正则
      var ins = [], res = [];
      want.forEach(function (f) { var p = f.key.split('/'); for (var i = 0; i < p.length; i++) ins.push(p.slice(i).join('/')); res.push(reQuote(f.key)); });
      var re = '/(' + res.join('|') + ')$', pl = [{ $listCatalog: {} }];
      if (d) pl.push({ $match: { db: d.getName() } });
      pl.push({ $project: { db: 1, name: 1, ident: 1, idx: { $objectToArray: '$idxIdent' } } },
        { $match: { $or: [{ ident: { $in: ins } }, { 'idx.v': { $in: ins } }, { ident: { $regex: re } }, { 'idx.v': { $regex: re } }] } });
      var cat = null;
      try { cat = cursorAll(a, { aggregate: 1, pipeline: pl, cursor: {} }, o); } catch (e) {
        if (e && e.mtTimeout) throw e;
        notes.push(m.clNoCatalog(isAuthErr(e) ? m.clCatalogAuth : errText(e).slice(0, 120)));
      }
      if (cat) {
        how = "db.getSiblingDB('admin').aggregate([{$listCatalog: {}}" + (d ? ', {$match: {db: ' + jsStr(d.getName()) + '}}' : '') + ', {$match: ident / idxIdent}])';
        cat.forEach(function (c) {
          var ns = c.db + '.' + c.name;
          mark(ns, 'collection', '', c.ident);
          (c.idx || []).forEach(function (p) { mark(ns, 'index', p.k, p.v); });
        });
      }
    }
    if (left().length && !how) {
      walked = true;
      how = (d ? 'db.getSiblingDB(' + jsStr(d.getName()) + ')' : 'every db') + ': each collection aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger.uri / indexDetails.*.uri, until all found';
      var inv = inventory(d ? [d] : dbsOf(dbNames(o)), Object.assign(to, { authSkip: true })), go = walker(to, inv.length);
      for (var j = 0; j < inv.length && left().length && go(j); j++) {
        var ns = inv[j].d.getName() + '.' + inv[j].info.name;
        (aggArr(inv[j].d.getCollection(inv[j].info.name), [{ $collStats: { storageStats: {} } }], to, 'cs') || []).forEach(function (x) {
          var st = x.storageStats || {}, det = st.indexDetails || {};
          mark(ns, 'collection', '', identOf((st.wiredTiger || {}).uri));
          Object.keys(det).forEach(function (k) { mark(ns, 'index', k, identOf((det[k] || {}).uri)); });
        });
      }
    }
    if (how) cmdLine(o, how, out);
    var rows = files.map(function (f) {
      var h = f.hit || {};
      return { file: f.raw, ns: h.ns || '', kind: h.kind || '', index: h.index || '', note: h.note || (f.hit ? '' : m.clMiss) };
    });
    rowsOut(rows, Object.assign({}, o, { maxCol: 0 }), out);   // 文件名、集合名要能整个复制，不截断
    if (walked) walkNotes(to, out);
    if (args.skipped.length) notes.push(m.clSkipped(args.skipped.length, args.skipped.slice(0, 5).join(' ') + (args.skipped.length > 5 ? ' …' : '')));
    var miss = left().length;
    if (miss) {
      var me = helloDoc(a).me || '';
      notes.push(m.clMissWhy(miss, me, walked && to.track && to.track.limited ? m.clMissCut : '', srvVer()));
    }
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
    emit(out);
  }

  function collExists(d, n) { return collInfos(d, { name: n }).length > 0; }
  function resolveColl(x) {
    if (x && typeof x === 'object' && typeof x.getIndexes === 'function' && typeof x.getDB === 'function') {
      if (!collExists(x.getDB(), x.getName())) fail(M().noColl(x.getFullName()));
      return x;
    }
    if (typeof x !== 'string' || !x) fail(M().needColl);
    var cur = curDb();
    if (collExists(cur, x)) return cur.getCollection(x);
    var i = x.indexOf('.');
    if (i > 0) {
      var d2 = cur.getSiblingDB(x.slice(0, i)), n2 = x.slice(i + 1);
      if (collExists(d2, n2)) return d2.getCollection(n2);
    }
    fail(M().noColl(cur.getName() + '.' + x));
  }
  // $indexStats：每个索引自 since 以来被用了几次；经 mongos 时每个分片一条，加起来
  function indexUsage(c, o) {
    var usage = {};
    for (var ks = (aggArr(c, [{ $indexStats: {} }], o, 'use') || []), i = 0; i < ks.length; i++) {
      var x = ks[i];
      var u = usage[x.name] || (usage[x.name] = { ops: 0, since: null });
      u.ops += toNum(x.accesses && x.accesses.ops) || 0;
      var since = x.accesses && x.accesses.since;
      if (isDate(since) && (!u.since || since < u.since)) u.since = since;
    }
    return usage;
  }
  function indexFlags(ix, o) {
    var flags = [];
    if (ix.unique) flags.push('unique');
    if (ix.sparse) flags.push('sparse');
    if (ix.expireAfterSeconds != null) flags.push('ttl=' + toNum(ix.expireAfterSeconds) + 's');
    if (ix.partialFilterExpression) flags.push('partial=' + valText(ix.partialFilterExpression, true, o));
    if (ix.hidden) flags.push('hidden');
    if (ix.collation && ix.collation.locale) flags.push('collation=' + ix.collation.locale);
    return flags.join(', ');
  }
  function idx(coll, opts) {
    var o = dbaOpts(opts, ['disk']), out = [];
    var c = resolveColl(coll), d = c.getDB(), cn = c.getName();
    cmdLine(o, "db.getSiblingDB(" + jsStr(d.getName()) + ").getCollection(" + jsStr(cn) + ").getIndexes(); aggregate([{$indexStats: {}}])", out);
    var ixs = idxList(c, o);
    var usage = indexUsage(c, o);
    var csDocs = aggArr(d.getCollection(cn), [{ $collStats: { storageStats: {} } }], o, 'cs'), cs = collStatsOf(csDocs);
    var rows = ixs.map(function (ix) {
      var u = usage[ix.name];
      return {
        name: ix.name, key: valText(ix.key, true, o), disk: cs ? sizeText(cs.indexSizes[ix.name]) : '',
        ops: u ? u.ops : '', since: u && u.since ? u.since : '', options: indexFlags(ix, o)
      };
    });
    rowsOut(rows, o, out);
    idxFiles(csDocs, pluck(ixs, 'name'), o, out);
    emit(out);
  }
  // ─── 数据文件。WiredTiger 的 uri 去掉 statistics:table: 是 ident，dbPath 下的文件是 ident + .wt
  // （directoryPerDB / wiredTigerDirectoryForIndexes 时 ident 里带目录：shop/collection/7-…）。
  // 文件名每个节点不一样（同一个集合在主从上不同；重启后新建的集合换一个后缀，编号从 0 重数，3.6～8.0.4 实测），只有完整的 ident 唯一
  // 删掉集合后文件还在磁盘上留多久（单节点副本集实测）：4.0 等删除被多数提交，约 2 秒；4.2、4.4 到下一次检查点，约 60 秒；
  // 5.0 起还要过了 minSnapshotHistoryWindowInSeconds（默认 300 秒），6.0.4 上 311 秒
  function dropLinger(ver, lang) {
    var zh = lang === 'zh';
    if (!verAtLeast(ver, 4, 2)) return zh ? '删除被多数节点确认，通常几秒' : 'the drop is majority-committed, usually a few seconds';
    if (!verAtLeast(ver, 5, 0)) return zh ? '下一次检查点（默认 60 秒一次）' : 'the next checkpoint (every 60 seconds by default)';
    return zh ? '过了 minSnapshotHistoryWindowInSeconds（默认 300 秒）之后的下一次检查点' : 'the first checkpoint after minSnapshotHistoryWindowInSeconds (300 seconds by default)';
  }
  function identOf(uri) { return typeof uri === 'string' && uri ? uri.replace(/^statistics:/, '').replace(/^table:/, '') : ''; }
  // mt.idx() 末尾的一节：集合和各索引的文件，来自已经读到的 $collStats，不多发命令。经 mongos 时每个分片一条（各分片主节点上的）
  function idxFiles(docs, names, o, out) {
    if (!docs || !docs.length) return;
    var rows = [], sharded = docs.some(function (x) { return x.shard != null; });
    docs.forEach(function (x) {
      var st = x.storageStats || {}, det = st.indexDetails || {}, add = function (kind, name, uri) {
        var id = identOf(uri);
        if (!id) return;
        var r = sharded ? { shard: x.shard } : {};
        r.kind = kind; r.name = name; r.file = id + '.wt';
        rows.push(r);
      };
      add('collection', '', (st.wiredTiger || {}).uri);
      // 按 getIndexes() 的顺序；$collStats 里有、getIndexes() 没有的（正在建的）排在后面
      names.concat(Object.keys(det).filter(function (k) { return names.indexOf(k) < 0; })).forEach(function (k) { if (det[k]) add('index', k, det[k].uri); });
    });
    if (!rows.length) return;
    out.push('', paint(o, CYAN, '── ' + (sharded ? M().ixFilesShard : M().ixFiles) + ' ──'));
    renderRows(rows, Object.assign({}, o, { cols: null, exclude: null, maxCol: 0 }), out, false, rows.length);   // 文件名要能整个复制，不截断
  }

  // ─── 连接来源：serverStatus().connections + $currentOp（含空闲连接）。按客户端 IP（默认）、appName 或驱动（clientMetadata.driver）汇总：
  // 连接数、正在执行的、其中读 / 写 / 长操作各几个。一个连接可能有多条（如事务），按 connectionId 去重；没有 client 的是内部线程，不算
  // 正在执行的不算 $currentOp 自己和驱动心跳的长轮询
  var CONN_BY = { client: 1, app: 1, driver: 1 };
  // 正在执行的操作是读还是写：op 是 query / getmore 算读，insert / update / remove 算写；command 按命令分类（同 mt.cmdstats()），
  // aggregate 最后一个阶段是 $out / $merge 的算写。分不出来的（DDL、监控命令等）返回 null，两边都不算
  function opKind(op) {
    if (op.op === 'query' || op.op === 'getmore') return 'r';
    if (op.op === 'insert' || op.op === 'update' || op.op === 'remove') return 'w';
    var c = isDoc(op.command) ? op.command : {}, k = Object.keys(c).filter(function (x) { return x.charAt(0) !== '$'; })[0];
    if (!k) return null;
    if (k.toLowerCase() === 'aggregate') {
      var pl = Array.isArray(c.pipeline) ? c.pipeline : [], last = isDoc(pl[pl.length - 1]) ? Object.keys(pl[pl.length - 1])[0] : '';
      return last === '$out' || last === '$merge' ? 'w' : 'r';
    }
    var cat = cmdCat(k);
    return cat === 'READ' || cat === 'CURSOR' ? 'r' : cat === 'WRITE' ? 'w' : null;
  }
  function conns(opts) {
    var o = dbaOpts(opts, ['conns', 'active', 'reads', 'writes', 'long', 'clients']), out = [], m = M(), a = admin();
    var by = o.groupBy == null || o.groupBy === '' ? 'client' : String(o.groupBy), longS = o.longSecs == null ? 10 : toNum(o.longSecs);
    if (!CONN_BY[by]) fail(m.cnBadGroup(by));
    var el;
    try { el = enumLimitOf(o.enumLimit == null ? cfg.enumLimit : o.enumLimit); } catch (e) { fail(errText(e)); }
    var inj = Array.isArray(o._ops), ssDoc = inj ? null : runCmd(a, { serverStatus: 1 }), sc = inj ? o._conns || {} : ssDoc.connections || {};
    var lim = connLimits(a, o, inj, sc);
    // mongos 上不带 localOps 时 $currentOp 看的是各分片，来源是 mongos 自己和配置服务器，不是连到 mongos 的客户端（4.0、7.0 实测）。
    // localOps 4.0 起才有，3.6 的 mongos 报 FailedToParse：不执行 $currentOp，也不拿分片上的连接代替。_mongos：测试注入 mongos 的版本
    var mongos = inj ? o._mongos != null : helloDoc(a).msg === 'isdbgrid', local = mongos && verAtLeast(inj ? String(o._mongos) : srvVer(), 4, 0);
    var curopText = local ? CUROP_ALL.replace('idleConnections: true}', 'idleConnections: true, localOps: true}') : CUROP_ALL;
    cmdLine(o, 'db.serverStatus().connections; ' + lim.cmd + (mongos && !local ? '' : curopText), out);
    var head = mongos ? { scope: m.cnScope } : {};
    Object.assign(head, { current: sc.current, available: sc.available, totalCreated: sc.totalCreated }, lim.head);
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 不枚举时：表头照常，后面跟说明
    var headOnly = function (extra) {
      var nl = lim.notes.concat(extra);
      for (var n1 = 0; n1 < nl.length; n1++) out.push(m.exNotes([nl[n1]]));
      emit(out);
    };
    if (mongos && !local) { headOnly([m.cnNoLocal]); return; }
    // 枚举前的两道检查：当前连接数到了 enumLimit 不枚举（{all: true} 绕过）；压力大时不枚举（{all: true} 也不绕过，{ignorePressure: true} 绕过）。
    // 压力保护用表头已经取到的 serverStatus，不多发请求；测试注入时用 _pressure，没给就只看连接数
    if (o.all !== true && toNum(sc.current) >= el) { headOnly([m.cnSkipLimit(toNum(sc.current), el)]); return; }
    if (!pressureGuard(o, out, 'conns', o.all === true ? 0 : -1, m.cnHeadOnly, null, inj ? (o._pressure !== undefined ? undefined : { connections: sc }) : ssDoc)) { headOnly([]); return; }
    // $currentOp 超时、没有权限：表头照常，后面写原因
    var res;
    try { res = inj ? { inprog: o._ops, partial: o._partial || null } : curOps(a, true, o, { local: local, budgetMs: o.budgetMs, max: o.maxEntries != null ? toNum(o.maxEntries) || 0 : 0, batchSize: o._curBatch, now: o._now }); }
    catch (e) { if (e && e.mtFriendly) { headOnly([errText(e)]); return; } throw e; }
    var ops = res.inprog || [], part = res.partial;
    var groups = new StrMap(), seen = {};
    ops.forEach(function (op) {
      var cl = op.client || op.client_s;
      if (!cl) return;
      var md = isDoc(op.clientMetadata) ? op.clientMetadata : {}, dr = isDoc(md.driver) ? md.driver : null;
      var app = String(op.appName || (isDoc(md.application) ? md.application.name : '') || '');
      var drv = dr ? String(dr.name || '') + (dr.version != null ? ' ' + dr.version : '') : '';
      var host = hostOf(cl), key = by === 'client' ? host : by === 'app' ? app : drv, g = groups.get(key);
      if (!g) { g = { key: key, conns: 0, active: 0, r: 0, w: 0, long: 0, apps: new StrMap(), hosts: new StrMap(), drvs: new StrMap() }; groups.set(key, g); }
      var id = op.connectionId != null ? 'id:' + op.connectionId : 'cl:' + cl;
      if (!seen[id]) { seen[id] = true; g.conns++; }
      if (app) g.apps.set(app, true);
      if (drv) g.drvs.set(drv, true);
      g.hosts.set(host, true);
      if (op.active && !isSelfOp(op.command || {}) && !isHeartbeat(op.command)) {
        g.active++;
        var k = opKind(op);
        if (k === 'r') g.r++; else if (k === 'w') g.w++;
        if (toNum(op.secs_running) >= longS) g.long++;
      }
    });
    var rows = groups.keys().map(function (k) {
      var g = groups.get(k), r = {};
      r[by] = g.key === '' ? m.cnNone[by] : g.key;
      r.conns = g.conns; r.active = g.active; r.reads = g.r; r.writes = g.w; r.long = g.long;
      if (by === 'app') { r.clients = g.hosts.keys().length; r.drivers = g.drvs.keys().join(', '); } else r.apps = g.apps.keys().join(', ');
      return r;
    });
    rows.sort(function (x, y) { return y.conns - x.conns || y.active - x.active || (String(x[by]) < String(y[by]) ? -1 : 1); });
    rowsOut(rows, o, out);
    var notes = lim.notes.concat([m.cnLong(longS)]);
    if (part) notes.unshift(part.why === 'budget' ? m.cnPartial.budget(part.ms, part.n) : part.why === 'max' ? m.cnPartial.max(part.max, part.n) : m.cnPartial.getMore(part.err || '?', part.n));
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
    emit(out);
  }
  // 连接上限和相关设置，给 mt.conns() 的表头：实际上限是 current + available；来源看 getCmdLineOpts 的 net.maxIncomingConnections，
  // 没设或被压住时由打开文件数上限决定（hostInfo().extra.maxOpenFiles，有才显示）；maxIncomingConnectionsOverride（这些地址不受上限限制）、
  // reservedAdminThreads 设了才有。建连接限速（7.0、8.0 后来的补丁版本）只在 serverStatus 里有它的计数时才去读参数，打开了才显示。
  // inj：测试注入（_cmdline 是 getCmdLineOpts 的 parsed，_hostInfo、_params 是另两个命令的结果），不执行命令
  function connLimits(a, o, inj, sc) {
    var m = M(), head = {}, notes = [], cmd = 'getCmdLineOpts: net; ';
    var co = inj ? { ok: 1, parsed: o._cmdline || {} } : attempt(rawCmd, a, { getCmdLineOpts: 1 });
    var net = co && co.ok && isDoc(co.parsed) && isDoc(co.parsed.net) ? co.parsed.net : {};
    var cur = toNum(sc.current), av = toNum(sc.available), cfgMax = net.maxIncomingConnections != null ? toNum(net.maxIncomingConnections) : null;
    if (typeof cur === 'number' && typeof av === 'number') {
      var limit = cur + av, src = cfgMax == null ? 'fd' : limit >= cfgMax ? 'set' : 'capped';
      head.limit = src === 'capped' ? m.cnLim.capped(limit, cfgMax) : m.cnLim[src](limit);
      head['used%'] = limit > 0 ? Math.round(cur / limit * 1000) / 10 : null;
      if (src !== 'set') {
        cmd += 'hostInfo: maxOpenFiles; ';
        var hi = inj ? o._hostInfo || null : attempt(rawCmd, a, { hostInfo: 1 }), mof = hi && isDoc(hi.extra) ? hi.extra.maxOpenFiles : null;
        if (mof != null) head.maxOpenFiles = toNum(mof);
        notes.push(m.cnFd);
      }
      var th = thEffective(o.thresholds).conns;
      if (limit > 0 && cur / limit * 100 >= th[0]) notes.unshift(m.cnHigh(pctText(cur, limit), th[0] + '%'));
    }
    if (sc.rejected != null) {
      head.rejected = toNum(sc.rejected);
      if (head.rejected > 0) notes.push(m.cnRejected(head.rejected));
    }
    if (Array.isArray(net.maxIncomingConnectionsOverride) && net.maxIncomingConnectionsOverride.length) head.maxIncomingConnectionsOverride = net.maxIncomingConnectionsOverride.join(', ');
    if (net.reservedAdminThreads != null) head.reservedAdminThreads = toNum(net.reservedAdminThreads);
    // 建连接限速：参数名在不支持的版本上会让 getParameter 整条报错，所以先看 serverStatus 里有没有它的计数
    if (isDoc(sc.establishmentRateLimit) || sc.queuedForEstablishment != null) {
      cmd += 'getParameter: ingressConnectionEstablishment*; ';
      var gp = inj ? o._params || null : attempt(rawCmd, a, { getParameter: 1, ingressConnectionEstablishmentRateLimiterEnabled: 1, ingressConnectionEstablishmentRatePerSec: 1,
        ingressConnectionEstablishmentBurstCapacitySecs: 1, ingressConnectionEstablishmentMaxQueueDepth: 1 });
      if (gp && gp.ingressConnectionEstablishmentRateLimiterEnabled === true) {
        var big = function (v) { v = toNum(v); return v >= 2147483647 || v > 1e300; };   // 默认值是“不限”：速率 INT_MAX，突发 DBL_MAX
        var rate = toNum(gp.ingressConnectionEstablishmentRatePerSec), burst = toNum(gp.ingressConnectionEstablishmentBurstCapacitySecs);
        head.ingressRateLimit = m.cnRate(big(rate) ? m.cnNoRate : m.cnPerSec(rate), big(burst) ? m.cnUnlimited : m.cnSecs(burst), toNum(gp.ingressConnectionEstablishmentMaxQueueDepth));
        head.queuedForEstablishment = toNum(sc.queuedForEstablishment) || 0;
        if (isDoc(sc.establishmentRateLimit)) head.rateLimitRejected = toNum(sc.establishmentRateLimit.rejected) || 0;
      }
    }
    return { head: head, notes: notes, cmd: cmd };
  }

  // ─── 用户和自定义角色：usersInfo（forAllDBs，4.0 起）+ admin.system.roles（读不了时逐个库 rolesInfo）+ 认证是否打开（getCmdLineOpts）。
  // mechanisms 4.0 起才有；authenticationRestrictions 只有按用户名精确查询才返回，这里不列
  function users(dbName, opts) {
    if (dbName && typeof dbName === 'object' && !isDbHandle(dbName)) { opts = dbName; dbName = null; }
    var o = dbaOpts(opts, ['users']), out = [], m = M(), a = admin();
    var only = dbName != null ? String(isDbHandle(dbName) ? dbName.getName() : dbName) : null;
    cmdLine(o, 'db.adminCommand({usersInfo: {forAllDBs: true}}); admin.system.roles / rolesInfo; getCmdLineOpts; connectionStatus', out);
    // forAllDBs 4.0 起才有；之前读 admin.system.users（不取 credentials），再不行逐个库 usersInfo
    var ui = tryCmd(a, { usersInfo: { forAllDBs: true } }, o), us = null, roles = [];
    if (ui && ui.ok) us = ui.users || [];
    else if (!ui || isAuthErr(ui)) fail(m.usNoPriv);
    else {
      var su = tryCmd(a, { find: 'system.users', filter: {}, projection: { credentials: 0 }, batchSize: 100000 }, o);
      if (su && su.ok) us = su.cursor.firstBatch;
      else if (!su || isAuthErr(su)) fail(m.usNoPriv);
      else {
        us = [];
        var udb = dbNames(o);
        if (udb.indexOf('admin') < 0) udb.push('admin');
        for (var ud = 0; ud < udb.length; ud++) {
          var one = tryCmd(curDb().getSiblingDB(udb[ud]), { usersInfo: 1 }, o);
          if (one && one.ok) us = us.concat(one.users || []);
        }
      }
    }
    var sr = tryCmd(a, { find: 'system.roles', filter: {}, batchSize: 100000 }, o);
    if (sr && sr.ok) roles = sr.cursor.firstBatch;
    else {   // 读不了 admin.system.roles：逐个库 rolesInfo（只看得到有数据的库里定义的角色）
      var dn = dbNames(o);
      if (dn.indexOf('admin') < 0) dn.push('admin');
      for (var i = 0; i < dn.length; i++) {
        var ri = tryCmd(curDb().getSiblingDB(dn[i]), { rolesInfo: 1, showPrivileges: true }, o);
        for (var r = 0; ri && ri.ok && r < (ri.roles || []).length; r++) if (!ri.roles[r].isBuiltin) roles.push(ri.roles[r]);
      }
    }
    var co = attempt(rawCmd, a, { getCmdLineOpts: 1 }), sec = co && co.ok && co.parsed ? co.parsed.security || {} : null;
    var cs = attempt(rawCmd, a, { connectionStatus: 1 }), me = cs && cs.ok && cs.authInfo ? cs.authInfo.authenticatedUsers || [] : [];
    var authOn = sec === null ? null : sec.authorization === 'enabled' || !!sec.keyFile || sec.clusterAuthMode === 'x509';
    var who = [];
    for (var w = 0; w < me.length; w++) who.push(me[w].user + '@' + me[w].db);
    // 能给自己授予任何权限的角色
    var power = { 'root@admin': 1, '__system@admin': 1, 'userAdminAnyDatabase@admin': 1, 'userAdmin@admin': 1, 'dbOwner@admin': 1 };
    var used = {}, rows = [], pw = [], sha1 = [], none = [];
    for (var u = 0; u < us.length; u++) {
      var x = us[u], id = x.user + '@' + x.db, rs = x.roles || [], names = [];
      for (var q = 0; q < rs.length; q++) {
        var rk = rs[q].role + '@' + rs[q].db;
        used[rk] = (used[rk] || 0) + 1;
        if (power[rk] && pw.indexOf(id) < 0) pw.push(id);
        names.push(rs[q].db === x.db ? rs[q].role : rk);
      }
      if (only != null && x.db !== only) continue;
      var mech = x.mechanisms || [];
      if (mech.length && mech.indexOf('SCRAM-SHA-256') < 0 && mech.indexOf('SCRAM-SHA-1') >= 0) sha1.push(id);
      if (!rs.length) none.push(id);
      rows.push({ user: x.user, db: x.db, roles: names.join(', '), mechanisms: mech.join(', ') });
    }
    rows.sort(function (p1, p2) { return p1.db < p2.db ? -1 : p1.db > p2.db ? 1 : p1.user < p2.user ? -1 : 1; });
    dropBlank(rows, ['mechanisms']);
    var rrows = [];
    for (var k = 0; k < roles.length; k++) {
      var ro = roles[k];
      if (only != null && ro.db !== only) continue;
      var inh = [], priv = [];
      for (var h = 0; h < (ro.roles || []).length; h++) inh.push(ro.roles[h].db === ro.db ? ro.roles[h].role : ro.roles[h].role + '@' + ro.roles[h].db);
      for (var v = 0; v < (ro.privileges || []).length; v++) {
        var pv = ro.privileges[v], rsrc = pv.resource || {}, acts = pv.actions || [];
        var where = rsrc.cluster ? 'cluster' : rsrc.anyResource ? 'anyResource' : (rsrc.db || '*') + '.' + (rsrc.collection || '*');
        priv.push(where + ': ' + (acts.length > 5 ? acts.slice(0, 5).join(', ') + ' +' + (acts.length - 5) : acts.join(', ')));
      }
      rrows.push({ role: ro.role, db: ro.db, inherits: inh.join(', '), privileges: priv.join('; '), users: used[ro.role + '@' + ro.db] || 0 });
    }
    rrows.sort(function (p1, p2) { return p1.db < p2.db ? -1 : p1.db > p2.db ? 1 : p1.role < p2.role ? -1 : 1; });
    headOut({ authorization: authOn === null ? null : authOn ? 'enabled' : 'disabled', currentUser: who.join(', '), users: rows.length, customRoles: rrows.length },
      Object.assign({}, o, { cols: null, exclude: null }), out);
    out.push('', paint(o, CYAN, m.usTitleUsers));
    if (rows.length) rowsOut(rows, o, out); else out.push(m.usNone);
    if (rrows.length) { out.push('', paint(o, CYAN, m.usTitleRoles)); renderRows(rrows, o, out, false, rrows.length); }
    var notes = [];
    if (authOn === false) notes.push(m.usNoAuth);
    if (pw.length && only == null) notes.push(m.usPower(pw));
    if (sha1.length) notes.push(m.usSha1(sha1));
    if (none.length) notes.push(m.usNoRoles(none));
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }
  // ─── 连接池：这个节点（mongos 或 mongod）连出去的连接，按目标主机汇总（connPoolStats）。
  // 主机属于哪个副本集、状态和 ping 来自复制集监视器（replicaSets）。
  // 6.0 起多了 refreshed，7.0 起多了 leased、wasNeverUsed 和取连接的等待时间直方图（acquisitionWaitTimes）
  // mt.pool() 表头的连接池参数：mongos（和分片上的 mongod）连到各分片、配置服务器的连接池设置，只在分片集群里显示，只显示当前值
  // （不带默认值：各版本不一样，定制版本也可能不同）。各版本的参数不一样，按名字取会因为一个不认识的名字整条报错，所以取 getParameter: '*' 再挑。
  // _poolParams / _sharded：测试注入
  var POOL_PARAMS = ['ShardingTaskExecutorPoolMinSize', 'ShardingTaskExecutorPoolMaxSize', 'ShardingTaskExecutorPoolMaxConnecting', 'ShardingTaskExecutorPoolHostTimeoutMS',
    'ShardingTaskExecutorPoolRefreshRequirementMS', 'ShardingTaskExecutorPoolRefreshTimeoutMS', 'taskExecutorPoolSize',
    'ShardingTaskExecutorPoolMaxSizeForConfigServers', 'ShardingTaskExecutorPoolMinSizeForConfigServers'];
  function poolParams(a, o) {
    var m = M(), head = {}, inj = o._poolParams != null;
    var mongos = inj ? null : helloDoc(a).msg === 'isdbgrid', cmd = '';
    var sharded = inj ? o._sharded !== false : mongos;
    if (!inj && !mongos) {
      var co = attempt(rawCmd, a, { getCmdLineOpts: 1 });
      sharded = !!(co && co.ok && co.parsed && isDoc(co.parsed.sharding) && co.parsed.sharding.clusterRole);
      cmd += '; getCmdLineOpts: sharding.clusterRole';
    }
    if (!sharded) return { head: head, cmd: cmd, shown: false };
    cmd += "; getParameter: ShardingTaskExecutorPool*, taskExecutorPoolSize";
    var r = inj ? o._poolParams : attempt(rawCmd, a, { getParameter: '*' }) || {};
    for (var i = 0; i < POOL_PARAMS.length; i++) {
      var k = POOL_PARAMS[i], v = r[k];
      if (v === undefined) continue;
      if (isDoc(v) && 'value' in v) v = v.value;
      v = toNum(v);
      head[k.replace(/^ShardingTaskExecutorPool/, '')] = /ForConfigServers$/.test(k) && v === -1 ? m.plSame(v) : v === -1 ? m.plUnset(v) : k === 'taskExecutorPoolSize' && v === 0 ? m.plCores(v)
        : /MS$/.test(k) ? tmoText(k, v) : v;
    }
    return { head: head, cmd: cmd, shown: Object.keys(head).length > 0 };
  }
  // interval（默认 0，建议 10）：隔 N 秒再取一次 connPoolStats，按主机（all 时按 连接池 + 主机）算速率，配置参数不重复取。
  // acquired 是取连接等待直方图（7.0 起）的 totalCount，slowWaits 是同一个直方图里 [100ms, 150ms) 起各档（≥ 100 ms）之和，
  // 所以 slowWait% 的分子分母是同一批事件；两次之间新出现、消失的，或者有计数变小的（连接池重建、节点重启），速率写 —
  // （尽力识别：同一主机的连接池重建后计数又涨回原来的值时认不出来）。测试注入：_cps 是两次 connPoolStats
  var PL_RATES = [['created', 'created'], ['refreshed', 'refreshed'], ['acquired', 'acquired'], ['slowWaits', 'slowWaits'], ['wasNeverUsed', 'wasNeverUsed']];
  function pool(opts) {
    var cols = ['inUse', 'available', 'leased', 'created', 'refreshing', 'wasNeverUsed', 'slowWaits'];
    var rcols = ['created/s', 'refreshed/s', 'acquired/s', 'slowWaits/s', 'slowWait%', 'wasNeverUsed/s'];
    var o = dbaOpts(opts, ['pingMs'].concat(cols, rcols)), out = [], m = M(), a = admin();
    var inj = Array.isArray(o._cps), iv = o.interval == null ? 0 : inj ? toNum(o.interval) || 0 : sampleIv(o);
    var pp = poolParams(a, o);
    cmdLine(o, 'db.adminCommand({connPoolStats: 1})' + pp.cmd + (iv > 0 ? m.engSampled(iv) : ''), out);
    var s1 = inj ? o._cps[0] : runCmd(a, { connPoolStats: 1 }), s2 = null;
    if (iv > 0) { if (!inj) sleep(iv * 1000); s2 = inj ? o._cps[1] : runCmd(a, { connPoolStats: 1 }); }   // eslint-disable-line no-undef
    var s = s2 || s1, hosts = s.hosts || {}, pools = s.pools || {}, rsm = s.replicaSets || {};
    var num = function (c, k) {   // 一行的计数列；slowWaits 数直方图里 100 ms 以上的几档（每 50 ms 一档，键像 "[100ms, 150ms)"），acquired 是 totalCount
      if (!c) return '';
      if (k !== 'slowWaits' && k !== 'acquired') return c[k] != null ? toNum(c[k]) : '';
      var h = c.acquisitionWaitTimes, n = 0;
      if (!isDoc(h)) return '';
      if (k === 'acquired') return toNum(h.totalCount);
      for (var hk = Object.keys(h), i = 0; i < hk.length; i++) { var lo = /^\[(\d+)ms/.exec(hk[i]); if (lo && +lo[1] >= 100) n += toNum(h[hk[i]].count) || 0; }
      return n;
    };
    var dt = s2 ? iv : 0, resets = [], changed = [];
    // 一行的速率：c1、c2 是两次的计数（没有的 undefined）；name 用来列出哪些算不了
    var rates = function (row, c1, c2, name) {
      var bad = !c1 || !c2, d = {};
      if (bad && (c1 || c2)) changed.push(name);
      for (var i = 0; !bad && i < PL_RATES.length; i++) {
        var a1 = num(c1, PL_RATES[i][0]), a2 = num(c2, PL_RATES[i][0]);
        if (a1 === '' || a2 === '') continue;
        if (a2 < a1) { bad = true; resets.push(name); break; }
        d[PL_RATES[i][1]] = a2 - a1;
      }
      rcols.forEach(function (k) {   // 按 rcols 的顺序放，slowWait% 紧跟在 slowWaits/s 后面
        if (k === 'slowWait%') row[k] = bad ? ((c1 || c2) && (num(c1, 'acquired') !== '' || num(c2, 'acquired') !== '') ? '—' : '') : d.acquired == null ? '' : d.acquired > 0 ? pctText(d.slowWaits, d.acquired) : '—';
        else { var key = k.slice(0, -2); row[k] = bad ? (num(c1, key) !== '' || num(c2, key) !== '' ? '—' : '') : d[key] == null ? '' : Math.round(d[key] / dt * 10) / 10; }   // 这个版本没有的计数不写 —
      });
      return d;
    };
    var head = { inUse: toNum(s.totalInUse), available: toNum(s.totalAvailable), leased: toNum(s.totalLeased), created: toNum(s.totalCreated),
      refreshing: toNum(s.totalRefreshing), wasNeverUsed: toNum(s.totalWasNeverUsed), replicaSetMatchingStrategy: s.replicaSetMatchingStrategy };
    if (isDoc(s.acquisitionWaitTimes)) { head.acquired = toNum(s.acquisitionWaitTimes.totalCount); head.slowWaits = num(s, 'slowWaits'); }
    // 整个节点的速率不用 total*：有连接池消失、重建时它们会变小。用各主机算得出的增量加起来（算不了的主机不在里面）
    var tot = s2 ? {} : null;
    // 先按复制集监视器排出主机（连不上的主机连接池里可能没有），再填上连接数
    var by = {}, down = [], noPrimary = [], slow = 0, slowHosts = [], h1 = s2 ? s1.hosts || {} : {};
    for (var sets = Object.keys(rsm).sort(), i = 0; i < sets.length; i++) {
      var hs = rsm[sets[i]].hosts || [], prim = false;
      for (var j = 0; j < hs.length; j++) {
        var x = hs[j];
        if (x.ismaster) prim = true;
        if (!x.ok) down.push(x.addr);
        by[x.addr] = { set: sets[i], state: !x.ok ? 'unreachable' : (x.ismaster ? 'PRIMARY' : x.secondary ? 'SECONDARY' : 'OTHER') + (x.hidden ? ' (hidden)' : ''),
          pingMs: x.ok && x.pingTimeMillis != null ? Math.round(toNum(x.pingTimeMillis) * 10) / 10 : '' };
      }
      if (!prim) noPrimary.push(sets[i]);
    }
    for (var hk = Object.keys(hosts), n = 0; n < hk.length; n++) (by[hk[n]] || (by[hk[n]] = { set: '', state: '', pingMs: '' })).c = hosts[hk[n]];
    for (var hk1 = Object.keys(h1), n1 = 0; n1 < hk1.length; n1++) if (!hosts[hk1[n1]]) (by[hk1[n1]] || (by[hk1[n1]] = { set: '', state: '', pingMs: '' })).c1only = true;
    var rows = [], rank = { PRIMARY: 0, SECONDARY: 1 };
    var showCols = s2 ? ['inUse', 'available', 'leased', 'refreshing'] : cols;   // 采样时累计计数换成速率
    for (var bk = Object.keys(by), r = 0; r < bk.length; r++) {
      var b = by[bk[r]], row = { host: bk[r], set: b.set, state: b.state, pingMs: b.pingMs };
      for (var q = 0; q < showCols.length; q++) row[showCols[q]] = num(b.c, showCols[q]);
      if (s2) {
        var dd = rates(row, h1[bk[r]], b.c, bk[r]);
        Object.keys(dd).forEach(function (k) { tot[k] = (tot[k] || 0) + dd[k]; });
        if (dd.slowWaits > 0) { slow += dd.slowWaits; slowHosts.push(bk[r]); }
      } else slow += row.slowWaits || 0;
      rows.push(row);
    }
    if (s2) {
      ['created', 'wasNeverUsed', 'acquired', 'slowWaits'].forEach(function (k) { delete head[k]; });
      rcols.forEach(function (k) {
        if (k === 'slowWait%') { if (tot.acquired != null) head[k] = tot.acquired > 0 ? pctText(tot.slowWaits || 0, tot.acquired) : '—'; }
        else if (tot[k.slice(0, -2)] != null) head[k] = Math.round(tot[k.slice(0, -2)] / dt * 10) / 10;
      });
    }
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 连接池参数单独一小节：名字都以 ShardingTaskExecutorPool 开头，去掉前缀，免得把上面的对齐撑乱
    if (pp.shown) { out.push('', paint(o, CYAN, m.plParamsHead)); headOut(pp.head, Object.assign({}, o, { cols: null, exclude: null }), out); out.push(''); }
    rows.sort(function (p1, p2) {
      if (p1.set !== p2.set) return p1.set === '' ? 1 : p2.set === '' ? -1 : p1.set < p2.set ? -1 : 1;
      var k1 = rank[p1.state.split(' ')[0]], k2 = rank[p2.state.split(' ')[0]];
      return (k1 == null ? 9 : k1) - (k2 == null ? 9 : k2) || (p1.host < p2.host ? -1 : 1);
    });
    dropBlank(rows, ['set', 'state', 'pingMs', 'leased', 'wasNeverUsed', 'slowWaits'].concat(rcols));
    if (rows.length) rowsOut(rows, o, out); else out.push(m.plNone);
    // all：每个连接池（任务执行器、ShardRegistry、ReplNetwork...）到每个主机各一行
    if (o.all) {
      var prows = [], p1s = s2 ? s1.pools || {} : {}, seenP = {};
      var poolRow = function (pk, ph, pc, pc1) {
        var pr = { pool: pk, host: ph };
        for (var w = 0; w < showCols.length; w++) pr[showCols[w]] = num(pc, showCols[w]);
        if (s2) rates(pr, pc1, pc, pk + ' → ' + ph);
        prows.push(pr);
      };
      for (var pk = Object.keys(pools).sort(), u = 0; u < pk.length; u++) {
        for (var ph = Object.keys(pools[pk[u]]), v = 0; v < ph.length; v++) {
          var pc = pools[pk[u]][ph[v]];
          if (!isDoc(pc) || ph[v] === 'acquisitionWaitTimes') continue;
          seenP[pk[u] + '\u0000' + ph[v]] = 1;
          poolRow(pk[u], ph[v], pc, p1s[pk[u]] ? p1s[pk[u]][ph[v]] : undefined);
        }
      }
      for (var pk1 = Object.keys(p1s), u1 = 0; u1 < pk1.length; u1++) {   // 第一次有、第二次没有的
        for (var ph1 = Object.keys(p1s[pk1[u1]]), v1 = 0; v1 < ph1.length; v1++) {
          if (!isDoc(p1s[pk1[u1]][ph1[v1]]) || ph1[v1] === 'acquisitionWaitTimes' || seenP[pk1[u1] + '\u0000' + ph1[v1]]) continue;
          poolRow(pk1[u1], ph1[v1], undefined, p1s[pk1[u1]][ph1[v1]]);
        }
      }
      dropBlank(prows, ['leased', 'wasNeverUsed', 'slowWaits'].concat(rcols));
      out.push('', paint(o, CYAN, m.plTitlePools));
      renderRows(prows, o, out, false, prows.length);
    }
    var notes = [];
    if (down.length) notes.push(m.plDown(down));
    if (noPrimary.length) notes.push(m.plNoPrimary(noPrimary));
    if (s2) {
      if (tot && tot.slowWaits > 0) notes.push(m.plSlowIv(tot.slowWaits, Math.round(dt), tot.acquired > 0 ? pctText(tot.slowWaits, tot.acquired) : '—', slowHosts));
      var uniq = function (l) { return l.filter(function (x2, k2) { return l.indexOf(x2) === k2; }); };
      if (changed.length) notes.push(m.plChanged(uniq(changed)));
      if (resets.length) notes.push(m.plReset(uniq(resets)));
    } else if (slow > 0) notes.push(m.plSlow(slow));
    if (pp.shown) notes.push(m.plParams);
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }


  // 内存：常驻内存（mem.resident）分成 WiredTiger 缓存、缓存以外的分配、tcmalloc 留着的空闲、tcmalloc 以外（线程栈、代码...）。
  // 8.0 换了新版 tcmalloc：空闲合计在 tcmalloc_derived.total_free_bytes（含页堆）；之前 total_free_bytes 只是各级缓存，页堆另算
  function mem(opts) {
    var o = dbaOpts(opts, ['size', 'share']), out = [], m = M(), a = admin(), MB = 1048576;
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = 60;
    cmdLine(o, 'db.serverStatus({tcmalloc: 1}) → mem, tcmalloc, wiredTiger.cache, connections; hostInfo', out);
    var s = runCmd(a, { serverStatus: 1, tcmalloc: 1 }), sy = isDoc(o._host) ? o._host : (attempt(rawCmd, a, { hostInfo: 1 }) || {}).system || {};   // _host：测试用的 hostInfo.system
    var mm = s.mem || {}, res = (toNum(mm.resident) || 0) * MB, total = (toNum(sy.memSizeMB) || 0) * MB, lim = (toNum(sy.memLimitMB) || 0) * MB;
    var avail = lim && lim < total ? lim : total;   // 容器限制了内存时按限制算
    var wc = (s.wiredTiger || {}).cache, max = 0, used = 0, dirty = 0;
    if (wc) { max = toNum(wc['maximum bytes configured']) || 0; used = toNum(wc['bytes currently in the cache']) || 0; dirty = toNum(wc['tracked dirty bytes in the cache']) || 0; }
    var conns = toNum((s.connections || {}).current);
    // 容器限制 − 常驻内存：只在看得到限制时（memLimitMB 比 memSizeMB 小，4.2 起认得容器的限制）写；两者相等不说明没有限制
    // （3.6 / 4.0 看不到容器的限制），这时不写这一行，也不按物理内存算剩余
    var room = lim && lim < total && res ? (lim >= res ? sizeText(lim - res) : '-' + sizeText(res - lim)) + m.mmRoomOf(sizeText(lim), sizeText(res)) : null;
    headOut({ memory: total ? sizeText(total) : null, memLimit: lim && lim < total ? sizeText(lim) : null, limitMinusResident: room,
      resident: res ? sizeText(res) + (avail ? ' (' + pctText(res, avail) + ')' : '') : null,
      virtual: mm.virtual != null ? sizeText(toNum(mm.virtual) * MB) : null,
      cacheMax: wc ? sizeText(max) + (avail ? ' (' + pctText(max, avail) + ')' : '') : null, connections: conns },
      Object.assign({}, o, { cols: null, exclude: null }), out);
    var tc = s.tcmalloc || {}, tt = tc.tcmalloc || {}, alloc = toNum((tc.generic || {}).current_allocated_bytes) || 0;
    var ph = toNum(tt.pageheap_free_bytes) || 0, unm = toNum(tt.pageheap_unmapped_bytes) || 0;
    var free = tc.tcmalloc_derived ? toNum(tc.tcmalloc_derived.total_free_bytes) || 0 : ph + (toNum(tt.total_free_bytes) || 0);
    var heap = alloc ? alloc + free : 0, base = Math.max(res, heap), other = Math.max(0, alloc - used), rows = [];
    var pc = ((s.metrics || {}).query || {}).planCache, planB = pc ? toNum(pc.totalSizeEstimateBytes) : null;
    if (wc) rows.push({ part: 'WiredTiger cache', size: sizeText(used), share: pctText(used, base), detail: m.mmCache(pctText(used, max), pctText(dirty, max)) });
    if (alloc) {
      rows.push({ part: 'other in use', size: sizeText(other), share: pctText(other, base), detail: m.mmOther(conns == null ? '?' : conns) + (planB ? m.mmPlan(sizeText(planB)) : '') });
      rows.push({ part: 'tcmalloc free', size: sizeText(free), share: pctText(free, base), detail: m.mmFree(sizeText(ph), sizeText(Math.max(0, free - ph))) });
      if (res > heap) rows.push({ part: 'outside tcmalloc', size: sizeText(res - heap), share: pctText(res - heap, base), detail: m.mmOutside });
      if (unm > 0) rows.push({ part: 'released to OS', size: sizeText(unm), share: '', detail: m.mmUnmapped });
    } else if (res > used) rows.push({ part: 'not cache', size: sizeText(res - used), share: pctText(res - used, base), detail: m.mmNoTc });
    out.push('', paint(o, CYAN, m.mmTitle));
    rowsOut(rows, o, out);
    var notes = [];
    if (avail && res > avail * 0.8) notes.push(m.mmHigh(pctText(res, avail)));
    if (avail && max > avail * 0.8) notes.push(m.mmBigCache(pctText(max, avail)));
    if (room) notes.push(m.mmRoom);
    if (max && dirty > max * 0.2) notes.push(m.mmDirty(pctText(dirty, max)));
    if (alloc && free > 1024 * MB && free > base * 0.2) notes.push(m.mmFreeBig(sizeText(free), pctText(free, base)));
    if (alloc && other > 1024 * MB && other > base * 0.5) notes.push(m.mmOtherBig(pctText(other, base)));
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }

  function tsDate(ts) { var p = tsParts(ts); return typeof p[0] === 'number' ? new Date(p[0] * 1000) : null; }
  // ─── 分片集群：均衡器、各分片（排空、区域、块数、数据量、哪些库的主分片）、各分片集合的块分布。要连 mongos。
  // config.chunks 5.0 起按 uuid 关联集合，之前按 ns；每个分片的数据量用 $shardedDataDistribution（6.0.3 起）
  function shards(dbName, opts) {
    if (dbName && typeof dbName === 'object' && !isDbHandle(dbName)) { opts = dbName; dbName = null; }
    var o = dbaOpts(opts), out = [], m = M(), a = admin(), cfg = curDb().getSiblingDB('config');
    if (helloDoc(a).msg !== 'isdbgrid') fail(m.shNotMongos('mt.shards()'));
    if (!dbName && !pressureGuard(o, out, 'shards', -1, null)) { emit(out); return; }   // 压力大时不执行；只看一个库（L2）的不拦
    cmdLine(o, 'listShards, balancerStatus, config.settings / databases / collections / chunks, $shardedDataDistribution', out);
    var list = runCmd(a, { listShards: 1 }).shards || [], bal = attempt(rawCmd, a, { balancerStatus: 1 }) || {};
    var agg = function (d, coll, pipeline) {   // 用命令跑：老 shell 的 aggregate() 失败时会把报错打印出来
      var r = tryCmd(d, { aggregate: coll, pipeline: pipeline, cursor: { batchSize: 100000 } }, o);
      return r && r.ok && r.cursor ? r.cursor.firstBatch || [] : null;
    };
    var setting = function (id) { return tryCmd(cfg, { find: 'settings', filter: { _id: id }, limit: 1 }, o); };
    var bs = setting('balancer'), cs = setting('chunksize');
    bs = bs && bs.ok && bs.cursor.firstBatch[0] || {}; cs = cs && cs.ok && cs.cursor.firstBatch[0] || {};
    var win = isDoc(bs.activeWindow) ? bs.activeWindow.start + '-' + bs.activeWindow.stop : null;
    var mode = bal.mode || (bs.stopped ? 'off' : null);
    var dbs = runCmd(cfg, { find: 'databases', filter: {}, batchSize: 100000 }, o).cursor.firstBatch;
    var colls = runCmd(cfg, { find: 'collections', filter: { dropped: { $ne: true } }, batchSize: 100000 }, o).cursor.firstBatch;
    var prefix = dbName != null ? String(isDbHandle(dbName) ? dbName.getName() : dbName) + '.' : null;
    // 块数：按 (集合, 分片) 分组；4.4 之前块上记的是 ns，5.0 起是 uuid
    // 只看一个库时先在服务端按集合过滤，走 config.chunks 上的索引（{ns: 1, min: 1} 或 5.0 起 {uuid: 1, min: 1}），不扫全部块。
    // 只按块上实际有的那个字段过滤：$or 里有一支用不上索引就会整个全表扫描
    var cpipe = [{ $group: { _id: { ns: '$ns', uuid: '$uuid', shard: '$shard' }, n: { $sum: 1 }, jumbo: { $sum: { $cond: ['$jumbo', 1, 0] } } } }];
    if (prefix) {
      var one = (tryCmd(cfg, { find: 'chunks', filter: {}, projection: { uuid: 1 }, limit: 1, singleBatch: true }, o) || {}).cursor || {};
      var byUuid = !!((one.firstBatch || [])[0] || {}).uuid, keys = [];
      for (var c0 = 0; c0 < colls.length; c0++) {
        if (String(colls[c0]._id).indexOf(prefix) !== 0) continue;
        if (byUuid) { if (colls[c0].uuid != null) keys.push(colls[c0].uuid); } else keys.push(colls[c0]._id);
      }
      cpipe.unshift({ $match: byUuid ? { uuid: { $in: keys } } : { ns: { $in: keys } } });
    }
    var cnt = agg(cfg, 'chunks', cpipe) || [];
    var dist = agg(a, 1, [{ $shardedDataDistribution: {} }]);
    var key = function (v) { return v == null ? '' : valText(v, true, o); };
    var byColl = {}, byShard = {}, sizeBy = {}, orphans = {}, shardSize = {};
    for (var i = 0; i < cnt.length; i++) {
      var g = cnt[i]._id, ck = g.uuid != null ? 'u:' + key(g.uuid) : 'n:' + g.ns;
      var e = byColl[ck] || (byColl[ck] = { shards: {}, total: 0, jumbo: 0 });
      e.shards[g.shard] = (e.shards[g.shard] || 0) + toNum(cnt[i].n); e.total += toNum(cnt[i].n); e.jumbo += toNum(cnt[i].jumbo);
      byShard[g.shard] = (byShard[g.shard] || 0) + toNum(cnt[i].n);
    }
    for (var j = 0; dist && j < dist.length; j++) {
      var ds = dist[j].shards || [];
      sizeBy[dist[j].ns] = {};
      for (var k = 0; k < ds.length; k++) {
        sizeBy[dist[j].ns][ds[k].shardName] = toNum(ds[k].ownedSizeBytes);
        orphans[dist[j].ns] = (orphans[dist[j].ns] || 0) + (toNum(ds[k].numOrphanedDocs) || 0);
        shardSize[ds[k].shardName] = (shardSize[ds[k].shardName] || 0) + (toNum(ds[k].ownedSizeBytes) || 0);
      }
    }
    // 倾斜：各分片（不含排空中的）按数据量、文档数、块数的 max/min、max/avg。只算分片集合，数据量和文档数是 owned（不含孤儿文档）。
    // 块数来自 config.chunks，是完整的；数据量和文档数来自 $shardedDataDistribution（6.0.3 起）：分片不在某个集合的结果里、
    // 而 config.chunks 里它也没有这个集合的块，算 0；ownedSizeBytes 是 null 而 numOwnedDocuments 是 0（6.0 实测没数据时这样）算 0；
    // 其余拿不准的（null、不在结果里却有块、整个集合不在结果里）算不知道，这一项写 UNKNOWN
    var part = list.filter(function (x) { return !x.draining; }).map(function (x) { return x._id; });
    var inScope = function (ns) { return !prefix || String(ns).indexOf(prefix) === 0; };
    var chunksOf = function (cl, shard) { var e = byColl['u:' + key(cl.uuid)] || byColl['n:' + cl._id]; return e ? e.shards[shard] || 0 : 0; };
    var distBy = {};
    for (var dj = 0; dist && dj < dist.length; dj++) distBy[dist[dj].ns] = dist[dj].shards || [];
    var sizeT = {}, docsT = {}, perColl = {};
    part.forEach(function (p) { sizeT[p] = 0; docsT[p] = 0; });
    for (var ci = 0; dist && ci < colls.length; ci++) {
      var cl0 = colls[ci];
      if (!inScope(cl0._id)) continue;
      var ds0 = distBy[cl0._id], one = perColl[cl0._id] = {};
      part.forEach(function (p) {
        var hit = null, v = null, d = null;
        for (var q = 0; ds0 && q < ds0.length; q++) if (ds0[q].shardName === p) hit = ds0[q];
        if (hit) {
          d = hit.numOwnedDocuments == null ? null : toNum(hit.numOwnedDocuments);
          v = hit.ownedSizeBytes != null ? toNum(hit.ownedSizeBytes) : d === 0 ? 0 : null;
        } else if (ds0 && chunksOf(cl0, p) === 0) { v = 0; d = 0; }
        one[p] = v;
        sizeT[p] = sizeT[p] === null || v === null ? null : sizeT[p] + v;
        docsT[p] = docsT[p] === null || d === null ? null : docsT[p] + d;
      });
    }
    var skewOf = function (vals) {   // null 在里面 = 不知道；只有一个分片、全是 0 时是 —
      if (vals.some(function (x) { return x === null; })) return 'UNKNOWN';
      if (vals.length < 2) return '—';
      var mx = Math.max.apply(null, vals), mn = Math.min.apply(null, vals), avg = vals.reduce(function (x, y) { return x + y; }, 0) / vals.length;
      if (!(mx > 0)) return '—';
      var r2 = function (x) { return Math.round(x * 100) / 100; };
      return { mm: mn > 0 ? r2(mx / mn) : '∞', ma: r2(mx / avg) };
    };
    var skewText = function (vals) { var k = skewOf(vals); return typeof k === 'string' ? k : m.shSkew(k.mm, k.ma, part.length, list.length); };
    var vp = String(srvVer()).split('.').map(Number), distVer = vp[0] > 6 || (vp[0] === 6 && ((vp[1] || 0) > 0 || (vp[2] || 0) >= 3));
    var skew = { size: dist ? skewText(part.map(function (p) { return sizeT[p]; })) : distVer ? 'UNKNOWN' : null,
      docs: dist ? skewText(part.map(function (p) { return docsT[p]; })) : distVer ? 'UNKNOWN' : null,
      chunks: skewText(part.map(function (p) { return byShard[p] || 0; })) };
    var head = { balancer: mode, inRound: bal.inBalancerRound == null ? null : !!bal.inBalancerRound, activeWindow: win,
      chunkSizeMB: cs.value != null ? toNum(cs.value) : null, shards: list.length, shardedCollections: colls.length, skew: skew };
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 分片
    var draining = [], rows = [];
    for (var n = 0; n < list.length; n++) {
      var sh = list[n], prim = [];
      for (var q = 0; q < dbs.length; q++) if (dbs[q].primary === sh._id) prim.push(dbs[q]._id);
      if (sh.draining) draining.push(sh._id);
      rows.push({ shard: sh._id, host: sh.host, draining: sh.draining ? true : '', zones: (sh.tags || []).join(', '),
        chunks: byShard[sh._id] || 0, size: dist ? sizeText(shardSize[sh._id] || 0) : '', primaryFor: prim.join(', ') });
    }
    dropBlank(rows, ['draining', 'zones', 'size', 'primaryFor']);
    out.push('', paint(o, CYAN, m.shTitleShards));
    renderRows(rows, o, out, false, rows.length);
    // 分片集合
    var crows = [], jumbo = 0;
    for (var c = 0; c < colls.length; c++) {
      var cl = colls[c], ns = cl._id;
      if (prefix && ns.indexOf(prefix) !== 0) continue;
      var st = byColl['u:' + key(cl.uuid)] || byColl['n:' + ns] || { shards: {}, total: 0, jumbo: 0 };
      var parts = [], sz = sizeBy[ns];
      for (var sk = Object.keys(st.shards).sort(), r = 0; r < sk.length; r++) {
        parts.push(sk[r] + ' ' + st.shards[sk[r]] + (sz && sz[sk[r]] != null ? ' (' + sizeText(sz[sk[r]]) + ')' : ''));
      }
      jumbo += st.jumbo;
      // 集合的倾斜：有 $shardedDataDistribution 时按数据量（sizeSkew），没有时按块数（chunkSkew），都是 max/avg
      var cv = dist ? part.map(function (p) { return (perColl[ns] || {})[p] === undefined ? null : perColl[ns][p]; }) : part.map(function (p) { return st.shards[p] || 0; });
      var ck0 = skewOf(cv), row = { ns: ns, key: key(cl.key), unique: cl.unique ? true : '', noBalance: cl.noBalance ? true : '', chunks: st.total, distribution: parts.join(', ') };
      row[dist ? 'sizeSkew' : 'chunkSkew'] = typeof ck0 === 'string' ? ck0 : ck0.ma;
      row.jumbo = st.jumbo || ''; row.orphans = orphans[ns] || '';
      crows.push(row);
    }
    dropBlank(crows, ['unique', 'noBalance', 'jumbo', 'orphans']);
    out.push('', paint(o, CYAN, m.shTitleColls));
    if (crows.length) renderRows(crows, o, out, false, crows.length); else out.push(m.shNoColls);
    var notes = [];
    if (mode === 'off') notes.push(m.shBalancerOff);
    if (draining.length) notes.push(m.shDraining(draining));
    if (jumbo > 0) notes.push(m.shJumbo(jumbo));
    if (part.length < list.length) notes.push(m.shSkewPart(part.length, list.length));
    notes.push(m.shSkewNote + (dist ? m.shSkewNew : distVer ? m.shSkewFail : m.shSkewOld));
    for (var x = 0; x < notes.length; x++) out.push(m.exNotes([notes[x]]));
    emit(out);
  }

  // ─── 均衡器和块迁移：sh.status() 里“最近 24 小时的迁移结果”那部分，逐条列出。要连 mongos。
  // 迁移记录在 config.changelog（moveChunk.start / commit / from / error），均衡轮次在 config.actionlog，
  // 正在进行的迁移在 config.migrations。源分片记 moveChunk.from，note 是 success 或 aborted
  function balancer(ns, opts) {
    var opts2 = typeof ns === 'string' ? Object.assign({}, opts, { ns: ns }) : ns;   // mt.balancer('shop.orders', {...}) 或 mt.balancer({...})
    var o = dbaOpts(opts2, ['docs', 'size', 'ms']), out = [], m = M(), a = admin(), cfg = curDb().getSiblingDB('config');
    if (helloDoc(a).msg !== 'isdbgrid') fail(m.shNotMongos('mt.balancer()'));
    var hours = o.hours == null ? 24 : toNum(o.hours), n = o.n == null ? 20 : toNum(o.n), since = new Date(Date.now() - hours * 3600000);
    cmdLine(o, 'balancerStatus; config.settings / migrations / collections {noBalance: true}; config.actionlog / changelog (newest first)', out);
    var find = function (coll, filter, sort, proj) {
      var q = { find: coll, filter: filter, sort: sort || { $natural: 1 }, limit: 20000, batchSize: 20000 };
      if (proj) q.projection = proj;
      var r = tryCmd(cfg, q, o);
      return r && r.ok && r.cursor ? r.cursor.firstBatch : [];
    };
    var bal = attempt(rawCmd, a, { balancerStatus: 1 }) || {}, bs = find('settings', { _id: 'balancer' })[0] || {};
    var mode = bal.mode || (bs.stopped ? 'off' : null);
    // 三件事分开写：均衡器开没开（mode）、这一刻在不在一轮均衡里（inBalancerRound）、config.migrations 里有几条迁移记录
    var head = { balancer: mode, inRound: bal.inBalancerRound == null ? null : !!bal.inBalancerRound,
      activeWindow: isDoc(bs.activeWindow) ? bs.activeWindow.start + '-' + bs.activeWindow.stop : null };
    // changelog、actionlog 从新往旧读（cfgTail：只有 _id 索引，不按 time 排序、不扫整个集合），最多 2 万条：
    // 记录特别多时，截掉的是最早的，不是最新的。超时照常报错，其他失败（比如没权限）当作没有记录，和原来一样
    var tail = function (coll, what) {
      try { return cfgTail(cfg, coll, what, since.getTime(), 20000, o, { time: 1, what: 1, ns: 1, details: 1 }); } catch (e) { if (e && e.mtTimeout) throw e; return { docs: [], capped: false }; }
    };
    // 均衡轮次：什么都没迁的轮次不一定记
    var rt = tail('actionlog', ['balancer.round']), rounds = rt.docs.reverse(), moved = 0, errs = 0, lastErr = '';
    for (var i = 0; i < rounds.length; i++) {
      var dt = rounds[i].details || {};
      moved += toNum(dt.chunksMoved) || 0;
      if (dt.errorOccured) { errs++; lastErr = dt.errmsg || ''; }
    }
    if (rounds.length) head.rounds = rounds.length + ' (chunksMoved ' + moved + (errs ? ', errors ' + errs : '') + ')';
    // 迁移：按时间顺序配对，start 给出开始时间，commit 给出文档数和字节数，from（源分片）给出结果
    var et = tail('changelog', ['moveChunk.start', 'moveChunk.commit', 'moveChunk.from', 'moveChunk.error']), evs = et.docs.reverse();
    // 同一毫秒的几条按迁移的步骤排（3.6 上 commit 和 from 常常时间相同）：倒序取再倒回来以后，时间相同的先后会反过来，
    // from 跑到 commit 前面就配不上文档数和字节数
    var STEP = { 'moveChunk.start': 0, 'moveChunk.commit': 1, 'moveChunk.from': 2, 'moveChunk.error': 2 };
    evs.sort(function (p1, p2) { return (p1.time - p2.time) || (STEP[p1.what] - STEP[p2.what]); });
    var key = function (e) { var d = e.details || {}; return e.ns + '|' + valText(d.min, true, o) + '|' + d.from + '|' + d.to; };
    var starts = {}, commits = {}, rows = [], ok = 0, bad = 0;
    for (var j = 0; j < evs.length; j++) {
      var e = evs[j], d = e.details || {}, k = key(e);
      if (o.ns && !nsMatch(e.ns, o.ns)) continue;
      if (e.what === 'moveChunk.start') { starts[k] = e.time; continue; }
      if (e.what === 'moveChunk.commit') { commits[k] = d.counts || {}; continue; }
      var res = e.what === 'moveChunk.error' ? d.errmsg || 'error' : d.errmsg ? d.note + ': ' + d.errmsg : d.note || '';
      if (res === 'success') ok++; else bad++;
      var steps = 0;
      for (var dk = Object.keys(d), q = 0; q < dk.length; q++) if (/^step \d+ of \d+$/.test(dk[q])) steps += toNum(d[dk[q]]) || 0;
      var mk = Object.keys(d.min || {}), c = commits[k];
      rows.push({ time: e.time, ns: e.ns, from: d.from, to: d.to,
        range: mk.length === 1 ? valText(d.min[mk[0]], true, o) + ' → ' + valText((d.max || {})[mk[0]], true, o) : valText(d.min, true, o) + ' → ' + valText(d.max, true, o),
        docs: c && c.cloned != null ? toNum(c.cloned) : '', size: c && c.clonedBytes != null ? sizeText(c.clonedBytes) : '',
        ms: starts[k] ? e.time.getTime() - starts[k].getTime() : steps, result: res });
      delete starts[k]; delete commits[k];
    }
    head.migrations = ok + bad ? ok + bad + ' (success ' + ok + (bad ? ', failed ' + bad : '') + ')' : 0;
    var nsQ = o.ns ? (o.ns.indexOf('.') < 0 ? { $regex: '^' + o.ns.replace(/\W/g, '\\$&') + '\\.' } : o.ns) : null;
    var active = find('migrations', nsQ ? { ns: nsQ } : {});
    // 不参与自动均衡的集合（sh.disableBalancing）：只取 _id 和分片键
    var nbQ = { noBalance: true, dropped: { $ne: true } };
    if (nsQ) nbQ._id = nsQ;
    var noBal = find('collections', nbQ, { _id: 1 }, { _id: 1, key: 1 });
    head.migrationRecords = active.length;
    head.noBalance = noBal.length;
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    if (active.length) {
      var rr = [];
      for (var r = 0; r < active.length; r++) rr.push({ ns: active[r].ns, from: active[r].fromShard, to: active[r].toShard, min: valText(active[r].min, true, o), max: valText(active[r].max, true, o) });
      out.push('', paint(o, CYAN, m.blTitleRunning));
      renderRows(rr, o, out, false, rr.length);
    }
    if (noBal.length) {
      out.push('', paint(o, CYAN, m.blTitleNoBal));
      renderRows(noBal.map(function (x) { return { ns: x._id, key: valText(x.key, true, o) }; }), o, out, false, noBal.length);
    }
    out.push('', paint(o, CYAN, m.blTitleRecent(hours)));
    rows.reverse();   // 新的在前
    dropBlank(rows, ['docs', 'size']);
    if (rows.length) renderRows(n > 0 ? rows.slice(0, n) : rows, o, out, n > 0 && rows.length > n, rows.length); else out.push(m.blNone(hours));
    var notes = [];
    if (mode === 'off') notes.push(m.shBalancerOff);
    if (mode === 'off' && active.length) notes.push(m.blOffMigr);
    if (noBal.length) notes.push(m.blNoBal);
    if (bad) notes.push(m.blAborted(bad));
    if (errs) notes.push(m.blRoundErr(errs, lastErr));
    if (et.capped || rt.capped) notes.push(m.blLimit(20000));
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }

  // ─── 副本集配置：rs.conf() 排成表，加上各成员现在的状态（rs.status()）和默认读写关注（4.4 起）。
  // 延迟成员的字段 5.0 起叫 secondaryDelaySecs，之前叫 slaveDelay
  //
  // 故障模拟（failures / unavailable / remove / domain，一次只用一个）：不多发请求，全在客户端算，假设剩下的成员彼此连通，
  // 不看 oplog 新旧、catchUp 和网络分区。“不能”是确定的，“能”只是必要条件。每个成员有四种能力，各自独立：
  //   v 能投票、e 是合格的候选人、a 能确认 majority 写入、c 是在线的非延迟数据副本；true / false / null（不明）
  // 成员现在的状态（3.6～8.0 实测）：RECOVERING（维护模式）能投票、也能确认写入，但数据太旧的 RECOVERING 不复制，
  // 只看 stateStr 分不出来，所以确认写入算不明；STARTUP2 能投票（5.0 起新加的成员除外，见 rsEffVotes）、不能确认写入；
  // ROLLBACK 按文档能投票，确认写入没实测，算不明。不明的能力按乐观（true）、悲观（false）各算一遍：成员能力多了结果只会更好，
  // 两遍一样就是确定的，不一样就是 UNKNOWN。前提是有效配置和多数派的分母是确定的
  var RS_OK = { PRIMARY: 1, SECONDARY: 1 }, RS_OFF = { DOWN: 1, REMOVED: 1 };
  // 主节点：刚换主的一小会儿 rs.status 里可能有两个 PRIMARY（旧主节点的心跳还没更新）；自己是主节点时以自己为准，否则取最近当选的
  function rsPrimary(ms) {
    var p = null;
    for (var i = 0; i < ms.length; i++) {
      var x = ms[i];
      if (x.state !== 1) continue;
      if (x.self) return x;
      if (!p || (isDate(x.electionDate) && (!isDate(p.electionDate) || x.electionDate.getTime() > p.electionDate.getTime()))) p = x;
    }
    return p;
  }
  function rsVotes(x) { return x.votes == null ? 1 : toNum(x.votes); }
  function rsDelay(x) { return toNum(x.secondaryDelaySecs != null ? x.secondaryDelaySecs : x.slaveDelay) || 0; }
  // w: 'majority' 要等延迟成员时至少等多久：要从延迟成员里补足 need - fresh 个，取第 K 小的 delay（不取最大，也不累加）；
  // 不用等返回 0，补不足返回 null。提示 rsDelayAlways 和场景里的 DELAYED 用的都是它
  function rsDelayWait(delays, fresh, need) {
    if (fresh >= need) return 0;
    var d = delays.slice().sort(function (p, q) { return p - q; }), k = need - fresh;
    return k <= d.length ? d[k - 1] : null;
  }
  // 按配置、假设都正常时的能力
  function rsCapsCfg(x, ev) {
    var data = !x.arbiterOnly;
    return { v: ev, e: !x.arbiterOnly && toNum(x.priority) > 0, a: ev && data, c: data && rsDelay(x) === 0, d: data && rsDelay(x) > 0 };
  }
  // 按 rs.status() 里这个成员现在的状态：sm 是它在 rs.status() 里的那一项（没有时 undefined），ver 是配置版本
  function rsCapsNow(x, ev, sm, ver) {
    var data = !x.arbiterOnly, dl = rsDelay(x) > 0, prio = !x.arbiterOnly && toNum(x.priority) > 0;
    var off = { v: false, e: false, a: false, c: false, d: false }, unk = { v: ev ? null : false, e: prio ? null : false, a: ev && data ? null : false, c: data && !dl ? null : false, d: data && dl ? null : false, unknown: true };
    if (!sm) return unk;
    if (sm.health != null && toNum(sm.health) === 0) return off;
    var s = String(sm.stateStr || '');
    if (RS_OFF[s]) return off;
    if (sm.configVersion != null && ver != null && toNum(sm.configVersion) !== ver && toNum(sm.configVersion) !== -1) return unk;
    if (RS_OK[s]) return { v: ev, e: prio, a: ev && data, c: data && !dl, d: data && dl };
    if (s === 'ARBITER') return { v: ev, e: false, a: false, c: false, d: false };
    if (s === 'RECOVERING' || s === 'ROLLBACK') return { v: ev, e: false, a: ev && data ? null : false, c: false, d: false };
    if (s === 'STARTUP2') return { v: ev, e: false, a: false, c: false, d: false };
    return unk;
  }
  // 现在的有效投票权：5.0 起新加的成员在初始同步完成前不算投票成员（newlyAdded），rs.conf() 里看不出来；已有成员重新做
  // 初始同步时照样算（实测 8.0.4）。用 rs.status() 的 votingMembersCount（4.4 起）和配置里的投票成员数对照：差几个，
  // STARTUP2 里有投票权的就正好有几个时，它们就是新加的；对不上就分不出来（返回 null：和投票有关的结果写 UNKNOWN）。
  // 先确认 rs.conf() 和 rs.status() 是同一版配置：rs.status() 里自己那一项的 configVersion（3.6～8.0 都有，实测）
  // 和 rs.conf() 的 version 不一样，或者找不到，说明两次读取之间配置变了（或确认不了），计数不能对照，同样返回 null（ver 写明两边）。
  // 没有 votingMembersCount：3.6～4.2 本来就没有（实测），也没有 newlyAdded，按配置算；4.4 起应该有，没有、或者不知道服务端版本时
  // 认不出新加的成员，返回 null（noVmc 是服务端版本，不知道时是 null）。svFn 取服务端版本，只在缺这个字段时才调用
  function rsEffVotes(ms, byId, stat, ver, svFn) {
    var me = ((stat && stat.members) || []).filter(function (x) { return x && x.self; })[0];
    var sv = me && me.configVersion != null ? toNum(me.configVersion) : null;
    if (ver == null || sv == null || sv !== ver) return { ev: null, newly: [], ver: [sv, ver] };
    var ev = ms.map(function (x) { return rsVotes(x) > 0; }), n = ev.filter(Boolean).length;
    var vmc = stat && stat.votingMembersCount != null ? toNum(stat.votingMembersCount) : null;
    if (vmc == null) {
      var sv = svFn ? String(svFn() || '') : '';
      return sv && !verAtLeast(sv, 4, 4) ? { ev: ev, newly: [] } : { ev: null, newly: [], noVmc: sv || null };
    }
    if (vmc === n) return { ev: ev, newly: [] };
    var s2 = [];
    for (var i = 0; i < ms.length; i++) { var sm = byId[String(ms[i]._id)]; if (ev[i] && sm && sm.stateStr === 'STARTUP2') s2.push(i); }
    if (s2.length !== n - vmc) return { ev: null, newly: [], vmc: vmc, n: n };
    for (var j = 0; j < s2.length; j++) ev[s2[j]] = false;
    return { ev: ev, newly: s2.map(function (k) { return ms[k].host; }) };
  }
  // 一种能力组合下的结果。caps 里不能有 null（调用方先换成 true 或 false）
  function rsEval(ms, ev, caps) {
    var n = 0, dv = 0, nv = 0, cands = [], na = 0, fresh = 0, delays = [], dHosts = [], cp = 0, cpd = 0;
    for (var i = 0; i < ms.length; i++) {
      var c = caps[i];
      if (ev[i]) { n++; if (!ms[i].arbiterOnly) dv++; }
      if (c.v && ev[i]) nv++;
      if (c.e) cands.push(ms[i].host);
      if (c.a && ev[i] && !ms[i].arbiterOnly) { na++; if (rsDelay(ms[i]) > 0) { delays.push(rsDelay(ms[i])); dHosts.push([rsDelay(ms[i]), ms[i].host]); } else fresh++; }
      if (c.c) cp++;
      if (c.d) cpd++;
    }
    var em = Math.floor(n / 2) + 1, wm = Math.min(em, dv), q = nv >= em, el = q && cands.length > 0;
    var r = { n: n, dv: dv, em: em, wm: wm, nv: nv, q: q, cands: cands, el: el, na: na, cp: cp, cpd: cpd };
    r.eTol = el ? Math.min(nv - em, cands.length - 1) : null;
    if (!el) r.w = { st: 'UNAVAILABLE', why: 'noPrimary' };
    else if (na < wm) r.w = { st: 'UNAVAILABLE', why: 'ack', na: na, wm: wm };
    else if (fresh >= wm) r.w = { st: 'OK' };
    else {
      dHosts.sort(function (p, q2) { return p[0] - q2[0]; });
      r.w = { st: 'DELAYED', wait: rsDelayWait(delays, fresh, wm), who: dHosts.slice(0, wm - fresh).map(function (p) { return p[1]; }) };
    }
    r.wTol = r.w.st === 'UNAVAILABLE' ? null : Math.min(r.eTol, na - wm);
    r.cTol = cp > 0 ? cp - 1 : null;
    return r;
  }
  // 乐观、悲观各算一遍，各项转成要显示的文字，两遍不一样的写 UNKNOWN。ev 为 null（有效投票权分不出来）时选举和写入都是 UNKNOWN
  function rsJudge(ms, ev, caps, m) {
    var pick = function (b) { return caps.map(function (c) { var x = {}; for (var k in c) if (k !== 'unknown') x[k] = c[k] == null ? b : c[k]; return x; }); };
    var evs = ev || ms.map(function (x) { return rsVotes(x) > 0; });
    var hi = rsEval(ms, evs, pick(true)), lo = rsEval(ms, evs, pick(false)), t = m.rs;
    var unk = [];   // 有能力不明的成员
    for (var i = 0; i < ms.length; i++) if (['v', 'e', 'a', 'c', 'd'].some(function (k) { return caps[i][k] == null; })) unk.push(ms[i].host);
    var names = function (r) { return !r.cands.length ? '—' : rsHostList(r.cands, t) || t.nMembers(r.cands.length); };
    var wText = function (r) {
      if (r.w.st === 'OK') return 'OK';
      if (r.w.st === 'DELAYED') return 'DELAYED' + t.paren(t.wait(r.w.who, r.w.wait == null ? '?' : durText(r.w.wait)));
      return 'UNAVAILABLE' + t.paren(r.w.why === 'ack' ? t.ack(r.w.na, r.w.wm) : t.noPrimary);
    };
    var tolN = function (x) { return x == null ? '—' : String(x); };
    var range = function (a1, b1) { return a1 === b1 ? String(a1) : a1 + '～' + b1; };   // 悲观～乐观
    var same = function (f) { var a1 = f(hi), b1 = f(lo); return a1 === b1 ? a1 : null; };
    var un = 'UNKNOWN' + (unk.length ? t.paren(t.unknownBy(unk)) : '');
    var out = { hi: hi, lo: lo, unk: unk };
    // 候选人：两遍不一样时写悲观的那些，再注明可能还有谁
    var elNames = function () {
      if (same(names) !== null) return names(hi);
      var extra = hi.cands.filter(function (h2) { return lo.cands.indexOf(h2) < 0; });
      return (lo.cands.length ? names(lo) : '—') + t.paren(t.maybe(extra));
    };
    if (!ev) {
      out.quorum = un; out.electable = elNames(); out.write = un; out.eTol = '?'; out.wTol = '?';
      out.el = null; out.wSt = 'UNKNOWN';
    } else {
      out.quorum = (hi.q === lo.q ? (hi.q ? 'OK' : 'UNAVAILABLE') : 'UNKNOWN') + t.paren(t.votes(range(lo.nv, hi.nv), hi.em));
      out.electable = elNames();
      out.write = same(wText) || un;
      out.eTol = range(tolN(lo.eTol), tolN(hi.eTol));
      out.wTol = range(tolN(lo.wTol), tolN(hi.wTol));
      out.el = hi.el === lo.el ? hi.el : null;
      out.wSt = hi.w.st === lo.w.st && out.write !== un ? hi.w.st : 'UNKNOWN';
    }
    out.copies = range(lo.cp, hi.cp) + (hi.cpd ? t.paren(t.plusDelayed(range(lo.cpd, hi.cpd))) : '');
    out.cTol = range(tolN(lo.cTol), tolN(hi.cTol));
    out.cSt = lo.cp > 0 ? 'OK' : hi.cp === 0 ? 'UNAVAILABLE' : 'UNKNOWN';
    var rank = { UNAVAILABLE: 0, UNKNOWN: 1, DELAYED: 2, OK: 3 }, elSt = out.el === true ? 'OK' : out.el === false ? 'UNAVAILABLE' : 'UNKNOWN';
    out.sev = Math.min(rank[elSt], rank[out.wSt], rank[out.cSt]);
    out.tol = out.eTol + ' / ' + out.wTol + ' / ' + out.cTol;
    return out;
  }
  // 成员不超过 3 个、合起来不超过 60 个字符时才列出地址（IPv6 地址很长），否则只写个数
  function rsHostList(c, t) { var x = c.join(t.sep); return c.length <= 3 && x.length <= 60 ? x : null; }
  // 表头 tolerance 的一半（配置或现在）
  function rsTolText(j, t) {
    var r = j.hi;
    var e = j.el === false ? 'UNAVAILABLE' + t.paren(!r.q ? t.noQuorum(j.lo.nv, r.em) : t.noCand) : j.el === null ? 'UNKNOWN'
      : t.elecTol(j.eTol, j.lo.nv - j.lo.em === r.nv - r.em ? r.nv - r.em : (j.lo.nv - j.lo.em) + '～' + (r.nv - r.em),
        j.lo.cands.length === r.cands.length ? r.cands.length - 1 : (j.lo.cands.length - 1) + '～' + (r.cands.length - 1));
    var w = j.wSt === 'UNAVAILABLE' ? j.write : j.wSt === 'UNKNOWN' ? 'UNKNOWN' : j.wTol;
    var c = j.cSt === 'UNAVAILABLE' ? 'UNAVAILABLE' : j.cTol;
    var n = function (v) { return /^[\d～]+$/.test(String(v)) ? t.canLose(v) : t.sp + v; };   // 数字读作“还能挂 N 个”
    return t.tolLine(j.el === true && j.eTol !== '?' ? e : t.sp + e, n(w), n(c));
  }
  // 5.0 起没设过集群默认写关注时的隐含默认值：有仲裁节点、并且有投票权的数据成员不多于投票多数时是 w: 1，否则 majority
  function rsImplicitW(ms) {
    var n = 0, dv = 0, arb = 0;
    ms.forEach(function (x) { if (x.arbiterOnly) arb++; if (rsVotes(x) > 0) { n++; if (!x.arbiterOnly) dv++; } });
    return arb > 0 && dv <= Math.floor(n / 2) + 1 ? '{w: 1}' : '{w: majority}';
  }
  // remove 以后的配置：MongoDB 不会接受的返回原因（INVALID），能接受的返回 null；另外的提示放进 notes
  function rsRemoveCheck(rest, settings, m, notes) {
    var t = m.rs, v = rest.filter(function (x) { return rsVotes(x) > 0; });
    if (!rest.length) return t.rmNone;
    if (!v.length) return t.rmNoVoter;
    if (!rest.some(function (x) { return !x.arbiterOnly; })) return t.rmOnlyArb;
    if (!rest.some(function (x) { return !x.arbiterOnly && toNum(x.priority) > 0; })) return t.rmNoPrio;
    if (v.length > 7 || rest.length > 50) return t.rmTooMany;
    // 自定义写关注模式（3.6、4.4、8.0.4 实测）：用到的标签键一个成员都没有了，reconfig 被拒（No replica set tag key）；
    // 键还在、不同的值不够，reconfig 能过，但用这个模式的写入会失败
    var modes = isDoc(settings) && isDoc(settings.getLastErrorModes) ? settings.getLastErrorModes : {};
    for (var mk = Object.keys(modes), i = 0; i < mk.length; i++) {
      for (var tk = Object.keys(modes[mk[i]] || {}), j = 0; j < tk.length; j++) {
        var need = toNum(modes[mk[i]][tk[j]]), vals = {};
        rest.forEach(function (x) { if (isDoc(x.tags) && x.tags[tk[j]] != null) vals[String(x.tags[tk[j]])] = 1; });
        var have = Object.keys(vals).length;
        if (!have) return t.rmTagGone(mk[i], tk[j]);
        if (have < need) notes.push(t.rmTagShort(mk[i], need, tk[j], have));
      }
    }
    return null;
  }
  // 成员的写法：host 字符串或配置里的 _id（数字）；对不上的报错并列出现有成员
  function rsPick(ms, x, m) {
    var want = Array.isArray(x) ? x : [x], got = [];
    for (var i = 0; i < want.length; i++) {
      var w = want[i], hit = null;
      for (var j = 0; j < ms.length; j++) if (typeof w === 'number' ? toNum(ms[j]._id) === w : ms[j].host === String(w)) hit = j;
      if (hit === null) fail(m.rs.errMember(String(w), ms.map(function (y) { return y.host + ' (_id ' + toNum(y._id) + ')'; })));
      if (got.indexOf(hit) < 0) got.push(hit);
    }
    return got;
  }
  function rsconf(opts) {
    var o = dbaOpts(opts), out = [], m = M(), t = m.rs, a = admin();
    var simKeys = ['failures', 'unavailable', 'remove', 'domain'].filter(function (k) { return o[k] != null; });
    if (simKeys.length > 1) fail(t.errOne(simKeys));
    var sim = simKeys[0] || null;
    if (sim === 'failures' && toNum(o.failures) !== 1) fail(t.errFailures);
    var inj = Array.isArray(o._members);
    if (!inj) ensureRs(a, 'mt.rsconf()');
    cmdLine(o, 'rs.conf(); rs.status(); db.adminCommand({getDefaultRWConcern: 1})', out);
    var cfg = inj ? { _id: 'rs', version: 1, members: o._members, settings: o._settings || {} } : runCmd(a, { replSetGetConfig: 1 }).config || {}, st = cfg.settings || {};
    var ms = o._members || cfg.members || [], ver = cfg.version != null ? toNum(cfg.version) : null;
    // _members 没带 _status：当作所有成员都正常（只算配置）
    var stat = o._status !== undefined ? o._status : inj ? { ok: 1, members: ms.map(function (x, k) { return { _id: x._id, name: x.host, health: 1, stateStr: x.arbiterOnly ? 'ARBITER' : k === 0 ? 'PRIMARY' : 'SECONDARY', configVersion: ver, self: k === 0 }; }) }
      : attempt(rawCmd, a, { replSetGetStatus: 1 });
    var rwc = o._rwc !== undefined ? o._rwc : inj ? null : tryCmd(a, { getDefaultRWConcern: 1 }, o);
    var haveStat = !!(stat && stat.ok), byId = {}, self = null;
    for (var i = 0; haveStat && i < (stat.members || []).length; i++) { byId[String(stat.members[i]._id)] = stat.members[i]; if (stat.members[i].self) self = stat.members[i]; }
    var h = { set: cfg._id, version: ver, term: cfg.term != null ? toNum(cfg.term) : null, protocolVersion: toNum(cfg.protocolVersion),
      chainingAllowed: st.chainingAllowed, electionTimeoutMillis: toNum(st.electionTimeoutMillis), heartbeatIntervalMillis: toNum(st.heartbeatIntervalMillis),
      catchUpTimeoutMillis: toNum(st.catchUpTimeoutMillis), majorityJournalDefault: cfg.writeConcernMajorityJournalDefault };   // writeConcernMajorityJournalDefault，名字太长，缩短
    if (isDoc(st.getLastErrorModes) && Object.keys(st.getLastErrorModes).length) h.writeConcernModes = valText(st.getLastErrorModes, true, o);
    // 默认读写关注：4.4 起才有这个命令；没设过时 5.0 起返回隐含的默认值，括号里写来源
    if (rwc && rwc.ok) {
      if (rwc.defaultWriteConcern) h.defaultWriteConcern = valText(rwc.defaultWriteConcern, true, o) + ' (' + (rwc.defaultWriteConcernSource || 'global') + ')';   // 4.4 没有来源字段，设过才有值
      if (rwc.defaultReadConcern) h.defaultReadConcern = valText(rwc.defaultReadConcern, true, o) + ' (' + (rwc.defaultReadConcernSource || 'global') + ')';
    }
    var rmIdx = sim === 'remove' ? rsPick(ms, o.remove, m) : [], rest = ms.filter(function (x, k) { return rmIdx.indexOf(k) < 0; });
    // 选主要多少票；w: 'majority' 要几个确认：writeMajorityCount = min(投票多数, 有投票权的数据节点数)，和服务端的算法一样
    var maj = function (list) {
      var n = 0, dv = 0;
      list.forEach(function (x) { if (rsVotes(x) > 0) { n++; if (!x.arbiterOnly) dv++; } });
      var em = Math.floor(n / 2) + 1;
      return { n: n, dv: dv, em: em, wm: Math.min(em, dv) };
    };
    var mj = maj(ms), mr = sim === 'remove' ? maj(rest) : null;
    h.electionMajority = mj.em + ' / ' + mj.n + (mr ? ' → ' + mr.em + ' / ' + mr.n : '');
    h.writeMajority = mj.wm + ' / ' + mj.dv + (mr ? ' → ' + mr.wm + ' / ' + mr.dv : '');
    // 配置（假设都正常）和现在
    var evCfg = ms.map(function (x) { return rsVotes(x) > 0; }), capsCfg = ms.map(function (x, k) { return rsCapsCfg(x, evCfg[k]); });
    // 服务端版本：缺 votingMembersCount 时才要（db.version()）；测试注入 _ver，注入了 _members 却没给 _ver 时当 4.0
    var svMemo, svFn = function () { if (svMemo === undefined) svMemo = o._ver !== undefined ? String(o._ver || '') : inj ? '4.0.0' : srvVer(); return svMemo; };
    var jc = rsJudge(ms, evCfg, capsCfg, m), eff = haveStat ? rsEffVotes(ms, byId, stat, ver, svFn) : null;
    var capsNow = haveStat && eff.ev ? ms.map(function (x, k) { return rsCapsNow(x, eff.ev[k], byId[String(x._id)], ver); })
      : haveStat ? ms.map(function (x) { return rsCapsNow(x, rsVotes(x) > 0, byId[String(x._id)], ver); }) : null;
    var jn = capsNow ? rsJudge(ms, eff.ev, capsNow, m) : null;
    var elText = function (c) { var l = c.length ? rsHostList(c, t) : null; return c.length + (l ? t.paren(l) : ''); };
    var nowEl = !jn ? 'UNKNOWN' : jn.hi.cands.join() === jn.lo.cands.join() ? (jn.hi.cands.join() === jc.hi.cands.join() ? t.sameAsCfg : elText(jn.hi.cands))
      : elText(jn.lo.cands) + t.paren(t.maybe(jn.hi.cands.filter(function (h2) { return jn.lo.cands.indexOf(h2) < 0; })));
    h.electable = t.electable(elText(jc.hi.cands), nowEl);
    var tc = rsTolText(jc, t), tn = jn ? rsTolText(jn, t) : 'UNKNOWN';
    h.tolerance = t.cfgNow(tc, tn === tc ? t.sameAsCfg : tn);
    if (self && self.stateStr !== 'PRIMARY') h.seenFrom = self.name + ' (' + self.stateStr + ')';   // 不在主节点上看：现在的状态是这个成员眼里的
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    var rows = [];
    for (var j = 0; j < ms.length; j++) {
      var x = ms[j], delay = rsDelay(x), sm = byId[String(x._id)];
      rows.push({ id: toNum(x._id), host: x.host, state: sm ? sm.stateStr : '', priority: toNum(x.priority), votes: rsVotes(x),
        arbiter: x.arbiterOnly ? true : '', hidden: x.hidden ? true : '', delay: delay > 0 ? durText(delay) : '',
        buildIndexes: x.buildIndexes === false ? false : '', tags: isDoc(x.tags) && Object.keys(x.tags).length ? valText(x.tags, true, o) : '' });
    }
    dropBlank(rows, ['state', 'arbiter', 'hidden', 'delay', 'buildIndexes', 'tags']);
    renderRows(rows, o, out, false, rows.length);
    // 常见的配置问题，按上面的两个数算：投票成员是偶数个；有投票权的数据节点不超过投票多数时一个也不能挂（PSA，或者 3 个数据节点
    // 加 1 个仲裁节点）；延迟成员有投票权时，不延迟的数据节点不够 writeMajorityCount 个就每次都要等它，够的话挂掉几个后才要等。
    // 选举、写入各能容忍几个写在表头的 tolerance 里
    var notes = [], arbiters = ms.filter(function (y) { return y.arbiterOnly; }).length;
    var delayedVoters = [], delays = [];
    ms.forEach(function (y) { if (rsVotes(y) > 0 && !y.arbiterOnly && rsDelay(y) > 0) { delayedVoters.push(y.host); delays.push(rsDelay(y)); } });
    if (mj.n % 2 === 0) notes.push(m.rsEven(mj.n));
    if (arbiters > 0 && mj.dv - mj.wm <= 0) notes.push(m.rsWriteNone(mj.dv, mj.wm));
    if (delayedVoters.length) {
      var fresh = mj.dv - delayedVoters.length, wait = rsDelayWait(delays, fresh, mj.wm);
      if (wait) notes.push(m.rsDelayAlways(delayedVoters, mj.wm, fresh, durText(wait)));
      else notes.push(m.rsDelayLater(delayedVoters, fresh - mj.wm + 1, durText(Math.min.apply(null, delays))));
    }
    // 现在的状态有拿不准的地方
    if (!haveStat && (sim || !inj)) notes.push(t.nNoStatus(stat ? String(stat.codeName || stat.errmsg || '?') : '?'));
    if (eff && eff.newly.length) notes.push(t.nNewly(eff.newly));
    if (eff && !eff.ev) notes.push('noVmc' in eff ? t.nVmcMissing(eff.noVmc) : eff.ver ? t.nVerUnknown(eff.ver[0] == null ? '?' : eff.ver[0], eff.ver[1] == null ? '?' : eff.ver[1]) : t.nNewlyUnknown(eff.vmc, eff.n));
    if (jn && jn.unk.length) notes.push(t.nUnknown(jn.unk));
    // rs.status() 的计数（4.2 起有前两项）只代表现在的有效配置：对不上就写出来，以服务端为准
    if (haveStat && eff && eff.ev && stat.majorityVoteCount != null) {
      var en = eff.ev.filter(Boolean).length, edv = ms.filter(function (y, k) { return eff.ev[k] && !y.arbiterOnly; }).length, eem = Math.floor(en / 2) + 1;
      if (toNum(stat.majorityVoteCount) !== eem || (stat.writeMajorityCount != null && toNum(stat.writeMajorityCount) !== Math.min(eem, edv)))
        notes.push(t.nCount(toNum(stat.majorityVoteCount), stat.writeMajorityCount != null ? toNum(stat.writeMajorityCount) : '?', eem, Math.min(eem, edv)));
    }
    if (!sim) { for (var n0 = 0; n0 < notes.length; n0++) out.push(m.exNotes([notes[n0]])); emit(out); return; }
    // ── 场景表：第一行是现在（rs.status() 取不到时按配置），其余按严重程度排
    var baseCaps = capsNow || capsCfg, baseEv = capsNow ? eff.ev : evCfg, base = jn || jc;
    var row = function (name, j2) { return { scenario: name, quorum: j2.quorum, electable: j2.electable, majorityWrite: j2.write, copies: j2.copies, tolerance: j2.tol, _sev: j2.sev }; };
    var down = function (idx) { return baseCaps.map(function (c, k) { return idx.indexOf(k) >= 0 ? { v: false, e: false, a: false, c: false, d: false } : c; }); };
    var tag = function (y, k) {
      if (baseCaps[k].unknown) return t.tagUnknown;
      if (y.arbiterOnly) return t.tagArbiter;
      if (rsDelay(y) > 0) return t.tagDelayed;
      return rsVotes(y) > 0 ? '' : t.tagNoVote;
    };
    var srows = [], title;
    if (sim === 'failures') {
      title = t.titleFailures;
      for (var f = 0; f < ms.length; f++) {
        var fs = byId[String(ms[f]._id)];
        if (haveStat && fs && (toNum(fs.health) === 0 || RS_OFF[fs.stateStr])) continue;   // 已经不在线：算在“现在”那一行里
        srows.push(row(t.rowDown(ms[f].host + tag(ms[f], f)), rsJudge(ms, baseEv, down([f]), m)));
      }
    } else if (sim === 'unavailable') {
      var ui = rsPick(ms, o.unavailable, m);
      title = t.titleUnavail;
      srows.push(row(t.rowDown(ui.map(function (k) { return ms[k].host; }).join(t.sep)), rsJudge(ms, baseEv, down(ui), m)));
    } else if (sim === 'domain') {
      var key = String(o.domain), groups = {}, order = [], noTag = [];
      ms.forEach(function (y, k) {
        var tv = isDoc(y.tags) && y.tags[key] != null ? String(y.tags[key]) : null;
        if (tv === null) { noTag.push(k); return; }
        if (!groups[tv]) { groups[tv] = []; order.push(tv); }
        groups[tv].push(k);
      });
      if (!order.length) {
        var keys = {};
        ms.forEach(function (y) { if (isDoc(y.tags)) Object.keys(y.tags).forEach(function (k2) { keys[k2] = 1; }); });
        fail(Object.keys(keys).length ? t.errDomain(key, Object.keys(keys)) : t.errNoTags(key));
      }
      title = t.titleDomain(key);
      order.forEach(function (tv) { srows.push(row(t.rowGroup(tv, groups[tv].map(function (k) { return ms[k].host; })), rsJudge(ms, baseEv, down(groups[tv]), m))); });
      noTag.forEach(function (k) { srows.push(row(t.rowDown(ms[k].host + t.tagNoKey(key)), rsJudge(ms, baseEv, down([k]), m))); });
      if (noTag.length) notes.push(t.nNoTag(noTag.map(function (k) { return ms[k].host; }), key));
    } else {
      title = t.titleRemove(rmIdx.map(function (k) { return ms[k].host; }));
      var rmNotes = [], bad = rsRemoveCheck(rest, st, m, rmNotes), rname = t.rowRemove(rmIdx.map(function (k) { return ms[k].host; }));
      if (bad) { srows.push({ scenario: rname, quorum: 'INVALID' + t.paren(bad), electable: '', majorityWrite: '', copies: '', tolerance: '', _sev: -1 }); rmNotes.push(t.rmBad(bad)); }
      else {
        var keep = []; ms.forEach(function (y, k) { if (rmIdx.indexOf(k) < 0) keep.push(k); });
        var rEv = keep.map(function (k) { return baseEv ? baseEv[k] : null; });
        srows.push(row(rname, rsJudge(rest, baseEv ? rEv : null, keep.map(function (k) { return baseCaps[k]; }), m)));
        var rv = rmIdx.filter(function (k) { return rsVotes(ms[k]) > 0; }).length;
        if (rv > 1 && haveStat && (stat.votingMembersCount != null || verAtLeast(svFn(), 4, 4))) rmNotes.push(t.rmSteps(rv));   // 4.4 起一次 reconfig 只能改变一个投票成员
        if (mr.n % 2 === 0 && mj.n % 2 !== 0) rmNotes.push(m.rsEven(mr.n));   // 现在已经是偶数个时上面写过了
        if (!rmNotes.length) rmNotes.push(t.rmOk);
      }
      rmIdx.forEach(function (k) { var sm2 = byId[String(ms[k]._id)]; if (sm2 && sm2.stateStr === 'PRIMARY') rmNotes.push(t.rmPrimary(ms[k].host)); });
      // 5.0 起没设过集群默认写关注时，改变隐含默认写关注的 reconfig 会被拒（8.0.4 实测：PSA 去掉仲裁节点）
      if (rwc && rwc.ok && rwc.defaultWriteConcernSource === 'implicit' && rsImplicitW(ms) !== rsImplicitW(rest)) rmNotes.push(t.rmImplicitW(rsImplicitW(ms), rsImplicitW(rest)));
      notes = notes.concat(rmNotes);
    }
    srows.sort(function (p, q) { return p._sev - q._sev; });   // 稳定排序：同一级按成员顺序
    srows.unshift(row(capsNow ? t.rowNow : t.rowCfg, base));
    srows.forEach(function (r) { delete r._sev; });
    out.push('', paint(o, CYAN, '── ' + title + ' ──'));
    renderRows(srows, Object.assign({}, o, { cols: null, exclude: null }), out, false, srows.length);
    notes.push(t.nTol, t.nStatic);
    notes = notes.filter(function (x2, k2) { return notes.indexOf(x2) === k2; });
    for (var n1 = 0; n1 < notes.length; n1++) out.push(m.exNotes([notes[n1]]));
    emit(out);
  }
  // ─── 选举：谁什么时候当选、为什么、多久后能写。数据来源：
  // - replSetGetStatus：term（副本集建立以来发起过几次选举，失败的也算）、主节点的 electionDate；
  //   electionCandidateMetrics 只在主节点上有（这次当选的原因、前任、追了多少条 oplog、多久后可写），
  //   electionParticipantMetrics 是这个成员最近一次投票（4.0.x 后期版本起，3.6 没有）
  // - serverStatus().electionMetrics：这个成员启动以来自己发起的选举，按原因分（同上，3.6 没有）
  // - oplog 里成功当选时写一条 {op: 'n', o: {msg: 'new primary'}}：换主记录（没选上的、预选、退位后没人当选的都没有）。
  //   只有 {history: true} 才查，只扫最近 hours 小时（见下面），带 maxTimeMS，超时什么都不列出
  // - getLog：内存里最近的日志，用来补上历史里是哪个成员当的主
  var EL_CAUSES = ['electionTimeout', 'priorityTakeover', 'catchUpTakeover', 'stepUpCmd', 'freezeTimeout'];
  // 日志里哪个 term 是谁当选的：当选的成员自己记“Election succeeded”（带 term），投票的成员记收到的投票请求
  // （带 term 和 candidateIndex，是配置里 members 数组的下标）。4.4 起是结构化日志，之前是文本。返回 [term, 成员] 或 null
  // 返回 [term, 成员, 证据]：'log' 是这个成员自己记的当选（直接证据），'vote' 是它投了赞成票的候选人（推断：
  // 成员多时，同一个 term 可能是别的候选人拿到多数当选）。candidateIndex 是候选人发请求时那份配置里的下标，
  // 请求里带 configVersion，跟现在的配置版本不一样时不认（成员增删会让版本加 1，下标可能对到别人）。
  // 不比 configTerm：每次选举后它都跟着变，成员没变也会不一样（实测 7.0）
  function elLogTerm(r, self, hosts, cfgVer) {
    var at = r.attr || {}, m, v;
    if (r.json && r.id === 21450 && at.term != null) return [toNum(at.term), self, 'log'];
    var req = r.json && r.id === 23980 ? String(at.request || '') + ' ' + String(at.response || '') : r.json ? '' : r.msg;
    if ((m = /election succeeded, assuming primary role in term (\d+)/i.exec(req))) return [toNum(m[1]), self, 'log'];
    if ((m = /replSetRequestVotes: 1,.*dryRun: false, term: (\d+), candidateIndex: (\d+)/.exec(req)) && !/voteGranted: false/.test(req)) {
      if ((v = /configVersion: (\d+)/.exec(req)) && cfgVer != null && toNum(v[1]) !== cfgVer) return null;
      var hst = hosts[toNum(m[2])];
      return hst ? [toNum(m[1]), hst, 'vote'] : null;
    }
    return null;
  }
  function elections(opts) {
    var o = dbaOpts(opts, ['term', 'called', 'successful']), out = [], m = M(), el = m.el, a = admin(), now = Date.now();
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = 70;
    var kvOpts = Object.assign({}, o, { cols: null, exclude: null });
    ensureRs(a, 'mt.elections()');
    if (o.history) pressureGuard(o, out, 'elections', o.hours != null && !(toNum(o.hours) > 0) ? 1 : 0, -1, function () { o.history = false; });   // 压力大时不扫 oplog
    // 换主记录只扫最近 hours 小时（默认 24，0 = 整个 oplog）：find 带 ts 下限、从旧往新扫，服务端直接跳到起点，
    // 不用扫整个 oplog（4.4 起自动这样做，3.6～4.2 要带 oplogReplay；实测 20 万条里只看最近 2 万条）
    var hrs = o.hours == null ? 24 : Math.max(0, toNum(o.hours) || 0), fromSec = hrs > 0 ? Math.floor((now - hrs * 3600000) / 1000) : null;
    cmdLine(o, 'rs.status(); rs.conf(); db.serverStatus().electionMetrics; getLog global' +
      (o.history ? "; local.oplog.rs.find({" + (fromSec != null ? 'ts: {$gte: Timestamp(' + fromSec + ', 0)}, ' : '') + "op: 'n', 'o.msg': 'new primary'})" : ''), out);
    var st = isDoc(o._status) ? o._status : runCmd(a, { replSetGetStatus: 1 }), ss = attempt(rawCmd, a, { serverStatus: 1 }) || {};   // _status：测试用
    var cfg = (attempt(rawCmd, a, { replSetGetConfig: 1 }) || {}).config || {}, byId = {}, voters = 0;
    for (var cm = cfg.members || [], i = 0; i < cm.length; i++) { byId[String(cm[i]._id)] = cm[i].host; if (toNum(cm[i].votes) > 0) voters++; }
    var hostOfId = function (id) { return id == null || toNum(id) < 0 ? null : byId[String(id)] || ('_id ' + id); };
    var ms = st.members || [], me = null, pri = null;
    for (var j = 0; j < ms.length; j++) if (ms[j].self) me = ms[j];
    pri = rsPrimary(ms);
    var msT = function (x) { return x == null || isNaN(x) ? null : x < 1000 ? Math.max(0, Math.round(x)) + ' ms' : durText(Math.round(x / 1000)); };
    var gap = function (d1, d2) { return isDate(d1) && isDate(d2) ? d2.getTime() - d1.getTime() : null; };
    var elected = pri && isDate(pri.electionDate) ? pri.electionDate : null;
    var to = toNum((cfg.settings || {}).electionTimeoutMillis);
    headOut({ set: st.set, state: me ? me.stateStr : null, term: st.term != null ? toNum(st.term) : null, primary: pri ? pri.name : m.el.noPrimary,
      electedAt: elected, primaryFor: elected ? durText(Math.round((now - elected.getTime()) / 1000)) : null,
      voters: voters ? el.voters(voters, Math.floor(voters / 2) + 1) : null, electionTimeout: to ? msT(to) : null,
      uptime: ss.uptime != null ? durText(toNum(ss.uptime)) : null }, kvOpts, out);
    var notes = [];
    // 最近一次选举：只在主节点上有
    var cand = st.electionCandidateMetrics, part = st.electionParticipantMetrics, em = ss.electionMetrics;
    if (cand) {
      var why = String(cand.lastElectionReason || '');
      out.push('', paint(o, CYAN, el.titleLast));
      headOut({ elected: isDate(cand.lastElectionDate) ? cand.lastElectionDate : null, term: toNum(cand.electionTerm),
        reason: why ? why + (el.reasons[why] ? ' — ' + el.reasons[why] : '') : null, priorPrimary: hostOfId(cand.priorPrimaryMemberId),
        votesNeeded: toNum(cand.numVotesNeeded), priority: toNum(cand.priorityAtElection), catchUpOps: toNum(cand.numCatchUpOps),
        writableAfter: msT(gap(cand.lastElectionDate, cand.newTermStartDate)), majorityWritableAfter: msT(gap(cand.lastElectionDate, cand.wMajorityWriteAvailabilityDate)) }, kvOpts, out);
      if (why === 'electionTimeout' && hostOfId(cand.priorPrimaryMemberId)) notes.push(el.nLastTimeout(hostOfId(cand.priorPrimaryMemberId)));   // 没有前任：副本集刚建好或整个重启
      var mw = gap(cand.lastElectionDate, cand.wMajorityWriteAvailabilityDate);
      if (mw != null && mw >= 10000) notes.push(el.nSlowMajority(msT(mw)));
    }
    if (part) {
      out.push('', paint(o, CYAN, el.titleVote));
      var yes = part.votedForCandidate === true;
      headOut({ term: toNum(part.electionTerm), date: isDate(part.lastVoteDate) ? part.lastVoteDate : null, candidate: hostOfId(part.electionCandidateMemberId),
        voted: yes ? el.yes : el.no, why: !yes && part.voteReason ? String(part.voteReason) : null }, kvOpts, out);
    }
    if (em) {
      out.push('', paint(o, CYAN, el.titleCounts));
      var crow = [];
      for (var c = 0; c < EL_CAUSES.length; c++) {
        var x = em[EL_CAUSES[c]] || {};
        crow.push({ cause: EL_CAUSES[c], called: toNum(x.called) || 0, successful: toNum(x.successful) || 0, meaning: el.causes[EL_CAUSES[c]] });
      }
      renderRows(crow, o, out, false, crow.length);
      var cu = { n: toNum(em.numCatchUps) || 0, ok: toNum(em.numCatchUpsSucceeded) || 0, already: toNum(em.numCatchUpsAlreadyCaughtUp) || 0, skip: toNum(em.numCatchUpsSkipped) || 0,
        tmo: toNum(em.numCatchUpsTimedOut) || 0, fail: (toNum(em.numCatchUpsFailedWithError) || 0) + (toNum(em.numCatchUpsFailedWithNewTerm) || 0) + (toNum(em.numCatchUpsFailedWithReplSetAbortPrimaryCatchUpCmd) || 0) };
      headOut({ catchUps: el.catchUps(cu.n + cu.already, cu.already, cu.ok, cu.skip, cu.tmo, cu.fail), stepDownsByHigherTerm: toNum(em.numStepDownsCausedByHigherTerm) || 0 }, kvOpts, out);
      var ct = function (k) { return toNum((em[k] || {}).successful) || 0; };
      if (ct('electionTimeout')) notes.push(el.nTimeout(ct('electionTimeout')));
      if (ct('priorityTakeover')) notes.push(el.nPriority(ct('priorityTakeover')));
      if (ct('catchUpTakeover')) notes.push(el.nCatchUpTakeover(ct('catchUpTakeover')));
      if (cu.tmo || cu.fail) notes.push(el.nCatchUpFail(cu.tmo + cu.fail));
      if (toNum(em.numStepDownsCausedByHigherTerm)) notes.push(el.nHigherTerm(toNum(em.numStepDownsCausedByHigherTerm)));
    } else out.push('', el.old);
    if (o.history && me && me.state === 7) notes.push(el.nArbiter);   // 仲裁节点没有 oplog
    else if (o.history) {
      out.push('', paint(o, CYAN, fromSec != null ? el.titleHist(hrs) : el.titleHistAll));
      var q = { op: 'n', 'o.msg': 'new primary' };
      if (fromSec != null) q.ts = { $gte: tsMake(fromSec, 0) };
      var rd = oplogRead(q, { ts: 1, t: 1, wall: 1 }, o, 0), hs = rd.docs, cut = rd.cut, err = rd.err;
      if (cut || err) hs = [];   // 从旧往新扫，超时时扫到的是较早的几任，不列出，免得当成最近的
      hs.reverse();   // 新的在前
      // 是哪个成员当的主：现在的主节点是最新一任；主节点上还知道前一任；再按 term 对上内存里的日志（投票请求、当选的记录）
      // 每一任是哪个成员，带上证据（source）：status 现在的主节点；priorPrimary 主节点记得的前任；
      // log 当选的成员自己的日志；vote 这个成员投了赞成票的候选人（推断）。同一个 term 有几种证据时取最直接的
      var byTerm = {}, hosts = (cfg.members || []).map(function (x) { return x.host; }), rank = { log: 2, vote: 1 };
      var cfgVer = cfg.version != null ? toNum(cfg.version) : null;
      var lines = (attempt(rawCmd, a, { getLog: 'global' }) || {}).log || [];
      for (var li = 0; li < lines.length; li++) {
        var r = logLine(lines[li]), tw = r ? elLogTerm(r, me ? me.name : null, hosts, cfgVer) : null;
        if (tw && tw[1] && (!byTerm[tw[0]] || rank[tw[2]] >= rank[byTerm[tw[0]].src])) byTerm[tw[0]] = { host: tw[1], src: tw[2] };
      }
      var rows = [];
      for (var h = 0; h < hs.length; h++) {
        var d = hs[h], when = isDate(d.wall) ? d.wall : tsDate(d.ts), term = d.t != null ? toNum(d.t) : null, host = null, src = '';
        var curTerm = h === 0 && pri && term != null && term === toNum(st.term);   // 最新一任就是现在的主节点（同一个 term）
        if (curTerm) { host = pri.name; src = 'status'; }
        else if (h === 1 && cand && toNum(cand.electionTerm) === toNum(st.term) && toNum(hs[0].t) === toNum(st.term)) {
          host = hostOfId(cand.priorPrimaryMemberId); src = host ? 'priorPrimary' : '';
        }
        if (!host && term != null && byTerm[term]) { host = byTerm[term].host; src = byTerm[term].src; }
        // untilNext：到下一条换主记录的时间。中间可能有一段没有主节点（退位后没人当选），所以不叫“当了多久”；
        // 最新一条只有确认现在还是它当主（同一个 term）才写“至今”
        var next = h > 0 ? (isDate(hs[h - 1].wall) ? hs[h - 1].wall : tsDate(hs[h - 1].ts)) : null;
        rows.push({ time: when, term: term, primary: host || '', source: src,
          untilNext: durText(Math.round(((next ? next.getTime() : now) - when.getTime()) / 1000)) + (next ? '' : curTerm ? el.sinceNow : el.noNewer) });
      }
      var lim = limitOf(o);
      if (rows.length) renderRows(rows.slice(0, lim), o, out, false, rows.length);
      else if (!err && !cut) out.push(el.noHist);
      if (err) out.push(err);
      if (cut) notes.push(el.nCut(maxT(o)));
      // 要看的范围比 oplog 窗口长：更早的换主已经不在 oplog 里了（最早一条还是建副本集时那条，就是还没覆盖过，不提示）
      if (fromSec != null && !err && !cut) {
        var first = attempt(function () { var x = capCur(curDb().getSiblingDB('local').getCollection('oplog.rs').find({}, { ts: 1, op: 1, 'o.msg': 1 }).sort({ $natural: 1 }).limit(1), o).toArray(); return x; });
        var f0 = first && first[0], t0 = f0 ? tsDate(f0.ts) : null;
        if (t0 && t0.getTime() > fromSec * 1000 && !(f0.op === 'n' && f0.o && f0.o.msg === 'initiating set')) notes.push(el.nWindow(dateText(t0, o._tz), durText(Math.round((now - t0.getTime()) / 1000))));
      }
      // 换主频繁：24 小时内 3 次以上（term 1 是副本集建好后的第一次选举，不算换主）
      var day = 0;
      for (var y = 0; y < rows.length; y++) if (rows[y].term !== 1 && now - rows[y].time.getTime() <= 86400000) day++;
      if (day >= 3) notes.push(el.nFlap(day));
    } else notes.push(el.nHistory);
    if (me && me.state !== 1 && !cand && em) notes.push(el.nNotPrimary(me.stateStr));
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }
  // oplog 没写满时，窗口只是“最早一条到现在”，还会变长：按这段时间的平均写入量估算写满后能覆盖多久。
  // fill = 已用 / 上限；用到 90% 以上算写满了（这时窗口就是实际能覆盖的）；不到 1 小时估不准，不估
  function oplogEst(secs, fill) { return fill != null && fill > 0 && fill < 0.9 && secs >= 3600 ? secs / fill : null; }
  // oplog 最早（dir 1）/ 最新（dir -1）的一条，按 $natural 只读一条（mt.oplog()、mt.repl() 共用）
  function oplogEdge(dir, o) {
    try { return capCur(curDb().getSiblingDB('local').getCollection('oplog.rs').find({}, { ts: 1 }).sort({ $natural: dir }).limit(1), o).toArray()[0]; } catch (e) {
      if (isAuthErr(e)) fail(M().unauthorized('find local.oplog.rs'));
      if (isTimeout(e)) throw asTmo(e, 'find local.oplog.rs', o);
      throw e;
    }
  }
  // 官方 3.6～8.0 名字带 oplog 的参数（实测 3.6.23、4.0.28、4.2.24、4.4.30、5.0.33、6.0.4、6.0.9、6.0.11、6.0.28、7.0.0、7.0.2、7.0.48、8.0.4、8.0.38）。
  // 不在名单里的列到 otherParams：多半是定制版本自己加的，可能改变 oplog 的上限规则。官方新版本加了参数时 CI 上 otherParams 不为空，补进来
  var OPLOG_PARAMS = {};
  ('bgSyncOplogFetcherBatchSize featureFlagOplogVisibility initialSyncOplogBuffer initialSyncOplogBufferPeekCacheSize initialSyncOplogFetcherBatchSize internalQueryEnableLoggingV2OplogEntries maxNumberOfBatchedOperationsInSingleOplogEntry maxNumberOfTransactionOperationsInSingleOplogEntry maxOplogTruncationPointsAfterStartup maxOplogTruncationPointsDuringStartup maxSizeOfBatchedOperationsInSingleOplogEntryBytes minOplogEntriesPerThread minOplogTruncationPoints numInitialSyncOplogFindAttempts oplogApplicationEnforcesSteadyStateConstraints oplogBatchDelayMillis oplogFetcherInitialSyncMaxFetcherRestarts oplogFetcherSteadyStateMaxFetcherRestarts oplogFetcherUsesExhaust oplogInitialFindMaxSeconds oplogNetworkTimeoutBufferSeconds oplogRetriedFindMaxSeconds oplogSamplingAsyncEnabled oplogSamplingAsyncYieldIntervalMs oplogSamplingLogIntervalSeconds oplogTruncationCheckPeriodSeconds oplogTruncationPointSizeMB recoverFromOplogAsStandalone recoverToOplogTimestamp reshardingOplogApplierMaxLockRequestTimeoutMillis reshardingOplogBatchLimitBytes reshardingOplogBatchLimitOperations reshardingOplogBatchTaskCount reshardingOplogFetcherSleepMillis rollbackRemoteOplogQueryBatchSize skipOplogSampling tenantMigrationOplogBufferPeekCacheSize tenantMigrationOplogFetcherBatchSize').split(' ').forEach(function (k) { OPLOG_PARAMS[k] = true; });
  // 官方的截断参数和默认值（4.2 起；oplogTruncationCheckPeriodSeconds 5.0 起，7.0 没有；skipOplogSampling 7.0），和默认值不同才列
  var OPLOG_TRUNC_DEF = { minOplogTruncationPoints: '10', maxOplogTruncationPointsAfterStartup: '100', maxOplogTruncationPointsDuringStartup: '100',
    oplogTruncationPointSizeMB: '0', oplogTruncationCheckPeriodSeconds: '300', skipOplogSampling: 'false' };
  function paramText(v) {
    if (v == null || typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') return String(v);
    if (isDoc(v)) return '{' + Object.keys(v).map(function (k) { return k + ': ' + paramText(v[k]); }).join(', ') + '}';
    var n = toNum(v);
    return n != null ? String(n) : String(v);
  }
  // mt.oplog() 的截断部分：影响 oplog 截断的状态和参数，总是列出；超出配置上限 10% 以上时说是什么挡住了截断。
  // WiredTiger 按截断点（stone）整段删，正常也会略超上限，所以留 10%。官方 4.0 起不删提交点、稳定 checkpoint 之后的条目，
  // 4.4 起不删 oplogMinRetentionHours 以内的。被挡住时 oplog 留下的差不多就是挡住的那一点之后的条目（之前的照样按截断点删），
  // 所以那一点落后最新一条超过窗口的一半（至少 10 秒）才算是它挡住的。截断要等写满下一个截断点才触发，大量写入后没有新写入时也会暂时超出。每样单独读，读不到只在那一行写原因，不影响其他行。
  // 测试注入：o._trunc = { status, ss, cmdline, params, dbStats, ver }，给了哪个就不执行对应的命令
  function oplogTrunc(o, a, cs, lastSec, win, fill, out) {
    var m = M(), ot = m.ot, T = isDoc(o._trunc) ? o._trunc : {}, h = {}, parts = [], miss = [], others = {};
    var get = function (k, d, cmd) {
      if (k in T) return T[k];
      try { return rawCmd(d, cmd, o); } catch (e) { return { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    };
    var why = function (name, r) {
      if (isAuthErr(r)) return ot.noPriv(name);
      return ot.failed(name, String(r && (r.codeName || r.errmsg) || r).slice(0, 120));
    };
    var sec = function (x) { var t = isDoc(x) && x.ts != null ? x.ts : x; return t != null && typeof t === 'object' ? tsParts(t)[0] : null; };
    var at = function (s) { return dateText(new Date(s * 1000), o._tz) + ot.behind(durText(Math.max(0, lastSec - s))); };
    var v40 = verAtLeast(T.ver != null ? String(T.ver) : srvVer(), 4, 0), cpLag = null, ckLag = null, ret = null, hasTrunc = null;
    var st = get('status', a, { replSetGetStatus: 1 });
    if (st && st.ok) {
      var lc = sec((st.optimes || {}).lastCommittedOpTime);
      if (lc) { h.commitPoint = at(lc); cpLag = Math.max(0, lastSec - lc); }
      var ckTs = st.lastStableRecoveryTimestamp != null ? st.lastStableRecoveryTimestamp : st.lastStableCheckpointTimestamp;
      if (ckTs != null) {
        var ck = sec(ckTs);
        if (ck) { h.stableCheckpoint = at(ck); ckLag = Math.max(0, lastSec - ck); } else h.stableCheckpoint = ot.none;
      }
    } else { h.commitPoint = why('replSetGetStatus', st); miss.push('rs.status()'); }
    var ss = get('ss', a, { serverStatus: 1 });
    if (ss && ss.ok) {
      var se = isDoc(ss.storageEngine) ? ss.storageEngine : {}, tr = ss.oplogTruncation;
      if (se.supportsCommittedReads != null) h.majorityReadConcern = se.supportsCommittedReads ? ot.on : ot.off;
      hasTrunc = isDoc(tr);
      if (hasTrunc) {
        if (toNum(tr.oplogMinRetentionHours) > 0) { ret = toNum(tr.oplogMinRetentionHours); h.minRetentionHours = ret; }
        var us = toNum(tr.totalTimeTruncatingMicros) || 0;
        h.truncations = ot.trunc(toNum(tr.truncateCount) || 0, us < 1e6 ? Math.round(us / 1000) + ' ms' : durText(us / 1e6), durText(toNum(ss.uptime)));
      } else h.truncations = ot.noTrunc;
    } else { h.truncations = why('serverStatus', ss); miss.push('serverStatus'); }
    var ds = get('dbStats', curDb().getSiblingDB('local'), { dbStats: 1 });
    if (ds && ds.ok) {
      var fu = toNum(ds.fsUsedSize), ft = toNum(ds.fsTotalSize), sto = toNum(cs.storageSize);
      if (ft > 0) h.fs = ot.fs(sizeText(fu), sizeText(ft), pctText(fu, ft)) + (sto != null ? ot.fsOplog(sizeText(sto), pctText(sto, ft)) : '');
    } else h.fs = why('dbStats', ds);
    var co = get('cmdline', a, { getCmdLineOpts: 1 });
    if (co && co.ok) {
      var rep = isDoc(co.parsed) && isDoc(co.parsed.replication) ? co.parsed.replication : {}, mb = toNum(rep.oplogSizeMB), mx = toNum(cs.maxSize);
      h['startup.oplogSizeMB'] = mb == null ? ot.sizeDefault : mb + (mx > 0 && Math.abs(mx - mb * 1048576) > 1048576 ? ot.resized(sizeText(mx)) : '');
    } else h['startup.oplogSizeMB'] = why('getCmdLineOpts', co);
    var gp = get('params', a, { getParameter: '*' });
    if (gp && gp.ok) {
      var chg = {}, nChg = 0, nOther = 0;
      Object.keys(gp).sort().forEach(function (k) {
        if (!/oplog/i.test(k) || /^failpoint\./.test(k)) return;   // failpoint.*：开了 enableTestCommands 才有的测试开关，不是设置
        var vt = paramText(gp[k]);
        if (Object.prototype.hasOwnProperty.call(OPLOG_TRUNC_DEF, k)) { if (vt !== OPLOG_TRUNC_DEF[k]) { chg[k] = vt; nChg++; } } else if (!OPLOG_PARAMS[k]) { others[k] = vt; nOther++; }
      });
      if (nChg) h.params = chg;
      if (nOther) h.otherParams = others;
    } else h.params = why('getParameter', gp);
    out.push('', paint(o, CYAN, '── ' + ot.title + ' ──'));
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    var notes = [], held = function (lag) { return v40 && lag != null && lag >= Math.max(10, win / 2); };
    if (fill != null && fill > 1.1) {
      parts.push(ot.over((Math.round(fill * 10) / 10).toFixed(1)));
      if (held(cpLag)) parts.push(ot.heldCommit(durText(cpLag)));
      else if (held(ckLag)) parts.push(ot.heldCkpt(durText(ckLag)));
      else if (ret > 0 && win <= ret * 3600 * 1.1 + 600) parts.push(ot.heldRet(ret));
      else if (miss.length) parts.push(ot.unknown(miss));
      else {
        parts.push(ot.noCause);
        if (hasTrunc === false) parts.push(ot.noTruncSec);
        else if (!Object.keys(others).length) parts.push(ot.checkLog);
      }
      notes.push(parts);
    } else if (v40 && cpLag != null && cpLag >= 3600) notes.push([ot.willGrow(ot.cpName, durText(cpLag))]);
    else if (v40 && ckLag != null && ckLag >= 3600) notes.push([ot.willGrow(ot.ckName, durText(ckLag))]);
    if (Object.keys(others).length) notes.push([ot.other]);
    notes.forEach(function (p) { out.push(m.exNotes(p)); });
  }
  function oplog(opts) {
    var o = dbaOpts(opts), out = [];
    ensureRs(admin(), 'mt.oplog()');
    cmdLine(o, "rs.printReplicationInfo(); rs.status(); db.serverStatus(); getCmdLineOpts; getParameter: '*'; local dbStats", out);
    var local = curDb().getSiblingDB('local'), T = isDoc(o._trunc) ? o._trunc : {};
    var first = T.first ? { ts: T.first } : oplogEdge(1, o), last = T.last ? { ts: T.last } : oplogEdge(-1, o);
    if (!first || !last) fail(M().noOplog);
    var t1 = tsDate(first.ts), t2 = tsDate(last.ts);
    var secs = (t2.getTime() - t1.getTime()) / 1000;
    var cs = T.cs || collStats(local, 'oplog.rs') || {};
    var fill = toNum(cs.maxSize) > 0 && cs.size != null ? toNum(cs.size) / toNum(cs.maxSize) : null, est = oplogEst(secs, fill);
    var doc = prune({
      maxLogical: sizeText(cs.maxSize), usedLogical: sizeText(cs.size), fill: fill != null ? pctText(toNum(cs.size), toNum(cs.maxSize)) : null, disk: sizeText(cs.storageSize),
      firstEvent: t1, lastEvent: t2, window: durText(secs) + ' (' + (secs / 3600).toFixed(2) + ' h)',
      estWindow: est != null ? durText(est) + ' (' + (est / 3600).toFixed(2) + ' h)' : null, now: new Date()
    });
    var f = flatten(doc, o, null), keys = f.keys();
    kvLines(f, selectCols(keys, o.cols, o.exclude), o, out);
    if (fill != null && fill < 0.9) out.push(est != null ? M().opNotFull(pctText(toNum(cs.size), toNum(cs.maxSize)), durText(est)) : M().opShort(pctText(toNum(cs.size), toNum(cs.maxSize))));
    oplogTrunc(o, admin(), cs, tsParts(last.ts)[0], secs, fill, out);
    emit(out);
  }

  function status(opts) {
    var o = dbaOpts(opts), out = [];
    var a = admin();
    var iv = sampleIv(o);
    cmdLine(o, 'db.serverStatus()' + (iv > 0 ? M().sampled(iv) : ''), out);
    var smp = ssSample(a, o, out), s1 = smp.s1, s2 = smp.s2, s = smp.cur;
    var rate = function (a1, a2) { return smp.rate(a2, a1); };
    var r = s.repl;
    var role = s.process && /mongos/.test(s.process) ? 'mongos' : !r ? 'standalone' :
      (r.ismaster || r.isWritablePrimary) ? 'PRIMARY' : r.secondary ? 'SECONDARY' : r.arbiterOnly ? 'ARBITER' : 'OTHER';
    var doc = { host: s.host, version: s.version, role: role + (r && r.setName ? ' (' + r.setName + ')' : ''), uptime: durText(s.uptime) };
    var oc = s.opcounters || {};
    var names = ['insert', 'query', 'update', 'delete', 'getmore', 'command'];
    if (s2) {
      doc['ops/s'] = {};
      for (var i = 0; i < names.length; i++) { var k = names[i]; doc['ops/s'][k] = rate((s1.opcounters || {})[k], oc[k]); }
    } else {
      doc.opcounters = {};
      for (var j = 0; j < names.length; j++) { var k2 = names[j]; doc.opcounters[k2] = toNum(oc[k2]); }
    }
    var cn = s.connections || {};
    doc.connections = { current: toNum(cn.current), available: toNum(cn.available) };
    var gl = s.globalLock || {};
    if (gl.activeClients) doc.activeClients = { readers: toNum(gl.activeClients.readers), writers: toNum(gl.activeClients.writers) };
    if (gl.currentQueue) doc.queue = { readers: toNum(gl.currentQueue.readers), writers: toNum(gl.currentQueue.writers) };
    if (s2 && s.network && s1.network) {
      doc['network/s'] = { 'in': sizeText(rate(s1.network.bytesIn, s.network.bytesIn)), 'out': sizeText(rate(s1.network.bytesOut, s.network.bytesOut)) };
    }
    if (s.mem) doc.mem = { resident: sizeText(toNum(s.mem.resident) * 1048576), virtual: sizeText(toNum(s.mem.virtual) * 1048576) };
    var wc = s.wiredTiger && s.wiredTiger.cache;
    if (wc) {
      doc.cache = {
        used: sizeText(wc['bytes currently in the cache']), max: sizeText(wc['maximum bytes configured']),
        dirty: sizeText(wc['tracked dirty bytes in the cache'])
      };
    }
    // 分片集群里（mongos，以及分片、配置服务器上的 mongod）：多久没和配置服务器通信（lastSeenConfigServerOpTime 是配置服务器的时间，
    // 和本机时间比，时钟差也算在里面）；路由表（catalogCache）的 StaleConfig、刷新、刷新失败、等刷新的时间，两次采样时是每秒的量，
    // 只取一次时是启动以来的累计（8.0 正常启动后就有刷新失败，看速率）；mongos 上还有读写发到全部分片的比例（numHostsTargeted）
    var shd = s.sharding;
    if (isDoc(shd) && shd.configsvrConnectionString) {
      var sd = doc.sharding = {}, sfx = smp.sfx;
      var lt = isDoc(shd.lastSeenConfigServerOpTime) ? tsParts(shd.lastSeenConfigServerOpTime.ts)[0] : null;
      if (typeof lt === 'number' && lt > 0 && isDate(s.localTime)) sd.configLag = durText(Math.max(0, Math.round(s.localTime.getTime() / 1000 - lt)));
      var cc2 = (s.shardingStatistics || {}).catalogCache, cc1 = ((s1 || {}).shardingStatistics || {}).catalogCache;
      if (isDoc(cc2)) {
        var refr = function (c) { return isDoc(c) ? (toNum(c.countFullRefreshesStarted) || 0) + (toNum(c.countIncrementalRefreshesStarted) || 0) : null; };
        sd['staleConfig' + sfx] = smp.at('shardingStatistics.catalogCache.countStaleConfigErrors');
        var rf = smp.rate(refr(cc2), refr(cc1));
        sd['refreshes' + sfx] = rf == null ? null : Math.max(0, rf);
        sd['failedRefreshes' + sfx] = smp.at('shardingStatistics.catalogCache.countFailedRefreshes');
        var wt = smp.at('shardingStatistics.catalogCache.totalRefreshWaitTimeMicros');
        if (wt != null) { if (s2) sd['refreshWaitMs/s'] = Math.round(wt / 100) / 10; else sd.refreshWait = durText(Math.round(wt / 1e6)); }
        sd.activeRefreshes = (toNum(cc2.numActiveFullRefreshes) || 0) + (toNum(cc2.numActiveIncrementalRefreshes) || 0);
      }
      // 每种操作发到全部分片的次数 / 总次数（这段时间里的；只取一次时是启动以来的），没有的不写
      var nh2 = (s.shardingStatistics || {}).numHostsTargeted, nh1 = ((s1 || {}).shardingStatistics || {}).numHostsTargeted;
      if (isDoc(nh2)) {
        var parts = [];
        ['find', 'insert', 'update', 'delete', 'aggregate'].forEach(function (k) {
          var tot = function (h) { var x = isDoc(h) && isDoc(h[k]) ? h[k] : {}; return (toNum(x.allShards) || 0) + (toNum(x.manyShards) || 0) + (toNum(x.oneShard) || 0) + (toNum(x.unsharded) || 0); };
          var all = function (h) { return isDoc(h) && isDoc(h[k]) ? toNum(h[k].allShards) || 0 : 0; };
          var nAll = all(nh2) - (s2 ? all(nh1) : 0), nTot = tot(nh2) - (s2 ? tot(nh1) : 0);
          if (nTot > 0) parts.push(k + ' ' + nAll + '/' + nTot);
        });
        sd.allShards = parts.length ? parts.join(', ') : '0';
      }
    }
    var f = flatten(prune(doc), o, null), keys = f.keys();
    kvLines(f, selectCols(keys, o.cols, o.exclude), o, out);
    emit(out);
  }

  function notMongos(name) { if (helloDoc(admin()).msg === 'isdbgrid') fail(M().onMongosD(name)); }
  function nsMatch(x, ns) { return !ns || x === ns || String(x || '').indexOf(ns + '.') === 0; }

  // sort：'desc'（默认）/ 'asc' / 'ms'，或直接给排序文档
  // system.profile 上没有 ts 的索引：按 ts 排序要把整个集合读一遍再排（实测 3000 条 limit 10 读了 3000 条）。
  // 它是固定大小的集合，写入顺序就是时间顺序，按 $natural 正着、倒着读，读够 limit 条就停（读了 10 条）。
  // 按 millis 等别的字段排序只能整个读一遍再排
  function slowSort(s) {
    if (s == null || s === '' || s === 'desc') return { $natural: -1 };
    if (s === 'asc') return { $natural: 1 };
    if (s === 'ms') return { millis: -1, ts: -1 };
    if (isDoc(s) && Object.keys(s).length) return s;
    fail(M().badSort('mt.slow()', M().sortChoices.slow, '{millis: -1}'));
  }
  // 慢查询：读 system.profile，不改 profiler 设置
  // ─── profiler 的设置：每个库的级别和过滤条件（4.4 起），system.profile 存了多少、最早一条是什么时候。
  // slowms、sampleRate 是整个实例共用的（也决定哪些操作写进慢日志），放在表头
  function profStatus(dbName, opts) {
    var x = dbArg(dbName, opts), o = dbaOpts(x.opts), out = [], m = M();
    notMongos('mt.profile()');
    var dbsList = x.d ? [x.d] : dbsOf(dbNames(x.opts));
    cmdLine(o, (x.d ? "db.getSiblingDB(" + jsStr(x.d.getName()) + ")" : 'every db') + ': db.getProfilingStatus(); system.profile: $collStats, first / last ts', out);
    var rows = [], glob = null, l2 = [], short = [], skipped = [], g = profGuard(admin(), o);
    for (var i = 0; i < dbsList.length; i++) {
      var d = dbsList[i], name = d.getName();
      var p = profRead(d, o, g);
      if (p.skip) { skipped.push(name + ': ' + p.skip); p = {}; } else if (!glob) glob = p;
      // 先看 system.profile 在不在：对不存在的集合跑 $collStats，老 shell 会把错误打印出来
      var lc = name === 'local' ? null : tryCmd(d, { listCollections: 1, filter: { name: 'system.profile' }, nameOnly: true }, o);
      var has = !!(lc && lc.ok && lc.cursor && lc.cursor.firstBatch && lc.cursor.firstBatch.length);
      var cs = has ? collStats(d, 'system.profile', o) : null, first = null, last = null;
      if (cs && cs.count > 0) {
        var pc = d.getCollection('system.profile');
        first = attempt(getProp, capCur(pc.find({}, { ts: 1 }).sort({ $natural: 1 }).limit(1), o).toArray()[0], 'ts');
        last = attempt(getProp, capCur(pc.find({}, { ts: 1 }).sort({ $natural: -1 }).limit(1), o).toArray()[0], 'ts');
      }
      var win = isDate(first) && isDate(last) ? (last.getTime() - first.getTime()) / 1000 : null, lv = p.was == null ? '' : toNum(p.was);
      if (lv === 2) l2.push(name);
      // 开着 profiler、system.profile 快满了、只存了不到 1 小时：慢查询很快就被覆盖
      // 满了：到了上限的 90%，或者剩下的放不下两条（固定大小的集合会比上限少大约一条）
      var full = cs && cs.maxSize > 0 && (cs.size >= cs.maxSize * 0.9 || (cs.count > 0 && cs.size + 2 * cs.size / cs.count >= cs.maxSize));
      if (lv > 0 && full && win !== null && win < 3600) short.push(name + ' (' + durText(win) + ')');
      rows.push({ db: name, level: lv, filter: isDoc(p.filter) ? valText(p.filter, true, o) : '',
        docs: cs ? cs.count : '', size: cs ? sizeText(cs.size) + (cs.maxSize ? ' / ' + sizeText(cs.maxSize) : '') : '',
        oldest: isDate(first) ? first : '', window: win !== null ? durText(win) : '' });
    }
    glob = glob || {};
    headOut({ slowms: toNum(glob.slowms), sampleRate: toNum(glob.sampleRate) }, Object.assign({}, o, { cols: null, exclude: null }), out);
    dropBlank(rows, ['filter', 'docs', 'size', 'oldest', 'window']);
    renderRows(rows, o, out, false, rows.length);
    var notes = [];
    if (l2.length) notes.push(m.pfLevel2(l2));
    if (short.length) notes.push(m.pfShort(short));
    if (toNum(glob.slowms) === 0) notes.push(m.pfSlow0);
    if (skipped.length) notes.push(m.pfSkip(skipped));
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
    emit(out);
  }
  function slow(dbName, opts) {
    if (dbName && typeof dbName === 'object' && !isDbHandle(dbName)) { opts = dbName; dbName = null; }
    var o = dbaOpts(opts, SLOW_COLS.filter(function (k) { return SLOW_TEXT.indexOf(k) < 0; })), out = [];
    notMongos('mt.slow()');
    var d = isDbHandle(dbName) ? dbName : dbName ? curDb().getSiblingDB(String(dbName)) : curDb();
    var dn = d.getName();
    // 排除读 system.profile 自己和 profile 命令（level 2 时会被记下来）
    var filter = { ns: { $ne: dn + '.system.profile' }, 'command.profile': { $exists: false } };
    var user = {};
    if (toNum(o.ms)) user.millis = { $gte: toNum(o.ms) };
    if (o.ns) {
      var ns = String(o.ns);
      user.ns = ns.indexOf(dn + '.') === 0 ? ns : dn + '.' + ns;
    }
    var q = Object.keys(user).length ? { $and: [filter, user] } : filter;
    var sort = slowSort(o.sort);
    cmdLine(o, "db.getSiblingDB(" + jsStr(dn) + ").system.profile.find(" + valText(user, true, o) + ').sort(' + valText(sort, true, o) + ')', out);
    var st = profRead(d, o, profGuard(admin(), o)), stSkip = st.skip;
    if (stSkip) st = {};
    // 总数只在 {count: true} 时算（profile 集合调大了时 count 也是一次全表扫描）；平时多取一条，看还有没有更多
    var total = o.count ? toNum(runCmd(d, { count: 'system.profile', query: q }, o).n) || 0 : 0;
    var lim = limitOf(o), docs, more = false;
    try {
      var cur = capCur(d.getCollection('system.profile').find(q).sort(sort), o);
      docs = (lim < Infinity ? cur.limit(lim + 1) : cur).toArray();
      if (docs.length > lim) { more = true; docs = docs.slice(0, lim); }
    } catch (e) {
      if (isAuthErr(e)) fail(M().unauthorized('find ' + dn + '.system.profile'));
      if (isTimeout(e)) throw asTmo(e, 'find ' + dn + '.system.profile', o);
      throw e;
    }
    headOut({ db: dn, level: st.was, slowms: st.slowms, sampleRate: st.sampleRate }, Object.assign({}, o, { cols: null, exclude: null }), out);
    lastRows = docs.map(function (p) { return { op: p.op, ns: p.ns, command: p.command, originatingCommand: p.originatingCommand, stats: statsFromProfile(p) }; });
    var rows = docs.map(function (p, i) { return slowRow(p, i, o); });
    // 每行只有这条操作有的字段：竖排时不出现一堆空行，表格里没有的格子留空；列的顺序固定（SLOW_COLS）
    var seenCol = {};
    for (var r = 0; r < rows.length; r++) for (var ks = Object.keys(rows[r]), j = 0; j < ks.length; j++) seenCol[ks[j]] = true;
    var so = Object.assign({}, o, { missingText: '' });
    if (!(o.cols && o.cols.length)) so.cols = SLOW_COLS.filter(function (k) { return seenCol[k]; });
    renderRows(rows, so, out, false, Math.max(total, rows.length));
    if (more && !o.count) out.push(M().slMore(rows.length));
    if (stSkip) out.push(M().exNotes([M().slSkip(stSkip)]));
    else if (!rows.length && !st.was) out.push(M().profOff);
    emit(out);
  }

  // mt.slow() 的列：都来自 system.profile 的同一条记录，没有的不显示。读的看扫描和返回；写的看匹配、修改、插入、删除和
  // 索引键的增删；等待的几种（锁、flow control、缓存、读磁盘）、让出（numYield）、写冲突是 0 时不显示，有才说明慢在哪
  var SLOW_COLS = ['#', 'ts', 'ms', 'op', 'ns', 'error', 'app', 'plan', 'keysExamined', 'docsExamined', 'nreturned', 'nMatched', 'nModified', 'nUpserted',
    'ninserted', 'ndeleted', 'keysInserted', 'keysDeleted', 'hasSortStage', 'usedDisk', 'numYield', 'writeConflicts', 'lockWaitMs', 'flowWaitMs',
    'cacheWaitMs', 'diskRead', 'diskReadMs', 'cpuMs', 'planningMs', 'reslen', 'queryHash', 'client', 'user', 'command'];
  var SLOW_TEXT = ['ts', 'op', 'ns', 'error', 'app', 'plan', 'hasSortStage', 'usedDisk', 'diskRead', 'reslen', 'queryHash', 'client', 'user', 'command'];
  function sumMicros(x) {   // {r: 12, w: 3} 或一个数：加起来，微秒
    if (x == null) return 0;
    if (!isDoc(x)) return toNum(x) || 0;
    for (var ks = Object.keys(x), t = 0, i = 0; i < ks.length; i++) t += toNum(x[ks[i]]) || 0;
    return t;
  }
  function msOf(us) { return Math.round(us / 100) / 10; }   // 微秒 → 毫秒，一位小数
  // 操作失败了：4.0 起是 ok: 0 加 errName / errMsg / errCode，3.6 是 exception / exceptionCode。
  // 失败的操作服务端不记扫描数、修改数这些，所以这样的行只有耗时、等待和错误。
  // errMsg 常带一层外壳（"Exec error resulting in state DEAD :: caused by :: ..."），取最后一段
  function slowError(p) {
    var msg = p.errMsg != null ? p.errMsg : p.exception, code = p.errCode != null ? p.errCode : p.exceptionCode;
    if (msg == null && !(p.ok === 0 || p.ok === false)) return null;
    var text = String(msg == null ? '' : msg).split(':: caused by ::').pop().trim();
    var q = /^errmsg: "(.*)"$/.exec(text);
    if (q) text = q[1];
    var name = p.errName || (code != null ? 'code ' + toNum(code) : '');
    return (name && text ? name + ': ' + text : name || text).slice(0, 200);
  }
  function slowRow(p, i, o) {
    var cc = cleanCmd(p.command || p.query || {}), row = { '#': i + 1 };
    var put = function (k, v) { if (v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && isNaN(v))) row[k] = v; };
    var pos = function (k, v) { if (v > 0) row[k] = v; };   // 0 不显示
    put('ts', isDate(p.ts) ? p.ts : null); put('ms', toNum(p.millis)); put('op', p.op); put('ns', p.ns); put('error', slowError(p)); put('app', p.appName); put('plan', p.planSummary);
    var nums = ['keysExamined', 'docsExamined', 'nreturned', 'nMatched', 'nModified', 'nUpserted', 'ninserted', 'ndeleted', 'keysInserted', 'keysDeleted'];
    for (var j = 0; j < nums.length; j++) if (p[nums[j]] != null) put(nums[j], toNum(p[nums[j]]));
    if (p.hasSortStage === true) row.hasSortStage = true;
    if (p.usedDisk === true) row.usedDisk = true;
    pos('numYield', toNum(p.numYield)); pos('writeConflicts', toNum(p.writeConflicts));
    var lw = 0;
    if (isDoc(p.locks)) for (var ks = Object.keys(p.locks), k = 0; k < ks.length; k++) lw += isDoc(p.locks[ks[k]]) ? sumMicros(p.locks[ks[k]].timeAcquiringMicros) : 0;
    pos('lockWaitMs', msOf(lw));
    pos('flowWaitMs', msOf(isDoc(p.flowControl) ? sumMicros(p.flowControl.timeAcquiringMicros) : 0));
    var st = isDoc(p.storage) ? p.storage : {}, sd = isDoc(st.data) ? st.data : {};
    pos('cacheWaitMs', msOf(isDoc(st.timeWaitingMicros) ? toNum(st.timeWaitingMicros.cache) || 0 : 0));
    if (toNum(sd.bytesRead) > 0) row.diskRead = sizeText(toNum(sd.bytesRead));
    pos('diskReadMs', msOf(toNum(sd.timeReadingMicros) || 0));
    pos('cpuMs', p.cpuNanos != null ? Math.round(toNum(p.cpuNanos) / 1e5) / 10 : 0);
    if (toNum(p.planningTimeMicros) >= 1000) row.planningMs = msOf(toNum(p.planningTimeMicros));
    if (p.responseLength != null) put('reslen', sizeText(toNum(p.responseLength)));
    put('queryHash', p.queryHash || p.planCacheShapeHash);
    put('client', p.client); put('user', p.user);
    if (Object.keys(cc).length) row.command = valText(cc, true, o);
    return row;
  }
  // top 采样两次（mt.top()、mt.hot() 共用）：间隔同 ssSample；top 里没有进程信息，采样时前后各取一次 serverStatus
  // （去掉大的几段），看两次是不是同一个进程，不是就加一行说明、退回第二次的累计值。
  // 返回 {cur, base, dt}：cur 是（第二次的）totals，base 是第一次的（没采样时是 {}），dt 是间隔秒数（没采样时 0）
  function topSample(a, o, out) {
    var iv = sampleIv(o);
    var who = function () { return attempt(rawCmd, a, { serverStatus: 1, repl: 0, metrics: 0, locks: 0, wiredTiger: 0, tcmalloc: 0 }) || null; };
    var p1 = iv > 0 ? who() : null, t1 = runCmd(a, { top: 1 }).totals || {}, t2 = null;
    if (iv > 0) { sleep(iv * 1000); t2 = runCmd(a, { top: 1 }).totals || {}; }   // eslint-disable-line no-undef
    var brk = iv > 0 ? sampleBreak(p1, who()) : null;
    if (brk) { out.push(M().exNotes([M().smpReset(brk)])); t1 = t2; t2 = null; }
    return { cur: t2 || t1, base: t2 ? t1 : {}, dt: t2 ? iv : 0 };
  }
  // 按集合的读写耗时，相当于 mongotop；top 命令的时间单位是微秒
  function top(opts) {
    var o = dbaOpts(opts, ['totalMs', 'readMs', 'writeMs', 'ops']), out = [];
    var a = admin();
    notMongos('mt.top()');
    var iv = sampleIv(o);
    cmdLine(o, 'db.adminCommand({top: 1})' + (iv > 0 ? M().topSampled(iv) : M().topTotals), out);
    var ts = topSample(a, o, out), cur = ts.cur, base = ts.base, gone = [];
    var ns = o.ns ? String(o.ns) : '';
    var f = function (x, k, sub) { return toNum(x && x[k] && x[k][sub]) || 0; };
    var ms = function (us) { return Math.round(us / 1000); };
    var rows = [];
    for (var ks = Object.keys(cur), i = 0; i < ks.length; i++) {
      var k = ks[i];
      var c = cur[k], b = base[k];
      if (!k || !isDoc(c) || !c.total || !nsMatch(k, ns)) continue;
      var tot = f(c, 'total', 'time') - f(b, 'total', 'time');
      var n = f(c, 'total', 'count') - f(b, 'total', 'count');
      var rd = f(c, 'readLock', 'time') - f(b, 'readLock', 'time'), wr = f(c, 'writeLock', 'time') - f(b, 'writeLock', 'time');
      if (tot < 0 || n < 0 || rd < 0 || wr < 0) { gone.push(k); continue; }   // 集合删掉重建过：计数从头算了
      if (tot <= 0 && n <= 0) continue;
      rows.push({ ns: k, totalMs: ms(tot), readMs: ms(rd), writeMs: ms(wr), ops: n, us: tot });
    }
    rows.sort(function (x, y) { return y.us - x.us || y.ops - x.ops || (x.ns < y.ns ? -1 : 1); });
    rowsOut(rows.map(function (r) { delete r.us; return r; }), o, out);
    goneNote(gone, out);
    emit(out);
  }

  // "{2305843009213693955: Global, 3}" → "Global 3"；
  // "{...: Collection, 1162035566390870678, shop.orders}" → "Collection shop.orders"（去掉中间的哈希）
  function resName(id) {
    var m = /^\{\d+: ([^,]+), (.*)\}$/.exec(String(id || ''));
    if (!m) return String(id || '');
    var rest = m[2].replace(/^\d+, (?=\S)/, '');
    return m[1] + ' ' + rest;
  }
  // 锁模式兼容表：IS / IX / S / X；currentOp 里的 r / w / R / W 分别对应 IS / IX / S / X
  var LOCK_MODE = { r: 'IS', w: 'IX', R: 'S', W: 'X' };
  var LOCK_OK = { IS: { IS: 1, IX: 1, S: 1 }, IX: { IS: 1, IX: 1 }, S: { IS: 1, S: 1 }, X: {} };
  function lockConflicts(a, b) {
    a = LOCK_MODE[a] || a; b = LOCK_MODE[b] || b;
    return !!(LOCK_OK[a] && LOCK_OK[b]) && !LOCK_OK[a][b];
  }
  // 等锁：lockInfo 列出每个锁资源的持有者（granted）和排队者（pending），按 opid 关联 currentOp 补上耗时、客户端、命令。
  // 默认只列有人排队的锁，以及和排队者冲突的持有者；all 列出所有被占用的锁
  function locks(opts) {
    var o = dbaOpts(opts, ['opid', 'secs']), out = [];
    var a = admin();
    notMongos('mt.locks()');
    var all = !!o.all;
    // 空闲连接、空闲会话都没有 opid，也不等锁、不占锁（空闲事务的锁在 lockInfo 里也没有 opid，关联不上），不取；
    // 其余的都要：4.2 等版本的 Global 锁不在 lockInfo 里，要在全部操作里找等它的和占着它的
    var lq = opQ(o, { idle: false, sess: false });
    cmdLine(o, 'db.adminCommand({lockInfo: 1}); ' + curText(true, lq, o), out);
    var info = runCmd(a, { lockInfo: 1 }).lockInfo || [];
    var byOp = {};
    var lcur = curOps(a, true, o, lq);
    for (var ks = (lcur.inprog || []), i = 0; i < ks.length; i++) { var op = ks[i]; if (op.opid != null) byOp[String(op.opid)] = op; }
    var rows = [], waiting = new StrMap();
    // ci：lockInfo 里的 clientInfo（3.6 / 4.0 / 4.2 直接放在条目上），或 currentOp 的一条
    var add = function (res, mode, ci, state) {
      var op = ci.opid != null ? byOp[String(ci.opid)] : null;
      if (op && isSelfOp(op.command || {})) return;
      if (state === 'WAIT') waiting.set(String(ci.opid != null ? ci.opid : ci.desc), true);
      var cc = op ? cleanCmd(op.command || {}) : {};
      rows.push({
        resource: res, mode: mode || '', state: state,
        opid: ci.opid != null ? ci.opid : '', secs: op && op.secs_running != null ? toNum(op.secs_running) : '',
        client: ci.client || ci.client_s || '', desc: ci.desc || '', op: op ? op.op || '' : '', ns: op ? op.ns || '' : '',
        command: Object.keys(cc).length ? valText(cc, true, o) : ''
      });
    };
    for (var j = 0; j < info.length; j++) {
      var r = info[j];
      var pending = r.pending || [], granted = r.granted || [];
      if (!pending.length && !(all && granted.length)) continue;
      for (var n2 = 0; n2 < granted.length; n2++) {
        var x = granted[n2];
        if (!all && !pending.some(function (p) { return lockConflicts(x.mode, p.mode); })) continue;
        add(resName(r.resourceId), x.mode, x.clientInfo || x, 'HOLD');
      }
      for (var i2 = 0; i2 < pending.length; i2++) { var x2 = pending[i2]; add(resName(r.resourceId), x2.mode, x2.clientInfo || x2, 'WAIT'); }
    }
    // 4.2 等版本的 Global 锁不在 lockInfo 里：用 currentOp 的 waitingForLock 补上。
    // 等的是 locks 里最后一项；占着它的是同一把锁上模式冲突的操作
    var extra = new StrMap();
    Object.keys(byOp).forEach(function (k) {
      var op = byOp[k];
      if (!op.waitingForLock || waiting.has(k) || !isDoc(op.locks)) return;
      var names = Object.keys(op.locks), n = names[names.length - 1];
      if (!n) return;
      if (!extra.has(n)) {
        extra.set(n, true);
        for (var ks = Object.keys(byOp), i = 0; i < ks.length; i++) {
          var k2 = ks[i];
          var h = byOp[k2];
          if (!h.waitingForLock && isDoc(h.locks) && h.locks[n] && lockConflicts(h.locks[n], op.locks[n])) add(n, h.locks[n], h, 'HOLD');
        }
      }
      add(n, op.locks[n], op, 'WAIT');
    });
    rowsOut(rows, o, out);
    if (lcur.partial) out.push(M().exNotes([opPart(lcur.partial)]));   // 截断了：没找到等锁的也不能说没有
    else if (!waiting._keys.length) out.push(M().noLockWait);
    emit(out);
  }

  // 未提交的事务：currentOp 里带 transaction 字段的（空闲的事务是 type: idleSession）
  // 只要带 transaction 的：空闲的事务在 idleSessions 里（不用空闲连接）
  function txnQ(o) { return opQ(o, { idle: false, sess: true, match: [{ transaction: { $exists: true } }] }); }
  function txnSort(s) {
    if (s == null || s === '' || s === 'desc') return null;
    if (s === 'asc') return { openSecs: 1 };
    if (isDoc(s) && Object.keys(s).length) return s;
    fail(M().badSort('mt.txns()', M().sortChoices.txns, '{client: 1}'));
  }
  function txns(opts) {
    var o = dbaOpts(opts, ['txnNumber', 'openSecs', 'activeSecs', 'idleSecs', 'expiresIn', 'opid']), out = [], m = M();
    var spec = txnSort(o.sort), iv = sampleIv(o);
    cmdLine(o, 'db.serverStatus().transactions' + (iv > 0 ? m.engSampled(iv) : '') + '; ' + curText(true, txnQ(o), o) + '; getParameter: transactionLifetimeLimitSeconds, maxTransactionLockRequestTimeoutMillis', out);
    // 表头：serverStatus().transactions（4.0 起；prepared 4.2 起）。采样时开始、提交、中止是每秒的量；aborted% 是这段时间里
    // aborted / (committed + aborted)，不是同一批事务最后失败的比例
    var smp = ssSample(admin(), o, out), t = smp.cur.transactions;
    if (isDoc(t) && t.totalStarted != null) {
      var sfx = smp.sfx, at = function (k) { return smp.at('transactions.' + k); }, h = { open: toNum(t.currentOpen), active: toNum(t.currentActive), inactive: toNum(t.currentInactive) };
      if (t.currentPrepared != null) h.prepared = toNum(t.currentPrepared);
      h['started' + sfx] = at('totalStarted'); h['committed' + sfx] = at('totalCommitted'); h['aborted' + sfx] = at('totalAborted');
      var cm = h['committed' + sfx] || 0, ab = h['aborted' + sfx] || 0;
      if (cm + ab > 0) h['aborted%'] = Math.round(ab / (cm + ab) * 1000) / 10;
      // 两个超时：开了多久会被中止、事务里的操作等锁多久会失败（mt.vars({group: 'timeouts'}) 里也有）
      var tp = attempt(rawCmd, admin(), { getParameter: 1, transactionLifetimeLimitSeconds: 1, maxTransactionLockRequestTimeoutMillis: 1 });
      if (tp && tp.ok && tp.transactionLifetimeLimitSeconds != null) {
        var lk = toNum(tp.maxTransactionLockRequestTimeoutMillis);
        h.lifetimeLimit = durText(toNum(tp.transactionLifetimeLimitSeconds));
        h.lockTimeout = lk < 0 ? String(lk) : lk + ' ms';
      }
      headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
      out.push('');
    }
    var tcur = curOps(admin(), true, o, txnQ(o)), ops = tcur.inprog || [];
    var now = Date.now(), minSecs = toNum(o.secs) || 0;
    var secs = function (us) { return Math.round((toNum(us) || 0) / 1e6); };
    // expiryTime / startWallClockTime 在有的版本里是 ISO 字符串
    var asDate = function (v) {
      if (isDate(v)) return v;
      var d = typeof v === 'string' ? new Date(v) : null;
      return d && !isNaN(d.getTime()) ? d : null;
    };
    var seen = new StrMap(), rows = [];
    for (var j = 0; j < ops.length; j++) {
      var op = ops[j];
      var tx = op.transaction;
      if (!tx || !isDoc(tx)) continue;
      var p = tx.parameters || {};
      var id = op.lsid && op.lsid.id != null ? valText(op.lsid.id, true, o) : '';
      var key = id + '#' + valText(p.txnNumber, true, o);
      var r = seen.get(key);
      var row = {
        lsid: id, txnNumber: p.txnNumber != null ? toNum(p.txnNumber) : '',
        state: op.active ? 'active' : 'idle', openSecs: secs(tx.timeOpenMicros),
        activeSecs: secs(tx.timeActiveMicros), idleSecs: secs(tx.timeInactiveMicros),
        start: asDate(tx.startWallClockTime) || '',
        expiresIn: asDate(tx.expiryTime) ? Math.max(0, Math.round((asDate(tx.expiryTime).getTime() - now) / 1000)) : '',
        opid: op.active && op.opid != null ? op.opid : '',
        client: op.client || op.client_s || '', app: op.appName || '', ns: op.active ? op.ns || '' : ''
      };
      if (r) { if (row.state === 'active') seen.set(key, row); continue; }   // 同一事务有多条时，留正在执行的那条
      seen.set(key, row);
    }
    for (var sk = seen.keys(), i = 0; i < sk.length; i++) if (seen.get(sk[i]).openSecs >= minSecs) rows.push(seen.get(sk[i]));
    var cmp = spec ? rowCmp(spec) : null;
    rows.sort(function (x, y) { return (cmp ? cmp(x, y) : 0) || y.openSecs - x.openSecs; });
    rowsOut(rows, o, out);
    if (tcur.partial) out.push(M().exNotes([opPart(tcur.partial)]));
    else if (!rows.length && !minSecs) out.push(M().noTxn);
    emit(out);
  }

  // ─── 磁盘碎片 / 缓存：都来自 $collStats.storageStats.wiredTiger；经 mongos 时每个分片一条，加起来
  function wtStats(d, name, o) { return wtStatsOf(aggArr(d.getCollection(name), [{ $collStats: { storageStats: {} } }], o, 'cs')); }
  function wtStatsOf(docs) {
    if (!docs || !docs.length) return null;
    var reuse = function (w) { return toNum(((w || {})['block-manager'] || {})['file bytes available for reuse']) || 0; };
    var cached = function (w) { return toNum(((w || {}).cache || {})['bytes currently in the cache']) || 0; };
    var s = { storage: 0, reuse: 0, idxSize: 0, idxReuse: 0, cache: 0, idxCache: 0 };
    for (var i = 0; i < docs.length; i++) {
      var x = docs[i];
      var st = x.storageStats || {}, ix = st.indexDetails || {};
      s.storage += toNum(st.storageSize) || 0;
      s.idxSize += toNum(st.totalIndexSize) || 0;
      s.reuse += reuse(st.wiredTiger);
      s.cache += cached(st.wiredTiger);
      for (var ks = Object.keys(ix), j = 0; j < ks.length; j++) { var k = ks[j]; s.idxReuse += reuse(ix[k]); s.idxCache += cached(ix[k]); }
    }
    return s;
  }
  function pctText(a, b) { return b > 0 ? (a / b * 100).toFixed(1) + '%' : ''; }
  function dbArg(dbName, opts) {
    if (dbName && typeof dbName === 'object' && !isDbHandle(dbName)) return { d: null, opts: dbName };
    return { d: isDbHandle(dbName) ? dbName : dbName ? curDb().getSiblingDB(String(dbName)) : null, opts: opts };
  }

  // 删数据后 WiredTiger 文件里能复用、但还没还给操作系统的空间（compact 能回收）
  function frag(dbName, opts) {
    var x = dbArg(dbName, opts), d = x.d || curDb();
    var o = dbaOpts(x.opts, ['disk', 'reusable', 'pct', 'indexDisk', 'indexReusable']), out = [];
    if (!pressureGuard(o, out, 'frag', -1, null)) { emit(out); return; }   // 压力大时不执行
    var dn = d.getName();
    cmdLine(o, "db.getSiblingDB(" + jsStr(dn) + ").getCollectionInfos(); each: aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger['block-manager']", out);
    var rows = [], tData = 0, tIdx = 0, to = walkOpts(o), ks = collNames(d, to), go = walker(to, ks.length);
    for (var i = 0; i < ks.length && go(i); i++) {
      var name = ks[i];
      var s = wtStats(d, name, to);
      if (!s) continue;
      tData += s.reuse; tIdx += s.idxReuse;
      rows.push({
        row: {
          name: name, disk: sizeText(s.storage), reusable: sizeText(s.reuse), pct: pctText(s.reuse, s.storage),
          indexDisk: sizeText(s.idxSize), indexReusable: sizeText(s.idxReuse)
        },
        w: s.reuse + s.idxReuse
      });
    }
    rows.sort(function (a, b) { return b.w - a.w || (a.row.name < b.row.name ? -1 : 1); });
    rowsOut(pluck(rows, 'row'), o, out);
    out.push(M().fragTotal(sizeText(tData + tIdx), sizeText(tData), sizeText(tIdx)));
    walkNotes(to, out);
    emit(out);
  }

  // 各集合在 WiredTiger 缓存里占了多少；默认扫所有库
  function cache(dbName, opts) {
    var x = dbArg(dbName, opts);
    var o = dbaOpts(x.opts, ['cached', 'dataCached', 'indexCached', 'share']), out = [];
    var a = admin();
    notMongos('mt.cache()');
    if (!pressureGuard(o, out, 'cache', -1, null)) { emit(out); return; }   // 压力大时不执行
    var dbsList = x.d ? [x.d] : dbsOf(dbNames(x.opts));
    cmdLine(o, 'db.serverStatus().wiredTiger.cache; ' + (x.d ? "db.getSiblingDB(" + jsStr(x.d.getName()) + ")" : 'every db') +
      ': each collection aggregate([{$collStats: {storageStats: {}}}]) → wiredTiger.cache', out);
    var wc = (runCmd(a, { serverStatus: 1 }).wiredTiger || {}).cache || {};
    var used = toNum(wc['bytes currently in the cache']) || 0, max = toNum(wc['maximum bytes configured']) || 0;
    var dirty = toNum(wc['tracked dirty bytes in the cache']) || 0;
    headOut({ used: sizeText(used) + (max ? ' (' + pctText(used, max) + ')' : ''), max: sizeText(max),
      dirty: sizeText(dirty) + (max ? ' (' + pctText(dirty, max) + ')' : '') }, Object.assign({}, o, { cols: null, exclude: null }), out);
    var rows = [], sum = 0, to = walkOpts(o), inv = inventory(dbsList, to), go = walker(to, inv.length);
    for (var j = 0; j < inv.length && go(j); j++) {
      var d = inv[j].d, name = inv[j].info.name;
      var s = wtStats(d, name, to);
      if (!s || s.cache + s.idxCache <= 0) continue;
      var c = s.cache + s.idxCache;
      sum += c;
      rows.push({ row: { ns: d.getName() + '.' + name, cached: sizeText(c), dataCached: sizeText(s.cache), indexCached: sizeText(s.idxCache), share: pctText(c, used) }, w: c });
    }
    rows.sort(function (p, q) { return q.w - p.w || (p.row.ns < q.row.ns ? -1 : 1); });
    rowsOut(pluck(rows, 'row'), o, out);
    if (rows.length) out.push(M().cacheSum(sizeText(sum), pctText(sum, used)));
    walkNotes(to, out);
    emit(out);
  }

  // TTL：索引上的 expireAfterSeconds，以及时间序列 / 聚簇集合上的 expireAfterSeconds（5.0 / 5.3 起）。
  // 对普通 TTL 索引顺着索引取最早的一条（{字段: {$type: 9}} 只看日期），算出它超期了多久：
  // 远超 TTL 线程的间隔（默认 60 秒）说明删不过来或线程没在跑
  function pathGet(doc, path) {
    var parts = path.split('.'), v = doc;
    for (var i = 0; i < parts.length && v != null; i++) v = v[parts[i]];
    return v;
  }
  // 查之前先 explain('queryPlanner')（不执行）：multikey 索引不能按索引顺序给出排序，要读完整个日期范围再排（实测 3.6～8.0），
  // 计划里有 SORT 或者不是 IXSCAN 也一样，这些都不查，返回 {skip: 原因}。partial 索引把 partialFilterExpression 用 $and 合进条件
  // （不合进去时范围是 [MinKey, MaxKey]）；hidden 索引不能 hint（4.4、8.0.4 实测报错），不 hint 就是 COLLSCAN + SORT，所以也不查。
  // {f: {$type: 9}} 的范围各版本都只在日期里，数字、字符串不会被扫到。返回 {d: 最早的日期}、{skip: 原因} 或 null
  function oldestDate(c, ix, o) {
    var f = Object.keys(ix.key || {})[0], m = M();
    if (!f) return null;
    if (ix.hidden) return { skip: m.ttlSkip.hidden };
    var q = {}, proj = { _id: 0 }, sort = {};
    q[f] = { $type: 9 }; proj[f] = 1; sort[f] = 1;
    if (isDoc(ix.partialFilterExpression)) q = { $and: [q, ix.partialFilterExpression] };
    var ms = maxT(o);
    // explain 命令自己发：cursor.explain() 带不上 maxTimeMS（服务端只认 explain 外层的），读票据用完时会一直等
    var plan = tracked(o, 'ttl', c.getFullName(), function () {
      return runCmd(c.getDB(), { explain: { find: c.getName(), filter: q, projection: proj, sort: sort, hint: ix.name, limit: 1 }, verbosity: 'queryPlanner' }, o);
    });
    if (!plan) return null;
    var wp = JSON.stringify((plan.queryPlanner || {}).winningPlan || {});
    if (/"isMultiKey"\s*:\s*true/.test(wp)) return { skip: m.ttlSkip.multikey };
    if (/"stage"\s*:\s*"SORT"/.test(wp) || !/"stage"\s*:\s*"IXSCAN"/.test(wp)) return { skip: m.ttlSkip.plan };
    var doc = tracked(o, 'ttl', c.getFullName(), function () { var cur = c.find(q, proj).sort(sort).hint(ix.name).limit(1); return (ms ? cur.maxTimeMS(ms) : cur).toArray()[0]; });
    var v = doc ? pathGet(doc, f) : null;
    if (Array.isArray(v)) v = v.filter(isDate).sort(function (a, b) { return a - b; })[0];
    return isDate(v) ? { d: v } : null;
  }
  // 默认只列 TTL 索引和实例级的计数；{detail: true} 才逐个索引取最早的一条（overdueSecs）。interval（默认 0）只多取一次
  // serverStatus().metrics.ttl 算整个实例的删除速率，不重复遍历索引：删除速率是实例级的，和各索引的 overdueSecs 不能互相归因。
  // 测试注入：_ttl 是两次 metrics.ttl，_ttlParams 是 getParameter 的结果
  function ttl(dbName, opts) {
    var x = dbArg(dbName, opts), m = M();
    var o = dbaOpts(x.opts, ['expireAfterSeconds', 'overdueSecs']), out = [];
    if (!pressureGuard(o, out, 'ttl', -1, null)) { emit(out); return; }   // 压力大时不执行
    var a = admin(), inj = Array.isArray(o._ttl), iv = o.interval == null ? 0 : inj ? toNum(o.interval) || 0 : sampleIv(o);
    var dbsList = inj ? [] : x.d ? [x.d] : dbsOf(dbNames(x.opts));
    cmdLine(o, (x.d ? "db.getSiblingDB(" + jsStr(x.d.getName()) + ")" : 'every db') +
      ': getCollectionInfos() + each getIndexes() → expireAfterSeconds' + (o.detail === true ? '; each TTL index: explain, then the oldest document through it' : '') +
      '; getParameter ttlMonitor*; serverStatus().metrics.ttl' + (iv > 0 ? m.engSampled(iv) : ''), out);
    var p = inj ? o._ttlParams || {} : attempt(rawCmd, a, { getParameter: 1, ttlMonitorEnabled: 1, ttlMonitorSleepSecs: 1 }) || {};
    var getTm = function (k) { return inj ? o._ttl[k] || null : safe(function () { return unwrap(a.runCommand({ serverStatus: 1 })).metrics.ttl; }) || null; };
    var t0 = Date.now(), tm = getTm(0) || {}, h = { ttlMonitorEnabled: p.ok ? p.ttlMonitorEnabled : null, ttlMonitorSleepSecs: p.ok ? toNum(p.ttlMonitorSleepSecs) : null,
      passes: toNum(tm.passes), deletedDocuments: toNum(tm.deletedDocuments) }, notes = [];
    if (tm.subPasses != null) h.subPasses = toNum(tm.subPasses);
    // 先遍历 TTL 索引（detail 时的最早一条是开始时的样子），再等够 interval 取第二次 metrics.ttl，按实际经过的时间算
    var to = walkOpts(o);
    if (o.detail !== true) to.noOldest = true;
    var rows = inj ? o._rows || [] : ttlList(dbsList, to);
    if (o.detail !== true) rows.forEach(function (r) { delete r.oldest; delete r.overdueSecs; });
    if (iv > 0) {
      var left = iv * 1000 - (Date.now() - t0);
      if (!inj && left > 0) sleep(left);   // eslint-disable-line no-undef
      var secs = inj ? iv : (Date.now() - t0) / 1000, tm2 = getTm(1) || {}, dd = toNum(tm2.deletedDocuments) - toNum(tm.deletedDocuments);
      if (isNaN(dd) || dd < 0) notes.push(m.ttlSmpReset);   // 重启了：计数从 0 开始
      else {
        h['deleted/s'] = Math.round(dd / secs * 10) / 10;
        h['passes+'] = toNum(tm2.passes) - toNum(tm.passes);
        if (tm2.subPasses != null && tm.subPasses != null) h['subPasses+'] = toNum(tm2.subPasses) - toNum(tm.subPasses);
        if (dd === 0) notes.push(m.ttlNoDeletes(Math.round(secs)));   // 不用 passes 判断：passes 没变时也可能正在删
        h.deletedDocuments = toNum(tm2.deletedDocuments); h.passes = toNum(tm2.passes);
        if (tm2.subPasses != null) h.subPasses = toNum(tm2.subPasses);
      }
      var sl = toNum(p.ttlMonitorSleepSecs) || 60;
      if (iv < sl) notes.push(m.ttlShortIv(iv, sl));
    }
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    rowsOut(rows, o, out);
    if (!rows.length) out.push(m.noTtl);
    walkNotes(to, out);
    if (to.ttlSkipped && to.ttlSkipped.length) notes.push(m.ttlSkipped(to.ttlSkipped));
    if (o.detail !== true && rows.length) notes.push(m.ttlDetail);
    if (o.detail === true && iv > 0 && rows.some(function (r) { return r.overdueSecs !== ''; })) notes.push(m.ttlScope);
    for (var z = 0; z < notes.length; z++) out.push(m.exNotes([notes[z]]));
    emit(out);
  }
  // TTL 索引（含聚簇集合、时序集合的 expireAfterSeconds）：add(ns, index, field, 秒, 最老的时间, 标记)
  function ttlRows(cc, add, o) {
    var op = cc.info.options || {};
    if (op.expireAfterSeconds != null) {
      if (op.timeseries) add(cc.ns, '(timeseries)', op.timeseries.timeField || '', op.expireAfterSeconds, null, []);
      else add(cc.ns, '(clustered)', '_id', op.expireAfterSeconds, null, []);
    }
    if (cc.info.type === 'timeseries') return;
    for (var ks = cc.indexes(), i = 0; i < ks.length; i++) {
      var ix = ks[i];
      if (ix.expireAfterSeconds == null || ix.clustered) continue;   // 聚簇索引上面已经算过
      var flags = [];
      if (ix.partialFilterExpression) flags.push('partial=' + valText(ix.partialFilterExpression, true, o));
      if (ix.hidden) flags.push('hidden');
      var od = o.noOldest ? null : oldestDate(cc.c, ix, o);   // mt.ttl() 不带 detail 时不查
      if (od && od.skip) (o.ttlSkipped || (o.ttlSkipped = [])).push(cc.ns + '.' + ix.name + ' (' + od.skip + ')');
      add(cc.ns, ix.name, Object.keys(ix.key || {})[0] || '', ix.expireAfterSeconds, od && od.d ? od.d : null, flags);
    }
  }
  function ttlAdder(rows) {
    var now = Date.now();
    return function (ns, index, field, secs, oldest, flags) {
      secs = toNum(secs);
      rows.push({
        ns: ns, index: index, field: field, expireAfterSeconds: secs, expire: isNaN(secs) ? '' : durText(secs),
        oldest: oldest || '', overdueSecs: oldest && !isNaN(secs) ? Math.max(0, Math.round((now - oldest.getTime()) / 1000 - secs)) : '',
        options: flags.join(', ')
      });
    };
  }
  function byOverdue(p1, p2) {
    var a1 = p1.overdueSecs === '' ? -1 : p1.overdueSecs, a2 = p2.overdueSecs === '' ? -1 : p2.overdueSecs;
    return a2 - a1 || (p1.ns < p2.ns ? -1 : p1.ns > p2.ns ? 1 : 0);
  }
  function ttlScope(cc) { return !/^system\.buckets\./.test(cc.name); }
  function ttlList(dbsList, o) {
    var rows = [], add = ttlAdder(rows);
    for (var ks = inventory(dbsList, o), go = walker(o, ks.length), i = 0; i < ks.length && go(i); i++) { var x = ks[i]; var cc = collCtx(x, o); if (ttlScope(cc)) ttlRows(cc, add, o); }
    return rows.sort(byOverdue);
  }

  // ─── 索引体检。默认扫所有用户库（跳过 admin / local / config），也可以只给一个库
  function dbNames(o) { return pluck(runCmd(admin(), { listDatabases: 1, nameOnly: true }, o).databases || [], 'name'); }
  function dbsOf(names) { var out = []; for (var i = 0; i < names.length; i++) out.push(curDb().getSiblingDB(names[i])); return out; }
  function userDbs(x) {
    if (x.d) return [x.d];
    var names = dbNames(x.opts), user = [];
    for (var i = 0; i < names.length; i++) if (names[i] !== 'admin' && names[i] !== 'local' && names[i] !== 'config') user.push(names[i]);
    return dbsOf(user.sort());
  }
  // 各库的集合（不含视图）：[{d, info}]，每个库一次 listCollections。o.track 存在时列不出的库记下来跳过
  function inventory(dbsList, o) {
    var list = [];
    dbsList.forEach(function (d) {
      var infos;
      if (o && o.track && o.track.stall) { missed(o, 'list', d.getName(), o.track.stall); return; }   // 前面已经超时：不再一个个等
      if (overBudget(o)) { enumCut(o, d.getName()); return; }   // 预算用完了：后面的库不再列
      try { infos = collInfos(d, null, o); } catch (e) {
        if (isAuthErr(e) && !(o && o.authSkip)) fail(M().unauthorized('listCollections'));   // authSkip：没权限的库记下来跳过（mt.colls({file})）
        if (!(o && o.track)) throw e;
        missed(o, 'list', d.getName(), e);
        return;
      }
      if (infos.partial) enumCut(o, d.getName());
      for (var i = 0; i < infos.length; i++) { var info = infos[i]; if (info.type !== 'view') list.push({ d: d, info: info }); }
    });
    return list;
  }
  // 一个集合要用到的数据：用到时才查，查过的不再查。mt.check() 一次遍历里几项检查共用
  function collCtx(x, o) {
    var d = x.d, name = x.info.name, c = d.getCollection(name), ns = d.getName() + '.' + name, memo = {};
    var once = function (k, fn) { if (!(k in memo)) memo[k] = fn(); return memo[k]; };
    var stats = function () { return once('stats', function () { return aggArr(c, [{ $collStats: { storageStats: {} } }], o, 'cs'); }); };
    return {
      d: d, name: name, c: c, ns: ns, info: x.info,
      indexes: function () {
        return once('ix', function () {
          var r = tracked(o, 'ix', ns, function () { return idxList(c, o); });
          if (r && r.partial) { missed(o, 'ix', ns, M().listCut(r.partial.n)); return []; }   // 索引没列全：算没查到，不当成没有索引
          return r || [];
        });
      },
      usage: function () { return once('use', function () { return indexUsage(c, o); }); },
      cs: function () { return once('cs', function () { return collStatsOf(stats()); }); },
      wt: function () { return once('wt', function () { return wtStatsOf(stats()); }); }
    };
  }
  function idxScope(cc) { return !/^system\./.test(cc.name); }   // 索引体检不看 system.*

  // 没被用过的索引：$indexStats 的 accesses.ops 为 0。_id_ 删不掉，跳过；
  // unique / ttl 即使没被查询用过也在干活（唯一约束、过期删除），在 options 里标出来
  // 计算部分单独拿出来，mt.check() 也用：[{row, w: 字节数, ix}]，大的在前
  function bySize(p, q) { return q.w - p.w || (p.row.ns < q.row.ns ? -1 : p.row.ns > q.row.ns ? 1 : 0); }
  // 分片键：经 mongos 时读 config.collections，在分片的 mongod 上读它缓存的路由表 config.cache.collections；都没有就是空的
  function shardKeyMap() {
    var cfgDb = curDb().getSiblingDB('config'), map = {};
    var name = helloDoc(admin()).msg === 'isdbgrid' ? 'collections' : 'cache.collections';
    var docs = safe(function () { return capCur(cfgDb.getCollection(name).find({ dropped: { $ne: true } }, { key: 1 }), null).toArray(); }) || [];
    for (var i = 0; i < docs.length; i++) { var d = docs[i]; if (d && d._id != null && isDoc(d.key)) map[String(d._id)] = d.key; }
    return map;
  }
  // 索引键以分片键开头（字段、顺序一样，hashed 对 hashed）：分片需要它，不能删
  function onShardKey(ix, sk) {
    if (!isDoc(sk) || !isDoc(ix.key)) return false;
    var sf = Object.keys(sk), kf = Object.keys(ix.key);
    return sf.length > 0 && sf.length <= kf.length && sf.every(function (f, i) {
      return kf[i] === f && (String(sk[f]) === 'hashed') === (String(ix.key[f]) === 'hashed');
    });
  }
  function verAtLeast(v, major, minor) {
    var p = String(v || '').split('.').map(Number);
    return p[0] > major || (p[0] === major && (p[1] || 0) >= minor);
  }
  // o.days：计数开始（since）不到这么多天的不算没用（标 young），默认 7；o.shardKeys：shardKeyMap() 的结果
  function unusedRows(cc, rows, o) {
    var usage = cc.usage(), now = Date.now(), days = o.days == null ? 7 : toNum(o.days) || 0, sk = (o.shardKeys || {})[cc.ns];
    for (var ks = cc.indexes(), i = 0; i < ks.length; i++) {
      var ix = ks[i];
      var u = usage[ix.name];
      if (ix.name === '_id_' || !u || u.ops > 0) continue;
      var cs = cc.cs(), bytes = cs ? toNum(cs.indexSizes[ix.name]) || 0 : 0, shard = onShardKey(ix, sk);
      var flags = indexFlags(ix, o);
      if (shard) flags = flags ? flags + ', shardKey' : 'shardKey';
      rows.push({ row: { ns: cc.ns, index: ix.name, key: valText(ix.key, true, o), disk: cs ? sizeText(bytes) : '',
        since: u.since || '', options: flags }, w: bytes, ix: ix, shard: shard,
        young: days > 0 && isDate(u.since) && now - u.since.getTime() < days * 86400000 });
    }
  }
  function unusedList(dbsList, o) {
    var rows = [];
    for (var ks = inventory(dbsList, o), go = walker(o, ks.length), i = 0; i < ks.length && go(i); i++) { var x = ks[i]; var cc = collCtx(x, o); if (idxScope(cc)) unusedRows(cc, rows, o); }
    return rows.sort(bySize);
  }
  function dupRows(cc, rows, o) {
    var ixs = cc.indexes().filter(function (ix) { return ix.key && plainKey(ix.key); });
    for (var i = 0; i < ixs.length; i++) {
      var a = ixs[i];
      if (a.name === '_id_' || a.unique || a.expireAfterSeconds != null || a.partialFilterExpression || a.sparse || a.hidden) continue;
      var cover = null;
      for (var j = 0; j < ixs.length; j++) {
        var b = ixs[j];
        if (b === a || b.partialFilterExpression || b.sparse || b.hidden || !sameCollation(a, b) || !keyPrefix(a.key, b.key)) continue;
        if (!cover || Object.keys(b.key).length < Object.keys(cover.key).length) cover = b;   // 取最短的那个
      }
      if (!cover) continue;
      var cs = cc.cs(), bytes = cs ? toNum(cs.indexSizes[a.name]) || 0 : 0;
      rows.push({ row: { ns: cc.ns, index: a.name, key: valText(a.key, true, o), disk: cs ? sizeText(bytes) : '',
        coveredBy: cover.name, coveredKey: valText(cover.key, true, o) }, w: bytes });
    }
  }
  function dupList(dbsList, o) {
    var rows = [];
    for (var ks = inventory(dbsList, o), go = walker(o, ks.length), i = 0; i < ks.length && go(i); i++) { var x = ks[i]; var cc = collCtx(x, o); if (idxScope(cc)) dupRows(cc, rows, o); }
    return rows.sort(bySize);
  }
  function unusedIdx(dbName, opts) {
    var x = dbArg(dbName, opts);
    var o = dbaOpts(x.opts, ['disk']), out = [];
    if (!pressureGuard(o, out, 'unusedIdx', -1, null)) { emit(out); return; }   // 压力大时不执行
    var dbsList = userDbs(x);
    var days = o.days == null ? 7 : toNum(o.days) || 0;
    cmdLine(o, (x.d ? "db.getSiblingDB(" + jsStr(x.d.getName()) + ")" : 'every user db') +
      ': each collection getIndexes() + aggregate([{$indexStats: {}}]) → accesses.ops = 0' + (days ? ', accesses.since ≥ ' + days + ' days ago' : ''), out);
    var st = attempt(rawCmd, admin(), { serverStatus: 1 }) || {}, h = helloDoc(admin()), m = M();
    headOut({ node: st.host || null, uptime: st.uptime != null ? durText(st.uptime) : null }, Object.assign({}, o, { cols: null, exclude: null }), out);
    var to = Object.assign(walkOpts(o), { shardKeys: shardKeyMap() }), all = unusedList(dbsList, to);
    var rows = all.filter(function (r) { return !r.young; }), young = all.length - rows.length;
    rowsOut(pluck(rows, 'row'), o, out);
    if (!rows.length) out.push(m.noUnused);
    if (young) out.push(m.unusedYoung(young, days));
    if (h.msg === 'isdbgrid') out.push(m.unusedMongos);
    else if (h.setName) out.push(m.unusedNode(st.host || ''));
    if (rows.length) out.push(m.unusedHide(verAtLeast(st.version, 4, 4)));
    walkNotes(to, out);
    emit(out);
  }

  // 冗余索引：A 的键是 B 的键的前缀（字段和方向都一样）。保守起见，A 是 unique / ttl / partial / sparse /
  // hidden 的不算（它们有额外作用），B 是 partial / sparse 的不算（覆盖不了全部文档），collation 要一样，
  // 特殊索引（text、2dsphere、hashed...）不算
  function plainKey(k) { return Object.keys(k).every(function (f) { var v = toNum(k[f]); return v === 1 || v === -1; }); }
  function keyPrefix(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length >= kb.length) return false;
    for (var i = 0; i < ka.length; i++) if (ka[i] !== kb[i] || toNum(a[ka[i]]) !== toNum(b[kb[i]])) return false;
    return true;
  }
  function sameCollation(a, b) { return JSON.stringify(a.collation || null) === JSON.stringify(b.collation || null); }
  function dupIdx(dbName, opts) {
    var x = dbArg(dbName, opts);
    var o = dbaOpts(x.opts, ['disk']), out = [];
    if (!pressureGuard(o, out, 'dupIdx', -1, null)) { emit(out); return; }   // 压力大时不执行
    var dbsList = userDbs(x);
    cmdLine(o, (x.d ? "db.getSiblingDB(" + jsStr(x.d.getName()) + ")" : 'every user db') +
      ': each collection getIndexes() → key is a prefix of another index', out);
    var to = walkOpts(o), rows = dupList(dbsList, to);
    rowsOut(pluck(rows, 'row'), o, out);
    if (!rows.length) out.push(M().noDup);
    walkNotes(to, out);
    emit(out);
  }

  // ─── 执行计划。树从上往下：最上面是最后一步（结果），缩进最深的是最先执行的（读索引 / 读集合）。
  // 经典引擎：executionStats.executionStages 就是带统计的计划树。
  // SBE（explainVersion 2）：可读的树在 winningPlan.queryPlan，executionStages 是底层的 SBE 阶段，
  // 按 planNodeId 对回去，只拿得到每个节点的返回行数和耗时；扫描行数只有表头的合计
  function exChildren(n) {
    var out = [];
    if (Array.isArray(n.shards)) {   // 分片：每个分片一棵子树
      for (var i = 0; i < n.shards.length; i++) {
        var sh = n.shards[i];
        var t = sh.executionStages || sh.winningPlan;
        if (t) out.push({ stage: 'shard ' + (sh.shardName || ''), _child: t.queryPlan || t });
      }
      return out;
    }
    for (var ks = Object.keys(n), j = 0; j < ks.length; j++) {
      var k = ks[j];
      var v = n[k];
      if (isDoc(v) && typeof v.stage === 'string') out.push(v);
      else if (Array.isArray(v)) v.forEach(function (x) { if (isDoc(x) && typeof x.stage === 'string') out.push(x); });
    }
    return out;
  }
  // indexBounds 的每个区间本来就是字符串，如 {status: ['["PAID", "PAID"]']}：直接拼起来，不再加引号
  function boundsText(b, o) {
    if (!isDoc(b)) return valText(b, true, o);
    return Object.keys(b).map(function (k) {
      var v = b[k];
      return k + ' ' + (Array.isArray(v) ? v.map(String).join(' or ') : valText(v, true, o));
    }).join(', ');
  }
  function sbeStats(root) {
    var by = {};
    (function walk(n) {
      if (!isDoc(n)) return;
      if (n.planNodeId != null && !by[n.planNodeId]) by[n.planNodeId] = n;   // 同一个节点取最上面那层
      exChildren(n).forEach(walk);
    })(root);
    return by;
  }
  // ─── 慢日志里的命令 → explain 命令
  var lastRows = null;   // 上一次 mt.slow() / mt.log() 列出的行，给 mt.explain(n) 用
  // JSON 日志里的扩展 JSON：{$date: ...}、{$oid: ...}、{$numberLong: ...} 等换回真正的类型
  function ejsonFix(v) {
    if (Array.isArray(v)) return v.map(ejsonFix);
    if (!isDoc(v)) return v;
    var ks = Object.keys(v), k = ks[0], w = v[k];
    if (ks.length === 1 || (ks.length === 2 && k === '$binary')) {
      var r = safe(function () {
        switch (k) {
          case '$oid': return ObjectId(w);   // eslint-disable-line no-undef
          case '$date': return new Date(isDoc(w) ? Number(w.$numberLong) : w);
          case '$numberLong': return NumberLong(w);   // eslint-disable-line no-undef
          case '$numberInt': return NumberInt(w);   // eslint-disable-line no-undef
          case '$numberDouble': return Number(w);
          case '$numberDecimal': return NumberDecimal(w);   // eslint-disable-line no-undef
          case '$uuid': return UUID(w);   // eslint-disable-line no-undef
          case '$regularExpression': return new RegExp(w.pattern, w.options);
          case '$timestamp': return attempt(Timestamp, w.t, w.i) || Timestamp({ t: w.t, i: w.i });   // eslint-disable-line no-undef
          case '$minKey': return MinKey();   // eslint-disable-line no-undef
          case '$maxKey': return MaxKey();   // eslint-disable-line no-undef
          case '$binary': return typeof w === 'string' ? BinData(parseInt(v.$type, 16), w) : BinData(parseInt(w.subType, 16), w.base64);   // eslint-disable-line no-undef
        }
        return undefined;
      });
      if (r !== undefined && r !== null) return r;
    }
    var out = {};
    for (var i = 0; i < ks.length; i++) { var key = ks[i]; out[key] = ejsonFix(v[key]); }
    return out;
  }
  // ─── 4.4 之前的文本日志。命令部分是 shell 写法，不是 JSON：字段名不带引号（可以带点）、
  // ObjectId('...')、Timestamp(1, 2)、new Date(123)、BinData(0, 十六进制) 等。不用 eval，自己解析
  function hexToB64(hex) {
    var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', bytes = [], out = '';
    for (var i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.substr(i, 2), 16));
    for (var k = 0; k < bytes.length; k += 3) {
      var b0 = bytes[k], b1 = bytes[k + 1], b2 = bytes[k + 2];
      out += abc[b0 >> 2] + abc[((b0 & 3) << 4) | ((b1 || 0) >> 4)] +
        (b1 === undefined ? '=' : abc[((b1 & 15) << 2) | ((b2 || 0) >> 6)]) + (b2 === undefined ? '=' : abc[b2 & 63]);
    }
    return out;
  }
  // ─── 正着读 oplog（mt.elections({history})、4.4 起的 mt.hot({history})）：q 里有 ts 下限时带 oplogReplay，
  // 4.4 之前不带它 find 会扫整个 oplog（4.4 起自动从那个时间开始读）；3.6 没有 ts 条件时带它会报错。
  // 3.6～4.2 上带 oplogReplay 时服务端不按投影返回：mt.elections() 只匹配很小的换主记录，没关系；mt.hot() 用 oplogTail()。
  // 明确用 local 读：服务端默认读关注设成 majority 时，最新的几条还没被多数派确认，会读不到。
  // max 条就停（0 = 不限）。返回 {docs, cut, err}：cut = 超过 maxTimeMS 停下了，docs 是已经读到的；err = 别的错误（没权限等）
  function oplogRead(q, proj, o, max) {
    var fc = { find: 'oplog.rs', filter: q, projection: proj, readConcern: { level: 'local' }, batchSize: max > 0 ? Math.min(max, 1000) : 1000 };
    if (q.ts) fc.oplogReplay = true;
    if (max > 0) fc.limit = max;
    return oplogCursor(fc, o, max);
  }
  // 发 find / aggregate，把游标读完，最多 max 条（0 = 不限）。返回 {docs, cut, err}，同 oplogRead
  function oplogCursor(cmd, o, max) {
    var local = curDb().getSiblingDB('local'), docs = [], r;
    if (maxT(o)) cmd.maxTimeMS = maxT(o);
    try {
      r = rawCmd(local, cmd, o);
      for (var id = r && r.ok && r.cursor ? r.cursor.id : 0, bt = r && r.cursor ? r.cursor.firstBatch || [] : []; ;) {
        docs = docs.concat(bt);
        if (!toNum(id)) break;
        // 4.0 上读够 limit 条游标也不关，再 getMore 还会给：自己数，够了就关掉游标
        if (max > 0 && docs.length >= max) { attempt(rawCmd, local, { killCursors: 'oplog.rs', cursors: [id] }); break; }
        r = rawCmd(local, { getMore: id, collection: 'oplog.rs', batchSize: max > 0 ? Math.min(max - docs.length, 1000) : 1000 });
        if (!r || !r.ok || !r.cursor) break;
        id = r.cursor.id; bt = r.cursor.nextBatch || [];
      }
    } catch (e) { r = { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    if (max > 0 && docs.length > max) docs = docs.slice(0, max);
    var f = oplogFail(r, cmd);
    return { docs: docs, cut: f.cut, err: f.err };
  }
  // 读 oplog 失败的结果：cut = 超过 maxTimeMS，err = 别的错误（没权限等）
  function oplogFail(r, cmd) {
    if (!r || r.ok) return { cut: false, err: null };
    if (isAuthErr(r)) return { cut: false, err: M().unauthorized((cmd.find ? 'find' : 'aggregate') + ' local.oplog.rs') };
    if (r.code === 50 || /exceeded time limit|MaxTimeMSExpired/i.test(String(r.errmsg))) return { cut: true, err: null };
    return { cut: false, err: (r.codeName ? r.codeName + ': ' : '') + (r.errmsg || '') };
  }
  // ─── 从新往旧读 oplog，读到 fromSec 之前的一条就停（3.6～4.2 上的 mt.hot({history})）：
  // 这几个版本上带 oplogReplay 的 find 不按投影返回，每条 oplog 原样传回来（实测 4.0 上 2502 条 24 MB，投影后 193 KB），
  // 不带它又要从头扫整个 oplog。按 $natural 倒着读、不带过滤，投影照常，只多扫最后一批，停下时关掉游标。
  // 返回 {docs（从旧到新）, cut, err, capped}：capped = 区间里超过 max 条，留下的是最新的 max 条；cut 时留下的也是最新的
  function oplogTail(fromSec, proj, o, max) {
    var local = curDb().getSiblingDB('local'), docs = [], capped = false, r, id = 0, done = false;
    var cmd = { find: 'oplog.rs', projection: proj, sort: { $natural: -1 }, readConcern: { level: 'local' }, batchSize: max > 0 ? Math.min(max + 1, 1000) : 1000 };
    if (maxT(o)) cmd.maxTimeMS = maxT(o);
    try {
      r = rawCmd(local, cmd, o);
      for (var bt = r && r.ok && r.cursor ? r.cursor.firstBatch || [] : []; r && r.ok && r.cursor;) {
        id = r.cursor.id;
        for (var i = 0; i < bt.length && !done; i++) {
          if (tsParts(bt[i].ts)[0] < fromSec) done = true;
          else if (max > 0 && docs.length >= max) { capped = true; done = true; }
          else docs.push(bt[i]);
        }
        if (done || !toNum(id)) break;
        r = rawCmd(local, { getMore: id, collection: 'oplog.rs', batchSize: 1000 });
        bt = r && r.cursor ? r.cursor.nextBatch || [] : [];
      }
    } catch (e) { r = { ok: 0, errmsg: e.message, code: e.code, codeName: e.codeName }; }
    if (toNum(id) && (done || !r || !r.ok)) attempt(rawCmd, local, { killCursors: 'oplog.rs', cursors: [id] });
    var f = oplogFail(r, cmd);
    return { docs: docs.reverse(), cut: f.cut, err: f.err, capped: capped };
  }
  function tsMake(t, i) { return attempt(Timestamp, t, i) || Timestamp({ t: t, i: i }); }   // eslint-disable-line no-undef
  // 从 pos（应该是 '{' 或 '['）开始解析一个值，返回 {v, pos}；格式不对就抛异常
  function looseParse(text, pos) {
    var i = pos;
    var bad = function () { throw new Error('mongotab: cannot parse at ' + i + ': ' + text.substr(i, 30)); };
    var ws = function () { while (i < text.length && /\s/.test(text.charAt(i))) i++; };
    var str = function () {
      var q = text.charAt(i), j = i + 1;
      while (j < text.length && text.charAt(j) !== q) j += text.charAt(j) === '\\' ? 2 : 1;
      if (j >= text.length) bad();
      var inner = text.slice(i + 1, j);
      i = j + 1;
      if (q === "'") inner = inner.replace(/\\'/g, "'").replace(/"/g, '\\"');
      return JSON.parse('"' + inner + '"');
    };
    var args = function () {   // '(' 之后，按顶层逗号切开，到 ')' 为止
      var list = [], cur = '', depth = 0;
      i++;
      while (i < text.length) {
        var ch = text.charAt(i);
        if (ch === '"' || ch === "'") { var st = i; str(); cur += text.slice(st, i); continue; }
        if (ch === '(') depth++;
        if (ch === ')') { if (!depth) { i++; break; } depth--; }
        if (ch === ',' && !depth) { list.push(cur.trim()); cur = ''; i++; continue; }
        cur += ch; i++;
      }
      if (cur.trim() || list.length) list.push(cur.trim());
      return list;
    };
    var unq = function (a) { return /^["']/.test(a) ? looseParse(a, 0).v : a; };
    var call = function (name) {
      var a = args();
      switch (name) {
        case 'ObjectId': return ObjectId(unq(a[0]));   // eslint-disable-line no-undef
        case 'Timestamp': return tsMake(Number(a[0]), Number(a[1]));
        case 'Date': case 'ISODate': return /^["']/.test(a[0]) ? new Date(unq(a[0])) : new Date(Number(a[0]));
        case 'NumberLong': return NumberLong(String(unq(a[0])));   // eslint-disable-line no-undef
        case 'NumberInt': return NumberInt(Number(unq(a[0])));   // eslint-disable-line no-undef
        case 'NumberDecimal': return NumberDecimal(String(unq(a[0])));   // eslint-disable-line no-undef
        case 'UUID': return UUID(unq(a[0]));   // eslint-disable-line no-undef
        case 'BinData': return BinData(Number(a[0]), /^["']/.test(a[1]) ? unq(a[1]) : hexToB64(a[1]));   // eslint-disable-line no-undef
        case 'HexData': return BinData(Number(a[0]), hexToB64(unq(a[1])));   // eslint-disable-line no-undef
      }
      bad();
    };
    var val = function () {
      ws();
      var ch = text.charAt(i);
      if (ch === '{') {
        var o = {};
        i++; ws();
        if (text.charAt(i) === '}') { i++; return o; }
        for (;;) {
          ws();
          var key;
          if (text.charAt(i) === '"' || text.charAt(i) === "'") key = str();
          else { var c = text.indexOf(':', i); if (c < 0) bad(); key = text.slice(i, c).trim(); i = c; }
          ws();
          if (text.charAt(i) !== ':') bad();
          i++;
          o[key] = val();
          ws();
          if (text.charAt(i) === ',') { i++; continue; }
          if (text.charAt(i) === '}') { i++; return o; }
          bad();
        }
      }
      if (ch === '[') {
        var arr = [];
        i++; ws();
        if (text.charAt(i) === ']') { i++; return arr; }
        for (;;) {
          arr.push(val());
          ws();
          if (text.charAt(i) === ',') { i++; continue; }
          if (text.charAt(i) === ']') { i++; return arr; }
          bad();
        }
      }
      if (ch === '"' || ch === "'") return str();
      if (ch === '/') {
        var j = i + 1;
        while (j < text.length && text.charAt(j) !== '/') j += text.charAt(j) === '\\' ? 2 : 1;
        var pat = text.slice(i + 1, j), fl = /^[a-z]*/.exec(text.slice(j + 1))[0];
        i = j + 1 + fl.length;
        return new RegExp(pat, fl);
      }
      var num = /^-?(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)/i.exec(text.slice(i));
      if (num) {
        i += num[0].length;
        var n = Number(num[0]);
        if (/^-?\d+$/.test(num[0]) && Math.abs(n) > 9007199254740991) return NumberLong(num[0]);   // eslint-disable-line no-undef
        return n;
      }
      var w = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      if (!w) bad();
      i += w[0].length;
      var word = w[0];
      if (word === 'new') { ws(); var w2 = /^[A-Za-z_$][\w$]*/.exec(text.slice(i)); if (!w2) bad(); i += w2[0].length; word = w2[0]; }
      ws();
      if (text.charAt(i) === '(') return call(word);
      switch (word) {
        case 'true': return true;
        case 'false': return false;
        case 'null': return null;
        case 'undefined': return undefined;
        case 'NaN': case 'nan': return NaN;
        case 'Infinity': case 'inf': return Infinity;
        case 'MinKey': return MinKey();   // eslint-disable-line no-undef
        case 'MaxKey': return MaxKey();   // eslint-disable-line no-undef
      }
      bad();
    };
    var v = val();
    return { v: v, pos: i };
  }
  // 文本日志行 → {op, ns, command, originatingCommand}：
  //   ... [conn12] command shop.orders appName: "x" command: find { find: "orders", ... } planSummary: ...
  //   ... [conn12] update shop.orders command: { q: { ... }, u: { ... } } planSummary: ...
  // 文本日志超过 maxLogSizeKB（默认 10 KB）时只打头尾：“warning: log line attempted (184kB) over max size (10kB), printing beginning and end ...”
  // （实测 4.0）。这种行的命令不完整，标 cut，mt.explainLog() 不 explain
  function textLogEntry(line) {
    if (/over max size \(\d+\s*kB\), printing beginning and end/.test(line)) return { cut: true, command: null };
    var m = /\]\s+(\w+)\s+(\S+)\s+(?:appName: "(?:[^"\\]|\\.)*"\s+)?command:\s+(?:\w+\s+)?(?=\{)/.exec(line);
    if (!m) return null;
    var cmd = looseParse(line, m.index + m[0].length);
    var e = { op: m[1], ns: m[2], command: cmd.v };
    var k = line.indexOf('originatingCommand: {', cmd.pos);
    if (k >= 0) e.originatingCommand = looseParse(line, line.indexOf('{', k)).v;
    e.stats = statsFromText(line, cmd.pos, e.command);
    return e;
  }
  // ─── 慢日志里记录的执行情况：当时实际跑了多久、扫了多少、用的什么计划。三种来源统一成一份
  function recClient(cmd, dflt) {   // 经 mongos 转发时，真正的客户端在 $client.mongos.client
    var mc = isDoc(cmd) && isDoc(cmd.$client) && isDoc(cmd.$client.mongos) ? cmd.$client.mongos.client : null;
    return mc || dflt || '';
  }
  function recStats(x) {
    var num = function (v) { return v == null ? null : toNum(v); };
    var r = {
      time: isDate(x.time) ? x.time : null, durationMillis: num(x.ms), planSummary: x.planSummary || null,
      keysExamined: num(x.keysExamined), docsExamined: num(x.docsExamined), nreturned: num(x.nreturned)
    };
    if (r.docsExamined > 0 && r.nreturned != null) r.docsExaminedPerReturned = r.nreturned > 0 ? Math.round(r.docsExamined / r.nreturned * 10) / 10 : 'Infinity';
    r.hasSortStage = x.hasSortStage && String(x.hasSortStage) !== '0' && String(x.hasSortStage) !== 'false' ? true : null;
    r.usedDisk = x.usedDisk && String(x.usedDisk) !== '0' && String(x.usedDisk) !== 'false' ? true : null;
    // 这次写入是 upsert 插入的：4.4 及以前记 upsert: true（文本日志 upsert:1），5.0 起记 nUpserted（实测）
    r.upserted = (x.upsert != null && String(x.upsert) !== '0' && String(x.upsert) !== 'false') || num(x.nUpserted) > 0 ? true : null;
    for (var ks = ['numYields', 'writeConflicts', 'nMatched', 'nModified', 'ndeleted', 'ninserted', 'reslen'], i = 0; i < ks.length; i++) { var k = ks[i]; r[k] = num(x[k]); }
    r.bytesRead = x.bytesRead != null ? sizeText(x.bytesRead) : null;
    r.readMs = x.readMicros != null ? Math.round(toNum(x.readMicros) / 100) / 10 : null;
    r.queryHash = x.queryHash || null; r.planCacheKey = x.planCacheKey || null;
    r.appName = x.appName || null; r.client = x.client || null;
    return r;
  }
  // 4.4 之前的文本行：命令后面是 planSummary: IXSCAN { a: 1 } keysExamined:0 docsExamined:5 ... 465ms
  function statsFromText(line, from, cmd) {
    var rest = line.slice(from), kv = {}, m, re = /\s(\w+):([^\s{]+)/g;
    while ((m = re.exec(rest))) if (!(m[1] in kv)) kv[m[1]] = m[2];
    var ps = /planSummary: (.*?)(?=\s\w+:\S|\s\d+ms\s*$|$)/.exec(rest);
    var ms = /\s(\d+)ms\s*$/.exec(rest);
    var app = /appName: "((?:[^"\\]|\\.)*)"/.exec(line);
    var t = safe(function () { return logLine(line).time; });
    return recStats({
      time: t, ms: ms ? ms[1] : null, planSummary: ps ? ps[1].trim() : null,
      keysExamined: kv.keysExamined, docsExamined: kv.docsExamined, nreturned: kv.nreturned, hasSortStage: kv.hasSortStage,
      usedDisk: kv.usedDisk, numYields: kv.numYields, writeConflicts: kv.writeConflicts, nMatched: kv.nMatched, nModified: kv.nModified,
      ndeleted: kv.ndeleted, ninserted: kv.ninserted, reslen: kv.reslen, upsert: kv.upsert, nUpserted: kv.nUpserted, queryHash: kv.queryHash || kv.planCacheShapeHash, planCacheKey: kv.planCacheKey,
      appName: app ? app[1] : null, client: recClient(cmd, '')
    });
  }
  // 4.4 起的 JSON 行：attr 里的 durationMillis、planSummary、storage...
  function statsFromAttr(a, time) {
    var sd = isDoc(a.storage) && isDoc(a.storage.data) ? a.storage.data : {};
    return recStats({
      time: time, ms: a.durationMillis, planSummary: a.planSummary, keysExamined: a.keysExamined, docsExamined: a.docsExamined,
      nreturned: a.nreturned, hasSortStage: a.hasSortStage, usedDisk: a.usedDisk, numYields: a.numYields, writeConflicts: a.writeConflicts,
      nMatched: a.nMatched, nModified: a.nModified, ndeleted: a.ndeleted, ninserted: a.ninserted, reslen: a.reslen, upsert: a.upsert, nUpserted: a.nUpserted,
      bytesRead: sd.bytesRead, readMicros: sd.timeReadingMicros, queryHash: a.queryHash || a.planCacheShapeHash, planCacheKey: a.planCacheKey,
      appName: a.appName, client: recClient(a.command, a.remote)
    });
  }
  // system.profile 的文档
  function statsFromProfile(p) {
    var sd = isDoc(p.storage) && isDoc(p.storage.data) ? p.storage.data : {};
    return recStats({
      time: p.ts, ms: p.millis, planSummary: p.planSummary, keysExamined: p.keysExamined, docsExamined: p.docsExamined,
      nreturned: p.nreturned, hasSortStage: p.hasSortStage, usedDisk: p.usedDisk, numYields: p.numYield, writeConflicts: p.writeConflicts,
      nMatched: p.nMatched, nModified: p.nModified, ndeleted: p.ndeleted, ninserted: p.ninserted, reslen: p.responseLength, upsert: p.upsert, nUpserted: p.nUpserted,
      bytesRead: sd.bytesRead, readMicros: sd.timeReadingMicros, queryHash: p.queryHash || p.planCacheShapeHash, planCacheKey: p.planCacheKey,
      appName: p.appName, client: recClient(p.command, p.client)
    });
  }
  // 计划摘要比较：只看用了哪些扫描（COLLSCAN、IXSCAN { a: 1 } ...），忽略空格和引号
  function scanSet(summary) {
    var out = [], m, re = /([A-Z][A-Z_]*SCAN)(\{[^{}]*\})?/g, t = String(summary || '').replace(/[\s"']/g, '');
    while ((m = re.exec(t))) out.push(m[1] + (m[2] || ''));
    return out.sort().join(',');
  }
  function planSummaryOf(root) {
    var parts = [];
    (function walk(n) {
      if (!isDoc(n)) return;
      if (n._child) { walk(n._child); return; }
      if (/SCAN$/.test(String(n.stage))) {
        var kp = isDoc(n.keyPattern) ? ' { ' + Object.keys(n.keyPattern).map(function (k) { return k + ': ' + valText(n.keyPattern[k], true, {}); }).join(', ') + ' }' : '';
        parts.push(n.stage + kp);
      }
      exChildren(n).forEach(walk);
    })(root);
    return parts.join(', ');
  }
  // mongos、驱动、副本集内部加的字段，explain 时去掉
  var EXPLAIN_DROP = ['lsid', 'txnNumber', 'txnRetryCounter', 'autocommit', 'startTransaction', 'readConcern', 'writeConcern',
    'shardVersion', 'databaseVersion', 'clientOperationKey', 'apiVersion', 'apiStrict', 'apiDeprecationErrors',
    'mayBypassWriteBlocking', 'runtimeConstants', 'fromMongos', 'fromRouter', 'needsMerge', 'exchange', 'isMongosTopLevel', 'maxTimeMSOpOnly'];
  var EXPLAIN_VERBS = ['find', 'aggregate', 'count', 'distinct', 'update', 'delete', 'findAndModify', 'findandmodify'];
  // entry：{op, ns, command, originatingCommand}（来自 system.profile、日志的 attr，或者只有 command）
  function explainCmd(entry, o) {
    var c = entry.command || {}, ns = String(entry.ns || '');
    if ((entry.op === 'getmore' || c.getMore != null) && isDoc(entry.originatingCommand)) c = entry.originatingCommand;
    var coll = ns.indexOf('.') > 0 ? ns.slice(ns.indexOf('.') + 1) : '';
    // profile / 日志里单条的 update、remove 只记了语句本身
    if (c.q !== undefined && c.u !== undefined && c.update == null) c = { update: coll, updates: [c] };
    else if (c.q !== undefined && (entry.op === 'remove' || entry.op === 'delete') && c.delete == null) c = { delete: coll, deletes: [{ q: c.q, limit: c.limit || 0 }] };
    var verb = Object.keys(c)[0];
    if (EXPLAIN_VERBS.indexOf(verb) < 0) fail(M().cantExplain(verb || '?'));
    var cmd = {}, dropped = [];
    for (var ks = Object.keys(c), i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (k.charAt(0) === '$' || EXPLAIN_DROP.indexOf(k) >= 0) { if (k !== '$db') dropped.push(k); continue; }
      cmd[k] = c[k];
    }
    // mongos 发给分片时加的 projection: {$sortKey: {$meta: 'sortKey'}}
    if (isDoc(cmd.projection)) {
      var pj = {};
      for (var list = Object.keys(cmd.projection), j = 0; j < list.length; j++) {
        var k2 = list[j];
        var v = cmd.projection[k2];
        if (!(isDoc(v) && v.$meta === 'sortKey')) pj[k2] = v;
      }
      if (Object.keys(pj).length) cmd.projection = pj; else delete cmd.projection;
    }
    if (verb === 'aggregate' && !cmd.cursor) cmd.cursor = {};
    var db0 = c.$db || (ns.indexOf('.') > 0 ? ns.slice(0, ns.indexOf('.')) : '') || o.db || curDb().getName();
    return { db: String(db0), cmd: cmd, dropped: dropped };
  }
  // ─── explain 的只读校验（mt.explain、mt.explainLog 共用）：认不准或会写数据的命令在客户端就拒绝，一条也不发给服务端；
  // 和压力保护无关，ignorePressure 不绕过。
  // · $out / $merge 出现在任何位置（$lookup、$facet、$unionWith 里的子管道也算）：4.0 上 executionStats 会真的执行写入
  //   （实测 4.0.28 写出了整个结果；4.2 拒绝；3.6、4.4～8.0 不写），所以哪种 verbosity 都不发，不按版本放行
  // · 日志里被截断的命令（4.4 起 JSON 日志 attr 里有 truncated；之前的文本日志超过 maxLogSizeKB 时只打头尾；
  //   profile 里是 $truncated）：解析出来的不是原命令
  // update、delete、findAndModify 的 explain 不改数据（实测 3.6～4.2，test/compat.js 在所有版本上用有写权限的用户核对）
  function explainCut(entry) {
    var c = entry.command, oc = entry.originatingCommand;
    return !!entry.cut || (isDoc(c) && c.$truncated != null) || (isDoc(oc) && oc.$truncated != null);
  }
  function writeStage(v, depth) {
    if (depth > 100) return '?';
    if (Array.isArray(v)) {
      for (var i = 0; i < v.length; i++) { var r = writeStage(v[i], depth + 1); if (r) return r; }
    } else if (isDoc(v)) {
      for (var ks = Object.keys(v), j = 0; j < ks.length; j++) {
        if (ks[j] === '$out' || ks[j] === '$merge') return ks[j];
        var r2 = writeStage(v[ks[j]], depth + 1);
        if (r2) return r2;
      }
    }
    return null;
  }
  function explainSafe(entry, o) {
    var m = M();
    if (explainCut(entry)) fail(m.exCut);
    var ec = explainCmd(entry, o), w = writeStage(ec.cmd, 0);
    if (w === '?') fail(m.exDeep);
    if (w) fail(m.exWrite(w));
    return ec;
  }
  // 游标 → 命令（{command, ns}，交给 explainSafe），认不出来返回 null：调用方拒绝，不退回 cursor.explain()——
  // 那样加不上 maxTimeMS（服务端只认 explain 外层的），也查不了 $out。
  // 老 shell：find 的 DBQuery 有 _convertToCommand()；aggregate 返回的游标没有 explain。
  // mongosh：游标包着驱动的 FindCursor / AggregationCursor。1.x（驱动 4 / 5）的条件和选项在 Symbol(filter)、Symbol(builtOptions)、
  // Symbol(options) 里，2.x（驱动 6）在 cursorFilter、findOptions、aggregateOptions；namespace、pipeline 两边都有（实测 mongosh 1.8、2.3）
  var CUR_FIND_OPTS = ['projection', 'sort', 'hint', 'skip', 'limit', 'collation', 'min', 'max', 'returnKey', 'showRecordId', 'allowDiskUse', 'let'];
  var CUR_AGG_OPTS = ['collation', 'hint', 'allowDiskUse', 'let'];
  function symProp(k, name) {
    var ss = typeof Object.getOwnPropertySymbols === 'function' ? Object.getOwnPropertySymbols(k) : [];
    for (var i = 0; i < ss.length; i++) if (String(ss[i]) === 'Symbol(' + name + ')') return k[ss[i]];
    return undefined;
  }
  function plainSort(s) {   // 驱动 6 把 sort 存成 Map（另一个 realm 的，不能用 instanceof）
    if (s && typeof s.forEach === 'function' && typeof s.get === 'function' && typeof s.entries === 'function') { var d = {}; s.forEach(function (v, k) { d[k] = v; }); return d; }
    if (Array.isArray(s) && s.every(function (p) { return Array.isArray(p) && p.length === 2; })) { var d2 = {}; s.forEach(function (p) { d2[p[0]] = p[1]; }); return d2; }
    return s;
  }
  function cursorEntry(x) {
    var take = function (cmd, src, keys) {
      for (var i = 0; i < keys.length; i++) { var v = src[keys[i]]; if (v !== undefined && v !== null) cmd[keys[i]] = keys[i] === 'sort' ? plainSort(v) : v; }
      return cmd;
    };
    var c, d;
    try {
      if (typeof x._convertToCommand === 'function' && x._db && typeof x._db.getName === 'function') {
        c = x._convertToCommand(false); d = x._db.getName();
        return isDoc(c) && typeof c.find === 'string' ? { command: Object.assign({}, c, { $db: d }) } : null;
      }
      var k = x._cursor, ns = k && k.namespace;
      if (!k || !isDoc(ns) || typeof ns.db !== 'string' || typeof ns.collection !== 'string') return null;
      var cls = k.constructor && k.constructor.name;
      if (cls === 'FindCursor') {
        var f = k.cursorFilter !== undefined ? k.cursorFilter : symProp(k, 'filter');
        var fo = k.findOptions || symProp(k, 'builtOptions');
        if (!isDoc(fo) && fo !== undefined) return null;
        c = take({ find: ns.collection, filter: isDoc(f) ? f : {} }, fo || {}, CUR_FIND_OPTS);
      } else if (cls === 'AggregationCursor' && Array.isArray(k.pipeline)) {
        c = take({ aggregate: ns.collection, pipeline: k.pipeline, cursor: {} }, k.aggregateOptions || symProp(k, 'options') || {}, CUR_AGG_OPTS);
      } else return null;
      c.$db = ns.db;
      return { command: c };
    } catch (e) { return null; }
  }
  // 慢日志里的东西 → entry：{op, ns, command, originatingCommand, stats}；认不出来返回 null
  function logEntry(x, m) {
    if (typeof x === 'number') {
      if (!lastRows || x < 1 || x > lastRows.length || x !== Math.floor(x)) fail(m.noRow(x));
      if (!lastRows[x - 1]) fail(m.rowNoCmd(x));
      return lastRows[x - 1];
    }
    if (typeof x === 'string') {
      var j = attempt(JSON.parse, x);
      if (isDoc(j)) {
        j = ejsonFix(j);
        var jt = isDoc(j.t) && isDate(j.t.$date) ? j.t.$date : isDate(j.t) ? j.t : null;
        if (isDoc(j.attr) && isDoc(j.attr.command)) {
          return { op: j.attr.type, ns: j.attr.ns, command: j.attr.command, originatingCommand: j.attr.originatingCommand, stats: statsFromAttr(j.attr, jt), cut: j.attr.truncated != null };
        }
        return isDoc(j.command) ? j : { command: j };
      }
      // 4.4 之前的文本日志行，或者 shell 写法的命令 { find: "c", filter: { ... } }
      var e = attempt(textLogEntry, x);
      if (!e && /^\s*\{/.test(x)) e = safe(function () { var c = looseParse(x, x.indexOf('{')).v; return isDoc(c) ? { command: c } : null; });
      if (!e) fail(m.notJson);
      return e;
    }
    var d0 = unwrap(x);
    if (!isDoc(d0) || d0.queryPlanner || d0.stages || typeof d0.explain === 'function') return null;
    if (isDoc(d0.command)) return d0.millis != null && !d0.stats ? Object.assign({}, d0, { stats: statsFromProfile(d0) }) : d0;   // profile 文档
    return { command: ejsonFix(d0) };   // 命令对象
  }
  function looksLikeLog(x) {
    if (typeof x === 'number' || typeof x === 'string') return true;
    var d = unwrap(x);
    return isDoc(d) && !d.queryPlanner && !d.stages && typeof d.explain !== 'function';
  }
  function recOf(entry) {
    var rec = entry && isDoc(entry.stats) ? prune(entry.stats) : null;
    return rec && Object.keys(rec).length ? rec : null;
  }
  // 游标或 explain 的结果
  function explain(x, opts) {
    var o = dbaOpts(opts, ['nReturned', 'keysExamined', 'docsExamined', 'ms']), out = [], m = M(), ec = null;
    if (x && typeof x.explain === 'function') {
      // 游标：先取出命令、过只读校验（在压力保护和任何请求之前），再自己发 explain，带 maxTimeMS（这次的选项 > mt.config()）
      var ce = cursorEntry(x);
      if (!ce) fail(m.exNoCmd);
      ec = explainSafe(ce, o);
    } else if (looksLikeLog(x)) fail(m.useExplainLog);
    if (ec && o.analyze === true) pressureGuard(o, out, 'explain', 0, -1, function () { o.analyze = false; });   // 压力大时不执行查询
    // 默认只取计划（queryPlanner），不执行查询；{analyze: true} 才真的执行一遍拿统计（executionStats）
    var verb = o.analyze === true ? 'executionStats' : 'queryPlanner', ex;
    if (ec) {
      cmdLine(o, "db.getSiblingDB(" + jsStr(ec.db) + ").runCommand({explain: " + valText(ec.cmd, true, o) + ", verbosity: '" + verb + "'})", out);
      if (ec.dropped.length) out.push(m.exDropped(ec.dropped));
      ex = runCmd(curDb().getSiblingDB(ec.db), { explain: ec.cmd, verbosity: verb }, o);
    } else ex = unwrap(x);   // 已经是 explain 的结果，不发请求
    showPlan(ex, o, out, null);
  }
  // 慢日志里的查询：先列出日志里记下的执行情况，再看现在的计划
  function explainLog(x, opts) {
    var o = dbaOpts(opts, ['nReturned', 'keysExamined', 'docsExamined', 'ms']), out = [], m = M();
    var entry = x == null ? null : logEntry(x, m);
    if (!entry) fail(m.needLog);
    var ec = explainSafe(entry, o);   // 只读校验在压力保护和任何请求之前
    if (o.analyze === true) pressureGuard(o, out, 'explainLog', 0, -1, function () { o.analyze = false; });   // 压力大时不执行查询
    var verb = o.analyze === true ? 'executionStats' : 'queryPlanner';
    var rec = recOf(entry);
    if (rec) {
      out.push(m.recTitle);
      headOut(rec, Object.assign({}, o, { cols: null, exclude: null }), out);
      out.push('');
    }
    cmdLine(o, "db.getSiblingDB(" + jsStr(ec.db) + ").runCommand({explain: " + valText(ec.cmd, true, o) + ", verbosity: '" + verb + "'})", out);
    if (ec.dropped.length) out.push(m.exDropped(ec.dropped));
    showPlan(runCmd(curDb().getSiblingDB(ec.db), { explain: ec.cmd, verbosity: verb }, o), o, out, rec);
  }
  // ─── 慢日志 → mongosh 语句。值写成 JS 字面量，BSON 类型照原样：ISODate、ObjectId、NumberLong...
  function jsStr(v) { return "'" + JSON.stringify(String(v)).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'"; }
  function jsKey(k) { return /^[A-Za-z_$][\w$]*$/.test(k) ? k : jsStr(k); }
  function binParts(v) {
    var legacy = typeof v.base64 === 'function';
    return {
      sub: legacy ? v.subtype() : v.sub_type,
      hex: safe(function () { return legacy ? v.hex() : v.toString('hex'); }, ''),
      b64: safe(function () { return legacy ? v.base64() : v.toString('base64'); }, '')
    };
  }
  function jsLit(v) {
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') return isFinite(v) ? String(v) : isNaN(v) ? 'NaN' : (v > 0 ? 'Infinity' : '-Infinity');
    if (typeof v === 'string') return jsStr(v);
    if (typeof v === 'bigint') return "NumberLong('" + String(v) + "')";
    if (isDate(v)) return isNaN(v.getTime()) ? 'new Date(NaN)' : "ISODate('" + v.toISOString() + "')";
    if (isRegExp(v)) return String(v);
    var bt = bsonType(v);
    switch (bt) {
      case 'ObjectId': case 'ObjectID': return "ObjectId('" + (typeof v.str === 'string' ? v.str : v.toHexString()) + "')";
      case 'Long': return "NumberLong('" + numText(v) + "')";
      case 'Int32': return 'NumberInt(' + numText(v) + ')';
      case 'Double': return numText(v);
      case 'Decimal128': return "NumberDecimal('" + numText(v) + "')";
      case 'Timestamp': { var tp = tsParts(v); return 'Timestamp({t: ' + tp[0] + ', i: ' + tp[1] + '})'; }
      case 'Binary': {
        var b = binParts(v);
        if (b.sub === 4 && b.hex.length === 32) return "UUID('" + b.hex.slice(0, 8) + '-' + b.hex.slice(8, 12) + '-' + b.hex.slice(12, 16) + '-' + b.hex.slice(16, 20) + '-' + b.hex.slice(20) + "')";
        return 'BinData(' + b.sub + ", '" + b.b64 + "')";
      }
      case 'MinKey': return 'MinKey()';
      case 'MaxKey': return 'MaxKey()';
      case 'BSONRegExp': return '/' + v.pattern + '/' + v.options;
    }
    if (Array.isArray(v)) return '[' + v.map(jsLit).join(', ') + ']';
    if (isDoc(v)) return '{' + Object.keys(v).map(function (k) { return jsKey(k) + ': ' + jsLit(v[k]); }).join(', ') + '}';
    return safe(function () { return String(v); }, '');
  }
  function pickOpts(c, keys) {
    var o = {}, n = 0;
    for (var i = 0; i < keys.length; i++) { var k = keys[i]; if (c[k] !== undefined && c[k] !== false) { o[k] = c[k]; n++; } }
    return n ? o : null;
  }
  function hasOperator(u) { return isDoc(u) && Object.keys(u).some(function (k) { return k.charAt(0) === '$'; }); }
  // explainCmd 清理过的命令 → 一行或几行 mongosh 语句；写操作返回 write: true
  function shellLines(db0, cmd) {
    var verb = Object.keys(cmd)[0], coll = String(cmd[verb]);
    var dbExpr = 'db.getSiblingDB(' + jsStr(db0) + ')';
    var useDot = /^[A-Za-z_][\w]*$/.test(coll) && !/^system\b/.test(coll) && typeof safe(function () { return curDb()[coll]; }) !== 'function';
    var c = dbExpr + (useDot ? '.' + coll : '.getCollection(' + jsStr(coll) + ')');
    var args = function (list) { while (list.length && list[list.length - 1] == null) list.pop(); return list.map(function (a) { return a == null ? '{}' : jsLit(a); }).join(', '); };
    switch (verb) {
      case 'find': {
        var q = c + '.find(' + args([cmd.filter || {}, cmd.projection || null]) + ')';
        for (var ks = ['sort', 'skip', 'limit', 'hint', 'collation', 'maxTimeMS', 'comment'], i = 0; i < ks.length; i++) {
          var k = ks[i];
          if (cmd[k] !== undefined && !(k === 'skip' && !cmd[k]) && !(k === 'limit' && !cmd[k])) q += '.' + k + '(' + jsLit(cmd[k]) + ')';
        }
        if (cmd.allowDiskUse) q += '.allowDiskUse()';
        return { lines: [q] };
      }
      case 'aggregate':
        return { lines: [c + '.aggregate(' + args([cmd.pipeline || [], pickOpts(cmd, ['allowDiskUse', 'collation', 'hint', 'maxTimeMS', 'comment', 'let'])]) + ')'] };
      case 'count':
        return { lines: [c + '.count(' + args([cmd.query || {}, pickOpts(cmd, ['limit', 'skip', 'hint', 'collation', 'maxTimeMS'])]) + ')'] };
      case 'distinct':
        return { lines: [c + '.distinct(' + args([cmd.key, cmd.query || {}, pickOpts(cmd, ['collation'])]) + ')'] };
      case 'update':
        return { write: true, lines: (cmd.updates || []).map(function (st) {
          var fn = Array.isArray(st.u) || hasOperator(st.u) ? (st.multi ? 'updateMany' : 'updateOne') : 'replaceOne';
          return c + '.' + fn + '(' + args([st.q || {}, st.u, pickOpts(st, ['upsert', 'arrayFilters', 'hint', 'collation'])]) + ')';
        }) };
      case 'delete':
        return { write: true, lines: (cmd.deletes || []).map(function (st) {
          return c + '.' + (st.limit === 1 ? 'deleteOne' : 'deleteMany') + '(' + args([st.q || {}, pickOpts(st, ['hint', 'collation'])]) + ')';
        }) };
      case 'findAndModify': case 'findandmodify': {
        var fo = pickOpts(cmd, ['sort', 'collation', 'arrayFilters', 'hint']) || {};
        if (cmd.fields) fo.projection = cmd.fields;
        if (cmd.remove) return { write: true, lines: [c + '.findOneAndDelete(' + args([cmd.query || {}, Object.keys(fo).length ? fo : null]) + ')'] };
        if (cmd.upsert) fo.upsert = true;
        if (cmd['new']) fo.returnNewDocument = true;
        var fn2 = Array.isArray(cmd.update) || hasOperator(cmd.update) ? 'findOneAndUpdate' : 'findOneAndReplace';
        return { write: true, lines: [c + '.' + fn2 + '(' + args([cmd.query || {}, cmd.update, Object.keys(fo).length ? fo : null]) + ')'] };
      }
    }
    return { lines: [dbExpr + '.runCommand(' + jsLit(cmd) + ')'] };
  }
  function logQuery(x, opts) {
    var o = dbaOpts(opts), out = [], m = M();
    var entry = x == null ? null : logEntry(x, m);
    if (!entry) fail(m.needLog);
    var ec = explainCmd(entry, o), q = shellLines(ec.db, ec.cmd), rec = recOf(entry);
    if (rec) {
      var parts = [];
      if (rec.time) parts.push(valText(rec.time, true, o));
      if (rec.durationMillis != null) parts.push(rec.durationMillis + 'ms');
      if (rec.planSummary) parts.push(rec.planSummary);
      if (rec.docsExamined != null) parts.push('docsExamined ' + rec.docsExamined);
      if (rec.nreturned != null) parts.push('nreturned ' + rec.nreturned);
      if (rec.appName) parts.push(rec.appName);
      if (parts.length) out.push(m.recLine(parts));
    }
    // 写操作默认给只看计划的 explain，原语句注释掉：免得整段复制时把 delete / update 也执行了
    if (q.write && !o.raw) {
      out.push(m.writeExplain);
      out.push(escCtl('db.getSiblingDB(' + jsStr(ec.db) + ").runCommand({explain: " + jsLit(ec.cmd) + ", verbosity: 'queryPlanner'})"));
      for (var qi = 0; qi < q.lines.length; qi++) out.push('// ' + escCtl(q.lines[qi]));
    } else {
      if (q.write) out.push(m.writeWarn);
      for (var qj = 0; qj < q.lines.length; qj++) out.push(escCtl(q.lines[qj]));   // 字符串已经是 JS 字面量；正则的原文没转义
    }
    emit(out);
  }
  // explain 结果里所有 executionSuccess: false 的地方（顶层、各分片、聚合的 $cursor），返回 ['分片名: 错误信息', ...]，去重
  function exFailures(ex) {
    var res = [];
    (function walk(v, d) {
      if (d > 60) return;
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) walk(v[i], d + 1); return; }
      if (!isDoc(v)) return;
      if (v.executionSuccess === false) {
        var t = (v.shardName ? v.shardName + ': ' : '') + String(v.errorMessage || v.errmsg || 'executionSuccess: false').slice(0, 120);
        if (res.indexOf(t) < 0) res.push(t);
      }
      for (var ks = Object.keys(v), j = 0; j < ks.length; j++) walk(v[ks[j]], d + 1);
    })(ex, 0);
    return res;
  }
  function showPlan(ex, o, out, rec) {
    var m = M();
    if (!isDoc(ex) || !(ex.queryPlanner || ex.stages)) fail(m.needExplain);
    // 聚合：$cursor 之后的阶段在树的上面，倒过来排
    var stages = Array.isArray(ex.stages) ? ex.stages : [];
    var cur = ex.queryPlanner ? ex : null, rest = [];
    for (var j = 0; j < stages.length; j++) {
      var st = stages[j];
      var k = Object.keys(st).filter(function (key) { return key.charAt(0) === '$'; })[0];
      if (k === '$cursor') cur = st.$cursor;
      else if (k) rest.push({ name: k, st: st });
    }
    var qp = cur ? cur.queryPlanner || {} : {}, es = cur ? cur.executionStats || null : null;
    var sbe = String(ex.explainVersion) === '2' || !!(qp.winningPlan && qp.winningPlan.queryPlan);
    var wp = qp.winningPlan ? qp.winningPlan.queryPlan || qp.winningPlan : null;
    var root = sbe ? wp : (es && es.executionStages) || wp, sbeBy = sbe && es ? sbeStats(es.executionStages) : {};
    var rows = [], notes = new StrMap(), depth = 0;
    var note = function (row, key) { row.note = row.note ? row.note + ', ' + m.exNote[key] : m.exNote[key]; notes.set(key, true); };
    for (var i = rest.length - 1; i >= 0; i--) {
      var r = rest[i], spec = {};
      spec[r.name] = r.st[r.name];
      var row = { stage: '  '.repeat(depth) + r.name, index: '', nReturned: r.st.nReturned != null ? toNum(r.st.nReturned) : '',
        keysExamined: '', docsExamined: '', ms: r.st.executionTimeMillisEstimate != null ? toNum(r.st.executionTimeMillisEstimate) : '',
        detail: valText(r.st[r.name], true, o), note: '' };
      if (r.st.usedDisk) note(row, 'spilled');
      rows.push(row);
      depth++;
    }
    (function walk(n, d) {
      if (!isDoc(n)) return;
      if (n._child) { rows.push({ stage: '  '.repeat(d) + n.stage, index: '', nReturned: '', keysExamined: '', docsExamined: '', ms: '', detail: '', note: '' }); walk(n._child, d + 1); return; }
      var st = sbe && n.planNodeId != null ? sbeBy[n.planNodeId] || {} : n;
      var num = function (v) { return v != null ? toNum(v) : ''; };
      var row = { stage: '  '.repeat(d) + n.stage, index: n.indexName || '', nReturned: num(st.nReturned),
        keysExamined: sbe ? '' : num(n.keysExamined), docsExamined: sbe ? '' : num(n.docsExamined), ms: num(st.executionTimeMillisEstimate), detail: '', note: '' };
      if (n.indexBounds) row.detail = boundsText(n.indexBounds, o);
      else if (n.sortPattern) row.detail = 'sort ' + valText(n.sortPattern, true, o);
      else if (n.filter) row.detail = 'filter ' + valText(n.filter, true, o);
      else if (n.limitAmount != null) row.detail = 'limit ' + toNum(n.limitAmount);
      else if (n.skipAmount != null) row.detail = 'skip ' + toNum(n.skipAmount);
      else if (n.transformBy) row.detail = valText(n.transformBy, true, o);
      if (n.stage === 'COLLSCAN') note(row, 'fullScan');
      if (n.stage === 'SORT') note(row, 'memSort');
      if (n.usedDisk) note(row, 'spilled');
      if (n.isMultiKey) note(row, 'multikey');
      if (n.stage === 'FETCH' && n.filter) note(row, 'postFilter');
      rows.push(row);
      for (var ks = exChildren(n), i = 0; i < ks.length; i++) { var c = ks[i]; walk(c, d + 1); }
    })(root, depth);
    // 执行中途停下（PARTIAL）：被 maxTimeMS 截停时 3.6 / 4.0 / 8.0 照样返回 ok: 1，只在 executionStats 里写 executionSuccess: false
    // （实测；4.2 / 4.4 直接报 MaxTimeMSExpired）。经 mongos 时每个分片各有一份，任何一处是 false 都算。这时不给效率的结论
    var fails = exFailures(ex), h = fails.length ? { execution: 'PARTIAL' } : {};
    h.ns = qp.namespace; h.engine = sbe ? 'sbe' : 'classic';
    if (es) {
      h.executionTimeMillis = toNum(es.executionTimeMillis); h.nReturned = toNum(es.nReturned);
      h.totalKeysExamined = toNum(es.totalKeysExamined); h.totalDocsExamined = toNum(es.totalDocsExamined);
      var nr = toNum(es.nReturned), de = toNum(es.totalDocsExamined);
      var isWrite = root && /^(UPDATE|DELETE)$/.test(String(root.stage));   // 写操作不返回文档，这个比例没意义
      if (de > 0 && !isWrite && !fails.length) h.docsExaminedPerReturned = nr > 0 ? Math.round(de / nr * 10) / 10 : 'Infinity';
    }
    if (qp.rejectedPlans) h.rejectedPlans = qp.rejectedPlans.length;
    if (qp.indexFilterSet) h.indexFilterSet = true;
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    // 只看计划时没有统计；SBE 没有每一步的扫描数：整列都是空的就不显示
    dropBlank(rows, ['nReturned', 'keysExamined', 'docsExamined', 'ms']);
    renderRows(rows, o, out, false, rows.length);
    if (fails.length) out.push(paint(o, YELLOW, m.exPartial(fails.join('; '))));
    var nl = [];
    for (var nk = notes.keys(), i = 0; i < nk.length; i++) nl.push(m.exNote[nk[i]]);
    if (nl.length) out.push(m.exNotes(nl));
    if (rec && rec.planSummary) {
      var now = planSummaryOf(root);
      if (now && scanSet(now) !== scanSet(rec.planSummary)) out.push(m.planChanged(rec.planSummary, now));
    }
    emit(out);
  }

  // ─── 正在建的索引。3.6 ~ 4.2：建索引就在客户端连接上，msg 是 "Index Build ...: 2000/5000 40%"，带 progress。
  // 4.4 起：后台线程 IndexBuildsCoordinatorMongod-N 在建，msg 是当前阶段（扫描集合才有 progress），
  // 客户端连接上的 createIndexes 在旁边等；按 ns + 索引名把两条合成一行
  function buildNs(op) {
    var c = op.command || {};
    var ns = String(op.ns || '');
    if (c.createIndexes && (!ns || /\.\$cmd$/.test(ns))) ns = ns.replace(/\.\$cmd$/, '') + '.' + c.createIndexes;
    return ns;
  }
  function buildPhase(msg) {
    var p = String(msg || '').replace(/:?\s*\d+\/\d+\s+\d+%\s*$/, '').trim();
    var half = p.length / 2, a = p.slice(0, Math.floor(half)).trim(), b = p.slice(Math.ceil(half)).trim();
    if (p.length > 1 && a === b) p = a;   // 3.6 ~ 4.2 的 msg 会把阶段名写两遍
    return p.replace(/^Index Build:?\s*/i, '').replace(/^\((.*)\)$/, '$1') || p;
  }
  function builds(opts) {
    var o = dbaOpts(opts, ['done', 'total', 'pct', 'secs', 'opid']), out = [];
    var bq = opQ(o, { idle: false, sess: false, match: [{ $or: [{ msg: { $regex: 'index build', $options: 'i' } }, { 'command.createIndexes': { $exists: true } }] }] });
    cmdLine(o, curText(true, bq, o), out);
    var bcur = curOps(admin(), true, o, bq), ops = bcur.inprog || [];
    var rows = [], byKey = {};
    var keyOf = function (op) {
      var ix = pluck(((op.command || {}).indexes || []), 'name').sort().join(',');
      return buildNs(op) + '|' + ix;
    };
    for (var j = 0; j < ops.length; j++) {
      var op = ops[j];
      if (!/index build/i.test(String(op.msg || ''))) continue;
      var c = op.command || {}, ixs = c.indexes || [], p = op.progress || {};
      var done = p.done != null ? toNum(p.done) : '', total = p.total != null ? toNum(p.total) : '';
      var row = {
        ns: buildNs(op), index: pluck(ixs, 'name').join(', '),
        key: ixs.map(function (i) { return valText(i.key, true, o); }).join('; '),
        phase: buildPhase(op.msg), done: done, total: total, pct: total ? pctText(done, total) : '',
        secs: op.secs_running != null ? toNum(op.secs_running) : '', opid: op.opid != null ? op.opid : '',
        client: op.client || op.client_s || ''
      };
      byKey[keyOf(op)] = row;
      rows.push(row);
    }
    // 客户端连接上的 createIndexes：补上客户端和时长。找不到对应建索引线程的，可能还没开始（如在等锁），
    // 也可能已经建完、在等提交或写关注（4.4 起），从 currentOp 分不出来，统一显示“等待中”
    ops.forEach(function (op) {
      var c = op.command || {};
      if (!c.createIndexes || /index build/i.test(String(op.msg || ''))) return;
      var row = byKey[keyOf(op)], secs = op.secs_running != null ? toNum(op.secs_running) : '';
      if (row) {
        if (!row.client) row.client = op.client || op.client_s || '';
        if (secs !== '' && (row.secs === '' || secs > row.secs)) row.secs = secs;
        return;
      }
      var ixs = c.indexes || [];
      rows.push({
        ns: buildNs(op), index: pluck(ixs, 'name').join(', '),
        key: ixs.map(function (i) { return valText(i.key, true, o); }).join('; '),
        phase: M().buildWaiting, done: '', total: '', pct: '', secs: secs, opid: op.opid != null ? op.opid : '',
        client: op.client || op.client_s || ''
      });
    });
    rows.sort(function (a, b) { return (toNum(b.secs) || 0) - (toNum(a.secs) || 0); });
    rowsOut(rows, o, out);
    if (bcur.partial) out.push(M().exNotes([opPart(bcur.partial)]));
    else if (!rows.length) out.push(M().noBuild);
    emit(out);
  }

  // 日志：getLog 只保留内存里最近的 1024 行。4.4 起每行是 JSON，之前是文本：
  // 2024-01-01T08:30:00.123+0000 I NETWORK  [listener] connection accepted ...
  var SEV_RANK = { F: 0, E: 1, W: 2, I: 3, D: 4 };
  function logLine(line) {
    line = String(line).replace(/\s+$/, '');
    if (!line) return null;
    if (line.charAt(0) === '{') {
      var j = attempt(JSON.parse, line);
      if (j) {
        var t = j.t && j.t.$date != null ? new Date(j.t.$date) : null;
        return { time: t && !isNaN(t.getTime()) ? t : '', sev: j.s || '', comp: j.c || '', ctx: j.ctx || '', id: j.id != null ? j.id : '', msg: j.msg || '', attr: j.attr, json: true, raw: line };
      }
    }
    var m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?)([+-]\d\d):?(\d\d)\s+([A-Z]\d?)\s+(\S+)\s+\[([^\]]*)\]\s?(.*)$/.exec(line);
    if (!m) return { time: '', sev: '', comp: '', ctx: '', id: '', msg: line, raw: line };
    var d = new Date(m[1] + m[2] + ':' + m[3]);
    return { time: isNaN(d.getTime()) ? '' : d, sev: m[4], comp: m[5] === '-' ? '' : m[5], ctx: m[6], id: '', msg: m[7], raw: line };
  }
  function log(a, b) {
    var opts = a;
    if (typeof a === 'number') opts = Object.assign({}, b, { n: a });
    else if (typeof a === 'string' || isRegExp(a)) opts = Object.assign({}, b, { grep: a });
    var grep = opts && opts.grep, sev = opts && opts.sev;
    var o = dbaOpts(opts && typeof opts === 'object' ? Object.assign({}, opts, { grep: null }) : opts, ['#', 'id']), out = [];
    var n = toNum(o.n) || 20;
    if (sev != null && !(String(sev).charAt(0).toUpperCase() in SEV_RANK)) fail(M().badSev);
    var maxRank = sev != null ? SEV_RANK[String(sev).charAt(0).toUpperCase()] : null;
    var which = o.startup ? 'startupWarnings' : 'global';
    cmdLine(o, "db.adminCommand({getLog: " + jsStr(which) + "})", out);
    var lines = runCmd(admin(), { getLog: which }).log || [];
    var re = grep == null || grep === '' ? null : isRegExp(grep) ? grep : null;
    var needle = re || grep == null ? null : String(grep).toLowerCase();
    var rows = [];
    for (var j = 0; j < lines.length; j++) {
      var l = lines[j];
      var r = logLine(l);
      if (!r || (!r.msg && r.attr == null)) continue;
      if (maxRank != null && !(SEV_RANK[String(r.sev).charAt(0)] <= maxRank)) continue;
      if (re && !re.test(r.raw)) continue;
      if (needle && r.raw.toLowerCase().indexOf(needle) < 0) continue;
      var row = { '#': 0, time: r.time, sev: r.sev, comp: r.comp, ctx: r.ctx, id: r.id, msg: r.msg };
      if (r.json) row.attr = r.attr != null ? valText(r.attr, true, o) : '';
      row._attr = r.attr;
      row._raw = r.json ? null : r.raw;
      rows.push(row);
    }
    var total = rows.length;
    if (rows.length > n) rows = rows.slice(rows.length - n);
    // 4.4 起 Slow query 的 attr 里有 ns、command、type（update / remove 是单条语句）
    lastRows = rows.map(function (r, i) {
      r['#'] = i + 1;
      var a = r._attr, raw = r._raw;
      delete r._attr; delete r._raw;
      if (isDoc(a) && isDoc(a.command)) {
        a = ejsonFix(a);
        return { op: a.type, ns: a.ns, command: a.command, originatingCommand: a.originatingCommand, stats: statsFromAttr(a, isDate(r.time) ? r.time : null), cut: a.truncated != null };
      }
      return raw ? attempt(textLogEntry, raw) || null : null;   // 4.4 之前的文本日志
    });
    dropBlank(rows, ['id']);   // 4.4 之前没有 id
    renderRows(rows, o, out, false, rows.length);
    if (total > rows.length) out.push(paint(o, DIM, M().logTail(rows.length, total)));
    emit(out);
  }

  // ─── 部署方式只能推断：容器看内存 / CPU 限制和 1 号进程；虚拟机看 CPU 标志 hypervisor（x86）和内核名
  //     （云厂商、桌面虚拟机的内核带 -aws、-azure、orbstack 等）；都没有迹象时，多路 CPU / 多个 NUMA 节点像物理机
  var VM_KERNEL = /-(aws|azure|gcp|gke|oracle|kvm|cloud|virtual)\b|amzn|orbstack|linuxkit|microsoft-standard|\.el\d+uek/i;
  function platformOf(sy, ex, pid, m) {
    var p = m.plat, cont = [], vm = [];
    var mem = toNum(sy.memSizeMB), lim = toNum(sy.memLimitMB), cores = toNum(sy.numCores), avail = toNum(sy.numCoresAvailableToProcess);
    if (lim && mem && lim < mem) cont.push(p.memLimit(sizeText(lim * 1048576)));
    if (avail && cores && avail < cores) cont.push(p.cpu(avail, cores));
    if (pid === 1) cont.push(p.pid1);
    if (/\bhypervisor\b/.test(String(ex.cpuFeatures || ''))) vm.push(p.hyper);
    if (ex.kernelVersion && VM_KERNEL.test(String(ex.kernelVersion))) vm.push(p.kernel(ex.kernelVersion));
    var why = function (list) { return p.open + list.join(p.join) + p.close; };
    if (cont.length) return p.container + why(cont) + (vm.length ? p.onVm + why(vm) : '');
    if (vm.length) return p.vm + why(vm);
    var phys = [], sockets = toNum(sy.numCpuSockets), nodes = toNum(sy.numNumaNodes);
    if (sockets > 1) phys.push(p.sockets(sockets));
    if (nodes > 1) phys.push(p.numa(nodes));
    return phys.length ? p.physical + why(phys) : p.unknown;
  }

  // ─── 机器和进程：hostInfo + buildInfo + getCmdLineOpts + serverStatus，按 host / os / mongod / startup 分组
  function host(opts) {
    var o = dbaOpts(opts), out = [], m = M(), a = admin();
    cmdLine(o, 'db.hostInfo(); db.serverBuildInfo(); db.adminCommand({getCmdLineOpts: 1}); db.serverStatus()', out);
    var hi = attempt(runCmd, a, { hostInfo: 1 }) || {};
    var bi = attempt(runCmd, a, { buildInfo: 1 }) || {};
    var co = attempt(runCmd, a, { getCmdLineOpts: 1 }) || {};
    var ss = attempt(runCmd, a, { serverStatus: 1 }) || {};
    var fcv = safe(function () { var p = runCmd(a, { getParameter: 1, featureCompatibilityVersion: 1 }).featureCompatibilityVersion; return isDoc(p) ? p.version : p; });
    var sy = hi.system || {}, osi = hi.os || {}, ex = hi.extra || {}, pa = co.parsed || {};
    var get = function (obj, path) { return pathGet(obj, path); };
    var mb = function (v) { return v != null && v !== '' ? sizeText(toNum(v) * 1048576) : null; };
    var files = toNum(ex.maxOpenFiles);
    var wc = (ss.wiredTiger || {}).cache || {};
    // 缓存上限超过可用内存（容器限制或机器内存）的 80% 时提示：老版本不认容器的内存限制，按宿主机内存算缓存
    var cacheBytes = toNum(wc['maximum bytes configured']), memAvail = toNum(sy.memLimitMB || sy.memSizeMB) * 1048576;
    var cacheMax = cacheBytes ? (memAvail && cacheBytes > memAvail * 0.8 ? m.bigCache(sizeText(cacheBytes)) : sizeText(cacheBytes)) : null;
    // 看着像容器（1 号进程或 CPU 受限），却看不到内存限制，又是 4.4 之前的版本：缓存很可能按宿主机内存算了
    var ver = String(bi.version || '').split('.').map(Number);
    var looksContainer = toNum(ss.pid) === 1 || (sy.numCoresAvailableToProcess != null && toNum(sy.numCoresAvailableToProcess) < toNum(sy.numCores));
    var limitSeen = sy.memLimitMB != null && toNum(sy.memLimitMB) < toNum(sy.memSizeMB);
    if (cacheMax && looksContainer && !limitSeen && (ver[0] < 4 || (ver[0] === 4 && ver[1] < 4))) cacheMax = m.oldCache(sizeText(cacheBytes));
    var doc = {
      host: {
        hostname: sy.hostname, platform: hi.system ? platformOf(sy, ex, ss.pid != null ? toNum(ss.pid) : null, m) : null,
        cpuArch: sy.cpuArch, cpuCores: toNum(sy.numCores),
        cpuAvailable: sy.numCoresAvailableToProcess != null && toNum(sy.numCoresAvailableToProcess) < toNum(sy.numCores) ? toNum(sy.numCoresAvailableToProcess) : null,
        physicalCores: toNum(sy.numPhysicalCores != null ? sy.numPhysicalCores : ex.physicalCores), cpuSockets: toNum(sy.numCpuSockets),
        cpuMHz: ex.cpuFrequencyMHz || null, memory: mb(sy.memSizeMB),
        memLimit: sy.memLimitMB != null && toNum(sy.memLimitMB) !== toNum(sy.memSizeMB) ? mb(sy.memLimitMB) : null,   // 容器 / cgroup 的限制
        numa: sy.numaEnabled != null ? !!sy.numaEnabled : null, numaNodes: sy.numNumaNodes != null ? toNum(sy.numNumaNodes) : null,
        time: isDate(sy.currentTime) ? sy.currentTime : null
      },
      os: {
        type: osi.type, name: osi.name, version: osi.version, kernel: ex.kernelVersion, libc: ex.libcVersion,
        maxOpenFiles: files == null || isNaN(files) ? null : files < 64000 ? m.lowFiles(files) : files
      },
      mongod: {
        version: bi.version, edition: Array.isArray(bi.modules) ? (bi.modules.indexOf('enterprise') >= 0 ? 'enterprise' : 'community') : null,
        gitVersion: bi.gitVersion ? String(bi.gitVersion).slice(0, 12) : null, allocator: bi.allocator, jsEngine: bi.javascriptEngine,
        openssl: bi.openssl && bi.openssl.running ? bi.openssl.running : null, fcv: fcv || null,
        storageEngine: ss.storageEngine && ss.storageEngine.name, process: ss.process, pid: ss.pid != null ? toNum(ss.pid) : null,
        uptime: ss.uptime != null ? durText(ss.uptime) : null, cacheMax: cacheMax
      },
      startup: {
        argv: Array.isArray(co.argv) ? co.argv.join(' ') : null, config: pa.config || null,
        dbPath: get(pa, 'storage.dbPath'), port: get(pa, 'net.port'), bindIp: get(pa, 'net.bindIp') || (get(pa, 'net.bindIpAll') ? '*' : null),
        replSet: get(pa, 'replication.replSetName') || get(pa, 'replication.replSet'), oplogSizeMB: get(pa, 'replication.oplogSizeMB'),
        authorization: get(pa, 'security.authorization'), keyFile: get(pa, 'security.keyFile'), logPath: get(pa, 'systemLog.path'),
        cacheSizeGB: get(pa, 'storage.wiredTiger.engineConfig.cacheSizeGB')
      }
    };
    if (o.all) doc.parsed = pa;   // 全部启动参数（配置文件 + 命令行）
    var f = flatten(prune(doc), o, null), keys = f.keys();
    kvLines(f, selectCols(keys, o.cols, o.exclude), o, out);
    emit(out);
  }

  // ─── 运行参数：getParameter。4.2 起加 showDetails，能看出哪些可以在运行时用 setParameter 改；之前只有名字和值
  function vars(pat, opts) {
    if (pat && typeof pat === 'object' && !isRegExp(pat)) { opts = pat; pat = null; }
    var o = dbaOpts(opts), out = [], a = admin(), m = M();
    var grp = o.group == null || o.group === '' ? null : String(o.group);
    if (grp != null && grp !== 'timeouts' && !VAR_GROUPS[grp]) fail(m.vt.badGroup(grp));
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = grp ? 90 : 60;   // 值可能是文档，默认放宽；超时一组有说明列
    var det = attempt(rawCmd, a, { getParameter: { allParameters: true, showDetails: true } }), useDet = !!(det && det.ok);
    var tg = grp === 'timeouts' ? tmoSources(a) : null, gs = grp && !tg ? vgSources(a, grp) : null;
    cmdLine(o, (useDet ? 'db.adminCommand({getParameter: {allParameters: true, showDetails: true}})' : "db.adminCommand({getParameter: '*'})") + (tg ? tg.cmd : gs ? gs.cmd : ''), out);
    var r = useDet ? det : runCmd(a, { getParameter: '*' });
    // 过滤：正则；带 * ? 的按通配符；其余按包含。都不分大小写
    var re = isRegExp(pat) ? pat : pat != null && /[*?]/.test(String(pat))
      ? new RegExp('^' + String(pat).replace(/[.+^$\{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i') : null;
    var needle = !re && pat != null ? String(pat).toLowerCase() : '';
    var keepFn = function (k) { return re ? re.test(k) : !needle || k.toLowerCase().indexOf(needle) >= 0; };
    if (tg) { tg.pat = pat; varTimeouts(o, r, useDet, tg, keepFn, out); return; }
    if (gs) { gs.pat = pat; varGroup(o, r, useDet, grp, gs, keepFn, out); return; }
    var names = Object.keys(r).sort(function (x, y) { var lx = x.toLowerCase(), ly = y.toLowerCase(); return lx < ly ? -1 : lx > ly ? 1 : 0; });
    var rows = [];
    for (var i = 0; i < names.length; i++) {
      var k = names[i], v = r[k];
      if (k === 'ok' || k === 'operationTime' || k.charAt(0) === '$') continue;
      if (re ? !re.test(k) : needle && k.toLowerCase().indexOf(needle) < 0) continue;
      var d = useDet && isDoc(v) && 'value' in v ? v : null;
      if (d) v = d.value;
      rows.push({ name: k, value: isDoc(v) || Array.isArray(v) ? valText(v, true, o) : v, runtime: d ? !!d.settableAtRuntime : '' });
    }
    dropBlank(rows, ['runtime']);
    if (!rows.length) { out.push(m.noVar(String(pat))); emit(out); return; }
    rowsOut(rows, o, out);
    emit(out);
  }

  // ─── mt.vars({group: 'timeouts'})：和排障有关的超时，按层次排。[层, 名字, 从哪里取, 默认值]，默认值 3.6～8.0 实测一样。
  // 取值：p = getParameter；rs = rs.conf().settings；wc = getDefaultRWConcern（4.4 起）；cp = getClusterParameter（8.0 起）；
  // shard = getParameter，只在分片集群里列（mongos，或 clusterRole 是 shardsvr / configsvr 的 mongod）；mongod / mongos = 只在这种进程上列
  var TIMEOUTS = [
    ['query', 'defaultMaxTimeMS.readOperations', 'cp', 0],
    ['cursor', 'cursorTimeoutMillis', 'p', 600000],
    ['cursor', 'enableTimeoutOfInactiveSessionCursors', 'p', false],
    ['session', 'localLogicalSessionTimeoutMinutes', 'p', 30],
    ['txn', 'transactionLifetimeLimitSeconds', 'p', 60],
    ['txn', 'maxTransactionLockRequestTimeoutMillis', 'p', 5],
    ['election', 'electionTimeoutMillis', 'rs', 10000],
    ['election', 'heartbeatTimeoutSecs', 'rs', 10],
    ['election', 'catchUpTimeoutMillis', 'rs', -1],
    ['election', 'catchUpTakeoverDelayMillis', 'rs', 30000],
    ['writeConcern', 'defaultWriteConcern.wtimeout', 'wc', 0],
    ['sharding', 'ShardingTaskExecutorPoolHostTimeoutMS', 'shard', 300000],
    ['sharding', 'ShardingTaskExecutorPoolRefreshTimeoutMS', 'shard', 20000],
    ['shutdown', 'shutdownTimeoutMillisForSignaledShutdown', 'mongod', 15000],
    ['shutdown', 'mongosShutdownTimeoutMillisForSignaledShutdown', 'mongos', 15000]
  ];
  // 括号里换成时长：名字以 Minutes 结尾的是分钟，Secs / Seconds 是秒，其余是毫秒；不到 1 秒、0、-1 只写数字
  function tmoText(name, v) {
    if (typeof v !== 'number' || v <= 0) return String(v);
    var sec = /Minutes$/.test(name) ? v * 60 : /(Secs|Seconds)$/.test(name) ? v : v / 1000;
    return sec < 1 ? String(v) : v + ' (' + durText(sec) + ')';
  }
  // 除了 getParameter 还要取的几样：副本集设置、默认写关注、集群参数、是不是分片集群。都是 L1，取不到的那几行不列
  function tmoSources(a) {
    var ver = srvVer(), mongos = helloDoc(a).msg === 'isdbgrid', cmd = '';
    var rsc = mongos ? null : attempt(rawCmd, a, { replSetGetConfig: 1 });
    if (!mongos) cmd += '; rs.conf().settings';
    var wc = verAtLeast(ver, 4, 4) ? attempt(rawCmd, a, { getDefaultRWConcern: 1 }) : null;
    if (verAtLeast(ver, 4, 4)) cmd += '; db.adminCommand({getDefaultRWConcern: 1})';
    var cp = verAtLeast(ver, 8, 0) ? attempt(rawCmd, a, { getClusterParameter: 'defaultMaxTimeMS' }) : null;
    if (verAtLeast(ver, 8, 0)) cmd += "; db.adminCommand({getClusterParameter: 'defaultMaxTimeMS'})";
    var co = mongos ? null : attempt(rawCmd, a, { getCmdLineOpts: 1 });
    if (!mongos) cmd += '; db.adminCommand({getCmdLineOpts: 1})';
    var role = co && co.ok && co.parsed && isDoc(co.parsed.sharding) ? co.parsed.sharding.clusterRole : null;
    var cpv = cp && cp.ok && Array.isArray(cp.clusterParameters) && isDoc(cp.clusterParameters[0]) ? cp.clusterParameters[0].readOperations : undefined;
    return { cmd: cmd, mongos: mongos, sharded: mongos || !!role, rs: rsc && rsc.ok && isDoc(rsc.config) ? rsc.config.settings || {} : null,
      wc: wc && wc.ok ? wc : null, cp: cpv };
  }
  function varTimeouts(o, r, useDet, tg, keep, out) {
    var vt = M().vt, rows = [], changed = false;
    var pv = function (k) { var v = r[k]; if (useDet && isDoc(v) && 'value' in v) v = v.value; return v; };
    for (var i = 0; i < TIMEOUTS.length; i++) {
      var t = TIMEOUTS[i], name = t[1], src = t[2], v;
      if (!keep(name) && !keep(t[0])) continue;   // 过滤也认层的名字（'txn'、'election'...）
      if (src === 'p') v = pv(name);
      else if (src === 'shard') v = tg.sharded ? pv(name) : undefined;
      else if (src === 'mongod') v = tg.mongos ? undefined : pv(name);
      else if (src === 'mongos') v = tg.mongos ? pv(name) : undefined;
      else if (src === 'rs') v = tg.rs ? tg.rs[name] : undefined;
      else if (src === 'cp') v = tg.cp;
      else if (src === 'wc') v = !tg.wc ? undefined : isDoc(tg.wc.defaultWriteConcern) ? (tg.wc.defaultWriteConcern.wtimeout == null ? 0 : tg.wc.defaultWriteConcern.wtimeout) : null;
      if (v === undefined) continue;
      if (v != null && typeof v !== 'boolean') v = toNum(v);
      var diff = v != null && String(v) !== String(t[3]);
      if (diff) changed = true;
      rows.push({ layer: vt.layers[t[0]], name: name, value: v == null ? vt.unset : tmoText(name, v), default: String(t[3]), changed: diff ? true : '', meaning: vt.mean[name] });
    }
    if (!rows.length) { out.push(M().noVar(String(tg.pat))); emit(out); return; }
    dropBlank(rows, ['changed']);
    rowsOut(rows, Object.assign({}, o, { limit: 0, table: o.vertical !== true }), out);   // 说明列让表很宽，默认也横着排（像 mt.cmds()）
    var notes = [];
    if (changed) notes.push(vt.changed);
    notes.push(vt.client);
    for (var n = 0; n < notes.length; n++) out.push(M().exNotes([notes[n]]));
    emit(out);
  }

  // ─── 存储引擎：serverStatus().wiredTiger 里最常看的几项，像 SHOW ENGINE INNODB STATUS。
  // 默认间隔 1 秒采样两次，读写量、驱逐按每秒算；interval: 0 只取一次，是启动以来的累计值。
  // 8.0 起检查点的统计挪到了 wiredTiger.checkpoint，票据挪到了 serverStatus().queues.execution
  // ─── mt.vars({group}) 的其余几组：每组少量关键参数。[名字, 来源, 在哪种进程上列, 默认值]
  // 来源：p = getParameter；rs = rs.conf().settings；opt = getCmdLineOpts 的 parsed（只取这里列的路径，别的配置不输出）。
  // 在哪列：any；mongod；shard（分片的 mongod，clusterRole shardsvr）；config（配置服务器）；sharded（mongos 或分片集群里的 mongod）。
  // mongos 也报复制、存储的参数，但在它上面不起作用，这两组只在 mongod 上列。
  // 默认值：3.6、4.0、4.2、4.4、5.0、6.0、7.0、8.0 各版本最新补丁的官方镜像上实测（mongos、分片、配置服务器上也测过，有的都一样）；
  // 不同版本不同的写成 {起始版本: 值}，null = 这个版本没核实（6.0 的读写票据数各补丁不同）；没测过的版本不写默认值、不判断 changed。
  // opt 的默认是没设（VG_UNSET）：没设只说明配置里没有，不推断它的效果（比如 authorization 没设，keyFile 也可能让授权打开）
  var VG_UNSET = '\u0000unset';
  var VAR_GROUPS = {
    limits: [
      ['maxIndexBuildMemoryUsageMegabytes', 'p', 'mongod', { '3.6': 500, '4.2': 200 }],
      ['internalQueryExecMaxBlockingSortBytes', 'p', 'any', 33554432],
      ['internalQueryMaxBlockingSortMemoryUsageBytes', 'p', 'any', 104857600],
      ['internalDocumentSourceGroupMaxMemoryBytes', 'p', 'any', 104857600],
      ['allowDiskUseByDefault', 'p', 'any', true],
      ['maxNumActiveUserIndexBuilds', 'p', 'mongod', 3],
      ['maxSessions', 'p', 'any', 1000000]
    ],
    replication: [
      ['chainingAllowed', 'rs', 'mongod', true],
      ['replWriterThreadCount', 'p', 'mongod', 16],
      ['replBatchLimitOperations', 'p', 'mongod', 5000],
      ['replBatchLimitBytes', 'p', 'mongod', 104857600],
      ['enableFlowControl', 'p', 'mongod', true],
      ['flowControlTargetLagSeconds', 'p', 'mongod', 10],
      ['maxNumSyncSourceChangesPerHour', 'p', 'mongod', 3],
      ['initialSyncTransientErrorRetryPeriodSeconds', 'p', 'mongod', 86400],
      ['oplogFetcherUsesExhaust', 'p', 'mongod', true]
    ],
    storage: [
      ['storage.wiredTiger.engineConfig.cacheSizeGB', 'opt', 'mongod', VG_UNSET],
      ['syncdelay', 'p', 'mongod', 60],
      ['journalCommitInterval', 'p', 'mongod', { '3.6': 0, '4.2': 100 }],
      ['wiredTigerConcurrentReadTransactions', 'p', 'mongod', { '3.6': 128, '6.0': null, '7.0': 0 }],
      ['wiredTigerConcurrentWriteTransactions', 'p', 'mongod', { '3.6': 128, '6.0': null, '7.0': 0 }],
      ['storageEngineConcurrencyAdjustmentAlgorithm', 'p', 'mongod', 'throughputProbing'],
      ['wiredTigerEngineRuntimeConfig', 'p', 'mongod', ''],
      ['wiredTigerEvictionDirtyTargetGB', 'p', 'mongod', 0],
      ['wiredTigerEvictionDirtyMaxGB', 'p', 'mongod', 0],
      ['minSnapshotHistoryWindowInSeconds', 'p', 'mongod', 300]
    ],
    sharding: [
      ['ShardingTaskExecutorPoolMaxSize', 'p', 'sharded', { '3.6': -1, '4.2': 32767 }],
      ['ShardingTaskExecutorPoolMinSize', 'p', 'sharded', 1],
      ['chunkMigrationConcurrency', 'p', 'shard', 1],
      ['migrateCloneInsertionBatchSize', 'p', 'shard', 0],
      ['migrateCloneInsertionBatchDelayMS', 'p', 'shard', 0],
      ['orphanCleanupDelaySecs', 'p', 'shard', 900],
      ['rangeDeleterBatchSize', 'p', 'shard', { '3.6': 0, '4.4': 2147483647 }],
      ['rangeDeleterBatchDelayMS', 'p', 'shard', 20],
      ['balancerMigrationsThrottlingMs', 'p', 'config', 1000]
    ],
    security: [
      ['security.authorization', 'opt', 'any', VG_UNSET],
      ['security.keyFile', 'opt', 'any', VG_UNSET],
      ['net.bindIp', 'opt', 'any', VG_UNSET],
      ['net.bindIpAll', 'opt', 'any', VG_UNSET],
      ['authenticationMechanisms', 'p', 'any', { '3.6': 'MONGODB-CR,MONGODB-X509,SCRAM-SHA-1', '4.0': 'MONGODB-X509,SCRAM-SHA-1,SCRAM-SHA-256' }],
      ['scramIterationCount', 'p', 'any', 10000],
      ['scramSHA256IterationCount', 'p', 'any', 15000],
      ['enableLocalhostAuthBypass', 'p', 'any', true],
      ['tlsMode', 'p', 'any', 'disabled'],
      ['sslMode', 'p', 'any', 'disabled'],   // 4.2 起有 tlsMode 时不列这个旧名字
      ['clusterAuthMode', 'p', 'any', 'undefined']
    ]
  };
  var VG_VERS = ['3.6', '4.0', '4.2', '4.4', '5.0', '6.0', '7.0', '8.0'];
  // 这个版本的默认值；没测过的版本、没核实的返回 undefined
  function vgDefault(spec, ver) {
    var p = String(ver || '').split('.').map(Number);
    if (VG_VERS.indexOf(p[0] + '.' + (p[1] || 0)) < 0) return undefined;
    if (!isDoc(spec)) return spec;
    var best;
    Object.keys(spec).forEach(function (k) { var kv = k.split('.').map(Number); if (verAtLeast(ver, kv[0], kv[1])) best = spec[k]; });
    return best === null ? undefined : best;
  }
  // 这一组要额外取的：getCmdLineOpts（opt 项，以及按进程角色列的）、rs.conf().settings（复制）。都是 L1
  function vgSources(a, grp) {
    var defs = VAR_GROUPS[grp], mongos = helloDoc(a).msg === 'isdbgrid', cmd = '';
    var needOpt = defs.some(function (d) { return d[1] === 'opt' || /^(shard|config|sharded)$/.test(d[2]); });
    var needRs = !mongos && defs.some(function (d) { return d[1] === 'rs'; });
    var co = needOpt ? attempt(rawCmd, a, { getCmdLineOpts: 1 }) : null, rsc = needRs ? attempt(rawCmd, a, { replSetGetConfig: 1 }) : null;
    if (needOpt) cmd += '; db.adminCommand({getCmdLineOpts: 1})';
    if (needRs) cmd += '; rs.conf().settings';
    var parsed = co && co.ok ? co.parsed || {} : null;
    return { cmd: cmd, mongos: mongos, parsed: parsed, optFail: needOpt && !parsed,
      role: parsed && isDoc(parsed.sharding) ? parsed.sharding.clusterRole || null : null,
      rs: rsc && rsc.ok && isDoc(rsc.config) ? rsc.config.settings || {} : null };
  }
  function varGroup(o, r, useDet, grp, gs, keep, out) {
    var m = M(), vt = m.vt, vg = m.vg, rows = [], changed = false, ver = srvVer(), hidden = 0;
    var pv = function (k) { var v = r[k]; if (useDet && isDoc(v) && 'value' in v) v = v.value; return v; };
    var norm = function (v) {
      if (v === VG_UNSET || v === undefined) return VG_UNSET;
      if (Array.isArray(v)) return v.join(',');
      if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
      var n = toNum(v); return isNaN(n) ? String(v) : n;
    };
    var show = function (name, v) {
      if (v === VG_UNSET) return vt.unset;
      if (typeof v === 'number' && /Bytes$/.test(name) && v >= 1024) return v + ' (' + sizeText(v) + ')';
      return v === '' ? '""' : String(v);
    };
    var onHere = function (on) {
      if (on === 'mongod') return !gs.mongos;
      if (on === 'shard') return gs.role === 'shardsvr';
      if (on === 'config') return gs.role === 'configsvr';
      if (on === 'sharded') return gs.mongos || !!gs.role;
      return true;
    };
    var defs = VAR_GROUPS[grp];
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i], name = d[0], src = d[1], v;
      if (!keep(name)) continue;
      if (!onHere(d[2])) { if (r[name] !== undefined || src !== 'p') hidden++; continue; }
      if (src === 'p') { v = pv(name); if (v === undefined) continue; if (name === 'sslMode' && r.tlsMode !== undefined) continue; }
      else if (src === 'rs') { if (!gs.rs) continue; v = gs.rs[name]; if (v === undefined) continue; }
      else { if (!gs.parsed) continue; v = pathGet(gs.parsed, name); if (v === undefined || v === null) v = VG_UNSET; }
      var nv = norm(v), dv = vgDefault(d[3], ver), dn = dv === undefined ? undefined : norm(dv);
      var diff = dn !== undefined && String(nv) !== String(dn);
      if (diff) changed = true;
      rows.push({ name: name, value: show(name, nv), default: dn === undefined ? '—' : show(name, dn), changed: diff ? true : '', meaning: vg.mean[name] || '',
        source: src === 'p' ? 'getParameter' : src === 'rs' ? 'rs.conf().settings' : 'getCmdLineOpts' });
    }
    if (!rows.length) {
      out.push(gs.pat != null ? m.noVar(String(gs.pat)) : vg.none(grp, gs.mongos ? 'mongos' : gs.role || 'mongod'));
      if (gs.optFail) out.push(m.exNotes([vg.noOpts]));
      emit(out); return;
    }
    dropBlank(rows, ['changed']);
    var cols = o.cols || ['name', 'value', 'default', 'changed', 'meaning'].filter(function (k) { return k !== 'changed' || changed; });
    rowsOut(rows, Object.assign({}, o, { limit: 0, table: o.vertical !== true, cols: cols }), out);   // 说明列让表很宽，默认横着排
    var notes = [];
    if (changed) notes.push(vt.changed);
    notes.push(vg.defaults);
    if (gs.optFail) notes.push(vg.noOpts);
    if (grp === 'security') notes.push(vg.security);
    if (grp === 'sharding' && (gs.mongos || hidden)) notes.push(gs.mongos ? vg.shardOnMongos : vg.shardElsewhere);   // mongos 上迁移的参数根本不报，总是说一句
    if ((grp === 'replication' || grp === 'storage') && gs.mongos) notes.push(vg.mongosSkip);
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
    emit(out);
  }

  // ─── WiredTiger 的驱逐阈值和来源（mt.engine() 的 thresholds）。来源按顺序看，取第一个成立的：
  //   1. getParameter wiredTigerEngineRuntimeConfig 里有这一项：运行时 setParameter 设的（只保留最后一次的字符串，比启动时的晚）
  //   2. 启动时设的：getCmdLineOpts 的 storage.wiredTiger.engineConfig.configString（命令行和配置文件合并后的），
  //      dirty 还有 6.0 起的 wiredTigerEvictionDirtyMaxGB（非 0 时 mongod 把它写成 eviction_dirty_trigger）；两处都有、值不同时不知道哪个生效，都列出来
  //   3. 这些都读到了、都没设，版本是核对过源码的（3.6～8.0 的正式版本）：VERSION_DEFAULT，95 / 20，updates 是 dirty 的一半（4.4 起）
  //   4. 有读不到的，或版本没核对过：TOOL_THRESHOLD，数值同样用 95 / 20 / 10，不说是 WiredTiger 的实际阈值
  // 配置值：大于 100 是字节数（可带 b/k/m/g/t/p 后缀，1024 进位），换算成占缓存上限的百分比；updates 设成 0 或没设时是 dirty 的一半。
  // 测试注入：_cmdline（getCmdLineOpts 的 parsed）、_params（getParameter 的结果）
  function engThresholds(a, o, ver, cacheMax, hasUpd) {
    var m = M(), tt = m.thr, vp = String(ver || '').split('.').map(Number);
    var co = isDoc(o._cmdline) ? { ok: 1, parsed: o._cmdline } : attempt(rawCmd, a, { getCmdLineOpts: 1 });
    var startStr = co && co.ok ? String(pathGet(co.parsed || {}, 'storage.wiredTiger.engineConfig.configString') || '') : null;
    var v6 = vp[0] >= 6, q = { getParameter: 1, wiredTigerEngineRuntimeConfig: 1 };
    if (v6) q.wiredTigerEvictionDirtyMaxGB = 1;
    var gp = isDoc(o._params) ? o._params : attempt(rawCmd, a, q);
    var rtStr = gp && gp.ok ? String(gp.wiredTigerEngineRuntimeConfig || '') : null;
    var maxGB = !v6 ? 0 : gp && gp.ok && gp.wiredTigerEvictionDirtyMaxGB != null ? toNum(gp.wiredTigerEvictionDirtyMaxGB) : null;
    var verified = [[3, 6], [4, 0], [4, 2], [4, 4], [5, 0], [6, 0], [7, 0], [8, 0]].some(function (x) { return vp[0] === x[0] && vp[1] === x[1]; });
    var why = startStr === null ? tt.noRead('getCmdLineOpts') : rtStr === null || maxGB === null ? tt.noRead('getParameter') : !verified ? tt.noVer(ver) : null;
    // 配置字符串里的一项 → 占缓存上限的百分比；没有这一项 undefined，认不出来 NaN
    var pick = function (str, key) {
      if (!str) return undefined;
      var re = new RegExp('(?:^|[,(\\s])' + key + '\\s*=\\s*([^,)\\s]+)', 'g'), mm, v;
      while ((mm = re.exec(str))) v = mm[1];   // 同一项出现多次时取最后一个
      if (v === undefined) return undefined;
      var nm = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(v);
      if (!nm) return NaN;
      var n = Number(nm[1]), MUL = { b: 1, k: 1024, m: 1048576, g: 1073741824, t: 1099511627776, p: 1125899906842624 };
      for (var i = 0; i < nm[2].length; i++) { var u = MUL[nm[2].charAt(i).toLowerCase()]; if (!u) return NaN; n *= u; }
      return n > 100 ? (cacheMax > 0 ? n * 100 / cacheMax : NaN) : n;
    };
    var one = function (key, dflt, extra) {
      var r = pick(rtStr, key);
      if (r !== undefined) return { kind: 'CONFIGURED', vals: [r], label: 'CONFIGURED' + tt.fromRuntime };
      var st = pick(startStr, key), list = [];
      if (st !== undefined) list.push({ v: st, from: tt.fromStart });
      if (extra && extra.v !== undefined) list.push(extra);
      if (list.length === 1) return { kind: 'CONFIGURED', vals: [list[0].v], label: 'CONFIGURED' + list[0].from };
      if (list.length > 1) {
        if (list[0].v === list[1].v) return { kind: 'CONFIGURED', vals: [list[0].v], label: 'CONFIGURED' + tt.fromBoth };
        return { kind: 'CONFIGURED', vals: list.map(function (x) { return x.v; }), label: 'CONFIGURED' + tt.conflict(list.map(function (x) { return Math.round(x.v * 10) / 10 + '%' + x.from; })) };
      }
      return why ? { kind: 'TOOL_THRESHOLD', vals: [dflt], label: 'TOOL_THRESHOLD' } : { kind: 'VERSION_DEFAULT', vals: [dflt], label: 'VERSION_DEFAULT' };
    };
    var dirtyGB = maxGB > 0 ? { v: cacheMax > 0 ? maxGB * 1073741824 * 100 / cacheMax : NaN, from: tt.fromMaxGB } : undefined;
    var res = { used: one('eviction_trigger', 95), dirty: one('eviction_dirty_trigger', 20, dirtyGB), runtime: !!rtStr, why: why };
    if (hasUpd) {
      var up = one('eviction_updates_trigger', 0);
      if (up.kind === 'CONFIGURED' && up.vals.length === 1 && up.vals[0] > 0) res.updates = up;
      else {   // 没设（或设成 0）：dirty 的一半，来源跟着 dirty；WiredTiger 还会把它压到不超过 eviction_trigger
        var half = res.dirty.vals.map(function (x) { return Math.min(x / 2, res.used.vals[0]); });
        res.updates = { kind: res.dirty.kind, vals: half, label: half.length === 1 ? res.dirty.label + tt.half : tt.halfOf(res.dirty.label) };
      }
    }
    // 认不出来的配置值（NaN）：这一项当工具阈值
    ['used', 'dirty', 'updates'].forEach(function (k) {
      var t = res[k];
      if (t && t.vals.some(function (x) { return isNaN(x); })) { res[k] = { kind: 'TOOL_THRESHOLD', vals: [k === 'used' ? 95 : k === 'dirty' ? 20 : 10], label: 'TOOL_THRESHOLD' + tt.unparsed }; res.why = res.why || tt.badVal; }
    });
    return res;
  }
  function engine(opts) {
    var o = dbaOpts(opts), out = [], m = M(), a = admin();
    var iv = sampleIv(o);
    notMongos('mt.engine()');
    cmdLine(o, 'db.serverStatus().wiredTiger' + (iv > 0 ? m.engSampled(iv) : ''), out);
    var smp = ssSample(a, o, out, function (s1) { if (!s1.wiredTiger) fail(m.engNoWt(s1.storageEngine && s1.storageEngine.name || (s1.process || 'mongos'))); });
    var s = smp.cur, s2 = smp.s2, w = s.wiredTiger, w1 = smp.s1.wiredTiger, sfx = smp.sfx;
    // 累计计数：采样时是每秒的量，否则是启动以来的总数；没有这一项返回 null
    var per = function (sec, key) { var r = smp.rate((w[sec] || {})[key], (w1[sec] || {})[key]); return r == null ? null : Math.max(0, r); };
    var c = w.cache || {}, max = toNum(c['maximum bytes configured']), used = toNum(c['bytes currently in the cache']);
    var dirty = toNum(c['tracked dirty bytes in the cache']), upd = c['bytes allocated for updates'] != null ? toNum(c['bytes allocated for updates']) : null;
    var withPct = function (n) { return sizeText(n) + ' (' + pctText(n, max) + ')'; };
    var doc = { cache: { max: sizeText(max), used: withPct(used), dirty: withPct(dirty) } };
    if (upd !== null) doc.cache.updates = withPct(upd);
    doc.cache['read' + sfx] = sizeText(per('cache', 'bytes read into cache'));
    doc.cache['written' + sfx] = sizeText(per('cache', 'bytes written from cache'));
    doc.cache['evicted' + sfx] = (per('cache', 'unmodified pages evicted') || 0) + (per('cache', 'modified pages evicted') || 0);
    // 应用线程驱逐的页面：8.0 后来的版本拆成了尝试次数和失败次数，相减就是驱逐成功的
    var appEv = per('cache', 'pages evicted by application threads');
    if (appEv === null && c['page evict attempts by application threads'] != null) {
      appEv = Math.max(0, Math.round((per('cache', 'page evict attempts by application threads') - (per('cache', 'page evict failures by application threads') || 0)) * 10) / 10);
    }
    doc.cache['appEvicted' + sfx] = appEv;
    doc.cache.aggressive = toNum(c['eviction currently operating in aggressive mode']) > 0;
    // 检查点：8.0 起在 wiredTiger.checkpoint，之前在 transaction 里（键名前面多了 transaction checkpoint）
    var cp = w.checkpoint, tx = w.transaction || {};
    var cpv = function (k) { return cp ? cp[k] : tx['transaction checkpoint ' + k]; };
    var cnt = cp ? toNum(cp['total succeed number of checkpoints']) : toNum(tx['transaction checkpoints']);
    var last = toNum(cpv('most recent time (msecs)')), total = toNum(cpv('total time (msecs)'));
    doc.checkpoint = { count: cnt, running: cp ? undefined : toNum(tx['transaction checkpoint currently running']) > 0,
      lastMs: last, maxMs: toNum(cpv('max time (msecs)')), avgMs: cnt > 0 ? Math.round(total / cnt) : null };
    if (c['history store table on-disk size'] != null) doc.historyStore = { disk: sizeText(c['history store table on-disk size']) };
    // 读写票据：8.0 起在 queues.execution；7.0 起票据个数会自动调整
    var tk = (s.queues && s.queues.execution) || w.concurrentTransactions;
    if (isDoc(tk) && isDoc(tk.read) && isDoc(tk.write)) {
      doc.tickets = { read: toNum(tk.read.out) + ' / ' + toNum(tk.read.totalTickets), write: toNum(tk.write.out) + ' / ' + toNum(tk.write.totalTickets) };
    }
    doc.journal = {}; doc.journal['syncs' + sfx] = per('log', 'log sync operations'); doc.journal['written' + sfx] = sizeText(per('log', 'log bytes written'));
    doc.disk = {}; doc.disk['read' + sfx] = sizeText(per('block-manager', 'bytes read')); doc.disk['written' + sfx] = sizeText(per('block-manager', 'bytes written'));
    doc.handles = { data: toNum((w['data-handle'] || {})['connection data handles currently active']), files: toNum((w.connection || {})['files currently open']) };
    var th = engThresholds(a, o, s.version, max, upd !== null), tt = m.thr;
    var thText = function (t) { return t.vals.length === 1 ? Math.round(t.vals[0] * 10) / 10 + '% ' + t.label : t.label; };
    doc.thresholds = { used: thText(th.used), dirty: thText(th.dirty) };
    if (th.updates) doc.thresholds.updates = thText(th.updates);
    doc.thresholds.checkpoint = '60s TOOL_THRESHOLD';
    var f = flatten(prune(doc), o, null), keys = f.keys();
    kvLines(f, selectCols(keys, o.cols, o.exclude), o, out);
    // 到了驱逐触发线（阈值和来源见 thresholds；来源冲突时按其中最低的提示，不说哪个生效）、应用线程在帮忙驱逐、检查点比间隔还长：各提示一行
    var notes = [], low = function (t) { return Math.min.apply(null, t.vals); }, at = function (t) { return tt.at(thText(t)); };
    if (max > 0 && used / max * 100 >= low(th.used)) notes.push(m.engUsed(pctText(used, max)) + at(th.used));
    if (max > 0 && dirty / max * 100 >= low(th.dirty)) notes.push(m.engDirty(pctText(dirty, max)) + at(th.dirty));
    if (max > 0 && th.updates && upd / max * 100 >= low(th.updates)) notes.push(m.engUpdates(pctText(upd, max)) + at(th.updates));
    if (s2 && appEv > 0) notes.push(m.engAppEvict(appEv));
    if (last >= 60000) notes.push(m.engCkpt(durText(last / 1000)) + tt.at('60s TOOL_THRESHOLD'));
    var srcs = [th.used, th.dirty, th.updates].filter(Boolean).map(function (t) { return t.kind; });
    if (srcs.indexOf('CONFIGURED') >= 0) notes.push(tt.configured + (th.runtime ? tt.runtime : ''));
    if (srcs.indexOf('VERSION_DEFAULT') >= 0) notes.push(tt.versionDefault);
    if (srcs.indexOf('TOOL_THRESHOLD') >= 0) notes.push(tt.tool(th.why));
    for (var i = 0; i < notes.length; i++) out.push(m.exNotes([notes[i]]));
    emit(out);
  }

  // ─── 等待：各种等待放在一张表里看全貌，像 performance_schema 的 wait 汇总。serverStatus 间隔采样两次（ssSample）：锁（locks.*）、
  // 读写票据（7.0 起有排队的计数，8.0 起在 queues.execution）、flow control（4.2 起）、写冲突、应用线程帮忙驱逐 / 等缓存、应用线程读写盘、
  // WiredTiger 内部的锁；再取一次 $currentOp 看这一刻有几个在等。各行口径不同、可能重叠（等锁时也可能在等票据），不相加、不归因。
  // waitMs/s 是这段时间所有线程等待时间的合计 ÷ 秒数：1000 约等于一直有 1 个线程在等。{interval: 0} 是启动以来的累计值
  var WT_LOCKS = ['schema', 'checkpoint', 'dhandle', 'metadata', 'table', 'txn global'];
  function waits(opts) {
    var o = dbaOpts(opts, ['waits', 'waits/s', 'waitMs', 'waitMs/s', 'avgMs']), out = [], m = M(), w = m.wt, a = admin();
    var iv = sampleIv(o), inj = Array.isArray(o._samples);
    if (!inj) notMongos('mt.waits()');
    // $currentOp 只取用得到的：在等锁、在等 flow control 的（包括内部线程），和客户端连接上在干活的（不算 $currentOp 自己和驱动心跳）
    var wq = opQ(o, { match: [{ $or: [{ waitingForLock: true }, { waitingForFlowControl: true },
      { $and: [{ $or: [{ client: { $exists: true } }, { client_s: { $exists: true } }] }, { 'command.currentOp': { $exists: false } }, { 'command.pipeline.0.$currentOp': { $exists: false } }, HB_NOR] }] }] });
    cmdLine(o, 'db.serverStatus(): locks, wiredTiger, queues, flowControl, metrics.operation; ' + curText(false, wq, o) + (iv > 0 ? m.engSampled(iv) : ''), out);
    var smp = ssSample(a, o, out), s1 = smp.s1, s2 = smp.s2, cur = smp.cur, dt = smp.dt, sfx = smp.sfx;
    // 键名里可能有点（WiredTiger 的统计项），路径用 | 分开
    var get = function (doc, path) { for (var ks = path.split('|'), i = 0; i < ks.length; i++) doc = doc == null ? null : doc[ks[i]]; return doc; };
    // 累计计数：采样时是两次之差（变小了当 0），否则是累计值；没有这一项返回 null
    var delta = function (path) {
      var v2 = get(cur, path);
      if (v2 == null || isDoc(v2) && !bsonType(v2)) return null;
      return s2 ? Math.max(0, toNum(v2) - (toNum(get(s1, path)) || 0)) : toNum(v2);
    };
    var sum = function (paths) { var t = null; for (var i = 0; i < paths.length; i++) { var x = delta(paths[i]); if (x != null) t = (t || 0) + x; } return t; };
    var rows = [];
    // n 次、us 微秒（没有的 null）；always 的行是 0 也列出来，其余的有等待才列（{all: true} 都列）
    var add = function (kind, item, n, us, now, always) {
      if (n == null && us == null && !now) return;
      if (!always && !o.all && !(n > 0) && !(us > 0)) return;
      var r = { kind: kind, item: item };
      if (n != null) r['waits' + sfx] = s2 ? Math.round(n / dt * 10) / 10 : n;
      if (us != null) r['waitMs' + sfx] = s2 ? Math.round(us / 1000 / dt * 10) / 10 : Math.round(us / 1000);
      if (n > 0 && us != null) { var av = us / n / 1000; r.avgMs = av < 1 ? Math.round(av * 100) / 100 : Math.round(av * 10) / 10; }   // 不到 1 毫秒的保留两位
      if (now) r.now = now;
      rows.push(r);
    };
    // 1. 锁：每种资源的各个模式（r / w / R / W）加起来；Global、Database、Collection 总是列出
    var lk = isDoc(cur.locks) ? cur.locks : {};
    var MAIN = ['Global', 'Database', 'Collection'];
    MAIN.concat(Object.keys(lk).filter(function (x) { return MAIN.indexOf(x) < 0; })).forEach(function (res) {
      var paths = function (k) { var x = get(cur, 'locks|' + res + '|' + k); return isDoc(x) ? Object.keys(x).map(function (md) { return 'locks|' + res + '|' + k + '|' + md; }) : []; };
      // 4.4 起没等过的资源没有等待计数，3.6 上没用过的资源整个不出现：这三种当 0
      var main = MAIN.indexOf(res) >= 0, n = sum(paths('acquireWaitCount')), us = sum(paths('timeAcquiringMicros'));
      add('lock', res, main ? n || 0 : n, main ? us || 0 : us, null, main);
    });
    // 2. 读写票据：现在用了几个 / 一共几个；7.0 起有排队的次数和时间，8.0 起分成 normalPriority 和 exempt 两组
    var tk8 = cur.queues && isDoc(cur.queues.execution) ? cur.queues.execution : null, tk = tk8 || (cur.wiredTiger || {}).concurrentTransactions;
    var tkBase = tk8 ? 'queues|execution|' : 'wiredTiger|concurrentTransactions|', oldTk = false, tkOut = [];
    ['read', 'write'].forEach(function (rw) {
      var t = isDoc(tk) ? tk[rw] : null;
      if (!isDoc(t)) return;
      var subs = tk8 ? ['normalPriority', 'exempt'].filter(function (k) { return isDoc(t[k]); }).map(function (k) { return '|' + k; }) : [''];
      var has = tk8 ? subs.length > 0 : t.addedToQueue != null, base = tkBase + rw;
      var each = function (k) { return subs.map(function (s0) { return base + s0 + '|' + k; }); };
      var ql = 0;
      if (has) for (var q = each('queueLength'), i = 0; i < q.length; i++) ql += toNum(get(cur, q[i])) || 0;
      if (!has) oldTk = true;
      if (toNum(t.totalTickets) > 0 && !(toNum(t.available) > 0)) tkOut.push(rw);
      // 排队的时间在排完队时一次记上，所以次数用排完队的 removedFromQueue（没有时用开始排队的 addedToQueue），avgMs 是这段时间排完队的平均时长
      var tkN = each('removedFromQueue').some(function (p0) { return get(cur, p0) != null; }) ? 'removedFromQueue' : 'addedToQueue';
      add('ticket', rw, has ? sum(each(tkN)) : null, has ? sum(each('totalTimeQueuedMicros')) : null,
        toNum(t.out) + ' / ' + toNum(t.totalTickets) + (ql ? ', queue ' + ql : ''), true);
    });
    // 3. flow control（4.2 起，副本集）：只有等待的时间，没有次数
    var fc = isDoc(cur.flowControl) ? cur.flowControl : null;
    if (fc) add('flowControl', 'acquire', null, delta('flowControl|timeAcquiringMicros'), fc.isLagged ? 'isLagged, ' + toNum(fc.targetRateLimit) + '/s' : null, true);
    // 4. 写冲突（重试，不是等待时间）；temporarilyUnavailable 是缓存压力下的重试（6.0 起）
    add('writeConflict', 'writeConflicts', delta('metrics|operation|writeConflicts'), null, null, true);
    add('writeConflict', 'temporarilyUnavailable', delta('metrics|operation|temporarilyUnavailableErrors'), null, null, false);
    // 5. 缓存和磁盘（WiredTiger）：应用线程帮忙驱逐、等缓存、自己读写盘；8.0 起驱逐的时间挪到了 cache 里，驱逐的页数拆成尝试 - 失败
    var wc = 'wiredTiger|cache|', ty = 'wiredTiger|thread-yield|', c = cur.wiredTiger && isDoc(cur.wiredTiger.cache) ? cur.wiredTiger.cache : null, cacheTmo = 0;
    if (c) {
      var evN = delta(wc + 'pages evicted by application threads');
      if (evN == null && c['page evict attempts by application threads'] != null) evN = Math.max(0, delta(wc + 'page evict attempts by application threads') - (delta(wc + 'page evict failures by application threads') || 0));
      var evUs = delta(wc + 'application thread time evicting (usecs)');
      add('cache', 'appEvict', evN, evUs != null ? evUs : delta(ty + 'application thread time evicting (usecs)'), null, true);
      add('cache', 'waitForCache', delta(ty + 'application thread operations waiting for cache'), delta(ty + 'application thread time waiting for cache (usecs)'), null, true);
      cacheTmo = delta(wc + 'operations timed out waiting for space in cache') || 0;
      add('cache', 'timedOutForCache', cacheTmo, null, null, false);
      add('disk', 'appRead', delta(wc + 'application threads page read from disk to cache count'), delta(wc + 'application threads page read from disk to cache time (usecs)'), null, true);
      add('disk', 'appWrite', delta(wc + 'application threads page write from cache to disk count'), delta(wc + 'application threads page write from cache to disk time (usecs)'), null, true);
      // WiredTiger 内部的锁：只有应用线程等了多久；有等待才列
      for (var j = 0; j < WT_LOCKS.length; j++) {
        var k = WT_LOCKS[j], l = 'wiredTiger|lock|' + k + ' lock application thread ', us = delta(l + 'wait time (usecs)');
        if (us == null) us = delta(l + 'time waiting (usecs)');
        if (us == null) us = delta(l + 'time waiting for the table lock (usecs)');
        add('wtLock', k, null, us, null, false);
      }
    }
    // 表头：这一刻（$currentOp）有几个在执行、在等锁、在等 flow control；全局锁的排队；缓存用了多少
    var wcur = Array.isArray(o._ops) ? { inprog: o._ops, partial: o._partial || null } : inj ? null : safe(function () { return curOps(a, false, o, wq); }) || {};
    var head = {}, ops = wcur && wcur.inprog;
    if (Array.isArray(ops)) {
      // activeOps 只数客户端连接上的（不算复制等内部线程，也不算驱动心跳的长轮询）；在等的包括内部线程
      var act = ops.filter(function (x) { return !isSelfOp(x.command || {}); });
      head.activeOps = act.filter(function (x) { return !!(x.client || x.client_s) && !isHeartbeat(x.command); }).length;
      head.waitingForLock = act.filter(function (x) { return x.waitingForLock === true; }).length;
      if (fc) head.waitingForFlowControl = act.filter(function (x) { return x.waitingForFlowControl === true; }).length;
    }
    var gq = (cur.globalLock || {}).currentQueue;
    if (isDoc(gq)) head.lockQueue = 'readers ' + (toNum(gq.readers) || 0) + ', writers ' + (toNum(gq.writers) || 0);
    var max = c ? toNum(c['maximum bytes configured']) : 0, used = c ? toNum(c['bytes currently in the cache']) : 0, dirty = c ? toNum(c['tracked dirty bytes in the cache']) : 0;
    if (max > 0) { head.cacheUsed = pctText(used, max); head.cacheDirty = pctText(dirty, max); }
    if (wcur && wcur.partial) for (var wk = ['activeOps', 'waitingForLock', 'waitingForFlowControl'], wi = 0; wi < wk.length; wi++) if (head[wk[wi]] != null) head[wk[wi]] = '≥ ' + head[wk[wi]];   // 截断了：只是下限
    if (Object.keys(head).length) { headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out); out.push(''); }
    var cols = ['kind', 'item', 'waits' + sfx, 'waitMs' + sfx, 'avgMs', 'now'];
    rowsOut(rows, Object.assign({}, o, { limit: 0, missingText: o.missingText == null ? '' : o.missingText, cols: o.cols || cols }), out);
    var notes = [s2 ? w.rate : w.totals];
    if (wcur && wcur.partial) notes.push(opPart(wcur.partial));
    if (s2 && rows.some(function (r) { return r.avgMs != null; })) notes.push(w.avg);
    notes.push(w.overlap);
    if (oldTk) notes.push(w.oldTickets);
    for (var t0 = 0; t0 < tkOut.length; t0++) notes.push(w.ticketsOut(tkOut[t0]));
    if (fc && fc.isLagged) notes.push(w.lagged);
    if (max > 0 && used / max >= 0.95) notes.push(w.cacheFull(pctText(used, max)));
    if (max > 0 && dirty / max >= 0.2) notes.push(w.cacheDirty(pctText(dirty, max)));
    if (cacheTmo > 0) notes.push(w.cacheTimeout);
    notes.push(w.more);
    for (var n0 = 0; n0 < notes.length; n0++) out.push(m.exNotes([notes[n0]]));
    emit(out);
  }

  // ─── 查询效率：serverStatus().metrics 里扫描、返回、排序、写冲突这些计数，像 SHOW STATUS LIKE 'Handler_read%'。
  // 默认间隔 1 秒采样两次按每秒算；interval: 0 是启动以来的累计值。全表扫描 4.4 起有，排序落盘、计划缓存 7.0 起有
  function qstats(opts) {
    var o = dbaOpts(opts), out = [], m = M(), a = admin();
    var iv = sampleIv(o);
    notMongos('mt.qstats()');
    cmdLine(o, 'db.serverStatus().metrics' + (iv > 0 ? m.engSampled(iv) : ''), out);
    var smp = ssSample(a, o, out, function (s1) { if (!s1.metrics || !s1.metrics.queryExecutor) fail(m.qsNoMetrics); });
    var s2 = smp.s2, x2 = smp.cur.metrics, sfx = smp.sfx;
    // 按路径取计数：采样时是每秒的量（保留一位小数），否则是累计值；没有这一项返回 null
    var per = function (path) { return smp.at('metrics.' + path); };
    var keys = per('queryExecutor.scanned'), docs = per('queryExecutor.scannedObjects'), ret = per('document.returned');
    // 每返回 1 条扫了几条：小于 10 保留两位小数（0.02 不能显示成 0），否则一位
    var ratio = function (n) { if (!(ret > 0) || n === null) return null; var r = n / ret, k = r < 10 ? 100 : 10; return Math.round(r * k) / k; };
    var doc = { read: {}, scans: {}, write: {}, planCache: {}, cursors: {}, killed: {} };
    doc.read['keysExamined' + sfx] = keys; doc.read['docsExamined' + sfx] = docs; doc.read['returned' + sfx] = ret;
    doc.read.keysPerReturned = ratio(keys); doc.read.docsPerReturned = ratio(docs);
    var cs = per('queryExecutor.collectionScans.nonTailable'), spill = per('query.sort.spillToDisk');
    doc.scans['collScans' + sfx] = per('queryExecutor.collectionScans.total'); doc.scans['collScansNonTailable' + sfx] = cs;
    doc.scans['inMemorySorts' + sfx] = per('operation.scanAndOrder'); doc.scans['sortSpills' + sfx] = spill;
    doc.write['inserted' + sfx] = per('document.inserted'); doc.write['updated' + sfx] = per('document.updated');
    doc.write['deleted' + sfx] = per('document.deleted'); doc.write['conflicts' + sfx] = per('operation.writeConflicts');
    doc.planCache['hits' + sfx] = per('query.planCache.classic.hits'); doc.planCache['misses' + sfx] = per('query.planCache.classic.misses');
    var cur = (x2.cursor || {}).open || {};
    doc.cursors = { open: toNum(cur.total), noTimeout: toNum(cur.noTimeout), pinned: toNum(cur.pinned) };
    doc.cursors['timedOut' + sfx] = per('cursor.timedOut');
    doc.killed['maxTimeMS' + sfx] = per('operation.killedDueToMaxTimeMSExpired');
    var f = flatten(prune(doc), o, null), fk = f.keys();
    kvLines(f, selectCols(fk, o.cols, o.exclude), o, out);
    // 采样期间：每返回 1 条扫了 100 条以上（且每秒扫了 1000 条以上）、有全表扫描、有排序落盘，各提示一行
    var notes = [];
    if (s2 && docs >= 1000 && ratio(docs) >= 100) notes.push(m.qsDocsRatio(ratio(docs)));
    if (s2 && cs > 0) notes.push(m.qsCollScan(cs));
    if (s2 && spill > 0) notes.push(m.qsSpill(spill));
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
    emit(out);
  }

  // ─── 命令分布（MongoDB Command Breakdown）：serverStatus().metrics.commands 里每种命令的次数和失败数，间隔采样两次算每秒的量。
  // 分类只说明命令是干什么的（读、写、心跳……），不代表是哪个业务发来的，也不是精确的读写属性（比如 aggregate 里可能有 $out）。
  // metrics.commands 和 opcounters.command 统计口径不同（opcounters 的 query / insert / getmore 等单独计，command 里也不全是这些命令），
  // 两边对不上是正常的，不做对账。3.6、4.4 只列出启动以来用过的命令，5.0 起列出全部；<UNKNOWN> 是不认识的命令名，只有一个数
  var CMD_CAT = (function () {
    var cat = {
      READ: 'find count distinct geoNear geoSearch group filemd5',
      WRITE: 'insert update delete findAndModify bulkWrite getLastError getPrevError resetError',
      AGGREGATION: 'aggregate mapReduce mapreduce.shardedfinish',
      CURSOR: 'getMore killCursors releaseMemory',
      HEARTBEAT: 'hello isMaster replSetHeartbeat',
      MONITOR: 'serverStatus replSetGetStatus dbStats collStats dataSize top currentOp lockInfo connPoolStats shardConnPoolStats getDiagnosticData hostInfo getFreeMonitoringStatus netstat',
      REPLICATION: 'replSetGetConfig replSetUpdatePosition replSetInitiate replSetReconfig replSetStepDown replSetStepUp replSetFreeze replSetMaintenance replSetSyncFrom replSetRequestVotes replSetFresh replSetElect replSetResizeOplog replSetAbortPrimaryCatchUp replSetGetRBID replSetTest appendOplogNote applyOps handshake',
      TRANSACTION: 'commitTransaction abortTransaction prepareTransaction coordinateCommitTransaction',
      SESSION: 'startSession endSessions refreshSessions refreshSessionsInternal killSessions killAllSessions killAllSessionsByPattern refreshLogicalSessionCacheNow',
      DDL: 'create drop dropDatabase createIndexes dropIndexes deleteIndexes renameCollection collMod convertToCapped cloneCollectionAsCapped reIndex emptycapped setIndexCommitQuorum commitIndexBuild abortIndexBuild voteCommitIndexBuild voteAbortIndexBuild internalRenameIfOptionsAndIndexesMatch createSearchIndexes dropSearchIndex updateSearchIndex',
      SHARDING: 'enableSharding shardCollection addShard removeShard moveChunk splitChunk autoSplitVector mergeChunks moveRange movePrimary refineCollectionShardKey reshardCollection configureCollectionBalancing analyzeShardKey checkShardingIndex cleanupOrphaned addShardToZone removeShardFromZone updateZoneKeyRange balancerStart balancerStop balancerStatus balancerCollectionStatus listShards getShardVersion setShardVersion getDatabaseVersion shardingState flushRouterConfig getShardMap isdbgrid split splitVector mergeAllChunksOnShard clearJumboFlag checkMetadataConsistency setAllowMigrations abortReshardCollection cleanupReshardCollection commitReshardCollection moveCollection unshardCollection abortMoveCollection abortUnshardCollection untrackUnsplittableCollection transitionToShardedCluster transitionFromDedicatedConfigServer transitionToDedicatedConfigServer configureQueryAnalyzer abortShardSplit commitShardSplit forgetShardSplit',
      AUTH: 'saslStart saslContinue authenticate getnonce logout createUser updateUser dropUser dropAllUsersFromDatabase grantRolesToUser revokeRolesFromUser createRole updateRole dropRole dropAllRolesFromDatabase grantPrivilegesToRole revokePrivilegesFromRole grantRolesToRole revokeRolesFromRole usersInfo rolesInfo connectionStatus invalidateUserCache authSchemaUpgrade _getUserCacheGeneration _mergeAuthzCollections',
      METADATA: 'listDatabases listDatabasesForAllTenants listCollections listIndexes listCommands listSearchIndexes buildInfo features availableQueryOptions getDefaultRWConcern getChangeStreamState',
      DIAGNOSTIC: 'explain validate dbHash profile getLog sleep echo configureFailPoint waitForFailPoint logApplicationMessage validateDBMetadata dbCheck analyze startRecordingTraffic stopRecordingTraffic',
      ADMIN: 'shutdown fsync fsyncUnlock setParameter getParameter getCmdLineOpts logRotate killOp compact setFeatureCompatibilityVersion setDefaultRWConcern setFreeMonitoring clone copydb repairDatabase touch connPoolSync setClusterParameter getClusterParameter rotateCertificates rotateFTDC setUserWriteBlockMode clearLog dropConnections _killOperations autoCompact setProfilingFilterGlobally setQuerySettings removeQuerySettings setChangeStreamState compactStructuredEncryptionData cleanupStructuredEncryptionData',
      CONNECTIVITY: 'ping whatsmyuri _isSelf'
    };
    var map = {};
    for (var ks = Object.keys(cat), i = 0; i < ks.length; i++) {
      for (var ns = cat[ks[i]].split(' '), j = 0; j < ns.length; j++) map[ns[j].toLowerCase()] = ks[i];
    }
    return map;
  })();
  var CMD_CATS = ['READ', 'WRITE', 'AGGREGATION', 'CURSOR', 'HEARTBEAT', 'MONITOR', 'REPLICATION', 'TRANSACTION', 'SESSION', 'DDL',
    'SHARDING', 'AUTH', 'METADATA', 'DIAGNOSTIC', 'ADMIN', 'CONNECTIVITY', 'OTHER'];
  // 先按名字查（不分大小写：isMaster / ismaster），再看前缀：分片内部命令（_configsvr*、_shardsvr*、_recvChunk*、_flush*）、
  // replSet*、planCache*；都不是的（包括 <UNKNOWN> 和以后版本新加的命令）归 OTHER，不丢
  function cmdCat(name) {
    var c = CMD_CAT[String(name).toLowerCase()];
    if (c) return c;
    if (/^_(configsvr|shardsvr|addShard|recvChunk|flush|migrateClone|transferMods|getNextSessionMods|refreshQueryAnalyzer)/i.test(name)) return 'SHARDING';
    if (/^replSet/i.test(name)) return 'REPLICATION';
    if (/^planCache/i.test(name)) return 'DIAGNOSTIC';
    return 'OTHER';
  }
  function cmdStats(opts) {
    var o = dbaOpts(opts, ['ops', 'ops/s', 'failed', 'failed/s', 'failed%', 'rejected', 'rejected/s', 'share%', 'commands']), out = [], m = M(), a = admin();
    var iv = sampleIv(o), grp = o.groupBy == null ? '' : String(o.groupBy);
    if (grp && grp !== 'category') fail(m.csBadGroup(grp));
    var srt = o.sort == null || o.sort === '' ? 'ops' : String(o.sort);
    if (['ops', 'failed', 'failed%', 'name'].indexOf(srt) < 0) fail(m.csBadSort(srt));
    var cats = o.category == null ? null : (Array.isArray(o.category) ? o.category : [o.category]).map(function (c) { return String(c).toUpperCase(); });
    for (var c0 = 0; cats && c0 < cats.length; c0++) if (CMD_CATS.indexOf(cats[c0]) < 0) fail(m.csBadCat(cats[c0], CMD_CATS));
    var want = o.command == null ? null : Array.isArray(o.command) ? o.command.map(function (x) { return String(x).toLowerCase(); }) : o.command;
    var pick = function (name) {
      if (want == null) return true;
      if (isRegExp(want)) return want.test(name);
      return (Array.isArray(want) ? want : [String(want).toLowerCase()]).indexOf(name.toLowerCase()) >= 0;
    };
    cmdLine(o, 'db.serverStatus().metrics.commands' + (iv > 0 ? m.engSampled(iv) : ''), out);
    var smp = ssSample(a, o, out, function (s1) { if (!s1.metrics || !isDoc(s1.metrics.commands)) fail(m.csNoMetrics); });
    var x2 = smp.cur.metrics.commands, x1 = smp.s2 ? (smp.s1.metrics || {}).commands || {} : {}, sfx = smp.sfx;
    // 每种命令：total、failed（8.0 起还有 rejected）；<UNKNOWN> 只有一个数。update 下的 arrayFilters、pipeline 是用到这些写法的次数，不单列。
    // 3.6、4.4 第一次用到的命令第一次采样时还没有，前一次当 0。计数变小（没有重启却变小，不该发生）的命令不算，列出名字
    var num = function (v, k) { return v == null ? null : isDoc(v) && !bsonType(v) ? (v[k] == null ? null : v[k]) : k === 'total' ? v : null; };
    var rows = [], down = [], sum = 0, anyRej = false;
    for (var ns = Object.keys(x2), i = 0; i < ns.length; i++) {
      var n = ns[i], v2 = x2[n], v1 = x1[n];
      if (num(v2, 'total') == null) continue;
      var tot = smp.rate(num(v2, 'total'), num(v1, 'total') || 0), fl = num(v2, 'failed') == null ? null : smp.rate(num(v2, 'failed'), num(v1, 'failed') || 0);
      var rj = num(v2, 'rejected') == null ? null : smp.rate(num(v2, 'rejected'), num(v1, 'rejected') || 0);
      if (tot < 0 || fl < 0 || rj < 0) { down.push(n); continue; }
      sum += tot;
      if (!(tot > 0 || rj > 0) && !o.all) continue;
      if (rj > 0) anyRej = true;
      var cat = cmdCat(n);
      if (cats && cats.indexOf(cat) < 0 || !pick(n)) continue;
      rows.push({ command: n, category: cat, ops: tot, failed: fl, rejected: rj });
    }
    var pct = function (x, y) { return y > 0 && x != null ? Math.round(x / y * 1000) / 10 : null; };
    if (grp) {
      var by = {}, list = [];
      for (var r0 = 0; r0 < rows.length; r0++) {
        var r = rows[r0], g = by[r.category];
        if (!g) { g = by[r.category] = { category: r.category, commands: 0, ops: 0, failed: 0, rejected: 0, top: [] }; list.push(g); }
        g.commands++; g.ops += r.ops; g.failed += r.failed || 0; g.rejected += r.rejected || 0;
        if (r.ops > 0) g.top.push(r);
      }
      for (var g0 = 0; g0 < list.length; g0++) {
        list[g0].top.sort(function (p, q) { return q.ops - p.ops; });
        list[g0].top = list[g0].top.slice(0, 3).map(function (t) { return t.command; }).join(', ');
        list[g0].ops = Math.round(list[g0].ops * 10) / 10; list[g0].failed = Math.round(list[g0].failed * 10) / 10; list[g0].rejected = Math.round(list[g0].rejected * 10) / 10;
      }
      rows = list;
    }
    var key = srt === 'failed%' ? function (r) { return r.ops > 0 ? (r.failed || 0) / r.ops : 0; } : function (r) { return r[srt] || 0; };
    var byName = function (p, q) { var x = grp ? p.category : p.command, y = grp ? q.category : q.command; return x < y ? -1 : x > y ? 1 : 0; };
    rows.sort(srt === 'name' ? byName : function (p, q) { return key(q) - key(p) || q.ops - p.ops || byName(p, q); });
    var shown = rows.map(function (r) {
      var d = grp ? { category: r.category, commands: r.commands } : { command: r.command, category: r.category };
      // 没有的数（<UNKNOWN> 没有 failed，0 次时没有 failed%）不放，格子留空
      d['ops' + sfx] = r.ops;
      if (r.failed != null) d['failed' + sfx] = r.failed;
      if (pct(r.failed, r.ops) != null) d['failed%'] = pct(r.failed, r.ops);
      if (anyRej && r.rejected != null) d['rejected' + sfx] = r.rejected;
      d['share%'] = pct(r.ops, sum);
      if (grp) d.top = r.top;
      return d;
    });
    // 列的顺序固定（第一行缺 failed 时也不挪到后面）；给了 cols 时按 cols
    var cols = (grp ? ['category', 'commands'] : ['command', 'category']).concat(['ops' + sfx, 'failed' + sfx, 'failed%'], anyRej ? ['rejected' + sfx] : [], ['share%'], grp ? ['top'] : []);
    // 默认列 20 行（groupBy 时全部）；这一次给了 limit 就按它（0 = 全部），不跟 mt.config() 的 limit
    var lim = opts && typeof opts === 'object' && opts.limit != null ? o.limit : grp ? 0 : 20;
    if (shown.length) rowsOut(shown, Object.assign({}, o, { limit: lim, cols: o.cols || cols, missingText: o.missingText == null ? '' : o.missingText }), out);
    else out.push(m.csNone(!!smp.s2, !!(cats || want != null)));
    var notes = [];
    if (down.length) notes.push(m.csDown(down.length > 10 ? down.slice(0, 10).concat('…') : down));
    for (var k = 0; k < notes.length; k++) out.push(m.exNotes([notes[k]]));
    emit(out);
  }

  // ─── 查询形状和文档目标（mt.conflicts()，以后的 mt.hot()、mt.bigops() 共用）。
  // 形状：值换成 ?，保留字段名和操作符，不排序（顶层字段原样，数组和管道的顺序有含义）；ObjectId、日期等当作一个值；
  // 值数组（$in 等）写成 [?]，条件数组（$and / $or）逐项。不用 queryHash：3.6、4.0 没有，7.0 的 update 也没有
  function shapeOf(v, d) {
    d = d || 0;
    if (Array.isArray(v)) {
      var conds = v.length && d < 20;
      for (var i = 0; conds && i < v.length; i++) if (!isDoc(v[i]) || bsonType(v[i]) || !Object.keys(v[i]).length) conds = false;
      return conds ? v.map(function (x) { return shapeOf(x, d + 1); }) : ['?'];
    }
    if (isDoc(v) && !bsonType(v) && !isDate(v) && !isRegExp(v) && d < 20) {
      var out = {};
      for (var ks = Object.keys(v), j = 0; j < ks.length; j++) out[ks[j]] = shapeOf(v[ks[j]], d + 1);
      return out;
    }
    return '?';
  }
  // 操作类型。profiler、慢日志、$currentOp 里单条 update / delete 的 op 是 update / remove，命令是那一条语句（{q, u}）；
  // findAndModify、aggregate 等的 op 是 command（profiler 里 find 是 query、getMore 是 getmore），这时用命令名
  function opName(op, cmd) {
    if (op === 'update' || op === 'insert') return op;
    if (op === 'remove') return 'delete';
    var c = isDoc(cmd) ? cmd : {}, k = Object.keys(c).filter(function (x) { return x.charAt(0) !== '$'; })[0];
    return k === 'findandmodify' ? 'findAndModify' : k || String(op || '');
  }
  // 明确的文档目标：_id 的等值（_id: v、_id: {$eq: v}、$and 里的）；没有时 undefined。值保留类型，分组的键带上类型
  function idOf(f) {
    if (!isDoc(f)) return undefined;
    if ('_id' in f) {
      var v = f._id;
      if (!isDoc(v) || bsonType(v) || isDate(v)) return v;
      var ks = Object.keys(v), ops = ks.filter(function (k) { return k.charAt(0) === '$'; });
      if (!ops.length) return v;                                   // 子文档做 _id
      return ops.length === 1 && ks.length === 1 && ops[0] === '$eq' ? v.$eq : undefined;
    }
    for (var i = 0; Array.isArray(f.$and) && i < f.$and.length; i++) { var x = idOf(f.$and[i]); if (x !== undefined) return x; }
    return undefined;
  }
  function idKey(v) { return typeName(v) + ':' + valText(v, true, makeOpts({ color: false })); }
  // 命令里的条件：update / delete 的 q，find 的 filter，findAndModify 的 query，批量的第一条，aggregate 第一个 $match；
  // 截断了的（$truncated）返回 null
  function filterOf(c) {
    if (!isDoc(c) || c.$truncated != null) return null;
    if (isDoc(c.q)) return c.q;
    if (isDoc(c.filter)) return c.filter;
    if (isDoc(c.query)) return c.query;
    if (Array.isArray(c.updates) && isDoc(c.updates[0])) return c.updates[0].q || null;
    if (Array.isArray(c.deletes) && isDoc(c.deletes[0])) return c.deletes[0].q || null;
    if (Array.isArray(c.pipeline) && isDoc(c.pipeline[0]) && isDoc(c.pipeline[0].$match)) return c.pipeline[0].$match;
    return null;
  }
  // 各库 system.profile 最新的记录：按 $natural 倒着读、不带条件，读够就停（system.profile 上没有索引，带条件的话
  // 要一直读到凑够或读完整个集合）；条件在 shell 里过滤。全局最多 total 条，每个库最多 perDb 条
  var PROF_FIELDS = { ts: 1, ns: 1, op: 1, command: 1, writeConflicts: 1, ok: 1, errName: 1, errCode: 1, errMsg: 1, exception: 1, exceptionCode: 1, millis: 1, appName: 1, client: 1 };
  function profRecent(dbsList, o, perDb, total, fields) {
    var res = { docs: [], read: 0, dbs: [], errs: [] };
    for (var i = 0; i < dbsList.length && res.read < total; i++) {
      var d = dbsList[i], n = Math.min(perDb, total - res.read), docs;
      try { docs = capCur(d.getCollection('system.profile').find({}, fields || PROF_FIELDS).sort({ $natural: -1 }).limit(n), o).toArray(); } catch (e) {
        if (isAuthErr(e)) fail(M().unauthorized('find ' + d.getName() + '.system.profile'));
        res.errs.push(d.getName() + ': ' + (isTimeout(e) ? M().timedOut('find system.profile', maxT(o)) : errText(e)));
        continue;
      }
      if (!docs.length) continue;
      res.read += docs.length;
      res.dbs.push({ d: d, name: d.getName(), read: docs.length });
      res.docs = res.docs.concat(docs);
    }
    return res;
  }
  // 最近 minutes 分钟 profiler 或慢日志里的记录（mt.conflicts()、mt.bigops() 共用）。一次只用一个来源，不重复计数：
  // src 'auto' 时，要查的库开着 profiler、这段时间有记录就用 profiler，没有就用慢日志；'profile' / 'log' 指定。
  // profiler：各库 system.profile 按 $natural 倒着读（profRecent，有全局和每库的上限），只取 fields；时间在 shell 里过滤。
  // fromProf(p) / fromLog(line) 把一条记录变成调用方要的东西（要有 ns），不要的返回 null。
  // 返回 {recs, cover（来源、读了多少），notes（读到上限、出错的库），used（用的来源），prof（用 profiler 时第一个库的 profile: -1）}
  function recentRecs(a, ns, o, src, minutes, fields, fromProf, fromLog) {
    var m = M(), since = Date.now() - minutes * 60000, recs = [], cover = '', used = src, notes = [], prof = null;
    if (src !== 'log') {
      var dbsList = ns ? [curDb().getSiblingDB(ns.split('.')[0])] : userDbs({ d: null, opts: o });
      var maxE = o.maxEntries == null ? 10000 : toNum(o.maxEntries) || 10000, perDb = o.maxEntriesPerDb == null ? 2000 : toNum(o.maxEntriesPerDb) || 2000;
      var pr = profRecent(dbsList, o, perDb, maxE, fields), inWin = 0, oldest = null;
      for (var r = 0; r < pr.docs.length; r++) {
        var p = pr.docs[r];
        if (!isDate(p.ts) || p.ts.getTime() < since) continue;
        inWin++;
        if (!oldest || p.ts < oldest) oldest = p.ts;
        if (!nsMatch(p.ns, ns)) continue;
        var x = fromProf(p);
        if (x) recs.push(x);
      }
      if (src === 'auto' && !inWin) used = 'log';
      else {
        // 各库的 profiler 设置：4.4 之前先看有没有占着写锁的操作（同 mt.profile()）
        var g = profGuard(a, o), lv = pr.dbs.map(function (z) {
          var st = profRead(z.d, o, g);
          if (!st.skip && !prof) prof = st;
          return z.name + (st.skip ? '' : ' (level ' + st.was + ', slowms ' + st.slowms + (st.sampleRate != null && toNum(st.sampleRate) < 1 ? ', sampleRate ' + st.sampleRate : '') + (isDoc(st.filter) ? ', filter' : '') + ')');
        });
        cover = m.cfSrcProfile(lv.length ? lv : ['-'], pr.read, inWin, oldest ? dateText(oldest, o._tz) : '-');
        if (pr.read >= maxE || pr.dbs.some(function (z) { return z.read >= perDb; })) notes.push(m.cfCapped(maxE, perDb));
        for (var pe = 0; pe < pr.errs.length; pe++) notes.push(pr.errs[pe]);
      }
    }
    if (used === 'log') {
      var lines = runCmd(a, { getLog: 'global' }).log || [], first = null;
      for (var l = 0; l < lines.length; l++) {
        var t0 = logLine(lines[l]);
        if (t0 && isDate(t0.time) && (!first || t0.time < first)) first = t0.time;
        var lc = fromLog(lines[l]);
        if (!lc || !nsMatch(lc.ns, ns) || (isDate(lc.ts) && lc.ts.getTime() < since)) continue;
        recs.push(lc);
      }
      cover = m.cfSrcLog(lines.length, first ? dateText(first, o._tz) : '-') + (src === 'auto' ? m.cfNoProfile : '');
    }
    return { recs: recs, cover: cover, notes: notes, used: used, prof: prof };
  }
  // 慢日志里的一行 → {ts, ns, command, wc, err, app}；没有写冲突的返回 null。JSON（4.4 起）和文本（之前）两种
  function logConflict(line) {
    if (String(line).indexOf('writeConflicts') < 0) return null;
    var e = attempt(logEntry, String(line), M());
    if (!e || !isDoc(e.stats) || !(toNum(e.stats.writeConflicts) > 0)) return null;
    return { ts: e.stats.time, ns: e.ns, op: opName(e.op, e.command), command: e.command, wc: toNum(e.stats.writeConflicts), err: logErr(line), app: e.stats.appName };
  }
  // 慢日志一行里的错误名（errName，没有时 code N）；没有失败的返回 null
  function logErr(line) {
    var j = String(line).charAt(0) === '{' ? attempt(JSON.parse, String(line)) : null;
    if (j && isDoc(j.attr)) return j.attr.errName || j.attr.ok === 0 ? j.attr.errName || (j.attr.errCode != null ? 'code ' + j.attr.errCode : 'error') : null;
    var m1 = /\berrName:(\w+)/.exec(line), m2 = /\bexceptionCode:(\d+)|\bcode:(\d+)/.exec(line);
    return m1 ? m1[1] : /\bexception: /.test(line) && m2 ? 'code ' + (m2[1] || m2[2]) : null;
  }
  // 写冲突：整台的速率（serverStatus 采样）、执行中冲突过的操作（$currentOp，4.2 起）、最近有冲突的操作（profiler 或慢日志，
  // 按集合和写法分组）和集中度。profiler 和慢日志一次只用一个，不重复计数；只说观察到的，超时等失败不归到冲突头上
  function conflicts(nsArg, opts) {
    if (nsArg && typeof nsArg === 'object' && !isDbHandle(nsArg)) { opts = nsArg; nsArg = null; }
    var o = dbaOpts(opts, ['opid', 'secs', 'writeConflicts', 'ops', 'conflicts', 'maxPerOp', 'failed']), out = [], m = M(), a = admin();
    notMongos('mt.conflicts()');
    var ns = nsArg ? String(isDbHandle(nsArg) ? nsArg.getName() : nsArg) : '';
    var iv = sampleIv(o);
    var minutes = o.minutes == null ? 10 : toNum(o.minutes) || 10, lim = o.limit > 0 ? o.limit : 20;
    var src = o.quick ? null : o.source === 'log' || o.source === 'profile' ? o.source : 'auto';
    var xq = opQ({ budgetMs: o.budgetMs }, { match: [{ writeConflicts: { $gt: 0 } }] });   // 这里的 maxEntries 是 profiler / 慢日志的条数，currentOp 用默认上限
    cmdLine(o, 'db.serverStatus().metrics.operation.writeConflicts' + (iv > 0 ? m.engSampled(iv) : '') + '; ' + curText(false, xq, o) +
      (src ? '; ' + (src === 'log' ? "getLog: 'global'" : 'each db: system.profile.find().sort({$natural: -1}).limit(...)') : ''), out);
    // 1. 整台
    var smp = ssSample(a, o, out), s2 = smp.s2, sfx = smp.sfx;
    var per = function (path) { return smp.at('metrics.' + path); };
    var head = {}, wc = per('operation.writeConflicts'), up = per('document.updated');
    head['conflicts' + sfx] = wc; head['updated' + sfx] = up; head['deleted' + sfx] = per('document.deleted');
    if (wc != null && up > 0) head['conflicts/updated'] = Math.round(wc / up * 100) / 100;
    for (var ek = ['temporarilyUnavailableErrors', 'transactionTooLargeForCacheErrors'], e0 = 0; e0 < ek.length; e0++) {
      var ev = per('operation.' + ek[e0]);
      if (ev != null) head[ek[e0] + sfx] = ev;
    }
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    var notes = [];
    if (head['conflicts/updated'] != null) notes.push(m.cfRatio);
    // 2. 执行中、冲突过的操作
    out.push('', paint(o, CYAN, '── ' + m.cfActive + ' ──'));
    var v42 = verAtLeast(smp.cur.version || srvVer(), 4, 2), xcur = attempt(curOps, a, false, o, xq) || {}, ops = xcur.inprog;
    if (!v42) out.push(m.cfActiveOld);
    else if (!Array.isArray(ops)) out.push(m.unauthorized('currentOp'));
    else {
      var act = [];
      for (var i = 0; i < ops.length; i++) {
        var op = ops[i], c = op.command || {};
        if (!(toNum(op.writeConflicts) > 0) || isSelfOp(c) || !nsMatch(op.ns, ns)) continue;
        var f = filterOf(c), id = idOf(f);
        act.push({ opid: op.opid, secs: toNum(op.secs_running) || 0, op: opName(op.op, c), ns: op.ns || '', shape: f ? valText(shapeOf(f), true, o) : '',
          _id: id === undefined ? '' : valText(id, true, o), writeConflicts: toNum(op.writeConflicts), client: op.client || op.client_s || '', app: op.appName || '' });
      }
      act.sort(function (p, q) { return q.writeConflicts - p.writeConflicts || q.secs - p.secs; });
      if (act.length) { dropBlank(act, ['_id', 'shape', 'app']); renderRows(act.slice(0, lim), o, out, false, act.length); } else if (!xcur.partial) out.push(m.cfNone0);
      if (xcur.partial) out.push(m.exNotes([opPart(xcur.partial)]));
    }
    // 3. 最近有冲突的操作（profiler 或慢日志）
    if (src) {
      out.push('', paint(o, CYAN, '── ' + m.cfRecent(minutes) + ' ──'));
      var rr = recentRecs(a, ns, o, src, minutes, null, function (p) {
        if (!(toNum(p.writeConflicts) > 0)) return null;
        var perr = slowError(p);
        return { ts: p.ts, ns: p.ns, op: opName(p.op, p.command), command: p.command, wc: toNum(p.writeConflicts), err: perr ? perr.split(':')[0] : null, app: p.appName };
      }, logConflict);
      var recs = rr.recs, cover = rr.cover;
      for (var rn = 0; rn < rr.notes.length; rn++) notes.push(rr.notes[rn]);
      // 按集合和写法分组
      var groups = {}, order = [], tot = 0, byNs = {}, byShape = {}, byId = {};
      for (var k = 0; k < recs.length; k++) {
        var x = recs[k], fx = filterOf(x.command), sh = fx ? valText(shapeOf(fx), true, o) : m.cfUnknownShape, idv = idOf(fx);
        var gk = x.ns + '\u0000' + x.op + '\u0000' + sh, gr = groups[gk];
        if (!gr) { gr = groups[gk] = { ns: x.ns || '', op: x.op || '', shape: sh, ops: 0, conflicts: 0, maxPerOp: 0, failed: 0, errs: {}, ids: {}, apps: {} }; order.push(gk); }
        gr.ops++; gr.conflicts += x.wc; gr.maxPerOp = Math.max(gr.maxPerOp, x.wc); tot += x.wc;
        if (x.err) { gr.failed++; gr.errs[x.err] = (gr.errs[x.err] || 0) + 1; }
        if (x.app) gr.apps[x.app] = true;
        if (idv !== undefined) {
          var ik = idKey(idv), it = gr.ids[ik] || (gr.ids[ik] = { text: valText(idv, true, o), n: 0 });
          it.n += x.wc;
          byId[ik] = byId[ik] || { text: it.text, n: 0 }; byId[ik].n += x.wc;
        }
        byNs[x.ns] = (byNs[x.ns] || 0) + x.wc; byShape[gk] = (byShape[gk] || 0) + x.wc;
      }
      var rows = order.map(function (gk2) {
        var gr2 = groups[gk2], ids = Object.keys(gr2.ids).map(function (z) { return gr2.ids[z]; }).sort(function (p, q) { return q.n - p.n; });
        return { ns: gr2.ns, op: gr2.op, shape: gr2.shape, ops: gr2.ops, conflicts: gr2.conflicts, maxPerOp: gr2.maxPerOp, failed: gr2.failed,
          errors: Object.keys(gr2.errs).map(function (z) { return z + ' ' + gr2.errs[z]; }).join(', '),
          topIds: ids.slice(0, 3).map(function (z) { return z.text + ' (' + z.n + ')'; }).join(', '), app: Object.keys(gr2.apps).join(', ') };
      }).sort(function (p, q) { return q.conflicts - p.conflicts || q.ops - p.ops; });
      if (rows.length) {
        dropBlank(rows, ['errors', 'topIds', 'app']);
        renderRows(rows.slice(0, lim), o, out, false, rows.length);
        // 集中度：冲突最多的集合、写法、_id 各占多少（只算记录下来的）
        var top = function (map) { var best = null; for (var ks2 = Object.keys(map), z2 = 0; z2 < ks2.length; z2++) if (!best || map[ks2[z2]] > map[best]) best = ks2[z2]; return best; };
        var tn = top(byNs), tsK = top(byShape), byIdN = {}, idTxt = {};
        for (var bk = Object.keys(byId), z3 = 0; z3 < bk.length; z3++) { byIdN[bk[z3]] = byId[bk[z3]].n; idTxt[bk[z3]] = byId[bk[z3]].text; }
        var ti = top(byIdN), pct = function (n) { return Math.round(n / tot * 100) + '%'; };
        out.push(m.cfConc(tn, pct(byNs[tn]), (groups[tsK].op ? groups[tsK].op + ' ' : '') + groups[tsK].shape, pct(byShape[tsK]), ti ? idTxt[ti] + ' ' + pct(byIdN[ti]) : null));
        if (rows.some(function (z4) { return z4.failed > 0; })) notes.push(m.cfFailed);
      } else out.push(m.cfNone(minutes));
      notes.unshift(cover);
      notes.push(m.cfSlowOnly);
    }
    for (var n2 = 0; n2 < notes.length; n2++) if (notes[n2]) out.push(m.exNotes([notes[n2]]));
    emit(out);
  }

  // ─── 热点（默认，轻量）：各集合的写入速率（top 采样两次，同 mt.top()），加上这一刻 $currentOp 里正在执行的写操作，分两种看：
  // 两个以上在改同一个文档的（ns + _id，写法不同也归一组），两个以上用同一种写法的（ns + 操作 + 写法）。
  // 只有条件里明确给了 _id 等值的才认为是改同一个文档，别的只进“同一种写法”；插入没有条件，不看。
  // mongos 上没有 top，只看执行中的写入，分组的键带上分片（不同分片上的 _id 不一定是同一个文档）
  // 执行中的一条操作 → {kind, ns, c}；不是 update / delete / findAndModify 的返回 null。
  // 单条 update / delete 是 op: 'update' / 'remove'，command 是 {q, u} / {q, limit}；findAndModify 是 op: 'command'，3.6 上 ns 是 库.$cmd
  function hotWrite(op) {
    var c = isDoc(op.command) ? op.command : {}, ns = String(op.ns || ''), kind = op.op === 'update' ? 'update' : op.op === 'remove' ? 'delete' : null, coll = null;
    if (!kind && op.op === 'command') {
      if (c.findAndModify != null || c.findandmodify != null) { kind = 'findAndModify'; coll = c.findAndModify != null ? c.findAndModify : c.findandmodify; }
      else if (c.update != null && Array.isArray(c.updates)) { kind = 'update'; coll = c.update; }
      else if (c['delete'] != null && Array.isArray(c.deletes)) { kind = 'delete'; coll = c['delete']; }
      else return null;
      if (/\.\$cmd$/.test(ns) && typeof coll === 'string') ns = ns.replace(/\$cmd$/, coll);
    }
    return kind ? { kind: kind, ns: ns, c: c } : null;
  }
  // ─── mt.hot({history: true})：最近 seconds 秒的 oplog 里被写得最多的文档。服务端条件只有时间（带上 ns 的话目标集合占得少时
  // 也要把整个时间窗口读完），读到 maxEntries 条就停，ns 和操作在 shell 里过滤。统计的是文档级的写入：一条 updateMany 改了几条，
  // oplog 里就有几条；没改动的 update 不进 oplog。文档按 _id 算（update 取 o2._id，insert / delete 取 o._id，有 o2 时用 o2._id），
  // 连的是一个副本集成员，同一个集合里 _id 不会重复。
  // 事务：applyOps 展开。普通副本集的事务（包括 4.2 起拆成多条 partialTxn 的大事务）提交时才写 oplog，照常算；
  // 带 prepare 的（分片集群的跨分片事务）要在读到的范围里找到同一事务（lsid + txnNumber）的 commitTransaction 才算，
  // abortTransaction 的丢掉，都没找到的计入 unresolved。不为确认状态往前追 oplog
  var HOT_OPS = { update: 'u', insert: 'i', 'delete': 'd', write: 'uid' };
  var HOT_PROJ = { ts: 1, op: 1, ns: 1, 'o2._id': 1, 'o._id': 1, lsid: 1, txnNumber: 1, multiOpType: 1, 'o.partialTxn': 1, 'o.prepare': 1, 'o.commitTransaction': 1, 'o.abortTransaction': 1,
    'o.applyOps.op': 1, 'o.applyOps.ns': 1, 'o.applyOps.o2._id': 1, 'o.applyOps.o._id': 1 };
  function hotHistory(a, ns, o, lo, out) {
    var m = M(), h = m.hotHist, notes = [], kinds = HOT_OPS[o.op == null ? 'update' : String(o.op)];
    var secs = o.seconds == null ? 30 : toNum(o.seconds), maxE = o.maxEntries == null ? 50000 : toNum(o.maxEntries), maxEv = o.maxEvents == null ? 100000 : toNum(o.maxEvents);
    out.push('', paint(o, CYAN, '── ' + h.title(secs, o.op == null ? 'update' : String(o.op)) + ' ──'));
    var me = Array.isArray(o._oplog) ? { setName: 'test', localTime: o._now || new Date() } : helloDoc(a);
    if (me.msg === 'isdbgrid') { out.push(h.mongos); return; }
    if (!me.setName) { out.push(h.noRs); return; }
    if (me.arbiterOnly) { out.push(h.arbiter); return; }
    var now = isDate(me.localTime) ? me.localTime.getTime() : Date.now(), fromSec = Math.floor(now / 1000 - secs);
    // tail：从新往旧读（3.6～4.2，带 oplogReplay 时投影不生效；hot() 里定）
    var tail = !!o._tail, inj = Array.isArray(o._oplog);
    var injTail = function () {
      var all = o._oplog.filter(function (d) { return tsParts(d.ts)[0] >= fromSec; });
      return { docs: maxE > 0 ? all.slice(-maxE) : all, cut: false, err: null, capped: maxE > 0 && all.length > maxE };
    };
    var rd = inj ? (tail ? injTail() : { docs: o._oplog.slice(0, maxE), cut: false, err: null }) :
      tail ? oplogTail(fromSec, HOT_PROJ, o, maxE) : oplogRead({ ts: { $gte: tsMake(fromSec, 0) } }, HOT_PROJ, o, maxE);
    if (rd.err) { out.push(rd.err); return; }
    var docs = rd.docs, recs = new StrMap(), events = 0, txnEv = 0, txns = 0, unparsed = 0, unresolved = 0, stopped = false, pending = Object.create(null);
    // 一次文档级的写入；fromTxn = 从事务里展开的
    var add = function (e, fromTxn) {
      if (!isDoc(e) || e.op === 'n') return;
      if (e.op === 'c') return;                                         // 建删集合、索引等，不是文档写入
      var id = isDoc(e.o2) && e.o2._id !== undefined ? e.o2._id : isDoc(e.o) ? e.o._id : undefined;
      if ('uid'.indexOf(e.op) < 0 || id === undefined) { unparsed++; return; }
      if (!nsMatch(e.ns, ns) || kinds.indexOf(e.op) < 0) return;
      var key = e.ns + '\u0000' + idKey(id), r = recs.get(key);
      if (!r) { r = { ns: e.ns, id: id, n: 0, u: 0, i: 0, d: 0 }; recs.set(key, r); }
      r.n++; r[e.op]++; events++;
      if (fromTxn) txnEv++;
      if (events >= maxEv) stopped = true;
    };
    var expand = function (list) { var e0 = events; for (var k = 0; k < list.length && !stopped; k++) add(list[k], true); if (events > e0) txns++; };
    for (var i = 0, lastDoc = null; i < docs.length && !stopped; i++) {
      var x = docs[i], xo = isDoc(x.o) ? x.o : {};
      lastDoc = x;
      var tk = x.lsid ? valText(x.lsid, true, makeOpts({ color: false })) + '#' + toNum(x.txnNumber) : null;
      // 8.0 起 insertMany 等批量写入也写成一条 applyOps（multiOpType: 1，也带 lsid / txnNumber），不是事务，照普通写入算
      if (x.op === 'c' && Array.isArray(xo.applyOps) && x.multiOpType != null) { for (var bi = 0; bi < xo.applyOps.length && !stopped; bi++) add(xo.applyOps[bi], false); continue; }
      if (x.op === 'c' && Array.isArray(xo.applyOps)) {
        var ops = (tk && pending[tk] ? pending[tk].ops : []).concat(xo.applyOps);
        if (tk) delete pending[tk];
        if (tk && (xo.partialTxn || xo.prepare)) { pending[tk] = { ops: ops, prepared: !!xo.prepare }; continue; }
        expand(ops);
      } else if (x.op === 'c' && (xo.commitTransaction || xo.abortTransaction)) {
        var p = tk ? pending[tk] : null;
        if (p && p.prepared) { delete pending[tk]; if (xo.commitTransaction) expand(p.ops); }
      } else add(x, false);
    }
    for (var pk in pending) unresolved += pending[pk].ops.filter(function (e) { return isDoc(e) && 'uid'.indexOf(e.op) >= 0 && nsMatch(e.ns, ns); }).length;
    // 覆盖的时间：正着读时读到上限、超时都到读到的最后一条为止；倒着读时留下的是最新的，从读到的最早一条到现在；
    // 事件数到上限时到处理的最后一条为止；oplog 比 seconds 短时从 oplog 的第一条开始
    var capped = tail ? !!rd.capped : maxE > 0 && docs.length >= maxE, newest = tail && (capped || rd.cut);
    var endSec = Math.floor(now / 1000), startSec = fromSec;
    if (stopped && lastDoc) endSec = tsParts(lastDoc.ts)[0];
    else if (!tail && (capped || rd.cut) && docs.length) endSec = tsParts(docs[docs.length - 1].ts)[0];
    if (newest) startSec = docs.length ? tsParts(docs[0].ts)[0] : endSec;
    else if (!inj && docs.length && tsParts(docs[0].ts)[0] > fromSec + 1) {
      var f0 = attempt(function () { return capCur(curDb().getSiblingDB('local').getCollection('oplog.rs').find({}, { ts: 1 }).sort({ $natural: 1 }).limit(1), o).toArray()[0]; });
      if (f0 && tsParts(f0.ts)[0] > fromSec) { startSec = tsParts(f0.ts)[0]; notes.push(h.oplogShort(durText(Math.floor(now / 1000) - startSec))); }
    }
    var span = Math.max(1, endSec - startSec), list = recs.keys().map(function (k) { return recs.get(k); });
    list.sort(function (p1, q1) { return q1.n - p1.n || (p1.ns < q1.ns ? -1 : p1.ns > q1.ns ? 1 : 0); });
    var pct = function (n) { return events ? Math.round(n / events * 1000) / 10 : 0; };
    var rate = function (n) { var r = n / span, k = r < 10 ? 100 : 10; return Math.round(r * k) / k; };   // 小于 10 时两位小数，0.03 不显示成 0
    var topN = function (n) { return pct(list.slice(0, n).reduce(function (s0, r) { return s0 + r.n; }, 0)); };
    var head = { from: dateText(new Date(startSec * 1000), o._tz), to: dateText(new Date(endSec * 1000), o._tz), seconds: span, oplogEntries: docs.length, events: events };
    head['events/s'] = rate(events);
    if (events) { head.documents = list.length; head['top1%'] = topN(1); head['top5%'] = topN(5); head['top10%'] = topN(10); head.maxPerDoc = list[0].n; }
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    if (events) {
      var rows = list.map(function (r) {
        var d = { ns: r.ns, _id: valText(r.id, true, o), count: r.n, 'share%': pct(r.n), perSec: rate(r.n) };
        if (kinds.length > 1) d.writes = ['u', 'i', 'd'].filter(function (k) { return r[k]; }).map(function (k) { return k + ' ' + r[k]; }).join(', ');
        return d;
      });
      out.push('');
      rowsOut(rows, lo, out);
    } else out.push(h.none);
    if (capped) notes.push((tail ? h.cutNew : h.cut)(maxE, durText(span)));
    if (rd.cut) notes.push((tail ? h.timeoutNew : h.timeout)(maxT(o), durText(span)));
    if (stopped) notes.push(h.maxEvents(maxEv, durText(span)));
    if (txnEv) notes.push(h.txn(txnEv, txns));
    if (unresolved) notes.push(h.unresolved(unresolved));
    if (unparsed) notes.push(h.unparsed(unparsed));
    if (me.ismaster || me.isWritablePrimary) notes.push(h.primary);
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
  }
  // _ops：测试用，直接给 $currentOp 的结果（同时在改同一个文档的写操作单线程的测试里造不出来）
  function hot(nsArg, opts) {
    if (nsArg && typeof nsArg === 'object' && !isDbHandle(nsArg)) { opts = nsArg; nsArg = null; }
    var o = dbaOpts(opts, ['inserts', 'inserts/s', 'updates', 'updates/s', 'deletes', 'deletes/s', 'writeMs', 'writeMs/s', 'ops', 'shapes', 'distinctIds', 'maxSecs', 'waitingForLock', 'writeConflicts']);
    var out = [], m = M(), a = admin(), ns = nsArg ? String(isDbHandle(nsArg) ? nsArg.getName() : nsArg) : '';
    if (o.history) pressureGuard(o, out, 'hot', 0, -1, function () { o.history = false; });   // 压力大时不读 oplog
    var iv = sampleIv(o), lim = opts && typeof opts === 'object' && opts.limit != null ? o.limit : 20, lo = Object.assign({}, o, { limit: lim });
    var mongos = !o._ops && helloDoc(a).msg === 'isdbgrid';
    if (o.history && o.op != null && !HOT_OPS[String(o.op)]) fail(m.hotHist.badOp(String(o.op)));
    // 3.6～4.2 上从新往旧读 oplog（见 oplogTail）；_tail：测试用
    if (o.history && o._tail == null) o._tail = !verAtLeast(srvVer(), 4, 4);
    var hSecs = o.seconds == null ? 30 : toNum(o.seconds), hMax = o.maxEntries == null ? 50000 : toNum(o.maxEntries);
    var hist = !o.history ? '' : o._tail ? '; ' + m.hotHist.tailCmd(hSecs, hMax) : '; local.oplog.rs.find({ts: {$gte: now - ' + hSecs + 's}}).limit(' + hMax + ')';
    cmdLine(o, (mongos ? '' : 'db.adminCommand({top: 1})' + (iv > 0 ? m.engSampled(iv) : m.hotTotals) + '; ') + curText(false, opQ({ budgetMs: o.budgetMs }), o) + hist, out);
    // 1. 各集合的写入（top）
    if (mongos) out.push(m.exNotes([m.hotTopMongos]));
    else {
      out.push(paint(o, CYAN, '── ' + m.hotWrites + ' ──'));
      var ts = topSample(a, o, out), sfx = ts.dt ? '/s' : '', rows = [], gone = [];
      var f = function (x, k, sub) { return toNum(x && x[k] && x[k][sub]) || 0; };
      var per = function (n) { return ts.dt ? Math.round(n / ts.dt * 10) / 10 : n; };
      for (var ks = Object.keys(ts.cur), i = 0; i < ks.length; i++) {
        var k = ks[i], c = ts.cur[k], b = ts.base[k];
        if (!k || !isDoc(c) || !c.total || !nsMatch(k, ns)) continue;
        var ins = f(c, 'insert', 'count') - f(b, 'insert', 'count'), upd = f(c, 'update', 'count') - f(b, 'update', 'count');
        var rem = f(c, 'remove', 'count') - f(b, 'remove', 'count'), wus = f(c, 'writeLock', 'time') - f(b, 'writeLock', 'time');
        if (ins < 0 || upd < 0 || rem < 0 || wus < 0) { gone.push(k); continue; }   // 集合删掉重建过
        if (ins + upd + rem <= 0) continue;
        var r = { ns: k, _n: ins + upd + rem };
        r['inserts' + sfx] = per(ins); r['updates' + sfx] = per(upd); r['deletes' + sfx] = per(rem); r['writeMs' + sfx] = per(Math.round(wus / 100) / 10);
        rows.push(r);
      }
      rows.sort(function (p, q) { return q._n - p._n || (p.ns < q.ns ? -1 : 1); });
      if (rows.length) rowsOut(rows.map(function (x) { delete x._n; return x; }), lo, out); else out.push(m.hotNoWrites(!!ts.dt));
      goneNote(gone, out);
    }
    // 2. 这一刻正在执行的写操作
    var hcur = Array.isArray(o._ops) ? { inprog: o._ops } : attempt(curOps, a, false, o, opQ({ budgetMs: o.budgetMs })) || {}, ops = hcur.inprog, notes = [];   // maxEntries 是 history 的 oplog 条数
    if (hcur.partial) notes.push(opPart(hcur.partial));
    if (!Array.isArray(ops)) { out.push('', m.unauthorized('currentOp')); if (o.history) hotHistory(a, ns, o, lo, out); emit(out); return; }
    var ws = [], trunc = 0;
    for (var j = 0; j < ops.length; j++) {
      var w = hotWrite(ops[j]), op = ops[j];
      if (!w || isSelfOp(w.c) || !nsMatch(w.ns, ns)) continue;
      if (w.c.$truncated != null) { trunc++; continue; }
      var flt = filterOf(w.c);
      ws.push({ shard: op.shard ? String(op.shard) : '', ns: w.ns, kind: w.kind, shape: flt ? valText(shapeOf(flt), true, o) : '', id: idOf(flt),
        secs: toNum(op.secs_running) || 0, wait: !!op.waitingForLock, wc: op.writeConflicts == null ? null : toNum(op.writeConflicts), app: op.appName ? String(op.appName) : '' });
    }
    // 按 key 分组，两个以上才留下；每组算出共同的列
    var groups = function (keyOf) {
      var by = new StrMap(), list = [];
      for (var x = 0; x < ws.length; x++) {
        var key = keyOf(ws[x]);
        if (key == null) continue;
        if (!by.has(key)) { by.set(key, []); list.push(key); }
        by.get(key).push(ws[x]);
      }
      return list.map(function (key) { return by.get(key); }).filter(function (g) { return g.length >= 2; });
    };
    var uniq = function (arr) { var seen = new StrMap(), r = []; arr.forEach(function (v) { if (v !== '' && !seen.has(v)) { seen.set(v, true); r.push(v); } }); return r; };
    var common = function (g, row, extra) {
      var wcs = g.filter(function (x) { return x.wc != null; });
      row.ops = g.length;
      for (var ek in extra) row[ek] = extra[ek];
      row.maxSecs = Math.max.apply(null, g.map(function (x) { return x.secs; }));
      row.waitingForLock = g.filter(function (x) { return x.wait; }).length;
      row.writeConflicts = wcs.length ? wcs.reduce(function (s0, x) { return s0 + x.wc; }, 0) : '';
      row.apps = uniq(g.map(function (x) { return x.app; })).join(', ');
      return row;
    };
    var order = function (p, q) { return q.ops - p.ops || (toNum(q.writeConflicts) || 0) - (toNum(p.writeConflicts) || 0) || q.maxSecs - p.maxSecs; };
    var sameDoc = groups(function (x) { return x.id === undefined ? null : x.shard + '\u0000' + x.ns + '\u0000' + idKey(x.id); }).map(function (g) {
      return common(g, { shard: g[0].shard, ns: g[0].ns, _id: valText(g[0].id, true, o) }, { shapes: uniq(g.map(function (x) { return x.kind + ' ' + x.shape; })).length });
    }).sort(order);
    var sameShape = groups(function (x) { return x.shape ? x.shard + '\u0000' + x.ns + '\u0000' + x.kind + '\u0000' + x.shape : null; }).map(function (g) {
      return common(g, { shard: g[0].shard, ns: g[0].ns, op: g[0].kind, shape: g[0].shape },
        { distinctIds: uniq(g.map(function (x) { return x.id === undefined ? '' : idKey(x.id); })).length });
    }).sort(order);
    var show = function (title, list, none) {
      out.push('', paint(o, CYAN, '── ' + title + ' ──'));
      if (!list.length) { out.push(none); return; }
      dropBlank(list, ['shard', 'writeConflicts', 'apps']);
      rowsOut(list, lo, out);
    };
    show(m.hotSameDoc, sameDoc, m.hotNoDoc);
    show(m.hotSameShape, sameShape, m.hotNoShape);
    if (trunc) notes.push(m.hotTrunc(trunc));
    if (!sameDoc.length && !sameShape.length) notes.push(o.history ? m.hotSnapHist : m.hotSnap);
    for (var n = 0; n < notes.length; n++) out.push(m.exNotes([notes[n]]));
    if (o.history) hotHistory(a, ns, o, lo, out);
    emit(out);
  }

  // ─── 搬运大量数据的读写。读：profiler 或慢日志（来源规则同 mt.conflicts()）里每条操作返回给客户端多少（responseLength / reslen，
  // sizeType response）、从磁盘读了多少（storage.data.bytesRead，sizeType diskRead：还包括索引页，不是文档大小，不算每条平均）。
  // 单条大的列出来；所有记录按集合 + 写法 + sizeType 汇总（单次不大、加起来很多的也能看到），不同 sizeType 分开，不相加。
  // getMore 按开游标的命令（originatingCommand）算写法。只有慢操作会被记录：返回很多但很快的读不在里面。
  // 写（{history: true}，4.4 起）：最近 seconds 秒的 oplog 用 aggregate 在服务端算 o 的大小（$bsonSize），只传回大小和键，不传内容：
  // insertDoc（插入的整条文档）、replacementDoc（整条替换）、oplogUpdatePayload（update 的修改内容，$v: 2 时是 diff；
  // 不是写盘的量，几十字节的修改可能落在 10 MB 的文档上）。事务里的写入不算大小，表下写明有几个事务。4.4 之前没有 $bsonSize，不做
  var BIG_PROF = { ts: 1, ns: 1, op: 1, command: 1, originatingCommand: 1, responseLength: 1, nreturned: 1, 'storage.data.bytesRead': 1, millis: 1, appName: 1 };
  // 一条记录 → {ts, ns, name, shape, reslen, disk, ms, nret, app}；两个大小都没有的返回 null
  function bigRec(ts, ns, op, cmd, orig, reslen, disk, ms, nret, app, o) {
    reslen = reslen == null ? 0 : toNum(reslen); disk = disk == null ? 0 : toNum(disk);
    if (!(reslen > 0) && !(disk > 0)) return null;
    var c = isDoc(cmd) ? cmd : {}, name = opName(op, c);
    var f = filterOf(isDoc(orig) ? orig : c);   // getMore 算到开游标的那条命令的写法上，和它汇总在一起
    return { ts: ts, ns: ns, name: name, shape: f ? valText(shapeOf(f), true, o) : '', reslen: reslen, disk: disk,
      ms: ms == null ? null : toNum(ms), nret: nret == null ? null : toNum(nret), app: app ? String(app) : '' };
  }
  function bigops(nsArg, opts) {
    if (nsArg && typeof nsArg === 'object' && !isDbHandle(nsArg)) { opts = nsArg; nsArg = null; }
    var o = dbaOpts(opts, ['size', 'ms', 'nreturned', 'avgResultBytes', 'count', 'avg', 'max', 'total']), out = [], m = M(), b = m.bg, a = admin();
    if (o.history) pressureGuard(o, out, 'bigops', 0, -1, function () { o.history = false; });   // 压力大时不读 oplog
    var ns = nsArg ? String(isDbHandle(nsArg) ? nsArg.getName() : nsArg) : '';
    var minB = (o.minMB == null ? 1 : toNum(o.minMB)) * 1048576, minutes = o.minutes == null ? 10 : toNum(o.minutes) || 10;
    var lim = opts && typeof opts === 'object' && opts.limit != null ? o.limit : 20, lo = Object.assign({}, o, { limit: lim });
    var src = o.source === 'log' || o.source === 'profile' ? o.source : 'auto';
    if (o._recs == null) notMongos('mt.bigops()');
    cmdLine(o, (src === 'log' ? "getLog: 'global'" : 'each db: system.profile.find().sort({$natural: -1}).limit(...)') +
      (o.history ? "; local.oplog.rs.aggregate([{$match: {ts: {$gte: now - " + (o.seconds == null ? 30 : toNum(o.seconds)) + "s}}}, {$limit: " +
        (o.maxEntries == null ? 50000 : toNum(o.maxEntries)) + "}, {$project: {..., size: {$bsonSize: '$o'}}}])" : ''), out);
    // 1. 读
    out.push(paint(o, CYAN, '── ' + b.reads(minutes, sizeText(minB)) + ' ──'));
    var rr = Array.isArray(o._recs) ? { recs: o._recs.map(function (p) { return bigRec(p.ts, p.ns, p.op, p.command, p.originatingCommand, p.responseLength, p.storage && p.storage.data && p.storage.data.bytesRead, p.millis, p.nreturned, p.appName, o); }).filter(Boolean), cover: '', notes: [] } :
      recentRecs(a, ns, o, src, minutes, BIG_PROF, function (p) {
        return bigRec(p.ts, p.ns, p.op, p.command, p.originatingCommand, p.responseLength, p.storage && p.storage.data && p.storage.data.bytesRead, p.millis, p.nreturned, p.appName, o);
      }, function (line) {
        if (!/reslen|bytesRead/.test(line)) return null;
        var e = attempt(logEntry, String(line), m), st = e && isDoc(e.stats) ? e.stats : null;
        // 读盘字节直接从行里取（stats 里已经换成了显示用的文字）：JSON 日志 storage.data.bytesRead，文本日志 bytesRead: N
        var br = /"bytesRead":(\d+)|\bbytesRead: ?(\d+)/.exec(line);
        return st ? bigRec(st.time, e.ns, e.op, e.command, e.originatingCommand, st.reslen, br ? Number(br[1] || br[2]) : 0, st.durationMillis, st.nreturned, st.appName, o) : null;
      });
    var singles = [], groups = new StrMap();
    rr.recs.forEach(function (r) {
      [['response', r.reslen], ['diskRead', r.disk]].forEach(function (kv) {
        var t = kv[0], n = kv[1];
        if (!(n > 0)) return;
        if (n >= minB) singles.push({ r: r, type: t, n: n });
        var gk = r.ns + '\u0000' + r.shape + '\u0000' + t, g = groups.get(gk);
        if (!g) { g = { ns: r.ns, shape: r.shape, type: t, names: [], count: 0, total: 0, max: 0 }; groups.set(gk, g); }
        if (g.names.indexOf(r.name) < 0) g.names.push(r.name);
        g.count++; g.total += n; g.max = Math.max(g.max, n);
      });
    });
    singles.sort(function (p, q) { return q.n - p.n || (isDate(q.r.ts) ? q.r.ts.getTime() : 0) - (isDate(p.r.ts) ? p.r.ts.getTime() : 0); });   // 一样大的新的在前
    var rows = singles.map(function (x) {
      var r = x.r, row = { ts: isDate(r.ts) ? dateText(r.ts, o._tz) : '', ns: r.ns, op: r.name, shape: r.shape, size: sizeText(x.n), sizeType: x.type, ms: r.ms == null ? '' : r.ms, nreturned: r.nret == null ? '' : r.nret };
      row.avgResultBytes = x.type === 'response' && r.nret > 0 ? sizeText(Math.round(x.n / r.nret)) : '';
      row.app = r.app;
      return row;
    });
    if (rows.length) { dropBlank(rows, ['shape', 'ms', 'nreturned', 'avgResultBytes', 'app']); rowsOut(rows, lo, out); } else out.push(b.noneReads(sizeText(minB)));
    var sum = groups.keys().map(function (k) { return groups.get(k); }).filter(function (g) { return g.total >= minB; }).sort(function (p, q) { return q.total - p.total; });
    out.push('', paint(o, CYAN, '── ' + b.readSum(sizeText(minB)) + ' ──'));
    if (sum.length) {
      var srows = sum.map(function (g) { return { ns: g.ns, shape: g.shape, sizeType: g.type, ops: g.names.join(', '), count: g.count, avg: sizeText(Math.round(g.total / g.count)), max: sizeText(g.max), total: sizeText(g.total) }; });
      dropBlank(srows, ['shape']);
      rowsOut(srows, lo, out);
    } else out.push(b.noneSum(sizeText(minB)));
    var notes = [];
    if (rr.cover) notes.push(rr.cover);
    notes = notes.concat(rr.notes);
    notes.push(b.slowOnly);
    for (var n0 = 0; n0 < notes.length; n0++) out.push(m.exNotes([notes[n0]]));
    // 2. 写（oplog）
    if (o.history) bigWrites(a, ns, o, lo, minB, out);
    emit(out);
  }
  function bigWrites(a, ns, o, lo, minB, out) {
    var m = M(), b = m.bg, notes = [], secs = o.seconds == null ? 30 : toNum(o.seconds), maxE = o.maxEntries == null ? 50000 : toNum(o.maxEntries);
    out.push('', paint(o, CYAN, '── ' + b.writes(secs, sizeText(minB)) + ' ──'));
    var inj = Array.isArray(o._oplog), me = inj ? { setName: 'test', localTime: o._now || new Date() } : helloDoc(a);
    if (me.msg === 'isdbgrid') { out.push(b.mongos); return; }
    if (!me.setName) { out.push(m.hotHist.noRs); return; }
    if (me.arbiterOnly) { out.push(m.hotHist.arbiter); return; }
    if (!inj && !verAtLeast(srvVer(), 4, 4)) { out.push(b.old); return; }
    var now = isDate(me.localTime) ? me.localTime.getTime() : Date.now(), fromSec = Math.floor(now / 1000 - secs);
    // 只传回大小和键：update 的 o 第一个键以 $ 开头（$v、$set）是修改内容，不是的是整条替换
    // applyOps（事务、8.0 起的批量插入）里的每一项也在服务端算大小，只传回大小和键
    var firstKey = function (v) { return { $cond: [{ $eq: [v + 'op', 'u'] }, { $arrayElemAt: [{ $map: { input: { $objectToArray: v + 'o' }, as: 'f', in: '$$f.k' } }, 0] }, null] }; };
    var pipe = [{ $match: { ts: { $gte: tsMake(fromSec, 0) } } }, { $limit: maxE }, { $project: { _id: 0, ts: 1, op: 1, ns: 1, id: { $ifNull: ['$o2._id', '$o._id'] },
      k: firstKey('$'), size: { $bsonSize: '$o' },
      items: { $cond: [{ $isArray: '$o.applyOps' }, { $map: { input: '$o.applyOps', as: 'it', in: { op: '$$it.op', ns: '$$it.ns', id: { $ifNull: ['$$it.o2._id', '$$it.o._id'] },
        k: firstKey('$$it.'), size: { $bsonSize: '$$it.o' } } } }, null] } } }];
    var rd = inj ? { docs: o._oplog.slice(0, maxE), cut: false, err: null } : oplogCursor({ aggregate: 'oplog.rs', pipeline: pipe, cursor: { batchSize: 1000 }, readConcern: { level: 'local' } }, o, maxE);
    if (rd.err) { out.push(rd.err); return; }
    var docs = rd.docs, singles = [], groups = new StrMap(), inApply = 0, total = 0, writes = 0, list = [];
    for (var i0 = 0; i0 < docs.length; i0++) {
      var d0 = docs[i0];
      if (Array.isArray(d0.items)) d0.items.forEach(function (it) { it.ts = d0.ts; it.inApply = true; list.push(it); });
      else list.push(d0);
    }
    for (var i = 0; i < list.length; i++) {
      var x = list[i];
      if ((x.op !== 'i' && x.op !== 'u') || !nsMatch(x.ns, ns)) continue;
      if (x.inApply) inApply++;
      var t = x.op === 'i' ? 'insertDoc' : String(x.k || '').charAt(0) === '$' ? 'oplogUpdatePayload' : 'replacementDoc', n = toNum(x.size) || 0;
      writes++; total += n;
      if (n >= minB) singles.push({ x: x, t: t, n: n });
      var gk = x.ns + '\u0000' + t, g = groups.get(gk);
      if (!g) { g = { ns: x.ns, type: t, count: 0, total: 0, max: 0 }; groups.set(gk, g); }
      g.count++; g.total += n; g.max = Math.max(g.max, n);
    }
    var lastSec = docs.length ? tsParts(docs[docs.length - 1].ts)[0] : null, short = docs.length >= maxE || rd.cut;
    var endSec = short && lastSec != null ? lastSec : Math.floor(now / 1000), span = Math.max(1, endSec - fromSec);
    var head = { from: dateText(new Date(fromSec * 1000), o._tz), to: dateText(new Date(endSec * 1000), o._tz), seconds: span, oplogEntries: docs.length, writes: writes, bytes: sizeText(total) };
    head['bytes/s'] = sizeText(Math.round(total / span));
    headOut(head, Object.assign({}, o, { cols: null, exclude: null }), out);
    singles.sort(function (p, q) { return q.n - p.n; });
    out.push('');
    if (singles.length) {
      rowsOut(singles.map(function (s0) { return { ts: dateText(tsDate(s0.x.ts) || new Date(0), o._tz), ns: s0.x.ns, _id: s0.x.id === undefined ? '' : valText(s0.x.id, true, o), sizeType: s0.t, size: sizeText(s0.n) }; }), lo, out);
    } else out.push(b.noneWrites(sizeText(minB)));
    var sum = groups.keys().map(function (k) { return groups.get(k); }).filter(function (g) { return g.total >= minB; }).sort(function (p, q) { return q.total - p.total; });
    if (sum.length) {
      out.push('', paint(o, CYAN, '── ' + b.writeSum(sizeText(minB)) + ' ──'));
      rowsOut(sum.map(function (g) { return { ns: g.ns, sizeType: g.type, count: g.count, avg: sizeText(Math.round(g.total / g.count)), max: sizeText(g.max), total: sizeText(g.total) }; }), lo, out);
    }
    if (singles.some(function (s0) { return s0.t === 'oplogUpdatePayload'; }) || sum.some(function (g) { return g.type === 'oplogUpdatePayload'; })) notes.push(b.payload);
    if (inApply) notes.push(b.inApply(inApply));
    if (docs.length >= maxE) notes.push(m.hotHist.cut(maxE, durText(span)));
    if (rd.cut) notes.push(m.hotHist.timeout(maxT(o), durText(span)));
    if (me.ismaster || me.isWritablePrimary) notes.push(m.hotHist.primary);
    for (var n1 = 0; n1 < notes.length; n1++) out.push(m.exNotes([notes[n1]]));
  }

  // ─── 慢操作汇总（类似 pt-query-digest）：最近 minutes 分钟 profiler 或慢日志（来源规则同 mt.conflicts()）里的记录，按集合 + 操作 + 写法
  // 汇总次数、耗时（合计、平均、p95、最大）、扫描和返回。写法是条件的形状（shapeOf），find / findAndModify 再带上 sort，aggregate 带上
  // 各阶段的名字；getMore 算到开游标的那条命令上（getMores 列是其中几次是 getMore）。只有记下来的慢操作，totalMs 不是整台的负载。
  // 4.4 之前 getLog 每行只留前 512 个字符（4.2 是 1024 个），耗时在行尾，截断了的行算不了，单独计数
  var DIG_PROF = { ts: 1, ns: 1, op: 1, command: 1, originatingCommand: 1, millis: 1, keysExamined: 1, docsExamined: 1, nreturned: 1, writeConflicts: 1,
    planSummary: 1, ok: 1, errName: 1, errCode: 1, errMsg: 1, exception: 1, exceptionCode: 1, appName: 1,
    nMatched: 1, ndeleted: 1, upsert: 1, nUpserted: 1, hasSortStage: 1 };
  var DIG_COLS = ['ns', 'op', 'shape', 'sort', 'stages', 'count', 'getMores', 'share%', 'totalMs', 'avgMs', 'p95Ms', 'maxMs', 'avgKeys', 'avgDocs', 'avgReturned',
    'keysPerReturned', 'docsPerReturned', 'keysPerMatched', 'docsPerMatched', 'zeroResultOps', 'sortStage%', 'writeConflicts', 'errors', 'plan', 'app'];
  // 放大倍数：读按返回的条数（nreturned），写按匹配的条数（update、findAndModify 用 nMatched；delete、findAndModify(remove) 用 ndeleted）。
  // Σ扫描 ÷ Σ分母，返回 0 条的样本也算在里面（它们的扫描成本不能丢）；分母合计是 0 时写 —。字段缺的样本不当 0，不算；upsert 插入的不算。
  // count、distinct 没有 nreturned，不算。sortStage%：计划里有阻塞排序（SORT）阶段的样本比例，只算 find、aggregate、findAndModify
  // 的非 getMore 样本：3.6～8.0 实测这三种没有排序阶段时不记 hasSortStage，没有就是否
  var DIG_WRITE = { update: 'nm', 'delete': 'nd', findAndModify: 'nm', 'findAndModify(remove)': 'nd' };
  var DIG_SORTOPS = { find: 1, aggregate: 1, findAndModify: 1, 'findAndModify(remove)': 1 };
  var DIG_SORT = ['totalMs', 'count', 'avgMs', 'p95Ms', 'maxMs', 'docsExamined', 'keysExamined'];
  // 一条记录 → {ts, ns, op, gm, shape, sort, stages, ms, keys, docs, nret, wc, err, plan, app, nm, nd, up, srt}；没有耗时的、读 system.profile 自己的返回 null。
  // ex：{nMatched, ndeleted, upserted, hasSortStage}（recStats 的口径）。findAndModify 删文档的（remove: true，或者记了 ndeleted）
  // 单独算一种操作 findAndModify(remove)：它的放大倍数按删掉的条数算，和改文档的不一样
  function digRec(ts, ns, op, cmd, orig, ms, keys, docs, nret, wc, err, plan, app, ex, o) {
    var c = isDoc(cmd) ? cmd : {};
    if (ms == null || /\.system\.profile$/.test(String(ns || '')) || c.profile != null) return null;
    var gm = isDoc(orig) && (op === 'getmore' || c.getMore != null), q = gm ? orig : c, cut = q.$truncated != null, f = cut ? null : filterOf(q);
    var num = function (v) { return v == null ? null : toNum(v); }, name = gm ? opName('command', q) : opName(op, c);
    ex = ex || {};
    if (name === 'findAndModify' && (c.remove === true || (ex.ndeleted != null && ex.nMatched == null))) name = 'findAndModify(remove)';
    return { nm: num(ex.nMatched), nd: num(ex.ndeleted), up: !!ex.upserted, srt: !!ex.hasSortStage, ts: ts, ns: String(ns || ''), op: name, gm: gm,
      shape: name === 'insert' ? '' : cut ? M().cfUnknownShape : f ? valText(shapeOf(f), true, o) : '',
      sort: !cut && isDoc(q.sort) && Object.keys(q.sort).length ? valText(q.sort, true, o) : '',
      stages: !cut && Array.isArray(q.pipeline) ? q.pipeline.map(function (st) { return isDoc(st) ? Object.keys(st)[0] : '?'; }).join(', ') : '',
      ms: toNum(ms) || 0, keys: num(keys), docs: num(docs), nret: num(nret), wc: toNum(wc) || 0, err: err || null, plan: plan ? String(plan) : '', app: app ? String(app) : '' };
  }
  function digest(nsArg, opts) {
    if (nsArg && typeof nsArg === 'object' && !isDbHandle(nsArg)) { opts = nsArg; nsArg = null; }
    var o = dbaOpts(opts, ['count', 'getMores', 'share%', 'totalMs', 'avgMs', 'p95Ms', 'maxMs', 'avgKeys', 'avgDocs', 'avgReturned', 'keysPerReturned', 'docsPerReturned',
      'keysPerMatched', 'docsPerMatched', 'zeroResultOps', 'sortStage%', 'writeConflicts']);
    var out = [], m = M(), g = m.dg, a = admin();
    var ns = nsArg ? String(isDbHandle(nsArg) ? nsArg.getName() : nsArg) : '';
    var minutes = o.minutes == null ? 60 : toNum(o.minutes) || 60, src = o.source === 'log' || o.source === 'profile' ? o.source : 'auto';
    var srt = o.sort == null || o.sort === '' ? 'totalMs' : String(o.sort), want = o.op == null || o.op === '' ? null : String(o.op);
    if (DIG_SORT.indexOf(srt) < 0) fail(g.badSort(srt));
    var lim = opts && typeof opts === 'object' && opts.limit != null ? o.limit : 20;
    var inj = Array.isArray(o._recs) || Array.isArray(o._lines);
    if (!inj) notMongos('mt.digest()');
    cmdLine(o, src === 'log' ? "getLog: 'global'" : 'each db: system.profile.find().sort({$natural: -1}).limit(...)', out);
    var since = Date.now() - minutes * 60000, cut = 0;
    var fromProf = function (p) {
      var pe = slowError(p);
      return digRec(p.ts, p.ns, p.op, p.command, p.originatingCommand, p.millis, p.keysExamined, p.docsExamined, p.nreturned, p.writeConflicts, pe ? pe.split(':')[0] : null, p.planSummary, p.appName, statsFromProfile(p), o);
    };
    var fromLog = function (line) {
      line = String(line);
      if (line.charAt(0) === '{') { if (line.indexOf('"Slow query"') < 0) return null; }
      else if (!/\s\d+ms\s*$/.test(line)) {
        // 文本日志（4.4 之前）慢操作的行以耗时结尾；getLog 把长的行截在 512 个字符（4.2 是 1024 个），耗时没了
        var tm = line.length >= 500 && /\]\s+(command|query|update|remove|getmore|insert)\s+(\S+)\s/.exec(line), t0 = tm ? logLine(line) : null;
        if (tm && nsMatch(tm[2], ns) && !(t0 && isDate(t0.time) && t0.time.getTime() < since)) cut++;
        return null;
      }
      var e = attempt(logEntry, line, m), st = e && isDoc(e.stats) ? e.stats : null;
      return st ? digRec(st.time, e.ns, e.op, e.command, e.originatingCommand, st.durationMillis, st.keysExamined, st.docsExamined, st.nreturned, st.writeConflicts, logErr(line), st.planSummary, st.appName, st, o) : null;
    };
    var rr = Array.isArray(o._recs) ? { recs: o._recs.map(fromProf).filter(Boolean), cover: '', notes: [], used: 'profile', prof: o._prof || null } :
      Array.isArray(o._lines) ? { recs: o._lines.map(fromLog).filter(function (r) { return r && nsMatch(r.ns, ns); }), cover: '', notes: [], used: 'log', prof: o._prof || null } :
        recentRecs(a, ns, o, src, minutes, DIG_PROF, fromProf, fromLog);
    // 按集合 + 操作 + 写法（sort、管道阶段）汇总
    var groups = new StrMap(), total = 0, n = 0;
    rr.recs.forEach(function (r) {
      if (want != null && r.op !== want && r.op !== want + '(remove)') return;
      var gk = [r.ns, r.op, r.shape, r.sort, r.stages].join('\u0000'), x = groups.get(gk);
      if (!x) { x = { r: r, ms: [], gm: 0, keys: 0, nk: 0, docs: 0, nd: 0, nret: 0, nr: 0, wc: 0, errs: {}, plans: {}, apps: {},
        rk: [0, 0, 0], rd: [0, 0, 0], zero: 0, so: 0, sn: 0 }; groups.set(gk, x); }
      x.ms.push(r.ms); total += r.ms; n++;
      if (r.gm) x.gm++;
      if (r.keys != null) { x.keys += r.keys; x.nk++; }
      if (r.docs != null) { x.docs += r.docs; x.nd++; }
      if (r.nret != null) { x.nret += r.nret; x.nr++; }
      // 放大倍数的分子分母：rk / rd = [Σ扫描, Σ分母, 样本数]
      var wk = DIG_WRITE[r.op], den = wk ? (r.up ? null : r[wk]) : r.op === 'insert' ? null : r.nret;
      if (den != null) {
        if (r.keys != null) { x.rk[0] += r.keys; x.rk[1] += den; x.rk[2]++; }
        if (r.docs != null) { x.rd[0] += r.docs; x.rd[1] += den; x.rd[2]++; }
        if (den === 0 && (r.keys != null || r.docs != null)) x.zero++;
      }
      if (DIG_SORTOPS[r.op] && !r.gm) { x.sn++; if (r.srt) x.so++; }
      x.wc += r.wc;
      if (r.err) x.errs[r.err] = (x.errs[r.err] || 0) + 1;
      if (r.plan) x.plans[r.plan] = (x.plans[r.plan] || 0) + 1;
      if (r.app) x.apps[r.app] = true;
    });
    var avg = function (s, c) { return c ? Math.round(s / c * 10) / 10 : ''; };
    var few = function (list) { return list.slice(0, 3).join(', ') + (list.length > 3 ? ', …' : ''); };
    var multi = false, ratios = false, sorted = false;
    var rows = groups.keys().map(function (k) {
      var x = groups.get(k), r = x.r, ms = x.ms.slice().sort(function (p, q) { return p - q; }), sum = 0;
      for (var i = 0; i < ms.length; i++) sum += ms[i];
      var plans = Object.keys(x.plans).sort(function (p, q) { return x.plans[q] - x.plans[p]; });
      if (plans.length > 1) multi = true;
      // 每行只放这一组有的（竖排时不出现一堆空行）；列的顺序固定（DIG_COLS）
      var row = { ns: r.ns, op: r.op }, put = function (k2, v) { if (v !== '' && v != null) row[k2] = v; };
      put('shape', r.shape); put('sort', r.sort); put('stages', r.stages);
      row.count = ms.length; put('getMores', x.gm || '');
      row['share%'] = total > 0 ? Math.round(sum / total * 1000) / 10 : 0; row.totalMs = sum; row.avgMs = avg(sum, ms.length);
      row.p95Ms = ms[Math.min(ms.length - 1, Math.ceil(0.95 * ms.length) - 1)]; row.maxMs = ms[ms.length - 1];
      put('avgKeys', avg(x.keys, x.nk)); put('avgDocs', avg(x.docs, x.nd)); put('avgReturned', avg(x.nret, x.nr));
      var per = function (t) { return !t[2] ? '' : t[1] > 0 ? Math.round(t[0] / t[1] * 10) / 10 : '—'; }, w = !!DIG_WRITE[r.op];
      put(w ? 'keysPerMatched' : 'keysPerReturned', per(x.rk)); put(w ? 'docsPerMatched' : 'docsPerReturned', per(x.rd));
      if (x.rk[2] || x.rd[2]) { ratios = true; put('zeroResultOps', x.zero || ''); }
      if (x.sn) { put('sortStage%', Math.round(x.so / x.sn * 1000) / 10); if (x.so) sorted = true; }
      put('writeConflicts', x.wc || '');
      put('errors', Object.keys(x.errs).sort(function (p, q) { return x.errs[q] - x.errs[p]; }).map(function (z) { return z + ' ' + x.errs[z]; }).join(', '));
      put('plan', few(plans)); put('app', few(Object.keys(x.apps)));
      row._docs = x.docs; row._keys = x.keys;
      return row;
    });
    var key = function (r) { return srt === 'docsExamined' ? r._docs : srt === 'keysExamined' ? r._keys : r[srt]; };
    rows.sort(function (p, q) { return key(q) - key(p) || q.totalMs - p.totalMs || q.count - p.count; });
    rows.forEach(function (r) { delete r._docs; delete r._keys; });
    headOut({ records: n, groups: rows.length, totalMs: total }, Object.assign({}, o, { cols: null, exclude: null }), out);
    out.push('', paint(o, CYAN, '── ' + g.title(minutes) + ' ──'));
    if (rows.length) {
      var seen = {};
      rows.forEach(function (r) { for (var ks = Object.keys(r), i = 0; i < ks.length; i++) seen[ks[i]] = true; });
      rowsOut(rows, Object.assign({}, o, { limit: lim, missingText: o.missingText == null ? '' : o.missingText, cols: o.cols || DIG_COLS.filter(function (k) { return seen[k]; }) }), out);
    } else out.push(g.none(minutes));
    var notes = [];
    if (rr.cover) notes.push(rr.cover);
    notes = notes.concat(rr.notes);
    if (cut) notes.push(g.cut(cut));
    if (multi) notes.push(g.plans);
    if (ratios) notes.push(g.ratios);
    if (sorted) notes.push(g.sortStage);
    // slowms、sampleRate 是整个实例共用的；用慢日志时也看一下（profile: -1，4.4 之前先看有没有占着写锁的操作）
    var pf = rr.prof || (rr.used === 'log' && !inj ? safe(function () { return profRead(curDb(), o, profGuard(a, o)); }) : null) || {};
    notes.push(g.slowOnly(pf.slowms != null && !pf.skip ? toNum(pf.slowms) : '?'));
    if (pf.sampleRate != null && toNum(pf.sampleRate) < 1) notes.push(g.sampled(toNum(pf.sampleRate)));
    for (var n0 = 0; n0 < notes.length; n0++) out.push(m.exNotes([notes[n0]]));
    emit(out);
  }

  // ─── 延迟：serverStatus.opLatencies（整台）和 $collStats.latencyStats（各集合）都是启动以来累计的
  //     latency（微秒）和 ops；采样两次相减就是这段时间内的平均延迟
  var LAT_KINDS = ['reads', 'writes', 'commands', 'transactions'];
  function latPick(doc) {
    var r = {};
    for (var i = 0; i < LAT_KINDS.length; i++) {
      var k = LAT_KINDS[i];
      var x = isDoc(doc) ? doc[k] : null;
      if (isDoc(x)) r[k] = { lat: toNum(x.latency) || 0, ops: toNum(x.ops) || 0 };
    }
    return r;
  }
  function latColl(d, name, o) {
    var docs = aggArr(d.getCollection(name), [{ $collStats: { latencyStats: {} } }], o, 'lat');
    if (!docs || !docs.length) return null;
    var sum = {};
    for (var i = 0; i < docs.length; i++) {
      var x = docs[i];
      // 经 mongos 时每个分片一条
      var p = latPick(x.latencyStats);
      for (var ks = Object.keys(p), j = 0; j < ks.length; j++) { var k = ks[j]; var s0 = sum[k] || (sum[k] = { lat: 0, ops: 0 }); s0.lat += p[k].lat; s0.ops += p[k].ops; }
    }
    return sum;
  }
  function latency(dbName, opts) {
    var x = dbArg(dbName, opts);
    var o = dbaOpts(x.opts, ['readOps', 'readMs', 'writeOps', 'writeMs', 'cmdOps', 'cmdMs', 'totalMs']), out = [], m = M(), a = admin();
    if (!o.quick) pressureGuard(o, out, 'latency', -1, 0, function () { o.quick = true; });   // 压力大时只看整台
    var iv = o.interval == null ? 1 : toNum(o.interval) || 0;
    var canSleep = typeof sleep === 'function';   // eslint-disable-line no-undef
    var sampled = iv > 0 && canSleep;
    // quick：只看整台（serverStatus 取两次），不逐个集合探；集合很多或者出事时用
    var quick = !!o.quick, dbsList = quick ? [] : userDbs(x);
    cmdLine(o, 'db.serverStatus().opLatencies' + (quick ? '' : '; ' + (x.d ? "db.getSiblingDB(" + jsStr(x.d.getName()) + ")" : 'every user db') +
      ': each collection aggregate([{$collStats: {latencyStats: {}}}])') + (sampled ? m.latSampled(iv) : m.latTotals), out);
    // 自己的探测也会被算进去：采样模式下，第一次每个集合连着探两次、serverStatus 也连着取两次，
    // 两次之差就是一次探测的次数和延迟，第二次采样时把它减掉（$collStats 算读，serverStatus 算命令）
    // 集合列表只取一次；第一次探测受 maxColls / budgetMs 限制（latencyStats 不打开数据文件，不用看打开文件数），第二次只探第一次探过的
    var lto = walkOpts(o), picked = null;
    var inv = quick ? [] : inventory(dbsList, lto).filter(function (x) { return !/^system\./.test(x.info.name); });
    var collsSnap = function (twice) {
      if (quick) return { colls: {}, probes: {}, at: {} };
      var colls = {}, probes = {}, at = {}, list = picked || inv, go = picked ? null : walker(lto, inv.length, true), seen = [];
      for (var i = 0; i < list.length && (!go || go(i)); i++) {
        var d = list[i].d, name = list[i].info.name;
        seen.push(list[i]);
        var ns = d.getName() + '.' + name, a1 = latColl(d, name, lto);
        if (!a1) continue;
        if (twice) {
          var b1 = latColl(d, name, lto) || a1, pr = { lat: (b1.reads || {}).lat - (a1.reads || {}).lat, ops: (b1.reads || {}).ops - (a1.reads || {}).ops };
          probes[ns] = pr.ops > 0 ? { lat: pr.lat / pr.ops, ops: 1 } : { lat: 0, ops: 1 };
          a1 = b1;
        }
        colls[ns] = a1; at[ns] = Date.now();   // 这个集合是什么时候探的：两次之差是它自己的采样间隔
      }
      if (!picked) picked = seen;
      return { colls: colls, probes: probes, at: at };
    };
    var ssLast = null, srv = function () { ssLast = runCmd(a, { serverStatus: 1 }); return latPick(ssLast.opLatencies); };
    var s1, s2 = null, srvProbe = { lat: 0, ops: 0 }, collProbes = {}, latWin = null, gone = [];
    if (sampled) {
      var c1 = collsSnap(true);
      var x1 = srv(), y1 = srv(), ss1 = ssLast;
      var pc = { lat: ((y1.commands || {}).lat || 0) - ((x1.commands || {}).lat || 0), ops: ((y1.commands || {}).ops || 0) - ((x1.commands || {}).ops || 0) };
      srvProbe = pc.ops > 0 ? { lat: pc.lat / pc.ops, ops: 1 } : { lat: 0, ops: 1 };
      collProbes = c1.probes;
      s1 = { server: y1, colls: c1.colls };
      sleep(iv * 1000);   // eslint-disable-line no-undef
      var y2 = srv();     // 先取整台，再探各集合：整台的读次数里就没有自己的 $collStats
      var c2 = collsSnap(false);
      s2 = { server: y2, colls: c2.colls };
      var brk = sampleBreak(ss1, ssLast);
      if (brk) { out.push(m.exNotes([m.smpReset(brk)])); s1 = s2; s2 = null; sampled = false; }
      else {
        // 各集合实际的采样间隔：逐个集合探两次，集合多时第一轮就要好几秒，比 interval 长
        var wins = [];
        for (var wk = Object.keys(c2.at), wi = 0; wi < wk.length; wi++) if (c1.at[wk[wi]]) wins.push((c2.at[wk[wi]] - c1.at[wk[wi]]) / 1000);
        if (wins.length) {
          var wMin = Math.min.apply(null, wins), wMax = Math.max.apply(null, wins);
          if (wMax > iv + Math.max(0.5, iv * 0.2)) latWin = [Math.round(wMin * 10) / 10, Math.round(wMax * 10) / 10];
        }
      }
    } else {
      s1 = { server: srv(), colls: collsSnap(false).colls };
    }
    var cur = s2 || s1, base = s2 ? s1 : null;
    var diff = function (c, b, k, probe) {
      var cc = c[k] || { lat: 0, ops: 0 }, bb = b && b[k] ? b[k] : { lat: 0, ops: 0 };
      var d0 = { lat: cc.lat - bb.lat, ops: cc.ops - bb.ops };
      if (probe && d0.ops >= probe.ops) { d0.ops -= probe.ops; d0.lat = Math.max(0, d0.lat - probe.lat); }
      return d0;
    };
    var avg = function (dd) { return dd.ops > 0 ? Math.round(dd.lat / dd.ops / 10) / 100 : ''; };   // 微秒 → 毫秒，两位小数
    var h = {};
    for (var n2 = 0; n2 < LAT_KINDS.length; n2++) {
      var k = LAT_KINDS[n2];
      if (!cur.server[k]) continue;
      var dd = diff(cur.server, base && base.server, k, sampled && k === 'commands' ? srvProbe : null);
      h[k] = sampled ? { avgMs: avg(dd), 'ops/s': Math.round(dd.ops / iv * 10) / 10 } : { avgMs: avg(dd), ops: dd.ops };
    }
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    if (quick) { emit(out); return; }
    var rows = [];
    for (var list = Object.keys(cur.colls), k2 = 0; k2 < list.length; k2++) {
      var ns = list[k2];
      var c = cur.colls[ns], b = base ? base.colls[ns] : null;
      var r = diff(c, b, 'reads', sampled ? collProbes[ns] : null), w = diff(c, b, 'writes'), cm = diff(c, b, 'commands');
      if (r.ops < 0 || w.ops < 0 || cm.ops < 0 || r.lat < 0 || w.lat < 0 || cm.lat < 0) { gone.push(ns); continue; }   // 删掉重建过
      var total = r.lat + w.lat + cm.lat;
      if (r.ops + w.ops + cm.ops <= 0) continue;
      rows.push({ row: { ns: ns, readOps: r.ops, readMs: avg(r), writeOps: w.ops, writeMs: avg(w), cmdOps: cm.ops, cmdMs: avg(cm), totalMs: Math.round(total / 1000) }, w: total });
    }
    rows.sort(function (p1, p2) { return p2.w - p1.w || (p1.row.ns < p2.row.ns ? -1 : 1); });
    rowsOut(pluck(rows, 'row'), o, out);
    goneNote(gone, out);
    if (latWin) out.push(m.exNotes([m.latWindow(latWin[0], latWin[1])]));
    walkNotes(lto, out);
    emit(out);
  }

  // ─── 字段结构：$sample 抽样，按字段路径统计类型、出现比例、示例。文档数组里的字段按 MongoDB 的点号写法算（items.sku）
  function typeName(v) {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'boolean') return 'bool';
    if (typeof v === 'number') return 'number';
    if (typeof v === 'string') return 'string';
    if (isDate(v)) return 'date';
    if (isRegExp(v)) return 'regex';
    if (Array.isArray(v)) return 'array';
    switch (bsonType(v)) {
      case 'ObjectId': case 'ObjectID': return 'objectId';
      case 'Long': return 'long';
      case 'Int32': return 'int';
      case 'Double': return 'number';
      case 'Decimal128': return 'decimal';
      case 'Timestamp': return 'timestamp';
      case 'Binary': return binParts(v).sub === 4 ? 'uuid' : 'binData';
      case 'MinKey': return 'minKey';
      case 'MaxKey': return 'maxKey';
      case 'BSONRegExp': return 'regex';
      case 'Code': return 'javascript';
      case 'DBRef': return 'dbref';
    }
    return isDoc(v) ? 'object' : typeof v;
  }
  // 抽样的第一个阶段（mt.desc()、mt.bigdocs() 共用）。pickN(cs) 按 $collStats 定抽几条（视图没有 cs）。
  // $sample 走随机游标（便宜）要同时满足：它是第一个阶段、要抽的少于集合的 5%、集合超过 100 条文档；否则扫全表再随机排序。
  // 经 mongos 时每个分片都按完整的条数抽（4.0 实测：shardsPart 是 {$sample: {size: n}}，条数少的分片走 COLLSCAN），所以按每个分片看，不只看总量。
  // 视图要先跑完整条管道，时序集合实测 7.0 上也全扫桶：默认取前 n 条（first）。
  // 不抽样（报错）：看不到类型（listCollections 失败）、视图的 viewOn 链读不全或超过 20 层、视图里有要读完全部输入的阶段、
  // 任何一个分片上抽得多又是大的（10 万条以上或 64 MB 以上）。普通集合但统计不全（$collStats 没有 count / size）：取前 n 条，不当成 0。
  // {force: true} 不检查（不绕过压力保护，那是 ignorePressure）。
  // 返回 {stage, first, why, n, info, op, cs}：why 是取前 n 条的原因（'view' / 'ts' / 'stats'）；cs 只在统计齐全时给。
  // 测试钩子：_infos(名字) 代替 listCollections（null = 失败），_csDocs 代替 $collStats 的结果
  function sampleStage(d, cn, pickN, o) {
    var m = M();
    var look = typeof o._infos === 'function' ? o._infos : function (nm) { return safeT(function () { return collInfos(d, { name: nm }, o); }); };
    var infos = look(cn);
    var info = (infos || [])[0] || {}, op = info.options || {};
    var cs0 = info.type === 'view' ? null : Array.isArray(o._csDocs) ? collStatsOf(o._csDocs) : collStats(d, cn, o), cs = cs0 && cs0.known ? cs0 : null, n = pickN(cs);
    // 视图沿 viewOn 找到底层集合，看各层管道里有没有要读完全部输入的阶段；哪一层读不到就算读不全
    var base = cn, pipes = [], vi = info, hops = 0, chainOk = !!infos;
    while (chainOk && vi.type === 'view') {
      if (++hops > 20) { chainOk = false; break; }
      pipes = ((vi.options || {}).pipeline || []).concat(pipes);
      base = (vi.options || {}).viewOn;
      var vis = look(base);
      if (!vis) { chainOk = false; break; }
      vi = vis[0] || {};
    }
    var blocking = [];
    for (var pi = 0; pi < pipes.length; pi++) {
      var sn = Object.keys(pipes[pi] || {})[0];
      if (DESC_BLOCKING.indexOf(sn) >= 0 && blocking.indexOf(sn) < 0) blocking.push(sn);
    }
    var first = false, why = null;
    if (!o.force) {
      if (!infos) fail(m.dsNoType(d.getName() + '.' + cn));
      if (info.type === 'view' && !chainOk) fail(m.dsViewChain(d.getName() + '.' + cn, base));
      if (info.type === 'view' && blocking.length) fail(m.dsViewBlock(blocking.join(', '), base));
      if (info.type === 'view' || op.timeseries || (vi.options || {}).timeseries) { first = true; why = info.type === 'view' ? 'view' : 'ts'; }
      else if (!cs) { first = true; why = 'stats'; }
      else {
        // 不看条数只看大小也不行：3000 条 1 MB 的文档抽 1000 条，就要扫 3 GB 再排序（3.6 上超过 100 MB 的排序内存直接报错）。
        // 正好 5% 也是扫全表，所以建议的是比 5% 少一条
        for (var si = 0; si < cs.shards.length; si++) {
          var sh = cs.shards[si];
          if (!(n >= sh.count * 0.05 && (sh.count > 100000 || sh.size > 64 * 1048576))) continue;
          var sug = Math.max(1, Math.ceil(sh.count * 0.05) - 1);
          fail(cs.shards.length > 1 ? m.dsBigShard(n, sh.shard, sh.count, sizeText(sh.size), sug) : m.dsBigSample(n, sh.count, sizeText(sh.size), sug));
        }
      }
    }
    return { stage: first ? { $limit: n } : { $sample: { size: n } }, first: first, why: why, n: n, info: info, op: op, cs: cs };
  }
  // 要读完全部输入才输出的阶段：视图里有这些时，抽样（哪怕只取前几条）也要先跑完整条管道
  var DESC_BLOCKING = ['$group', '$sort', '$sortByCount', '$bucket', '$bucketAuto', '$facet', '$setWindowFields', '$count', '$sample', '$densify', '$fill'];
  function desc(coll, opts) {
    var o = dbaOpts(opts, ['present', 'maxLen']), out = [], m = M();
    var c = resolveColl(coll), d = c.getDB(), cn = c.getName();
    if (!pressureGuard(o, out, 'desc', -1, null)) { emit(out); return; }   // 压力大时不执行
    var n = o.sample == null ? 1000 : Math.max(1, toNum(o.sample) || 1000);
    var sp = sampleStage(d, cn, function () { return n; }, o), info = sp.info, op = sp.op, cs = sp.cs, first = sp.first, stage = sp.stage;
    cmdLine(o, "db.getSiblingDB(" + jsStr(d.getName()) + ").getCollection(" + jsStr(cn) + ").aggregate([" + valText(stage, true, o) + "]); getCollectionInfos; getIndexes", out);
    // 一条条读，累计的大小到了 maxBytes（默认 64 MB）就停：文档很大时 1000 条可能就是几个 GB，
    // 要从服务器读出来、经网络传回、放在 shell 的内存里。服务端一批最多 16 MB，所以实际最多多读一批
    var docs = [], bytes = 0, cap = o.maxBytes == null ? 64 * 1048576 : toNum(o.maxBytes) || 0, capped = false, ms = maxT(o), cur;
    try {
      cur = ms ? c.aggregate([stage], { maxTimeMS: ms }) : c.aggregate([stage]);
      while (cur.hasNext()) {
        var x = cur.next(), b = bsonSize(x);
        docs.push(x); bytes += b || 0;
        if (cap && bytes >= cap && docs.length < n) { capped = true; break; }
      }
    } catch (e) {
      if (isAuthErr(e)) fail(m.unauthorized(first ? '$limit' : '$sample'));
      if (isTimeout(e)) throw asTmo(e, first ? '$limit' : '$sample', o);
      throw e;
    }
    if (capped) safe(function () { cur.close(); });
    var v = op.validator;
    var h = {
      ns: d.getName() + '.' + cn, type: info.type === 'view' ? 'view (' + op.viewOn + ')' : op.timeseries ? 'timeseries' : op.capped ? 'capped (' + sizeText(op.size) + ')' : op.clusteredIndex ? 'clustered' : 'collection',
      count: cs ? cs.count : null,
      avgDoc: cs && cs.count > 0 ? sizeText(cs.size / cs.count) : null,   // 全集合的（$collStats），和下面抽样的分开
      sampled: docs.length,
      sampledAvg: docs.length && bytes ? sizeText(bytes / docs.length) : null,
      sampledBytes: bytes ? sizeText(bytes) : null,
      validator: isDoc(v) ? valText(v, true, o).slice(0, 120) + (op.validationLevel ? ' (' + op.validationLevel + '/' + (op.validationAction || 'error') + ')' : '') : null,
      collation: op.collation && op.collation.locale ? op.collation.locale : null,
      indexes: pluck((safe(function () { return idxList(c, o); }) || []), 'name').join(', ') || null
    };
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    if (!docs.length) { out.push(m.noDocs); emit(out); return; }
    if (first) out.push(sp.why === 'stats' ? m.dsNoStats(docs.length) : m.dsFirst(docs.length));
    if (capped) out.push(m.exNotes([m.dsCapped(sizeText(bytes), docs.length, n)]));
    var fields = new StrMap();
    var hit = function (path) {
      var f = fields.get(path);
      if (!f) { f = { docs: 0, types: new StrMap(), elem: new StrMap(), example: undefined, seen: null, pos: 0, posN: 0 }; fields.set(path, f); }
      return f;
    };
    docs.forEach(function (doc, di) {
      (function walk(obj, prefix, depth) {
        for (var ks = Object.keys(obj), i = 0; i < ks.length; i++) {
          var k = ks[i], ki = i;
          var path = prefix + k, val = obj[k], f = hit(path), t = typeName(val);
          f.pos += ki; f.posN++;   // 在父文档里的位置，用来排序：抽样顺序是随机的
          if (f.seen !== di) { f.seen = di; f.docs++; }
          f.types.set(t, (f.types.get(t) || 0) + 1);
          if (f.example === undefined && val !== null && t !== 'object' && t !== 'array') f.example = val;
          if (o.depth != null && depth + 1 >= o.depth) continue;
          if (t === 'object' && Object.keys(val).length) walk(val, path + '.', depth + 1);
          if (t === 'array') {
            if (f.maxLen == null || val.length > f.maxLen) f.maxLen = val.length;   // 抽到的最长的数组（大数组会让文档变大、更新变慢）
            for (var j = 0; j < val.length; j++) {
              var e = val[j];
              var et = typeName(e);
              f.elem.set(et, (f.elem.get(et) || 0) + 1);
              if (et === 'object') walk(e, path + '.', depth + 1);
              else if (f.example === undefined && e !== null && et !== 'array') f.example = val;
            }
          }
        }
      })(doc, '', 0);
    });
    // 按字段在父文档里的平均位置排，子字段紧跟在父字段后面（像 DESC t 按定义顺序）
    var kids = {};
    for (var paths = fields.keys(), pi = 0; pi < paths.length; pi++) {
      var path = paths[pi], dot = path.lastIndexOf('.'), parent = dot < 0 ? '' : path.slice(0, dot);
      if (dot >= 0 && !fields.has(parent)) parent = '';
      (kids[parent] = kids[parent] || []).push(path);
    }
    var order = [];
    (function dfs(parent) {
      (kids[parent] || []).sort(function (a, b) {
        var fa = fields.get(a), fb = fields.get(b);
        return fa.pos / fa.posN - fb.pos / fb.posN || (a < b ? -1 : 1);
      }).forEach(function (p) { order.push(p); dfs(p); });
    })('');
    var rows = order.map(function (path) {
      var f = fields.get(path), total = 0, parts = [], ts = [];
      for (var tk = f.types.keys(), j = 0; j < tk.length; j++) { total += f.types.get(tk[j]); ts.push([tk[j], f.types.get(tk[j])]); }
      ts.sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); });   // 占比高的在前
      for (var i = 0; i < ts.length; i++) {
        var x = ts[i];
        var et = [];
        if (x[0] === 'array') et = f.elem.keys();
        parts.push(x[0] + (et.length ? '<' + et.sort().join('|') + '>' : '') + (ts.length > 1 ? ' ' + Math.round(x[1] / total * 100) + '%' : ''));
      }
      return { field: path, types: parts.join(', '), maxLen: f.maxLen == null ? '' : f.maxLen, present: pctText(f.docs, docs.length), example: f.example === undefined ? '' : valText(f.example, true, o) };
    });
    dropBlank(rows, ['maxLen']);
    rowsOut(rows, o, out);
    emit(out);
  }

  // ─── 集合里的大文档（存量）：只抽样，不做全表扫描。默认抽 200 条，但按 $collStats 的平均大小算，最多抽 maxBytes（默认 32 MB）/ avgDoc 条。
  // 平均值保证不了实际读的量（几条长尾的大文档就会超出很多），所以表头分开列按平均估的量和实际抽到的量。
  // 4.4 起服务端用 $bsonSize 算大小，只传回 _id 和大小（服务端还是要读这些文档）；一批只要 10 条，抽到的加起来到了 maxBytes 就停，最多多读一批。
  // 4.4 之前把文档读回来用 shell 的 bsonsize 算，同样到 maxBytes 就停。$sample 的安全检查同 mt.desc()
  var BIG_BUCKETS = [[16, '0–16 KB'], [64, '16–64 KB'], [256, '64–256 KB'], [1024, '256 KB–1 MB'], [8192, '1–8 MB'], [Infinity, '8–16 MB']];
  function bigdocs(coll, opts) {
    var o = dbaOpts(opts, ['size', 'docs', '%']), out = [], m = M(), bd = m.bd;
    var c = resolveColl(coll), d = c.getDB(), cn = c.getName();
    if (!pressureGuard(o, out, 'bigdocs', -1, null)) { emit(out); return; }   // 压力大时不执行
    var want = o.sample == null ? 200 : Math.max(1, toNum(o.sample) || 200), cap = o.maxBytes == null ? 32 * 1048576 : toNum(o.maxBytes) || 0;
    var minB = (o.minKB == null ? 0 : toNum(o.minKB)) * 1024, lim = opts && typeof opts === 'object' && opts.limit != null ? o.limit : 10;
    var avg = null, byCap = false;
    var sp = sampleStage(d, cn, function (cs) {
      avg = cs && cs.count > 0 ? cs.size / cs.count : null;
      var n = want;
      if (cap && avg) { var k = Math.max(1, Math.floor(cap / avg)); if (k < n && k < cs.count) { n = k; byCap = true; } }   // 比集合还多时不用减
      return n;
    }, o);
    var srv = verAtLeast(srvVer(), 4, 4), pipe = [sp.stage].concat(srv ? [{ $project: { _id: 1, size: { $bsonSize: '$$ROOT' } } }] : []);
    cmdLine(o, "db.getSiblingDB(" + jsStr(d.getName()) + ").getCollection(" + jsStr(cn) + ").aggregate([" + valText(sp.stage, true, o) + (srv ? ", {$project: {_id: 1, size: {$bsonSize: '$$ROOT'}}}" : '') + '])' + (srv ? '' : m.bd.shellSize), out);
    // 自己发 aggregate / getMore：一批的条数要小（老 shell 和 mongosh 的 aggregate 选项写法不一样），停下时关掉游标
    var got = [], bytes = 0, capped = false, name = sp.first ? '$limit' : '$sample', bs = srv ? 10 : 2, r, id = 0;
    var take = function (batch) {
      for (var k = 0; k < batch.length; k++) {
        var x = batch[k], b = srv ? toNum(x.size) : bsonSize(x);
        got.push({ id: x._id, size: b || 0 }); bytes += b || 0;
        if (cap && bytes >= cap && got.length < sp.n) { capped = true; return false; }
      }
      return true;
    };
    if (Array.isArray(o._sizes)) o._sizes.forEach(function (z, k) { got.push({ id: k, size: z }); bytes += z; });   // 测试用：直接给抽到的大小
    else try {
      r = runCmd(d, { aggregate: cn, pipeline: pipe, cursor: { batchSize: bs } }, o);
      id = r.cursor.id;
      var more = take(r.cursor.firstBatch || []);
      while (more && toNum(id)) {
        r = runCmd(d, { getMore: id, collection: cn, batchSize: bs }, o);
        id = r.cursor.id;
        more = take(r.cursor.nextBatch || []);
      }
    } catch (e) {
      if (e.mtAuth) fail(m.unauthorized(name));
      throw e;
    }
    if (capped && toNum(id)) attempt(rawCmd, d, { killCursors: cn, cursors: [id] });
    var sizes = got.map(function (g) { return g.size; }).sort(function (p, q) { return p - q; });
    var pctl = function (p) { return sizes.length ? sizes[Math.min(sizes.length - 1, Math.ceil(p / 100 * sizes.length) - 1)] : null; };
    var cs = sp.cs, h = {
      ns: d.getName() + '.' + cn, count: cs ? cs.count : null, avgDoc: avg != null ? sizeText(avg) : null,
      sampled: got.length, maxBytes: cap ? sizeText(cap) : '-',
      estimatedReadBytes: avg != null ? sizeText(avg * sp.n) : null, sampledDocBytes: sizeText(bytes),
      sampledAvg: got.length ? sizeText(bytes / got.length) : null, p50: sizes.length ? sizeText(pctl(50)) : null, p95: sizes.length ? sizeText(pctl(95)) : null,
      sampleMax: sizes.length ? sizeText(sizes[sizes.length - 1]) : null
    };
    headOut(h, Object.assign({}, o, { cols: null, exclude: null }), out);
    if (!got.length) { out.push(m.noDocs); emit(out); return; }
    var notes = [];
    if (sp.first) notes.push(sp.why === 'stats' ? m.dsNoStats(got.length) : m.dsFirst(got.length), bd.firstOnly(got.length));
    if (byCap) notes.push(bd.byCap(sp.n, want, sizeText(cap)));
    if (capped) notes.push(bd.capped(sizeText(bytes), got.length, sp.n, sizeText(cap)));
    // $sample（WiredTiger 的随机游标）偏向大文档：实测 8.0 上 300 KB 以上的文档占 3.7% 的集合，打乱写入时抽到约 15%，按大小顺序写入时约 35%。
    // 抽到的平均明显比全集合的平均（$collStats）大时说明：分布、p50 / p95 偏大，适合找大文档，不适合估比例
    if (!sp.first && avg && got.length && bytes / got.length > avg * 1.5) notes.push(bd.biased(sizeText(bytes / got.length), sizeText(avg), Math.round(bytes / got.length / avg * 10) / 10));
    // 分布
    out.push('', paint(o, CYAN, '── ' + bd.dist + ' ──'));
    var cnt = BIG_BUCKETS.map(function () { return 0; });
    sizes.forEach(function (z) { for (var k = 0; k < BIG_BUCKETS.length; k++) if (z < BIG_BUCKETS[k][0] * 1024) { cnt[k]++; break; } });
    rowsOut(BIG_BUCKETS.map(function (bk, k) { return { range: bk[1], docs: cnt[k], '%': Math.round(cnt[k] / sizes.length * 1000) / 10 }; }), Object.assign({}, o, { limit: 0 }), out);
    // 最大的几个
    var top = got.filter(function (g) { return g.size >= minB; }).sort(function (p, q) { return q.size - p.size; });
    out.push('', paint(o, CYAN, '── ' + (minB ? bd.topMin(sizeText(minB)) : bd.top) + ' ──'));
    if (top.length) {
      rowsOut(top.map(function (g) { return { _id: valText(g.id, true, o), size: sizeText(g.size), note: g.size >= 8 * 1048576 ? bd.near16 : '' }; }).map(function (r) { if (!r.note) delete r.note; return r; }),
        Object.assign({}, o, { limit: lim, missingText: o.missingText == null ? '' : o.missingText }), out);
    } else out.push(bd.noneMin(sizeText(minB)));
    notes.push(bd.sampleMax);
    for (var n0 = 0; n0 < notes.length; n0++) out.push(m.exNotes([notes[n0]]));
    emit(out);
  }

  // ─── 计划缓存。4.2 起用 $planCacheStats；3.6 / 4.0 用 planCacheListQueryShapes + planCacheListPlans（第一个是胜出的计划）
  function planCache(coll, opts) {
    var o = dbaOpts(opts, ['works']), out = [], m = M();
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = 60;   // 查询形状比较长
    var c = resolveColl(coll), d = c.getDB(), cn = c.getName();
    var hash = o.hash ? String(o.hash).toUpperCase() : '';
    var shape = function (q) {
      if (!isDoc(q)) return '';
      var parts = [valText(q.query || {}, true, o)];
      if (isDoc(q.sort) && Object.keys(q.sort).length) parts.push('sort ' + valText(q.sort, true, o));
      if (isDoc(q.projection) && Object.keys(q.projection).length) parts.push('proj ' + valText(q.projection, true, o));
      return parts.join(' ');
    };
    var rows = [];
    var stats = null;
    try { stats = (maxT(o) ? c.aggregate([{ $planCacheStats: {} }], { maxTimeMS: maxT(o) }) : c.aggregate([{ $planCacheStats: {} }])).toArray(); } catch (e) {
      if (isAuthErr(e)) fail(m.unauthorized('$planCacheStats'));
      if (isTimeout(e)) throw asTmo(e, '$planCacheStats', o);
      if (!/planCacheStats|Unrecognized pipeline stage/i.test(String(e.message))) throw e;
    }
    if (stats) {
      cmdLine(o, "db.getSiblingDB(" + jsStr(d.getName()) + ").getCollection(" + jsStr(cn) + ").aggregate([{$planCacheStats: {}}])", out);
      for (var j = 0; j < stats.length; j++) {
        var x = stats[j];
        var plan = isDoc(x.cachedPlan) && typeof x.cachedPlan.stage === 'string' ? planSummaryOf(x.cachedPlan) : m.sbePlan;
        rows.push({
          hash: x.queryHash || x.planCacheShapeHash || '', planCacheKey: x.planCacheKey || '', active: x.isActive != null ? !!x.isActive : '',
          works: x.works != null ? toNum(x.works) : '', shape: shape(x.createdFromQuery), plan: plan || '',
          created: isDate(x.timeOfCreation) ? x.timeOfCreation : ''
        });
      }
    } else {
      cmdLine(o, "db.getSiblingDB(" + jsStr(d.getName()) + ").runCommand({planCacheListQueryShapes: " + jsStr(cn) + "}); each: planCacheListPlans", out);
      for (var ks = (runCmd(d, { planCacheListQueryShapes: cn }, o).shapes || []), k2 = 0; k2 < ks.length; k2++) {
        var sh = ks[k2];
        var pl = tryCmd(d, { planCacheListPlans: cn, query: sh.query, sort: sh.sort, projection: sh.projection }, o) || {};
        var best = (pl.plans || [])[0] || {}, st = isDoc(best.reason) ? best.reason.stats : null;
        rows.push({
          hash: sh.queryHash || '', planCacheKey: '', active: '', works: st && st.works != null ? toNum(st.works) : '',
          shape: shape(sh), plan: st ? planSummaryOf(st) : '', created: ''
        });
      }
    }
    if (hash) rows = rows.filter(function (r) { return String(r.hash).toUpperCase() === hash || String(r.planCacheKey).toUpperCase() === hash; });
    dropBlank(rows, ['hash', 'planCacheKey', 'active', 'created']);   // 3.6 / 4.0 没有这些（4.0 之前也没有 queryHash）
    rowsOut(rows, o, out);
    if (!rows.length && !hash) out.push(m.noPlanCache);
    emit(out);
  }

  // ─── 一键体检：把常见问题汇成一张表。每一项单独 try，查不了（如没权限）只把这一项标成 UNKNOWN；不适用的标 SKIP
  // mt.check() 的阈值：d 是默认值 [WARN, CRIT]，只有 WARN 的写 [WARN]；u 单位；low 越低越坏（其余越高越坏）
  var CHECK_TH = {
    lag: { d: [10, 60], u: 's' },
    oplog: { d: [24, 3], u: 'h', low: true },
    cacheUsed: { d: [90, 95], u: '%' },
    cacheDirty: { d: [10, 20], u: '%' },
    tickets: { d: [80, 95], u: '%' },
    queue: { d: [5, 50], u: 'n' },
    conns: { d: [80, 95], u: '%' },
    disk: { d: [80, 90], u: '%' },
    longOps: { d: [60, 600], u: 's' },
    txns: { d: [30], u: 's' },
    ttlOverdue: { d: [3600], u: 's' },
    frag: { d: [30], u: '%' },
    fragMinGB: { d: [1], u: 'GB' },
    cfgLag: { d: [30, 120], u: 's' },
    distLock: { d: [900, 3600], u: 's' }
  };
  // 检查用户给的阈值，返回 {键: [数字...]}；不对就抛出说明。keepNull：mt.config 里 null 表示恢复默认
  function thParse(src, name, lang, keepNull) {
    var th = L(lang).ck.th, out = {}, keys = Object.keys(CHECK_TH);
    if (src == null) return out;
    if (typeof src !== 'object' || Array.isArray(src)) throw new Error('mongotab: ' + th.notObj(name));
    for (var ks = Object.keys(src), i = 0; i < ks.length; i++) {
      var k = ks[i];
      var spec = CHECK_TH[k], v = src[k];
      if (!spec) throw new Error('mongotab: ' + th.unknown(k, keys));
      if (v === null || v === undefined) { if (keepNull) out[k] = null; continue; }
      var arr = Array.isArray(v) ? v : [v];
      if (arr.length !== spec.d.length) throw new Error('mongotab: ' + (spec.d.length === 2 ? th.pair(k, spec.d) : th.one(k, spec.d)));
      arr = arr.map(function (x) {
        var n = typeof x === 'number' ? x : toNum(x);
        if (typeof n !== 'number' || !isFinite(n) || n < 0 || typeof x === 'string' || typeof x === 'boolean') throw new Error('mongotab: ' + th.num(k));
        if (spec.u === '%' && n > 100) throw new Error('mongotab: ' + th.pct(k));
        return n;
      });
      if (arr.length === 2 && (spec.low ? arr[0] < arr[1] : arr[0] > arr[1])) throw new Error('mongotab: ' + th.order(k, spec.low));
      out[k] = arr;
    }
    return out;
  }
  // 生效的阈值：默认值 ← mt.config 的 checkThresholds ← 这次的 thresholds
  function thEffective(callTh) {
    var eff = {};
    for (var ks = Object.keys(CHECK_TH), i = 0; i < ks.length; i++) { var k = ks[i]; eff[k] = CHECK_TH[k].d.slice(); }
    Object.assign(eff, cfg.checkThresholds || {}, thParse(callTh, 'thresholds', cfg.lang, false));
    return eff;
  }
  function thText(k, v, lang) {
    var u = L(lang).ck.th.units[CHECK_TH[k].u];
    return v.join(' / ') + (u === '%' || !u ? u : ' ' + u);
  }
  // 秒数写成文字：整小时写小时，其余写秒（60 → 60 秒，3600 → 1 小时）
  function secText(sec, lang) {
    var u = L(lang).ck.th.units, zh = normLang(lang) === 'zh';
    return sec >= 3600 && sec % 3600 === 0 ? sec / 3600 + ' ' + (zh ? u.h : sec === 3600 ? 'hour' : 'hours') : sec + ' ' + (zh ? u.s : sec === 1 ? 'second' : 'seconds');
  }
  // mt.check() 在 mongos 上的“分片集群”领域。只用这个 mongos 自己的 serverStatus 和 connPoolStats：复制集监视器看到的
  // 各副本集成员，停掉的分片、配置服务器 0～10 ms 就显示 ok: false（3.6～8.0.4 实测），不连各分片。读配置服务器的只有
  // listShards、config.mongos、balancerStatus，都带 maxTimeMS；配置服务器的成员都连不上时不发（实测要等满 maxTimeMS），
  // 有一条超时后面的也不发。lastSeenConfigServerOpTime 是配置服务器的时间，和本机时间比：正常 1～6 秒，配置服务器停着时一秒一秒涨，
  // 两台机器的时钟差也算在里面。catalogCache 的计数是启动以来的（8.0 正常启动后就有刷新失败），只作参考，速率看 mt.status()。
  // c：a、o、ss、th、add、ckFail、get（测试钩子 _mongos 的取值）
  function checkSharding(c) {
    var a = c.a, o = c.o, ss = c.ss, th = c.th, add = c.add, ckFail = c.ckFail, get = c.get, ck = M().ck;
    var now = isDate(ss.localTime) ? ss.localTime.getTime() : Date.now();
    var sh = isDoc(ss.sharding) ? ss.sharding : {}, cs = String(sh.configsvrConnectionString || ''), slash = cs.indexOf('/');
    var cfgSet = slash > 0 ? cs.slice(0, slash) : '';
    var pool = null, poolErr = null;
    try { pool = get('pool', function () { return runCmd(a, { connPoolStats: 1 }); }); } catch (e) { poolErr = e; }
    var sets = pool && isDoc(pool.replicaSets) ? pool.replicaSets : null;
    var rsOf = function (name) {   // 一个副本集：几个成员、几个连得上、主节点
      var r = sets && sets[name];
      if (!isDoc(r) || !Array.isArray(r.hosts)) return null;
      var ok = r.hosts.filter(function (h) { return h && h.ok; }), p = ok.filter(function (h) { return h.ismaster; })[0];
      return { n: r.hosts.length, ok: ok.length, primary: p ? String(p.addr) : '' };
    };
    var cfgDown = false, stall = null, ms = maxT(o);
    var cfgRead = function (name, f) {
      if (cfgDown) throw new Error(ck.cfgSkip);
      if (stall) { var se = new Error(ck.stall(stall.mtName, stall.mtMs)); se.mtStall = true; throw se; }
      try { return f(); } catch (e) { e = asTmo(e, name, o); if (e && e.mtTimeout) stall = e; throw e; }
    };
    var withMs = function (cmd) { return ms ? Object.assign({}, cmd, { maxTimeMS: ms }) : cmd; };
    var cr = null;
    try {
      if (!cfgSet) throw new Error(ck.cfgNoSet);
      if (!sets) throw poolErr || new Error(ck.noMon(cfgSet));
      cr = rsOf(cfgSet);
      if (!cr) throw new Error(ck.noMon(cfgSet));
      cfgDown = cr.ok === 0;
      var lt = isDoc(sh.lastSeenConfigServerOpTime) ? sh.lastSeenConfigServerOpTime.ts : null, lag = null;
      if (lt != null) { var t = tsParts(lt)[0]; if (typeof t === 'number' && t > 0) lag = Math.max(0, Math.round(now / 1000 - t)); }
      var st = !cr.primary || lag != null && lag >= th.cfgLag[1] ? 'CRIT' : cr.ok < cr.n || lag != null && lag >= th.cfgLag[0] ? 'WARN' : 'OK';
      add('cfgsvr', st, ck.cfg(cfgSet, cr.ok, cr.n, cr.primary, lag == null ? null : durText(lag)), st === 'OK' ? '' : ck.adv.cfg);
    } catch (e) { ckFail('cfgsvr', e); }
    // 成员数取自复制集监视器（isMaster 的 hosts 和 passives），隐藏成员不在里面；能不能投票看不出来，到配置服务器上 mt.check() 看
    try {
      if (!cr) throw new Error(!cfgSet ? ck.cfgNoSet : !sets ? errText(poolErr || ck.noMon(cfgSet)) : ck.noMon(cfgSet));
      add('cfgMembers', cr.n < 3 ? 'WARN' : 'OK', ck.cfgMembers(cr.n, null), cr.n < 3 ? ck.adv.cfgMembers : '');
    } catch (e) { ckFail('cfgMembers', e); }
    // 分片：以 listShards 为准（副本集名在 host 的 / 前面），读不到时取 connPoolStats 里配置服务器以外的副本集
    try {
      var list = null, lsErr = null;
      try { list = cfgRead('listShards', function () { return get('listShards', function () { return runCmd(a, withMs({ listShards: 1 })).shards; }); }); } catch (e) { lsErr = e; }
      var shs = [], note = '';
      if (Array.isArray(list)) list.forEach(function (x) { var h = String(x.host || ''), i = h.indexOf('/'); shs.push({ id: String(x._id), set: i > 0 ? h.slice(0, i) : '' }); });
      else if (sets) { Object.keys(sets).forEach(function (k) { if (k !== cfgSet) shs.push({ id: k, set: k }); }); note = ck.shFromPool; }
      else throw lsErr || poolErr;
      var RANK = { OK: 0, UNKNOWN: 1, WARN: 2, CRIT: 3 }, worst = 'OK', bad = [];
      var mark = function (lv, txt) { bad.push(txt); if (RANK[lv] > RANK[worst]) worst = lv; };
      shs.forEach(function (x) {
        var r = x.set ? rsOf(x.set) : null;
        if (!r) mark('UNKNOWN', ck.shNoMon(x.id));
        else if (!r.ok) mark('CRIT', ck.shDown(x.id));
        else if (!r.primary) mark('CRIT', ck.shNoPrim(x.id));
        else if (r.ok < r.n) mark('WARN', ck.shPart(x.id, r.n - r.ok, r.n));
      });
      // 8.0 起配置服务器可以兼做分片（config shard），listShards 里的 _id 是 config：它的负载会影响元数据的读写
      var cfgShard = shs.some(function (x) { return x.id === 'config'; });
      if (cfgShard) note += ck.cfgShard;
      add('shards', worst === 'OK' && cfgShard ? 'INFO' : worst, ck.shards(shs.length, bad) + note, worst === 'OK' ? '' : worst === 'UNKNOWN' ? 'mt.pool()' : ck.adv.shards);
    } catch (e) { ckFail('shards', e); }
    try {
      var cc = isDoc(ss.shardingStatistics) && isDoc(ss.shardingStatistics.catalogCache) ? ss.shardingStatistics.catalogCache : null;
      if (!cc) throw new Error(ck.noSs('shardingStatistics.catalogCache'));
      var act = (toNum(cc.numActiveFullRefreshes) || 0) + (toNum(cc.numActiveIncrementalRefreshes) || 0), failed = toNum(cc.countFailedRefreshes) || 0;
      add('catalog', act || failed ? 'INFO' : 'OK', ck.catalog(act, toNum(cc.countStaleConfigErrors) || 0, failed, durText(Math.round((toNum(cc.totalRefreshWaitTimeMicros) || 0) / 1e6))), act || failed ? ck.adv.catalog : '');
    } catch (e) { ckFail('catalog', e); }
    // 其他 mongos：每个 mongos 每 10 秒在 config.mongos 里写一次 ping（实测）。1 分钟内的算在 ping；24 小时以内没 ping 的多半是停了；
    // 更早的多半是下线了、记录留着（不影响使用）。ping 是各 mongos 自己的时间
    try {
      var docs = cfgRead('find config.mongos', function () {
        return get('mongos', function () { return capCur(a.getSiblingDB('config').getCollection('mongos').find({}, { ping: 1, mongoVersion: 1 }).limit(1000), o).toArray(); });
      });
      if (!docs.length) throw new Error(ck.emptyMongos);
      var alive = 0, stale = [], old = 0, vers = [];
      docs.forEach(function (d) {
        var age = isDate(d.ping) ? (now - d.ping.getTime()) / 1000 : null;
        if (age != null && age < 60) { alive++; var v = String(d.mongoVersion || '?'); if (vers.indexOf(v) < 0) vers.push(v); }
        else if (age != null && age < 86400) stale.push(String(d._id) + ' ' + durText(Math.round(age)));
        else old++;
      });
      var rst = stale.length || vers.length > 1 ? 'WARN' : old ? 'INFO' : 'OK';
      add('routers', rst, ck.routers(alive, stale, old, vers), stale.length ? ck.adv.routers : vers.length > 1 ? ck.adv.routersVer : '');
    } catch (e) { ckFail('routers', e); }
    try {
      var b = cfgRead('balancerStatus', function () { return get('balancer', function () { return runCmd(a, withMs({ balancerStatus: 1 })); }); });
      var mode = String(b.mode || '?');
      add('balancer', mode === 'full' ? 'OK' : 'INFO', ck.bal(mode, !!b.inBalancerRound), mode === 'off' ? ck.adv.bal : '');
    } catch (e) { ckFail('balancer', e); }
    checkCfgDb({ a: a, o: o, th: th, add: add, ckFail: ckFail, get: get, now: now, ver: ss.version }, cfgRead);
  }
  // 直连配置服务器时 mt.check() 的“分片集群”领域：成员数、提交点（主节点上），config 库的元数据（主节点上）。
  // 返回超过 maxTimeMS 的那条错误（没有是 null），后面要读票据的项照 check() 的 stall 处理
  function checkCfg(c) {
    var a = c.a, o = c.o, ss = c.ss, th = c.th, add = c.add, ckFail = c.ckFail, get = c.get, ck = M().ck;
    var now = isDate(ss.localTime) ? ss.localTime.getTime() : Date.now(), r = ss.repl || {}, prim = !!(r.ismaster || r.isWritablePrimary);
    // 能投票的成员：votes 默认 1；配置服务器的副本集不能有仲裁节点
    try {
      var conf = c.rsConf && c.rsConf.config;
      if (!conf) throw new Error(c.rsConfErr || 'replSetGetConfig');
      var mem = conf.members || [], vote = mem.filter(function (x) { return x.votes == null || toNum(x.votes) > 0; }).length;
      add('cfgMembers', vote < 3 ? 'WARN' : 'OK', ck.cfgMembers(mem.length, vote), vote < 3 ? ck.adv.cfgMembers : '');
    } catch (e) { ckFail('cfgMembers', e); }
    // 提交点：主节点上 appliedOpTime 和 lastCommittedOpTime 的差。mongos 读元数据用 majority，元数据的写也要等 majority，
    // 提交点卡住时迁移、DDL 卡住，mongos 读到的是旧的。配置服务器一直有写入（mongos 每 10 秒写一次 config.mongos），没写入时两者相等
    try {
      if (!prim) add('cfgCommit', 'SKIP', ck.cfgOnPrim, '');
      else {
        var opt = (get('rsStatus', function () { return runCmd(a, { replSetGetStatus: 1 }); }) || {}).optimes || {};
        var sec = function (x) { var t = isDoc(x) ? tsParts(x.ts)[0] : null; return typeof t === 'number' && t > 0 ? t : null; };
        var ap = sec(opt.appliedOpTime), lc = sec(opt.lastCommittedOpTime);
        if (ap == null || lc == null) throw new Error(ck.noSs('optimes'));
        var lag = Math.max(0, ap - lc), st = lag >= th.cfgLag[1] ? 'CRIT' : lag >= th.cfgLag[0] ? 'WARN' : 'OK';
        add('cfgCommit', st, ck.cfgCommit(durText(lag)), st === 'OK' ? '' : ck.adv.cfgCommit);
      }
    } catch (e) { ckFail('cfgCommit', e); }
    if (!prim) {
      ['migrations', 'cfgMeta', 'distLocks'].forEach(function (k) { add(k, 'SKIP', ck.cfgOnPrimDb, ''); });
      return null;
    }
    var stall = null;
    var read = function (name, f) {
      if (stall) { var se = new Error(ck.stall(stall.mtName, stall.mtMs)); se.mtStall = true; throw se; }
      try { return f(); } catch (e) { e = asTmo(e, name, o); if (e && e.mtTimeout) stall = e; throw e; }
    };
    checkCfgDb({ a: a, o: o, th: th, add: add, ckFail: ckFail, get: get, now: now, ver: ss.version }, read);
    return stall;
  }
  // 从新往旧读 config 库里按时间写入的 capped 集合（changelog 200 MB、actionlog 20 MB）。它们只有 _id 索引（3.6～8.0.4 实测），
  // 按 time 过滤或排序都要扫整个集合。这里按 $natural 倒着读（写入的先后），过滤条件是“要的 what”或者“比 since 早 SKEW 以上”：
  // 后一种是哨兵，读到第一条就停、关掉游标，服务端最多多扫一批。各进程用自己的时钟写 time，写入先后和 time 可能差几秒，
  // 所以哨兵比 since 再早 60 秒，返回的只留 since 之后的。what：要的类型；proj 要含 time、what。
  // 返回 {docs（从新到旧）, capped}：区间里超过 max 条时停下，留下最新的 max 条。超时等失败抛出
  function cfgTail(cdb, coll, what, since, max, o, proj) {
    var SKEW = 60000, docs = [], capped = false, done = false, id = 0;
    var cmd = { find: coll, filter: { $or: [{ what: { $in: what } }, { time: { $lt: new Date(since - SKEW) } }] }, sort: { $natural: -1 }, batchSize: 1000 };
    if (proj) cmd.projection = proj;
    try {
      for (var r = runCmd(cdb, cmd, o), bt = r.cursor.firstBatch || []; ;) {
        id = r.cursor.id;
        for (var i = 0; i < bt.length && !done; i++) {
          var t = isDate(bt[i].time) ? bt[i].time.getTime() : null;
          if (t !== null && t < since - SKEW) done = true;
          else if (t === null || t < since || what.indexOf(bt[i].what) < 0) continue;
          else if (docs.length >= max) { capped = true; done = true; }
          else docs.push(bt[i]);
        }
        if (done || !toNum(id)) break;
        r = runCmd(cdb, { getMore: id, collection: coll, batchSize: 1000 });
        bt = r.cursor.nextBatch || [];
      }
    } finally {   // 读完时 id 是 0；中途停下或出错时关掉游标
      if (toNum(id)) attempt(rawCmd, cdb, { killCursors: coll, cursors: [id] });
    }
    return { docs: docs, capped: capped };
  }
  // config 库的元数据（经 mongos，或直连配置服务器的主节点）：近 24 小时的迁移、元数据规模、分布式锁。
  // read(name, f)：经 mongos 时是 cfgRead（配置服务器都连不上时不发，有一条超时后不再发）；直连时一样，只是没有“连不上”。
  // c：a、o、th、add、ckFail、get、now（毫秒）、ver（服务端版本）
  function checkCfgDb(c, read) {
    var a = c.a, o = c.o, th = c.th, add = c.add, ckFail = c.ckFail, get = c.get, now = c.now, ck = M().ck, cdb = a.getSiblingDB('config');
    // 迁移：结果记在源分片写的 moveChunk.from（note 是 success 或 aborted）和 moveChunk.error，和 mt.balancer() 一样算
    try {
      var MAXE = 20000, tl = read('find config.changelog', function () {
        return get('changelog', function () { return cfgTail(cdb, 'changelog', ['moveChunk.from', 'moveChunk.error'], now - 86400000, MAXE, o, { time: 1, what: 1, ns: 1, 'details.note': 1, 'details.errmsg': 1 }); });
      });
      var n = 0, bad = 0, last = '';
      tl.docs.forEach(function (e) {
        var d = e.details || {};
        if (e.what === 'moveChunk.error') { n++; bad++; if (!last) last = String(d.errmsg || 'error'); }
        else if (e.what === 'moveChunk.from') { n++; if (d.note !== 'success') { bad++; if (!last) last = String(d.errmsg ? (d.note ? d.note + ': ' : '') + d.errmsg : d.note || ''); } }
      });
      if (last.length > 60) last = last.slice(0, 57) + '...';
      var oldest = tl.docs.length ? tl.docs[tl.docs.length - 1].time : null;
      var part = tl.capped && isDate(oldest) ? durText(Math.round((now - oldest.getTime()) / 1000)) : null;
      add('migrations', bad ? 'WARN' : tl.capped ? 'INFO' : 'OK', ck.migr(n, bad, last, part) + (tl.capped ? ck.semi + ck.migrCut(MAXE) : ''), bad ? ck.adv.migrations : '');
    } catch (e) { ckFail('migrations', e); }
    // 规模：chunks、collections 的条数，changelog 用了多少，都来自 collStats（元数据，不扫集合；经 mongos 和直连都是 1～4 ms，3.6～8.0.4 实测）。块多到多少会出问题没有依据，只列出来
    try {
      var cs = function (n) { return read('collStats config.' + n, function () { return get('cs_' + n, function () { return runCmd(cdb, { collStats: n }, o); }); }); };
      var ch = cs('chunks'), co = cs('collections'), cl = cs('changelog');
      add('cfgMeta', 'INFO', ck.cfgMeta(toNum(ch.count), sizeText(toNum(ch.size)), toNum(co.count), sizeText(toNum(cl.size)), cl.maxSize ? sizeText(toNum(cl.maxSize)) : ''), '');
    } catch (e) { ckFail('cfgMeta', e); }
    // 分布式锁（3.6～6.0 在 config.locks，state 0 是没人持有；7.0 起没有这两个集合）。state 上有索引 {state: 1, process: 1}。
    // 持有者每 30 秒在 config.lockpings 里 ping 一次（4.0 实测），持有和 ping 都过了 distLock 的 WARN 线的写出来。when、ping 是各进程自己的时间
    try {
      if (verAtLeast(c.ver, 7, 0)) add('distLocks', 'SKIP', ck.noLocks, '');
      else {
        var held = read('find config.locks', function () {
          return get('locks', function () { return runCmd(cdb, { find: 'locks', filter: { state: { $ne: 0 } }, projection: { state: 1, process: 1, when: 1 }, limit: 100, singleBatch: true }, o).cursor.firstBatch; });
        }) || [];
        var procs = [];
        held.forEach(function (l) { var p = String(l.process); if (procs.indexOf(p) < 0) procs.push(p); });
        var pings = procs.length ? read('find config.lockpings', function () {
          return get('lockpings', function () { return runCmd(cdb, { find: 'lockpings', filter: { _id: { $in: procs } }, limit: 100, singleBatch: true }, o).cursor.firstBatch; });
        }) || [] : [];
        var pingOf = {}, longest = -1, top = null, gone = [];
        pings.forEach(function (p) { pingOf[String(p._id)] = p.ping; });
        held.forEach(function (l) {
          var age = isDate(l.when) ? Math.max(0, Math.round((now - l.when.getTime()) / 1000)) : 0, pg = pingOf[String(l.process)];
          if (age > longest) { longest = age; top = l; }
          // 锁和 ping 都超过 WARN 线才写。lockpings 里没有它不算：均衡器没开过时 ConfigServer 不写 lockpings（3.6、4.0 实测）
          if (age >= th.distLock[0] && isDate(pg) && now - pg.getTime() > th.distLock[0] * 1000 && gone.indexOf(String(l.process)) < 0) gone.push(String(l.process));
        });
        var lst = !held.length ? 'OK' : longest >= th.distLock[1] ? 'CRIT' : longest >= th.distLock[0] ? 'WARN' : 'OK';
        add('distLocks', lst, ck.locks(held.length, top ? durText(longest) + ' ' + String(top._id) : '', gone), lst === 'OK' ? '' : ck.adv.distLocks);
      }
    } catch (e) { ckFail('distLocks', e); }
  }
  function check(opts) {
    var o = dbaOpts(opts), out = [], m = M(), ck = m.ck, a = admin();
    if (!(opts && typeof opts === 'object' && opts.maxCol != null)) o.maxCol = 64;   // 建议和测到的值比较长，默认放宽
    var th;
    try { th = thEffective(o.thresholds); } catch (e) { fail(String(e.message).replace(/^mongotab: /, '')); }
    var thChanged = Object.keys(CHECK_TH).filter(function (k) { return th[k].join() !== CHECK_TH[k].d.join(); })
      .map(function (k) { return k + ' ' + thText(k, th[k], cfg.lang); });
    // 领域：{domain: 'replication'} 或 'concurrency,storage' 只看这些领域；名字不对在发任何请求之前报错。
    // 没选 collections 时不做逐个集合的遍历（和 quick 一样）；选了它照样受 quick、压力保护、文件数保护和预算的限制
    var grouped = o.group !== false, doms = o.domain == null || o.domain === '' ? null : splitList(o.domain);
    var domKeys = CHECK_DOMAINS.map(function (d) { return d[0]; });
    if (doms) for (var di = 0; di < doms.length; di++) if (domKeys.indexOf(doms[di]) < 0) fail(ck.badDomain(doms[di], domKeys));
    // mongos 上只看这个 mongos 和它看到的集群（checkSharding），不进各分片；mongod 才有的项不出现，表头下一行写明。
    // _mongos 是测试钩子：{ss, pool, listShards, mongos, balancer, log, ops}，给了的就不向服务器要（值是 Error 时当作失败）
    // _cfg 是同样的测试钩子，当作配置服务器：{ss, rsConf, rsStatus, changelog, cs_chunks / cs_collections / cs_changelog, locks, lockpings}
    var inj = isDoc(o._mongos) ? o._mongos : isDoc(o._cfg) ? o._cfg : null;
    var get = function (k, f) { if (inj && k in inj) { var v = inj[k]; if (v instanceof Error) throw v; return v; } return f(); };
    var onMongos = isDoc(o._mongos) ? true : !isDoc(o._cfg) && helloDoc(a).msg === 'isdbgrid';
    var wantColl = !onMongos && (!doms || doms.indexOf('collections') >= 0);
    var maxColls = toNum(o.maxColls) || 0, budgetMs = toNum(o.budgetMs) || 0;   // 0 = 不限；默认见 mt.config()
    cmdLine(o, onMongos ? 'serverStatus, connPoolStats, getLog, $currentOp {localOps: true}; config servers: listShards, config.mongos, balancerStatus, config.changelog (newest first), collStats config.*, config.locks / lockpings'
      : 'serverStatus, currentOp, replSetGetStatus, getLog, getParameter' + (o.quick || !wantColl ? '' : '; per collection (maxColls ' + maxColls + ', budgetMs ' + budgetMs + '): getIndexes, $collStats, $indexStats'), out);
    var rows = [], counts = {};
    var stOf = {};   // 每一项的状态，按键：压力大时跳过逐个集合的检查要用
    var notRun = {};   // 没执行而写成 SKIP 的（quick、压力保护），和“不适用”的 SKIP 分开
    var add = function (key, status, value, advice) { stOf[key] = status; rows.push({ _k: key, check: ck.names[key], status: status, value: value == null ? '' : String(value), advice: advice || '' }); };
    // 每一项单独 try：查不了只把这一项标成 UNKNOWN（不适用的是 SKIP），其他项照常
    var ckFail = function (key, e) {
      if (e && e.mtTimeout) add(key, 'UNKNOWN', ck.tmo(e.mtName, e.mtMs), ck.adv.stall);
      else if (e && e.mtStall) add(key, 'UNKNOWN', e.message, ck.adv.stall);
      else add(key, e && e.mtSkip ? 'SKIP' : 'UNKNOWN', errText(e).slice(0, 80), '');
    };
    // 要读票据的命令（读 oplog、列库、profile、逐个集合）有一条超时，后面的多半也一样：不再一条条等，直接标 UNKNOWN
    var stall = null, stallErr = function () { var e = new Error(ck.stall(stall.mtName, stall.mtMs)); e.mtStall = true; return e; };
    var na = function (msg) { var e = new Error(msg); e.mtSkip = true; throw e; };   // 这一项不适用
    // 逐库 / 逐集合的检查：没查全时，有发现照常报并附上覆盖情况；什么都没发现就是 UNKNOWN，不能说 OK
    // spec：kinds 依赖哪些种类的数据（见 missed），n 应该查几个，scope 只算哪些 ns 的失败，dbUnit 单位是库
    var newTrack = function () { return newTrackOf(o); };
    var withTrack = function (tk) { return Object.assign({}, o, { track: tk }); };
    var finish = function (key, tk, spec, status, value, advice) {
      var badNs = {}, sep = normLang(cfg.lang) === 'zh' ? '；' : '; ';
      for (var i = 0; i < spec.kinds.length; i++) {
        var k = spec.kinds[i];
        if (k === 'list') continue;
        var b = tk.bad[k] || {};
        for (var ks = Object.keys(b), j = 0; j < ks.length; j++) { var ns = ks[j]; if ((!spec.scope || spec.scope(ns)) && !(ns in badNs)) badNs[ns] = b[ns]; }
      }
      var bad = Object.keys(badNs), lb = tk.bad.list || {}, dbs = spec.kinds.indexOf('list') >= 0 ? Object.keys(lb) : [], notes = [];
      if (bad.length || dbs.length) notes.push(ck.partial(spec.n - bad.length, spec.n, bad.length, dbs.length, spec.dbUnit));
      if (tk.limited) notes.push(ck.limited(tk.limited.seen, totText(tk, tk.limited.total), tk.limited.why));
      if (tk.enumCut) notes.push(ck.enumCut(tk.enumCut));
      if (!notes.length) return add(key, status, value, advice);
      var first = bad.length ? bad[0] + ': ' + badNs[bad[0]] : dbs.length ? dbs[0] + ': ' + lb[dbs[0]] : tk.limited && tk.limited.files ? ck.adv.limitedFiles : tk.limited && tk.limited.stall ? ck.adv.stall : ck.adv.limited;   // 只是没列全时也是调大 budgetMs
      if (status === 'OK') add(key, 'UNKNOWN', notes.join(sep), first.slice(0, 80));
      else add(key, status, value + sep + notes.join(sep), advice);
    };
    var level = function (v, warn, crit, higherWorse) {
      if (higherWorse === false) return v <= crit ? 'CRIT' : v <= warn ? 'WARN' : 'OK';
      return v >= crit ? 'CRIT' : v >= warn ? 'WARN' : 'OK';
    };
    var ss = get('ss', function () { return runCmd(a, { serverStatus: 1 }); });
    if (typeof o._ssMod === 'function') ss = o._ssMod(ss);   // 测试用：改掉 serverStatus 里的字段
    var engNa = pressureNa(ss, {}).engine;   // 引擎不是 WiredTiger（比如 mmapv1）：缓存、票据不适用；是 WiredTiger 却拿不到的是 UNKNOWN
    var hello = onMongos ? {} : helloDoc(a), isRs = !!hello.setName || isDoc(o._cfg);
    // 配置服务器：副本集配置里 configsvr: true（3.6～8.0.4 实测都有）；读不到配置时看启动参数的 clusterRole
    var rsConf = null, rsConfErr = null;
    if (isRs && !onMongos) try { rsConf = get('rsConf', function () { return runCmd(a, { replSetGetConfig: 1 }); }); } catch (e) { rsConfErr = errText(e); }
    var isCfg = false;
    if (isRs && !onMongos) {
      if (isDoc(o._cfg)) isCfg = true;
      else if (rsConf && rsConf.config) isCfg = !!rsConf.config.configsvr;
      else { var clo = attempt(rawCmd, a, { getCmdLineOpts: 1 }); isCfg = !!(clo && clo.parsed && isDoc(clo.parsed.sharding) && clo.parsed.sharding.clusterRole === 'configsvr'); }
    }
    // mongos 上 $currentOp 只看这个 mongos 自己（localOps，4.0 起；分片停着时也是几毫秒返回，4.2 / 8.0.4 实测）；3.6 的 mongos 不支持，不查
    var msOld = onMongos && !verAtLeast(ss.version, 4, 0);
    // 服务端只取下面几项用得到的：运行超过 longOps 阈值的、在等锁的、带事务的（空闲事务在 idleSessions 里）、建索引的。
    // 心跳和内部线程只在 longOps / lockWait 里排除（clientOps），不套到事务和建索引上
    var opsQ = opQ(o, { idle: false, sess: true, local: onMongos, match: [{ $or: [{ active: true, secs_running: { $gte: th.longOps[0] } }, { waitingForLock: true },
      { transaction: { $exists: true } }, { msg: { $regex: 'index build', $options: 'i' } }] }] });
    // $currentOp 失败时记下真实的错误（超时、没权限、8.0 的 mongos 在配置服务器停着时也会失败），依赖它的几项标 UNKNOWN 并写上它
    var ops = {}, opsErr = null;
    if (!msOld) try { ops = get('ops', function () { return curOps(a, true, o, opsQ); }) || {}; } catch (e) { opsErr = asTmo(e, '$currentOp', o); }
    var inprog = ops.inprog || [];
    var needOps = function () { if (opsErr) throw opsErr; if (!Array.isArray(ops.inprog)) throw new Error(m.unauthorized('currentOp')); };
    // $currentOp 截断了：有发现的照常报并附上说明；什么都没发现就是 UNKNOWN，不能说 OK
    var opAdd = function (key, status, value, advice) {
      if (!ops.partial) return add(key, status, value, advice);
      if (status === 'OK') return add(key, 'UNKNOWN', opPart(ops.partial), '');
      add(key, status, value + (normLang(cfg.lang) === 'zh' ? '；' : '; ') + opPart(ops.partial), advice);
    };   // currentOp 失败时，依赖它的几项标 UNKNOWN
    var r = ss.repl;
    headOut({ host: ss.host, version: ss.version,
      role: onMongos ? 'mongos' : (!r ? 'standalone' : (r.ismaster || r.isWritablePrimary) ? 'PRIMARY' : r.secondary ? 'SECONDARY' : 'OTHER') + (r && r.setName ? ' (' + r.setName + ')' : ''),
      uptime: durText(ss.uptime) }, Object.assign({}, o, { cols: null, exclude: null }), out);
    if (onMongos) {
      out.push(ck.scopeMs);
      checkSharding({ a: a, o: o, ss: ss, th: th, add: add, ckFail: ckFail, get: get });
    } else if (isCfg) {
      cmdLine(o, 'config server: replSetGetConfig; on the primary: config.changelog (newest first), collStats config.chunks / collections / changelog, config.locks / lockpings', out);
      out.push(ck.scopeCfg);
      stall = checkCfg({ a: a, o: o, ss: ss, th: th, add: add, ckFail: ckFail, get: get, rsConf: rsConf, rsConfErr: rsConfErr }) || stall;
    }

    try {
      var lines = get('log', function () { return runCmd(a, { getLog: 'startupWarnings' }).log; }) || [], warns = [];
      for (var i = 0; i < lines.length; i++) {
        var l = lines[i];
        var x = logLine(l);
        if (!x) continue;
        if (x.json ? /^[WEF]/.test(String(x.sev)) : /WARNING/.test(x.msg)) warns.push(x.msg.replace(/^\*+\s*WARNING:\s*/, ''));
      }
      add('startup', warns.length ? 'WARN' : 'OK', warns.length ? ck.n(warns.length) + (normLang(cfg.lang) === 'zh' ? '：' : ': ') + (warns[0].length > 60 ? warns[0].slice(0, 57) + '...' : warns[0]) : ck.none, warns.length ? 'mt.log({startup: true})' : '');
    } catch (e) { ckFail('startup', e); }
    if (!onMongos) {
      // fsyncLock 只在 currentOp 命令结果的顶层：用一个匹配不到任何操作的过滤条件，结果很小
      try {
        var fl = runCmd(a, { currentOp: 1, opid: -1 }).fsyncLock;
        add('fsync', fl ? 'CRIT' : 'OK', fl ? ck.locked : ck.unlocked, fl ? ck.adv.fsync : '');
      } catch (e) { ckFail('fsync', e); }
      try {
        var p = runCmd(a, { getParameter: 1, featureCompatibilityVersion: 1 }).featureCompatibilityVersion;
        var f = String(isDoc(p) ? p.version : p), v = String(ss.version).split('.').slice(0, 2).join('.');
        add('fcv', f === v ? 'OK' : 'WARN', ck.fcv(f, v), f === v ? '' : ck.adv.fcv);
      } catch (e) { ckFail('fcv', e); }
    }
    if (isRs) {
      var st = attempt(runCmd, a, { replSetGetStatus: 1 });
      try {
        if (!st) throw new Error('replSetGetStatus');
        var bad = (st.members || []).filter(function (x) { return x.health !== 1 || !/^(PRIMARY|SECONDARY|ARBITER)$/.test(x.stateStr); })
          .map(function (x) { return x.name + ' (' + x.stateStr + ')'; });
        add('members', bad.length ? 'CRIT' : 'OK', ck.members((st.members || []).length, bad), 'mt.repl()');
      } catch (e) { ckFail('members', e); }
      try {
        if (!st) throw new Error('replSetGetStatus');
        var ms = st.members || [], opt = function (x) { return isDate(x.optimeDate) && x.optimeDate.getTime() > 0 ? x.optimeDate.getTime() : null; };
        var ref = null, worst = 0, who = '';
        // 延迟成员（secondaryDelaySecs，5.0 之前叫 slaveDelay）本来就落后设定的时间：只算超出设定的部分
        var delays = {}, rcm = (((attempt(rawCmd, a, { replSetGetConfig: 1 }) || {}).config || {}).members || []);
        for (var di = 0; di < rcm.length; di++) { var dl = toNum(rcm[di].secondaryDelaySecs != null ? rcm[di].secondaryDelaySecs : rcm[di].slaveDelay) || 0; if (dl > 0) delays[rcm[di].host] = dl; }
        var pm = rsPrimary(ms); if (pm && opt(pm)) ref = opt(pm);
        if (ref === null) ms.forEach(function (x) { if (opt(x) && (ref === null || opt(x) > ref)) ref = opt(x); });
        for (var j = 0; j < ms.length; j++) {
          var x2 = ms[j], lagMs = x2.state === 2 && opt(x2) !== null ? ref - opt(x2) - (delays[x2.name] || 0) * 1000 : 0;
          if (lagMs > worst) { worst = lagMs; who = x2.name + (delays[x2.name] ? ', ' + ck.delayed(durText(delays[x2.name])) : ''); }
        }
        var secs = Math.round(worst / 1000);
        add('lag', level(secs, th.lag[0], th.lag[1]), durText(secs) + (who ? ' (' + who + ')' : '') + (Object.keys(delays).length ? ' ' + ck.lagDelayed : ''), 'mt.repl()');
      } catch (e) { ckFail('lag', e); }
      try {
        var oc = curDb().getSiblingDB('local').getCollection('oplog.rs');
        var first = capCur(oc.find({}, { ts: 1 }).sort({ $natural: 1 }).limit(1), o).toArray()[0], last = capCur(oc.find({}, { ts: 1 }).sort({ $natural: -1 }).limit(1), o).toArray()[0];
        if (!first || !last) throw new Error(m.noOplog);
        var hours = (tsDate(last.ts).getTime() - tsDate(first.ts).getTime()) / 3600000;
        // 没写满时窗口还会变长，按估算的写满后能覆盖多久判断（见 oplogEst）；时间太短估不出时只是 INFO
        var ocs = collStats(curDb().getSiblingDB('local'), 'oplog.rs', o) || {}, omax = toNum(ocs.maxSize), oused = toNum(ocs.size);
        var fill = omax > 0 && oused != null ? oused / omax : null, est = oplogEst(hours * 3600, fill);
        if (fill != null && fill < 0.9 && est == null) add('oplog', 'INFO', ck.oplogShort(durText(hours * 3600), pctText(oused, omax)), 'mt.oplog()');
        else {
          var lv = level((est != null ? est : hours * 3600) / 3600, th.oplog[0], th.oplog[1], false);
          add('oplog', lv, est != null ? ck.oplogEst(durText(hours * 3600), durText(est), pctText(oused, omax)) : durText(hours * 3600) + ' (' + hours.toFixed(2) + ' h)', lv === 'OK' ? 'mt.oplog()' : ck.adv.oplog);
        }
      } catch (e) { e = asTmo(e, 'find local.oplog.rs', o); if (e.mtTimeout) stall = stall || e; ckFail('oplog', e); }
    } else if (!onMongos) {
      for (var list = ['members', 'lag', 'oplog'], k2 = 0; k2 < list.length; k2++) { var k = list[k2]; add(k, 'SKIP', ck.notRs, ''); }
    }
    if (!onMongos) {
      try {
        var wc = (ss.wiredTiger || {}).cache || {}, used = toNum(wc['bytes currently in the cache']), max = toNum(wc['maximum bytes configured']);
        if (!max) { if (engNa) na(ck.noWt); throw new Error(ck.noSs('wiredTiger.cache')); }
        add('cacheUsed', level(used / max * 100, th.cacheUsed[0], th.cacheUsed[1]), pctText(used, max) + ' (' + sizeText(used) + ' / ' + sizeText(max) + ')', 'mt.cache()');
      } catch (e) { ckFail('cacheUsed', e); }
      try {
        var wc = (ss.wiredTiger || {}).cache || {}, dirty = toNum(wc['tracked dirty bytes in the cache']), max = toNum(wc['maximum bytes configured']);
        if (!max) { if (engNa) na(ck.noWt); throw new Error(ck.noSs('wiredTiger.cache')); }
        add('cacheDirty', level(dirty / max * 100, th.cacheDirty[0], th.cacheDirty[1]), pctText(dirty, max) + ' (' + sizeText(dirty) + ')', 'mt.status()');
      } catch (e) { ckFail('cacheDirty', e); }
      var ct = (ss.queues && ss.queues.execution) || (ss.wiredTiger || {}).concurrentTransactions;   // 8.0 起在 queues.execution；7.0 起改成动态的，可能没有
      if (isDoc(ct) && isDoc(ct.read) && isDoc(ct.write) && toNum(ct.read.totalTickets)) {
        try {
          var rp = toNum(ct.read.out) / toNum(ct.read.totalTickets) * 100, wp = toNum(ct.write.out) / toNum(ct.write.totalTickets) * 100;
          add('tickets', level(Math.max(rp, wp), th.tickets[0], th.tickets[1]), 'read ' + toNum(ct.read.out) + '/' + toNum(ct.read.totalTickets) + ', write ' + toNum(ct.write.out) + '/' + toNum(ct.write.totalTickets), 'mt.ps()');
        } catch (e) { ckFail('tickets', e); }
      } else try { if (engNa) na(ck.noWt); throw new Error(ck.noSs('tickets')); } catch (e) { ckFail('tickets', e); }
      try {
        var q = isDoc(ss.globalLock) && isDoc(ss.globalLock.currentQueue) ? ss.globalLock.currentQueue : null;
        if (!q) throw new Error(ck.noSs('globalLock.currentQueue'));
        var n = (toNum(q.readers) || 0) + (toNum(q.writers) || 0);
        add('queue', level(n, th.queue[0], th.queue[1]), 'readers ' + (toNum(q.readers) || 0) + ', writers ' + (toNum(q.writers) || 0), 'mt.locks()');
      } catch (e) { ckFail('queue', e); }
    }
    try {
      var c = isDoc(ss.connections) ? ss.connections : {}, cur = toNum(c.current) || 0, all = cur + (toNum(c.available) || 0);
      if (c.current == null || !all) throw new Error(ck.noSs('connections'));
      add('conns', level(all ? cur / all * 100 : 0, th.conns[0], th.conns[1]), cur + ' / ' + all + ' (' + pctText(cur, all) + ')', 'mt.conns()');
    } catch (e) { ckFail('conns', e); }
    if (!onMongos) {
      // 数据目录所在文件系统的使用率（dbStats 的 fsUsedSize / fsTotalSize，3.6 起）；日志、journal 放在别的盘上时不在这里
      try {
        var dsx = runCmd(a, { dbStats: 1 }, o), fu = toNum(dsx.fsUsedSize), ft = toNum(dsx.fsTotalSize);
        if (!ft) na(ck.noFs);
        add('disk', level(fu / ft * 100, th.disk[0], th.disk[1]), pctText(fu, ft) + ' (' + sizeText(fu) + ' / ' + sizeText(ft) + ')', 'mt.dbs()');
      } catch (e) { ckFail('disk', e); }
    }
    var clientOps = inprog.filter(function (op) {
      var c = op.command || {};
      return (op.client || op.client_s) && !isSelfOp(c) && !isHeartbeat(c);
    });
    if (msOld) add('longOps', 'SKIP', ck.noLocalOps, '');
    else try {
      needOps();
      var long = clientOps.filter(function (op) { return op.active && toNum(op.secs_running) >= th.longOps[0]; });
      var max = long.reduce(function (mx, op) { return Math.max(mx, toNum(op.secs_running)); }, 0);
      opAdd('longOps', long.length ? (max >= th.longOps[1] ? 'CRIT' : 'WARN') : 'OK', ck.longOps(long.length, durText(max), secText(th.longOps[0], cfg.lang)), long.length ? 'mt.ps({secs: ' + th.longOps[0] + '})' : '');
    } catch (e) { ckFail('longOps', e); }
    if (!onMongos) try {
      needOps();
      var n = clientOps.filter(function (op) { return op.waitingForLock; }).length;
      opAdd('lockWait', n ? 'WARN' : 'OK', ck.count(n), n ? 'mt.locks()' : '');
    } catch (e) { ckFail('lockWait', e); }
    if (onMongos && !verAtLeast(ss.version, 4, 2)) add('txns', 'SKIP', ck.noTxnMs, '');
    else try {
      needOps();
      var seen = {}, long = [];
      for (var i = 0; i < inprog.length; i++) {
        var op = inprog[i];
        var t = op.transaction;
        if (!isDoc(t)) continue;
        var key = (op.lsid && op.lsid.id != null ? valText(op.lsid.id, true, o) : '') + '#' + valText((t.parameters || {}).txnNumber, true, o);
        var secs = (toNum(t.timeOpenMicros) || 0) / 1e6;
        if (!seen[key] && secs >= th.txns[0]) long.push(secs);
        seen[key] = true;
      }
      var max = long.reduce(function (mx, x) { return Math.max(mx, x); }, 0);
      opAdd('txns', long.length ? 'WARN' : 'OK', ck.txns(long.length, durText(max), secText(th.txns[0], cfg.lang)), long.length ? 'mt.txns({secs: ' + th.txns[0] + '})' : '');
    } catch (e) { ckFail('txns', e); }
    if (!onMongos) try {
      needOps();
      var keys = {};
      for (var j = 0; j < inprog.length; j++) { var op = inprog[j]; if (/index build/i.test(String(op.msg || ''))) keys[buildNs(op) + '|' + pluck(((op.command || {}).indexes || []), 'name').join(',')] = true; }
      var n = Object.keys(keys).length;
      opAdd('builds', n ? 'INFO' : 'OK', ck.count(n), n ? 'mt.builds()' : '');
    } catch (e) { ckFail('builds', e); }
    if (!onMongos) try {
      var on = runCmd(a, { getParameter: 1, ttlMonitorEnabled: 1 }).ttlMonitorEnabled;
      add('ttlMon', on === false ? 'WARN' : 'OK', on === false ? ck.stopped : ck.running, on === false ? ck.adv.ttlMon : '');
    } catch (e) { ckFail('ttlMon', e); }
    // 列不出库时，逐库的检查都是 UNKNOWN，不能当成“没有用户库”
    var dbsList = [], dbsErr = stall ? stallErr() : null;
    if (!stall && !onMongos) try { dbsList = userDbs({ d: null, opts: o }); } catch (e) { dbsErr = e; if (e.mtTimeout) stall = e; }
    var needDbs = function () { if (dbsErr !== null) throw dbsErr; };
    // 4.4 之前 profile 命令要拿库锁，可能让写入排队（见 profGuard）：mt.check() 不查，留给 mt.profile()
    if (onMongos) { /* mongos 上没有 profiler 级别（不适用） */ } else if (!verAtLeast(ss.version, 4, 4)) add('profiler', 'SKIP', ck.profOld, 'mt.profile()');
    else try {
      needDbs();
      var tk = newTrack(), to = withTrack(tk), l2 = [];
      dbsList.forEach(function (d) {
        if (tk.stall) { missed(to, 'prof', d.getName(), tk.stall); return; }
        var p = tracked(to, 'prof', d.getName(), function () {
          var r = rawCmd(d, { profile: -1 }, o);
          if (!r || !r.ok) throw new Error(r && r.errmsg || 'profile');
          return r;
        });
        if (p && p.was === 2) l2.push(d.getName());
      });
      if (tk.stall) stall = stall || tk.stall;
      finish('profiler', tk, { kinds: ['prof'], n: dbsList.length, dbUnit: true }, l2.length ? 'WARN' : 'OK', ck.level2(l2), l2.length ? ck.adv.profiler : '');
    } catch (e) { ckFail('profiler', e); }
    // 缓存、票据、等锁队列、连接数有 CRIT 时服务器已经很吃力：默认跳过逐个集合的检查，{ignorePressure: true}（旧的名字 deep）照样做
    // 适用的几项全是 UNKNOWN 时看不出压力，和压力保护一样按 CRIT 处理（hotUnk）
    var pUse = PRESSURE_KEYS.filter(function (k) { return k in stOf && stOf[k] !== 'SKIP'; });
    var hotUnk = pUse.length > 0 && pUse.every(function (k) { return stOf[k] === 'UNKNOWN'; });
    var hot = o.quick || !wantColl || o.deep || o.ignorePressure === true ? [] : hotUnk ? pUse : PRESSURE_KEYS.filter(function (k) { return stOf[k] === 'CRIT'; });
    var scanNote = '', cov = null;   // cov：逐个集合的遍历查了几个、一共几个
    if (!o.quick && wantColl && !hot.length && stall) {
      for (var sk = ['ttlOverdue', 'dupIdx', 'unusedIdx', 'frag'], si0 = 0; si0 < sk.length; si0++) ckFail(sk[si0], stallErr());
      scanNote = ' ' + ck.stalled;
    } else if (!o.quick && wantColl && !hot.length) {
      // 逐个集合的四项共用一次遍历：每个集合 getIndexes、$collStats 各查一次，$indexStats 只在运行满 7 天时查；
      // 超过 maxColls 个集合或 budgetMs 毫秒就停下，没查到的算没查全
      var young = toNum(ss.uptime) < 7 * 86400, perColl = ['ttlOverdue', 'dupIdx', 'unusedIdx', 'frag'];
      var tk = newTrack(), to = withTrack(tk), cnt = { ttl: 0, idx: 0, all: 0 };
      var ttlRowsAll = [], addTtl = ttlAdder(ttlRowsAll), dup = [], unused = [], reuse = 0, fragTotal = 0, inv = null;
      try {
        needDbs();
        inv = inventory(dbsList, to);
        // 配置服务器上只有 admin、config、local，逐个集合的检查不看这三个库：不写成“查了 0/0 个、OK”。8.0 的 config shard 有用户集合，照常查
        if (isCfg && !inv.length && !tk.limited && !tk.enumCut && !Object.keys(tk.bad.list || {}).length) { var ne = new Error(ck.noUserColl); ne.mtSkip = true; throw ne; }
        if (!young) to.shardKeys = shardKeyMap();
        var go = walker(to, inv.length);   // 停下时原因记在 tk.limited
        for (var i = 0; i < inv.length; i++) {
          if (!go(i)) break;
          var cc = collCtx(inv[i], to);
          cnt.all++;
          if (ttlScope(cc)) { cnt.ttl++; ttlRows(cc, addTtl, to); }
          if (idxScope(cc)) {
            cnt.idx++;
            dupRows(cc, dup, to);
            if (!young) unusedRows(cc, unused, to);
          }
          var w = cc.wt();
          if (w) { reuse += w.reuse + w.idxReuse; fragTotal += w.storage + w.idxSize; }
        }
        scanNote = ' ' + ck.scanned(cnt.all, totText(tk, inv.length)); cov = [cnt.all, totText(tk, inv.length)];
      } catch (e) {
        for (var i2 = 0; i2 < perColl.length; i2++) {
          var k3 = perColl[i2];
          if (k3 === 'unusedIdx' && young && !e.mtSkip) add(k3, 'INFO', ck.young(durText(ss.uptime)), 'mt.unusedIdx()');
          else ckFail(k3, e);
        }
        inv = null;
      }
      if (inv) {
        var notSys = function (ns) { return !/^[^.]*\.system\./.test(ns); };
        try {
          var od = ttlRowsAll.filter(function (x) { return x.overdueSecs !== '' && x.overdueSecs > th.ttlOverdue[0]; });
          var max = od.reduce(function (mx, x) { return Math.max(mx, x.overdueSecs); }, 0);
          finish('ttlOverdue', tk, { kinds: ['list', 'ix', 'ttl'], n: cnt.ttl }, od.length ? 'WARN' : 'OK', ck.ttlOverdue(od.length, durText(max), secText(th.ttlOverdue[0], cfg.lang)), od.length ? 'mt.ttl({detail: true})' : '');
        } catch (e) { ckFail('ttlOverdue', e); }
        try {
          var bytes = dup.reduce(function (s0, x) { return s0 + x.w; }, 0);
          finish('dupIdx', tk, { kinds: ['list', 'ix'], n: cnt.idx, scope: notSys }, dup.length ? 'WARN' : 'OK', dup.length ? ck.sizeOf(dup.length, sizeText(bytes)) : ck.none, dup.length ? 'mt.dupIdx()' : '');
        } catch (e) { ckFail('dupIdx', e); }
        try {
          if (young) add('unusedIdx', 'INFO', ck.young(durText(ss.uptime)), 'mt.unusedIdx()');
          else {
            // unique / ttl 在干活，分片键索引删不掉，计数不满 7 天的还说不准：都不算
            var cand = unused.filter(function (x) { return !x.ix.unique && x.ix.expireAfterSeconds == null && !x.shard; });
            var u = cand.filter(function (x) { return !x.young; }), yn = cand.length - u.length;
            var ubytes = u.reduce(function (s0, x) { return s0 + x.w; }, 0);
            finish('unusedIdx', tk, { kinds: ['list', 'ix', 'use'], n: cnt.idx, scope: notSys }, u.length ? 'WARN' : 'OK',
              u.length ? ck.sizeOf(u.length, sizeText(ubytes)) : yn ? ck.unusedYoung(yn) : ck.none, u.length ? ck.adv.unused(verAtLeast(ss.version, 4, 4)) : '');
          }
        } catch (e) { ckFail('unusedIdx', e); }
        try {
          var bad = fragTotal > 0 && reuse / fragTotal * 100 > th.frag[0] && reuse > th.fragMinGB[0] * 1073741824;
          finish('frag', tk, { kinds: ['list', 'cs'], n: cnt.all }, bad ? 'WARN' : 'OK', ck.frag(sizeText(reuse), sizeText(fragTotal), pctText(reuse, fragTotal)), bad ? ck.adv.frag : '');
        } catch (e) { ckFail('frag', e); }
      }
    }
    // quick 或压力保护没做逐个集合的检查：分组显示时这四项写成 SKIP，写明原因（不是“不适用”，检查不完整）
    if (grouped && wantColl && !('frag' in stOf) && (o.quick || hot.length)) {
      for (var pk = ['ttlOverdue', 'dupIdx', 'unusedIdx', 'frag'], pi = 0; pi < pk.length; pi++) {
        add(pk[pi], 'SKIP', o.quick ? ck.skipQuick : ck.skipPressure(hot.map(function (k) { return ck.names[k]; }), hotUnk), '');
        notRun[pk[pi]] = true;
      }
    }
    if (Array.isArray(o._rows)) {   // 测试用：直接给结果 [{key, status, value, advice, notRun}]，检验分组、领域状态和下一步
      rows = o._rows.map(function (x) { return { _k: x.key, check: ck.names[x.key], status: x.status, value: x.value || '', advice: x.advice || '' }; });
      stOf = {}; notRun = {}; rows.forEach(function (x) { stOf[x._k] = x.status; });
      o._rows.forEach(function (x) { if (x.notRun) notRun[x.key] = true; });
      if (o._cov) cov = o._cov;
    }
    var domOf = {};
    CHECK_DOMAINS.forEach(function (d) { d[1].forEach(function (k) { domOf[k] = d[0]; }); });
    var sel = doms ? rows.filter(function (x) { return doms.indexOf(domOf[x._k]) >= 0; }) : rows;   // 选中的领域，issues 过滤之前
    for (var n2 = 0; n2 < sel.length; n2++) { var x = sel[n2]; counts[x.status] = (counts[x.status] || 0) + 1; }
    var isIssue = function (x) { return x.status === 'WARN' || x.status === 'CRIT' || x.status === 'UNKNOWN'; };
    var strip = function (x) { var y = Object.assign({}, x); delete y._k; return y; };
    if (!grouped) {
      var shown = o.issues ? sel.filter(isIssue) : sel;
      if (shown.length) {
        renderRows(shown.map(strip), o, out, false, shown.length);
        out.pop();   // 去掉 "N rows in set"
      } else out.push(ck.noIssue);
    } else checkGrouped(sel, domOf, doms, notRun, cov, stOf, o, out, isIssue, strip);
    if (thChanged.length) out.push(ck.th.custom(thChanged));
    for (var stList = [], stOrder = ['CRIT', 'WARN', 'UNKNOWN', 'OK', 'INFO', 'SKIP'], si = 0; si < stOrder.length; si++) if (counts[stOrder[si]]) stList.push(stOrder[si] + ' ' + counts[stOrder[si]]);
    out.push(ck.summary(stList) + (o.quick && !onMongos ? ' ' + ck.quick : hot.length ? ' ' + ck.pressure(hot.map(function (k) { return ck.names[k]; }), hotUnk) : scanNote));
    emit(out);
  }

  // 每个命令的详细帮助（mt.help('ps')）：t 标题，u 用法，o 选项，c 输出，n 说明，s 相关命令
  var HELP_DOC = {"host": {"mysql": "SHOW VARIABLES LIKE 'version%'", "zh": {"t": "机器和进程信息", "u": [["mt.host()", "机器、操作系统、mongod、启动参数"], ["mt.host({all: true})", "再加上全部启动参数（parsed.*）"], ["mt.host('host,os')", "只看某几组；也可以 {cols: 'mongod.version,startup.*'}"]], "o": [["all", "true：列出 getCmdLineOpts 的全部 parsed 参数"]], "c": [["host.*", "hostname、platform（容器 / 虚拟机 / 物理机，带判断依据）、cpuArch、cpuCores、cpuAvailable（容器限制了 CPU 时）、physicalCores、cpuSockets、memory、memLimit（容器限制和内存不同时）、numa、numaNodes、time"], ["os.*", "type、name、version、kernel、libc、maxOpenFiles（低于 64000 会提示）"], ["mongod.*", "version、edition、gitVersion、allocator、jsEngine、openssl、fcv、storageEngine、process、pid、uptime、cacheMax（超过可用内存 80% 时提示）"], ["startup.*", "argv、config、dbPath、port、bindIp、replSet、oplogSizeMB、authorization、keyFile、logPath、cacheSizeGB（没设的不显示）"]], "n": ["hostInfo + buildInfo + getCmdLineOpts + serverStatus，需要 clusterMonitor 之类的权限", "platform 是推断的：容器看内存 / CPU 限制和 mongod 是不是 1 号进程；虚拟机看 CPU 标志 hypervisor（x86）和内核名（-aws、-azure、-gcp、orbstack...）；都没有迹象时，多路 CPU 或多个 NUMA 节点显示为“可能是物理机”，否则是“物理机或无法判断”", "容器里看到的 CPU 和内存通常是宿主机的，memLimit / cpuAvailable 才是容器的限制；4.4 之前看不到容器的内存限制，缓存会按宿主机内存算", "物理机多 NUMA 节点时用 numactl --interleave=all 启动；虚拟机上的 CPU 争抢、内存气球在 mongod 里看不到，要看虚拟化平台的监控"], "s": ["status", "check", "vars", "mem"]}, "en": {"t": "machine and process information", "u": [["mt.host()", "machine, OS, mongod, startup options"], ["mt.host({all: true})", "plus every startup option (parsed.*)"], ["mt.host('host,os')", "only some groups; or {cols: 'mongod.version,startup.*'}"]], "o": [["all", "true: every parsed option from getCmdLineOpts"]], "c": [["host.*", "hostname, platform (container / virtual machine / physical, with the clues), cpuArch, cpuCores, cpuAvailable (when a container limits CPUs), physicalCores, cpuSockets, memory, memLimit (when a container limit differs), numa, numaNodes, time"], ["os.*", "type, name, version, kernel, libc, maxOpenFiles (flagged below 64000)"], ["mongod.*", "version, edition, gitVersion, allocator, jsEngine, openssl, fcv, storageEngine, process, pid, uptime, cacheMax (flagged above 80% of available memory)"], ["startup.*", "argv, config, dbPath, port, bindIp, replSet, oplogSizeMB, authorization, keyFile, logPath, cacheSizeGB (unset ones are hidden)"]], "n": ["hostInfo + buildInfo + getCmdLineOpts + serverStatus; needs privileges such as clusterMonitor", "platform is inferred: container from memory / CPU limits and mongod being pid 1; virtual machine from the hypervisor CPU flag (x86) and the kernel name (-aws, -azure, -gcp, orbstack...); with no clues, several sockets or NUMA nodes show as 'probably physical', otherwise 'physical or unknown'", "Inside a container, CPU and memory are usually the host's; memLimit / cpuAvailable are the container's limits. Before 4.4 the container memory limit is not visible and the cache is sized from host memory", "On physical machines with several NUMA nodes start mongod with numactl --interleave=all; CPU steal and memory ballooning on VMs are not visible from mongod, so check the hypervisor's monitoring"], "s": ["status", "check", "vars", "mem"]}}, "mem": {"mysql": "sys.memory_global_by_current_bytes", "zh": {"t": "内存都花在哪", "u": [["mt.mem()", "常驻内存分成几部分，各占多少"]], "o": [], "c": [["表头", "memory（机器内存）、memLimit（容器限制了内存时）、limitMinusResident（容器限制减常驻内存，看得到限制时才有）、resident（常驻内存，括号里是占可用内存的比例）、virtual（虚拟内存）、cacheMax（WiredTiger 缓存上限，括号里同上）、connections（当前连接数）"], ["WiredTiger cache", "缓存里现在的数据；detail 里是占缓存上限的比例和脏数据的比例"], ["other in use", "mongod 分配了、但不在缓存里的内存：连接、查询执行、排序 / 聚合、索引构建、元数据等；有计划缓存的统计时（8.0 起）一并列出"], ["tcmalloc free", "已经释放、但 tcmalloc 还留着备用的内存：页堆加各级缓存"], ["outside tcmalloc", "常驻内存里不经过 tcmalloc 的部分：线程栈、程序代码、分配器的元数据等（常驻内存减去上面几项）"], ["released to OS", "tcmalloc 已经还给系统的内存，不占物理内存，不算比例"], ["share", "占常驻内存的比例"], ["最后几行", "常见的问题"]], "n": ["执行的是 serverStatus({tcmalloc: 1}) 和 hostInfo；serverStatus 要有 clusterMonitor 之类的权限", "可用内存：容器限制了内存时按限制算，否则按机器内存；3.6、4.0 看不到容器的限制（4.2 起看得到），memLimitMB 等于机器内存不说明一定没有限制", "8.0 起用的是新版 tcmalloc，字段名不同，这里都换算成同样几项", "这些情况会在最后提示：常驻内存超过可用内存的 80%；缓存上限超过可用内存的 80%；脏数据超过缓存上限的 20%；tcmalloc 留着超过 1 GB 且超过常驻内存 20% 的空闲；缓存以外的分配超过 1 GB 且超过常驻内存的一半", "mongos 上没有 WiredTiger 缓存，只有后面几项", "各集合占了多少缓存看 mt.cache()", "limitMinusResident 只在看得到容器限制时显示，不是系统实际可用的内存：同一个容器里还有别的进程和页缓存；看不到限制时不按机器内存算剩余。脏数据 20% 那条提示是 TOOL_THRESHOLD，实际的驱逐阈值看 mt.engine()"], "s": ["cache", "host", "status"]}, "en": {"t": "where memory goes", "u": [["mt.mem()", "resident memory split into parts, and how big each one is"]], "o": [], "c": [["header", "memory (the machine's), memLimit (when a container limits memory), limitMinusResident (container limit minus resident memory, only when the limit is visible), resident (resident memory, in brackets its share of the memory available), virtual, cacheMax (WiredTiger cache size, share likewise), connections (current)"], ["WiredTiger cache", "data in the cache now; detail has its share of cacheMax and the share of dirty data"], ["other in use", "memory mongod allocated outside the cache: connections, query execution, sorts / aggregations, index builds, metadata...; plus the plan cache when it is reported (8.0+)"], ["tcmalloc free", "memory already freed but kept by tcmalloc for reuse: page heap plus caches"], ["outside tcmalloc", "resident memory not managed by tcmalloc: thread stacks, program code, allocator metadata... (resident minus the rows above)"], ["released to OS", "memory tcmalloc returned to the OS; it uses no physical memory and has no share"], ["share", "share of resident memory"], ["last lines", "common problems"]], "n": ["Runs serverStatus({tcmalloc: 1}) and hostInfo; serverStatus needs clusterMonitor or similar", "Memory available is the container limit when there is one, otherwise the machine's memory; 3.6 and 4.0 cannot see container limits (4.2+ can), so memLimitMB equal to the machine's memory does not prove there is no limit", "8.0+ uses the new tcmalloc with different field names; they are mapped to the same rows", "A note is printed at the end when resident memory is over 80% of the memory available, cacheMax is over 80% of it, dirty data is over 20% of cacheMax, tcmalloc keeps more than 1 GB free and over 20% of resident memory, or allocations outside the cache are more than 1 GB and over half of resident memory", "A mongos has no WiredTiger cache, only the other rows", "To see which collections fill the cache, use mt.cache()", "limitMinusResident appears only when the container limit is visible, and is not the memory actually available: other processes and the page cache in the same container use memory too; without a visible limit no headroom is computed from the machine's memory. The 20% dirty note is a TOOL_THRESHOLD; mt.engine() shows the actual eviction thresholds"], "s": ["cache", "host", "status"]}}, "vars": {"mysql": "SHOW VARIABLES", "zh": {"t": "运行参数", "u": [["mt.vars()", "全部参数，按名字排"], ["mt.vars('ttl')", "名字里含 ttl 的（不分大小写）"], ["mt.vars('wiredTiger*')", "通配符：* 任意多个字符，? 一个字符"], ["mt.vars(/^ttl|^diag/i)", "正则"], ["mt.vars({limit: 0})", "全部列出，不只前 50 行"], ["mt.vars({group: 'timeouts'})", "和排障有关的超时：查询、游标、会话、事务、选举、写关注、分片连接池、关机，带默认值和说明"], ["mt.vars({group: 'storage'})", "其他几组：limits、replication、storage、sharding、security，每组几个关键参数，带默认值和说明"]], "o": [["pattern", "第一个参数：关键字、通配符或正则，过滤参数名"], ["group", "'timeouts'、'limits'、'replication'、'storage'、'sharding'、'security'：只列整理好的这一组参数，第一个参数照样能过滤"]], "c": [["name", "参数名，setParameter 时用"], ["value", "当前值；文档写成一行"], ["runtime", "true：可以在运行时用 db.adminCommand({setParameter: 1, 名字: 值}) 改；false：只能启动时设（4.2 起才有这一列）"], ["layer / default / changed / meaning / source", "分组时：哪一层（timeouts）、默认值（官方 3.6～8.0 各版本最新补丁实测，没核实的写 —）、和默认值不一样、是什么意思；source 是从哪里读的（getParameter、rs.conf().settings、getCmdLineOpts，要用 cols 选）"]], "n": ["执行的是 getParameter；4.2 起加 showDetails，多出 runtime 一列", "参数很多（7.0 有 600 多个），默认只显示前 50 行，用关键字过滤，或者 {limit: 0} 全部列出", "启动时的配置文件和命令行参数用 mt.host({all: true}) 看", "{group: 'timeouts'} 时还读 rs.conf().settings（选举的几个超时）、getDefaultRWConcern（4.4 起）、getClusterParameter（8.0 起的 defaultMaxTimeMS）、getCmdLineOpts（是不是分片集群，分片连接池的两行只在分片集群里列），都是 L1；取不到的那几行不列。客户端自己的超时（connectTimeoutMS、socketTimeoutMS、serverSelectionTimeoutMS、waitQueueTimeoutMS、每个查询的 maxTimeMS）在服务端看不到", "limits、replication、storage、sharding、security 几组：复制、存储两组只在 mongod 上列（mongos 也报这些参数，但不起作用）；sharding 组按进程角色列（迁移、删孤儿文档在分片上，均衡器的在配置服务器上）；getCmdLineOpts 只取表里列的几项，“没设”只说明配置里没有，security 组只列配置的事实，不推断安全状态"], "s": ["host", "status"]}, "en": {"t": "runtime parameters", "u": [["mt.vars()", "every parameter, by name"], ["mt.vars('ttl')", "names containing ttl (case-insensitive)"], ["mt.vars('wiredTiger*')", "wildcards: * any characters, ? one character"], ["mt.vars(/^ttl|^diag/i)", "a regex"], ["mt.vars({limit: 0})", "list them all, not just the first 50"], ["mt.vars({group: 'timeouts'})", "the timeouts that matter when troubleshooting: query, cursor, session, transaction, election, write concern, sharding pools, shutdown, with defaults and meanings"], ["mt.vars({group: 'storage'})", "the other groups: limits, replication, storage, sharding, security, a few key parameters each with defaults and explanations"]], "o": [["pattern", "first argument: text, a wildcard or a regex to filter names"], ["group", "'timeouts', 'limits', 'replication', 'storage', 'sharding' or 'security': only that curated group; the first argument still filters"]], "c": [["name", "parameter name, as used by setParameter"], ["value", "current value; documents on one line"], ["runtime", "true: can be changed at runtime with db.adminCommand({setParameter: 1, name: value}); false: startup only (4.2+ only)"], ["layer / default / changed / meaning / source", "with a group: layer (timeouts), default (measured on official images of the latest patch of 3.6 to 8.0; — when not verified), whether it differs from the default, what it means; source tells where it was read (getParameter, rs.conf().settings, getCmdLineOpts; pick it with cols)"]], "n": ["Runs getParameter; on 4.2+ with showDetails, which adds the runtime column", "There are many parameters (600+ on 7.0), so only the first 50 rows show by default; filter by name, or pass {limit: 0} for all", "For the config file and command line options it started with, use mt.host({all: true})", "With {group: 'timeouts'} it also reads rs.conf().settings (the election timeouts), getDefaultRWConcern (4.4+), getClusterParameter (defaultMaxTimeMS, 8.0+) and getCmdLineOpts (whether this is a sharded cluster; the two sharding pool rows are listed only there), all L1; rows that cannot be read are left out. Timeouts set by clients (connectTimeoutMS, socketTimeoutMS, serverSelectionTimeoutMS, waitQueueTimeoutMS, the maxTimeMS of each query) cannot be seen on the server", "limits, replication, storage, sharding and security: the replication and storage groups are listed only on mongod (a mongos reports those parameters but they do not apply); sharding is listed per process role (migrations and orphan cleanup on shards, the balancer's on config servers); only the listed paths are read from getCmdLineOpts, \"not set\" only means the settings have no such entry, and the security group lists configuration facts without judging security"], "s": ["host", "status"]}}, "engine": {"mysql": "SHOW ENGINE INNODB STATUS", "zh": {"t": "存储引擎状态", "u": [["mt.engine()", "间隔 1 秒采样两次，读写量和驱逐按每秒算"], ["mt.engine({interval: 5})", "间隔 5 秒"], ["mt.engine({interval: 0})", "只取一次，显示启动以来的累计值"], ["mt.engine('cache,checkpoint')", "只看某几组"]], "o": [["interval", "采样间隔（秒），默认 1；0 = 不采样，显示启动以来的累计值"]], "c": [["cache.max / used / dirty / updates", "缓存上限、已用、脏数据、更新占用（4.4 起），括号里是占上限的比例"], ["cache.read / written", "读进缓存、从缓存写出的字节数"], ["cache.evicted / appEvicted", "驱逐的页面数；appEvicted 是处理请求的应用线程驱逐的，正常应该是 0"], ["cache.aggressive", "驱逐是否处于激进模式"], ["checkpoint.*", "检查点次数、是否正在做（8.0 起没有这项）、最近一次 / 最长 / 平均耗时（毫秒）"], ["historyStore.disk", "历史存储占的磁盘（4.4 起），长事务、快照读会让它变大"], ["tickets.read / write", "读写票据：在用 / 总数；7.0 起总数会自动调整"], ["journal.syncs / written", "日志刷盘次数、写入的字节数"], ["disk.read / written", "存储引擎读写磁盘的字节数"], ["handles.data / files", "打开的数据句柄数、文件数"], ["thresholds.used / dirty / updates / checkpoint", "提示用的阈值和来源：CONFIGURED（读到的配置，不保证就是生效的值）、VERSION_DEFAULT（没读到配置时按版本推定的默认值）、TOOL_THRESHOLD（MongoTab 自己的判断线）"], ["最后几行", "到了默认触发线等情况时的提示"]], "n": ["数据来自 db.serverStatus().wiredTiger；8.0 起检查点在 wiredTiger.checkpoint，读写票据在 serverStatus().queues.execution", "这些情况会在最后提示：缓存、脏数据、更新（4.4 起）到了驱逐的触发线（阈值和来源见 thresholds，默认 95% / 20% / dirty 的一半），到了以后应用线程可能要帮忙驱逐；采样期间应用线程驱逐了页面；最近一次检查点超过 60 秒", "到了触发线只说明到了阈值；应用线程实际驱逐了多少看 appEvicted，请求有没有变慢看 mt.latency()", "只能连 mongod；连的是 mongos 或者存储引擎不是 WiredTiger 时，只打印一行说明", "两次采样之间连到了别的节点或者 mongod 重启过时，计数器不能相减，改用第二次的累计值并在开头写明", "阈值来源依次看：运行时 setParameter 的 wiredTigerEngineRuntimeConfig（只保留最后一次的字符串）；启动配置字符串（getCmdLineOpts 的 storage.wiredTiger.engineConfig.configString）和 6.0 起的 wiredTigerEvictionDirtyMaxGB，两处都设了且不同时都列出，不说哪个生效；都读到了、都没设、版本是 3.6～8.0 的正式版本时是 VERSION_DEFAULT（核对过各版本的源码）；读不到或版本没核对过时是 TOOL_THRESHOLD。大于 100 的配置值是字节数（可带 k / m / g 等后缀），换算成占缓存上限的比例"], "s": ["status", "cache", "check", "qstats"]}, "en": {"t": "storage engine status", "u": [["mt.engine()", "sampled twice 1 s apart; I/O and eviction per second"], ["mt.engine({interval: 5})", "5 s apart"], ["mt.engine({interval: 0})", "one snapshot, with totals since startup"], ["mt.engine('cache,checkpoint')", "only some groups"]], "o": [["interval", "seconds between the two samples, default 1; 0 = no sampling, totals since startup"]], "c": [["cache.max / used / dirty / updates", "cache limit, used, dirty data, updates (4.4+), with the share of the limit in parentheses"], ["cache.read / written", "bytes read into and written from the cache"], ["cache.evicted / appEvicted", "pages evicted; appEvicted counts those evicted by application threads serving requests, normally 0"], ["cache.aggressive", "whether eviction is in aggressive mode"], ["checkpoint.*", "checkpoint count, whether one is running (not on 8.0+), last / longest / average duration (ms)"], ["historyStore.disk", "disk used by the history store (4.4+); long transactions and snapshot reads make it grow"], ["tickets.read / write", "read/write tickets: in use / total; the total adjusts itself since 7.0"], ["journal.syncs / written", "journal syncs, bytes written"], ["disk.read / written", "bytes the storage engine read from and wrote to disk"], ["handles.data / files", "open data handles and files"], ["thresholds.used / dirty / updates / checkpoint", "thresholds the notes use and where they come from: CONFIGURED (configuration that was read, not a guarantee of the value in effect), VERSION_DEFAULT (the default for this version, assumed when nothing was configured), TOOL_THRESHOLD (MongoTab's own line)"], ["last lines", "notes when a default trigger is reached and the like"]], "n": ["Comes from db.serverStatus().wiredTiger; since 8.0 checkpoints are in wiredTiger.checkpoint and tickets in serverStatus().queues.execution", "A note is printed at the end when the cache, dirty data or updates (4.4+) reach their eviction trigger (thresholds and sources under thresholds; 95% / 20% / half of dirty by default), past which application threads may have to help evict; when application threads evicted pages while sampling; when the last checkpoint took over 60 s", "Reaching a trigger only means the threshold was reached: appEvicted shows how many pages application threads actually evicted, and mt.latency() whether requests got slower", "Must run on a mongod; on a mongos, or with a storage engine other than WiredTiger, it prints a one-line explanation", "When the two samples came from different nodes or mongod restarted in between, the counters cannot be subtracted, so the cumulative values from the second sample are shown, with the reason at the top", "Sources, in order: wiredTigerEngineRuntimeConfig from a runtime setParameter (only the last string is kept); the startup config string (storage.wiredTiger.engineConfig.configString from getCmdLineOpts) and, from 6.0, wiredTigerEvictionDirtyMaxGB; when both are set and differ, both are listed and neither is claimed to apply. With everything read, nothing set and a 3.6 to 8.0 release (checked against each version's source) it is VERSION_DEFAULT; when something cannot be read or the version was not checked it is TOOL_THRESHOLD. Values above 100 are bytes (k / m / g suffixes allowed), converted to a share of the cache limit"], "s": ["status", "cache", "check", "qstats"]}}, "latency": {"mysql": "sys.statement_analysis", "zh": {"t": "读写延迟", "u": [["mt.latency()", "间隔 1 秒采样两次：整台和各集合的平均延迟"], ["mt.latency('shop')", "只看一个库"], ["mt.latency({interval: 0})", "只取一次，启动以来的平均值"], ["mt.latency({interval: 5})", "间隔 5 秒"], ["mt.latency({quick: true})", "只看整台，不逐个集合探：集合很多或者出事时用"]], "o": [["interval", "采样间隔秒数，默认 1；0 = 启动以来"], ["quick", "true：只看整台（serverStatus 取两次），不探集合，也不列集合表；指定的库不起作用"], ["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "reads / writes / commands / transactions 的 avgMs（平均延迟）和 ops/s（采样时）或 ops（累计时）"], ["ns", "库.集合"], ["readOps / readMs", "读的次数、平均延迟（毫秒）"], ["writeOps / writeMs", "写的次数、平均延迟"], ["cmdOps / cmdMs", "其他命令（如 aggregate、count）的次数、平均延迟"], ["totalMs", "这段时间里花的总时间，按它排"]], "n": ["整台来自 serverStatus().opLatencies，各集合来自 $collStats 的 latencyStats", "延迟是 mongod 处理请求的时间，不含网络", "这段时间里没有操作的集合不显示；默认跳过 admin、local、config", "mt.top() 看总耗时，mt.latency() 看平均每次多慢", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到", "两次采样之间连到了别的节点或者 mongod 重启过时，计数器不能相减，改用第二次的累计值并在开头写明；某个集合删掉重建过（计数变小）时不列出，表下写明", "集合是一个一个探的，每个集合两次探测之间比 interval 长（集合多时明显）：超出较多时表下写明实际间隔，次数是这段时间内的，平均延迟不受影响"], "s": ["top", "slow", "status"]}, "en": {"t": "read / write latency", "u": [["mt.latency()", "two samples 1 second apart: average latency, server-wide and per collection"], ["mt.latency('shop')", "one database"], ["mt.latency({interval: 0})", "one sample: averages since startup"], ["mt.latency({interval: 5})", "5 seconds apart"], ["mt.latency({quick: true})", "server-wide only, no per-collection probes: for many collections or during an incident"]], "o": [["interval", "seconds between samples, 1 by default; 0 = since startup"], ["quick", "true: server-wide only (two serverStatus calls), no collections probed or listed; a database argument has no effect"], ["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "avgMs (average latency) and ops/s (sampled) or ops (totals) of reads / writes / commands / transactions"], ["ns", "database.collection"], ["readOps / readMs", "reads and their average latency (ms)"], ["writeOps / writeMs", "writes and their average latency"], ["cmdOps / cmdMs", "other commands (aggregate, count...) and their average latency"], ["totalMs", "total time spent in the interval; rows are sorted by it"]], "n": ["Server-wide from serverStatus().opLatencies, per collection from $collStats latencyStats", "Latency is mongod's processing time, without the network", "Collections with no operations in the interval are hidden; admin, local and config are skipped by default", "mt.top() shows total time, mt.latency() how slow each operation is on average", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing)", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table", "When the two samples came from different nodes or mongod restarted in between, the counters cannot be subtracted, so the cumulative values from the second sample are shown, with the reason at the top; a collection whose counters went down (dropped and recreated) is left out and named under the table", "Collections are probed one at a time, so each collection's two probes are further apart than interval (clearly so with many collections): when the gap is well over interval a note gives the actual range; the counts cover that time, and the averages are not affected"], "s": ["top", "slow", "status"]}}, "desc": {"mysql": "DESC t", "zh": {"t": "集合的字段结构", "u": [["mt.desc('orders')", "抽样 1000 条，列出每个字段"], ["mt.desc('shop.orders', {sample: 10000})", "多抽一些，少见的字段也能看到"], ["mt.desc(db.orders, {depth: 1})", "只看第一层字段"]], "o": [["sample", "抽样条数，默认 1000"], ["depth", "嵌套文档往下看几层"], ["force", "true：视图和时序集合也用 $sample 随机抽样；要抽的不少于集合的 5% 也照样抽；不绕过压力保护（那是 ignorePressure）"], ["maxBytes", "最多读多少字节的抽样文档，默认 64 MB，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "ns、type（collection / view / timeseries / capped / clustered）、count、avgDoc（全集合的平均文档大小）、sampled、sampledAvg / sampledBytes（抽到的平均多大、一共读了多少）、validator、collation、indexes"], ["field", "字段路径；文档数组里的字段写成 items.sku"], ["types", "类型，多种时带占比；数组写成 array<元素类型>"], ["maxLen", "数组字段：抽到的最长的数组有几项（大数组会让文档变大、更新变慢）"], ["present", "多少比例的抽样文档有这个字段"], ["example", "示例值"]], "n": ["普通集合用 $sample 随机抽样（读随机位置，不扫全表），少见的字段可能抽不到，调大 sample", "$sample 只有在它是第一个阶段、要抽的少于集合的 5%、集合超过 100 条时才走随机游标，否则扫全表再随机排序。要抽的不少于 5% 又是大集合（10 万条以上或 64 MB 以上）时不执行，提示一个少于 5% 的条数，{force: true} 才抽。经 mongos 时每个分片都按完整的条数抽，所以按每个分片看", "视图和时序集合上 $sample 会全表扫描，所以默认取前 sample 条（不是随机的）；视图的管道里（包括它依赖的视图）有 $group、$sort 等要读完全部数据的阶段时不执行，{force: true} 才抽，也可以看底层集合", "number 是 int 和 double（shell 里分不出来），long、decimal 单独列出", "$sample（WiredTiger 的随机游标）偏向大文档（实测见 mt.bigdocs()）：大文档和小文档的字段不一样时，present 的比例会偏向大文档的", "拿不到集合的条数和大小（$collStats 里没有 count / size）时取前 sample 条（不是随机的），表下写明；看不到集合的类型（listCollections 失败）或视图依赖的视图读不全时不执行，{force: true} 才抽"], "s": ["idx", "colls"]}, "en": {"t": "field structure of a collection", "u": [["mt.desc('orders')", "sample 1000 documents and list every field"], ["mt.desc('shop.orders', {sample: 10000})", "sample more to catch rare fields"], ["mt.desc(db.orders, {depth: 1})", "top-level fields only"]], "o": [["sample", "documents to sample, 1000 by default"], ["depth", "how many levels of nested documents to look into"], ["force", "true: use $sample on views and time series collections too, and sample even when it is 5% or more of the collection; it does not skip the pressure guard (that is ignorePressure)"], ["maxBytes", "at most this many bytes of sampled documents are read, 64 MB by default, 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "ns, type (collection / view / timeseries / capped / clustered), count, avgDoc (average document size of the whole collection), sampled, sampledAvg / sampledBytes (average size of the sampled documents, how much was read in all), validator, collation, indexes"], ["field", "field path; fields in arrays of documents as items.sku"], ["types", "types, with shares when there are several; arrays as array<element types>"], ["maxLen", "array fields: the most items seen in one array (large arrays make documents big and updates slow)"], ["present", "share of sampled documents with the field"], ["example", "an example value"]], "n": ["Plain collections use $sample, which reads random positions instead of scanning; rare fields may be missed, so raise sample", "$sample uses a random cursor only when it is the first stage, samples less than 5% of the collection and the collection has more than 100 documents; otherwise it scans and sorts everything. Sampling 5% or more of a large collection (over 100,000 documents or 64 MB) does not run, suggests a count under 5%, and needs {force: true}. Through mongos every shard samples the full count, so each shard is checked", "On views and time series collections $sample scans everything, so the first sample documents are read instead (not random); a view whose pipeline (or a view it is built on) has $group, $sort or another stage that needs all its input does not run unless you pass {force: true}, or look at the underlying collection", "number covers int and double (the shell cannot tell them apart); long and decimal are listed separately", "$sample (WiredTiger's random cursor) favours large documents (see mt.bigdocs() for measurements): when large and small documents have different fields, present leans toward the large ones", "When the collection count and size are not available ($collStats has no count / size), the first sample documents are read (not random) and a note says so; when the type is not available (listCollections failed) or the views behind a view cannot all be read, nothing is sampled unless you pass {force: true}"], "s": ["idx", "colls"]}}, "bigdocs": {"mysql": "AVG_ROW_LENGTH / blob sizes", "zh": {"t": "集合里的大文档", "u": [["mt.bigdocs('orders')", "抽样 200 条，看文档大小的分布（p50、p95、最大）和最大的 10 个"], ["mt.bigdocs('orders', {sample: 1000})", "多抽一些"], ["mt.bigdocs('orders', {minKB: 512})", "只列抽到的 512 KB 以上的"]], "o": [["sample", "要抽几条，默认 200；按平均大小最多抽 maxBytes ÷ 平均大小 条"], ["maxBytes", "抽到的文档加起来到这么大就停，默认 32 MB；0 = 不限"], ["minKB", "只列这么大以上的文档，默认 0（列最大的几个）"], ["limit", "列几个文档，默认 10；0 = 全部"], ["force", "true = 不做抽样前的检查（视图、时序集合也用 $sample；抽得多时也执行）；不绕过压力保护（那是 ignorePressure）"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["count / avgDoc", "集合的文档数、平均大小（$collStats，全集合）"], ["sampled / maxBytes", "实际抽到几条；上限"], ["estimatedReadBytes / sampledDocBytes", "按平均大小估的要读多少；实际抽到的文档加起来多大。有长尾的大文档时后者会大很多"], ["sampledAvg / p50 / p95 / sampleMax", "抽到的文档的平均、中位数、95% 分位、最大"], ["大小分布", "抽到的文档落在 0～16 KB、16～64 KB、64～256 KB、256 KB～1 MB、1～8 MB、8～16 MB 各有几条"], ["最大的文档：_id / size / note", "抽到的最大的几个；超过 8 MB 的标出来（文档上限 16 MB）"]], "n": ["只抽样，不做全表扫描；sampleMax、p95 只是抽到的这些里的，很少的几条大文档可能抽不到。$sample（WiredTiger 的随机游标）偏向大文档：实测 8.0 上 300 KB 以上的文档占 3.7% 的集合，抽到的约 15%～35%，所以分布和 p50 / p95 偏大，适合用来找大文档，不适合估算比例；抽到的平均明显比全集合的平均（avgDoc）大时表下会提示", "4.4 起服务端用 $bsonSize 算大小，只传回 _id 和大小（服务端还是要读这些文档），一批 10 条；4.4 之前把文档读回来在 shell 里算", "按平均大小估算的量保证不了实际读的量，所以抽到的加起来到了 maxBytes 就停（最多多读一批），表下写明；服务端已经读了的撤销不了", "$sample 的检查同 mt.desc()：视图、时序集合默认取前几条（$sample 在上面会全表扫描）；要抽的不少于集合的 5% 又是大集合（10 万条以上或 64 MB 以上）时不执行；拿不到条数和大小时取前几条，只看了前几条时没找到大文档不代表整个集合没有", "数组有多长用 mt.desc() 看（maxLen 列）"], "s": ["desc", "colls", "bigops"]}, "en": {"t": "large documents in a collection", "u": [["mt.bigdocs('orders')", "sample 200 documents for the size distribution (p50, p95, largest) and the 10 largest"], ["mt.bigdocs('orders', {sample: 1000})", "sample more"], ["mt.bigdocs('orders', {minKB: 512})", "list only sampled documents of 512 KB or more"]], "o": [["sample", "documents to sample, default 200; at most maxBytes ÷ the average size"], ["maxBytes", "stop when the sampled documents add up to this, default 32 MB; 0 = no limit"], ["minKB", "list only documents this large or more, default 0 (the largest few)"], ["limit", "how many documents to list, default 10; 0 = all"], ["force", "true = skip the checks before sampling ($sample on views and time series too; run even when sampling a lot); it does not skip the pressure guard (that is ignorePressure)"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["count / avgDoc", "documents in the collection and their average size ($collStats, whole collection)"], ["sampled / maxBytes", "documents actually sampled; the limit"], ["estimatedReadBytes / sampledDocBytes", "what reading the sample was estimated to cost from the average size; what the sampled documents actually add up to. With a long tail of large documents the latter is much larger"], ["sampledAvg / p50 / p95 / sampleMax", "average, median, 95th percentile and largest of the sample"], ["size distribution", "how many sampled documents fall in 0–16 KB, 16–64 KB, 64–256 KB, 256 KB–1 MB, 1–8 MB, 8–16 MB"], ["largest documents: _id / size / note", "the largest few in the sample; those over 8 MB are marked (the document limit is 16 MB)"]], "n": ["It only samples and never scans the collection; sampleMax and p95 are of the sample only, so a few rare large documents may be missed. $sample (WiredTiger's random cursor) favours large documents: measured on 8.0, in a collection where 3.7% of documents are 300 KB or more, 15% to 35% of the sample were, so the distribution, p50 and p95 run high; it is good for finding large documents, not for estimating their share. When the sample average is well above the collection average (avgDoc), a note says so", "From 4.4 the server sizes documents with $bsonSize and sends back only _id and size (it still reads the documents), 10 per batch; before 4.4 documents are read back and sized in the shell", "An estimate from the average size cannot bound what is actually read, so it stops once the sample adds up to maxBytes (reading at most one batch more), and says so under the table; what the server already read cannot be undone", "The $sample checks are those of mt.desc(): views and time series collections take the first few documents by default ($sample scans everything there); sampling 5% or more of a large collection (over 100,000 documents or 64 MB) is refused; without the count and size it reads the first few documents, and finding no large ones there does not mean the collection has none", "For array lengths see mt.desc() (the maxLen column)"], "s": ["desc", "colls", "bigops"]}}, "planCache": {"mysql": "performance_schema digests", "zh": {"t": "计划缓存", "u": [["mt.planCache('orders')", "每种查询形状缓存的计划"], ["mt.planCache('orders', {hash: 'AF0F05C1'})", "按 queryHash 或 planCacheKey 找，可以拿 mt.explainLog() 里的 queryHash"]], "o": [["hash", "queryHash（8.0 叫 planCacheShapeHash）或 planCacheKey"]], "c": [["hash / planCacheKey", "查询形状的哈希、计划缓存的键"], ["active", "是否生效；不生效的还在试用期"], ["works", "评估这个计划时的工作量，越小越好"], ["shape", "查询形状：条件、sort、proj"], ["plan", "缓存的计划用了什么扫描，如 IXSCAN { status: 1 }；SBE 计划只显示 (SBE 计划)"], ["created", "缓存的时间"]], "n": ["4.2 起用 $planCacheStats；3.6 / 4.0 用 planCacheListQueryShapes / planCacheListPlans，没有 hash 等列", "计划缓存在内存里，每个节点各自一份，重启、建删索引后清空；只有多个候选计划时才会缓存", "线上选错索引时，先看这里缓存的计划；清掉缓存：db.orders.getPlanCache().clear()（会影响正在用的查询，慎用）"], "s": ["explainLog", "explain", "idx"]}, "en": {"t": "plan cache", "u": [["mt.planCache('orders')", "the cached plan per query shape"], ["mt.planCache('orders', {hash: 'AF0F05C1'})", "by queryHash or planCacheKey, e.g. the queryHash from mt.explainLog()"]], "o": [["hash", "queryHash (planCacheShapeHash in 8.0) or planCacheKey"]], "c": [["hash / planCacheKey", "query shape hash, plan cache key"], ["active", "whether it is active; inactive entries are still on probation"], ["works", "work done evaluating the plan; lower is better"], ["shape", "query shape: filter, sort, proj"], ["plan", "scans the cached plan uses, e.g. IXSCAN { status: 1 }; SBE plans show (SBE plan)"], ["created", "when it was cached"]], "n": ["$planCacheStats since 4.2; 3.6 / 4.0 use planCacheListQueryShapes / planCacheListPlans, without hash and similar columns", "The plan cache is in memory, per node, and cleared on restart and index changes; only queries with several candidate plans are cached", "When production picks the wrong index, check the cached plan here; to clear it: db.orders.getPlanCache().clear() (affects running queries; use with care)"], "s": ["explainLog", "explain", "idx"]}}, "check": {"mysql": "mysqltuner / pt-summary", "zh": {"t": "一键体检", "u": [["mt.check()", "全部检查"], ["mt.check({issues: true})", "只看 WARN / CRIT / UNKNOWN"], ["mt.check({domain: 'replication'})", "只看某几个领域（逗号隔开）；不含 collections 时不逐个集合看"], ["mt.check({domain: 'sharding'})", "只看分片集群那一组。连 mongos：配置服务器、分片、路由表刷新、其他 mongos、均衡器、迁移、元数据、分布式锁；连配置服务器：成员数、提交点、迁移、元数据、分布式锁"], ["mt.check({group: false})", "原来的平铺表，不分组"], ["mt.check({quick: true})", "跳过逐个集合的检查（索引、TTL、磁盘空间），集合很多时用"], ["mt.check({maxColls: 5000, budgetMs: 120000})", "逐个集合的检查最多查 5000 个集合、2 分钟"], ["mt.check({thresholds: {lag: [30, 300], oplog: [48, 6]}})", "这一次用别的阈值"], ["mt.config({checkThresholds: {longOps: [600, 3600]}})", "改本会话的默认阈值"]], "o": [["quick", "true：不扫每个集合"], ["ignorePressure", "true：服务器压力大时也照样做逐个集合的检查（默认会跳过）；旧的名字 deep 也能用"], ["issues", "true：只显示有问题和没查全的项"], ["maxColls", "逐个集合的检查最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "逐个集合的检查最多花多少毫秒，默认 30000，0 = 不限"], ["thresholds", "这一次的阈值，如 {lag: [30, 300]}；键和默认值见下面的阈值表"], ["domain", "sharding（mongos 和配置服务器上）、concurrency、connections、transactions、storage、replication、config、collections，逗号隔开；只显示这些领域，计数也只算它们；不含 collections 时是 L2（不逐个集合看），含的话照样受 quick、压力保护、文件数保护和预算限制；名字不对时不发任何请求就报错"], ["group", "false：原来的平铺表，不加 domain 列、不写各领域和下一步"], ["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；截断时用到它的几项（长时间运行的操作、等锁的操作、长事务、正在建的索引）有发现照常报，没发现是 UNKNOWN"]], "c": [["domain", "领域，只在每段第一行写"], ["表头", "host、version、role、uptime"], ["check / status", "检查项、OK / WARN / CRIT / UNKNOWN / INFO / SKIP"], ["value", "测到的值"], ["advice", "建议，或者进一步看的 mt 命令"], ["最后一行", "各状态的个数；逐个集合的检查查了几个集合"], ["按领域", "每个领域的状态（组内最坏的）、各状态的个数，detail 写 UNKNOWN、SKIP 的数量和原因，集合领域还写集合遍历的覆盖情况"], ["下一步", "CRIT、WARN 的领域要看的只读诊断命令（按检查项写死的表，L1 / L2 在前，压力大时 L3 注明等缓解后再执行）；不会自动执行"]], "n": ["启动警告（有 W/E 就 WARN）、fsyncLock（CRIT）、FCV 低于二进制版本（WARN）", "副本集：成员不是 PRIMARY / SECONDARY / ARBITER 或 health 不是 1（CRIT）；复制延迟 ≥10 秒 WARN、≥60 秒 CRIT；oplog 窗口 <24 小时 WARN、<3 小时 CRIT", "延迟成员（secondaryDelaySecs / slaveDelay）只算超出设定延迟的部分；oplog 没写满时按估算的写满后能覆盖多久判断，运行不到 1 小时估不出，是 INFO", "缓存使用率 ≥90% WARN、≥95% CRIT；脏数据 ≥10% WARN、≥20% CRIT；读写票据用掉 ≥80% WARN、≥95% CRIT（7.0 起总数会自动调整，比的是当时的总数）", "等锁队列 ≥5 WARN、≥50 CRIT；连接数 ≥80% WARN、≥95% CRIT；运行超过 60 秒的操作 WARN（超过 600 秒 CRIT）；等锁的操作、开了 30 秒以上的事务 WARN", "磁盘空间：数据目录所在文件系统用掉 ≥80% WARN、≥90% CRIT（dbStats 的 fsUsedSize / fsTotalSize）；日志、journal 放在别的盘上时不在这里", "TTL 线程停了、有库是 profiler level 2：WARN；正在建索引：INFO", "逐个集合：TTL 超期 1 小时以上、冗余索引、没被用过的索引（运行满 7 天才判断，不算 unique / ttl / 分片键，计数不满 7 天的也不算）、可回收空间超过 30% 且超过 1 GB：WARN", "上面的数字是默认阈值。mt.check({thresholds: {...}}) 只改这一次；mt.config({checkThresholds: {...}}) 改本会话默认值，按键合并，某个键给 null 恢复默认，checkThresholds: null 全部恢复；改过的阈值列在结果最后。值不对（键名、个数、顺序、百分比超过 100）时直接报错，不跑检查", "某一项查不了（比如没有权限）只把这一项标成 UNKNOWN，写上原因；逐库 / 逐集合的检查有一部分失败时，没发现问题也不报 OK，而是 UNKNOWN 加上“查了 40/42 个集合，2 个失败”；有发现时照常 WARN，并附上覆盖情况", "逐个集合的四项共用一次遍历：每个集合一次 getIndexes、一次 $collStats，运行满 7 天才查 $indexStats；超过 maxColls / budgetMs（从开始列集合算起）就停下，没发现问题时是 UNKNOWN（只查了前 N/M 个集合；列集合时就用完了也是 UNKNOWN），有发现时照常 WARN", "SKIP 只表示不适用：单机上副本集相关的几项、不是 WiredTiger 时的缓存两项；连 mongos、配置服务器时见下面几条", "连 mongos 时只看这个 mongos 和它看到的集群：配置服务器（没有主节点或都连不上 CRIT；有成员连不上，或 lastSeenConfigServerOpTime 落后本机时间 ≥30 秒 WARN、≥120 秒 CRIT，阈值键 cfgLag，时钟差也算在里面）、分片（某个分片没有主节点或都连不上 CRIT，有成员连不上 WARN）、路由表刷新（启动以来的计数，INFO）、其他 mongos（24 小时内 ping 过但超过 1 分钟没 ping，或版本不一致 WARN）、均衡器（没开 INFO）；长时间运行的操作、长事务用 $currentOp 的 localOps，只看这个 mongos（3.6 的 mongos 没有 localOps 是 SKIP；4.2 起才能经 mongos 开事务）；存储引擎、复制、集合、FCV、TTL 线程、profiler 不出现，要连到各分片的主节点上看", "mongos 上不连各分片：分片和配置服务器能不能连上看这个 mongos 的复制集监视器（connPoolStats）。读配置服务器的只有 listShards、config.mongos、balancerStatus 和下一条的 config.changelog、collStats、config.locks / lockpings，都带 maxTimeMS；配置服务器的成员都连不上时不发，分片改从 connPoolStats 取，其他 mongos、均衡器和 config 库的几项是 UNKNOWN；有一条超时后面的也不再等。8.0.4 上配置服务器停着时 mongos 的 $currentOp 也要等满 maxTimeMS", "经 mongos 和直连配置服务器都有：配置服务器成员数（少于 3 个 WARN：mongos 上数复制集监视器里的成员，隐藏成员不在里面；直连时数能投票的成员）、近 24 小时的迁移（config.changelog 按 $natural 从新往旧读到 24 小时以前就停，最多 2 万条，和 mt.balancer() 一样算 moveChunk.from 和 moveChunk.error；有失败的 WARN）、元数据规模（collStats 里 config.chunks、collections 的条数和 changelog 用了多少，只列出来，INFO）、分布式锁（3.6～6.0 的 config.locks 里持有中的锁，持有 ≥15 分钟 WARN、≥60 分钟 CRIT，阈值键 distLock，持有和 ping 都超过 WARN 线的持有者写出来；7.0 起没有 config.locks，SKIP）。8.0 的 config shard（listShards 里有 config）在分片一行写 INFO", "直连配置服务器（副本集配置里 configsvr: true）时，分片集群一组只有成员数、提交点（主节点上 appliedOpTime 和 lastCommittedOpTime 的差，≥30 秒 WARN、≥120 秒 CRIT，阈值同 cfgLag）和上一条的三项；从节点上提交点和 config 库的三项是 SKIP（在主节点上看）；路由、各分片、均衡器要连 mongos 看。逐个集合的检查不看 admin、config、local，配置服务器上没有用户集合时这四项是 SKIP，不写 0/0；其他领域和副本集一样", "advice 列是建议或者进一步看的只读命令。会改东西的（解除 fsyncLock、打开 TTL 线程、改 profiler 级别、调大 oplog、compact）都先写了前提，比如 fsyncLock 可能是备份在用，要先确认；MongoTab 自己从不执行它们", "逐个集合的检查也会在打开的文件和连接快到上限（maxOpenFiles）的 80% 时停下，这一条不能关", "读 oplog、列库、profile 和逐个集合的检查要用读票据，都带 maxTimeMS；有一条超时，后面的多半也一样，就不再一条条等，直接标 UNKNOWN（没查：前面的 xxx 已经超过 maxTimeMS）。读票据用完时 mt.check() 大约一个 maxTimeMS 就结束", "4.4 之前 profiler 这一项是 SKIP：profile 命令要拿库锁，库上有没提交的事务或长写入时会让写入排队，mt.check() 出事时也要能放心跑，所以不查；用 mt.profile() 单独看（它会先看有没有占着写锁的操作）", "缓存使用率、缓存脏数据、读写并发票据、等锁队列、连接数里有 CRIT 时服务器已经很吃力：默认跳过逐个集合的检查，最后一行写明原因；{ignorePressure: true} 照样做", "有 UNKNOWN，或者因为 quick、压力保护没执行的 SKIP 时，最后写“检查不完整”，不说没有问题；不适用的 SKIP 不算没查。会改东西的操作只在 advice 列里（带前提），不进下一步"], "s": ["status", "repl", "cache", "dupIdx", "unusedIdx"]}, "en": {"t": "health check", "u": [["mt.check()", "every check"], ["mt.check({issues: true})", "only WARN / CRIT / UNKNOWN"], ["mt.check({domain: 'replication'})", "only some domains (comma-separated); without collections, no per-collection checks"], ["mt.check({domain: 'sharding'})", "only the sharding group. On a mongos: config servers, shards, routing table refreshes, other mongos, balancer, migrations, metadata, distributed locks; on a config server: members, commit point, migrations, metadata, distributed locks"], ["mt.check({group: false})", "the old flat table, no grouping"], ["mt.check({quick: true})", "skip per-collection checks (indexes, TTL, disk space); for many collections"], ["mt.check({maxColls: 5000, budgetMs: 120000})", "per-collection checks stop after 5000 collections or 2 minutes"], ["mt.check({thresholds: {lag: [30, 300], oplog: [48, 6]}})", "other thresholds for this run"], ["mt.config({checkThresholds: {longOps: [600, 3600]}})", "change the session's default thresholds"]], "o": [["quick", "true: do not scan every collection"], ["ignorePressure", "true: run the per-collection checks even when the server is under pressure (skipped by default); the old name deep still works"], ["issues", "true: show only problems and incomplete checks"], ["maxColls", "most collections the per-collection checks look at, 1000 by default (change it with mt.config()); 0 = no limit"], ["budgetMs", "most milliseconds the per-collection checks spend, 30000 by default; 0 = no limit"], ["thresholds", "thresholds for this run, e.g. {lag: [30, 300]}; keys and defaults in the table below"], ["domain", "sharding (mongos and config servers), concurrency, connections, transactions, storage, replication, config, collections, comma-separated; only these domains are shown and counted; without collections it is L2 (no per-collection checks), with it quick mode, the pressure guard, the open-file guard and the budget still apply; a wrong name fails before any request"], ["group", "false: the old flat table, without the domain column, domain statuses or next steps"], ["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; when cut short, the checks that use it (long operations, lock waits, long transactions, index builds) still report what they found, and are UNKNOWN when they found nothing"]], "c": [["domain", "the domain, written on the first row of each group"], ["header", "host, version, role, uptime"], ["check / status", "check, OK / WARN / CRIT / UNKNOWN / INFO / SKIP"], ["value", "what was measured"], ["advice", "advice, or the mt command to look closer"], ["last line", "count per status; how many collections the per-collection checks covered"], ["by domain", "each domain's status (the worst in it), counts per status, and in detail how many UNKNOWN / SKIP and why; for collections also how many collections the scan covered"], ["next steps", "read-only diagnostics to run for CRIT and WARN domains (a fixed table per check, L1 / L2 first, L3 marked to wait while the server is under pressure); never run automatically"]], "n": ["Startup warnings (any W/E: WARN), fsyncLock (CRIT), FCV below the binary version (WARN)", "Replica set: a member not PRIMARY / SECONDARY / ARBITER or with health != 1 (CRIT); lag >= 10 s WARN, >= 60 s CRIT; oplog window < 24 h WARN, < 3 h CRIT", "Delayed members (secondaryDelaySecs / slaveDelay) count only the lag beyond their configured delay; when the oplog is not full, the estimate of how much a full oplog covers is judged instead, and under an hour of history it is INFO", "Cache used >= 90% WARN, >= 95% CRIT; dirty >= 10% WARN, >= 20% CRIT; read/write tickets >= 80% in use WARN, >= 95% CRIT (from 7.0 the total adjusts itself; the current total is used)", "Lock queue >= 5 WARN, >= 50 CRIT; connections >= 80% WARN, >= 95% CRIT; operations over 60 s WARN (over 600 s CRIT); lock waits and transactions open 30+ s WARN", "Disk space: the file system holding the data directory >= 80% used WARN, >= 90% CRIT (fsUsedSize / fsTotalSize from dbStats); logs or a journal on another disk are not included", "TTL thread stopped or a database at profiler level 2: WARN; index builds in progress: INFO", "Per collection: TTL overdue by over 1 hour, redundant indexes, unused indexes (only after 7 days of uptime, not unique / ttl / shard key, nor indexes counted for under 7 days), reusable space over 30% and over 1 GB: WARN", "The numbers above are defaults. mt.check({thresholds: {...}}) changes them for one run; mt.config({checkThresholds: {...}}) changes the session defaults, merged by key, a key set to null goes back to its default and checkThresholds: null resets all; changed thresholds are listed at the end of the output. Bad values (key name, count, order, a percentage over 100) are an error and no check runs", "A check that cannot run (e.g. no privilege) becomes UNKNOWN on its own, with the reason; when part of a per-database / per-collection check fails, it is UNKNOWN with \"40/42 collections checked, 2 failed\" instead of OK, or WARN with that note if it found problems", "The four per-collection checks share one pass: one getIndexes and one $collStats per collection, $indexStats only after 7 days of uptime; past maxColls / budgetMs (counted from when listing starts) the pass stops, and checks that found nothing are UNKNOWN (only the first N/M collections checked; also when it ran out while listing), those that found problems stay WARN", "SKIP only means not applicable: replica set checks on a standalone, the two cache checks when the engine is not WiredTiger; on a mongos or a config server see the next notes", "On a mongos it checks only that mongos and the cluster as it sees it: config servers (no primary or none reachable CRIT; a member unreachable, or lastSeenConfigServerOpTime ≥30 seconds behind the local clock WARN, ≥120 seconds CRIT, threshold key cfgLag, clock differences included), shards (a shard with no primary or none reachable CRIT, a member unreachable WARN), routing table refreshes (counts since startup, INFO), other mongos (pinged in the last 24 hours but silent for over a minute, or mixed versions, WARN), the balancer (off INFO); long-running operations and long transactions use $currentOp with localOps, this mongos only (SKIP on a 3.6 mongos, which has no localOps; transactions through mongos start in 4.2); storage, replication, collections, FCV, the TTL thread and the profiler are left out: run it on each shard's primary", "On a mongos it does not connect to the shards: whether the shards and config servers are reachable comes from this mongos's replica set monitor (connPoolStats). Only listShards, config.mongos, balancerStatus and the config.changelog, collStats and config.locks / lockpings reads of the next note go to the config servers, each with maxTimeMS; when no config server member is reachable they are not sent, the shards come from connPoolStats and other mongos, the balancer and the config db checks are UNKNOWN; after one times out the rest are not waited on. On 8.0.4 with the config servers down, $currentOp on the mongos also waits out maxTimeMS", "On a mongos and on a config server: config server members (fewer than 3 WARN: on a mongos the members in its replica set monitor, hidden members not included; on the config server the voting members), migrations in the last 24 hours (config.changelog read newest first by $natural until 24 hours back, at most 20,000 entries, counting moveChunk.from and moveChunk.error as mt.balancer() does; any failure WARN), metadata size (counts of config.chunks and collections and how much of changelog is used, from collStats, listed only, INFO), distributed locks (locks held in config.locks on 3.6-6.0, held ≥15 minutes WARN, ≥60 minutes CRIT, threshold key distLock, holders whose lock and ping in config.lockpings are both past the WARN line named; from 7.0 there is no config.locks, SKIP). An 8.0 config shard (config in listShards) adds an INFO to the shards row", "On a config server (configsvr: true in the replica set configuration) the sharding group has the members, the commit point (on the primary, appliedOpTime minus lastCommittedOpTime, ≥30 seconds WARN, ≥120 seconds CRIT, same key cfgLag) and the three checks of the previous note; on a secondary the commit point and the three config db checks are SKIP (see them on the primary); for routing, the shards and the balancer use a mongos. The per-collection checks leave out admin, config and local, so with no user collections their four checks are SKIP instead of 0/0; other domains are as on any replica set", "The advice column holds advice or read-only commands to look further. Anything that changes the server (fsyncUnlock, turning the TTL thread back on, the profiler level, growing the oplog, compact) comes with a condition first, e.g. an fsyncLock may belong to a running backup; MongoTab never runs them itself", "The per-collection pass also stops when open files plus connections get close to 80% of the limit (maxOpenFiles); that stop cannot be turned off", "Reading the oplog, listing databases, profile and the per-collection checks need a read ticket and carry maxTimeMS; once one times out, the rest would most likely wait too, so they are marked UNKNOWN right away (not checked: ... already exceeded maxTimeMS). With read tickets exhausted, mt.check() finishes in about one maxTimeMS", "Before 4.4 the profiler check is SKIP: the profile command takes a database lock and makes writes queue while a transaction is open or a long write runs, and mt.check() has to be safe to run during an incident; look with mt.profile() instead (it first checks for operations holding write locks)", "When cache used, cache dirty, read / write tickets, lock queue or connections is CRIT the server is already struggling: the per-collection checks are skipped by default and the last line says why; {ignorePressure: true} runs them anyway", "With UNKNOWN checks, or SKIP because of quick mode or the pressure guard, the last lines say the check is incomplete rather than that nothing is wrong; SKIP for checks that do not apply does not count. Actions that change things stay in the advice column with their preconditions and are never next steps"], "s": ["status", "repl", "cache", "dupIdx", "unusedIdx"]}}, "ps": {"mysql": "SHOW PROCESSLIST", "zh": {"t": "正在执行的操作", "u": [["mt.ps()", "运行最久的在前"], ["mt.ps({secs: 5})", "只看运行超过 5 秒的"], ["mt.ps({ns: 'shop.orders'})", "只看某个集合；'shop' 匹配整个库"], ["mt.ps({all: true})", "包括空闲连接和内部线程"], ["mt.ps({sort: 'opid'})", "排序：'desc'（默认）、'asc'、'opid'，或 {ns: 1, secs: -1}"]], "o": [["secs", "只看运行超过这么多秒的"], ["ns", "库或 库.集合"], ["all", "true：同 currentOp 的 $all，包括空闲连接和内部线程"], ["sort", "'desc' / 'asc' / 'opid' / 按列名的排序文档"], ["limit", "最多列几个，默认 20（不跟 mt.config() 的 limit），0 = 全部"], ["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限。和 limit 不同：limit 是显示几行（0 = 全部），maxEntries 是安全上限，limit: 0 时也受它限制"]], "c": [["opid", "操作 ID，db.killOp(opid) 用它"], ["secs", "已经运行的秒数"], ["op", "query / getmore / insert / update / remove / command；空闲连接是 idle"], ["ns", "库.集合"], ["client / app", "客户端、appName"], ["lock", "在等锁时显示 WAIT"], ["plan", "计划摘要，COLLSCAN 是全表扫描"], ["command", "命令，去掉了驱动加的字段"]], "n": ["执行的是 $currentOp 聚合，分批返回；不用 currentOp 命令，因为它的结果装在一个文档里，连接、会话很多时超过 16MB 就失败", "过滤（active、secs、ns）、排序和条数都在服务端做，只传回要显示的那些：最多 limit 条（默认 20），多取一条看还有没有更多，有就在表下写明（不知道总数）；{limit: 0} 全部取回。按 secs、opid、ns 以外的列排序时全部取回来在 shell 里排", "$currentOp 不用读写票据：票据用完、别的命令都在排队时 mt.ps() 照样能用（实测 4.4～8.0）", "默认不显示空闲连接、内部线程、驱动的心跳长轮询和 mt.ps() 自己"], "s": ["locks", "txns", "conns", "cursors"]}, "en": {"t": "running operations", "u": [["mt.ps()", "longest running first"], ["mt.ps({secs: 5})", "only those running for 5+ seconds"], ["mt.ps({ns: 'shop.orders'})", "one collection; 'shop' matches the whole database"], ["mt.ps({all: true})", "include idle connections and internal threads"], ["mt.ps({sort: 'opid'})", "sort: 'desc' (default), 'asc', 'opid', or {ns: 1, secs: -1}"]], "o": [["secs", "only operations running at least this many seconds"], ["ns", "database or database.collection"], ["all", "true: like currentOp's $all, including idle connections and internal threads"], ["sort", "'desc' / 'asc' / 'opid' / a sort document on column names"], ["limit", "at most this many rows, 20 by default (not mt.config()'s limit), 0 = all"], ["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit. Unlike limit, which is how many rows to show (0 = all), maxEntries is a safety cap that also applies with limit: 0"]], "c": [["opid", "operation ID, used by db.killOp(opid)"], ["secs", "seconds running"], ["op", "query / getmore / insert / update / remove / command; idle for idle connections"], ["ns", "database.collection"], ["client / app", "client, appName"], ["lock", "WAIT while waiting for a lock"], ["plan", "plan summary; COLLSCAN is a full scan"], ["command", "the command, without driver fields"]], "n": ["Runs the $currentOp aggregation, which returns batches; not the currentOp command, whose result is one document that fails past 16 MB when there are many connections or sessions", "Filtering (active, secs, ns), sorting and the row limit run on the server, so only the rows to show come back: at most limit rows (20 by default), plus one to tell whether there are more, which is noted under the table (without a total); {limit: 0} fetches everything. Sorting on columns other than secs, opid and ns fetches everything and sorts in the shell", "$currentOp needs no read or write ticket: when tickets run out and other commands queue, mt.ps() still works (tested on 4.4 to 8.0)", "Hidden by default: idle connections, internal threads, drivers' awaitable hello and mt.ps() itself"], "s": ["locks", "txns", "conns", "cursors"]}}, "cursors": {"mysql": "SHOW PROCESSLIST WHERE Command = 'Sleep'", "zh": {"t": "打开着的游标", "u": [["mt.cursors()", "游标的计数，以及每个空闲的游标"], ["mt.cursors({secs: 600})", "只看空闲了 10 分钟以上的"], ["mt.cursors({ns: 'shop'})", "只看一个库；也可以写 'shop.orders'"]], "o": [["secs", "只列空闲了至少这么多秒的游标"], ["ns", "库名或 库.集合"], ["interval", "采样间隔（秒），默认 1；0 = 不采样，getMore 是启动以来的累计值"]], "c": [["表头", "open（打开着的游标数）、noTimeout（其中设了 noCursorTimeout 的）、pinned（正在被读的）、timedOut（启动以来因为空闲超时被回收的）、totalOpened（启动以来一共打开过多少，5.0 起）、getMore/s（每秒的 getMore，来自 opcounters.getmore）、opened/s（每秒新开的游标，5.0 起）、cursorTimeout（参数 cursorTimeoutMillis）、sessionTimeout（会话多久不用就过期，参数 localLogicalSessionTimeoutMinutes）"], ["cursorId", "游标 ID，关掉它时要用"], ["ns", "库.集合"], ["shard", "经 mongos 时，游标在哪个分片上"], ["idleSecs / ageSecs", "空闲了多少秒、打开了多少秒"], ["docs / batches", "已经返回了多少文档、多少批"], ["flags", "noTimeout、tailable、awaitData"], ["plan", "执行计划概要"], ["command", "打开这个游标的命令：find 的条件或 aggregate 的管道；程序带了 comment 时放在最前面；batchSize 之类游标本身的设置不列"]], "n": ["读的是 serverStatus().metrics.cursor 和 $currentOp 的 idleCursors（4.2 起）；之前只有表头的计数", "空闲多久会被回收：4.4 之前是 cursorTimeout；4.4 起（本地测的 4.4.30、5.0、6.0、7.0）会话里打开的游标不按 cursorTimeout 回收，要等会话过期（sessionTimeout）才关。现在的驱动和 mongosh 默认都用会话，所以 idleSecs 超过 cursorTimeout 的游标不一定有问题", "空闲游标的记录里没有客户端地址，要靠 ns、查询和 comment 判断是哪个程序；让程序给查询带上 comment 最方便", "按空闲时间从长到短排；最多列出空闲最久的 1000 个", "要看所有用户的操作，需要 inprog 权限（clusterMonitor 有）", "经 mongos 时：表头是 mongos 自己的游标计数；下面列的是各分片上的空闲游标，客户端的一个游标在每个涉及的分片上各有一个（shard 列）；command 里去掉了 mongos 加的内部字段", "关掉一个游标：db.getSiblingDB('库').runCommand({killCursors: '集合', cursors: [NumberLong('游标 ID')]})", "这些情况会在最后提示：有 noCursorTimeout 的游标；启动以来有游标因为空闲超时被回收"], "s": ["ps", "qstats"]}, "en": {"t": "open cursors", "u": [["mt.cursors()", "cursor counts, and each idle cursor"], ["mt.cursors({secs: 600})", "only cursors idle for 10 minutes or more"], ["mt.cursors({ns: 'shop'})", "only one database; 'shop.orders' works too"]], "o": [["secs", "only cursors idle for at least this many seconds"], ["ns", "database or database.collection"], ["interval", "seconds between the two samples, default 1; 0 = no sampling, getMore is the total since startup"]], "c": [["header", "open (cursors open now), noTimeout (of those, with noCursorTimeout), pinned (being read now), timedOut (closed for being idle since startup), totalOpened (opened since startup, 5.0+), getMore/s (getMore operations per second, from opcounters.getmore), opened/s (cursors opened per second, 5.0+), cursorTimeout (cursorTimeoutMillis), sessionTimeout (how long an unused session lasts, localLogicalSessionTimeoutMinutes)"], ["cursorId", "cursor ID, needed to close it"], ["ns", "database.collection"], ["shard", "through a mongos, the shard the cursor is on"], ["idleSecs / ageSecs", "seconds idle, and seconds since it was opened"], ["docs / batches", "documents and batches returned so far"], ["flags", "noTimeout, tailable, awaitData"], ["plan", "plan summary"], ["command", "the command that opened the cursor: the find filter or the aggregate pipeline; the program's comment comes first if it set one; cursor settings such as batchSize are left out"]], "n": ["Reads serverStatus().metrics.cursor and the idle cursors from $currentOp (idleCursors, 4.2+); before that only the counts on top", "When an idle cursor is closed: before 4.4 after cursorTimeout; from 4.4 (tested locally on 4.4.30, 5.0, 6.0, 7.0) cursors opened in a session are not closed after cursorTimeout but when the session expires (sessionTimeout). Current drivers and mongosh use sessions by default, so a cursor idle for longer than cursorTimeout is not necessarily a problem", "Idle cursors do not record the client address, so tell the program by ns, query and comment; having programs set a comment on queries makes this easy", "Sorted by idle time, longest first; at most the 1000 longest idle", "Seeing every user's operations needs the inprog privilege (clusterMonitor has it)", "Through a mongos: the header counts the mongos's own cursors; the table lists idle cursors on the shards, one per shard involved for each client cursor (shard column); internal fields mongos adds are removed from command", "To close a cursor: db.getSiblingDB('db').runCommand({killCursors: 'collection', cursors: [NumberLong('cursor ID')]})", "A note is printed at the end when there are noCursorTimeout cursors, or cursors were closed for being idle since startup"], "s": ["ps", "qstats"]}}, "slow": {"mysql": "mysql.slow_log", "zh": {"t": "慢查询（profiler）", "u": [["mt.slow()", "当前库，最新的在前"], ["mt.slow('shop')", "指定库，也可以传 db 对象"], ["mt.slow({ms: 500, ns: 'orders'})", "超过 500 毫秒的、orders 集合的"], ["mt.slow({sort: 'ms'})", "最慢的在前；'asc' 最早的在前，或排序文档"], ["mt.explainLog(1)", "对第 1 行做 explain；mt.logQuery(1) 转成查询语句"]], "o": [["ms", "只看耗时不少于这么多毫秒的"], ["ns", "集合名或 库.集合"], ["sort", "'desc'（默认，最新的在前）/ 'asc' / 'ms'（最慢的在前，要把 system.profile 整个读一遍再排）/ 排序文档"], ["count", "true：再算出符合条件的总数（对 system.profile 做一次 count）；平时只多取一条，看还有没有更多"]], "c": [["#", "行号，mt.explainLog(n) / mt.logQuery(n) 用它"], ["ts / ms", "结束时间、耗时（毫秒）"], ["op / ns / app / plan", "操作类型、库.集合、客户端的 appName、计划摘要"], ["error", "失败了的操作的错误，如 MaxTimeMSExpired: operation exceeded time limit；失败的操作服务端不记扫描数、修改数"], ["keysExamined / docsExamined", "扫了多少索引键、多少文档"], ["nreturned", "返回多少条（读）"], ["nMatched / nModified / nUpserted / ninserted / ndeleted", "写：匹配、修改、upsert、插入、删除了多少条"], ["keysInserted / keysDeleted", "改了多少索引键"], ["hasSortStage / usedDisk", "在内存里排序；排序或聚合用了磁盘"], ["numYield / writeConflicts", "让出锁的次数、写冲突的次数（0 时不显示）"], ["lockWaitMs / flowWaitMs / cacheWaitMs", "等锁、等 flow control、等缓存的时间（0 时不显示）"], ["diskRead / diskReadMs", "从磁盘读了多少、花了多久"], ["cpuMs / planningMs", "CPU 时间、选计划的时间（7.0 起）"], ["reslen / queryHash", "返回的大小、查询形状的哈希"], ["client / user", "客户端、用户"], ["command", "命令"]], "n": ["读的是 system.profile，不改 profiler 设置", "每行只列这条操作有的字段：读没有 nMatched，写没有 nreturned；numYield、writeConflicts 和几种等待是 0 时不列。lockWaitMs 大是在等锁，cacheWaitMs 大是缓存压力，diskReadMs 大是读盘，writeConflicts 多是热点文档", "profiler 默认关闭，每个库单独打开：db.setProfilingLevel(1, {slowms: 100})", "system.profile 是 1 MB 的 capped 集合，只有最近一段时间的", "默认按写入顺序倒着读（$natural: -1），读够 limit 条就停：system.profile 上没有 ts 的索引，按 ts 排序要整个读一遍再排；被调大了的 system.profile（几百 MB）上差别很明显。'ms' 或别的排序文档只能整个读一遍再排", "表头的 level、slowms 来自 profile 命令；4.4 之前库上有占着写锁的操作或没提交的事务时不查（会让写入排队，见 mt.help('profile')），表下写明，慢查询照常列出"], "s": ["explainLog", "logQuery", "log", "qstats", "profile"]}, "en": {"t": "slow queries (profiler)", "u": [["mt.slow()", "current database, newest first"], ["mt.slow('shop')", "another database; a db object works too"], ["mt.slow({ms: 500, ns: 'orders'})", "500 ms or more, orders collection only"], ["mt.slow({sort: 'ms'})", "slowest first; 'asc' oldest first, or a sort document"], ["mt.explainLog(1)", "explain row 1; mt.logQuery(1) turns it into a statement"]], "o": [["ms", "only operations that took at least this many milliseconds"], ["ns", "collection name or database.collection"], ["sort", "'desc' (default, newest first) / 'asc' / 'ms' (slowest first; reads all of system.profile and sorts it) / a sort document"], ["count", "true: also count every matching entry (one count on system.profile); otherwise one extra entry is read to tell whether there are more"]], "c": [["#", "row number, used by mt.explainLog(n) / mt.logQuery(n)"], ["ts / ms", "when it finished, duration (ms)"], ["op / ns / app / plan", "operation, database.collection, the client's appName, plan summary"], ["error", "the error of an operation that failed, e.g. MaxTimeMSExpired: operation exceeded time limit; the server records no scan or modify counts for a failed operation"], ["keysExamined / docsExamined", "index keys and documents scanned"], ["nreturned", "documents returned (reads)"], ["nMatched / nModified / nUpserted / ninserted / ndeleted", "writes: documents matched, modified, upserted, inserted, deleted"], ["keysInserted / keysDeleted", "index keys changed"], ["hasSortStage / usedDisk", "sorted in memory; a sort or aggregation used disk"], ["numYield / writeConflicts", "lock yields, write conflicts (hidden when 0)"], ["lockWaitMs / flowWaitMs / cacheWaitMs", "time waiting for locks, flow control, the cache (hidden when 0)"], ["diskRead / diskReadMs", "data read from disk and how long it took"], ["cpuMs / planningMs", "CPU time, time to choose a plan (7.0+)"], ["reslen / queryHash", "reply size, hash of the query shape"], ["client / user", "client, user"], ["command", "the command"]], "n": ["Reads system.profile; never changes profiler settings", "Each row lists only the fields that operation has: reads have no nMatched, writes no nreturned; numYield, writeConflicts and the waits are left out when 0. A large lockWaitMs means waiting for locks, cacheWaitMs cache pressure, diskReadMs reading from disk, many writeConflicts a hot document", "The profiler is off by default; turn it on per database: db.setProfilingLevel(1, {slowms: 100})", "system.profile is a 1 MB capped collection, so it only covers recent activity", "By default it reads in reverse insertion order ($natural: -1) and stops after limit entries: system.profile has no index on ts, so sorting by ts reads and sorts all of it, which shows on a system.profile grown to hundreds of MB. 'ms' or another sort document has to read and sort all of it", "The level and slowms in the header come from the profile command; before 4.4 they are not read while an operation or an open transaction holds a write lock on the database (it would make writes queue, see mt.help('profile')), which is noted under the table; the slow operations are listed as usual"], "s": ["explainLog", "logQuery", "log", "qstats", "profile"]}}, "profile": {"mysql": "SHOW VARIABLES LIKE 'slow_query%'", "zh": {"t": "profiler 设置", "u": [["mt.profile()", "所有库"], ["mt.profile('shop')", "只看一个库，也可以传 db 对象"]], "o": [], "c": [["表头", "slowms、sampleRate：整个实例共用，也决定哪些操作写进慢日志"], ["db / level", "库名、profiler 级别（0 关、1 只记慢操作、2 记所有操作）"], ["filter", "过滤条件（4.4 起）；设了以后这个库不再看 slowms、sampleRate"], ["docs / size", "system.profile 里有几条、占多大 / 上限（默认 1 MB）"], ["oldest / window", "最早一条的时间、最早到最晚隔了多久：慢查询能往回查多远"], ["最后几行", "常见的问题"]], "n": ["执行的是 db.getProfilingStatus()（profile: -1），以及 system.profile 的 $collStats 和最早、最晚一条", "这些情况会在最后提示：有库是 level 2；开着 profiler、system.profile 已经满了、只存了不到 1 小时；slowms 是 0（所有操作都会写进日志）", "system.profile 是固定大小的集合，满了就覆盖最早的；要存得久，先停掉 profiler，再用 db.createCollection('system.profile', {capped: true, size: ...}) 重建", "只能连 mongod；具体的慢查询用 mt.slow() 看", "4.4 之前 profile 命令（哪怕只是看设置）要拿库锁：库上有占着写锁的操作（没提交的事务、不让出锁的长写入）时它会排队，后面这个库的新写入也跟着排队（实测 3.6～4.2，插一条从 1 ms 变成 3～6 秒）。所以 4.4 之前先用 $currentOp 看：这个库上有运行超过 1 秒、占着写锁的操作，或者有占着写锁的事务（4.0 / 4.2 里看不出事务占着哪个库，有就都不查），就不查这个库的 level，写明原因；没有才查，最多等 1 秒。4.4 起不拿锁，照常查"], "s": ["slow", "log", "check"]}, "en": {"t": "profiler settings", "u": [["mt.profile()", "every database"], ["mt.profile('shop')", "one database; a db object works too"]], "o": [], "c": [["header", "slowms, sampleRate: instance-wide; they also decide which operations go to the slow-query log"], ["db / level", "database, profiler level (0 off, 1 slow operations, 2 every operation)"], ["filter", "filter expression (4.4+); once set, this database ignores slowms and sampleRate"], ["docs / size", "documents in system.profile, its size / limit (1 MB by default)"], ["oldest / window", "time of the oldest entry and how far the oldest and newest are apart: how far back slow queries go"], ["last lines", "common problems"]], "n": ["Runs db.getProfilingStatus() (profile: -1), plus $collStats and the first and last entry of system.profile", "A note is printed at the end when a database is at level 2; when the profiler is on and system.profile is full but holds under an hour; when slowms is 0 (every operation is written to the log)", "system.profile is a capped collection that overwrites its oldest entries when full; to keep more, stop the profiler and recreate it with db.createCollection('system.profile', {capped: true, size: ...})", "Must run on a mongod; look at the slow queries themselves with mt.slow()", "Before 4.4 the profile command (even just to look) takes a database lock: while an operation holds a write lock on the database (an open transaction, a long write that does not yield), it queues, and new writes to that database queue behind it (measured on 3.6 to 4.2: an insert went from 1 ms to 3 to 6 seconds). So before 4.4 it first looks at $currentOp: if an operation running over 1 second holds a write lock on the database, or any transaction holds a write lock (4.0 / 4.2 do not show which database a transaction holds, so then none is read), that database's level is not read and the reason is printed; otherwise it is read, waiting at most 1 second. From 4.4 it takes no lock and is read as usual"], "s": ["slow", "log", "check"]}}, "qstats": {"mysql": "SHOW STATUS LIKE 'Handler_read%'", "zh": {"t": "查询效率", "u": [["mt.qstats()", "间隔 1 秒采样两次，按每秒算"], ["mt.qstats({interval: 10})", "间隔 10 秒，数字更稳"], ["mt.qstats({interval: 0})", "只取一次，启动以来的累计值"], ["mt.qstats('read,scans')", "只看某几组"]], "o": [["interval", "采样间隔（秒），默认 1；0 = 不采样，显示启动以来的累计值"]], "c": [["read.keysExamined / docsExamined / returned", "扫描的索引键、扫描的文档、返回的文档"], ["read.keysPerReturned / docsPerReturned", "平均每返回 1 条文档扫了几个键、几条文档；docsPerReturned 远大于 1 说明索引不够好"], ["scans.collScans / collScansNonTailable", "全表扫描次数（4.4 起）；后者不算 oplog 这类 tailable 游标"], ["scans.inMemorySorts / sortSpills", "没用上索引、在内存里排序的次数；排序用到磁盘的次数（7.0 起）"], ["write.inserted / updated / deleted / conflicts", "插入、更新、删除的文档数，写冲突次数"], ["planCache.hits / misses", "计划缓存命中、没命中的次数（7.0 起，classic 引擎）"], ["cursors.*", "打开的游标数（其中 noTimeout、pinned 的个数），超时被关掉的游标数"], ["killed.maxTimeMS", "因为超过 maxTimeMS 被中止的操作（8.0 起）"], ["最后几行", "采样期间发现的问题"]], "n": ["数据来自 db.serverStatus().metrics，是整台的计数，不分集合；具体是哪个查询用 mt.slow()、mt.log('Slow query') 找", "采样期间出现这些情况会在最后提示：每返回 1 条文档扫了 100 条以上（并且每秒扫了 1000 条以上），有全表扫描，有排序用到磁盘", "采样间隔短时数字跳动大，可以用 {interval: 10}", "只能连 mongod", "两次采样之间连到了别的节点或者 mongod 重启过时，计数器不能相减，改用第二次的累计值并在开头写明"], "s": ["slow", "engine", "planCache"]}, "en": {"t": "query efficiency", "u": [["mt.qstats()", "sampled twice 1 s apart, per second"], ["mt.qstats({interval: 10})", "10 s apart, steadier numbers"], ["mt.qstats({interval: 0})", "one snapshot, totals since startup"], ["mt.qstats('read,scans')", "only some groups"]], "o": [["interval", "seconds between the two samples, default 1; 0 = no sampling, totals since startup"]], "c": [["read.keysExamined / docsExamined / returned", "index keys examined, documents examined, documents returned"], ["read.keysPerReturned / docsPerReturned", "keys and documents examined per document returned; docsPerReturned far above 1 means the indexes do not fit the queries"], ["scans.collScans / collScansNonTailable", "collection scans (4.4+); the latter leaves out tailable cursors such as the oplog's"], ["scans.inMemorySorts / sortSpills", "sorts done in memory without an index; sorts that spilled to disk (7.0+)"], ["write.inserted / updated / deleted / conflicts", "documents inserted, updated, deleted; write conflicts"], ["planCache.hits / misses", "plan cache hits and misses (7.0+, classic engine)"], ["cursors.*", "open cursors (and how many are noTimeout or pinned), cursors closed for timing out"], ["killed.maxTimeMS", "operations stopped for exceeding maxTimeMS (8.0+)"], ["last lines", "problems seen while sampling"]], "n": ["Comes from db.serverStatus().metrics, server-wide counters not split by collection; find the queries themselves with mt.slow() or mt.log('Slow query')", "A note is printed at the end when, while sampling, over 100 documents were examined per document returned (and over 1000 per second), there were collection scans, or sorts spilled to disk", "Short intervals jump around; try {interval: 10}", "Must run on a mongod", "When the two samples came from different nodes or mongod restarted in between, the counters cannot be subtracted, so the cumulative values from the second sample are shown, with the reason at the top"], "s": ["slow", "engine", "planCache"]}}, "cmdstats": {"mysql": "SHOW GLOBAL STATUS LIKE 'Com_%'", "zh": {"t": "命令分布", "u": [["mt.cmdstats()", "间隔 1 秒采样两次，列出这期间执行过的命令，每秒次数多的在前"], ["mt.cmdstats({groupBy: 'category'})", "按类别汇总"], ["mt.cmdstats({category: 'WRITE'})", "只看某一类"], ["mt.cmdstats({command: ['find', 'getMore']})", "只看某几个命令，也可以是正则"], ["mt.cmdstats({sort: 'failed%'})", "失败比例高的在前"], ["mt.cmdstats({interval: 0})", "只取一次，启动以来的累计值"]], "o": [["interval", "采样间隔（秒），默认 1；0 = 不采样，显示启动以来的累计值"], ["limit", "最多列几行，默认 20；groupBy 时全部列出"], ["sort", "'ops'（默认，最多的在前）、'failed'、'failed%'、'name'"], ["category", "类别，不分大小写，可以是数组：READ、WRITE、AGGREGATION、CURSOR、HEARTBEAT、MONITOR、REPLICATION、TRANSACTION、SESSION、DDL、SHARDING、AUTH、METADATA、DIAGNOSTIC、ADMIN、CONNECTIVITY、OTHER"], ["command", "命令名（不分大小写）、命令名数组或正则"], ["groupBy", "'category' = 按类别汇总"], ["all", "true = 这期间没执行过的命令也列出"]], "c": [["command / category", "命令名、类别"], ["ops / failed", "执行次数、其中 MongoDB 记为失败的次数；采样时是每秒的量。failed 不是业务失败：写入里的错误（重复键等）、writeConcernError 都不算，没权限的连 ops 都不算"], ["failed%", "failed 占 ops 的比例：MongoDB 记下的命令失败比例，不是业务失败率"], ["rejected", "被 query settings 拒绝的次数（8.0 起，有才显示）"], ["share%", "占全部命令的比例（按 ops；category、command 过滤之前的全部命令）"], ["commands / top", "groupBy 时：这一类执行过几种命令，次数最多的 3 种"], ["最后几行", "计数变小、不能相减的命令"]], "n": ["数据来自 db.serverStatus().metrics.commands，只执行 serverStatus，不读 profiler、oplog 和业务集合；mongod、mongos 都能用（mongos 上是 mongos 自己收到的命令）", "和 mt.status() 的 ops/s（opcounters）不是一回事：opcounters 的 command 不是这里各命令的总和，query、insert、getmore 等也是分开计的，两边对不上是正常的，不用对账", "类别只说明命令是干什么的，不代表是哪个业务发来的，也不是精确的读写属性（比如带 $out 的 aggregate 也会写）；hello / isMaster 是驱动和副本集成员的心跳（建连接时的握手也是它），归 HEARTBEAT", "不认识的命令归 OTHER，不会丢：以后版本新加的命令，以及 <UNKNOWN>（不存在的命令名，只有次数，没有 failed）", "failed 是 MongoDB 自己记下的命令失败次数，不是所有返回 ok: 0 的（3.6～8.0 实测，见 docs/zh/cmdstats-failed.md）：写入里的错误（重复键、批量写部分失败，ordered、unordered 都一样）和 writeConcernError，命令返回 ok: 1，不算；没权限的命令 total、failed 都不加；4.4 起 aggregate 用了不认识的阶段、8.0 上 find 的参数类型不对也都不加；3.6 上 findAndModify、aggregate、createIndexes 失败只加 total。超时、游标不存在、查询写错这类通常都算", "3.6、4.4 只列出启动以来用过的命令，5.0 起列出全部（几百个），默认只列这期间执行过的；serverStatus 里有 mt.cmdstats() 自己的两次", "两次采样之间连到了别的节点或者重启过时，改用第二次的累计值并在开头写明；某个命令的计数变小了的不算进来，在最后列出"], "s": ["status", "qstats", "top"]}, "en": {"t": "command breakdown", "u": [["mt.cmdstats()", "sampled twice 1 s apart; the commands that ran in between, most per second first"], ["mt.cmdstats({groupBy: 'category'})", "summed by category"], ["mt.cmdstats({category: 'WRITE'})", "one category only"], ["mt.cmdstats({command: ['find', 'getMore']})", "some commands only; a regex works too"], ["mt.cmdstats({sort: 'failed%'})", "highest failure rate first"], ["mt.cmdstats({interval: 0})", "one snapshot, totals since startup"]], "o": [["interval", "seconds between the two samples, default 1; 0 = no sampling, totals since startup"], ["limit", "most rows to list, default 20; with groupBy, all"], ["sort", "'ops' (default, most first), 'failed', 'failed%', 'name'"], ["category", "category, any case, or an array: READ, WRITE, AGGREGATION, CURSOR, HEARTBEAT, MONITOR, REPLICATION, TRANSACTION, SESSION, DDL, SHARDING, AUTH, METADATA, DIAGNOSTIC, ADMIN, CONNECTIVITY, OTHER"], ["command", "command name (any case), an array of names, or a regex"], ["groupBy", "'category' = sum by category"], ["all", "true = also list commands that did not run in between"]], "c": [["command / category", "command name, category"], ["ops / failed", "times run, and how many of those MongoDB recorded as failed; per second when sampled. failed is not an application error count: errors inside writes (duplicate keys and so on) and writeConcernError are not counted, and commands refused for lack of privilege are not even in ops"], ["failed%", "failed as a share of ops: the ratio of command failures MongoDB records, not an application error rate"], ["rejected", "rejected by query settings (8.0+, shown only when there are any)"], ["share%", "share of all commands by ops (all commands, before the category and command filters)"], ["commands / top", "with groupBy: how many commands of this category ran, and the 3 that ran most"], ["last lines", "commands whose counters went down and cannot be subtracted"]], "n": ["Comes from db.serverStatus().metrics.commands; runs serverStatus only, reads no profiler, oplog or user collections; works on mongod and mongos (on mongos, the commands mongos itself received)", "Not the same as the ops/s in mt.status() (opcounters): opcounters' command is not the sum of these commands, and query, insert, getmore and so on are counted apart, so the two will not add up; no need to reconcile them", "A category only says what a command does, not which application sent it, nor exactly whether it reads or writes (an aggregate with $out writes, for instance); hello / isMaster are the heartbeats of drivers and replica set members (and the handshake on a new connection), so they are HEARTBEAT", "Commands it does not know go to OTHER and are never dropped: commands added in later versions, and <UNKNOWN> (command names that do not exist; a count only, no failed)", "failed is the number of command failures MongoDB records itself, not every reply with ok: 0 (measured on 3.6 to 8.0, see docs/en/cmdstats-failed.md): errors inside writes (duplicate keys, bulk writes where some documents fail, ordered or unordered) and writeConcernError come back with ok: 1 and are not counted; a command refused for lack of privilege adds to neither total nor failed; from 4.4 an aggregate with an unknown stage, and on 8.0 a find with a wrongly typed argument, add to neither either; on 3.6 a failed findAndModify, aggregate or createIndexes adds to total only. Timeouts, missing cursors and malformed queries are usually counted", "3.6 and 4.4 list only the commands used since startup, 5.0+ list them all (hundreds); by default only the ones that ran in between are shown. serverStatus includes the two calls mt.cmdstats() makes itself", "When the two samples came from different nodes or the server restarted in between, the cumulative values from the second sample are shown, with the reason at the top; commands whose counters went down are left out and listed at the end"], "s": ["status", "qstats", "top"]}}, "top": {"mysql": "sys.schema_table_statistics", "zh": {"t": "各集合读写耗时（类似 mongotop）", "u": [["mt.top()", "间隔 1 秒采样两次，看这 1 秒内的耗时"], ["mt.top({interval: 5})", "间隔 5 秒"], ["mt.top({interval: 0})", "只取一次，看启动以来的累计值"], ["mt.top({ns: 'shop'})", "只看一个库；'shop.orders' 只看一个集合"]], "o": [["interval", "采样间隔秒数，默认 1；0 = 启动以来累计"], ["ns", "库或 库.集合"]], "c": [["ns", "库.集合"], ["totalMs", "这段时间里所有操作的耗时（毫秒）"], ["readMs / writeMs", "其中读锁、写锁的耗时"], ["ops", "操作次数"]], "n": ["执行的是 db.adminCommand({top: 1})，两次相减", "操作结束时才记时间，还在跑的长查询看 mt.ps()", "只能连 mongod", "两次采样之间连到了别的节点或者 mongod 重启过时，计数器不能相减，改用第二次的累计值并在开头写明；某个集合删掉重建过（计数变小）时不列出，表下写明"], "s": ["ps", "status"]}, "en": {"t": "time per collection (like mongotop)", "u": [["mt.top()", "two samples 1 second apart: time spent in that second"], ["mt.top({interval: 5})", "5 seconds apart"], ["mt.top({interval: 0})", "one sample: totals since startup"], ["mt.top({ns: 'shop'})", "one database; 'shop.orders' for one collection"]], "o": [["interval", "seconds between samples, 1 by default; 0 = totals since startup"], ["ns", "database or database.collection"]], "c": [["ns", "database.collection"], ["totalMs", "time spent by all operations in the interval (ms)"], ["readMs / writeMs", "of which under read / write locks"], ["ops", "number of operations"]], "n": ["Runs db.adminCommand({top: 1}) and subtracts two samples", "Time is recorded when an operation finishes; use mt.ps() for long ones still running", "Must run on a mongod", "When the two samples came from different nodes or mongod restarted in between, the counters cannot be subtracted, so the cumulative values from the second sample are shown, with the reason at the top; a collection whose counters went down (dropped and recreated) is left out and named under the table"], "s": ["ps", "status"]}}, "locks": {"mysql": "sys.innodb_lock_waits", "zh": {"t": "谁在等锁、锁被谁占着", "u": [["mt.locks()", "有人排队的锁，以及挡住它们的持有者"], ["mt.locks({all: true})", "所有被占用的锁，包括没人排队的"]], "o": [["all", "true：列出所有被占用的锁"], ["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；读到第 10001 条就停，表下写明结果不完整，没列出的不代表没有"]], "c": [["resource", "锁资源，如 Collection shop.orders；全局锁显示 Global 3 这样的编号"], ["mode", "IS / IX 意向共享 / 意向排他，S 共享，X 排他"], ["state", "HOLD 占着，WAIT 在排队"], ["opid / secs", "操作 ID、已运行秒数"], ["client / desc", "客户端、连接名或内部线程名"], ["op / ns / command", "操作类型、库.集合、命令"]], "n": ["用 lockInfo 拿持有者和排队者，按 opid 关联 currentOp", "默认只列和排队者冲突的持有者", "普通读写之间的冲突是 WriteConflict 重试，不是等锁", "只能连 mongod"], "s": ["ps", "txns"]}, "en": {"t": "lock waits", "u": [["mt.locks()", "locks with waiters, and the holders blocking them"], ["mt.locks({all: true})", "every lock that is held, waiters or not"]], "o": [["all", "true: every lock that is held"], ["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; it stops at entry 10001 and says under the table that the result is incomplete"]], "c": [["resource", "lock resource, e.g. Collection shop.orders; global locks show as a number such as Global 3"], ["mode", "IS / IX intent shared / intent exclusive, S shared, X exclusive"], ["state", "HOLD holds it, WAIT is queued"], ["opid / secs", "operation ID, seconds running"], ["client / desc", "client, connection or internal thread name"], ["op / ns / command", "operation, database.collection, command"]], "n": ["Uses lockInfo for holders and waiters, joined with currentOp by opid", "By default only holders that conflict with a waiter are listed", "Conflicts between ordinary reads and writes are retried (WriteConflict), not lock waits", "Must run on a mongod"], "s": ["ps", "txns"]}}, "waits": {"mysql": "performance_schema.events_waits_summary_global_by_event_name", "zh": {"t": "各种等待", "u": [["mt.waits()", "间隔 1 秒采样两次，看这 1 秒里各种等待：锁、读写票据、flow control、写冲突、缓存、应用线程读写盘、WiredTiger 内部的锁"], ["mt.waits({interval: 5})", "采样间隔 5 秒"], ["mt.waits({interval: 0})", "只取一次，是启动以来的累计值"], ["mt.waits({all: true})", "没有等待的行也列出来"]], "o": [["interval", "采样间隔秒数，默认 1；0 = 启动以来的累计值"], ["all", "true = 列出所有行；默认锁的 Global / Database / Collection、票据、flow control、写冲突、缓存、磁盘总是列，其余有等待才列"], ["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；读到第 10001 条就停，表下写明结果不完整，没列出的不代表没有"]], "c": [["activeOps / waitingForLock / waitingForFlowControl（表头）", "这一刻（$currentOp）客户端连接上在执行的操作几个；在等锁、在等 flow control 的几个（包括内部线程）"], ["lockQueue / cacheUsed / cacheDirty（表头）", "全局锁现在排队的读、写（globalLock.currentQueue）；缓存用了多少、脏数据占多少"], ["kind / item", "哪一类等待、具体是哪个：lock（锁的资源）、ticket（read / write）、flowControl、writeConflict、cache（appEvict 应用线程帮忙驱逐、waitForCache 等缓存、timedOutForCache）、disk（appRead / appWrite 应用线程自己读写盘）、wtLock（WiredTiger 内部的锁）"], ["waits/s", "这段时间里的等待次数（写冲突是重试次数）：锁是开始等的次数，票据是排完队的次数"], ["waitMs/s", "所有线程等的时间合计 ÷ 秒数：1000 大约相当于一直有 1 个线程在等"], ["avgMs", "waitMs ÷ waits，按这段时间的增量估算，不是已经结束的等待的平均时长（有次数和时间的行才有）；口径见说明"], ["now", "这一刻的状态：票据是用了几个 / 一共几个（7.0 起有排队的个数），flow control 在限流时是 isLagged 和限速"]], "n": ["只读 serverStatus（两次）和一次 $currentOp，不读集合，开销和 mt.status() 差不多", "表头的 activeOps 只数客户端连接上在执行的操作，不算 $currentOp 自己和驱动心跳的长轮询（4.4 起带 maxAwaitTimeMS 的 hello），和 mt.ps() 一样；$currentOp 在服务端就过滤，只取在等锁、在等 flow control 的和这些操作", "各行口径不同，同一个操作可能同时算在几行里（等锁时也在等票据），不相加，也不判断谁是原因；看出哪一类多以后，用 mt.locks()、mt.engine()、mt.flow()、mt.conflicts()、mt.ps() 细看", "各行的次数和时间记的时机不同（实测）：锁的次数在开始等时记，时间边等边记（3.6、8.0 上一个写等 fsyncLock，时间每秒涨约 1000 ms，次数只加 1），所以采样前就在等的让 avgMs 偏大，快结束时才开始的让它偏小；票据排队（7.0 起）的次数和时间都在排完队时记（7.0、8.0 上排了 6 秒的写，排完时一次记上 6 秒），avgMs 是这段时间排完队的平均时长，排了很久的会整段算在排完的那一秒，还在排的看 now 里的 queue；缓存、磁盘、WiredTiger 内部的锁每次通常只有微秒到毫秒，跨采样边界的影响很小", "票据：7.0 起才有排队的次数和时间，之前只看得到现在用了几个；8.0 起在 queues.execution，normalPriority 和 exempt 两组加在一起", "flow control 4.2 起才有，只在副本集上；写冲突没有等待时间，只有次数", "4.4 起没等过的锁资源没有计数，Global / Database / Collection 这时显示 0", "只能连 mongod"], "s": ["locks", "engine", "flow"]}, "en": {"t": "every kind of wait", "u": [["mt.waits()", "samples twice 1 s apart for the waits in that second: locks, read / write tickets, flow control, write conflicts, the cache, application threads reading and writing disk, WiredTiger internal locks"], ["mt.waits({interval: 5})", "sample 5 s apart"], ["mt.waits({interval: 0})", "read once: totals since startup"], ["mt.waits({all: true})", "also list rows with no waits"]], "o": [["interval", "seconds between samples, default 1; 0 = totals since startup"], ["all", "true = list every row; by default the Global / Database / Collection locks, tickets, flow control, write conflicts, cache and disk are always listed and the rest only when they had waits"], ["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; it stops at entry 10001 and says under the table that the result is incomplete"]], "c": [["activeOps / waitingForLock / waitingForFlowControl (header)", "right now ($currentOp): operations running on client connections; those waiting for a lock or for flow control (internal threads included)"], ["lockQueue / cacheUsed / cacheDirty (header)", "readers and writers queued on the global lock now (globalLock.currentQueue); how full the cache is and how much of it is dirty"], ["kind / item", "the kind of wait and which one: lock (the lock resource), ticket (read / write), flowControl, writeConflict, cache (appEvict = application threads helping evict, waitForCache, timedOutForCache), disk (appRead / appWrite = application threads reading and writing disk themselves), wtLock (WiredTiger internal locks)"], ["waits/s", "waits in this period (for write conflicts, retries): for locks the waits that started, for tickets the waits that left the queue"], ["waitMs/s", "time all threads spent waiting ÷ seconds: 1000 is about one thread waiting the whole time"], ["avgMs", "waitMs ÷ waits, estimated from this period's increments, not the average length of waits that ended (only for rows with both a count and a time); see the notes"], ["now", "the state right now: for tickets, in use / total (from 7.0 also how many are queued); for flow control while throttling, isLagged and the rate limit"]], "n": ["It reads only serverStatus (twice) and $currentOp once, no collections, about the cost of mt.status()", "activeOps in the header counts only operations running on client connections, not $currentOp itself or drivers' heartbeat long polls (from 4.4, a hello with maxAwaitTimeMS), as mt.ps() does; $currentOp is filtered on the server and returns only those, plus the ones waiting for a lock or for flow control", "Rows are measured differently and one operation can count in several rows (waiting for a lock and for a ticket at once), so they are not added up and no row is named as the cause; once you see which kind is high, look closer with mt.locks(), mt.engine(), mt.flow(), mt.conflicts() and mt.ps()", "Rows record their counts and times at different moments (measured): a lock wait is counted when it starts and its time accrues while it waits (on 3.6 and 8.0, a write waiting on fsyncLock adds about 1000 ms a second but only 1 to the count), so a wait that began before the sample makes avgMs high and one that began near the end makes it low; queueing for a ticket (7.0+) records both count and time when the wait leaves the queue (on 7.0 and 8.0 a write that queued for 6 seconds adds all 6 seconds at once when it gets its ticket), so avgMs is the average of the waits that ended in this period, a long wait lands whole in the second it ended, and those still queued show in now as queue; cache, disk and WiredTiger internal lock waits are usually microseconds to milliseconds each, so the sample edges matter little", "Tickets: counts and times for queueing exist from 7.0; before that only how many are in use now. From 8.0 they are in queues.execution, with the normalPriority and exempt groups added together", "Flow control exists from 4.2, on replica sets only; write conflicts have a count but no wait time", "From 4.4 a lock resource that never waited has no counters; Global / Database / Collection then show 0", "mongod only"], "s": ["locks", "engine", "flow"]}}, "conflicts": {"mysql": "SHOW STATUS LIKE 'Innodb_row_lock%'", "zh": {"t": "写冲突", "u": [["mt.conflicts()", "整台每秒的冲突数、执行中冲突过的操作、最近 10 分钟有冲突的操作（按集合、操作和写法）"], ["mt.conflicts({quick: true})", "只看整台和执行中的，不读 profiler / 日志；冲突很多时先用它"], ["mt.conflicts('shop.orders', {minutes: 30})", "只看一个集合（或一个库），看最近 30 分钟"], ["mt.conflicts({source: 'log'})", "只看慢日志（默认有 profiler 记录就用 profiler）"]], "o": [["quick", "true：只看整台速率和 $currentOp"], ["interval", "整台速率的采样间隔（秒），默认 1；0 = 启动以来的累计值"], ["minutes", "看最近多少分钟的记录，默认 10"], ["source", "'profile' / 'log'；默认有 profiler 记录就用 profiler，没有就用慢日志"], ["maxEntries / maxEntriesPerDb", "最多读多少条 profiler 记录：全局默认 10000、每个库 2000（$currentOp 用固定的上限 10000 条）"], ["limit", "每张表最多列几行，默认 20"]], "c": [["表头", "conflicts（每秒写冲突次数）、updated / deleted（每秒更新、删除的文档数）、conflicts/updated（两者的比值）；有 temporarilyUnavailableErrors 等计数时一并列出"], ["执行中", "opid、secs、op（update、delete、findAndModify 等）、ns、shape（查询形状）、_id、writeConflicts（执行到现在冲突了几次）、client、app"], ["最近", "ns、op（update、delete、findAndModify 等）、shape、ops（有冲突的条数）、conflicts（合计）、maxPerOp、failed（有冲突且失败了的条数）、errors（失败原因）、topIds（冲突最多的 _id）、app"]], "n": ["只读：不打开 profiler，不改日志级别", "整台的冲突数来自 serverStatus().metrics.operation.writeConflicts，3.6～8.0 都有", "执行中冲突过的操作来自 $currentOp 的 writeConflicts，4.2 起才有；只说明它执行到现在冲突过几次，不代表此刻正在冲突", "最近的来自 profiler 或慢日志，一次只用一个，不重复计数。profiler：各库 system.profile 按 $natural 倒着读最新的，不带条件、读够就停（没有索引，带条件要读完整个集合），在 shell 里按时间和 writeConflicts 过滤；全局最多 10000 条、每个库 2000 条。慢日志：getLog 只有最近 1024 行", "profiler level 1 和慢日志只记录慢操作：冲突了但不慢的只计入整台的冲突数", "查询形状把值换成 ?，保留字段名和操作符；不用 queryHash（3.6、4.0 没有，7.0 的 update 也没有）。_id 的等值（包括 $eq、$and 里的）算明确的目标", "failed 只算有冲突、最后也失败了的；超时等失败不一定是冲突造成的", "冲突集中度：冲突最多的集合、写法、_id 各占多少，只算记录下来的操作", "只能连 mongod"], "s": ["locks", "slow", "ps", "qstats"]}, "en": {"t": "write conflicts", "u": [["mt.conflicts()", "conflicts per second for the server, running operations that hit them, operations with conflicts in the last 10 minutes (by collection, operation and query shape)"], ["mt.conflicts({quick: true})", "the server and running operations only, no profiler or log; use it first when conflicts are heavy"], ["mt.conflicts('shop.orders', {minutes: 30})", "one collection (or database), the last 30 minutes"], ["mt.conflicts({source: 'log'})", "the slow log only (by default the profiler when it has entries)"]], "o": [["quick", "true: only the server-wide rates and $currentOp"], ["interval", "sampling interval in seconds for the server-wide rates, 1 by default; 0 = totals since startup"], ["minutes", "how many minutes back to look, 10 by default"], ["source", "'profile' / 'log'; by default the profiler when it has entries, otherwise the slow log"], ["maxEntries / maxEntriesPerDb", "how many profiler entries to read at most: 10000 in all and 2000 per database by default ($currentOp has its own fixed cap of 10000 entries)"], ["limit", "rows per table, 20 by default"]], "c": [["header", "conflicts (write conflicts per second), updated / deleted (documents updated, deleted per second), conflicts/updated (their ratio); temporarilyUnavailableErrors and the like when present"], ["running", "opid, secs, op (update, delete, findAndModify and so on), ns, shape (query shape), _id, writeConflicts (conflicts so far), client, app"], ["recent", "ns, op (update, delete, findAndModify and so on), shape, ops (operations with conflicts), conflicts (total), maxPerOp, failed (operations that had conflicts and failed), errors (why), topIds (the _id values with most conflicts), app"]], "n": ["Read-only: never turns the profiler on or changes log levels", "The server-wide count is serverStatus().metrics.operation.writeConflicts, on 3.6 to 8.0", "Running operations with conflicts come from writeConflicts in $currentOp, from 4.2; it tells how many conflicts an operation has had so far, not that it is conflicting right now", "Recent operations come from the profiler or the slow log, one per call, never both. Profiler: each database's system.profile is read newest first by $natural, with no condition, stopping at the limit (it has no index, so a condition would read the whole collection), and filtered by time and writeConflicts in the shell; at most 10000 entries in all and 2000 per database. Slow log: getLog keeps only the last 1024 lines", "Profiler level 1 and the slow log record slow operations only: conflicts in operations that were not slow are only in the server-wide count", "The query shape replaces values with ?, keeping field names and operators; queryHash is not used (3.6 and 4.0 lack it, and 7.0 updates too). An equality on _id (including $eq and inside $and) counts as an explicit target", "failed counts only operations that had conflicts and then failed; a timeout or other failure is not necessarily caused by the conflicts", "Concentration: the share of conflicts in the top collection, query shape and _id, over recorded operations only", "Must run on a mongod"], "s": ["locks", "slow", "ps", "qstats"]}}, "hot": {"mysql": "performance_schema.data_lock_waits", "zh": {"t": "热点", "u": [["mt.hot()", "各集合每秒写入多少（间隔 1 秒采样两次），这一刻同时在改同一个文档、用同一种写法的写操作"], ["mt.hot('shop.orders')", "只看某个库或集合"], ["mt.hot({interval: 0})", "写入次数用启动以来的累计值，不等"], ["mt.hot('shop', {history: true})", "再读最近 30 秒的 oplog，找被更新得最多的文档"], ["mt.hot({history: true, op: 'write', seconds: 60})", "插入、更新、删除合在一起，看最近 60 秒"]], "o": [["interval", "top 的采样间隔（秒），默认 1；0 = 启动以来的累计值"], ["limit", "每张表最多列几行，默认 20；0 = 全部"], ["history", "true = 再读 oplog，按文档统计最近的写入"], ["seconds", "history 时读最近几秒的 oplog，默认 30"], ["op", "history 时统计哪种写入：'update'（默认）、'insert'、'delete'、'write'（合计）"], ["maxEntries", "history 时最多读几条 oplog，默认 50000；读到就停（$currentOp 用固定的上限 10000 条）"], ["maxEvents", "history 时最多统计几次文档写入（事务展开以后），默认 100000"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["写入：inserts / updates / deletes", "各集合插入、更新、删除的次数（top，按操作算，不是文档数）；采样时是每秒的量"], ["写入：writeMs", "拿着写锁的时间（毫秒，top 的 writeLock）；操作结束时才记，等了很久的写入结束那一下会一下子加很多"], ["同一文档：ns / _id", "被两个以上写操作同时在改的文档（条件里明确给了 _id）"], ["同一写法：op / shape / distinctIds", "两个以上写操作用的同一种写法（update、delete、findAndModify 加上条件的形状），其中明确给了几个不同的 _id"], ["ops / shapes", "这一组有几个写操作；同一文档时有几种不同的写法"], ["maxSecs / waitingForLock", "这一组里最长已经执行了几秒；在等锁的有几个"], ["writeConflicts", "这一组的写操作到现在一共冲突了几次（4.2 起）"], ["apps", "客户端的 appName"], ["shard", "经 mongos 时：在哪个分片上"], ["oplog：from / to / seconds", "实际统计到的时间段（读到上限时比 seconds 短）"], ["oplog：oplogEntries / events / events/s", "读了几条 oplog；其中符合条件的文档写入次数，平均每秒几次"], ["oplog：documents / top1% / top5% / top10% / maxPerDoc", "写到了几个不同的文档；写得最多的 1、5、10 个文档占多少；单个文档最多几次"], ["oplog：count / share% / perSec / writes", "每个文档被写了几次、占多少、平均每秒几次；op: 'write' 时 writes 是更新、插入、删除各几次（u / i / d）"]], "n": ["执行 top（采样两次，同 mt.top()）和 $currentOp，不读 profiler、oplog 和业务集合", "执行中的写操作只看这一刻：写入都很快时很难碰上，可以多跑几次；记录下来的写冲突用 mt.conflicts() 看", "只有条件里明确给了 _id 等值（_id: v、_id: {$eq: v}、$and 里的）才认为是改同一个文档；按别的字段改的只进“同一种写法”，distinctIds 是 0。插入没有条件，不分组", "写法不同、改的是同一个文档的归到一组（shapes 大于 1）；写法只看条件，不看改了什么", "多个写操作一直在冲突（writeConflicts 很大、maxSecs 在涨），常见的原因是有没提交的事务占着这个文档：用 mt.txns() 看", "命令太长被截断（$truncated）的写操作看不出改的是哪个文档，不分组，在最后写明有几个", "经 mongos 时没有 top，只看执行中的写入（各分片上的），分组时带上分片；各集合的写入要连各分片的主节点看", "两次采样之间连到了别的节点或者重启过时，写入次数改用第二次的累计值并在开头写明；集合删掉重建过的不列出，表下写明", "history 读 local.oplog.rs：服务端只按时间读，只取时间、操作、集合和 _id，ns 和 op 在 shell 里过滤，读到 maxEntries 条就停。4.4 起从 seconds 秒前往后读；3.6～4.2 上从最新的往前读到 seconds 秒前（带 oplogReplay 时这几个版本不按投影返回），读到上限时留下的是最新的。读到上限、超时时写明实际覆盖了哪一段。在主节点上也有开销，可以连从节点跑", "history 统计的是文档级的写入：一条 updateMany 改了几条文档，oplog 里就有几条；没改动的 update 不进 oplog；只有写成功了的，冲突重试、最后失败的看 mt.conflicts()。文档按 _id 算", "history 里的事务：applyOps 展开，每一项算一次。拆成多条的大事务（4.2 起）照常算。跨分片事务（prepare）要在读到的范围里看到提交才算，回滚的不算，没看到提交的在最后写明有几次", "history 经 mongos 看不了（oplog 在各分片上）：连各分片的成员执行"], "s": ["conflicts", "txns", "top"]}, "en": {"t": "hot spots", "u": [["mt.hot()", "writes per second per collection (sampled twice 1 s apart), and write operations changing the same document or using the same query shape right now"], ["mt.hot('shop.orders')", "one database or collection"], ["mt.hot({interval: 0})", "write counts since startup, no waiting"], ["mt.hot('shop', {history: true})", "also read the last 30 s of the oplog for the documents updated most"], ["mt.hot({history: true, op: 'write', seconds: 60})", "inserts, updates and deletes together, over the last 60 s"]], "o": [["interval", "seconds between the two top samples, default 1; 0 = totals since startup"], ["limit", "most rows per table, default 20; 0 = all"], ["history", "true = also read the oplog and count recent writes per document"], ["seconds", "with history: how many recent seconds of the oplog to read, default 30"], ["op", "with history: which writes to count: 'update' (default), 'insert', 'delete', 'write' (all)"], ["maxEntries", "with history: most oplog entries to read, default 50000; it stops there ($currentOp has its own fixed cap of 10000 entries)"], ["maxEvents", "with history: most document writes to count (after expanding transactions), default 100000"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["writes: inserts / updates / deletes", "inserts, updates and deletes per collection (top; operations, not documents); per second when sampled"], ["writes: writeMs", "time spent holding the write lock (ms, top's writeLock); recorded when an operation ends, so a write that waited long adds a lot at once"], ["same document: ns / _id", "a document that two or more write operations are changing at once (the filter names its _id)"], ["same shape: op / shape / distinctIds", "a query shape (update, delete or findAndModify plus the shape of the filter) used by two or more write operations, and how many different _id values they name"], ["ops / shapes", "how many write operations in the group; for the same document, how many different shapes"], ["maxSecs / waitingForLock", "the longest running time in the group, in seconds; how many are waiting for a lock"], ["writeConflicts", "write conflicts the group's operations have had so far (4.2+)"], ["apps", "the clients' appName"], ["shard", "through mongos: which shard"], ["oplog: from / to / seconds", "the period actually counted (shorter than seconds when a limit was hit)"], ["oplog: oplogEntries / events / events/s", "oplog entries read; matching document writes among them, and per second"], ["oplog: documents / top1% / top5% / top10% / maxPerDoc", "how many documents were written; the share of the 1, 5 and 10 written most; the most writes on one document"], ["oplog: count / share% / perSec / writes", "writes on each document, its share, per second; with op: 'write', writes is updates, inserts and deletes (u / i / d)"]], "n": ["Runs top (sampled twice, like mt.top()) and $currentOp; reads no profiler, oplog or user collections", "Running writes are a snapshot of this moment: fast writes are hard to catch, so run it a few times; recorded write conflicts are in mt.conflicts()", "Only a filter that names the _id (_id: v, _id: {$eq: v}, or inside $and) counts as the same document; writes by other fields go to the same-shape table only, with distinctIds 0. Inserts have no filter and are not grouped", "Writes with different shapes on the same document form one group (shapes above 1); the shape is the filter's, not the update's", "When writes keep conflicting (large writeConflicts, growing maxSecs), an open transaction holding the document is a common cause: see mt.txns()", "Writes whose command was truncated ($truncated) have no known target, are not grouped, and are counted at the end", "Through mongos there is no top, so only the running writes (on the shards) are shown, grouped per shard; for writes per collection, connect to each shard's primary", "When the two samples came from different nodes or the server restarted in between, the write counts are the cumulative values from the second sample, with the reason at the top; collections dropped and recreated are left out, with a line under the table", "history reads local.oplog.rs: the server reads by time only and returns just the time, operation, collection and _id; ns and op are filtered in the shell, and it stops after maxEntries entries. From 4.4 it reads forward from seconds ago; on 3.6 to 4.2 it reads from the newest back to seconds ago (with oplogReplay these versions ignore the projection), so a cut keeps the newest. When a limit or a timeout cuts it short, the notes say which part was covered. It costs the primary too, so you can run it on a secondary", "history counts document-level writes: an updateMany that changes n documents is n oplog entries; an update that changes nothing is not in the oplog; only successful writes are there, so for conflict retries and writes that failed see mt.conflicts(). Documents are counted by _id", "Transactions in history: applyOps is expanded and each item counts once. Large transactions split into several entries (4.2+) count as usual. Cross-shard transactions (prepare) count only when their commit is in what was read; aborted ones do not count; writes whose commit was not seen are counted at the end", "history does not work through mongos (the oplog is on each shard): run it on a member of each shard"], "s": ["conflicts", "txns", "top"]}}, "bigops": {"mysql": "sys.statement_analysis (rows_sent)", "zh": {"t": "搬运大量数据的读写", "u": [["mt.bigops()", "最近 10 分钟 profiler / 慢日志里单条返回或读盘 1 MB 以上的读，以及按写法汇总"], ["mt.bigops('shop', {minMB: 4})", "只看某个库或集合，门槛 4 MB"], ["mt.bigops({source: 'log'})", "只看慢日志（默认有 profiler 记录就用 profiler）"], ["mt.bigops({history: true})", "再看最近 30 秒 oplog 里大的写入（4.4 起）"]], "o": [["minMB", "多大算大（单条；汇总时是合计），默认 1"], ["minutes", "看最近几分钟的读，默认 10"], ["source", "读的来源：'auto'（默认）、'profile'、'log'"], ["maxEntries", "最多读几条记录：profiler 全局默认 10000（每库 maxEntriesPerDb 2000）；history 时 oplog 默认 50000"], ["history", "true = 再读 oplog 看大的写入（4.4 起）"], ["seconds", "history 时读最近几秒的 oplog，默认 30"], ["limit", "每张表最多列几行，默认 20；0 = 全部"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["读：size / sizeType", "大小和种类：response 是返回给客户端的（responseLength / reslen）；diskRead 是从磁盘读进缓存的（storage.data.bytesRead），包括索引页，不是文档大小"], ["读：op / shape / ms / nreturned / app", "命令、条件的形状、耗时、返回几条、客户端"], ["读：avgResultBytes", "每条结果平均多大（只对 response 算）"], ["汇总：ops / count / avg / max / total", "按集合 + 写法 + sizeType 汇总所有记录（单条不大的也算）：有哪些命令、几次、平均、最大、合计；getMore 算到开游标的那条命令的写法上"], ["写：from / to / seconds / oplogEntries / writes / bytes", "实际统计的时间段、读了几条 oplog、其中几次插入和更新、合计多大"], ["写：sizeType", "insertDoc（插入的整条文档）、replacementDoc（整条替换）、oplogUpdatePayload（update 在 oplog 里记的修改内容）"]], "n": ["读来自 profiler 或慢日志，一次只用一个，规则同 mt.conflicts()：只读 system.profile（按 $natural 倒着读，有上限）和 getLog，不打开 profiler，不改日志级别", "只有慢操作会被记录（profiler level 1、慢日志都看 slowms，还受 sampleRate、filter 影响）：返回很多但很快的读不在这里", "4.4 之前 getLog 每行只有前 512 个字符（4.2 是 1024 个），命令长时后面的 reslen、耗时被截掉，这样的读统计不到或没有耗时", "不同 sizeType 分开排、分开汇总，不相加；diskRead 不算每条平均", "history 用 aggregate 在服务端算 oplog 条目的大小（$bsonSize，4.4 起），只传回大小和键，不传内容；服务端只按时间读，读到 maxEntries 条就停。在主节点上也有开销，可以连从节点跑", "oplogUpdatePayload 不是写盘的量：几十字节的修改可能落在很大的文档上；集合里文档平均多大用 mt.colls() 或 mt.desc() 看", "事务和 8.0 起的批量插入写在 applyOps 里，每一项单独算大小；跨分片事务按 prepare 时写的算，不看有没有提交。经 mongos 看不了 oplog，连各分片的成员执行"], "s": ["slow", "hot", "colls"]}, "en": {"t": "reads and writes that move a lot of data", "u": [["mt.bigops()", "reads in the profiler / slow log of the last 10 minutes that returned or read from disk 1 MB or more, and the totals by query shape"], ["mt.bigops('shop', {minMB: 4})", "one database or collection, 4 MB threshold"], ["mt.bigops({source: 'log'})", "the slow log only (by default the profiler is used when it has records)"], ["mt.bigops({history: true})", "also large writes in the last 30 s of the oplog (4.4+)"]], "o": [["minMB", "what counts as large (each; for the totals, in total), default 1"], ["minutes", "how many recent minutes of reads, default 10"], ["source", "where reads come from: 'auto' (default), 'profile', 'log'"], ["maxEntries", "most records to read: profiler 10000 in all by default (maxEntriesPerDb 2000 each); with history, oplog 50000 by default"], ["history", "true = also read the oplog for large writes (4.4+)"], ["seconds", "with history: how many recent seconds of the oplog, default 30"], ["limit", "most rows per table, default 20; 0 = all"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["reads: size / sizeType", "size and kind: response is what was returned to the client (responseLength / reslen); diskRead is what was read from disk into the cache (storage.data.bytesRead), index pages included, not document size"], ["reads: op / shape / ms / nreturned / app", "command, shape of the filter, duration, documents returned, client"], ["reads: avgResultBytes", "average size per result (response only)"], ["totals: ops / count / avg / max / total", "all records summed by collection, shape and sizeType (small ones too): which commands, how many, average, largest, total; a getMore counts toward the shape of the command that opened its cursor"], ["writes: from / to / seconds / oplogEntries / writes / bytes", "the period actually counted, oplog entries read, inserts and updates among them, and their total size"], ["writes: sizeType", "insertDoc (the whole inserted document), replacementDoc (a whole replacement), oplogUpdatePayload (the change an update records in the oplog)"]], "n": ["Reads come from the profiler or the slow log, one at a time, by the same rules as mt.conflicts(): it only reads system.profile (newest first by $natural, with limits) and getLog, and never turns on the profiler or changes log levels", "Only slow operations are recorded (profiler level 1 and the slow log follow slowms, plus sampleRate and filter): reads that return a lot but are fast are not here", "Before 4.4, getLog keeps only the first 512 characters of each line (1024 on 4.2), so with a long command the reslen and duration at the end are cut off and such reads are missed or have no duration", "Different sizeTypes are ranked and summed apart, never added together; diskRead has no per-result average", "history sizes oplog entries on the server with aggregate ($bsonSize, 4.4+) and brings back only sizes and keys, not contents; the server reads by time only and stops after maxEntries entries. It costs the primary too, so you can run it on a secondary", "oplogUpdatePayload is not the bytes written to disk: a change of a few dozen bytes may land on a very large document; see average document sizes with mt.colls() or mt.desc()", "Transactions and, from 8.0, batched inserts are written as applyOps; each item is sized on its own, and cross-shard transactions count as written at prepare, whether or not they committed. The oplog cannot be read through mongos, so run it on a member of each shard"], "s": ["slow", "hot", "colls"]}}, "digest": {"mysql": "pt-query-digest / sys.statement_analysis", "zh": {"t": "慢操作汇总", "u": [["mt.digest()", "最近 60 分钟 profiler / 慢日志里的记录，按集合、操作和写法汇总，合计耗时最多的在前"], ["mt.digest('shop.orders')", "只看某个库或集合"], ["mt.digest({sort: 'count', minutes: 10})", "最近 10 分钟，次数最多的在前"], ["mt.digest({op: 'update'})", "只看一种操作（find、update、delete、aggregate、findAndModify ...）"], ["mt.digest({source: 'log'})", "只看慢日志（默认有 profiler 记录就用 profiler）"]], "o": [["minutes", "看最近几分钟，默认 60"], ["sort", "'totalMs'（默认）、'count'、'avgMs'、'p95Ms'、'maxMs'、'docsExamined'、'keysExamined'（合计扫了多少）"], ["op", "只看这种操作，名字同 op 列"], ["source", "来源：'auto'（默认）、'profile'、'log'"], ["maxEntries", "profiler 最多读几条：全局默认 10000（每库 maxEntriesPerDb 2000）"], ["limit", "最多列几行，默认 20；0 = 全部"]], "c": [["records / groups / totalMs", "统计到的记录条数、汇总成几组、合计耗时（毫秒）"], ["ns / op / shape", "集合、操作（update、delete、find、aggregate、findAndModify 等；删文档的 findAndModify 单独算 findAndModify(remove)）、条件的形状（值换成 ?）"], ["sort / stages", "find、findAndModify 的 sort；aggregate 各阶段的名字。和 shape 一起算写法，不同的分开"], ["count / getMores", "几次，其中几次是 getMore（getMore 算到开游标的那条命令上）"], ["share% / totalMs / avgMs / p95Ms / maxMs", "占统计到的总耗时的比例、合计、平均、95% 的不超过多少、最大，毫秒"], ["avgKeys / avgDocs / avgReturned", "平均每次扫描的索引键、文档，返回几条"], ["keysPerReturned / docsPerReturned", "读操作：Σ扫描的索引键 / 文档 ÷ Σ返回的条数，返回 0 条的也算在里面，合计返回 0 条时是 —；大说明索引不合适"], ["keysPerMatched / docsPerMatched", "写操作：分母是匹配的条数（update、findAndModify 用 nMatched，delete、findAndModify(remove) 用 ndeleted）；upsert 插入的不算"], ["zeroResultOps", "其中返回或匹配 0 条的次数"], ["sortStage%", "find、aggregate、findAndModify 里计划有阻塞排序（SORT）阶段的比例"], ["writeConflicts / errors", "写冲突合计；失败的错误名和次数"], ["plan / app", "用的计划（planSummary，多个的按次数排）、客户端"]], "n": ["来源规则同 mt.conflicts()：profiler 或慢日志，一次只用一个，不重复计数；只读 system.profile（按 $natural 倒着读，有上限）和 getLog，不打开 profiler，不改日志级别", "只统计记下来的操作：慢于 slowms 的，还受 sampleRate、filter 影响。totalMs 不是整台的负载，快但次数很多的操作看 mt.cmdstats()、mt.top()。sampleRate 小于 1 时 count、totalMs 跟着偏小", "4.4 之前 getLog 每行只留前 512 个字符（4.2 是 1024 个），命令长时行尾的耗时被截掉，这样的行算不了，表下写明有几行", "写法只看结构不看值：{status: 'A'} 和 {status: 'B'} 是一种；分组看的是条件的结构、sort 和 aggregate 各阶段的名字，limit、projection、hint、collation 不分开，所以 limit(10) 和 limit(100000) 在同一组；组内差别大时 p95Ms、maxMs 会比 avgMs 大很多；同一种写法用了不止一个计划时表下有提示", "getLog 只有最近的 1024 行左右，忙的时候覆盖不了 60 分钟；实际覆盖到哪里看表下的来源说明", "放大倍数都是 Σ ÷ Σ，字段缺的样本不当 0；aggregate 的返回条数是管道的输出，count、distinct 没有返回条数不算，只在同一种操作里比，不是统一的效率评分。sortStage% 只算 find、aggregate、findAndModify 的非 getMore 样本：3.6～8.0 实测这三种没有排序阶段时不记 hasSortStage"], "s": ["slow", "bigops", "explainLog"]}, "en": {"t": "slow operation digest", "u": [["mt.digest()", "records of the last 60 minutes in the profiler / slow log, summed by collection, operation and query shape, most total time first"], ["mt.digest('shop.orders')", "one database or collection"], ["mt.digest({sort: 'count', minutes: 10})", "the last 10 minutes, most frequent first"], ["mt.digest({op: 'update'})", "one kind of operation (find, update, delete, aggregate, findAndModify ...)"], ["mt.digest({source: 'log'})", "the slow log only (by default the profiler is used when it has records)"]], "o": [["minutes", "how many recent minutes, default 60"], ["sort", "'totalMs' (default), 'count', 'avgMs', 'p95Ms', 'maxMs', 'docsExamined', 'keysExamined' (total examined)"], ["op", "only this operation, named as in the op column"], ["source", "where records come from: 'auto' (default), 'profile', 'log'"], ["maxEntries", "most profiler records to read: 10000 in all by default (maxEntriesPerDb 2000 each)"], ["limit", "most rows, default 20; 0 = all"]], "c": [["records / groups / totalMs", "records counted, groups they were summed into, total time (ms)"], ["ns / op / shape", "collection, operation (update, delete, find, aggregate, findAndModify, ...; a findAndModify that deletes counts as findAndModify(remove)), shape of the condition (values replaced by ?)"], ["sort / stages", "the sort of find and findAndModify; the stage names of aggregate. Together with shape they make the query shape; different ones are kept apart"], ["count / getMores", "how many, and how many of them were getMores (a getMore counts toward the command that opened its cursor)"], ["share% / totalMs / avgMs / p95Ms / maxMs", "share of the total time counted, total, average, the time 95% stayed within, longest, in ms"], ["avgKeys / avgDocs / avgReturned", "average index keys and documents examined, and documents returned, per operation"], ["keysPerReturned / docsPerReturned", "reads: Σ index keys / documents examined ÷ Σ documents returned, including operations that returned 0, and — when the total returned is 0; a large value means the index does not fit"], ["keysPerMatched / docsPerMatched", "writes: documents matched as the denominator (nMatched for update and findAndModify, ndeleted for delete and findAndModify(remove)); upsert inserts are left out"], ["zeroResultOps", "how many of them returned or matched 0"], ["sortStage%", "share of find, aggregate and findAndModify samples whose plan had a blocking SORT stage"], ["writeConflicts / errors", "total write conflicts; names and counts of errors"], ["plan / app", "plans used (planSummary, most used first), clients"]], "n": ["Same source rules as mt.conflicts(): the profiler or the slow log, one at a time, never both; it only reads system.profile (newest first by $natural, with limits) and getLog, and never turns on the profiler or changes log levels", "Only what was recorded is counted: operations slower than slowms, also subject to sampleRate and filter. totalMs is not the server's whole load; for fast operations that run very often see mt.cmdstats() and mt.top(). With sampleRate below 1, count and totalMs are low by as much", "Before 4.4, getLog keeps only the first 512 characters of a line (1024 on 4.2), so with a long command the duration at the end is cut off; such lines cannot be counted, and a note says how many there were", "Shapes look at structure, not values: {status: 'A'} and {status: 'B'} are one shape. Groups are by the structure of the condition, the sort and the stage names of aggregate; limit, projection, hint and collation are not told apart, so limit(10) and limit(100000) are in one group, and when a group varies a lot, p95Ms and maxMs stand well above avgMs; a note says when one shape used more than one plan", "getLog holds only about the last 1024 lines, which may cover less than 60 minutes on a busy server; the source note under the table says how far back it went", "Amplification is always Σ ÷ Σ, and a missing field is never taken as 0; an aggregate returns pipeline output and count and distinct report no returned count, so compare only within one kind of operation: it is not a single efficiency score. sortStage% covers only non-getMore samples of find, aggregate and findAndModify: on 3.6 to 8.0 these record no hasSortStage when the plan has no sort stage"], "s": ["slow", "bigops", "explainLog"]}}, "txns": {"mysql": "INFORMATION_SCHEMA.INNODB_TRX", "zh": {"t": "未提交的事务", "u": [["mt.txns()", "开得最久的在前"], ["mt.txns({secs: 10})", "只看开了 10 秒以上的"], ["mt.txns({sort: 'asc'})", "最短的在前；也可以给排序文档"], ["mt.txns({interval: 0})", "表头用启动以来的累计值，不等"]], "o": [["secs", "只看开了这么多秒以上的"], ["sort", "'desc'（默认）/ 'asc' / 排序文档"], ["interval", "表头的采样间隔（秒），默认 1；0 = 启动以来的累计值"], ["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；读到第 10001 条就停，表下写明结果不完整，没列出的不代表没有"]], "c": [["表头", "open / active / inactive（现在打开着的事务，其中正在执行语句的、两条语句之间空闲的）、prepared（已经 prepare 的，4.2 起）、started / committed / aborted（开始、提交、中止的；采样时是每秒的量）、aborted%（这段时间里 aborted ÷ (committed + aborted)）、lifetimeLimit（transactionLifetimeLimitSeconds：开了这么久就被中止）、lockTimeout（maxTransactionLockRequestTimeoutMillis：事务里的操作等锁超过这么久就失败）"], ["lsid / txnNumber", "会话 ID、会话里的事务编号"], ["state", "active 正在执行语句，idle 两条语句之间空闲"], ["openSecs", "已经开了多久"], ["activeSecs / idleSecs", "其中执行、空闲的时间"], ["start", "开始时间"], ["expiresIn", "再过多少秒自动中止（transactionLifetimeLimitSeconds，见表头 lifetimeLimit）"], ["opid / ns", "执行中时的操作 ID、库.集合"], ["client / app", "客户端、appName"]], "n": ["4.0 起才有事务", "表头来自 serverStatus().transactions；aborted% 是采样期间中止的占比，不是同一批事务最后失败的比例：一个事务可能在采样前开始、采样后才结束", "立刻结束一个事务：db.adminCommand({killSessions: [{id: UUID('<lsid>')}]})", "idleSecs 很大的，通常是应用忘了 commit / abort", "用 $currentOp 聚合分批取，不用 currentOp 命令：它的结果装在一个文档里，连接、会话很多时超过 16MB 就失败"], "s": ["ps", "locks"]}, "en": {"t": "open transactions", "u": [["mt.txns()", "open longest first"], ["mt.txns({secs: 10})", "only those open for 10+ seconds"], ["mt.txns({sort: 'asc'})", "shortest first; or a sort document"], ["mt.txns({interval: 0})", "header counts since startup, no waiting"]], "o": [["secs", "only transactions open at least this many seconds"], ["sort", "'desc' (default) / 'asc' / a sort document"], ["interval", "seconds between the two samples for the header, default 1; 0 = totals since startup"], ["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; it stops at entry 10001 and says under the table that the result is incomplete"]], "c": [["header", "open / active / inactive (transactions open now, those running a statement, those idle between statements), prepared (4.2+), started / committed / aborted (per second when sampled), aborted% (aborted ÷ (committed + aborted) in the period), lifetimeLimit (transactionLifetimeLimitSeconds: aborted once open this long), lockTimeout (maxTransactionLockRequestTimeoutMillis: an operation in the transaction fails after waiting this long for a lock)"], ["lsid / txnNumber", "session ID, transaction number in the session"], ["state", "active running a statement, idle between statements"], ["openSecs", "how long it has been open"], ["activeSecs / idleSecs", "of which running / idle"], ["start", "when it started"], ["expiresIn", "seconds until it is aborted automatically (transactionLifetimeLimitSeconds, see lifetimeLimit in the header)"], ["opid / ns", "operation ID and database.collection while running"], ["client / app", "client, appName"]], "n": ["Transactions exist since 4.0", "The header comes from serverStatus().transactions; aborted% is the share of aborts during the sample, not the eventual failure rate of one batch of transactions: a transaction may start before the sample and end after it", "To end one now: db.adminCommand({killSessions: [{id: UUID('<lsid>')}]})", "A large idleSecs usually means the application forgot to commit or abort", "Uses the $currentOp aggregation, which returns batches, rather than the currentOp command, whose result is one document that fails past 16 MB when there are many connections or sessions"], "s": ["ps", "locks"]}}, "repl": {"mysql": "SHOW SLAVE STATUS", "zh": {"t": "副本集状态", "u": [["mt.repl()", "成员状态、复制延迟、同步源；再看连的这个节点的复制链路（从节点上采样 1 秒）"], ["mt.repl({interval: 10})", "再看各成员的延迟在变大还是变小（interval ≥ 5 才算）、追上还要多久"], ["mt.repl({interval: 0})", "复制链路用启动以来的累计值，不等"]], "o": [["interval", "采样间隔（秒），默认 1；0 = 启动以来的累计值。从节点上用来算拉取、回放的速度；≥ 5 时再取一次 rs.status()，算延迟的变化（建议 10）"]], "c": [["name / state / health", "成员地址、PRIMARY / SECONDARY...、1 正常 0 连不上"], ["lagSecs", "复制延迟（秒），和主节点的 optime 比"], ["optime", "最后应用的操作时间"], ["syncSource", "从哪个成员同步"], ["pingMs / lastHeartbeat", "心跳往返时间、最后一次心跳"], ["self", "* 是当前连接的成员"], ["margin", "余量：成员的位置比它的同步源 oplog 最早一条新多少；只算同步源是这个节点的成员。括号里是按哪个位置算的（marginSource）：written（8.0 起已写进成员 oplog 的位置）或 applied（回放位置，保守）"], ["lagChange/s / trend / catchUpIn", "interval ≥ 5 时：每秒延迟变化多少；CATCHING_UP 在追、STABLE 持平（1 秒以内）、FALLING_BEHIND 越落越多、UNKNOWN 这次判断不了；追上还要多久（估算）"], ["targetDelay / excessLag / marginChange/s", "延迟成员配置的延迟和超出的部分（趋势按它算）；两次采样间余量的变化（只是观察到的，不预测多久用完）"], ["复制链路：majorityLagSecs", "主节点上：最新的写入比多数派提交点新多少秒（rs.status() 的 appliedOpTime 和 lastCommittedOpTime），也就是 w: 'majority' 的写入要等多久"], ["复制链路：oplogWindow / maxLagSecs / margin", "这个节点的 oplog 能覆盖多久、成员里最大的延迟；margin 是从这个节点同步的成员里最小的余量，括号里写算了几个、几个的同步源在别的节点"], ["复制链路：fetchedOps / fetched / getMores / getMoreAvgMs", "从节点：从同步源拉了多少条、多少字节、几次 getMore，平均每次多久（getMore 会等新数据，空闲时也会长）"], ["复制链路：appliedOps / applyBatches / applyBatchAvgMs", "从节点：回放了多少条、几批，平均每批多久"], ["复制链路：buffer / bufferGrowth", "从节点：拉下来、还没回放的有几条、多大、上限多少（8.0 起分成 writeBuffer、applyBuffer 两段），每秒增加几条"]], "n": ["执行的是 rs.status()、local.oplog.rs 的第一条和最后一条，从节点上再采样两次 serverStatus().metrics.repl；interval ≥ 5 时再取一次 rs.status() 和 oplog 第一条，读一次 rs.conf()（延迟成员的配置）", "只能在副本集成员上执行", "复制链路看的是连的这个节点；拉取、回放、buffer 只有从节点才有，主节点上提示连从节点看", "从节点上推断延迟卡在哪一段，各给一行提示，瓶颈在哪儿都写成“可能”：buffer 在涨（回放跟不上拉取，瓶颈可能在这个节点的回放：锁、磁盘、索引多、大事务）；buffer 里有东西却一条也没回放、也不涨（这个节点可能卡住了，比如 fsyncLock；8.0 上拉取也会跟着停）；落后 10 秒以上 buffer 却是空的（拉取跟不上，瓶颈可能在网络或同步源的负载）；没有同步源；buffer 用了 80% 以上（满了会暂停拉取）", "延迟趋势：optimeDate 只到秒，所以只在 interval ≥ 5 时算，变化在 1 秒以内算 STABLE。远端成员的位置来自心跳，两次之间心跳没更新、状态或同步源变了、重启了、换主或 term 变了、位置倒退了，写 UNKNOWN。延迟成员按 excessLag（延迟 − 配置的延迟）算。catchUpIn 假设主节点的写入量不变；主节点这段时间没写入时另有提示", "interval ≥ 5 时没指定 cols / exclude 就不列 health、optime、pingMs、lastHeartbeat，免得列太多换成竖排；要看可以用 cols 指定", "余量只能按这个节点自己的 oplog 算，同步源在别的节点的成员写 —，要到它的同步源上执行 mt.repl() 看。不预测多久会掉出窗口：窗口的起点移动多快取决于写入量，延迟变大不等于余量变小。余量不到窗口一半的成员逐个看：非延迟成员落后 1 分钟以上时，提示继续落后可能掉出窗口、要重新初始同步（按 applied 算时写明是保守估算）；延迟成员分开看设定的延迟占窗口多少（一半以上是容量问题，不是复制异常）和超出设定的部分（excessLag 1 分钟以上才算复制没跟上）。rs.status() 里没有延迟设置，不采样时只在需要时读 rs.conf()", "要不要重新初始同步不靠推算：成员是 RECOVERING、心跳消息里报 too stale 时，原样引用", "回放的条数用 apply.batchSize：各版本都和拉取的条数对得上（8.0 的 apply.ops 是它的两倍）"], "s": ["oplog", "status", "rsconf", "flow", "initialSync", "elections"]}, "en": {"t": "replica set status", "u": [["mt.repl()", "member state, replication lag, sync source; then the replication pipeline of this node (sampled for 1 s on a secondary)"], ["mt.repl({interval: 10})", "also whether each member's lag grows or shrinks (from interval 5) and how long until it catches up"], ["mt.repl({interval: 0})", "pipeline counts since startup, no waiting"]], "o": [["interval", "seconds to sample, default 1; 0 = totals since startup. On a secondary it gives fetch and apply rates; from 5 it also reads rs.status() again to see how lag changes (10 recommended)"]], "c": [["name / state / health", "member address, PRIMARY / SECONDARY..., 1 up 0 unreachable"], ["lagSecs", "replication lag in seconds, against the primary's optime"], ["optime", "time of the last operation applied"], ["syncSource", "the member it syncs from"], ["pingMs / lastHeartbeat", "heartbeat round trip, last heartbeat"], ["self", "* marks the member you are connected to"], ["margin", "how far a member's position is past the oldest entry of its sync source's oplog; only for members syncing from this one. In parentheses, the position used (marginSource): written (8.0+, written to the member's oplog) or applied (conservative)"], ["lagChange/s / trend / catchUpIn", "from interval 5: lag change per second; CATCHING_UP, STABLE (within 1 second), FALLING_BEHIND, or UNKNOWN when it cannot be told this time; time until caught up (an estimate)"], ["targetDelay / excessLag / marginChange/s", "a delayed member's configured delay and the lag beyond it (the trend uses that); margin change between the samples (observed only, no prediction)"], ["pipeline: majorityLagSecs", "on the primary: how many seconds the latest write is ahead of the majority commit point (appliedOpTime and lastCommittedOpTime in rs.status()), that is, how long w: 'majority' writes wait"], ["pipeline: oplogWindow / maxLagSecs / margin", "how long this member's oplog covers, the largest lag; margin is the smallest margin among members syncing from this one, with how many were counted and how many sync from another member"], ["pipeline: fetchedOps / fetched / getMores / getMoreAvgMs", "secondary: entries, bytes and getMores fetched from the sync source, and the average time per getMore (getMore waits for new data, so it is long when idle)"], ["pipeline: appliedOps / applyBatches / applyBatchAvgMs", "secondary: entries and batches applied, and the average time per batch"], ["pipeline: buffer / bufferGrowth", "secondary: entries fetched but not yet applied, their size and the limit (from 8.0 split into writeBuffer and applyBuffer), and how many it grows per second"]], "n": ["Runs rs.status() and reads the first and last oplog entries; on a secondary it also samples serverStatus().metrics.repl twice; from interval 5 it reads rs.status() and the first oplog entry again, and rs.conf() once (for delayed members)", "Replica set members only", "The pipeline part is about the member you are connected to; fetching, applying and the buffer exist only on secondaries, so on the primary it says to connect to a secondary", "On a secondary it infers where lag builds up, one note each, and says where the bottleneck may be rather than stating it: the buffer is growing (applying cannot keep up; maybe locks, disk, many indexes, big transactions on this member); the buffer has entries but nothing is applied and it does not grow (this member may be stuck, e.g. fsyncLock; on 8.0 fetching stops too); 10+ seconds behind with an empty buffer (fetching cannot keep up; maybe the network or sync source load); no sync source; the buffer is 80%+ full (fetching pauses when full)", "Lag trend: optimeDate is only accurate to the second, so it needs interval 5 or more, and a change within 1 second counts as STABLE. Remote members' positions come from heartbeats; when no new heartbeat arrived, the state or sync source changed, the member restarted, the primary or term changed, or the position went back, it is UNKNOWN. Delayed members use excessLag (lag − configured delay). catchUpIn assumes the primary keeps writing as much; there is a note when the primary had no writes", "From interval 5, without cols / exclude, health, optime, pingMs and lastHeartbeat are left out so the table stays horizontal; ask for them with cols", "Margin can only be worked out from this member's own oplog: members syncing from elsewhere show —, run mt.repl() on their sync source. There is no prediction of when a member falls out of the window: how fast the window start moves depends on the write volume, and growing lag does not mean a shrinking margin. Each member with a margin under half the window is looked at: one that is not delayed and is a minute or more behind gets a note that it may drop out of the window and then need a new initial sync (marked conservative when the applied position is used); for a delayed member, how much of the window the configured delay takes (half or more is about oplog size, not a replication problem) and the lag beyond the delay (excessLag of a minute or more means replication is not keeping up) are judged separately. rs.status() has no delay settings, so without sampling rs.conf() is read only when needed", "Whether a member needs a new initial sync is not guessed: a RECOVERING member whose heartbeat message says too stale is quoted", "Applied entries come from apply.batchSize, which matches the fetched count on every version (8.0's apply.ops is twice that)"], "s": ["oplog", "status", "rsconf", "flow", "initialSync", "elections"]}}, "rsconf": {"mysql": "SHOW SLAVE HOSTS", "zh": {"t": "副本集配置", "u": [["mt.rsconf()", "成员配置、选举设置，还能选出主、写得进去、还剩几份数据（配置和现在各一份）"], ["mt.rsconf({failures: 1})", "每个成员单独挂掉会怎样，一个成员一行"], ["mt.rsconf({unavailable: ['db2:27017', 'db3:27017']})", "这几个成员同时不可用（宕机、断网、维护）"], ["mt.rsconf({remove: 'db4:27017'})", "把成员移出配置以后会怎样（缩容、下线、换机器）；只在内存里算，不改配置"], ["mt.rsconf({domain: 'dc'})", "按 tags.dc 分组，每个机房整体不可用会怎样"], ["mt.rsconf({cols: 'host,priority,votes'})", "成员表只看某几列"]], "o": [["failures", "只能是 1：每个在线成员单独不可用算一个场景"], ["unavailable", "成员的 host 或 _id（可以是数组）：这些成员不在线，配置不变"], ["remove", "同上：从配置里去掉这些成员再算，并检查结果配置 MongoDB 会不会接受"], ["domain", "tags 的键名：按它的值分组，每组整体不可用算一个场景；没有这个标签的成员各自单独算"]], "c": [["表头", "set、version、term（4.4 起）、protocolVersion、chainingAllowed、选举和心跳的超时、majorityJournalDefault（即 writeConcernMajorityJournalDefault）、自定义的写关注模式、默认读写关注（4.4 起，括号里是来源：implicit 隐含的默认值，global 用 setDefaultRWConcern 设过）"], ["electionMajority", "选主要几票 / 有投票权的成员数"], ["writeMajority", "w: 'majority' 的写入要几个确认 / 有投票权的数据节点数（不算仲裁节点）；要几个 = 两者里小的那个：投票多数、有投票权的数据节点数"], ["electable", "配置上可当选（priority > 0）的成员，和现在合格的候选人（在线、PRIMARY / SECONDARY）；现在和配置一样时写“同配置”；成员多或地址很长时只写个数"], ["tolerance", "再坏几个成员还行，配置（假设都正常）和现在各一份：选举还能挂几个（括号里是按票数、按候选人各能挂几个，取小的），majority 写入、数据副本各还能挂几个；现在就不满足时写 UNAVAILABLE 和原因"], ["id / host", "成员编号、地址"], ["state", "现在的状态（来自 rs.status()）"], ["priority / votes", "选举优先级、有没有投票权"], ["arbiter / hidden / delay / buildIndexes / tags", "仲裁节点、隐藏、延迟复制多久、不建索引、标签；只在有成员用到时才显示这一列"], ["场景表", "给了模拟选项才有：scenario 场景，quorum 能投票的 / 要几票，electable 合格的候选人，majorityWrite 是 OK / DELAYED（要等延迟成员）/ UNAVAILABLE / UNKNOWN，copies 在线的非延迟数据副本（括号里是延迟成员），tolerance 选举 / 写入 / 副本还能再坏几个"], ["最后几行", "常见的配置问题"]], "n": ["执行的是 replSetGetConfig、replSetGetStatus、getDefaultRWConcern；故障模拟不多发请求，全在客户端算，不执行 reconfig、stepDown", "只是静态模拟：假设剩下的成员彼此连通，不看 oplog 新旧、catchUp 和网络分区。“不能”是确定的，“能”只是必要条件", "成员的四种能力分开算：能投票、合格的候选人、能确认 majority 写入、在线的非延迟数据副本。RECOVERING / ROLLBACK 能投票，能不能确认写入要看原因（按不明算）；STARTUP2 能投票、不能确认写入；5.0 起新加的成员初始同步完成前不投票（按 rs.status() 的投票成员数认出来，对不上写 UNKNOWN；这个字段 4.4 起才有，4.4 起没有或者不知道服务端版本时也写 UNKNOWN）", "先确认 rs.conf() 和 rs.status() 是同一版配置（rs.status() 里自己那一项的 configVersion）：不一样或找不到时，现在的选举、majority 写入和场景模拟都写 UNKNOWN", "拿不准的成员（不在 rs.status() 里、配置版本不同、状态认不出）按能、不能各算一遍，一样就照写，不一样写 UNKNOWN 或范围（a～b）", "DELAYED：写入能完成，但要等延迟成员，至少等补足多数派所需的那几个里第 K 小的 delay", "remove 时检查结果配置：一个成员不剩、没有投票成员、只剩仲裁、没有 priority > 0、写关注模式用到的标签没了，写 INVALID；标签的值不够、4.4 起一次移除多个投票成员、移除主节点、5.0 起会改变隐含默认写关注的，写在提示里", "这些情况会在最后提示：有投票权的成员是偶数个；有仲裁节点、有投票权的数据节点不超过投票多数时（PSA）一个数据节点也不能挂；延迟成员有投票权时，每次或挂掉几个后 majority 写入要等它", "延迟的字段 5.0 起叫 secondaryDelaySecs，之前叫 slaveDelay，这里都显示成 delay", "只适用于副本集；单机、mongos 上只打印一行说明"], "s": ["repl", "oplog", "shards", "flow", "initialSync", "concern", "elections"]}, "en": {"t": "replica set configuration", "u": [["mt.rsconf()", "member configuration, election settings, and whether a primary can be elected, writes go through and how many data copies are left (configured and now)"], ["mt.rsconf({failures: 1})", "what happens when each member fails on its own, one row per member"], ["mt.rsconf({unavailable: ['db2:27017', 'db3:27017']})", "these members unavailable at once (down, cut off, in maintenance)"], ["mt.rsconf({remove: 'db4:27017'})", "what happens after removing members from the configuration (shrinking, retiring, replacing); worked out in memory, nothing is changed"], ["mt.rsconf({domain: 'dc'})", "group members by tags.dc and see each site unavailable as a whole"], ["mt.rsconf({cols: 'host,priority,votes'})", "only some columns of the member table"]], "o": [["failures", "only 1: each online member unavailable on its own is one scenario"], ["unavailable", "member host or _id (or an array): these members are down, the configuration stays the same"], ["remove", "same: take these members out of the configuration, work it out again, and check MongoDB would accept the result"], ["domain", "a tag key: members grouped by its value, each group unavailable as a whole is one scenario; members without the tag count on their own"]], "c": [["header", "set, version, term (4.4+), protocolVersion, chainingAllowed, election and heartbeat timeouts, majorityJournalDefault (writeConcernMajorityJournalDefault), custom write concern modes, default read/write concern (4.4+, with the source in parentheses: implicit, or global if set with setDefaultRWConcern)"], ["electionMajority", "votes needed to elect a primary / voting members"], ["writeMajority", "acknowledgements a w: 'majority' write needs / voting data-bearing members (arbiters excluded); the number needed is the smaller of the voting majority and the voting data-bearing members"], ["electable", "members that can be elected by configuration (priority > 0), and the eligible candidates now (online, PRIMARY / SECONDARY); \"same as configured\" when nothing changed; only the count with many members or long addresses"], ["tolerance", "how many more members can fail and it still works, configured (all healthy) and now: elections (by votes and by candidates in parentheses, the smaller counting), majority writes and data copies; UNAVAILABLE with the reason when it already fails"], ["id / host", "member id, address"], ["state", "current state (from rs.status())"], ["priority / votes", "election priority, whether it votes"], ["arbiter / hidden / delay / buildIndexes / tags", "arbiter, hidden, replication delay, no index builds, tags; each column shows only when some member uses it"], ["scenario table", "only with a simulation option: scenario, quorum (votes / needed), electable (eligible candidates), majorityWrite OK / DELAYED (waits for a delayed member) / UNAVAILABLE / UNKNOWN, copies (online non-delayed data copies, delayed ones in parentheses), tolerance (election / writes / copies)"], ["last lines", "common configuration problems"]], "n": ["Runs replSetGetConfig, replSetGetStatus and getDefaultRWConcern; the simulation sends no more commands, works everything out in the client and never runs reconfig or stepDown", "A static simulation: the remaining members are assumed to reach each other, and oplog positions, catch-up and partitions are not considered. \"Cannot\" is certain; \"can\" is only a necessary condition", "Four abilities per member, worked out separately: votes, is an eligible candidate, acknowledges majority writes, is an online non-delayed data copy. RECOVERING / ROLLBACK vote, and whether they acknowledge writes depends on the cause (taken as unknown); STARTUP2 votes but does not acknowledge; from 5.0 a newly added member does not vote until its initial sync finishes (recognised from the voting member count in rs.status(), UNKNOWN when the count does not match; that field exists from 4.4, and on 4.4+ without it, or with the server version unknown, the result is UNKNOWN too)", "It first checks that rs.conf() and rs.status() describe the same configuration (this member's configVersion in rs.status()): if not, or if it is missing, the current election, majority writes and the scenarios are UNKNOWN", "Uncertain members (missing from rs.status(), another config version, an unrecognised state) are worked out both ways; where the results differ it shows UNKNOWN or a range (a～b)", "DELAYED: writes go through but wait for delayed members, at least the K-th smallest delay among those needed to make up the majority", "With remove, the resulting configuration is checked: no member, no voting member, only arbiters, no priority > 0, or a tag a write concern mode uses gone is INVALID; too few tag values, several voting members at once from 4.4, removing the primary, and a change of the implicit default write concern from 5.0 are noted", "Notes at the end: an even number of voting members; with an arbiter and voting data-bearing members no more than the voting majority (PSA), no data-bearing member can be down; a delayed member that votes makes majority writes wait for it, always or after some members are down", "The delay field is secondaryDelaySecs since 5.0 and slaveDelay before; both show as delay", "Replica sets only; on a standalone or a mongos it prints a one-line explanation"], "s": ["repl", "oplog", "shards", "flow", "initialSync", "concern", "elections"]}}, "elections": {"mysql": "MHA / orchestrator failover history", "zh": {"t": "选举和换主", "u": [["mt.elections()", "现在的主节点、最近一次选举、这个成员的投票、启动以来按原因分的选举次数"], ["mt.elections({history: true})", "再加上最近 24 小时的换主（oplog 里成功当选的记录）"], ["mt.elections({history: true, hours: 168})", "看最近 7 天；hours: 0 是整个 oplog"]], "o": [["history", "true：从 oplog 里找成功当选时写的记录（{op: 'n', o: {msg: 'new primary'}}），带 ts 下限从旧往新扫，服务端直接跳到起点，只扫这段时间的 oplog"], ["hours", "换主记录看最近几小时，默认 24；0 = 整个 oplog。扫多少条随这段时间的写入量增长，写入多时缩小 hours；到从节点上看不占主节点，但同样要读那个从节点的磁盘、占它的缓存"], ["maxTimeMS", "扫 oplog 的时间上限，默认跟着 mt.config()；超时什么都不列出"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "set、state（连的这个成员）、term（当前任期：每轮正式选举加 1，失败的也算，预选不算；不等于换主次数）、primary、electedAt / primaryFor（主节点什么时候当选、当了多久）、voters（有投票权的成员数、选主要几票）、electionTimeout、uptime（下面的统计从这时开始）"], ["最近一次选举", "只在主节点上有：elected、term、reason（原因，后面是解释）、priorPrimary（前任主节点）、votesNeeded、priority、catchUpOps（当选后追了多少条 oplog）、writableAfter / majorityWritableAfter（当选后多久能写、多久能 w: 'majority' 写）"], ["这个成员最近一次投票", "term、date、candidate（给谁投）、voted（投没投赞成）、why（没投赞成的原因）"], ["启动以来自己发起的选举", "cause / called / successful：按原因分，这个成员发起了几次、当选几次；electionTimeout 是一段时间看不到主节点（主节点挂了、卡住、网络断了，副本集刚建好或整个重启时也算），stepUpCmd 是交接或手动，priorityTakeover 是优先级高的成员抢主"], ["catchUps / stepDownsByHigherTerm", "当选后追数据的结果；当主节点时因为看到更高的 term 退位的次数"], ["换主", "time、term、primary（是哪个成员，对不上时空着）、source（凭什么这么填：status 现在的主节点；priorPrimary 主节点记得的前任；log 当选的成员自己日志里的“Election succeeded”；vote 这个成员投了赞成票的候选人，是推断，成员多时同一个 term 可能是别的候选人当选）、untilNext（到下一条换主记录过了多久，中间可能有一段没有主节点，所以不等于这一任当了多久；最新一条确认现在还是它当主时写“至今”）"]], "n": ["读的是 replSetGetStatus、replSetGetConfig、serverStatus().electionMetrics 和 getLog；只能连副本集成员，仲裁节点没有 oplog，看不到换主历史", "最近一次选举、投票、按原因分的次数 4.0 后期版本起才有（3.6 没有）；按原因分的次数只算这个成员自己发起的，重启后清零，要看全部就到每个成员上各看一次", "oplog 里只有成功当选的那一条，不写是哪个成员，只有 term 和时间：没选上的选举、预选、退位后没人当选、配置变更都不在这里（这个成员没选上的次数看上面的 called / successful），被回滚掉的那一条也没有；oplog 窗口以外的换主看不到。内存里的日志只有最近 1024 行，4.4 之前投票的成员不记投票请求，所以早一点的、别的成员当选的那几任常常对不上；投票请求里的成员下标按当时的配置算，跟现在的配置版本不一样时（增删过成员）不用", "这些情况会在最后提示：最近一次是联系不上主节点才选举的；当选后 10 秒以上才能 majority 写；因为看不到主节点、优先级抢主、追数据时被抢而选举过；当选后追数据没完成（旧主节点上没同步出去的写入可能被回滚）；当主节点时被更高的 term 赶下来；24 小时内换了 3 次以上主（不算副本集建好后的第一次）；连的不是主节点"], "s": ["repl", "rsconf", "oplog", "log"]}, "en": {"t": "elections and primary changes", "u": [["mt.elections()", "the current primary, the last election, this member's vote, elections by cause since startup"], ["mt.elections({history: true})", "plus the primary changes in the last 24 hours (successful elections recorded in the oplog)"], ["mt.elections({history: true, hours: 168})", "the last 7 days; hours: 0 is the whole oplog"]], "o": [["history", "true: find the entry written on each successful election in the oplog ({op: 'n', o: {msg: 'new primary'}}), oldest first from a ts lower bound, so the server jumps straight to the start and scans only that part of the oplog"], ["hours", "how many hours of primary changes, 24 by default; 0 = the whole oplog. Entries examined grow with the write volume in that range, so use fewer hours on a busy primary; on a secondary it keeps the load off the primary but still reads that secondary's disk and uses its cache"], ["maxTimeMS", "time limit for the oplog scan, from mt.config() by default; on timeout nothing is listed"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "set, state (the member you are connected to), term (the current term: each real election round adds 1, failed ones too, dry runs not; it is not the number of primary changes), primary, electedAt / primaryFor (when the primary was elected, for how long), voters (voting members, votes needed), electionTimeout, uptime (the counts below start here)"], ["last election", "only on the primary: elected, term, reason (with an explanation), priorPrimary, votesNeeded, priority, catchUpOps (oplog entries caught up after the election), writableAfter / majorityWritableAfter (how soon writes, and w: 'majority' writes, were possible)"], ["this member's last vote", "term, date, candidate, voted (yes or not), why (the reason when it did not vote yes)"], ["elections called since startup", "cause / called / successful: how many this member called and won, by cause; electionTimeout means no primary was seen for a while (the primary went down, stalled or lost the network; a new or fully restarted set counts too), stepUpCmd a handover or by hand, priorityTakeover a higher-priority member taking over"], ["catchUps / stepDownsByHigherTerm", "how catch-up went after elections; times it stepped down as primary on seeing a higher term"], ["primary changes", "time, term, primary (which member; blank when nothing matches), source (the evidence: status = the current primary; priorPrimary = the predecessor the primary remembers; log = \"Election succeeded\" in the winner's own log; vote = the candidate this member voted yes for, an inference, since with more members another candidate may have won that term), untilNext (time until the next primary change; there may have been a stretch with no primary in between, so it is not how long that primary served; the newest row says so far only when it is confirmed to still be the primary)"]], "n": ["Reads replSetGetStatus, replSetGetConfig, serverStatus().electionMetrics and getLog; replica set members only, and an arbiter has no oplog, so no primary changes there", "The last election, the vote and the counts by cause need late 4.0 versions or later (not 3.6); the counts only cover elections this member called and reset on restart, so look on each member to see them all", "The oplog has an entry only for a successful election, with the term and time but not the member: failed elections, dry runs, step-downs with no new primary and config changes are not there (this member's failed elections show in called / successful above), nor is an entry that was rolled back; changes older than the oplog window are gone. The log in memory holds only the last 1024 lines, and before 4.4 voters do not log vote requests, so older terms and ones won by other members often stay blank; the member index in a vote request refers to the config at that time, so it is not used when the config version has changed since (members added or removed)", "A note is printed at the end when the last election happened because the primary could not be reached, majority writes took 10 seconds or more after an election, elections were called because no primary was seen, by priority takeover or catch-up takeover, catch-up did not finish (writes on the old primary that were not replicated may be rolled back), the member was pushed out as primary by a higher term, the primary changed 3 or more times in 24 hours (not counting the set's first election), or this is not the primary"], "s": ["repl", "rsconf", "oplog", "log"]}}, "concern": {"mysql": "SHOW VARIABLES LIKE 'rpl_semi_sync%' / transaction_isolation", "zh": {"t": "读写关注的各层", "u": [["mt.concern()", "服务端默认、副本集设置、当前连接、实际使用的次数、正在执行的操作"]], "o": [["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；读到第 10001 条就停，表下写明结果不完整，没列出的不代表没有"]], "c": [["defaultWriteConcern / defaultReadConcern", "服务端默认的读写关注，括号里是来源：global（用 setDefaultRWConcern 设过）、implicit（没设过，用隐含默认值，5.0 起）、getLastErrorDefaults（4.4 之前副本集配置里的默认写关注）、内置默认"], ["defaultsSetAt", "用 setDefaultRWConcern 设置的时间"], ["writeConcernModes", "副本集配置里自定义的写关注模式（settings.getLastErrorModes）"], ["majorityJournalDefault", "w: majority 是否默认要等写进日志（writeConcernMajorityJournalDefault）"], ["当前连接", "这个 shell 的写关注、读关注、读偏好；mongosh 认连接串里的 w、readConcernLevel、readPreference"], ["写关注的使用次数", "启动以来每种写操作用了哪些写关注：majority、w: 数字、标签、没指定（unset），没指定的实际用了全局默认（default）还是隐含默认（implicit，5.0 起）"], ["读关注的使用次数", "启动以来各级别读关注的次数；5.0 起分事务外 / 事务内，以及没指定的用了全局默认还是隐含默认"], ["正在执行的操作", "自己指定了读写关注的操作：opid、secs、op、ns、client、writeConcern、readConcern；没有时不显示"]], "n": ["读的是 getDefaultRWConcern（4.4 起）、replSetGetConfig、serverStatus 和 currentOp", "写关注的计数 4.4 起才有，而且要在启动时加 --setParameter reportOpWriteConcernCountersInServerStatus=true，不能运行时改", "读关注的计数 4.4 及之前在 opReadConcernCounters，5.0 起在 readConcernCounters", "5.0 起没设过默认写关注时用隐含默认值：有仲裁节点、而且有投票权的数据节点不超过投票多数时是 w: 1（比如 PSA、PSSA），否则是 w: majority（比如 PSSSA、没有仲裁节点）；是 w: 1 时 getDefaultRWConcern 只返回来源、不返回值。这里显示的是服务端返回的，不自己推算", "老的 mongo shell 不认连接串里的读写关注选项，要用 db.getMongo().setWriteConcern() 等设置", "这些情况会在最后提示：隐含默认写关注是 w: 1（有仲裁节点）；有 w: 0 的写入；writeConcernMajorityJournalDefault 是 false"], "s": ["rsconf", "repl", "flow"]}, "en": {"t": "read and write concern at each level", "u": [["mt.concern()", "server defaults, replica set settings, this connection, how often each level is used, running operations"]], "o": [["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; it stops at entry 10001 and says under the table that the result is incomplete"]], "c": [["defaultWriteConcern / defaultReadConcern", "the server's default read and write concern, with where they come from in brackets: global (set with setDefaultRWConcern), implicit (never set, the implicit default, 5.0+), getLastErrorDefaults (the replica set's default write concern before 4.4), or built-in default"], ["defaultsSetAt", "when setDefaultRWConcern set them"], ["writeConcernModes", "custom write concern modes in the replica set configuration (settings.getLastErrorModes)"], ["majorityJournalDefault", "whether w: majority waits for the journal by default (writeConcernMajorityJournalDefault)"], ["this connection", "this shell's write concern, read concern and read preference; mongosh takes w, readConcernLevel and readPreference from the connection string"], ["write concerns used", "per write operation since startup: majority, w: number, tags, not set (unset), and for unset whether the global default (default) or the implicit default (implicit, 5.0+) applied"], ["read concerns used", "per read concern level since startup; from 5.0 split into outside and inside transactions, and for unset which default applied"], ["running operations", "operations that set their own read or write concern: opid, secs, op, ns, client, writeConcern, readConcern; hidden when there are none"]], "n": ["Reads getDefaultRWConcern (4.4+), replSetGetConfig, serverStatus and currentOp", "Write concern counts need 4.4+ and mongod started with --setParameter reportOpWriteConcernCountersInServerStatus=true; it cannot be changed at runtime", "Read concern counts are in opReadConcernCounters up to 4.4 and in readConcernCounters from 5.0", "From 5.0, with no default write concern set the implicit default applies: w: 1 when there are arbiters and the data-bearing voting members are no more than the voting majority (PSA, PSSA), otherwise w: majority (PSSSA, or no arbiters); with w: 1 getDefaultRWConcern returns only the source, not the value. What is shown is what the server returns, not worked out here", "The legacy mongo shell ignores read and write concern options in the connection string; set them with db.getMongo().setWriteConcern() and the like", "A note is printed at the end when the implicit default write concern is w: 1 (arbiters), there were w: 0 writes, or writeConcernMajorityJournalDefault is false"], "s": ["rsconf", "repl", "flow"]}}, "initialSync": {"mysql": "CLONE plugin progress (clone_status)", "zh": {"t": "初始同步的进度", "u": [["mt.initialSync()", "连到正在初始同步（STARTUP2）的成员上执行"], ["mt.initialSync({interval: 10})", "在同步中的成员上：再采样 10 秒，看磁盘、缓冲、复制、回放的速度，磁盘还能撑多久，有没有进展"], ["mt.initialSync({all: true})", "列出所有集合，不只是正在复制的"]], "o": [["interval", "采样间隔（秒），默认 0（不采样）；建议 10。只在这个节点自己在初始同步时有用"], ["all", "true：列出所有集合（已复制完的、还没开始的）"]], "c": [["state / phase", "成员状态，以及现在在哪一步：准备中、复制数据（正在复制的集合）、应用复制期间的 oplog、这一轮已经完成正在收尾、已完成，或者同步源连不上"], ["syncSource / method", "从哪个成员复制；method 是同步方式（logical，较新的版本才有）"], ["started / finished / elapsed", "这次初始同步开始、完成的时间和已经用了多久"], ["copied / remaining", "已复制 / 总数据量和剩余时间的估算（4.2 起）"], ["databases / collections", "已复制完的库和集合 / 总数"], ["oplogStart / oplogEnd", "复制期间要补的 oplog 的起点，数据复制完后记下终点"], ["appliedOps / fetchedMissingDocs", "已经应用的 oplog 条数；补抓的文档数（4.4 之前，有才显示）"], ["oplogBuffer", "local.temp_oplog_buffer 里还没应用的 oplog：条数和大小（逻辑大小，括号里是磁盘上的）"], ["disk", "这个节点自己在初始同步时：local 所在文件系统的已用 / 总量（dbStats 的 fsUsedSize / fsTotalSize；STARTUP2 上只有 local 能执行 dbStats）"], ["diskGrowth / bufferGrowth / copied / appliedOps（/s）", "interval 时：文件系统、oplog 缓冲每秒涨多少，每秒复制多少（4.4 起字节，之前文档数 copiedDocs/s），每秒应用多少条 oplog"], ["diskRunway / progress", "按这段时间的增长，磁盘还能撑多久（估算）；progress 是 progressing、NO_PROGRESS_OBSERVED（这段时间没看到进展）或 PHASE_CHANGED（换了阶段，不判断）"], ["failedAttempts", "这次初始同步已经失败的次数 / 最多允许的次数"], ["unreachable", "连不上同步源的时间（4.4 起）：正在连不上，或者累计"], ["sinceStartup", "这个节点启动以来完成了几次初始同步、失败了几次尝试、几次整体失败（serverStatus().metrics.repl.initialSync）"], ["各库 / 正在复制的集合", "status（done / copying / waiting）、集合数、文档数、数据量（4.2 起）、百分比、索引数、用了几秒"], ["之前的尝试", "每次尝试用了几秒、结果（失败的原因）、同步源、重试过几次操作（4.4 起）"]], "n": ["执行的是 replSetGetStatus({initialSync: 1})，进度只在正在同步的成员上有；在其他成员上执行时，列出正在初始同步的成员和它们的同步源（同步源要等心跳传过来，刚开始同步时可能还没有），要连到那个成员上看（directConnection=true）", "3.6 同步完了 initialSyncStatus 还保留着，显示为“已完成”；4.2 起完成后就没有了，只剩 sinceStartup 的计数", "STARTUP2 长时间不结束：看 phase 和正在复制的集合；数据量大时主要是复制数据和建索引；failedAttempts 在涨说明在反复失败重来，看“之前的尝试”里的原因", "磁盘一直涨：复制的数据本身，加上复制期间同步源上的写入先存在 local.temp_oplog_buffer，数据复制完才应用；写入多、复制慢时它会越来越大", "磁盘：不到 1 小时会用完时提示（工具阈值，所有版本）；服务端有预计完成时间时，比它早用完也提示；两者都是估算。已经用了 90% 以上另外提示。disk 是 local 所在的文件系统，directoryPerDB、directoryForIndexes 等配置可能让数据在别的文件系统上（这时另有提示）；diskGrowth 包括同一文件系统上别的写入。采样期间重试了、不再同步、文件系统大小变了，相应的速度不算；dbStats、getCmdLineOpts 取不到时只是不显示磁盘", "NO_PROGRESS_OBSERVED 只说明这段时间：复制阶段复制量没变，或者回放阶段缓冲里有数据却一条也没回放；不等于卡死。换了阶段时写 PHASE_CHANGED，不判断", "这些情况会在最后提示：已经失败过（列出最近一次的原因）；同步源现在连不上；oplog 缓冲超过 1 GB；其他成员正在初始同步"], "s": ["repl", "rsconf", "oplog"]}, "en": {"t": "initial sync progress", "u": [["mt.initialSync()", "run on the member in initial sync (STARTUP2)"], ["mt.initialSync({interval: 10})", "on the member doing initial sync: sample 10 seconds more for disk, buffer, copy and apply rates, how long the disk lasts, and whether it progresses"], ["mt.initialSync({all: true})", "every collection, not only the ones being copied"]], "o": [["interval", "seconds to sample, default 0 (none); 10 recommended. Only when this member itself is doing initial sync"], ["all", "true: list every collection (copied, and not started yet)"]], "c": [["state / phase", "member state, and the step it is at: preparing, copying data (the collections being copied), applying the oplog from while it copied, this attempt done and finishing up, finished, or the sync source cannot be reached"], ["syncSource / method", "the member it copies from; method is how (logical, newer versions only)"], ["started / finished / elapsed", "when this initial sync started and finished, and how long it has taken"], ["copied / remaining", "data copied / total, and the estimated time left (4.2+)"], ["databases / collections", "databases and collections copied / total"], ["oplogStart / oplogEnd", "where the oplog to catch up on starts, and where it ends once the data is copied"], ["appliedOps / fetchedMissingDocs", "oplog entries applied; documents fetched again (before 4.4, shown when there are any)"], ["oplogBuffer", "oplog entries in local.temp_oplog_buffer not applied yet: count and size (logical size, with the size on disk in parentheses)"], ["disk", "when this member is doing initial sync: used / total of the file system local is on (fsUsedSize / fsTotalSize from dbStats; in STARTUP2 only local can run dbStats)"], ["diskGrowth / bufferGrowth / copied / appliedOps (/s)", "with interval: how fast the file system and the oplog buffer grow, how much is copied per second (bytes from 4.4, documents before: copiedDocs/s), oplog entries applied per second"], ["diskRunway / progress", "how long the disk lasts at this rate (an estimate); progress is progressing, NO_PROGRESS_OBSERVED (nothing seen in this window) or PHASE_CHANGED (the phase changed, not judged)"], ["failedAttempts", "attempts of this initial sync that failed / the most allowed"], ["unreachable", "time the sync source could not be reached (4.4+): now, or in total"], ["sinceStartup", "initial syncs completed, attempts failed and initial syncs failed since this node started (serverStatus().metrics.repl.initialSync)"], ["databases / collections tables", "status (done / copying / waiting), collections, documents, data size (4.2+), percent, indexes, seconds taken"], ["attempts so far", "each attempt's seconds, result (why it failed), sync source and operations retried (4.4+)"]], "n": ["Runs replSetGetStatus({initialSync: 1}); progress is only on the member that is syncing. On another member it lists the members in initial sync and their sync source (which arrives with heartbeats, so it may be missing right after the sync starts), to connect to directly (directConnection=true)", "On 3.6 initialSyncStatus stays after the sync finishes and shows as finished; from 4.2 it is gone once done, leaving only the sinceStartup counts", "STARTUP2 that never ends: look at phase and the collections being copied; with much data most of the time goes to copying data and building indexes; a rising failedAttempts means it keeps failing and starting over, see why under attempts so far", "A disk that keeps growing: the data being copied, plus writes on the sync source during the copy, kept in local.temp_oplog_buffer and applied only after the copy; with many writes and a slow copy it keeps growing", "Disk: a note when it fills within an hour (a tool threshold, every version), and when it fills before the server's estimate for the sync to finish; both are estimates. 90% used or more is noted separately. disk is the file system local is on; directoryPerDB, directoryForIndexes and similar settings can put data elsewhere (noted when set); diskGrowth includes other writes on the same file system. Rates are dropped when the sync retried, stopped or the file system size changed while sampling; without dbStats or getCmdLineOpts the disk is just left out", "NO_PROGRESS_OBSERVED covers only this window: nothing copied while copying, or nothing applied while the buffer has entries; it does not mean stuck. When the phase changed it shows PHASE_CHANGED and is not judged", "A note is printed at the end when attempts have failed (with the latest reason), the sync source cannot be reached now, the oplog buffer is over 1 GB, or other members are in initial sync"], "s": ["repl", "rsconf", "oplog"]}}, "flow": {"mysql": "Group Replication flow control", "zh": {"t": "flow control（从节点跟不上时主节点限流）", "u": [["mt.flow()", "间隔 1 秒采样两次，等待时间按每秒算"], ["mt.flow({interval: 5})", "间隔 5 秒"], ["mt.flow({interval: 0})", "只取一次，只有启动以来的累计值"]], "o": [["interval", "采样间隔（秒），默认 1；0 = 不采样"], ["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；读到第 10001 条就停，表下写明结果不完整，没列出的不代表没有"]], "c": [["state", "这个节点现在的状态；flow control 只在主节点上起作用"], ["enabled", "是否开着（参数 enableFlowControl）"], ["isLagged", "现在是否在限流"], ["targetLag / threshold", "目标落后时间（flowControlTargetLagSeconds，默认 10 秒），以及开始限流的落后时间（乘以 flowControlThresholdLagPercentage，默认一半）"], ["majorityLag", "多数派提交点落后主节点多少（主节点最后应用的时间减去多数派提交点的时间）"], ["rateLimit", "限流时每秒发多少张写入票据；不限流时不显示"], ["waitMs/s", "写入每秒一共在等票据上花了多少毫秒（采样时；几个写入的加起来，可以超过 1000）"], ["waitTotal", "启动以来写入在等票据上一共花了多久"], ["laggedCount / laggedTime", "启动以来进入过几次限流，结束了的几次一共限流了多久（正在进行的这次不算）"], ["waitingOps", "现在正在等票据的操作数"], ["成员表", "name、state、votes（arbiter 是仲裁节点）、lagSecs（落后主节点几秒）、self（当前连的节点）"], ["被拖住的操作", "正在等或等过票据的操作：opid、secs、op、ns、client、waiting（正在等）、waits（等了几次）、waitMs（一共等了多久）；没有时不显示"]], "n": ["读的是 serverStatus().flowControl、getParameter、replSetGetStatus、replSetGetConfig 和 currentOp；flow control 4.2 起才有", "多数派提交点落后超过 threshold 时，主节点开始按票据限制写入，让从节点追上；从节点追上后自动解除", "限流的常见原因：有投票权的从节点所在机器慢（磁盘、CPU）、网络慢、从节点上有长时间的操作或 fsyncLock", "服务端没有“一共等了几次”的计数，等待次数是每个操作自己的（currentOp 的 flowControlStats.acquireWaitCount）；慢日志和 profiler 里每条操作也有 flowControl 的统计", "这些情况会在最后提示：不是主节点；flow control 关着；正在限流（列出落后超过 threshold 的有投票权的成员，以及采样期间写入有没有等票据）；采样期间写入等过票据、但第二次采样时已经不在限流；启动以来限流过", "isLagged 是第二次采样那一刻的状态，waitMs/s 是两次采样之间的：在限流不等于写入一定在等（比如这段时间没有写入），不在限流也可能刚等过；两个分开看，不从一个推另一个", "两次采样之间连到了别的节点或者 mongod 重启过时，计数器不能相减，改用第二次的累计值并在开头写明"], "s": ["repl", "rsconf", "engine"]}, "en": {"t": "flow control (the primary throttling writes when secondaries fall behind)", "u": [["mt.flow()", "samples twice 1 second apart, wait time per second"], ["mt.flow({interval: 5})", "5 seconds apart"], ["mt.flow({interval: 0})", "one read, totals since startup only"]], "o": [["interval", "seconds between the two samples, 1 by default; 0 = no sampling"], ["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; it stops at entry 10001 and says under the table that the result is incomplete"]], "c": [["state", "this node's state; flow control only acts on the primary"], ["enabled", "whether it is on (enableFlowControl)"], ["isLagged", "whether it is throttling now"], ["targetLag / threshold", "the target lag (flowControlTargetLagSeconds, 10 seconds by default), and the lag at which throttling starts (times flowControlThresholdLagPercentage, half by default)"], ["majorityLag", "how far the majority commit point is behind the primary (the primary's last applied time minus the majority commit time)"], ["rateLimit", "write tickets handed out per second while throttling; hidden otherwise"], ["waitMs/s", "milliseconds per second that writes spent waiting for tickets (when sampling; summed over writes, so it can exceed 1000)"], ["waitTotal", "total time writes spent waiting for tickets since startup"], ["laggedCount / laggedTime", "times throttling started since startup, and how long the periods that ended lasted in total (the current one is not included)"], ["waitingOps", "operations waiting for a ticket now"], ["members table", "name, state, votes (arbiter for an arbiter), lagSecs (seconds behind the primary), self (the node you are connected to)"], ["operations held up", "operations waiting or that waited for tickets: opid, secs, op, ns, client, waiting (waiting now), waits (times waited), waitMs (time waited in total); hidden when there are none"]], "n": ["Reads serverStatus().flowControl, getParameter, replSetGetStatus, replSetGetConfig and currentOp; flow control needs 4.2+", "When the majority commit point falls more than threshold behind, the primary limits writes with tickets so the secondaries can catch up; it stops by itself once they do", "Common causes: a voting secondary on a slow machine (disk, CPU), a slow network, a long operation or fsyncLock on a secondary", "The server keeps no count of waits overall; the number of waits is per operation (flowControlStats.acquireWaitCount in currentOp); slow query log lines and the profiler also have flowControl figures per operation", "A note is printed at the end when this is not the primary, flow control is off, it is throttling now (listing voting members more than threshold behind, and whether writes waited for tickets while sampling), writes waited for tickets while sampling but throttling had ended by the second sample, or it has throttled since startup", "isLagged is the state at the second sample, waitMs/s covers the time between the samples: throttling does not mean writes are waiting (there may be no writes), and not throttling does not mean none just waited; read them separately", "When the two samples came from different nodes or mongod restarted in between, the counters cannot be subtracted, so the cumulative values from the second sample are shown, with the reason at the top"], "s": ["repl", "rsconf", "engine"]}}, "shards": {"mysql": "sh.status()", "zh": {"t": "分片集群", "u": [["mt.shards()", "均衡器、各分片、所有分片的集合"], ["mt.shards('shop')", "只看一个库的分片集合，也可以传 db 对象"]], "o": [["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "balancer（均衡器的模式：full 开着，off 关着）、inRound（这一刻是不是在一轮均衡里）、activeWindow（设了均衡时间窗才有）、chunkSizeMB（设过才有）、分片数、分片集合数"], ["skew.size / docs / chunks", "各分片的数据量、文档数（6.0.3 起）、块数的 max/min 和 max/avg，括号里是参与统计的分片数（排空中的不算）；拿不准时 UNKNOWN，全是 0 时 —"], ["分片：shard / host", "分片名、副本集地址"], ["draining", "true：removeShard 之后正在排空"], ["zones", "分片所在的区域"], ["chunks / size", "这个分片上的块数；数据量（6.0.3 起，来自 $shardedDataDistribution）"], ["primaryFor", "哪些库的主分片是它（没分片的集合都放在主分片上）"], ["分片的集合：ns / key / unique / noBalance", "集合、分片键、是否唯一、是否关了自动均衡（sh.disableBalancing）"], ["chunks / distribution", "总块数；每个分片上几块（6.0.3 起括号里是数据量）"], ["sizeSkew / chunkSkew", "这个集合在各分片上的 max/avg：6.0.3 起按数据量，之前按块数"], ["jumbo / orphans", "jumbo 块的个数；孤儿文档数（6.0.3 起，迁移后还没删掉的）"], ["最后几行", "常见的问题"]], "n": ["要连 mongos；执行的是 listShards、balancerStatus，读 config.settings、config.databases、config.collections、config.chunks，6.0.3 起再加 $shardedDataDistribution", "这些情况会在最后提示：均衡器关着；有分片正在排空；有 jumbo 块", "块和集合的对应：5.0 起按 uuid，之前按 ns，两种都能处理", "6.0.3 起均衡器按各分片的数据量平衡，不再按块数，所以块数不均匀不一定有问题，看 size", "传库名时只读这个库的集合的块（走 config.chunks 上的索引），分片表的块数也只算这个库的；不传时读全部块，块很多的集群上建议传库名", "skew 只说数据怎么分布：只算分片集合、不含孤儿文档，size 是未压缩的逻辑数据量（ownedSizeBytes），不是磁盘占用；没考虑 zone 的放置要求，不代表读写负载倾斜或均衡器有故障，不判断是否异常"], "s": ["rsconf", "repl", "pool", "balancer"]}, "en": {"t": "sharded cluster", "u": [["mt.shards()", "balancer, shards, every sharded collection"], ["mt.shards('shop')", "one database's sharded collections; a db object works too"]], "o": [["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "balancer (mode: full on, off off), inRound (whether a balancing round is running right now), activeWindow (only if set), chunkSizeMB (only if set), number of shards and sharded collections"], ["skew.size / docs / chunks", "max/min and max/avg across shards of data size, documents (6.0.3+) and chunks, with the shards counted in parentheses (draining ones excluded); UNKNOWN when it cannot be told, — when all are 0"], ["shards: shard / host", "shard name, replica set address"], ["draining", "true: being drained after removeShard"], ["zones", "zones the shard belongs to"], ["chunks / size", "chunks on the shard; data size (6.0.3+, from $shardedDataDistribution)"], ["primaryFor", "databases whose primary shard it is (unsharded collections live there)"], ["sharded collections: ns / key / unique / noBalance", "collection, shard key, whether it is unique, whether automatic balancing is off (sh.disableBalancing)"], ["chunks / distribution", "total chunks; chunks per shard (with data size in parentheses on 6.0.3+)"], ["sizeSkew / chunkSkew", "max/avg of this collection across shards: by data size on 6.0.3+, by chunks before"], ["jumbo / orphans", "jumbo chunks; orphaned documents (6.0.3+, left behind by migrations and not yet deleted)"], ["last lines", "common problems"]], "n": ["Needs a mongos; runs listShards and balancerStatus, reads config.settings, config.databases, config.collections and config.chunks, plus $shardedDataDistribution on 6.0.3+", "A note is printed at the end when the balancer is off, when a shard is draining, or when there are jumbo chunks", "Chunks are matched to collections by uuid since 5.0 and by ns before; both are handled", "Since 6.0.3 the balancer balances data size per shard rather than chunk counts, so uneven chunk counts are not necessarily a problem; look at size", "With a database it reads only the chunks of that database's collections (using the config.chunks indexes), and the shard table counts only those; without one it reads every chunk, so pass a database on clusters with many chunks", "skew only describes how data is spread: sharded collections only, orphaned documents excluded, and size is the uncompressed logical data size (ownedSizeBytes), not disk usage; zone placement is not considered, it says nothing about load skew or a broken balancer, and nothing is judged abnormal"], "s": ["rsconf", "repl", "pool", "balancer"]}}, "balancer": {"mysql": "sh.status() migration results", "zh": {"t": "均衡器和块迁移", "u": [["mt.balancer()", "最近 24 小时的迁移，新的在前，最多 20 条"], ["mt.balancer('shop.orders')", "只看一个集合；传库名看这个库的所有集合"], ["mt.balancer({hours: 168, n: 0})", "最近 7 天的全部迁移"]], "o": [["hours", "看最近多少小时，默认 24（和 sh.status() 一样）"], ["n", "最多列几条，默认 20；0 = 全部"], ["ns", "库或集合；也可以直接写成第一个参数"]], "c": [["表头", "balancer（均衡器的模式：full 开着，off 关着）、inRound（这一刻是不是在一轮均衡里）、activeWindow（设了均衡时间窗才有）、rounds（这段时间的均衡轮次和迁了几块，有出错会注明；actionlog 里有记录才显示）、migrations（迁移次数，成功几次、失败几次）、migrationRecords（config.migrations 里的记录数）、noBalance（关了自动均衡的集合数）"], ["不参与自动均衡的集合：ns / key", "config.collections 里 noBalance: true 的集合和分片键（没有就不显示）"], ["正在迁移：ns / from / to / min / max", "config.migrations 里正在进行的迁移（没有就不显示）"], ["time", "迁移结束的时间"], ["ns", "集合"], ["from / to", "源分片、目标分片"], ["range", "块的范围（分片键只有一个字段时只写值）"], ["docs / size", "复制了多少文档、多少字节；失败的迁移没有"], ["ms", "从开始到结束花了多少毫秒"], ["result", "success；aborted（没成功）；有错误信息时附在后面"], ["最后几行", "常见的问题"]], "n": ["要连 mongos；读 config.changelog（moveChunk.start / commit / from / error）、config.actionlog（均衡轮次）、config.migrations，以及 balancerStatus", "sh.status() 只给“最近 24 小时成功几次、失败几次”，这里逐条列出来", "手动 moveChunk / moveRange 也会记在里面，不只是均衡器做的迁移", "config.changelog 是 200 MB 的固定集合，迁移很多时更早的记录会被覆盖", "这些情况会在最后提示：均衡器关着；均衡器关着但还有迁移记录；有关了自动均衡的集合；有迁移没成功（原因在源分片主节点的日志里）；均衡轮次出错", "什么都没迁的均衡轮次不一定记到 actionlog，所以 rounds 可能不显示", "changelog 和 actionlog 只有 _id 索引，按时间查要扫整个集合；这里按写入顺序从新往旧读，读到这段时间之前的就停（多往前看 60 秒，各进程的时钟可能差几秒），最多 2 万条，超过时表下注明，截掉的是最早的", "balancer、inRound、migrationRecords 是三件事，分开写：开着不一定在一轮均衡里，在一轮里也不一定有迁移。noBalance 只是均衡器不自动搬这个集合的块，手动 moveChunk 等迁移照样能做"], "s": ["shards", "pool"]}, "en": {"t": "balancer and chunk migrations", "u": [["mt.balancer()", "migrations in the last 24 hours, newest first, up to 20"], ["mt.balancer('shop.orders')", "one collection; a database name gives all its collections"], ["mt.balancer({hours: 168, n: 0})", "every migration in the last 7 days"]], "o": [["hours", "how many hours back, 24 by default (as in sh.status())"], ["n", "max rows, 20 by default; 0 = all"], ["ns", "database or collection; can also be the first argument"]], "c": [["header", "balancer (mode: full on, off off), inRound (whether a balancing round is running right now), activeWindow (only if set), rounds (balancer rounds in the period and chunks moved, with errors if any; only when actionlog has entries), migrations (count, how many succeeded and failed), migrationRecords (records in config.migrations), noBalance (collections with automatic balancing off)"], ["excluded from balancing: ns / key", "collections with noBalance: true in config.collections and their shard keys (shown only if any)"], ["migrating now: ns / from / to / min / max", "migrations in progress, from config.migrations (shown only if any)"], ["time", "when the migration ended"], ["ns", "collection"], ["from / to", "source and destination shard"], ["range", "chunk range (just the values when the shard key has one field)"], ["docs / size", "documents and bytes copied; not for failed migrations"], ["ms", "milliseconds from start to end"], ["result", "success; aborted (did not succeed); followed by the error message if there is one"], ["last lines", "common problems"]], "n": ["Needs a mongos; reads config.changelog (moveChunk.start / commit / from / error), config.actionlog (balancer rounds), config.migrations, and runs balancerStatus", "sh.status() only says how many migrations succeeded and failed in the last 24 hours; this lists each one", "Manual moveChunk / moveRange are recorded too, not just the balancer's migrations", "config.changelog is a 200 MB capped collection, so with many migrations older entries get overwritten", "A note is printed at the end when the balancer is off, when it is off but migration records remain, when collections have automatic balancing off, when migrations did not succeed (the reason is in the source shard primary's log), or when balancer rounds failed", "Balancer rounds that move nothing are not always written to actionlog, so rounds may be missing", "changelog and actionlog have only the _id index, so querying them by time scans the whole collection; they are read newest first in insertion order and the read stops before the period starts (with a 60-second margin, as processes' clocks can differ by seconds). At most 20,000 records are read; when there are more, the oldest are left out and a note says so", "balancer, inRound and migrationRecords are three separate facts: on does not mean a round is running, and a round does not mean a migration is under way. noBalance only stops the balancer from moving that collection's chunks; manual moveChunk and other migrations still work"], "s": ["shards", "pool"]}}, "dbs": {"mysql": "SHOW DATABASES", "zh": {"t": "各库大小", "u": [["mt.dbs()", "按库名排序，最后一行是合计"]], "o": [], "c": [["name", "库名"], ["disk", "磁盘占用（sizeOnDisk）"], ["empty", "是否为空"]], "n": ["执行的是 listDatabases"], "s": ["colls", "frag"]}, "en": {"t": "database sizes", "u": [["mt.dbs()", "sorted by name, total on the last line"]], "o": [], "c": [["name", "database name"], ["disk", "disk usage (sizeOnDisk)"], ["empty", "whether it is empty"]], "n": ["Runs listDatabases"], "s": ["colls", "frag"]}}, "colls": {"mysql": "SHOW TABLE STATUS", "zh": {"t": "各集合大小", "u": [["mt.colls()", "当前库，大的在前"], ["mt.colls('shop')", "指定库，也可以传 db 对象"], ["mt.colls({file: 'collection-7-123….wt'})", "按数据文件名找是哪个集合、哪个索引；也可以是数组，或直接贴 ls / du 的输出"]], "o": [["file", "数据文件名（带不带 .wt、路径都行）、数组，或贴进来的 ls / du 输出：列出每个文件属于哪个集合（ns）、是集合还是索引（kind）、哪个索引（index）；不指定库时查整个实例，包括 admin、config、local"], ["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["count", "文档数"], ["avgDoc", "平均每条文档的逻辑大小（logical / count，经 mongos 时按条数加权）"], ["logical", "数据的逻辑大小（未压缩）"], ["disk", "数据的磁盘占用（压缩后）"], ["indexes / indexDisk", "索引个数、索引的磁盘占用"]], "n": ["对每个集合执行 $collStats，视图跳过", "按 disk + indexDisk 从大到小排", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）；打开的文件和连接到了上限（maxOpenFiles）的 80% 也会停，这一条不能关：$collStats 会让 WiredTiger 打开平时关着的集合和索引文件，集合多时可能超过上限；多久看一次按离 80% 还剩多少定，MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过）；拿不到上限或打开文件数时（不是 Linux、连的是 mongos）表下写明这层保护不可用", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到", "file：6.0 起用一条 $listCatalog，服务端只留要找的文件，不打开数据文件，要 readAnyDatabase 或 backup 角色；之前的版本或没有这个权限时逐个集合查 $collStats（同样受 maxColls、budgetMs、打开文件数保护，每查一个集合会打开它和所有索引的文件），都找到了就停。不是集合的文件（WiredTiger.wt、WiredTigerHS.wt、WiredTigerLAS.wt、_mdb_catalog.wt、sizeStorer.wt、日志、internal-*.wt 等）直接写明是什么。文件名每个节点不一样（主从不同，重启后新建的集合换一个后缀），要连到这块磁盘所在的节点上查，mongos 上不能用；没找到的表下写可能的原因，包括刚删掉的集合（文件还会在磁盘上留一会儿，5.0 起约 5 分钟）"], "s": ["frag", "idx", "cache"]}, "en": {"t": "collection sizes", "u": [["mt.colls()", "current database, largest first"], ["mt.colls('shop')", "another database; a db object works too"], ["mt.colls({file: 'collection-7-123….wt'})", "which collection or index a data file belongs to; an array or pasted ls / du output works too"]], "o": [["file", "data file names (with or without .wt and the path), an array, or pasted ls / du output: lists the collection (ns), collection or index (kind) and index name of each file; without a database it looks through the whole instance, including admin, config and local"], ["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["count", "documents"], ["avgDoc", "average logical size of a document (logical / count; through mongos weighted by count)"], ["logical", "logical data size (uncompressed)"], ["disk", "disk space used by the data (compressed)"], ["indexes / indexDisk", "number of indexes, disk space used by them"]], "n": ["Runs $collStats on each collection; views are skipped", "Sorted by disk + indexDisk, largest first", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing); it also stops when open files plus connections reach 80% of the limit (maxOpenFiles), which cannot be turned off: $collStats makes WiredTiger open collection and index files that are normally closed, and with many collections that can exceed the limit; how often it looks depends on the room left below 80%, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can); when the limit or the open file count is not available (not Linux, a mongos) a note says the guard is off", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table", "file: from 6.0 one $listCatalog, with the server keeping only the files asked for; it opens no data files and needs the readAnyDatabase or backup role. Before 6.0, or without that role, $collStats on each collection (with the same maxColls, budgetMs and open-file guard; each collection looked at has its file and all its index files opened), stopping once every file is found. Files that are not collections (WiredTiger.wt, WiredTigerHS.wt, WiredTigerLAS.wt, _mdb_catalog.wt, sizeStorer.wt, the journal, internal-*.wt and so on) are explained. File names differ on each node (primary and secondary differ, and collections created after a restart get a new suffix), so look on the node whose disk holds the file; it does not run on a mongos. Files not found get a note with the possible reasons, including a collection dropped recently (its file stays on disk for a while, about 5 minutes from 5.0)"], "s": ["frag", "idx", "cache"]}}, "frag": {"mysql": "TABLES.DATA_FREE", "zh": {"t": "删数据后可回收的磁盘空间", "u": [["mt.frag()", "当前库"], ["mt.frag('shop')", "指定库，也可以传 db 对象"]], "o": [["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["disk", "数据文件大小"], ["reusable / pct", "其中可复用的空间、占比"], ["indexDisk / indexReusable", "索引文件大小、其中可复用的空间"]], "n": ["读 $collStats 的 wiredTiger['block-manager']['file bytes available for reuse']", "要还给操作系统：对集合执行 compact，或者从节点全量同步", "数字是上次 checkpoint（默认 60 秒）时的值", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）；打开的文件和连接到了上限（maxOpenFiles）的 80% 也会停，这一条不能关：$collStats 会让 WiredTiger 打开平时关着的集合和索引文件，集合多时可能超过上限；多久看一次按离 80% 还剩多少定，MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过）；拿不到上限或打开文件数时（不是 Linux、连的是 mongos）表下写明这层保护不可用", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到"], "s": ["colls", "dbs"]}, "en": {"t": "disk space reusable after deletes", "u": [["mt.frag()", "current database"], ["mt.frag('shop')", "another database; a db object works too"]], "o": [["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["disk", "data file size"], ["reusable / pct", "reusable space in it, and its share"], ["indexDisk / indexReusable", "index file size, reusable space in it"]], "n": ["Reads wiredTiger['block-manager']['file bytes available for reuse'] from $collStats", "To give it back to the OS: run compact on the collection, or resync a secondary", "Numbers are as of the last checkpoint (every 60 seconds by default)", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing); it also stops when open files plus connections reach 80% of the limit (maxOpenFiles), which cannot be turned off: $collStats makes WiredTiger open collection and index files that are normally closed, and with many collections that can exceed the limit; how often it looks depends on the room left below 80%, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can); when the limit or the open file count is not available (not Linux, a mongos) a note says the guard is off", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table"], "s": ["colls", "dbs"]}}, "idx": {"mysql": "SHOW INDEX FROM t", "zh": {"t": "索引", "u": [["mt.idx('orders')", "当前库的 orders"], ["mt.idx('shop.orders')", "指定库"], ["mt.idx(db.orders)", "集合对象"]], "o": [], "c": [["name / key", "索引名、索引键"], ["disk", "磁盘占用"], ["ops / since", "自 since 以来被用到的次数（重启后清零）"], ["options", "unique、sparse、ttl=秒、partial=条件、hidden、collation=语言"], ["数据文件：kind / name / file", "最后一节：集合和各索引在 dbPath 下的文件（这个节点上的；经 mongos 时多一列 shard，是各分片主节点上的）"]], "n": ["getIndexes() + $indexStats + $collStats", "数据文件来自 $collStats 的 uri（去掉 statistics:table: 加 .wt），不多发命令，文件名不截断；别的成员上文件名不一样。反过来按文件名找集合用 mt.colls({file})"], "s": ["unusedIdx", "dupIdx", "builds"]}, "en": {"t": "indexes", "u": [["mt.idx('orders')", "orders in the current database"], ["mt.idx('shop.orders')", "another database"], ["mt.idx(db.orders)", "a collection object"]], "o": [], "c": [["name / key", "index name, index key"], ["disk", "disk usage"], ["ops / since", "times used since `since` (reset on restart)"], ["options", "unique, sparse, ttl=seconds, partial=filter, hidden, collation=locale"], ["data files: kind / name / file", "the last section: the files of the collection and its indexes under dbPath (this node's; through a mongos with a shard column, the files on each shard's primary)"]], "n": ["getIndexes() + $indexStats + $collStats", "Data files come from the uri in $collStats (without statistics:table:, plus .wt), with no extra command, and are not cut short; other members use other file names. To find the collection of a file, use mt.colls({file})"], "s": ["unusedIdx", "dupIdx", "builds"]}}, "unusedIdx": {"mysql": "sys.schema_unused_indexes", "zh": {"t": "没被用过的索引", "u": [["mt.unusedIdx()", "所有用户库（跳过 admin、local、config）"], ["mt.unusedIdx('shop')", "只看一个库"], ["mt.unusedIdx({days: 30})", "计数开始满 30 天的才算"]], "o": [["days", "计数开始（since）满这么多天才算没用，默认 7；0 = 刚建的也列"], ["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "node（计数来自哪个节点）、uptime"], ["ns / index / key", "库.集合、索引名、索引键"], ["disk", "删掉能省下的磁盘空间"], ["since", "开始计数的时间"], ["options", "unique、ttl、shardKey（以分片键开头，删不掉）等"], ["表下面", "没列出的计数不满 days 天的个数；计数来自哪个节点；hideIndex / dropIndex 的建议"]], "n": ["列出 $indexStats 的 accesses.ops 为 0、并且 since 满 days 天的索引，_id_ 不列", "计数在重启、索引重建后清零，所以按每个索引自己的 since 判断", "计数是每个节点自己的：只被从节点读用到的索引在主节点上也是 0，每个成员都要看；经 mongos 时是各分片接到请求的节点（通常是主节点）的计数", "unique、ttl 索引即使没被查询用过也在干活；分片键索引删不掉（经 mongos 读 config.collections，在分片上读 config.cache.collections）", "删之前可以先 db.c.hideIndex('名字') 观察（4.4 起）", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）；打开的文件和连接到了上限（maxOpenFiles）的 80% 也会停，这一条不能关：$collStats 会让 WiredTiger 打开平时关着的集合和索引文件，集合多时可能超过上限；多久看一次按离 80% 还剩多少定，MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过）；拿不到上限或打开文件数时（不是 Linux、连的是 mongos）表下写明这层保护不可用", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到"], "s": ["dupIdx", "idx"]}, "en": {"t": "unused indexes", "u": [["mt.unusedIdx()", "every user database (admin, local, config skipped)"], ["mt.unusedIdx('shop')", "one database"], ["mt.unusedIdx({days: 30})", "only indexes counted for 30+ days"]], "o": [["days", "an index counts as unused only once since is this many days old, default 7; 0 lists new ones too"], ["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "node (where the counts come from), uptime"], ["ns / index / key", "database.collection, index name, index key"], ["disk", "disk space dropping it would save"], ["since", "when counting started"], ["options", "unique, ttl, shardKey (starts with the shard key, cannot be dropped) and so on"], ["below the table", "how many indexes were skipped for being counted under days; which node the counts come from; hideIndex / dropIndex advice"]], "n": ["Lists indexes whose $indexStats accesses.ops is 0 and whose since is at least days old; _id_ is not listed", "Counts reset on restart and index rebuild, so each index is judged by its own since", "Counts are per node: an index used only by secondary reads is 0 on the primary; check every member. Through mongos the counts come from the node each shard routed to (usually the primary)", "unique and ttl indexes do work even if no query uses them; shard key indexes cannot be dropped (read from config.collections through mongos, config.cache.collections on a shard)", "Hide one first with db.c.hideIndex('name') and watch (4.4+)", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing); it also stops when open files plus connections reach 80% of the limit (maxOpenFiles), which cannot be turned off: $collStats makes WiredTiger open collection and index files that are normally closed, and with many collections that can exceed the limit; how often it looks depends on the room left below 80%, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can); when the limit or the open file count is not available (not Linux, a mongos) a note says the guard is off", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table"], "s": ["dupIdx", "idx"]}}, "dupIdx": {"mysql": "sys.schema_redundant_indexes", "zh": {"t": "冗余索引", "u": [["mt.dupIdx()", "所有用户库"], ["mt.dupIdx('shop')", "只看一个库"]], "o": [["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["ns / index / key", "冗余的那个索引"], ["disk", "它占的磁盘空间"], ["coveredBy / coveredKey", "能代替它的索引（取键最短的）"]], "n": ["键是另一个索引键的前缀（字段和方向都一样）就算冗余，如 {a: 1} 被 {a: 1, b: 1} 覆盖", "这些不算：前缀索引是 unique / ttl / partial / sparse / hidden；长的是 partial / sparse；collation 不同；text、hashed 等特殊索引；方向不同", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）；打开的文件和连接到了上限（maxOpenFiles）的 80% 也会停，这一条不能关：$collStats 会让 WiredTiger 打开平时关着的集合和索引文件，集合多时可能超过上限；多久看一次按离 80% 还剩多少定，MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过）；拿不到上限或打开文件数时（不是 Linux、连的是 mongos）表下写明这层保护不可用", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到"], "s": ["unusedIdx", "idx"]}, "en": {"t": "redundant indexes", "u": [["mt.dupIdx()", "every user database"], ["mt.dupIdx('shop')", "one database"]], "o": [["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["ns / index / key", "the redundant index"], ["disk", "disk space it takes"], ["coveredBy / coveredKey", "the index that can replace it (shortest key)"]], "n": ["Redundant when its key is a prefix of another index's key (same fields and directions), e.g. {a: 1} covered by {a: 1, b: 1}", "Never reported: unique / ttl / partial / sparse / hidden prefix; partial / sparse longer index; different collation; text, hashed and other special indexes; different directions", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing); it also stops when open files plus connections reach 80% of the limit (maxOpenFiles), which cannot be turned off: $collStats makes WiredTiger open collection and index files that are normally closed, and with many collections that can exceed the limit; how often it looks depends on the room left below 80%, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can); when the limit or the open file count is not available (not Linux, a mongos) a note says the guard is off", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table"], "s": ["unusedIdx", "idx"]}}, "builds": {"mysql": "ALTER TABLE progress", "zh": {"t": "正在建的索引", "u": [["mt.builds()", "每个正在建的索引一行"]], "o": [["maxEntries", "$currentOp 最多读几条，默认 10000，0 = 不限；读到第 10001 条就停，表下写明结果不完整，没列出的不代表没有"]], "c": [["ns / index / key", "库.集合、索引名、索引键"], ["phase", "scanning collection、inserting keys from external sorter into index、draining writes...；等待中 = 还没开始或在等提交"], ["done / total / pct", "当前阶段的进度"], ["secs", "已经跑了多少秒"], ["opid / client", "操作 ID、发起的客户端"]], "n": ["来自 $currentOp（含空闲连接和内部线程）；用 $currentOp 聚合分批取，不用 currentOp 命令：它的结果装在一个文档里，连接、会话很多时超过 16MB 就失败", "停掉：4.4 起 db.c.dropIndex('名字')，之前 db.killOp(opid)", "只显示当前连接的节点；从节点的进度要连上去看"], "s": ["idx", "ps"]}, "en": {"t": "index builds in progress", "u": [["mt.builds()", "one row per index build"]], "o": [["maxEntries", "how many $currentOp entries to read at most, 10000 by default, 0 = no limit; it stops at entry 10001 and says under the table that the result is incomplete"]], "c": [["ns / index / key", "database.collection, index name, index key"], ["phase", "scanning collection, inserting keys from external sorter into index, draining writes...; waiting = not started yet or waiting to commit"], ["done / total / pct", "progress of the current phase"], ["secs", "seconds running"], ["opid / client", "operation ID, client that started it"]], "n": ["From $currentOp including idle connections and internal threads. Uses the $currentOp aggregation, which returns batches, rather than the currentOp command, whose result is one document that fails past 16 MB when there are many connections or sessions", "To stop one: db.c.dropIndex('name') since 4.4, db.killOp(opid) before", "Shows the node you are connected to; connect to a secondary for its progress"], "s": ["idx", "ps"]}}, "explain": {"mysql": "EXPLAIN [ANALYZE]", "zh": {"t": "执行计划", "u": [["mt.explain(db.orders.find({status: 'PAID'}).sort({createdAt: -1}))", "只看计划，不执行"], ["mt.explain(db.orders.find({...}), {analyze: true})", "真的执行一遍，看扫描数和耗时"], ["mt.explain(db.orders.explain('executionStats').aggregate([...]))", "聚合：传 explain 的结果"], ["mt.explain(db.orders.aggregate([...]))", "mongosh 里聚合游标也可以"]], "o": [["analyze", "true：explain('executionStats')，会执行查询；默认 queryPlanner，不执行"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "ns、engine（classic / sbe）、rejectedPlans；analyze 时还有总耗时、扫描数、docsExaminedPerReturned"], ["stage", "IXSCAN / FETCH / COLLSCAN / SORT / LIMIT... 从上往下是从结果到数据源"], ["index / detail", "用的索引；索引范围、过滤条件、排序字段等"], ["nReturned / keysExamined / docsExamined / ms", "每一步的统计（analyze 时）"], ["note", "全表扫描、内存排序、用到了磁盘、取出后再过滤、多键索引"]], "n": ["慢日志里的查询用 mt.explainLog()", "从游标取出命令自己发 explain，带 maxTimeMS（这次的选项 > mt.config()，默认 10 秒）；认不出命令的游标不做 explain（不退回 cursor.explain()，那样带不上 maxTimeMS），改用 mt.explainLog() 传命令", "只读校验在客户端做，不发给服务端，ignorePressure 也不绕过：带 $out / $merge 的命令（任何位置，包括 $lookup、$facet、$unionWith 里的子管道）不做 explain，因为 4.0 上执行统计会真的写入（实测）；日志里被截断的命令也不做", "被 maxTimeMS 截停时：4.2 / 4.4 报超时；3.6 / 4.0 / 8.0 照样返回，表头写 execution: PARTIAL，统计只是停下前的部分，不给 docsExaminedPerReturned"], "s": ["explainLog", "logQuery", "slow"]}, "en": {"t": "query plans", "u": [["mt.explain(db.orders.find({status: 'PAID'}).sort({createdAt: -1}))", "plan only, nothing runs"], ["mt.explain(db.orders.find({...}), {analyze: true})", "really runs it: rows scanned, time"], ["mt.explain(db.orders.explain('executionStats').aggregate([...]))", "aggregation: pass the explain result"], ["mt.explain(db.orders.aggregate([...]))", "an aggregation cursor works in mongosh"]], "o": [["analyze", "true: explain('executionStats'), runs the query; default queryPlanner, nothing runs"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "ns, engine (classic / sbe), rejectedPlans; with analyze also total time, rows scanned, docsExaminedPerReturned"], ["stage", "IXSCAN / FETCH / COLLSCAN / SORT / LIMIT...; top to bottom is result to data"], ["index / detail", "index used; index bounds, filter, sort fields and so on"], ["nReturned / keysExamined / docsExamined / ms", "per-step statistics (with analyze)"], ["note", "full scan, in-memory sort, spilled to disk, filtered after fetch, multikey"]], "n": ["For queries from a slow log use mt.explainLog()", "The command is taken out of the cursor and explain is sent with maxTimeMS (this call's option over mt.config(), 10 seconds by default); a cursor whose command cannot be read is not explained (no fallback to cursor.explain(), which cannot carry maxTimeMS); pass the command to mt.explainLog() instead", "The read-only check runs on the client and nothing is sent; ignorePressure does not skip it: commands with $out / $merge anywhere (including sub-pipelines in $lookup, $facet and $unionWith) are not explained, since on 4.0 executionStats really writes (measured); commands truncated in the log are not explained either", "When maxTimeMS stops it: 4.2 / 4.4 report a timeout; 3.6 / 4.0 / 8.0 still answer, so the header says execution: PARTIAL, the numbers cover only the part before it stopped, and docsExaminedPerReturned is left out"], "s": ["explainLog", "logQuery", "slow"]}}, "explainLog": {"mysql": "EXPLAIN on a slow log query", "zh": {"t": "对慢日志里的查询做 explain", "u": [["mt.slow({sort: 'ms'}); mt.explainLog(1)", "profiler 里最慢的那条"], ["mt.log('Slow query'); mt.explainLog(2)", "日志里的第 2 条（4.4 之前找 'command: find'）"], ["mt.explainLog(`整行日志`)", "日志文件里复制的整行，用反引号包起来"], ["mt.explainLog(`{ find: \"orders\", ... }`)", "只复制命令那一段，从 { 开始"], ["mt.explainLog({find: 'orders', filter: {...}}, {db: 'shop'})", "自己写的命令"], ["mt.explainLog(1, {analyze: true})", "真的执行一遍"]], "o": [["analyze", "true：执行一遍拿统计；默认只看计划"], ["db", "命令里没有 $db、也没有 ns 时用哪个库"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["慢日志里记录的执行情况", "time、durationMillis、planSummary、keysExamined、docsExamined、nreturned、hasSortStage、numYields、reslen、appName、client..."], ["之后", "和 mt.explain() 一样的计划；计划和慢日志里的不一样时会提示"]], "n": ["去掉 shardVersion、lsid、$clusterTime、$sortKey 等 mongos / 驱动加的字段", "去掉了哪些字段会在计划前列一行：它们不影响选哪个索引，但读关注、事务里看到的数据可能不一样，比较前后差别时要考虑进去", "库名取命令的 $db 或日志里的 ns", "4.2 及之前 mt.log() 每行只有前 512 个字符，长命令会被截断；从日志文件复制没有这个问题", "表格里显示的命令去掉了引号，不能粘贴回来，用行号", "explain 带 maxTimeMS（这次的选项 > mt.config()，默认 10 秒）：默认只取计划；{analyze: true} 真的执行一遍拿统计。update / delete / findAndModify 的 explain 不改数据（实测 3.6～8.0，测试里用有写权限的连接核对）", "只读校验在客户端做，不发给服务端，ignorePressure 也不绕过：带 $out / $merge 的命令（任何位置，包括 $lookup、$facet、$unionWith 里的子管道）不做 explain，因为 4.0 上执行统计会真的写入（实测）；日志里被截断的命令也不做", "被 maxTimeMS 截停时：4.2 / 4.4 报超时；3.6 / 4.0 / 8.0 照样返回，表头写 execution: PARTIAL，统计只是停下前的部分，不给 docsExaminedPerReturned"], "s": ["logQuery", "slow", "log", "explain"]}, "en": {"t": "explain a query from a slow log", "u": [["mt.slow({sort: 'ms'}); mt.explainLog(1)", "the slowest one in the profiler"], ["mt.log('Slow query'); mt.explainLog(2)", "row 2 of the log (before 4.4 search 'command: find')"], ["mt.explainLog(`whole log line`)", "a whole line copied from the log file, in backticks"], ["mt.explainLog(`{ find: \"orders\", ... }`)", "just the command, from its {"], ["mt.explainLog({find: 'orders', filter: {...}}, {db: 'shop'})", "a command you write yourself"], ["mt.explainLog(1, {analyze: true})", "really run it"]], "o": [["analyze", "true: run it for statistics; plan only by default"], ["db", "database to use when the command has no $db and there is no ns"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["What the slow log recorded", "time, durationMillis, planSummary, keysExamined, docsExamined, nreturned, hasSortStage, numYields, reslen, appName, client..."], ["Then", "the plan, as in mt.explain(); a note if it differs from the logged plan"]], "n": ["Drops shardVersion, lsid, $clusterTime, $sortKey and other fields added by mongos and drivers", "A line before the plan lists the removed fields: they do not change which index is chosen, but read concern and transactions can change which data is seen, so keep them in mind when comparing then and now", "The database comes from the command's $db or the log's ns", "On 4.2 and earlier mt.log() keeps only the first 512 characters of a line; lines copied from the log file are complete", "Commands shown in tables lost their quotes and cannot be pasted back; use the row number", "explain carries maxTimeMS (this call's option over mt.config(), 10 seconds by default): by default only the plan is fetched; {analyze: true} really runs it for statistics. Explaining update / delete / findAndModify leaves the data unchanged (tested on 3.6 to 8.0 with a connection that can write)", "The read-only check runs on the client and nothing is sent; ignorePressure does not skip it: commands with $out / $merge anywhere (including sub-pipelines in $lookup, $facet and $unionWith) are not explained, since on 4.0 executionStats really writes (measured); commands truncated in the log are not explained either", "When maxTimeMS stops it: 4.2 / 4.4 report a timeout; 3.6 / 4.0 / 8.0 still answer, so the header says execution: PARTIAL, the numbers cover only the part before it stopped, and docsExaminedPerReturned is left out"], "s": ["logQuery", "slow", "log", "explain"]}}, "logQuery": {"mysql": "slow log → SQL", "zh": {"t": "把慢日志转成查询语句", "u": [["mt.logQuery(1)", "上一次 mt.slow() / mt.log() 的第 1 行"], ["mt.logQuery(`整行日志`)", "日志文件里复制的整行"], ["mt.logQuery({find: 'orders', filter: {...}}, {db: 'shop'})", "命令对象"]], "o": [["db", "命令里没有 $db、也没有 ns 时用哪个库"], ["raw", "true：写操作也输出能直接执行的原语句"]], "c": [["// 慢日志：...", "来自慢日志时，当时的时间、耗时、计划、扫描数、返回数"], ["db.getSiblingDB(...)....", "可以直接运行的语句"]], "n": ["只打印，不执行", "写操作（update、delete、findAndModify）默认输出只看计划的 runCommand({explain: ..., verbosity: 'queryPlanner'})，执行它不改数据；原语句整行注释掉放在后面，{raw: true} 才输出能直接执行的", "类型照原样：ISODate、ObjectId、NumberLong、NumberDecimal、UUID、正则...", "update / delete 写成 updateOne / updateMany / deleteOne...，前面有一行注释提醒会修改数据", "输入和 mt.explainLog() 一样"], "s": ["explainLog", "slow", "log"]}, "en": {"t": "turn a slow-log query into a statement", "u": [["mt.logQuery(1)", "row 1 of the last mt.slow() / mt.log()"], ["mt.logQuery(`whole log line`)", "a whole line copied from the log file"], ["mt.logQuery({find: 'orders', filter: {...}}, {db: 'shop'})", "a command object"]], "o": [["db", "database to use when the command has no $db and there is no ns"], ["raw", "true: print writes as runnable statements too"]], "c": [["// slow log: ...", "for slow-log input: when it ran, duration, plan, rows scanned and returned"], ["db.getSiblingDB(...)....", "a statement you can run"]], "n": ["Prints only; nothing runs", "Writes (update, delete, findAndModify) are printed as runCommand({explain: ..., verbosity: 'queryPlanner'}), which only shows the plan and changes no data, with the original commented out after it; {raw: true} prints the runnable statement", "Types are kept: ISODate, ObjectId, NumberLong, NumberDecimal, UUID, regexes...", "update / delete become updateOne / updateMany / deleteOne..., with a comment line warning they change data", "Takes the same input as mt.explainLog()"], "s": ["explainLog", "slow", "log"]}}, "conns": {"mysql": "PROCESSLIST GROUP BY host / program_name", "zh": {"t": "连接来源", "u": [["mt.conns()", "按客户端 IP 统计连接数、正在执行的操作，其中读、写、长操作各几个"], ["mt.conns({groupBy: 'app'})", "按 appName 汇总，带上来自几个 IP、用的驱动"], ["mt.conns({groupBy: 'driver'})", "按驱动名和版本汇总：看还有谁在用老驱动"], ["mt.conns({longSecs: 60})", "运行 60 秒以上才算长操作（默认 10）"], ["mt.conns({all: true})", "当前连接数到了 enumLimit（默认 10000）也照样列出客户端分布"], ["mt.conns({enumLimit: 20000})", "这一次的阈值；也可以 mt.config({enumLimit: 20000})"]], "o": [["groupBy", "'client'（默认，客户端 IP）、'app'（appName）、'driver'（clientMetadata 里的驱动名和版本）"], ["longSecs", "已经运行多少秒以上算长操作，默认 10"], ["all", "true：当前连接数到了 enumLimit 也枚举；不绕过压力保护和超时"], ["enumLimit", "当前连接数到了这么多就不枚举连接，默认跟着 mt.config()（10000）；必须是正整数"], ["ignorePressure", "true：压力大时也照样枚举（只跳过压力保护）"]], "c": [["表头", "current 当前连接数、available 还能建多少、totalCreated 启动以来一共建过多少；limit 实际上限（current + available，括号里是来源：maxIncomingConnections，或者没设、被压住时由打开文件数上限决定）、used% 用掉的比例、maxOpenFiles 打开文件数上限（上限由它决定时）、rejected 因为到了上限被拒绝的连接（有这个字段的版本才有）；设了才显示的 maxIncomingConnectionsOverride、reservedAdminThreads，打开了才显示的建连接限速（ingressRateLimit、queuedForEstablishment、rateLimitRejected）"], ["client / app / driver", "分组的键：客户端 IP、appName（没有的归一组）、驱动名和版本（如 nodejs|mongosh 6.12.0|2.3.8，包了一层的驱动用 | 连起来）"], ["conns / active", "连接数、正在执行的操作数（不含 $currentOp 自己和驱动心跳的长轮询 hello）"], ["reads / writes / long", "正在执行的操作里读、写、已经运行 longSecs 秒以上的各几个；分不出读写的（建索引、监控命令等）两边都不算"], ["apps / clients / drivers", "这些连接的 appName；按 app 分组时是来自几个 IP、用了哪些驱动"]], "n": ["serverStatus().connections + $currentOp（含空闲连接）；用 $currentOp 聚合分批取，不用 currentOp 命令：它的结果装在一个文档里，连接、会话很多时超过 16MB 就失败", "枚举前的保护：当前连接数到了 enumLimit，或者压力大时（和压力保护同样的五项、同样的 CRIT 阈值），只显示表头和原因，不执行 $currentOp；{all: true} 只绕过连接数阈值，{ignorePressure: true} 只绕过压力保护。$currentOp 超时、没有权限时也只显示表头和原因。取结果超过 budgetMs（软预算，只在两批结果之间检查，打断不了服务端）时停下、关掉游标，表下写明只统计了多少条。服务端的超时只有 maxTimeMS，要到服务端的可中断点才生效", "在 mongos 上看的是连到这个 mongos 的入站连接（$currentOp 加 localOps，4.0 起），表头第一行 scope 写明；不加 localOps 看到的是各分片上的连接，来源是 mongos 自己和配置服务器。3.6 的 mongos 不支持 localOps，只显示表头和说明，不拿分片上的连接代替。分片上的 mongod 看到的连接来源大多是 mongos", "连接上限：没设 maxIncomingConnections 时由打开文件数上限（ulimit -n）决定，换算比例各版本不同（打开文件数上限 20480 时实测 3.6、4.4、5.0、8.0.4 是 16384，7.0.48 是 8192），所以直接用 current + available；用掉的比例到了 mt.check() 连接数的 WARN 阈值时提示。多读 getCmdLineOpts、hostInfo、getParameter，都是 L1，只在需要时读。每个应用最多建多少连接由驱动的 maxPoolSize × 应用实例数决定，服务端看不到", "读写的分法：op 是 query / getmore 算读，insert / update / remove 算写；command 按命令分类（同 mt.cmdstats()），aggregate 最后一个阶段是 $out / $merge 的算写", "一个连接可能有多条记录（如事务），连接数按 connectionId 去重；没有 client 的是内部线程，不算", "驱动信息来自连接时驱动自己报的 clientMetadata，3.6～8.0 的空闲连接上都有；驱动没报的归到“没有 clientMetadata”"], "s": ["ps", "status", "pool"]}, "en": {"t": "where connections come from", "u": [["mt.conns()", "connections per client IP, with running operations and how many are reads, writes and long ones"], ["mt.conns({groupBy: 'app'})", "by appName, with how many IPs they come from and which drivers"], ["mt.conns({groupBy: 'driver'})", "by driver name and version: who still uses an old driver"], ["mt.conns({longSecs: 60})", "count operations running 60 s or more as long (default 10)"], ["mt.conns({all: true})", "list the client distribution even at enumLimit (10000 by default) current connections"], ["mt.conns({enumLimit: 20000})", "the threshold for this call; mt.config({enumLimit: 20000}) sets it for the session"]], "o": [["groupBy", "'client' (default, client IP), 'app' (appName), 'driver' (driver name and version from clientMetadata)"], ["longSecs", "seconds an operation has run to count as long, default 10"], ["all", "true: enumerate even at enumLimit current connections; the pressure guard and timeouts still apply"], ["enumLimit", "at this many current connections, connections are not enumerated; defaults to mt.config() (10000); a positive integer"], ["ignorePressure", "true: enumerate even under pressure (skips only the pressure guard)"]], "c": [["header", "current open connections, available how many more can be opened, totalCreated opened since startup; limit the actual limit (current + available, with its source: maxIncomingConnections, or the open-file limit when it is not set or caps it), used% how much is used, maxOpenFiles the open-file limit (when it decides), rejected connections refused at the limit (on versions that have the field); maxIncomingConnectionsOverride and reservedAdminThreads when set, and the establishment rate limiter (ingressRateLimit, queuedForEstablishment, rateLimitRejected) when enabled"], ["client / app / driver", "the group key: client IP, appName (those without one form one group), driver name and version (such as nodejs|mongosh 6.12.0|2.3.8, where a wrapped driver is joined with |)"], ["conns / active", "connections, running operations ($currentOp itself and driver heartbeat long-poll hellos excluded)"], ["reads / writes / long", "among the running operations, the reads, the writes and those running longSecs or more; operations that are neither (index builds, monitoring commands, ...) count as neither"], ["apps / clients / drivers", "the appNames of these connections; grouped by app, how many IPs and which drivers"]], "n": ["serverStatus().connections + $currentOp including idle connections. Uses the $currentOp aggregation, which returns batches, rather than the currentOp command, whose result is one document that fails past 16 MB when there are many connections or sessions", "Before enumerating: at enumLimit current connections, or under pressure (the same five items and CRIT thresholds as the pressure guard), only the header and the reason are shown and $currentOp is not run; {all: true} skips only the connection threshold, {ignorePressure: true} only the pressure guard. A $currentOp timeout or missing privileges also shows the header and the reason. Reading the results stops at budgetMs (a soft budget, checked between batches; it cannot interrupt the server) and closes the cursor, and a note says how many records were counted. On the server side only maxTimeMS applies, and only at the server's interruption points", "On mongos it shows the incoming connections of that mongos ($currentOp with localOps, 4.0+), stated in the scope line at the top; without localOps you would see the connections on the shards, whose sources are mongos itself and the config servers. A 3.6 mongos does not support localOps, so only the header and a note are shown, and the shard-side connections are not used instead. On a shard mongod, most connection sources are mongos", "The limit: with maxIncomingConnections not set it comes from the open-file limit (ulimit -n), converted differently by version (with 20480 open files, measured 16384 on 3.6, 4.4, 5.0 and 8.0.4, 8192 on 7.0.48), so current + available is used as it is; a note appears at the connections WARN threshold of mt.check(). The extra reads are getCmdLineOpts, hostInfo and getParameter, all L1, each only when needed. How many connections each application opens is its driver's maxPoolSize × its instances, which the server cannot see", "Reads and writes: op query / getmore is a read and insert / update / remove a write; a command goes by its category (as in mt.cmdstats()), and an aggregate whose last stage is $out / $merge is a write", "One connection can have several entries (a transaction, say), so connections are counted once per connectionId; entries without a client are internal threads and are not counted", "Driver details come from the clientMetadata the driver sends when it connects, present on idle connections on 3.6–8.0; connections whose driver sent none go under (no clientMetadata)"], "s": ["ps", "status", "pool"]}}, "pool": {"mysql": "ProxySQL stats_mysql_connection_pool", "zh": {"t": "连出去的连接池", "u": [["mt.pool()", "按目标主机汇总：mongos 到各分片和配置服务器，或者 mongod 到其他成员"], ["mt.pool({all: true})", "再按连接池（任务执行器、ShardRegistry、ReplNetwork...）列出"], ["mt.pool({interval: 10})", "再隔 10 秒采一次，看每个主机每秒新建、借出、慢等待几次"]], "o": [["interval", "采样间隔（秒），默认 0（不采样）；建议 10。采样时累计的 created、slowWaits 等换成每秒的速率，连接池参数不重复取"], ["all", "true：多一张表，每个连接池到每个主机一行"]], "c": [["表头", "所有连接池合计：inUse、available、created、refreshing；7.0 起还有 leased、wasNeverUsed、acquired（取过多少次连接）和 slowWaits；replicaSetMatchingStrategy（4.4 起）"], ["连接池设置（分片集群里）", "表头下面一小节，ShardingTaskExecutorPool* 的 MinSize、MaxSize、MaxConnecting、HostTimeoutMS、RefreshRequirementMS、RefreshTimeoutMS，taskExecutorPoolSize（连接池的个数，0 = CPU 核数，8.0 起没有），8.0 起的 MaxSizeForConfigServers / MinSizeForConfigServers（-1 = 同上）；只显示当前值"], ["host / set / state / pingMs", "目标主机；它属于哪个副本集、复制集监视器看到的状态（PRIMARY / SECONDARY / unreachable）和 ping（毫秒）"], ["inUse", "正在用的连接"], ["available", "空闲、可以直接用的连接"], ["leased", "借出去、要过很久才还的连接，不算在 inUse 里（7.0 起）"], ["created", "启动以来建过的连接数；涨得快说明连接频繁断开重建"], ["refreshing", "正在检查是否可用的连接"], ["wasNeverUsed", "建了没用过就关掉的连接（7.0 起）"], ["slowWaits", "取连接等了 100 ms 以上的次数，启动以来（7.0 起）"], ["created/s / refreshed/s / acquired/s / slowWaits/s / slowWait% / wasNeverUsed/s", "interval 时：每秒新建、刷新（6.0 起）、借出（7.0 起，取连接等待直方图的 totalCount）、等了 100 ms 以上（同一个直方图 [100ms, 150ms) 起各档）、慢的占比、建了没用就关的连接；采样期间新出现、消失或计数变小的写 —"], ["最后几行", "常见的问题"]], "n": ["执行的是 connPoolStats；mongos 和 mongod 都能用。客户端连进来的连接用 mt.conns() 看", "表里的主机来自两处：连接池里有连接的主机，和复制集监视器（replicaSets）知道的主机；所以连不上的主机也会列出来", "这些情况会在最后提示：复制集监视器连不上某个主机；某个副本集没有主节点；取连接等了 100 ms 以上", "interval：按主机对上两次采样，新出现、消失、计数变小（重建、重启）的写 —，只是尽力识别；表头的速率是各主机算得出的增量之和。slowWait% 的分子分母来自同一个直方图，没有借出时写 —。只显示速率，不判断“反复重建”：created/s 和 inUse 口径不同", "mongos 连各分片的连接池大小由 ShardingTaskExecutorPoolMinSize / MaxSize / MaxConnecting 控制，用 mt.vars('ShardingTaskExecutorPool') 看", "连接池设置按“每个连接池、每个主机”生效，不是整个进程的总上限，所以不算使用率；MaxSize 是 -1 表示没有显式设上限，不代表容量无限；它们也不是业务驱动的 maxPoolSize。只在分片集群里显示（mongos，或 clusterRole 是 shardsvr / configsvr 的 mongod），mongod 上先用 getCmdLineOpts 判断，分片集群里再读一次 getParameter，都是 L1；不显示默认值，各版本不一样，定制版本也可能不同"], "s": ["conns", "shards", "vars"]}, "en": {"t": "outgoing connection pools", "u": [["mt.pool()", "per target host: mongos to the shards and config servers, or mongod to other members"], ["mt.pool({all: true})", "per pool as well (task executors, ShardRegistry, ReplNetwork...)"], ["mt.pool({interval: 10})", "sample again 10 seconds later for connections created, checked out and waited on per second per host"]], "o": [["interval", "seconds to sample, default 0 (none); 10 recommended. Sampled, the cumulative created, slowWaits and the like become per-second rates; the pool settings are not read again"], ["all", "true: one more table, one row per pool and host"]], "c": [["header", "totals over all pools: inUse, available, created, refreshing; on 7.0+ also leased, wasNeverUsed, acquired (connection checkouts) and slowWaits; replicaSetMatchingStrategy (4.4+)"], ["pool settings (sharded clusters)", "a block under the header: MinSize, MaxSize, MaxConnecting, HostTimeoutMS, RefreshRequirementMS and RefreshTimeoutMS of ShardingTaskExecutorPool*, taskExecutorPoolSize (the number of pools, 0 = CPU cores, gone in 8.0), and from 8.0 MaxSizeForConfigServers / MinSizeForConfigServers (-1 = same as above); current values only"], ["host / set / state / pingMs", "target host; its replica set, the state the replica set monitor sees (PRIMARY / SECONDARY / unreachable) and ping in ms"], ["inUse", "connections in use"], ["available", "idle connections ready to use"], ["leased", "connections lent out for a long time, not counted in inUse (7.0+)"], ["created", "connections created since startup; fast growth means connections keep being dropped and reopened"], ["refreshing", "connections being checked"], ["wasNeverUsed", "connections closed without ever being used (7.0+)"], ["slowWaits", "connection checkouts that waited 100 ms or more, since startup (7.0+)"], ["created/s / refreshed/s / acquired/s / slowWaits/s / slowWait% / wasNeverUsed/s", "with interval: connections created, refreshed (6.0+), checked out (7.0+, totalCount of the checkout wait histogram), waited 100 ms or more (the same histogram from [100ms, 150ms) up), the slow share, and closed unused, per second; — for pools that appeared, went away or whose counters went down"], ["last lines", "common problems"]], "n": ["Runs connPoolStats; works on mongos and mongod. For connections coming in from clients, use mt.conns()", "Hosts come from two places: hosts with connections in a pool, and hosts the replica set monitor (replicaSets) knows; so unreachable hosts are listed too", "A note is printed at the end when the replica set monitor cannot reach a host, when a replica set has no primary, or when checkouts waited 100 ms or more", "interval: the two samples are matched per host; pools that appeared, went away or whose counters went down (rebuilt, restarted) show —, on a best-effort basis; the header rates add up the hosts that could be worked out. slowWait% takes both numbers from the same histogram and shows — without checkouts. Only rates, no judgement on churn: created/s and inUse measure different things", "Pool sizes from mongos to the shards are set by ShardingTaskExecutorPoolMinSize / MaxSize / MaxConnecting; see them with mt.vars('ShardingTaskExecutorPool')", "The pool settings apply per pool and per host, not to the whole process, so no usage is computed; a MaxSize of -1 means no limit was set, not unlimited capacity; nor are they the application driver's maxPoolSize. Shown only in sharded clusters (mongos, or a mongod whose clusterRole is shardsvr / configsvr), with getCmdLineOpts on mongod to tell, and one getParameter in sharded clusters, all L1; defaults are not shown, as they differ by version and a custom build may differ too"], "s": ["conns", "shards", "vars"]}}, "users": {"mysql": "SELECT * FROM mysql.user", "zh": {"t": "用户和自定义角色", "u": [["mt.users()", "所有库的用户和自定义角色"], ["mt.users('shop')", "只看在 shop 库里建的用户和角色，也可以传 db 对象"]], "o": [], "c": [["表头", "authorization（认证是否打开，看不到启动参数时不显示）、currentUser（当前登录的用户）、用户数、自定义角色数"], ["用户：user / db", "用户名、建在哪个库（登录时的 authSource）"], ["roles", "角色；和用户在同一个库的只写名字，其他库的写成 角色@库"], ["mechanisms", "能用哪些方式登录（4.0 起）"], ["自定义角色：role / db", "角色名、建在哪个库"], ["inherits", "继承的角色"], ["privileges", "自己定义的权限：资源（库.集合，* 表示全部；cluster；anyResource）和操作，操作多于 5 个时只列前 5 个"], ["users", "有几个用户直接被授予了这个角色；0 表示没人用"], ["最后几行", "常见的问题"]], "n": ["执行的是 usersInfo（forAllDBs，4.0 起；之前读 admin.system.users，不取密码）、读 admin.system.roles（读不了时逐个库 rolesInfo）、getCmdLineOpts、connectionStatus", "要有 viewUser、viewRole 权限（userAdminAnyDatabase 或 root 都有）；没有时打印一行说明", "这些情况会在最后提示：没开认证；有能给自己授予任何权限的用户（root、__system、userAdminAnyDatabase，以及 admin 库上的 userAdmin、dbOwner）；只能用 SCRAM-SHA-1 登录的用户；没有任何角色的用户", "IP 白名单（authenticationRestrictions）要按用户名单独查，这里不列：db.getUser('名字', {showAuthenticationRestrictions: true})", "经 mongos 时看的是整个分片集群的用户（存在配置服务器上）；直接连分片看到的是分片自己的用户"], "s": ["host", "check"]}, "en": {"t": "users and custom roles", "u": [["mt.users()", "users and custom roles in every database"], ["mt.users('shop')", "only users and roles created in shop; a db object works too"]], "o": [], "c": [["header", "authorization (whether authentication is on; hidden when startup options cannot be read), currentUser (who is logged in), number of users and custom roles"], ["users: user / db", "user name and the database it was created in (its authSource)"], ["roles", "roles; just the name for roles in the user's own database, role@db for others"], ["mechanisms", "login mechanisms it can use (4.0+)"], ["custom roles: role / db", "role name and the database it was created in"], ["inherits", "roles it inherits"], ["privileges", "its own privileges: resource (db.collection, * for all; cluster; anyResource) and actions, only the first 5 when there are more"], ["users", "how many users have this role directly; 0 means nobody uses it"], ["last lines", "common problems"]], "n": ["Runs usersInfo (forAllDBs, 4.0+; before that reads admin.system.users without credentials), reads admin.system.roles (or rolesInfo per database when it cannot), getCmdLineOpts and connectionStatus", "Needs viewUser and viewRole (userAdminAnyDatabase and root have them); without them it prints one line", "A note is printed at the end when authentication is off, for users that can grant themselves any privilege (root, __system, userAdminAnyDatabase, and userAdmin or dbOwner on admin), users that can only log in with SCRAM-SHA-1, and users with no roles", "IP restrictions (authenticationRestrictions) can only be read per user, so they are not listed: db.getUser('name', {showAuthenticationRestrictions: true})", "Through a mongos these are the cluster's users (kept on the config servers); connected to a shard directly you see that shard's own users"], "s": ["host", "check"]}}, "oplog": {"mysql": "SHOW BINARY LOGS", "zh": {"t": "oplog 窗口", "u": [["mt.oplog()", "oplog 能覆盖多长时间"]], "o": [], "c": [["maxLogical / usedLogical", "上限、已用（逻辑大小，即 --oplogSize）"], ["fill", "已用占上限的比例"], ["disk", "磁盘上占的空间"], ["firstEvent / lastEvent", "最早、最晚一条的时间"], ["window", "两者之差"], ["estWindow", "没写满、运行满 1 小时时，按平均写入量估算写满后能覆盖多久（写入量变了就不准）"], ["now", "当前时间"], ["── oplog 截断 ──", "影响截断的状态和参数，总是列出；每样单独读，读不到只在那一行写原因"], ["commitPoint", "majority 提交点（rs.status() 的 lastCommittedOpTime）和它落后最新一条多久"], ["stableCheckpoint", "稳定 checkpoint（4.0 lastStableCheckpointTimestamp，4.2 起 lastStableRecoveryTimestamp）和它落后最新一条多久"], ["majorityReadConcern", "majority 读关注开没开（serverStatus().storageEngine.supportsCommittedReads）"], ["minRetentionHours", "4.4 起设了 oplogMinRetentionHours 才有（当前值，replSetResizeOplog 改的也算）"], ["truncations", "启动以来截断了几次、共花多久（serverStatus().oplogTruncation）；这一段没有时写明"], ["fs", "local 所在文件系统的已用 / 总量，oplog 占磁盘多少"], ["startup.oplogSizeMB", "启动时配的大小；和现在的上限不同说明用 replSetResizeOplog 改过"], ["params.*", "官方的截断参数里改过默认值的"], ["otherParams.*", "名字带 oplog、不在官方 3.6～8.0 参数名单里的参数（多半是定制版本加的）；官方版本上没有"]], "n": ["oplog 写满以后，window 就是能覆盖的时间：从节点最后同步到的位置不在同步源的 oplog 里（停机或落后超过它）就要全量重新同步；没写满时 window 只是最早一条到现在，还会变长，看 estWindow", "fill 超过 110% 时说是什么挡住了截断：提交点或稳定 checkpoint 落后超过窗口的一半（4.0 起不删它们之后的条目）、4.4 起的 oplogMinRetentionHours，都不成立时写明，并按 otherParams、oplogTruncation 有没有给出线索。WiredTiger 按截断点整段删，正常也会略超上限；截断要等写满下一个截断点才触发，大量写入后没有新写入时也会暂时超出", "没超出上限、提交点或稳定 checkpoint 落后 1 小时以上时（4.0 起），提示 oplog 会超出上限", "只能在副本集成员上执行"], "s": ["repl", "rsconf", "elections"]}, "en": {"t": "oplog window", "u": [["mt.oplog()", "how much time the oplog covers"]], "o": [], "c": [["maxLogical / usedLogical", "limit, used (logical size, i.e. --oplogSize)"], ["fill", "how much of the limit is used"], ["disk", "disk space it takes"], ["firstEvent / lastEvent", "times of the oldest and newest entries"], ["window", "the difference"], ["estWindow", "when not full and at least an hour old, how much a full oplog would cover at the average write rate so far (breaks when the rate changes)"], ["now", "current time"], ["── oplog truncation ──", "the state and parameters that affect truncation, always listed; each is read on its own, and one that cannot be read says why on its line"], ["commitPoint", "the majority commit point (lastCommittedOpTime in rs.status()) and how far it is behind the newest entry"], ["stableCheckpoint", "the stable checkpoint (lastStableCheckpointTimestamp on 4.0, lastStableRecoveryTimestamp from 4.2) and how far it is behind the newest entry"], ["majorityReadConcern", "whether majority read concern is on (serverStatus().storageEngine.supportsCommittedReads)"], ["minRetentionHours", "from 4.4, only when oplogMinRetentionHours is set (the current value, including one set with replSetResizeOplog)"], ["truncations", "how many times the oplog was truncated since startup and how long it took (serverStatus().oplogTruncation); says so when the section is missing"], ["fs", "used / total of the file system that holds local, and how much of it the oplog takes"], ["startup.oplogSizeMB", "the size set at startup; different from the current limit when changed with replSetResizeOplog"], ["params.*", "official truncation parameters changed from their defaults"], ["otherParams.*", "parameters with oplog in the name that are not in the official 3.6 to 8.0 list (most likely added by a custom build); none on official builds"]], "n": ["Once the oplog is full, window is how much time it covers: a secondary whose last synced position is no longer in its sync source's oplog (down or behind longer than that) needs a full resync; before it is full, window only runs from the oldest entry to now and keeps growing, so look at estWindow", "With fill over 110%, says what holds back truncation: the commit point or the stable checkpoint more than half the window behind (from 4.0 the entries after them are kept), or oplogMinRetentionHours (4.4+); when none applies it says so, with what otherParams and oplogTruncation suggest. WiredTiger truncates a whole truncation point at a time, so a little over the limit is normal; truncation also waits until the next truncation point is written, so after a burst of writes and nothing since, the oplog stays over for a while", "Not over the limit but the commit point or the stable checkpoint an hour or more behind (4.0+): says the oplog will grow past its limit", "Only works on a replica set member"], "s": ["repl", "rsconf", "elections"]}}, "status": {"mysql": "SHOW GLOBAL STATUS", "zh": {"t": "关键指标", "u": [["mt.status()", "间隔 1 秒采样两次，ops/s 是每秒的量"], ["mt.status({interval: 5})", "间隔 5 秒"], ["mt.status({interval: 0})", "只取一次，显示 opcounters 累计值"]], "o": [["interval", "采样间隔秒数，默认 1；0 = 只取一次"]], "c": [["host / version / role / uptime", "主机、版本、角色、运行时长"], ["ops/s.*", "每秒 insert / query / update / delete / getmore / command"], ["connections.* / activeClients.*", "连接数、正在读写的客户端"], ["queue.*", "排队等锁的读写，持续不为 0 说明有压力"], ["network/s.* / mem.*", "每秒流量、内存"], ["cache.*", "WiredTiger 缓存已用、上限、脏数据"], ["sharding.*", "分片集群里：多久没和配置服务器通信（configLag）、路由表的 StaleConfig / 刷新 / 刷新失败 / 等刷新的毫秒数（每秒）、正在刷新的个数、各种读写里发到全部分片的次数（allShards）"]], "n": ["从 serverStatus 里挑出常看的指标", "两次采样之间连到了别的节点或者 mongod 重启过时，计数器不能相减，改用第二次的累计值并在开头写明", "sharding.configLag 是配置服务器的时间和本机时间比，时钟差也算在里面；路由表刷新失败的累计值在 8.0 正常启动后就不是 0，看每秒的量；allShards 在 mongos 上 4.0 起才有"], "s": ["cache", "top", "conns", "engine", "check"]}, "en": {"t": "key metrics", "u": [["mt.status()", "two samples 1 second apart; ops/s per second"], ["mt.status({interval: 5})", "5 seconds apart"], ["mt.status({interval: 0})", "one sample, opcounters totals"]], "o": [["interval", "seconds between samples, 1 by default; 0 = one sample"]], "c": [["host / version / role / uptime", "host, version, role, uptime"], ["ops/s.*", "insert / query / update / delete / getmore / command per second"], ["connections.* / activeClients.*", "connections, clients reading / writing now"], ["queue.*", "reads / writes waiting for a lock; staying above 0 means pressure"], ["network/s.* / mem.*", "traffic per second, memory"], ["cache.*", "WiredTiger cache used, maximum, dirty"], ["sharding.*", "in a sharded cluster: how long since it heard from the config servers (configLag), routing table StaleConfig errors / refreshes / failed refreshes / milliseconds waiting for refreshes (per second), refreshes in progress, and how many of each kind of read or write went to all shards (allShards)"]], "n": ["The serverStatus metrics people look at most", "When the two samples came from different nodes or mongod restarted in between, the counters cannot be subtracted, so the cumulative values from the second sample are shown, with the reason at the top", "sharding.configLag compares the config servers' time with the local clock, so clock differences are included; the failed refresh total is not 0 right after a normal 8.0 startup, so look at the rates; allShards is there on a mongos from 4.0"], "s": ["cache", "top", "conns", "engine", "check"]}}, "cache": {"mysql": "sys.innodb_buffer_stats_by_table", "zh": {"t": "谁占着 WiredTiger 缓存", "u": [["mt.cache()", "所有库"], ["mt.cache('shop')", "只看一个库"]], "o": [["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "used 已用、max 上限、dirty 脏数据"], ["ns", "库.集合"], ["cached", "数据加索引在缓存里占了多少"], ["dataCached / indexCached", "其中数据、索引各占多少"], ["share", "占已用缓存的比例"]], "n": ["缓存里是解压后的数据，可能比磁盘文件还大", "每个集合一次 $collStats，集合很多时慢", "只能连 mongod", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）；打开的文件和连接到了上限（maxOpenFiles）的 80% 也会停，这一条不能关：$collStats 会让 WiredTiger 打开平时关着的集合和索引文件，集合多时可能超过上限；多久看一次按离 80% 还剩多少定，MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过）；拿不到上限或打开文件数时（不是 Linux、连的是 mongos）表下写明这层保护不可用", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到"], "s": ["status", "colls", "engine", "mem"]}, "en": {"t": "what is in the WiredTiger cache", "u": [["mt.cache()", "every database"], ["mt.cache('shop')", "one database"]], "o": [["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "used, max, dirty"], ["ns", "database.collection"], ["cached", "data plus indexes in the cache"], ["dataCached / indexCached", "of which data / indexes"], ["share", "share of the cache in use"]], "n": ["The cache holds uncompressed data, so it can exceed the file size", "One $collStats per collection; slow with thousands of collections", "Must run on a mongod", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing); it also stops when open files plus connections reach 80% of the limit (maxOpenFiles), which cannot be turned off: $collStats makes WiredTiger open collection and index files that are normally closed, and with many collections that can exceed the limit; how often it looks depends on the room left below 80%, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can); when the limit or the open file count is not available (not Linux, a mongos) a note says the guard is off", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table"], "s": ["status", "colls", "engine", "mem"]}}, "ttl": {"mysql": "information_schema.EVENTS", "zh": {"t": "TTL 索引", "u": [["mt.ttl()", "所有库：各 TTL 索引和过期时间，加上 TTL 线程的状态和计数"], ["mt.ttl('shop')", "只看一个库"], ["mt.ttl({detail: true})", "再逐个 TTL 索引取最早的一条，算出超期了多久（overdueSecs）"], ["mt.ttl({interval: 60})", "再隔 60 秒取一次 metrics.ttl，算整个实例每秒删了多少"]], "o": [["detail", "true：逐个 TTL 索引先 explain、计划是有界的索引扫描才取最早的一条；multikey、hidden、计划不是有界索引扫描的不取"], ["interval", "采样间隔（秒），默认 0；只多取一次 serverStatus().metrics.ttl，不重复遍历索引。建议不小于 ttlMonitorSleepSecs（默认 60）"], ["maxColls", "最多查几个集合，默认 1000（mt.config() 可改），0 = 不限"], ["budgetMs", "最多花多少毫秒，默认 30000，0 = 不限"], ["ignorePressure", "true：服务器压力大时也照样执行，只跳过压力保护，其他限制照旧（见“开销”一段）"]], "c": [["表头", "ttlMonitorEnabled、ttlMonitorSleepSecs、passes、deletedDocuments"], ["deleted/s / passes+ / subPasses+", "interval 时：整个实例每秒删了多少（deletedDocuments 之差），采样期间跑了几轮（8.0 起还有 subPasses）"], ["ns / index / field", "库.集合、TTL 索引名（或 (timeseries) / (clustered)）、日期字段"], ["expireAfterSeconds / expire", "过期时间"], ["oldest / overdueSecs", "detail 时：最早的一条的时间、超期了多久（秒）"], ["options", "partial、hidden"]], "n": ["默认不取各 TTL 索引最早的一条（以前默认取）：TTL 索引多时，逐个 explain 和查询的开销会累积；要看超期用 detail: true", "detail：multikey 的 TTL 索引不能按索引顺序排序，要读完整个日期范围（实测），不取；hidden 的不能 hint，不取；partial 的把 partialFilterExpression 用 $and 合进条件再取；时间序列、聚簇集合不取。没取的在最后列出原因", "overdueSecs 正常是 0 或 60 秒左右；明显更大说明删不过来或 TTL 线程没在跑", "从节点不自己删，跟着主节点复制", "查到 maxColls 个集合或 budgetMs 毫秒（从开始列集合算起）就停，表下注明只查了 N/M 个（列集合时就用完了，写成 N/M+）；打开的文件和连接到了上限（maxOpenFiles）的 80% 也会停，这一条不能关：$collStats 会让 WiredTiger 打开平时关着的集合和索引文件，集合多时可能超过上限；多久看一次按离 80% 还剩多少定，MongoTab 自己不会把它推过 80%（别的连接、别的操作同时打开文件时仍可能越过）；拿不到上限或打开文件数时（不是 Linux、连的是 mongos）表下写明这层保护不可用", "某个集合超时（maxTimeMS，默认 10 秒）或出错时，表下注明有几个没查到", "interval：deleted/s 是整个实例的删除速率，不能据此判断是哪个集合在删、哪个集合积压；增量是 0 就写 0，并说明这段时间没观察到删除，不代表没有积压或 TTL 线程卡住；不看 passes 有没有变来决定算不算。interval 比 ttlMonitorSleepSecs 短时另有说明", "开销：列 TTL 索引要逐个集合看（L3，受压力保护、maxColls、budgetMs 限制）；interval 只多一次 serverStatus"], "s": ["idx"]}, "en": {"t": "TTL indexes", "u": [["mt.ttl()", "all databases: TTL indexes and their expiry, plus the TTL thread's state and counters"], ["mt.ttl('shop')", "one database"], ["mt.ttl({detail: true})", "also read the oldest document of each TTL index and how overdue it is (overdueSecs)"], ["mt.ttl({interval: 60})", "read metrics.ttl again 60 seconds later for the instance's deletes per second"]], "o": [["detail", "true: each TTL index is explained first and its oldest document read only when the plan is a bounded index scan; multikey, hidden and other plans are skipped"], ["interval", "seconds to sample, default 0; reads serverStatus().metrics.ttl once more, without walking the indexes again. At least ttlMonitorSleepSecs (60 by default) is best"], ["maxColls", "most collections to look at, 1000 by default (change it with mt.config()); 0 = all"], ["budgetMs", "most milliseconds to spend, 30000 by default; 0 = no limit"], ["ignorePressure", "true: run it even when the server is under pressure; skips only the pressure guard, the other limits still apply (see the Cost part)"]], "c": [["header", "ttlMonitorEnabled, ttlMonitorSleepSecs, passes, deletedDocuments"], ["deleted/s / passes+ / subPasses+", "with interval: deletes per second for the whole instance (from deletedDocuments), passes during the window (and subPasses from 8.0)"], ["ns / index / field", "database.collection, TTL index (or (timeseries) / (clustered)), date field"], ["expireAfterSeconds / expire", "expiry"], ["oldest / overdueSecs", "with detail: when the oldest document is from, and how many seconds overdue"], ["options", "partial, hidden"]], "n": ["By default the oldest document of each TTL index is not read (it used to be): with many TTL indexes the explains and reads add up; use detail: true for overdueSecs", "detail: a multikey TTL index cannot return its sort order from the index and would read the whole date range (measured), so it is skipped; a hidden one cannot be hinted and is skipped; a partial one gets its partialFilterExpression merged with $and; time series and clustered collections are not read. Skipped ones are listed at the end with the reason", "overdueSecs is normally 0 or about 60; much more means deletes cannot keep up or the TTL thread is off", "Secondaries do not delete on their own; deletes replicate", "Stops after maxColls collections or budgetMs milliseconds (counted from when listing starts) and says so under the table (only N/M looked at; N/M+ when it ran out while listing); it also stops when open files plus connections reach 80% of the limit (maxOpenFiles), which cannot be turned off: $collStats makes WiredTiger open collection and index files that are normally closed, and with many collections that can exceed the limit; how often it looks depends on the room left below 80%, so MongoTab itself does not push it past 80% (other connections and operations opening files at the same time still can); when the limit or the open file count is not available (not Linux, a mongos) a note says the guard is off", "Collections that time out (maxTimeMS, 10 seconds by default) or fail are counted in a note under the table", "interval: deleted/s is for the whole instance and does not say which collection is being cleaned or is behind; a delta of 0 shows as 0 with a note that no deletes were seen in the window, which does not mean there is no backlog or that the TTL thread is stuck; passes are not used to decide whether to work it out. A note when interval is shorter than ttlMonitorSleepSecs", "Cost: listing TTL indexes walks the collections (L3, with the pressure guard, maxColls and budgetMs); interval adds one serverStatus"], "s": ["idx"]}}, "log": {"mysql": "performance_schema.error_log", "zh": {"t": "最近的日志", "u": [["mt.log()", "最近 20 行"], ["mt.log(100)", "最近 100 行"], ["mt.log('Slow query')", "包含这段文字的（不分大小写）"], ["mt.log(/COLLSCAN|IXSCAN/)", "正则"], ["mt.log({sev: 'W'})", "只看警告、错误、致命"], ["mt.log({startup: true})", "启动警告"]], "o": [["n", "显示最后几行，默认 20"], ["grep", "文字或正则；第一个参数是字符串或正则时就是 grep"], ["sev", "'F' / 'E' / 'W' / 'I' / 'D'：这个级别及更严重的"], ["startup", "true：看启动警告"]], "c": [["#", "行号，mt.explainLog(n) / mt.logQuery(n) 用它"], ["time / sev / comp / ctx", "时间、级别、组件、线程"], ["id / attr", "4.4 起才有：消息编号、详细内容"], ["msg", "消息"]], "n": ["执行的是 getLog，只保留内存里最近 1024 行", "4.2 及之前每行最多 512 个字符", "attr 在表格里会截断，用 {vertical: true} 看全"], "s": ["slow", "explainLog"]}, "en": {"t": "recent log lines", "u": [["mt.log()", "last 20 lines"], ["mt.log(100)", "last 100 lines"], ["mt.log('Slow query')", "lines containing this text (case-insensitive)"], ["mt.log(/COLLSCAN|IXSCAN/)", "a regex"], ["mt.log({sev: 'W'})", "warnings, errors and fatal only"], ["mt.log({startup: true})", "startup warnings"]], "o": [["n", "how many of the last lines, 20 by default"], ["grep", "text or regex; a string or regex first argument is grep"], ["sev", "'F' / 'E' / 'W' / 'I' / 'D': this level and more severe"], ["startup", "true: startup warnings"]], "c": [["#", "row number, used by mt.explainLog(n) / mt.logQuery(n)"], ["time / sev / comp / ctx", "time, severity, component, thread"], ["id / attr", "4.4+ only: message ID, details"], ["msg", "message"]], "n": ["Runs getLog, which keeps only the last 1024 lines in memory", "On 4.2 and earlier each line holds at most 512 characters", "attr is cut in tables; use {vertical: true} to see it all"], "s": ["slow", "explainLog"]}}};

  var CMDS = [
    ['mt.ps({secs, ns, all, sort})', 'SHOW PROCESSLIST', 'ps'],
    ['mt.cursors({secs, ns})', "SHOW PROCESSLIST WHERE Command = 'Sleep'", 'cursors'],
    ['mt.slow({ms, ns, sort})', 'mysql.slow_log', 'slow'],
    ['mt.top({interval, ns})', 'sys.schema_table_statistics', 'top'],
    ["mt.latency('db', {interval})", 'sys.statement_analysis', 'latency'],
    ['mt.locks({all})', 'sys.innodb_lock_waits', 'locks'],
    ['mt.waits({interval, all})', 'performance_schema.events_waits_summary_global_by_event_name', 'waits'],
    ["mt.conflicts('ns', {quick})", "SHOW STATUS LIKE 'Innodb_row_lock%'", 'conflicts'],
    ["mt.hot('ns', {history})", 'performance_schema.data_lock_waits', 'hot'],
    ['mt.txns({secs, sort})', 'INFORMATION_SCHEMA.INNODB_TRX', 'txns'],
    ['mt.repl({interval})', 'SHOW SLAVE STATUS', 'repl'],
    ['mt.rsconf({failures, remove})', 'SHOW SLAVE HOSTS', 'rsconf'],
    ['mt.elections({history})', 'MHA / orchestrator failover history', 'elections'],
    ['mt.concern()', "SHOW VARIABLES LIKE 'rpl_semi_sync%' / transaction_isolation", 'concern'],
    ['mt.flow({interval})', 'Group Replication flow control', 'flow'],
    ['mt.initialSync({interval})', 'CLONE plugin progress (clone_status)', 'initialSync'],
    ["mt.shards('db')", 'sh.status()', 'shards'],
    ["mt.balancer('ns', {hours, n})", 'sh.status() migration results', 'balancer'],
    ["mt.vars('pattern', {group})", 'SHOW VARIABLES', 'vars'],
    ['mt.engine({interval})', 'SHOW ENGINE INNODB STATUS', 'engine'],
    ['mt.qstats({interval})', "SHOW STATUS LIKE 'Handler%'", 'qstats'],
    ['mt.cmdstats({groupBy})', "SHOW STATUS LIKE 'Com_%'", 'cmdstats'],
    ["mt.digest('ns', {minutes, sort})", 'pt-query-digest / sys.statement_analysis', 'digest'],
    ["mt.bigops('ns', {history})", 'sys.statement_analysis (rows_sent)', 'bigops'],
    ["mt.profile('db')", "SHOW VARIABLES LIKE 'slow_query%'", 'profile'],
    ['mt.dbs()', 'SHOW DATABASES', 'dbs'],
    ["mt.colls('db')", 'SHOW TABLE STATUS', 'colls'],
    ["mt.frag('db')", 'TABLES.DATA_FREE', 'frag'],
    ["mt.desc('coll')", 'DESC t', 'desc'],
    ["mt.bigdocs('coll', {minKB})", 'AVG_ROW_LENGTH / blob sizes', 'bigdocs'],
    ["mt.idx('coll')", 'SHOW INDEX FROM t', 'idx'],
    ["mt.planCache('coll')", 'performance_schema digests', 'planCache'],
    ['mt.explain(cursor)', 'EXPLAIN [ANALYZE]', 'explain'],
    ['mt.explainLog(n | line)', 'EXPLAIN on a slow log query', 'explainLog'],
    ['mt.logQuery(n | line)', 'slow log → SQL', 'logQuery'],
    ['mt.builds()', 'ALTER TABLE progress', 'builds'],
    ["mt.unusedIdx('db')", 'sys.schema_unused_indexes', 'unusedIdx'],
    ["mt.dupIdx('db')", 'sys.schema_redundant_indexes', 'dupIdx'],
    ['mt.conns({groupBy, all})', 'PROCESSLIST GROUP BY host / program_name', 'conns'],
    ["mt.users('db')", 'SELECT * FROM mysql.user', 'users'],
    ['mt.pool({interval, all})', 'ProxySQL stats_mysql_connection_pool', 'pool'],
    ['mt.oplog()', 'SHOW BINARY LOGS', 'oplog'],
    ['mt.status({interval})', 'SHOW GLOBAL STATUS', 'status'],
    ['mt.host({all})', 'SHOW VARIABLES LIKE \'version%\'', 'host'],
    ['mt.mem()', 'sys.memory_global_by_current_bytes', 'mem'],
    ['mt.check({quick, issues})', 'mysqltuner / pt-summary', 'check'],
    ["mt.cache('db')", 'sys.innodb_buffer_stats_by_table', 'cache'],
    ["mt.ttl('db', {detail})", 'information_schema.EVENTS', 'ttl'],
    ['mt.log({n, grep, sev})', 'performance_schema.error_log', 'log']
  ];
  // ─── 开销等级（静态的，按命令实际执行的东西定，不看实例当时的状态）：
  // L0 纯客户端处理；L1 实例级的轻量状态命令；L2 有界的诊断读取（$currentOp、profiler、内存日志、少量元数据和文档）；
  // L3 开销较高、有上限（逐个集合遍历、oplog 历史、文档抽样）；L4 可能大范围扫描（执行查询本身、不设范围的历史）。
  // 不只看用不用读票据：$currentOp、serverStatus 在大实例上也要 CPU 和序列化。
  // 每项：[等级, 中文说明, 英文说明, 加了选项时的等级 [[选项, 等级, 中文, 英文], ...]]
  var COST = {
    check: ['L3', 'serverStatus、rs.status、$currentOp，再逐个集合看索引、TTL、可回收空间（受 maxColls、budgetMs 限制）；mongos 上是 L2：serverStatus、connPoolStats、$currentOp（localOps），配置服务器上的 listShards、config.mongos、balancerStatus',
      'serverStatus, rs.status, $currentOp, then indexes, TTL and reusable space collection by collection (limited by maxColls and budgetMs); L2 on a mongos: serverStatus, connPoolStats, $currentOp (localOps), and listShards, config.mongos and balancerStatus on the config servers',
      [['{quick: true}', 'L2', '不逐个集合看', 'no per-collection checks']]],
    status: ['L1', 'serverStatus 两次', 'serverStatus twice'],
    engine: ['L1', 'serverStatus 两次，getCmdLineOpts、getParameter', 'serverStatus twice, getCmdLineOpts, getParameter'],
    host: ['L1', 'hostInfo、buildInfo、getCmdLineOpts', 'hostInfo, buildInfo, getCmdLineOpts'],
    mem: ['L1', 'serverStatus', 'serverStatus'],
    vars: ['L1', "getParameter；{group: 'timeouts'} 时再读 rs.conf、getDefaultRWConcern、getClusterParameter、getCmdLineOpts，其他分组按需读 rs.conf、getCmdLineOpts", "getParameter; with {group: 'timeouts'} also rs.conf, getDefaultRWConcern, getClusterParameter, getCmdLineOpts; the other groups rs.conf and getCmdLineOpts as needed"],
    ps: ['L2', '$currentOp', '$currentOp'],
    cursors: ['L2', 'serverStatus 两次、$currentOp（空闲游标）', 'serverStatus twice, $currentOp (idle cursors)'],
    conns: ['L2', '$currentOp（包括空闲连接；当前连接数到了 enumLimit 或压力大时不执行）、serverStatus、getCmdLineOpts，需要时 hostInfo、getParameter', '$currentOp (idle connections included; skipped at enumLimit current connections or under pressure), serverStatus, getCmdLineOpts, and hostInfo, getParameter when needed',
      [['{all: true}', 'L3', '连接再多也枚举（压力大时照样不执行）', 'enumerates however many connections there are (still not under pressure)']]],
    pool: ['L1', 'connPoolStats；mongod 上用 getCmdLineOpts 看是不是分片集群，分片集群里再读 getParameter', 'connPoolStats; getCmdLineOpts on mongod to tell whether it is in a sharded cluster, and getParameter in sharded clusters'],
    users: ['L2', 'usersInfo（所有库）、rolesInfo', 'usersInfo (all databases), rolesInfo'],
    locks: ['L2', 'lockInfo、$currentOp', 'lockInfo, $currentOp'],
    waits: ['L2', 'serverStatus 两次、$currentOp', 'serverStatus twice, $currentOp'],
    conflicts: ['L2', 'serverStatus 两次、$currentOp、profiler（有上限）或 getLog', 'serverStatus twice, $currentOp, the profiler (with limits) or getLog'],
    hot: ['L2', 'top 两次、$currentOp', 'top twice, $currentOp', [['{history: true}', 'L3', '再读最近 seconds 秒的 oplog（有条数上限）', 'also reads the last seconds of the oplog (with an entry limit)']]],
    txns: ['L2', 'serverStatus 两次、$currentOp、getParameter', 'serverStatus twice, $currentOp, getParameter'],
    top: ['L1', 'top 两次', 'top twice'],
    latency: ['L3', 'serverStatus 两次，逐个集合 $collStats latencyStats（受 maxColls、budgetMs 限制）', 'serverStatus twice, $collStats latencyStats collection by collection (limited by maxColls and budgetMs)',
      [['{quick: true}', 'L1', '只看整台', 'the server only']]],
    builds: ['L2', '$currentOp', '$currentOp'],
    slow: ['L2', '读 system.profile，读够 limit 条就停', 'reads system.profile, stopping at limit'],
    profile: ['L2', '每个库 profile: -1，system.profile 的 $collStats 和第一条 / 最后一条', 'profile: -1 per database, $collStats and the first / last entry of system.profile'],
    digest: ['L2', 'system.profile（有上限）或 getLog', 'system.profile (with limits) or getLog'],
    qstats: ['L1', 'serverStatus 两次', 'serverStatus twice'],
    cmdstats: ['L1', 'serverStatus 两次', 'serverStatus twice'],
    bigops: ['L2', 'system.profile（有上限）或 getLog', 'system.profile (with limits) or getLog', [['{history: true}', 'L3', '再对最近 seconds 秒的 oplog 做 aggregate，服务端算大小（有条数上限）', 'also aggregates the last seconds of the oplog, sizing entries on the server (with an entry limit)']]],
    log: ['L2', 'getLog（内存里最近的日志）', 'getLog (the recent log kept in memory)'],
    explain: ['L2', '只取计划（queryPlanner），不执行查询', 'the plan only (queryPlanner); the query is not run', [['{analyze: true}', 'L4', '真的执行一遍查询，可能全表扫描', 'runs the query, which may scan a whole collection']]],
    explainLog: ['L2', '只取计划（queryPlanner），不执行查询', 'the plan only (queryPlanner); the query is not run', [['{analyze: true}', 'L4', '真的执行一遍查询，可能全表扫描', 'runs the query, which may scan a whole collection']]],
    logQuery: ['L0', '只在 shell 里转换日志行，不访问数据库', 'converts the log line in the shell; no database access'],
    planCache: ['L2', '一个集合的 $planCacheStats', '$planCacheStats on one collection'],
    dbs: ['L2', 'listDatabases', 'listDatabases'],
    colls: ['L3', '一个库里逐个集合 $collStats storageStats', '$collStats storageStats for each collection of a database'],
    desc: ['L3', '$sample 抽样，读到 maxBytes 就停（服务端已经读了的撤销不了）', '$sample, stopping at maxBytes (what the server has already read cannot be undone)'],
    bigdocs: ['L3', '$sample 抽样，读到 maxBytes 就停（服务端已经读了的撤销不了）', '$sample, stopping at maxBytes (what the server has already read cannot be undone)'],
    frag: ['L3', '逐个集合的存储统计', 'storage stats collection by collection'],
    cache: ['L3', '逐个集合的存储统计', 'storage stats collection by collection'],
    idx: ['L2', '一个集合的索引、$indexStats、存储统计', 'indexes, $indexStats and storage stats of one collection'],
    unusedIdx: ['L3', '逐个集合 $indexStats', '$indexStats collection by collection'],
    dupIdx: ['L3', '逐个集合列出索引', 'indexes listed collection by collection'],
    ttl: ['L3', '逐个集合列出索引；detail 时再对每个 TTL 索引 explain，计划有界才按索引取最早的一条；interval 时再取一次 serverStatus',
      'indexes listed collection by collection; with detail, each TTL index explained and its oldest document read through it when the plan is bounded; serverStatus once more with interval'],
    repl: ['L2', 'rs.status、oplog 第一条 / 最后一条、serverStatus 两次', 'rs.status, the first / last oplog entry, serverStatus twice'],
    rsconf: ['L1', 'rs.conf、rs.status、getDefaultRWConcern', 'rs.conf, rs.status, getDefaultRWConcern'],
    elections: ['L2', 'rs.status、rs.conf、serverStatus、getLog', 'rs.status, rs.conf, serverStatus, getLog',
      [['{history: true}', 'L3', '再扫最近 hours 小时（默认 24）的 oplog，带 maxTimeMS', 'also scans the last hours (24 by default) of the oplog, with maxTimeMS'], ['{history: true, hours: 0}', 'L4', '扫整个 oplog', 'scans the whole oplog']]],
    concern: ['L2', 'getDefaultRWConcern、rs.conf、serverStatus、$currentOp', 'getDefaultRWConcern, rs.conf, serverStatus, $currentOp'],
    flow: ['L2', 'serverStatus 两次、getParameter、rs.status、$currentOp', 'serverStatus twice, getParameter, rs.status, $currentOp'],
    initialSync: ['L2', 'replSetGetStatus（initialSync: 1）、serverStatus、local.temp_oplog_buffer', 'replSetGetStatus (initialSync: 1), serverStatus, local.temp_oplog_buffer'],
    oplog: ['L2', 'oplog 的大小、第一条 / 最后一条；rs.status、serverStatus、getCmdLineOpts、getParameter、local 的 dbStats', 'the oplog size and its first / last entry; rs.status, serverStatus, getCmdLineOpts, getParameter, dbStats on local'],
    shards: ['L3', 'config 库的元数据，所有块按分片计数（块很多时要读一遍 config.chunks）', 'config metadata, with all chunks counted per shard (reads through config.chunks when there are many)',
      [["'db'", 'L2', '只看一个库：按索引只读这个库的块', "one database: only its chunks, through the index"]]],
    balancer: ['L2', 'balancerStatus，config 里最近的迁移和日志（按时间，有条数上限）、noBalance 的集合', 'balancerStatus, recent migrations and logs in config (by time, with a limit), noBalance collections']
  };
  // mt.cmds() 里的一格：L2，加了选项会变的写成 L2 (history L3)
  function costCell(k) {
    var c = COST[k];
    if (!c) return '';
    return c[0] + (c[3] ? ' (' + c[3].map(function (v) { return v[0].replace(/^\{|\}$/g, '').replace(/: true/g, '') + ' ' + v[1]; }).join(', ') + ')' : '');
  }
  // ─── 压力保护：实际执行的是 L3 / L4 的路径时，先用一次 serverStatus 看实例的压力，和 mt.check() 同样的五项
  // （缓存、脏数据、票据、锁队列、连接数）、同样的 CRIT 阈值（mt.config({checkThresholds}) 和 {thresholds} 能改）。
  // 有 CRIT 时能降级的降级、不能降级的不执行，开头写明要求的、实际执行的和原因；{ignorePressure: true} 只跳过这一层，
  // maxTimeMS、maxColls / budgetMs、打开文件数、maxEntries 等限制照旧（mt.desc()、mt.bigdocs() 原有的 force 是另一回事，也不绕过这一层）。拿不到的项（mongos 上没有缓存和票据，8.0 之前也没有锁队列）不拦，写明没算
  // ─── mt.check() 的领域：每一项只属于一个领域，顺序按“先看什么”排
  var CHECK_DOMAINS = [
    ['sharding', ['cfgsvr', 'cfgMembers', 'cfgCommit', 'shards', 'catalog', 'routers', 'balancer', 'migrations', 'cfgMeta', 'distLocks']],   // mongos 和配置服务器上有
    ['concurrency', ['fsync', 'tickets', 'queue', 'lockWait', 'longOps', 'builds']],
    ['connections', ['conns']],
    ['transactions', ['txns']],
    ['storage', ['cacheUsed', 'cacheDirty', 'disk']],
    ['replication', ['members', 'lag', 'oplog']],
    ['config', ['startup', 'fcv', 'ttlMon', 'profiler']],
    ['collections', ['ttlOverdue', 'dupIdx', 'unusedIdx', 'frag']]
  ];
  // 每一项有问题时下一步看的只读诊断命令：按键写死，不从 advice 的文字里解析；会改东西的操作不在这里（表里的 advice 照旧写着，带前提）
  var CHECK_NEXT = {
    fsync: ['mt.ps()', 'mt.locks()'], tickets: ['mt.ps()', 'mt.waits()'], queue: ['mt.locks()', 'mt.waits()'], lockWait: ['mt.locks()'],
    longOps: ['mt.ps()'], builds: ['mt.builds()'], conns: ['mt.conns()'], txns: ['mt.txns()'],
    cacheUsed: ['mt.engine()', 'mt.cache()'], cacheDirty: ['mt.engine()'], disk: ['mt.dbs()', 'mt.colls()'],
    members: ['mt.repl()', 'mt.rsconf()'], lag: ['mt.repl()', 'mt.flow()'], oplog: ['mt.oplog()'],
    startup: ['mt.log({startup: true})'], fcv: ['mt.host()'], ttlMon: ['mt.ttl()'], profiler: ['mt.profile()'],
    ttlOverdue: ['mt.ttl({detail: true})'], dupIdx: ['mt.dupIdx()'], unusedIdx: ['mt.unusedIdx()'], frag: ['mt.frag()'],
    cfgsvr: ['mt.pool()', 'mt.log()'], shards: ['mt.pool()', 'mt.shards()'], catalog: ['mt.status()'], routers: [], balancer: ['mt.balancer()'],
    cfgMembers: [], cfgCommit: ['mt.repl()'], migrations: ['mt.balancer()'], cfgMeta: [], distLocks: []
  };
  // 分组显示：一张表（最左边 domain 列），下面是各领域的状态、下一步的只读诊断命令，以及结论
  function checkGrouped(sel, domOf, doms, notRun, cov, stOf, o, out, isIssue, strip) {
    var m = M(), ck = m.ck, sep = normLang(cfg.lang) === 'zh' ? '，' : ', ';
    var ORDER = ['CRIT', 'WARN', 'UNKNOWN', 'INFO', 'OK', 'SKIP'];
    var byDom = {};
    sel.forEach(function (x) { (byDom[domOf[x._k]] = byDom[domOf[x._k]] || []).push(x); });
    var doms2 = CHECK_DOMAINS.map(function (d) { return d[0]; }).filter(function (d) { return byDom[d] && (!doms || doms.indexOf(d) >= 0); });
    // 主表：按领域排，issues 时只留 WARN / CRIT / UNKNOWN；领域名只在每段第一行写
    var tbl = [], last = null;
    doms2.forEach(function (d) {
      byDom[d].forEach(function (x) {
        if (o.issues && !isIssue(x)) return;
        tbl.push(Object.assign({ domain: d === last ? '' : ck.dom[d] }, strip(x)));
        last = d;
      });
    });
    if (tbl.length) { renderRows(tbl, Object.assign({}, o, { table: o.vertical !== true }), out, false, tbl.length); out.pop(); } else out.push(ck.noShown);   // 多了 domain 列，默认也横着排
    // 各领域：状态取最坏的（CRIT > WARN > UNKNOWN > INFO > OK > SKIP）；UNKNOWN、SKIP 另外写数量和原因，WARN 盖不住 UNKNOWN；
    // 集合领域另写遍历的覆盖情况（检查项的个数和查了几个集合是两回事）
    var short = function (v) { v = String(v || ''); return v.length > 40 ? v.slice(0, 39) + '…' : v; };
    var dRows = [], incomplete = 0, unknown = 0;
    doms2.forEach(function (d) {
      var xs = byDom[d], c = {};
      xs.forEach(function (x) { c[x.status] = (c[x.status] || 0) + 1; });
      var st = ORDER.filter(function (s0) { return c[s0]; })[0], det = [];
      var unk = xs.filter(function (x) { return x.status === 'UNKNOWN'; });
      if (unk.length) det.push('UNKNOWN ' + unk.length + ck.colon + unk.map(function (x) { return x.check + ck.paren(short(x.value)); }).join(sep));
      var skips = xs.filter(function (x) { return x.status === 'SKIP'; }), why = [];
      skips.forEach(function (x) { var w = short(x.value); if (why.indexOf(w) < 0) why.push(w); });
      if (skips.length) det.push('SKIP ' + skips.length + ck.colon + why.join(sep));
      if (d === 'collections') det.push(cov ? ck.covered(cov[0], cov[1]) : ck.covNone);
      unknown += unk.length;
      incomplete += unk.length + skips.filter(function (x) { return notRun[x._k]; }).length;
      dRows.push({ domain: ck.dom[d], status: st, checks: ORDER.filter(function (s0) { return c[s0]; }).map(function (s0) { return s0 + ' ' + c[s0]; }).join(sep), detail: det.join(ck.semi) });
    });
    if (dRows.length) {
      out.push('', paint(o, CYAN, ck.domHead));
      renderRows(dRows, Object.assign({}, o, { cols: null, exclude: null, vertical: false, table: true }), out, false, dRows.length);
      out.pop();
    }
    // 下一步：CRIT、WARN 的领域，先 CRIT；命令来自 CHECK_NEXT，去重，L1 / L2 在前；压力大时 L3 的注明等缓解后再执行。从不自动执行
    var pUse = PRESSURE_KEYS.filter(function (k) { return k in stOf && stOf[k] !== 'SKIP'; });   // 适用的几项全是 UNKNOWN 也算压力大（看不出）
    var press = PRESSURE_KEYS.some(function (k) { return stOf[k] === 'CRIT'; }) || pUse.length > 0 && pUse.every(function (k) { return stOf[k] === 'UNKNOWN'; });
    var lvl = function (c0) { var mm = /^mt\.(\w+)\(/.exec(c0), e = mm && COST[mm[1]]; return e ? e[0] : 'L2'; };
    var nexts = [];
    ['CRIT', 'WARN'].forEach(function (sev) {
      dRows.forEach(function (r, i) {
        if (r.status !== sev) return;
        var cmds = [];
        byDom[doms2[i]].forEach(function (x) {
          if (x.status !== 'CRIT' && x.status !== 'WARN') return;
          (CHECK_NEXT[x._k] || []).forEach(function (c0) { if (cmds.indexOf(c0) < 0) cmds.push(c0); });
        });
        var keep = cmds.slice();   // 同级保持原顺序（老 shell 的 sort 不保证稳定）
        cmds = keep.slice().sort(function (p, q) { return lvl(p) < lvl(q) ? -1 : lvl(p) > lvl(q) ? 1 : keep.indexOf(p) - keep.indexOf(q); });
        if (!cmds.length) return;   // 没有合适的只读命令（比如其他 mongos 没 ping 了：要到那台机器上看），advice 里写了
        nexts.push(ck.nextLine(nexts.length + 1, r.domain, sev, cmds.map(function (c0) { return c0 + (press && lvl(c0) === 'L3' ? ck.afterPressure : ''); }).join(sep)));
      });
    });
    if (nexts.length) { out.push('', paint(o, CYAN, ck.nextHead)); for (var i = 0; i < nexts.length; i++) out.push(nexts[i]); }
    // 结论：有没查的（UNKNOWN、没执行的 SKIP）时写明检查不完整，不说没有问题
    if (incomplete) out.push(ck.incomplete(incomplete, unknown));
    else if (!dRows.some(function (r) { return r.status === 'CRIT' || r.status === 'WARN'; })) out.push(ck.noIssue);
  }
  var PRESSURE_KEYS = ['cacheUsed', 'cacheDirty', 'tickets', 'queue', 'conns'];
  // 每个命令压力大时怎么做（mt.help 里的说明，键见 pgAct）
  var PG_ACT = { check: 'skip', latency: 'quick', hot: 'oplog', bigops: 'oplog', elections: 'scan', explain: 'plan', explainLog: 'plan',
    colls: 'stop', desc: 'stop', bigdocs: 'stop', frag: 'stop', cache: 'stop', unusedIdx: 'stop', dupIdx: 'stop', ttl: 'stop', shards: 'stopAll', conns: 'enum' };
  // 只看这个进程自己的命令：在 mongos 上放行时不用说“各分片没看”（mt.conns() 加 localOps 看的是这个 mongos 的客户端）
  var PG_LOCAL = { conns: true };
  // 哪些项在这里本来就没有（不适用），不算 UNKNOWN。实测（3.6～8.0.4）：
  // mongos 只有 connections，8.0 起还有 globalLock.currentQueue，没有 wiredTiger 和票据；mongod 是 WiredTiger 时五项都有。
  // mongos 拿不到版本时 queue 算 UNKNOWN；mongod 的引擎不是 wiredTiger / inMemory（比如 mmapv1）时没有缓存和票据
  function pressureNa(ss, pr) {
    var r = { keys: [], mongos: false, engine: null, queueVer: false };
    if (!isDoc(ss)) return r;
    if (/mongos/.test(String(ss.process || ''))) {
      r.mongos = true;
      r.keys = ['cacheUsed', 'cacheDirty', 'tickets'];
      if (!pr.queue && ss.version != null && !verAtLeast(ss.version, 8, 0)) { r.keys.push('queue'); r.queueVer = true; }
      return r;
    }
    var eng = isDoc(ss.storageEngine) ? ss.storageEngine.name : null;
    if (eng && !/^(wiredTiger|inMemory)$/.test(String(eng))) { r.engine = String(eng); r.keys = ['cacheUsed', 'cacheDirty', 'tickets']; }
    return r;
  }
  // 每一项的值（百分比，queue 是个数）和显示的文字；serverStatus 里没有的项不出现
  function pressureOf(ss) {
    var r = {}, wt = isDoc(ss.wiredTiger) ? ss.wiredTiger : {}, wc = isDoc(wt.cache) ? wt.cache : null;
    var max = wc ? toNum(wc['maximum bytes configured']) : 0;
    if (max > 0) {
      var used = toNum(wc['bytes currently in the cache']) || 0, dirty = toNum(wc['tracked dirty bytes in the cache']) || 0;
      r.cacheUsed = { v: used / max * 100, text: pctText(used, max) };
      r.cacheDirty = { v: dirty / max * 100, text: pctText(dirty, max) };
    }
    var ct = (ss.queues && isDoc(ss.queues.execution) ? ss.queues.execution : null) || wt.concurrentTransactions;   // 8.0 起在 queues.execution
    if (isDoc(ct) && isDoc(ct.read) && isDoc(ct.write) && toNum(ct.read.totalTickets) > 0 && toNum(ct.write.totalTickets) > 0) {
      var tr = toNum(ct.read.totalTickets), tw = toNum(ct.write.totalTickets), orr = toNum(ct.read.out) || 0, ow = toNum(ct.write.out) || 0;
      r.tickets = { v: Math.max(orr / tr, ow / tw) * 100, text: 'read ' + orr + '/' + tr + ', write ' + ow + '/' + tw };
    }
    var q = isDoc(ss.globalLock) ? ss.globalLock.currentQueue : null;
    if (isDoc(q)) {
      var qr = toNum(q.readers) || 0, qw = toNum(q.writers) || 0;
      r.queue = { v: qr + qw, text: 'readers ' + qr + ', writers ' + qw };
    }
    var c = isDoc(ss.connections) ? ss.connections : null;
    if (c && c.current != null) {
      var cur = toNum(c.current) || 0, all = cur + (toNum(c.available) || 0);
      if (all > 0) r.conns = { v: cur / all * 100, text: cur + ' / ' + all + ' (' + pctText(cur, all) + ')' };
    }
    return r;
  }
  // COST 里的一种：-1 是默认，否则是第几个会变的选项；文字是“{history: true} L3 再读…”
  function costText(k, i) {
    var c = COST[k], en = cfg.lang === 'en';
    if (i < 0) return c[0] + ' ' + (en ? c[2] : c[1]);
    var v = c[3][i];
    return v[0] + ' ' + v[1] + ' ' + (en ? v[3] : v[2]);
  }
  // k：命令（COST 的键）；req / exe：要求的、降级后执行的是 COST 里的哪一种，exe 为 null 是不执行；
  // degrade：降级时改选项的函数；ss：命令自己已经取到的 serverStatus（有就不再取）。
  // 返回 false 表示不执行（原因已经写进 out），否则照常（或降级后）往下执行
  function pressureGuard(o, out, k, req, exe, degrade, ss) {
    // 检查本身做不了（serverStatus 超时、网络错误、没有权限，或者五项一项都拿不到）：压力是 UNKNOWN，不说成 CRIT，
    // 但保护动作和 CRIT 一样（能降级的降级，不能降级的不执行）；{ignorePressure: true} 照样执行，其他限制照旧
    var g = M().pg, doc = ss, why = null;
    if (!doc) {
      try { doc = typeof o._pressure === 'function' ? o._pressure() : o._pressure || runCmd(admin(), { serverStatus: 1, repl: 0, metrics: 0, locks: 0 }); }
      catch (e) { why = g.noCheck(errText(e).slice(0, 80)); }
    }
    var th;
    try { th = thEffective(o.thresholds); } catch (e) { fail(String(e.message).replace(/^mongotab: /, '')); }
    var pr = doc ? pressureOf(doc) : {}, crit = PRESSURE_KEYS.filter(function (x) { return pr[x] && pr[x].v >= th[x][1]; });
    // 不适用的项（mongos、不是 WiredTiger 的引擎上本来就没有）不算 UNKNOWN；本应有却拿不到的才是 UNKNOWN
    var na = pressureNa(doc, pr), use = PRESSURE_KEYS.filter(function (x) { return na.keys.indexOf(x) < 0; });
    var miss = use.filter(function (x) { return !pr[x]; }), sep = cfg.lang === 'en' ? ', ' : '、';
    if (!why && !use.some(function (x) { return pr[x]; })) why = g.noFields;
    var scope = na.mongos ? g.mongosScope(na.keys, na.queueVer, !PG_LOCAL[k]) : na.keys.length ? g.engineScope(na.engine, na.keys) : null;
    if (!why && !crit.length) {
      // 放行：五项都拿到的 mongod 什么都不打；有拿不到的项、或者在 mongos 上（各分片没看），写明只查了哪些，不代表整体没问题
      if (!miss.length && !(na.mongos && !PG_LOCAL[k])) return true;
      var ok = { pressureGuard: g.pass(use.filter(function (x) { return pr[x]; }).map(function (x) { return x + ' ' + pr[x].text; }).join(sep)) };
      if (miss.length) ok.unknown = g.unknownPass(miss);
      if (scope) ok.scope = scope;
      headOut(ok, Object.assign({}, o, { cols: null, exclude: null, maxCol: 0 }), out);
      out.push('');
      return true;
    }
    var force = o.ignorePressure === true, head = {
      pressureGuard: why || crit.map(function (x) { return g.crit(x, pr[x].text, th[x][1] + (CHECK_TH[x].u === '%' ? '%' : '')); }).join(sep),
      requested: costText(k, req),
      executed: force ? g.forced : exe == null ? g.stop : typeof exe === 'string' ? exe : costText(k, exe)
    };
    if (miss.length && !why) head.unknown = g.unknown(miss);
    if (scope && doc) head.scope = scope;   // mongos 上看的只是它自己，各分片的压力看不到
    if (!force) head.override = g.override;
    headOut(head, Object.assign({}, o, { cols: null, exclude: null, maxCol: 0 }), out);
    out.push('');
    if (force) return true;
    if (exe == null || typeof exe === 'string') return false;
    degrade();
    return true;
  }
  // mt.cmds()：按类别分组；mt.cmds('ps') 和 mt.help('ps') 一样，看一个命令的详细帮助
  // ─── 适用的部署（mt.cmds() 的 runsOn 列、mt.help() 的“适用”）：all 单机、副本集成员、mongos 都可以；
  // mongod 单机或副本集成员（命令里是 notMongos()）；rs 只有副本集成员（ensureRs()）；mongos 只有 mongos（shNotMongos）。
  // 改了命令里的检查要跟着改这里：test/lib.js 的 topoCheck() 在真实的单机（auth.sh）、副本集（run.sh）、mongos（shard.sh）上逐个核对
  var TOPO = {
    ps: 'all', cursors: 'all', latency: 'all', txns: 'all', concern: 'all', vars: 'all', cmdstats: 'all', dbs: 'all', colls: 'all', frag: 'all',
    desc: 'all', bigdocs: 'all', idx: 'all', planCache: 'all', explain: 'all', explainLog: 'all', logQuery: 'all', builds: 'all', unusedIdx: 'all',
    dupIdx: 'all', conns: 'all', users: 'all', pool: 'all', status: 'all', host: 'all', mem: 'all', ttl: 'all', log: 'all', hot: 'all',
    slow: 'mongod', top: 'mongod', locks: 'mongod', waits: 'mongod', conflicts: 'mongod', engine: 'mongod', qstats: 'mongod', digest: 'mongod',
    bigops: 'mongod', profile: 'mongod', cache: 'mongod', check: 'all',
    repl: 'rs', rsconf: 'rs', elections: 'rs', flow: 'rs', initialSync: 'rs', oplog: 'rs',
    shards: 'mongos', balancer: 'mongos'
  };
  // 在 mongos 上只看这个 mongos 进程本身的（serverStatus、hostInfo、getLog、connPoolStats、getParameter、localOps）
  var TOPO_LOCAL = { conns: true, status: true, host: true, mem: true, log: true, cmdstats: true, pool: true, vars: true };
  function topoCell(k) { return TOPO[k] ? M().topoCell[TOPO[k]] + (TOPO_LOCAL[k] ? '*' : '') : ''; }
  var CMD_GROUPS = [
    ['run', ['check', 'status', 'engine', 'host', 'mem', 'vars', 'ps', 'cursors', 'conns', 'pool', 'users', 'locks', 'waits', 'conflicts', 'hot', 'txns', 'top', 'latency', 'builds']],
    ['query', ['slow', 'profile', 'digest', 'qstats', 'cmdstats', 'bigops', 'log', 'explain', 'explainLog', 'logQuery', 'planCache']],
    ['store', ['dbs', 'colls', 'desc', 'bigdocs', 'frag', 'cache', 'idx', 'unusedIdx', 'dupIdx', 'ttl']],
    ['repl', ['repl', 'rsconf', 'elections', 'concern', 'flow', 'initialSync', 'oplog', 'shards', 'balancer']]
  ];
  function cmds(name) {
    if (name != null && name !== '') return cmdHelp(name);
    var m = M(), out = [], o = makeOpts({ table: true, maxCol: 0 });
    var sig = {};
    for (var i = 0; i < CMDS.length; i++) { var c = CMDS[i]; sig[c[2]] = c; }
    for (var j = 0; j < CMD_GROUPS.length; j++) {
      var g = CMD_GROUPS[j], gi = j;
      if (gi) out.push('');
      out.push(paint(o, CYAN, '── ' + m.groups[g[0]] + ' ──'));
      var rows = g[1].map(function (k) { return { command: sig[k][0], cost: costCell(k), runsOn: topoCell(k), mysql: sig[k][1], description: m.cmdDesc[k] }; });
      renderRows(rows, o, out, false, rows.length);
      out.pop();   // 去掉 "N rows in set"
    }
    out.push('', m.costLegend, m.topoLegend, m.cmdsNote, m.cmdsMore);
    emit(out);
  }
  function cmdHelp(name) {
    var m = M(), lang = normLang(cfg.lang), o = makeOpts({});
    var key = String(name).replace(/^\s*(mongotab|mt)\./, '').replace(/\(.*$/, '').trim();
    var names = Object.keys(HELP_DOC);
    var hit = names.filter(function (k) { return k.toLowerCase() === key.toLowerCase(); })[0];
    if (!hit) { emit([m.noHelp(String(name), names.map(function (k) { return "'" + k + "'"; }))]); return; }
    var d = HELP_DOC[hit], h = d[lang], out = [];
    var pad = function (rows, sep) {
      var w = 0;
      for (var i = 0; i < rows.length; i++) { var r = rows[i]; if (dw(r[0]) <= 46) w = Math.max(w, dw(r[0])); }
      for (var j = 0; j < rows.length; j++) {
        var r2 = rows[j];
        if (dw(r2[0]) > 46) { out.push('  ' + r2[0]); out.push('  ' + ' '.repeat(w) + '  ' + sep + r2[1]); }
        else out.push('  ' + padR(r2[0], w) + '  ' + sep + r2[1]);
      }
    };
    out.push(paint(o, BOLD, 'mt.' + hit + '() — ' + h.t) + '    MySQL: ' + d.mysql, '');
    out.push(paint(o, CYAN, m.hd.usage));
    pad(h.u, '// ');
    if (h.o.length) { out.push('', paint(o, CYAN, m.hd.opts)); pad(h.o, ''); }
    // 适用的部署
    if (TOPO[hit]) {
      out.push('', paint(o, CYAN, m.hd.topo));
      out.push('  ' + m.topoHelp[TOPO[hit]] + (TOPO_LOCAL[hit] ? (lang === 'zh' ? '；' : '; ') + m.topoLocal : ''));
      if (m.topoNote[hit]) out.push('  ' + m.topoNote[hit]);
    }
    // 开销等级：这个命令默认的，以及加了哪些选项会变
    var cst = COST[hit];
    if (cst) {
      var ci = lang === 'zh' ? 1 : 2;
      out.push('', paint(o, CYAN, m.hd.cost));
      var pgRow = PG_ACT[hit] ? [[m.hd.pressure, m.pgAct[PG_ACT[hit]]]] : [];
      pad([[m.hd.costDefault, cst[0] + ' ' + m.costLv[cst[0]] + ' — ' + cst[ci]]].concat((cst[3] || []).map(function (v) { return [v[0], v[1] + ' ' + m.costLv[v[1]] + ' — ' + v[ci + 1]]; }), pgRow), '');
    }
    if (hit === 'check') {
      var th = m.ck.th, cur = cfg.checkThresholds || {};
      out.push('', paint(o, CYAN, th.head));
      var thRows = Object.keys(CHECK_TH).map(function (k) {
        var d = thText(k, CHECK_TH[k].d, lang);
        return [k, cur[k] ? thText(k, cur[k], lang) + th.was(d) : d, th.desc[k] || m.ck.names[k]];
      });
      var vw = thRows.reduce(function (w, r) { return Math.max(w, dw(r[1])); }, 0);
      pad(thRows.map(function (r) { return [r[0], padR(r[1], vw) + '  ' + r[2]]; }), '');
    }
    if (h.c.length) { out.push('', paint(o, CYAN, m.hd.out)); pad(h.c, ''); }
    if (h.n.length) { out.push('', paint(o, CYAN, m.hd.notes)); h.n.forEach(function (x) { out.push('  - ' + x); }); }
    out.push('', m.hd.common);
    if (h.s.length) out.push(m.hd.see + (lang === 'zh' ? '' : ' ') + h.s.map(function (k) { return 'mt.' + k + '()'; }).join(lang === 'zh' ? '、' : ', '));
    emit(out);
  }

  var api = {
    table: t, vertical: g, csv: csv, config: config, help: help, version: VERSION,
    cmds: cmds, ps: dba(ps), slow: dba(slow), conflicts: dba(conflicts), hot: dba(hot), top: dba(top), locks: dba(locks), txns: dba(txns), repl: dba(repl), dbs: dba(dbs), colls: dba(colls), idx: dba(idx),
    conns: dba(conns), oplog: dba(oplog), status: dba(status), frag: dba(frag), cache: dba(cache), ttl: dba(ttl), log: dba(log),
    unusedIdx: dba(unusedIdx), dupIdx: dba(dupIdx), explain: dba(explain), cmdstats: dba(cmdStats), bigops: dba(bigops), digest: dba(digest), waits: dba(waits), bigdocs: dba(bigdocs), explainLog: dba(explainLog), logQuery: dba(logQuery), builds: dba(builds), check: dba(check), desc: dba(desc), planCache: dba(planCache), latency: dba(latency), host: dba(host), vars: dba(vars), engine: dba(engine), qstats: dba(qstats), rsconf: dba(rsconf), elections: dba(elections), profile: dba(profStatus), shards: dba(shards), balancer: dba(balancer), pool: dba(pool), users: dba(users), mem: dba(mem), cursors: dba(cursors), flow: dba(flow), initialSync: dba(initialSync), concern: dba(concern)
  };
  t[MARK] = g[MARK] = api[MARK] = true;

  var skipped = [];
  function define(name, val) {
    var cur = safe(function () { return root[name]; });
    if (cur !== undefined && !(cur && cur[MARK])) { skipped.push(name); return; }
    root[name] = val;
  }
  root.mongotab = api;
  define('t', t);
  define('g', g);
  define('mt', api);

  var msg = L(cfg.lang).loaded(VERSION, cfg.tz);
  if (skipped.length) msg += '\n' + L(cfg.lang).skipped(skipped);
  if (envTzError) msg += '\n  MONGOTAB_TZ: ' + envTzError + ' → UTC';
  emit([msg]);
})();
