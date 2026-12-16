# 本地修改

### 分工


| 脚本                   | 作用                                                          |
| -------------------- | ----------------------------------------------------------- |
| **Seen History**     | `autoseen`：打开 work 写 `kudoshistory_seen`                    |
| **Bookmark Maker**   | 预填 notes（不提交）                                               |
| **bookmark-patch**   | 一次性 setup；打开**已有书签** → 等 Maker → UPDATE notes（不 create）     |
| **notes-batch**      | 顶栏 **Notes**：Seen Notes / Maker Backfill / Missing Bookmark |
| **FicTracker**（stay） | 点状态时 create/update；点击重读表单带走 Maker notes                     |




### 安装

1. Bookmark Maker、Seen History、FicTracker-stay
2. `bookmark-patch.user.js`
3. `notes-batch.user.js`

建议跑批：先 **Seen Notes**，再 **Maker Backfill**。

### 一次性设置

`bookmark-patch` 首次运行（`localStorage.ao3ext_bookmark_patch_v1`）：

- Seen History `autoseen=yes`
- 若有 `FT_settings`：`prefillBookmarkNote=false`

删该键可重跑 setup。

### 日常

1. 无书签：打开 → 本地 seen；Maker 只预填。不点 FT / 不手动 Bookmark → 服务器无书签（除非跑 Seen Notes）
2. 有书签：打开 → Maker 填 notes → `bookmark-patch` UPDATE
3. 点 FT：stay 重读表单后 create/update



### notes-batch

顶栏 **Notes**：


| 菜单                   | 数据源                                   | 行为                                                  |
| -------------------- | ------------------------------------- | --------------------------------------------------- |
| **Seen Notes**       | `kudoshistory_seen` \ `FT_`*          | - 无书签 → CREATE 私密+Maker notes - 有书签缺 notes → UPDATE |
| **Maker Backfill**   | `FT_`* + `kudoshistory_bookmarked`\FT | 只 UPDATE 已有书签；不 CREATE                              |
| **Missing Bookmark** | backfill 记录的 FT 无书签列表                 | 右下角面板（Userscripts 配色）；已删每条链接后 ✔️ keep / ❌ remove FT |


无法查看的作品：

- 有书签 → stamp work id + 标签 `Deleted`
- Maker 超时（仍可读）→ 只 stamp id，不加 Deleted
- 无书签且 Maker 失败（Seen Notes）→ 跳过，不建空书签
- **FT + 已删 + 无书签**（Maker Backfill）→ 记入 **Missing Bookmark**；在该面板里 ✔️ 保留 FT / ❌ 从本地 FT 移除

进度键：`ao3ext_seen_notes_done_v1`、`ao3ext_maker_backfill_done_v1`（需重跑时手动清）。Missing 列表：`ao3ext_maker_backfill_missing_v1`。

跑批默认每批 **50** 篇；结束后列出本批 **changed** 链接。保持同一标签页打开（约 4s/篇）；`bookmark-patch` 在 batch `running` 时让路。

## AO3 FicTracker 1.6.7.10 stay

官方 `1.6.7.10` 本地副本（版本号不变），适配 iPad Stay

### 问题

Preferences 里 FicTracker Settings 模板不编译（`{{ s.tag }}` 原样显示）。

### 原因

原脚本往页面插 `petite-vue`；Stay 隔离环境读不到页面上的 `PetiteVue`。unpkg 又不锁版本，iOS 对 302 后的脚本常不触发 `onload`。

### 修改

1. `@require` 固定 petite-vue 0.4.1（jsDelivr）
2. `injectVueScript()` 不再往页面插 script
3. 去掉 `@downloadURL` / `@updateURL`
4. **修改状态时重读表单（配合bookmark-patch）**

不能做成独立小补丁：PetiteVue 必须由 FicTracker 自己的 `@require` 加载进同一作用域。

## blocker-patch

配合 Advanced Blocker，不改原文件。

- 高亮对象从作品左边条改为标签本身
- `document-start` 注入样式防闪
- 监听 DOM 清掉 Blocker 再次加上的边框类
- 作品页 meta 卡补圆角裁切



## AO3 Translator（fennec）

- 原版保留：`AO3 Translator-1.10.2-2026-09-22.user.js`
- 改动版：`AO3 Translator-1.10.2-fennec.user.js`



### 版本记录


| `@version`       | 修改                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| **1.10.2.1**     | 初版 fork：去掉 `@downloadURL` / `@updateURL`。`ScriptSyncBridge` 双写悬浮球位置 + 本地术语表到 `ao3t_`*。作品屏蔽默认关闭。         |
| **1.10.2.2**     | 除 API Key / WebDAV 外设置均镜像。界面翻译默认关；「显示翻译按钮」默认开。`GM_setValue` hook；FAB 存 `snapped`/`snapEdge`；减轻地址栏误判挡贴边。 |
| **1.10.2.3**（当前） | 镜像信封 `{v,t,d}` + `write_ts`/`applied_ts`，按时间戳合并，避免旧 GM 盖掉 Sync 结果。空术语表保护；同页 2s 轮询 pull；配额失败可打日志。        |




### Script Sync 怎么用

1. 两边都装 **fennec** 版 Translator（版本尽量一致）
2. 各打开一次 AO3，在 Script Sync 里对 `ao3t_*` 打开 Sync（服务端 `enabled_keys` 为准；Source 可能为 unknown）
3. **在改过设置的设备先 Sync**，再在另一台 Sync
4. 对端 Sync 后等约 2 秒（同页轮询会拉 mirror→GM），或刷新 AO3

镜像用时间戳：对端较新的 `ao3t_*` 会写入 GM；本机较新则不会被旧 mirror 盖掉。空的本地术语表不会在无新时间戳时清空非空 GM。


| 前缀 / 键                                             | 含义                 |
| -------------------------------------------------- | ------------------ |
| `ao3t_ao3_fab_position`                            | 悬浮球位置（含贴边）         |
| `ao3t_ao3_custom_glossaries` 等                     | **本地**术语表（非在线库正文）  |
| `ao3t_enable_*` / `ao3t_from_lang` 等               | 通用设置               |
| `ao3t_ao3_blocker_*`                               | 作品屏蔽               |
| `ao3t_ao3_fab_actions` / `ao3t_ao3_formatting_*` 等 | 悬浮操作、格式、后处理等       |
| `ao3t_*_keys_*`                                    | **不同步**（API Key）   |
| `ao3t_webdav_*`                                    | **不同步**（WebDAV 凭据） |


在线术语库正文 `ao3_imported_glossary` **不同步**，各端按 URL 自行拉取。