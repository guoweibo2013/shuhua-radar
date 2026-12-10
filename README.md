# 书画热点雷达

这是一个独立运行的书画资讯平台，不修改、不依赖原有的“国内时事简报”。

- 在线网站：https://guoweibo2013.github.io/shuhua-radar/
- 独立仓库：https://github.com/guoweibo2013/shuhua-radar
- 云端更新：每两小时自动抓取、重新生成贴图并发布

## 主要能力

- 自动抓取 23 个公开来源，覆盖新华网、中国新闻网、文旅部、国家文物局、中国文联、国家艺术基金、中国美协、中国艺术研究院、中国国家画院、故宫、国博、上博、清华艺博、央美美术馆、浙江美术馆、广东美术馆、荣宝斋、保利拍卖和佳士得中文等。
- 按事件合并重复转载，保留来源、发布时间和原文链接。
- 按展览、市场、文博、技法、艺术家、跨界、行业分类。
- 每条事件自动生成快讯、知识、互动三版发布文案。
- 下载 1080 × 1440 的竖版贴图 PNG，版式由程序生成。
- 六种真实图片风格：大字海报、文人纸墨、新闻简讯、展讯清单、深色问答、纯色格栅。
- 大都会艺术博物馆与克利夫兰艺术博物馆公版素材检索。
- 编辑助手、发布状态、发布数据和未来内容日历。
- 服务运行时每 15 分钟自动刷新，也可以手动刷新。
- 自动记录来源健康状态，单个来源失败不会拖垮整个页面。

## 本地启动

双击 `start.command`，或者在终端运行：

```bash
cd outputs/shuhua-radar
python3 server.py --open
```

默认地址：`http://127.0.0.1:8765`

如果 Pillow 未安装：

```bash
python3 -m pip install -r requirements.txt
```

## 手动刷新数据

```bash
python3 collector.py
```

## 生成每日书画日评

只预览，不写入备忘录：

```bash
python3 daily_editorial.py --no-notes
```

生成并写入 iCloud 备忘录的“书画贴图日更”文件夹：

```bash
python3 daily_editorial.py
```

图片输出到 `daily/YYYY-MM-DD/01-editorial.png`。安装每天 08:00 的定时任务：

```bash
python3 daily_editorial.py --install-schedule --run-time 08:00
```

任务失败后会在当天自动重试，并使用每日完成标记避免重复写入备忘录。macOS 后台任务不能直接读取 Documents 目录时，需要将运行副本放在 `~/Library/Application Support/ShuhuaRadar/` 再安装定时任务。

每日选稿会读取前一天的 `editorial.json`，按事件编号、标题和来源链接排除昨日内容，避免连续两天出现同一新闻。

## 生成可部署的静态站点

```bash
python3 build_static.py --output dist
```

`dist/` 可以直接部署到 GitHub Pages、Cloudflare Pages 或任意静态空间。仓库内已经带有 GitHub Actions 工作流，推送到 GitHub 并启用 Pages 后，每两小时自动更新一次。

## 开放馆藏 API 配置

本机配置：

```bash
cp art-sources.env.example .art-sources.env
# 编辑 .art-sources.env，填入需要启用的 Key 和开关
python3 build_static.py --output dist
```

`.art-sources.env` 已加入 `.gitignore`，不要提交到公开仓库。

GitHub Pages 配置：

1. 在仓库的 `Settings → Secrets and variables → Actions` 中添加 Secrets：
   - `SMITHSONIAN_API_KEY`
   - `HARVARD_ART_MUSEUMS_API_KEY`
2. 在 `Variables` 中添加：
   - `ENABLE_AIC_ART=true`
   - `ENABLE_ADDITIONAL_ART_PROVIDERS=true`
3. 重新运行 `Update Shuhua Radar` 工作流。

Secrets 用于保存 Key；Variables 用于保存开关。没有配置 Key 时，系统会继续使用大都会、克利夫兰和 Smithsonian 的限额接口。

## 编辑边界

- 自动摘要是压缩后的发布草稿，正式发布前必须打开原文核对事实、展期、人名和作品信息。
- 平台不抓取付费墙、不使用验证码绕过、不保存第三方作品图。
- 贴图使用程序生成的抽象水墨版式，避免直接使用新闻图片造成版权风险。
- “来源等级”和“可发布指数”只用于排序，不代表真实性概率。
