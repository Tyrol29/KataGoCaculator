# 围棋助手（GoAssistant）

自由摆棋 + KataGo AI 分析最佳下一手的微信小程序。

## 项目结构
```
├── KataGo/        # KataGo 源码（参考，来自 github.com/lightvector/KataGo）
├── engine/        # 本地引擎与权重（不入库）
│   ├── opencl-win/katago.exe        # v1.17.1 OpenCL Windows 版
│   ├── opencl-win/analysis.cfg      # 本地分析配置（GTX 1650）
│   ├── opencl-win/b10-transformer.bin.gz  # b10c384h6nbttflrs 权重
│   ├── katago-eigenavx2-linux.zip   # 云托管构建用的 Linux CPU 版（备份）
│   └── b10-transformer.bin.gz       # 权重原件（备份）
├── server/        # 后端服务（FastAPI + KataGo analysis engine）
│   ├── main.py            # POST /analyze, GET /health
│   ├── katago_engine.py   # KataGo 子进程封装（JSON 协议）
│   ├── analysis_cpu.cfg   # 云托管 CPU 配置
│   ├── Dockerfile         # 云托管部署
│   └── DEPLOY.md          # 部署指南
└── miniprogram/   # 微信小程序前端
    └── pages/board/       # 棋盘页：摆棋 + AI 分析
```

KataGo 源码以 Git 子模块引用。克隆后运行 `git submodule update --init --recursive` 获取源码。

## 本地开发

### 1. 启动后端（需 Python 3.10+）
```bash
pip install -r server/requirements.txt -i https://mirrors.aliyun.com/pypi/simple/
cd server && python -m uvicorn main:app --host 127.0.0.1 --port 8080
```
首次启动 KataGo 会做 OpenCL 调优，耗时数分钟（之后有缓存，秒启）。

验证：
```bash
curl http://127.0.0.1:8080/health
curl -X POST http://127.0.0.1:8080/analyze -H "Content-Type: application/json" \
  -d '{"stones":[{"color":"B","move":"Q16"}],"nextPlayer":"W","maxVisits":200}'
```

### 2. 运行小程序
1. 微信开发者工具导入 `miniprogram/`（替换 `project.config.json` 中的 appid 为你的）。
2. 详情 → 本地设置 → 勾选「不校验合法域名」。
3. 棋盘页自由摆子，点「AI 分析」。

## 发布
见 [server/DEPLOY.md](server/DEPLOY.md)（微信云托管，免域名备案）。

## 技术要点
- KataGo analysis engine JSON 协议：摆棋局面用 `initialStones` + `initialPlayer`，
  见 `KataGo/docs/Analysis_Engine.md`。
- 权重：本地 GPU 用 v1.17 新增的 b10c384h6nbttflrs transformer 小模型（单位算力强）；
  云端 CPU 用 b18c384nbt 残差网络（transformer 在 CPU 上太慢），构建期从 PyPI KaTrain 包提取。
- 段位模式：加载 HumanSL 人类风格模型（`humanv0.bin.gz`），通过查询参数
  `overrideSettings.humanSLProfile = rank_20k ~ rank_9d` 模拟各水平人类棋手下法；
  胜率/目差仍由主模型计算。接口参数 `rank`（如 `5k`/`1d`/`9d`，不传为 AI 最强）。
- 胜率/目差均为**黑方视角**（`reportAnalysisWinratesAs = BLACK`）。
