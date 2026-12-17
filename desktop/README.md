# 围棋助手桌面版

这是一个紧凑的 Windows 桌面窗口，加载 Ubuntu 服务器上的围棋助手网页，由服务器上的 GPU KataGo 完成分析。窗口默认置顶，支持原生拖动和边缘缩放，最小尺寸为 200×200 像素。

## 构建便携版 exe

需要 Node.js 22 或更新版本。

```powershell
cd desktop
npm install
npm run build:win
```

生成文件：`desktop/dist/围棋助手-便携版.exe`

## 服务器配置

默认地址 `http://your-server-host:8080` 是占位值。首次启动会在 `%APPDATA%\GoAssistant\settings.json` 写入地址；请将 `serverUrl` 改为你自己的服务器地址。

也可以用参数临时指定地址：

```powershell
围棋助手-便携版.exe --server=http://服务器地址:8080
```

## 快捷键

- `Ctrl+Shift+G`：隐藏或显示窗口
- `Ctrl+Shift+T`：切换窗口置顶

窗口可通过标题栏移动、拖动边缘缩放。棋盘、按钮高度和文字会随窗口大小调整；窄窗时模式切换改为两列，按钮文本保持单行。顶部按钮用于切换对弈、自由摆棋、学习和死活题。

项目将 KataGo 源码作为 Git 子模块。克隆项目后执行 `git submodule update --init --recursive` 获取该依赖源码。
