# 架构

LinkPark 是单用户系统：一台服务、一个共享 Token，没有账号体系。扩展是唯一的客户端，服务是唯一的数据源。多台浏览器各自保留一份缓存，提交修改后再按版本号把服务端的变化拉回来。

```mermaid
flowchart LR
  popup[弹出页 / 设置 / 引导]
  worker[Service Worker]
  storage[chrome.storage.local]
  api[Go HTTP]
  db[(SQLite)]

  popup --> worker
  worker --> storage
  worker --> api
  api --> db
```

界面不直接请求服务端。弹出页、设置页和引导页通过 `chrome.runtime` 消息交给后台的 Service Worker。Worker 把操作写入本地缓存和 outbox，再由同步引擎推到 `/api/v1`。读界面时用的是「服务端缓存 + 尚未确认的本地操作」，所以断网时列表仍然可改。

## 目录

```
server/
  cmd/linkpark/          进程入口、健康检查、定时清理幂等键
  internal/api/          路由、限额、CORS、请求日志
  internal/auth/         Bearer Token
  internal/model/        线上传输的类型
  internal/store/        SQLite 读写与迁移
  migrations/            按文件名顺序执行的 SQL
extension/
  src/background/        右键菜单、地址栏搜索、自动打标签、同步调度、工具栏角标
  src/popup/             书签列表、标签栏、暂存
  src/options/           服务端地址、自动打标签、标签管理、导入
  src/onboarding/        首次填写地址和 Token
  src/lib/               操作、同步、排序、导入、图标
```

扩展使用 Manifest V3。界面是 React，样式是 Tailwind，打包用 Vite（`@crxjs/vite-plugin`）。服务端是 Go，SQLite 驱动是 `modernc.org/sqlite`（纯 Go，镜像里不需要 CGO）。

## 服务端

进程启动时要求 `LINKPARK_TOKEN` 至少 16 个字符，打开数据库，嵌入的迁移按文件名顺序执行。HTTP 服务在收到中断信号后退出。

`/healthz` 不鉴权，供容器健康检查使用。镜像里没有 shell 和 curl，检查命令是 `/linkpark healthcheck`，它请求本机的 `/healthz`。

`/api/` 之下全部经过 Bearer 中间件。比较前两边都会做 SHA-256，再用常量时间比较，避免按 Token 内容提前返回。失败时返回 401 和 `WWW-Authenticate`。

CORS 只放行 `chrome-extension://` 开头的来源。扩展拿到主机权限后浏览器会跳过 CORS；这条规则覆盖还没授权主机权限的情况。

SQLite 以 WAL 打开，外键开启，`busy_timeout` 5 秒，`synchronous=NORMAL`。所有改同步元数据的调用都在一个事务里把 `meta.version` 加一，客户端用这个整数做增量拉取。

## 扩展里的状态

`chrome.storage.local` 分成几块：

| 键 | 内容 |
| --- | --- |
| `settings` | 服务端地址和 Token，以及自动打标签的 API 地址和 Key（留空则不打标签） |
| `cache` | 最近一次拉取的书签、暂存、标签元数据，以及当时的 `version` |
| `outbox` | 已在本地生效、尚未被服务端确认的操作 |
| `failed` | 服务端拒绝、不会自动重试的批次 |
| `syncState` | 同步状态、退避次数、上次成功时间和错误 |
| `icon` | 用户设置的工具栏图标 |

弹出页看到的列表是 `buildState(cache, outbox)`：先铺开缓存，再按顺序把 outbox 里的操作叠上去。服务端确认之后，这些操作从 outbox 删除，同一变化改由拉取结果体现。

权限：`contextMenus`、`storage`、`alarms`、`bookmarks`、`favicon`、`activeTab`、`unlimitedStorage`。读取浏览历史（访问频率排序）和标签页（暂存窗口）是可选权限，第一次用到时再申请。服务端和自动打标签的主机权限也是可选的，配好地址后再向该来源申请。

地址栏关键字是 `lp`（manifest 的 `omnibox.keyword`）。输入 `lp` 并按空格后，按弹出页搜索框的规则匹配标题、链接和标签（大小写不敏感），排序用弹出页当前的排序。选了「访问频率」但还没授权历史记录时，改按最近添加。输入关键词后，高亮的默认行是第一条匹配，回车打开它，下面最多再列 6 条；关键词为空时回车留在当前页。方向键选中某一条后，按地址栏本身的打开方式进入当前标签页、新标签页或后台标签页。

同步协议见 [同步](sync.md)，字段和排序规则见 [数据模型](model.md)，HTTP 形状见 [API](api.md)。

## 书签和暂存区图标

扩展把浏览器缓存、导入文件或已有权限下可读的标签页图标等比缩放、透明补边为 32×32 PNG。跳过浏览器默认地球图标，不调用第三方图标服务。按 PNG 字节的 SHA-256 去重，图片保存在 IndexedDB，待上传的引用保存在 `chrome.storage.local` 的 `iconCandidates`。这与用户设置的工具栏 `icon` 无关。

书签、暂存组的内容先同步。后台按哈希批量查询缺失项，上传成功后检查 URL 和旧哈希再补写引用，失败留待下次同步。导入等到本地拉取版本达到导入返回的版本后才关联书签。切换服务端会清空待传引用。其他客户端只下载本地缺失的图片，后台六路并发，可见项可优先请求。下载校验哈希后写入 IndexedDB，通知已打开的界面。缺图时使用本地回退或域名首字母。

扩展每天在同步后尝试从本地补齐旧书签和暂存条目的图标，并清理写入超过 30 天且不再被引用的本地缓存。再次收藏、更新链接或 Chrome 允许读取已访问标签页的图标变化时也会尝试采集。升级请先更新服务端，再更新扩展；无需重新导入书签。
