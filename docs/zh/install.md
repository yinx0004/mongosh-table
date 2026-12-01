# 安装和加载

**中文** | [English](../en/install.md) · [← README](../../README.md)

## 下载

只有一个文件 `mongotab.js`，放到**运行 mongosh 的机器**上（你的电脑或跳板机），哪个目录都行。连接远程 MongoDB 时，服务器上不用放任何东西，见[连接远程 MongoDB](#连接远程-mongodb)。用老的 `mongo` shell 时同样放在运行 `mongo` 的机器上。

Linux / macOS：

```bash
curl -fLO https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

```bash
# 没有 curl 时
wget https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js
```

Windows（PowerShell）：

```powershell
Invoke-WebRequest -Uri https://github.com/yinx0004/mongosh-table/releases/latest/download/mongotab.js -OutFile mongotab.js
```

PowerShell 里的 `curl` 其实是 `Invoke-WebRequest` 的别名，不认 `-fLO`；想用 curl 要写成 `curl.exe -fLO ...`。

```bash
# 或者克隆整个仓库（main 上的开发版）
git clone https://github.com/yinx0004/mongosh-table.git
```

mongosh 在跳板机上运行、而跳板机连不了外网时，先在自己电脑上下载，再拷到跳板机：

```bash
scp mongotab.js user@jumphost:~/
```

以上链接下载的是最新正式版，历史版本见 [Releases](https://github.com/yinx0004/mongosh-table/releases)。

生产上建议用固定的版本，方便核对和回退：把链接里的 `latest/download` 换成 `download/v1.0.0` 这样的版本号。每个版本页面上都列了 `mongotab.js` 的 SHA-256，下载后可以核对：`shasum -a 256 mongotab.js`（Linux 上也可以用 `sha256sum`，PowerShell 用 `Get-FileHash mongotab.js`）。

想用 `main` 上的开发版，把链接换成 `https://raw.githubusercontent.com/yinx0004/mongosh-table/main/mongotab.js`。

## 加载

```js
// 已连上后
load('/path/to/mongotab.js')
```

`load()` 不认 `~`，要写完整路径，例如 `load('/home/dba/mongotab.js')`；写相对路径时按启动 mongosh 时所在的目录算。
Windows 路径用正斜杠最省事：`load('C:/Users/dba/mongotab.js')`；用反斜杠要写两遍：`load('C:\\Users\\dba\\mongotab.js')`。

```bash
# 连接时一起加载
mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

```bash
# 想省事可以在自己的 ~/.bashrc 里加个函数（改的是 bash，不是 mongosh），之后 msh "mongodb://..." 就会自动加载
msh() { mongosh "$@" /path/to/mongotab.js --shell; }
```

```powershell
# Windows：加到 PowerShell 的 $PROFILE 里
function msh { mongosh @args C:/tools/mongotab.js --shell }
```

连接地址要写在 `.js` 文件前面；写在后面时 mongosh 不会把它当连接地址，而是去连本机。

Windows 上建议用 Windows Terminal；中文列对不齐时，先换到 Windows Terminal 试试。

### 连接远程 MongoDB

`load()` 读的是运行 mongosh 那台机器上的文件，`t` / `g` / `mt` 也只在这个 mongosh 会话里生效：查询照常发给远程服务器，结果回来后在本地排成表格。所以 MongoDB 服务器上不用放任何文件，也不需要额外权限或配置。

| mongosh 在哪运行 | mongotab.js 放在哪 |
|---|---|
| 自己电脑，直连远程或走 SSH 隧道 | 自己电脑 |
| 先 SSH 登录跳板机，在跳板机上运行 | 跳板机 |
| 直接在数据库服务器上运行 | 数据库服务器 |

```bash
# 自己电脑直连远程
mongosh "mongodb://user@db.example.com:27017/admin" ~/mongotab.js --shell
```

命令行参数里的 `~` 由 shell 展开，可以这样写；`load()` 里的 `~` 不会展开。

## 老的 mongo shell

从 [v0.2.0](https://github.com/yinx0004/mongosh-table/releases/tag/v0.2.0) 起，MongoDB 5.0 及更早版本自带的老 `mongo` 命令（提示符像 `rs0:PRIMARY>`）也能用，加载方法和 mongosh 一样，把命令里的 `mongosh` 换成 `mongo` 即可：

```js
load('/path/to/mongotab.js')
```

```bash
mongo "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

> **版本说明**：v0.1.x 不支持老 shell。v0.1.0 在老 shell 里加载会报 `TypeError: root is undefined`，v0.1.1 会提示“MongoTab 需要 mongosh”。遇到这两种情况，按[下载](#下载)换成最新版即可。改动和测试范围见 [v0.2.0 release 说明](https://github.com/yinx0004/mongosh-table/releases/tag/v0.2.0)。

表格、竖排、CSV 和各种 BSON 类型的显示和 mongosh 里一样，只有下面几点不同，因为老 shell 缺少 mongosh 自带的这些能力：

| | mongosh | 老 mongo shell |
|---|---|---|
| 时区 | `'UTC'`、`'local'`、`'+08:00'`、`'Asia/Shanghai'` | 不支持 `'Asia/Shanghai'` 这样的时区名，用 `'+08:00'` 这样的偏移 |
| `MONGOTAB_LANG` / `MONGOTAB_TZ` | 都能读 | 4.4、5.0 能读；3.6–4.2 读不到，默认英文、UTC，用 `mt.config({lang: 'zh', tz: '+08:00'})` 切换 |
| 终端宽度 | 自动检测 | 读不到，按 160 列算；终端较窄时用 `mt.config({width: 120})` |
| 颜色 | 终端里自动开启 | 默认关闭，用 `mt.config({color: true})` 打开 |

每次连接都要设的话，可以一起写在启动命令里：

```bash
mongo "mongodb://user@host:27017/admin" --eval "load('/path/to/mongotab.js'); mt.config({lang: 'zh', tz: '+08:00'})" --shell
```

## MongoDB 4.0

MongoDB 4.0 用老的 `mongo`（见上一节）或 **mongosh 1.x** 都可以；mongosh 2.x 不行，它最低要求 MongoDB 4.2，连 4.0 会报 `requires at least 8 (MongoDB 4.2)`。

想用 mongosh 的话，1.x 解压就能用，不需要 root，也不影响机器上原来的 `mongo`。以 Linux x64 为例（1.10.6 是 1.x 的最后一版）：

```bash
curl -fLO https://downloads.mongodb.com/compass/mongosh-1.10.6-linux-x64.tgz && tar xzf mongosh-1.10.6-linux-x64.tgz
```

```bash
./mongosh-1.10.6-linux-x64/bin/mongosh "mongodb://user@host:27017/admin" /path/to/mongotab.js --shell
```

其他系统把链接里的 `linux-x64.tgz` 换成 `darwin-arm64.zip`（Apple 芯片的 Mac）、`darwin-x64.zip`（Intel Mac）或 `win32-x64.zip`（Windows）。
