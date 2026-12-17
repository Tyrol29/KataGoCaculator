# 围棋助手后端 - 微信云托管 Dockerfile
# 引擎和权重在构建期下载（云托管「本地上传代码」限制 2MiB，权重不能随代码上传）
FROM python:3.12-slim

WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# KataGo CPU(Eigen AVX2) Linux 引擎：AVX2 在云容器 CPU 上可用，比通用版快 2-4 倍
# （之前的崩溃是 AppImage 缺 FUSE 导致，见下方 APPIMAGE_EXTRACT_AND_RUN，不是 AVX2 的问题）
# NJU 镜像站已下架 CPU 版构建，主源用 GitHub 官方（构建机可达），失败则回退 ghproxy 代理
ARG KATAGO_ZIP_URL=https://github.com/lightvector/KataGo/releases/download/v1.17.1/katago-v1.17.1-eigenavx2-linux-x64.zip
ARG KATAGO_ZIP_FALLBACK=https://ghproxy.net/https://github.com/lightvector/KataGo/releases/download/v1.17.1/katago-v1.17.1-eigenavx2-linux-x64.zip
RUN (curl -fSL --retry 3 -o /tmp/katago.zip "$KATAGO_ZIP_URL" \
 || curl -fSL --retry 3 -o /tmp/katago.zip "$KATAGO_ZIP_FALLBACK") \
 && unzip -q /tmp/katago.zip -d /opt/katago \
 && chmod +x /opt/katago/katago \
 && rm /tmp/katago.zip

# 权重：从 PyPI 的 KaTrain 包中提取 b18c384nbt（残差网络，CPU 上比 transformer 快得多）
# katagotraining.org 在国内构建环境不可达，PyPI 走阿里云镜像稳定
RUN pip download katrain --no-deps -i https://mirrors.aliyun.com/pypi/simple/ -d /tmp/katrain -q \
 && python -c "import zipfile,glob; z=zipfile.ZipFile(glob.glob('/tmp/katrain/*.whl')[0]); \
    n=[x for x in z.namelist() if x.endswith('.bin.gz')][0]; \
    open('/opt/katago/model.bin.gz','wb').write(z.read(n))" \
 && rm -rf /tmp/katrain

# HumanSL 人类风格模型（段位模式用，94.5MB，仅 GitHub 官方发布页有）
ARG KATAGO_HUMAN_MODEL_URL=https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz
ARG KATAGO_HUMAN_MODEL_FALLBACK=https://ghproxy.net/https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz
RUN curl -fSL --retry 3 -o /opt/katago/humanv0.bin.gz "$KATAGO_HUMAN_MODEL_URL" \
 || curl -fSL --retry 3 -o /opt/katago/humanv0.bin.gz "$KATAGO_HUMAN_MODEL_FALLBACK"

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt -i https://mirrors.aliyun.com/pypi/simple/

COPY main.py katago_engine.py analysis_cpu.cfg ./

ENV KATAGO_PATH=/opt/katago/katago \
    KATAGO_CONFIG=/app/analysis_cpu.cfg \
    KATAGO_MODEL=/opt/katago/model.bin.gz \
    APPIMAGE_EXTRACT_AND_RUN=1 \
    KATAGO_MAX_VISITS=300
# APPIMAGE_EXTRACT_AND_RUN=1：云托管容器无 FUSE 设备，AppImage 需解包运行
# KATAGO_MAX_VISITS=300：常驻实例无冷启动，300 访约在 2 核容器 30~50 秒内完成，
# 保证在云托管网关 60s 超时前返回；1 核容器遇超时前端会自动重试

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080"]
