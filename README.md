# 行测助手

行测专项训练 PWA。使用原生 HTML、CSS、JavaScript，首次加载后可离线出题、作答和回看历史。题目由网页生成，学习数据保存在浏览器的 IndexedDB，练习偏好保存在本地。外观跟随系统的深浅色设置。

首页提供基础计算、资料分析、数字推理和思维能力训练，另有百化分、分化百速练。原端样本与网页实现的逐项对照见 [迁移记录](./MIGRATION.md)。

## 本地运行

在项目根目录运行以下命令，打开 <http://127.0.0.1:8765/>。若已有本项目的预览进程正在使用该端口，直接打开该地址。

~~~sh
cd xingce-assistant
python3 -m http.server 8765 --bind 127.0.0.1
~~~

开发预览使用 localhost。手机通过局域网访问普通 HTTP 地址时，浏览器可能无法启用 Service Worker。iPhone、iPad 和 Mac 可通过部署后的 HTTPS 地址验证安装。

### 安装与离线

- **iPhone / iPad** 在 Safari 访问 HTTPS 地址，从共享菜单选择「添加到主屏幕」。如显示「作为网页 App 打开」，请开启。首次打开主屏幕应用时保持联网，等到「离线可用」后再断网重开。[Apple iPhone 使用手册](https://support.apple.com/guide/iphone/iphea86e5236/ios)
- **Mac** 在 macOS Sonoma 14 或更新系统的 Safari 中使用「文件」→「添加到程序坞」，从程序坞打开，再检查「离线可用」。[Apple 的 Safari 网页 App 说明](https://support.apple.com/en-us/104996)
- 清理站点数据、使用无痕窗口、切换设备或换用不同地址时，历史可能无法访问。可通过「设置」导出 JSON，再从目标浏览器导入。备份包含基础、资料、数字推理作答和思维训练成绩，合并时跳过重复项。原小程序数据格式待核验。

## 测试

~~~sh
npm run check
npm test
node scripts/browser-smoke.mjs
node scripts/browser-smoke.mjs --cognition-only
~~~

前两条命令使用 Node.js 20+，浏览器测试使用 Node.js 22+ 和本机 Chrome。浏览器测试默认调用 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome，可用 CHROME_PATH 指向已有可执行文件。测试自行创建临时浏览器配置和本地子路径站点。项目无 npm 依赖，无需运行安装命令。

目标设备验收步骤如下。

1. 基础计算选择「快速（10题）」，分别答对、答错，完成题组并从练习历史回看。可切换正序、倒序、乱序键盘，并尝试触控笔及清除笔迹。
2. 资料分析填空打开一表通。先提交空表，再刷新填写部分字段。切换自定义，输入现期 A、B 为 100、200，增长率为 10、20，核对两项基期量为 90.91、166.67。
3. 实战选择「随机、一般、5 题、生成文字图表」，完成后确认提交。在历史详情回看材料、答案与单题用时。
4. 数字推理单选「多级数列」，分别答错、答对并返回后再进入，核对累计统计与历史。思维能力可从舒尔特、24 点或瞬间记忆进入，完成后在「思维训练历史」查看。
5. 等待「离线可用」，断网并重开应用，核对历史并开始新练习。分别检查手机、平板、Mac 和深浅色外观。

## 答题操作

- 练习配置的「开始练习」贴在页面底部。进入训练后，键盘、选项和下一题集中在操作区；遇到长材料时，可以在上方题目区内滑动。触控笔、公式和重新开始等操作集中在顶部「工具」。
- 基础计算和资料分析填空默认答对自动切题，答错停留。可在「切题节奏」改为每题自动或每题手动。
- 资料分析填空的逐题练习可在「练习设置」选择「题量 → 自定义」，输入 1–100 的整数。年均增长率和年平均量默认 5 题，其他逐题题型默认 10 题。
- 手机竖屏的数字键盘靠近底部，退格在键盘右下角，「确定」与「下一题」共用最底下的通栏位置。数字题也可直接打字，按 Enter 确定或进入下一题。资料分析选择题可按 1–4 或 A–D。

## GitHub Pages 部署

1. 在 GitHub 创建仓库，将本目录文件推送到 main。保留根目录内的 index.html 和 .nojekyll。项目已初始化本地 Git，远程仓库由部署者指定。
2. 在仓库选择 **Settings → Pages → Build and deployment**，将发布来源设为 **Deploy from a branch**，选择 **main** 与 **/(root)**，保存。
3. 发布后打开 https://你的用户名.github.io/仓库名/，等到「离线可用」再测试断网重开。更新应用资源时，同步修改 sw.js 的版本和 index.html 中的 app-version。v16 起，联网打开或从后台回到前台时检查更新。新版完整缓存后，当前首页会自动更新；正在做题或看结果时，返回首页再切换。旧版初次升到 v16 时可以点「刷新到新版」。更新过程使用原有历史记录和偏好。

参考 [GitHub Pages 发布来源设置](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)和 [PWA 安装条件](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)。

## 本地数据与资源

网页没有账号、服务器 API、遥测、第三方运行时请求或依赖安装脚本。静态页面限制脚本、网络连接和 Service Worker 为同源。备份导入校验版本及字段。历史清除需要确认，影响当前模块的分组记录，以及由这些记录派生的统计和错题。题单导出为可打印的 TXT，学习记录备份为 JSON。两类文件均通过浏览器下载。

首页背景为本项目生成的图像，题目与资料均由网页生成。交付为静态 PWA，Mac 的安装入口为 Safari「添加到程序坞」。
