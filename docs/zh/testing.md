# 兼容性测试

**中文** | [English](../en/testing.md) · [← README](../../README.md)

每个 PR 和每次推送到 main 都会在 GitHub Actions 里跑 [test/compat.js](../../test/compat.js)（连真实数据库）：

- mongosh：MongoDB 4.4、5.0、6.0、7.0、8.0 各配 mongosh 1.8.0 和 2.x 最新版；MongoDB 4.0 配 mongosh 1.8.0 和 1.10.6（mongosh 2.x 连不了 4.0）。共 12 组。
- 老的 mongo shell：MongoDB 3.6、4.0、4.2、4.4、5.0，各用自带的 `mongo` 连同版本的服务器。共 5 组。

都是单节点副本集。这些组里 `test/run.sh` 跑完 compat.js 后还做一次只读审计：把命令日志级别调成 1（每条命令都记日志），从一个单独的客户端容器把每个 `mt` 命令跑一遍（[test/audit.js](../../test/audit.js)），再读服务端日志，检查这个客户端发出的每条命令都在只读命令的清单里、没有写入的日志行（[test/audit-check.js](../../test/audit-check.js)）。按客户端的地址和服务端时间认出审计的连接（3.6 的老 shell 不发连接串里的 appName）；4.4 起的 JSON 日志和之前的文本日志都读。另外在一个分片集群（配置服务器、3 个分片、mongos，见 [test/shard.sh](../../test/shard.sh)）上跑 [test/shard.js](../../test/shard.js)，再停掉一个分片跑 [test/shard-down.js](../../test/shard-down.js)：MongoDB 3.6（老 `mongo`）、4.4（mongosh 1.8.0）、5.0、7.0、8.0（mongosh 2.x），共 5 组。在开了 `--auth` 的 mongod 上跑 [test/auth.js](../../test/auth.js)（见 [test/auth.sh](../../test/auth.sh)，以 root 和一个没有查看用户权限的用户登录）：3.6（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。在一个两成员的副本集上跑 [test/flow.js](../../test/flow.js)（见 [test/flow.sh](../../test/flow.sh)：正常时、从节点 `fsyncLock` 后主节点限流时、从节点追上之后，以及在从节点上）：4.2（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。让一个新成员做初始同步，用 failpoint 停在各个阶段跑 [test/isync.js](../../test/isync.js)（见 [test/isync.sh](../../test/isync.sh)：前两次尝试失败后复制到一半、在主节点上、快完成时、完成后）：3.6（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。在一个带仲裁节点的副本集（主节点打开了写关注计数）上跑 [test/concern.js](../../test/concern.js)（见 [test/concern.sh](../../test/concern.sh)：隐含默认值、各级别的计数、连接上的设置、用 `setDefaultRWConcern` 设置之后；之后再加一个延迟 30 秒的成员跑 [test/lag.js](../../test/lag.js)，看 `mt.check()` 的复制延迟只算超出设定的部分；最后让主节点退位，等它凭优先级把主抢回来，跑 [test/elect.js](../../test/elect.js) 看 `mt.elections()` 的当选原因、前任和换主历史）：4.2（老 `mongo`）、4.4（mongosh 1.8.0）、8.0（mongosh 2.x），共 3 组。还跑 [test/format.js](../../test/format.js)（不连数据库，只测排版、`load()` 路径和 `MONGOTAB_LANG` / `MONGOTAB_TZ` 环境变量）：Linux、macOS、Windows 上的 mongosh 1.8.0 和 2.14.2，以及上面 5 个版本的老 `mongo`。

本地跑（需要 Docker）：

```bash
test/run.sh mongo:7.0
```

```bash
# 第二个参数指定客户端镜像：mongo:6.0.4 带 mongosh 1.8.0
test/run.sh mongo:4.4 mongo:6.0.4
```

```bash
# 镜像里没有 mongosh 时自动用老的 mongo；两个都有时用 MONGO_SHELL=mongo 指定
test/run.sh mongo:4.0
MONGO_SHELL=mongo test/run.sh mongo:5.0
```

```bash
# 分片集群上的测试
test/shard.sh mongo:7.0
MONGO_SHELL=mongo test/shard.sh mongo:3.6
```

```bash
# 开了认证的 mongod 上的测试
test/auth.sh mongo:7.0
MONGO_SHELL=mongo test/auth.sh mongo:3.6
```

```bash
# 两成员副本集上的 flow control 测试
test/flow.sh mongo:7.0
MONGO_SHELL=mongo test/flow.sh mongo:4.2
```

```bash
# 初始同步的测试
test/isync.sh mongo:7.0
MONGO_SHELL=mongo test/isync.sh mongo:3.6
```

```bash
# 读写关注的测试（带仲裁节点的副本集）
test/concern.sh mongo:7.0
MONGO_SHELL=mongo test/concern.sh mongo:4.2
```

```bash
# metrics.commands 的 failed 算什么（测的是 MongoDB 本身，不在 CI 里，结果见 docs/zh/cmdstats-failed.md）
test/cmdfail.sh mongo:3.6 mongo:4.4 mongo:8.0
```

```bash
# 连接风暴（1000 个空闲连接 + 一个空闲事务）：读 $currentOp 的命令各传回多少字节、要多久（不在 CI 里）
test/storm.sh mongo:4.0
git show main:mongotab.js > /tmp/mt-main.js && test/storm.sh mongo:4.0 1000 /tmp/mt-main.js   # 和 main 比
```

```bash
# 只测排版，不连数据库
mongosh --nodb test/format.js
test/format.sh mongo:4.0
```
