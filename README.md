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
| **Missing Bookmark** | backfill 记录的 FT 无书签列表 | 右下角面板（Userscripts 配色）；已删每条链接后 ✔️ keep / ❌ remove FT |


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
- 改动版：`AO3 Translator-1.10.2-fennec.user.js`（不要与原版同时启用）

改动版：除 **API Key** / **WebDAV 凭据** 外，设置双写 `localStorage`（`ao3t_*`），供 **AO3: Script Sync** 勾选同步。界面翻译与作品屏蔽默认关闭。已去掉 `@downloadURL` / `@updateURL`。

首次打开 AO3 后，在 Script Sync 存储表里对以 `ao3t_` 开头的键打开 Sync（Source 可能为 unknown）。常见类别：

| 前缀 / 键 | 含义 |
| --- | --- |
| `ao3t_ao3_fab_position` | 悬浮球位置（含贴边） |
| `ao3t_enable_*` / `ao3t_from_lang` 等 | 通用设置（含界面翻译开关） |
| `ao3t_ao3_custom_glossaries` 等 | 术语表 |
| `ao3t_ao3_blocker_*` | 作品屏蔽 |
| `ao3t_ao3_fab_actions` / `ao3t_ao3_formatting_*` 等 | 悬浮操作、格式、后处理、缓存策略等 |
| ~~`ao3t_*_keys_*`~~ | **不同步**（API Key） |
| ~~`ao3t_webdav_*`~~ | **不同步**（WebDAV 凭据） |

Fennec：GM 空则从 `ao3t_*` 回填；改设置后自动双写，再点 Script Sync 上传。切回 AO3 标签页会应用对端镜像。

