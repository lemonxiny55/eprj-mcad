# `eprj-mcad` v0.2.0

> 面向嘉立创 EDA 专业版（EasyEDA Pro `.eprj3`）的 **双向 ECAD-MCAD 机电协同预检、外部 3D 外壳装配碰撞检测与参数化外壳生成工具**。
> 参赛赛道：「嘉立创 EDA AI 驱动硬件开发—工具生态热身赛（工具生态赛道）」
> 参赛话题：#嘉立创EDA AI生态热身赛

[![CI](https://img.shields.io/github/actions/workflow/status/lemonxiny55/eprj-mcad/ci.yml?branch=main&label=CI)](.github/workflows/ci.yml)
[![Version](https://img.shields.io/badge/Version-v0.2.0-6366f1.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-10b981.svg)](#快速体验)
[![TypeScript ESM](https://img.shields.io/badge/TypeScript-ESM-3178c6.svg)](#双向系统架构)
[![Deterministic 3D SAT](https://img.shields.io/badge/Engine-BVH%20%2B%2013--Axis%20SAT-0ea5e9.svg)](#双向核心能力)
[![MCP Ready](https://img.shields.io/badge/MCP-3%20Tools%20stdio-8b5cf6.svg)](#mcp-server-接入)
[![Bilibili Demo](https://img.shields.io/badge/Demo-Bilibili%201080p-fb7299.svg)](https://b23.tv/24HJhM3)

🎬 **1080p 演示视频（Bilibili）**：[免导出STEP！嘉立创EDA 3D外壳生成+多STL穿模检测工具 eprj-mcad](https://b23.tv/24HJhM3)

---

## 快速体验

三行命令完成全量验证、启动 3D 干涉可视化工作台与导出可 3D 打印外壳：

```bash
npm install && npm run build && npm test && npm run verify
npx eprj-mcad preview examples/case-4-external-shell-collision --shell examples/case-4-external-shell-collision/external-shell-collision.stl
npx eprj-mcad shell examples/case-2-typec-sensor-shell -o out/sensor-case.stl --dxf out/sensor-case.dxf
```

---

## 实机界面预览

| 外部 STL 隐藏加强筋穿模高亮 + 3D 坐标标尺 | 真实工程分体上下壳自动合缝（Auto-Mate） |
| :---: | :---: |
| ![外部 STL 隐藏加强筋穿模高亮](docs/assets/case4-collision.png) | ![分体上下壳自动合缝](docs/assets/split-auto-mate.png) |
| BVH + 13 轴 SAT 精准命中 `CE1`（3.10mm）与 `J2`（1.10mm）局部穿模三角面 | 双独立原点 STL 自动识别分型面严丝合缝，0 壳体碰撞并定位 `USB1` 内缩 `-0.29mm` |

---

## 双向核心能力

在硬件研发中，PCB 与结构的装配干涉来自两个方向：
- **正向（ECAD → MCAD）**：PCB 电学全通但螺帽压碎 0603/SOT-23、Type-C 内缩顶壳、电解电容超高，且每次改板都要重复手绘 3D 打印保护壳与接口开孔。
- **反向（MCAD → ECAD）**：结构工程师用 SolidWorks / Fusion / Blender 给出一版现成单壳或分体上下壳（`.stl`），内部加强筋、凸台或低矮顶盖是否会顶到板上的电解电容、排母或板框？靠肉眼或粗包围盒难以排查。

`eprj-mcad` **完全基于确定性计算几何算法**（无需大模型即可毫秒级稳定运行），原生解析 `.eprj3` / `.epcb2`，在一个工具内打通 **「正向参数化外壳生成」+「反向多 STL 装配检测与分体自动合缝」** 双向闭环：

- **确定性正向规则**：M2/M2.5/M3/M4 螺帽禁布区（含最小避让位移向量）、板边接插件法向与内缩顶壳校验、内腔限高与板框包络检查。
- **水密参数化外壳**：基于凹/凸异形板框 1:1 平行外扩生成无 T 型接缝的严格 2-流形底壳，带定位螺丝柱与接口开孔，一键导出 Binary/ASCII `.stl` 与 AutoCAD R12 `.dxf`。
- **真实 3D 网格碰撞（BVH + 13 轴 SAT）**：支持导入单个或多个外部 `.stl`（Binary / ASCII），毫秒级检出实际穿模的三角面索引、碰撞中心与最大侵入深度。
- **分体上下壳自动合缝（Auto-Mate）**：当同时加载 2 个独立导出原点且 Z 包络重叠率 `> 50%` 的分体外壳时，自动识别底壳/上壳并提取外轮廓分型面 `bottomRimZ` / `topRimZ` 严丝合缝贴合，支持 `合缝间隙 (mm)` 微调与 `--keep-relative` 一键切换。
- **WebGL 3D 交互工作台**：双模式 Tab 切换、多 STL 拖拽追加/显隐/独立微调/删除、**局部穿模三角面亮红描边高亮**、**3D 位号丝印标签开关**（仅冲突器件 / 全部 / 关闭）与 **碰撞点 3D 坐标 + 侵入深度标尺**。

---

## 双向系统架构

```mermaid
flowchart LR
    A[".eprj3 / .epcb2 工程"] --> B["@eprj-mcad/parser<br/>最终一致性日志归并 + 几何解码"]
    A2[".board.json / 可插拔 Adapter"] --> B
    B --> C["BoardGeometry IR (mm, Y-up, CCW)"]

    EXT["外部 3D 外壳 .STL<br/>(单壳 / 分体多壳 Binary & ASCII)"] --> S["@eprj-mcad/enclosure<br/>parseStl + Auto-Align + 分体 Auto-Mate"]

    C --> E["@eprj-mcad/enclosure (正向)<br/>多边形外扩 + 水密 2-流形网格"]
    C & S --> R["@eprj-mcad/rules<br/>螺帽禁布 / 板边接口 / 限高<br/>+ BVH & 13轴 SAT 3D 网格碰撞"]

    E --> OUT1["二进制/ASCII .STL + R12 .DXF"]
    R --> OUT2["CLI 文本 / JSON 碰撞报告"]
    C & R & E & S --> V["@eprj-mcad/viewer<br/>双模式 Three.js 3D 工作台<br/>局部穿模亮红 + 3D 位号与坐标标尺"]
    R & E --> M["eprj-mcad mcp<br/>3 个 AI Agent 工具"]
```

### 模块职责

| Workspace 包 | 正向能力（ECAD → MCAD） | 反向能力（MCAD → ECAD） |
| --- | --- | --- |
| [`packages/parser`](packages/parser) | 原生解析 `.eprj3`/`.epcb2`（`\|\|` 日志最终一致性归并、`BOARD`/`POLY`/`LINE`/`ARC` 板框、`LAYER_PHYS` 板厚、`PAD`/`BOSS` 安装孔、`COMPONENT`+`ATTR` 三级封装包络），详见 [docs/EPRJ3_MAPPING.md](docs/EPRJ3_MAPPING.md) | 为 3D OBB 与异形板框实体碰撞提供精确 mm 级 `BoardGeometry` IR |
| [`packages/enclosure`](packages/enclosure) | 凸/凹多边形 1:1 平行外扩、无 T 型接缝封闭 2-流形底壳与螺丝柱、窗型/U 型接口开孔、Binary/ASCII `.stl` 与 AutoCAD R12 `.dxf` 导出 | `parseStl()` 兼容 Binary/ASCII STL；`transformMesh()` 刚体旋转平移；`computeAutoAlignTransform()` 内底面/螺丝柱自动落位；`computeSplitShellAutoMate()` 分体上下壳角色识别与分型面自动合缝 |
| [`packages/rules`](packages/rules) | ① 螺帽禁布区（精确 2D OBB-圆 + 最小避让位移）；② 板边接口法向/内缩顶壳检查；③ 内腔限高与板框包络检查 | `EXTERNAL_SHELL_COLLISION`：自顶向下 AABB-BVH 空间剪枝 + 13 轴 SAT 3D 三角面 vs 器件 OBB & 凹多边形 PCB 板体联合碰撞，输出侵入深度、碰撞中心、`collidingTriangleIndices`、所属文件名与避让方向 |
| [`packages/viewer`](packages/viewer) | 本地 Vite + Three.js 3D PCB/器件/红色干涉区预览（点击聚焦）、透明参数化外壳叠加与 `.stl`/`.dxf` 下载、3D 位号丝印标签开关与碰撞坐标标记 | 顶部双 Tab 切换 **「外部 STL 装配检测」**：多 STL 拖拽/追加上传、单壳显隐/独立微调/删除、**「分体自动合缝」/「保持原始坐标」** 切换与合缝间隙微调、局部碰撞三角面亮红描边高亮 |
| [`packages/cli`](packages/cli) | `check`、`shell`、`preview`、`mcp`（`check_mechanical_interference`、`generate_enclosure_stl`） | `check` / `preview` 支持多 `--shell` 路径、`--auto-mate` / `--keep-relative` / `--seam-gap`、`--offset`、`--rot`、`--clearance`；MCP 提供 `check_external_shell_interference` |

---

## CLI 使用示例

### 1. 正向机电预检与外壳导出

```bash
# 机电预检（螺帽禁布 / 板边接口 / 限高），支持 --json 机器可读输出
npx eprj-mcad check examples/case-1-screw-collision
npx eprj-mcad check examples/case-1-screw-collision/fixed --json

# 导出水密可 3D 打印外壳 (.stl) 与二维开孔图纸 (.dxf)
npx eprj-mcad shell examples/case-2-typec-sensor-shell \
  -o out/sensor-case.stl \
  --dxf out/sensor-case.dxf

# 启动 3D 可视化工作台（正向模式）
npx eprj-mcad preview examples/case-2-typec-sensor-shell --port 4173
```

### 2. 反向外部 STL 装配检测与分体自动合缝

```bash
# 单个外部 STL 装配碰撞检测（自动粗对齐，碰撞返回退出码 1，通过返回 0）
npx eprj-mcad check examples/case-4-external-shell-collision \
  --shell examples/case-4-external-shell-collision/external-shell-collision.stl \
  --clearance 0.2

# 校验修正版外部外壳（0 碰撞通过）
npx eprj-mcad check examples/case-4-external-shell-collision \
  --shell examples/case-4-external-shell-collision/external-shell-fixed.stl

# 多 STL 分体上下壳联合检测（双壳原始 Z 重叠 > 50% 时默认自动触发 Auto-Mate 合缝）
npx eprj-mcad check <your-board.eprj3> \
  --shell <bottom_case.stl> \
  --shell <top_case.stl> \
  --seam-gap 0

# 如需保留 CAD 原始相对坐标，使用 --keep-relative；也可配合 --offset / --rot 验证姿态
npx eprj-mcad check <your-board.eprj3> \
  --shell <bottom_case.stl> \
  --shell <top_case.stl> \
  --keep-relative --offset 0,0,0 --rot 0,0,0

# 启动 3D 工作台并直接预加载多壳 STL（支持局部穿模亮红 + 丝印位号 + 坐标标尺）
npx eprj-mcad preview examples/case-4-external-shell-collision \
  --shell examples/case-4-external-shell-collision/external-shell-collision.stl \
  --port 4176
```

---

## MCP Server 接入

在支持 Model Context Protocol 的 AI 客户端（如 Antigravity、Claude Desktop、Cursor 等）中添加 stdio 服务配置：

```json
{
  "mcpServers": {
    "eprj-mcad": {
      "command": "npx",
      "args": ["eprj-mcad", "mcp"]
    }
  }
}
```

### 暴露工具与参数示例

| 工具名 | 功能说明 | 典型调用参数 |
| --- | --- | --- |
| `check_mechanical_interference` | 正向确定性机电预检（螺帽禁布 / 板边接口 / 限高包络） | `{ "projectPath": "examples/case-1-screw-collision", "maxHeightMm": 12 }` |
| `generate_enclosure_stl` | 正向生成水密 2-流形 `.stl` 外壳与可选 `.dxf` 开孔图 | `{ "projectPath": "examples/case-2-typec-sensor-shell", "outputStlPath": "out/case.stl", "outputDxfPath": "out/case.dxf" }` |
| `check_external_shell_interference` | 反向外部单/多 `.stl` 3D 装配碰撞检测（支持自动对齐与分体 Auto-Mate） | `{ "projectPath": "examples/case-4-external-shell-collision", "shellStlPath": "examples/case-4-external-shell-collision/external-shell-collision.stl", "clearanceMm": 0.2, "autoMate": true, "seamGapMm": 0 }` |

---

## 4 个内置赛事验收案例对比

所有内置案例的 `.epcb2` 源码均通过嘉立创 EDA 官方 `validate-source.js` 零错误校验（`ok: true, error: 0, warning: 0`），运行 `npm run verify` 可一键复现全部结果：

| 案例目录 | 方向 | 板卡 / 外壳特征 | 预检与 3D 碰撞验证结果 | 几何输出与自检 |
| --- | --- | --- | --- | --- |
| [`examples/case-1-screw-collision`](examples/case-1-screw-collision) | 正向 | 60×40mm 矩形板，4×M3 孔，`C1(0603)`、`U1(SOT-23)` 撞螺帽 + `fixed/` 对照版 | 原版 **FAIL（2 Error）**并给出最小平移向量；`fixed/` **PASS（0 Error）** | 修复版导出水密 `.stl` + `.dxf`（4×M3 螺丝柱 + Type-C 开孔） |
| [`examples/case-2-typec-sensor-shell`](examples/case-2-typec-sensor-shell) | 正向 | 52×34mm R2 圆角板，4×M2 孔，Type-C + 侧按开关 + OLED 4P 排母 | **PASS（0 Error, 0 Warn）** | 导出水密 `.stl`（1612 面，4×M2 螺丝柱，2 处精准开孔）+ `.dxf` |
| [`examples/case-3-complex-board`](examples/case-3-complex-board) | 正向 | 7 顶点倒角 L 型凹多边形，3×M3 + 2×M2.5，高矮混排 + 内缩 Type-C | 12mm 限高下 **FAIL（3 Error）**：`CE1`/`L1` 超高 + `J1` 内缩顶壳 | 7 顶点凹多边形导出严格水密 2-流形 `.stl`（1212 面，5 螺丝柱）+ `.dxf` |
| [`examples/case-4-external-shell-collision`](examples/case-4-external-shell-collision) | 反向 | 56×38mm 控制板（`CE1` 10.5mm + `J2` 8.5mm）配带内部加强筋的外部 `.stl` 壳体（外包络高 18.5mm） | 碰撞版 `external-shell-collision.stl` **FAIL（2 Error）**：精确命中 `CE1` 与 `J2` 的局部加强筋三角面；修正版 `external-shell-fixed.stl` **PASS（0 碰撞面）** | BVH + 13 轴 SAT 毫秒级完成，Web 3D 视口局部穿模三角面亮红高亮 |

---

## Roadmap（当前能力边界与后续规划）

> **当前版本边界说明**：为保证毫秒级确定性计算与零外部 CAD 内核依赖，当前碰撞检测基于解析 `.eprj3`/`.epcb2` 得到的器件 **3D OBB 包络**（封装实测/属性尺寸/内置高度查表）与外部外壳三角网格执行精确 SAT 相交；分体自动合缝当前主要针对「底壳 + 上壳」双体分型面场景。

后续规划按优先级推进：
- [ ] **叠加真实 PCB 3D 网格高精度复核**：支持导入由 EDA 导出的真实板卡 + 器件 3D 网格（STEP / WRL / OBJ / STL），在 OBB 初筛后对异形器件（弯排针、倾斜微动开关、异形屏蔽罩、倒角电解电容）执行 Triangle-vs-Triangle 实体网格复核，消除异形包络保守误报。
- [ ] **多体自定义装配（Multi-Body Assembly）**：从双壳分体合缝扩展至 3 个及以上结构件（如底壳 + 中框 + 上盖 + 独立按键帽 / 导光柱 / 电池盖），支持参考面点选配对、层级联动变换与装配配置保存。
- [ ] **工程化结构特征与 STEP 导出**：正向参数化外壳补充卡扣、热熔螺母盲孔、散热格栅及 STEP（AP214/AP242）B-Rep 实体导出，方便导入 SolidWorks / Fusion 二次精修。
- [ ] **跨 EDA 可插拔 Adapter 生态**：基于已有 `BoardAdapter` 接口扩展 KiCad（`.kicad_pcb`）等格式解析，复用同一套规则与 3D 装配检测管线。

---

## 相关文档与开源协议

- `.eprj3` / `.epcb2` 官方字段映射表与可插拔 Adapter 说明：[docs/EPRJ3_MAPPING.md](docs/EPRJ3_MAPPING.md)
- 赛事目标验收表与双向实测矩阵：[ACCEPTANCE.md](ACCEPTANCE.md)
- 开源协议：[MIT License](LICENSE)
