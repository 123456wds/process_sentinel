# GitHub 发布与在线更新

仓库：<https://github.com/123456wds/process_sentinel>

## 发布新版本

1. 修改 `module.prop` 的 `version`（例如 `v1.3.2`）和 `versionCode`（必须递增，例如 `13002`）。
2. 在 `CHANGELOG.md` 顶部添加同名版本章节；如有需要同步 README、`docs/VERIFICATION.md` 和截图。
3. 本地检查并提交：

   ```sh
   for f in bin/lib.sh bin/pcctl bin/watchdog.sh bin/screen_event.sh bin/test_proc_spawn.sh customize.sh service.sh action.sh uninstall.sh; do mksh -n "$f"; done
   node --check webroot/js/app.js
   bash tests/test_backend.sh
   git add -A
   git commit -m "v1.3.2"
   git push origin main
   ```

4. 创建并推送 tag（tag 必须与 `module.prop` 的 `version` 完全一致）：

   ```sh
   git tag -a v1.3.2 -m "v1.3.2"
   git push origin v1.3.2
   ```

5. `.github/workflows/release.yml` 会自动完成以下步骤：
   - 检查 tag 是否与 `module.prop` 的 `version` 一致；
   - 把安装文件打包成 `process_sentinel-v1.3.2.zip`（不含 `tests/` 和 `.github/`）；
   - 创建或更新 GitHub Release，并附带安装 ZIP；
   - 生成 `update.json`，提交回 `main`。

6. 在 GitHub Actions 和 Releases 页面确认成功；在线更新文件：
   <https://raw.githubusercontent.com/123456wds/process_sentinel/main/update.json>

## 在线更新约定

- 安装包的 `module.prop` 固定指向 `main` 分支的 `update.json`：

  ```properties
  updateJson=https://raw.githubusercontent.com/123456wds/process_sentinel/main/update.json
  ```

- 管理器比较 `versionCode`；只有更高版本才会提示更新。`version` 只是显示文本，tag 必须与它一致。
- `update.json` 的 `zipUrl` 指向对应 tag 的 Release 资产；`changelog` 指向该 tag 下的 `CHANGELOG.md`。
- 不要手动在 GitHub Release 上替换 ZIP；应发布更高的 `versionCode`。如果 Release 创建成功但 `update.json` 提交失败，重新运行该 tag 的 Actions job 时会复用已有 Release 并重试。
- 目前仅支持 GitHub；未上架 LSPosed 或 KernelSU 官方目录，也不需要 `module.yaml`。

## 首次启用在线更新

v1.3.0 及更早版本的安装包没有 `updateJson`，因此需要用户手动安装一次 v1.3.1 或更新版本的安装包；从该版本开始，后续更新会经由管理器检查 `update.json`。

## 本地手动发布（工作流不可用时）

可以在本地按相同结构打包并创建 Release，仍需保证 `module.prop` 版本与 tag 一致：

```sh
mkdir -p dist/module
cp -a module.prop customize.sh service.sh action.sh uninstall.sh \
  README.md CHANGELOG.md LICENSE bin defaults webroot docs dist/module/
(cd dist/module && zip -q -r -X -9 "../process_sentinel-v1.3.1.zip" .)
```

然后使用 `gh release create` 上传 ZIP，并手动生成、提交 `update.json`。优先使用自动工作流。
