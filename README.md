# `eprj-mcad` v0.3.0

> 面向嘉立创 EDA 专业版（EasyEDA Pro `.eprj3`）的 **真实多材质 3D 器件实模加载、双向 ECAD-MCAD 机电协同预检、外部多 STL 装配碰撞检测与参数化外壳生成工具**。
> 参赛赛道：「嘉立创 EDA AI 驱动硬件开发—工具生态热身赛（工具生态赛道）」
> 参赛话题：#嘉立创EDA AI生态热身赛

[![CI](https://img.shields.io/github/actions/workflow/status/lemonxiny55/eprj-mcad/ci.yml?branch=main&label=CI)](.github/workflows/ci.yml)
[![Version](https://img.shields.io/badge/Version-v0.3.0-6366f1.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-10b981.svg)](#快速体验)
[![TypeScript ESM](https://img.shields.io/badge/TypeScript-ESM-3178c6.svg)](#双向系统架构)
[![Deterministic 3D SAT](https://img.shields.io/badge/Engine-BVH%20%2B%20Tri--Tri%20SAT-0ea5e9.svg)](#双向核心能力)
[![MCP Ready](https://img.shields.io/badge/MCP-3%20Tools%20stdio-8b5cf6.svg)](#mcp-server-接入)
[![Bilibili Demo](https://img.shields.io/badge/Demo-Bilibili%201080p-fb7299.svg)](https://b23.tv/8xItoIt)

🎬 **1080p 演示视频（Bilibili）**：[从0实测！嘉立创EDA真实3D器件渲染+AI驱动外壳生成与穿模检测 eprj-mcad v0.3.0](https://b23.tv/8xItoIt)

---

## 快速体验

三行命令完成全量验证、纯离线启动内置真实 3D 器件装配工作台与导出可 3D 打印外壳：

```bash
npm install && npm run build && npm test && npm run verify
npx eprj-mcad preview examples/case-4-external-shell-collision --offline --shell examples/case-4-external-shell-collision/external-shell-collision.stl
npx eprj-mcad shell examples/case-2-typec-sensor-shell --offline -o out/sensor-case.stl --dxf out/sensor-case.dxf
```

---

## 实机界面预览（v0.3.0 真实多材质 3D 器件渲染）

| 真实工程 35/35 器件多材质 3D 全景（LCSC 实模 + PBR） | Type-C 屏蔽壳 & STM32 翼形引脚 1:1 焊盘对准特写 |
| :---: | :---: |
| ![真实工程多材质 3D 全景](docs/assets/real3d-iso-overview.png) | ![Type-C 与 STM32 局部特写](docs/assets/real3d-closeup-usbc-stm32.png) |
| 零外链 `RoomEnvironment` PBR 光照渲染金属 Type-C、5 颗机械轴、STM32 与 4P 排针，左侧实时展示 `modelSource`、实测 `W×D`、板顶高度与穿板下探深度 | `USB1` 不锈钢外壳（含激光丝印）、`U1` LQFP-48 48 根弯曲引脚与 `U3` SOT-23-5 逐脚对准 ENIG 沉金焊盘 |

| 纯离线内置 `case-4` 实模 + 外部 STL 加强筋穿模精检 | 真实工程分体上下壳自动合缝（Auto-Mate） |
| :---: | :---: |
| ![纯离线内置 case-4 外部 STL 穿模检测](docs/assets/case4-collision.png) | ![分体上下壳自动合缝](docs/assets/split-auto-mate.png) |
| 离线内置 `examples/models/` 100% 命中真实圆柱电解电容 `CE1` 与 4P 排母 `J2`，二级 Tri-vs-Tri SAT 精准命中 91 个加强筋穿模面 | 双独立原点分体上下壳自动识别分型面严丝合缝，清晰定位机械轴卡扣 1.00mm 过盈接触与板边 Type-C 落位 |

---

## 双向核心能力

在硬件研发中，PCB 与结构的装配干涉来自两个方向：
- **正向（ECAD → MCAD）**：PCB 电学全通但螺帽压碎 0603/SOT-23、Type-C 内缩顶壳、电解电容超高或通孔针脚穿板顶底壳，且每次改板都要重复手绘 3D 打印保护壳与接口开孔。
- **反向（MCAD → ECAD）**：结构工程师用 SolidWorks / Fusion / Blender 给出单壳或分体上下壳（`.stl`），内部加强筋、凸台或轴孔卡扣是否与真实器件（圆柱电容、异形接插件、机械轴、弯排针）穿模？仅靠矩形占位块无法反映真实尺寸、高度与局部台阶轮廓。

`eprj-mcad` **完全基于确定性计算几何算法**（无需大模型即可毫秒级稳定运行），原生解析 `.eprj3` / `.epcb2`，在 `v0.3.0` 中打通 **「真实 3D 器件模型解析 → 正向机电预检与外壳生成 → 反向多 STL 实体网格精确碰撞」** 全链路闭环：

- **四级确定性 3D 器件实模解析（v0.3.0）**：
  1. **项目本地 `models/` 与 `--models-dir`**（含仓库内置 `examples/models/` 15 款多材质 `.obj`，100% 纯离线即开即用）；
  2. **本地磁盘缓存 `~/.eprj-mcad/models-cache/`**（按模型 UUID / LCSC 编号持久化复用）；
  3. **立创公开 `.obj` 自动拉取**（默认开启，内置并发上限 4 + 6s 单请求超时，可通过 `--offline` 一键禁用网络）；
  4. **程序化多材质 3D 降级模型**（任何离线或无 3D 资产器件均优雅降级，绝不阻塞主流程）。
- **实模精确高度与穿板针脚提取（v0.3.0）**：完整解码 `.epcb2` `DEVICE` 段的 `3D Model`、`3D Model Transform`（9 元组 mil/deg 与 `v2:` 4×4 矩阵），直接从变换后的真实 3D 网格提取 `widthMm × depthMm`、板顶高度 `topHeightMm`、通孔/底面器件穿板下探深度 `bottomProtrusionMm` 与板边接口真实外探量，并在 CLI / MCP JSON 中显式输出 `modelLoadingStats` 与每颗器件的 `heightSource` / `modelSource`。
- **两阶段 BVH + Tri-vs-Tri SAT 实体碰撞（v0.3.0）**：第一阶段 AABB-BVH + 13 轴 OBB 快速粗筛，第二阶段对加载了真实 `.obj` 的器件执行 **3D Triangle-vs-Triangle SAT + 3D 最小距离复核**（> 5,000 面高模自动构建保守体素表面碰撞代理，视觉网格 100% 无损保真），消除矩形包络在台阶/圆柱处的保守误报；支持 `--obb-only` 一键退回纯 OBB 模式对比验证。
- **分体上下壳自动合缝（Auto-Mate）**：当同时加载 2 个独立导出原点且 Z 包络重叠率 `> 50%` 的分体外壳时，自动识别底壳/上壳并提取外轮廓分型面 `bottomRimZ` / `topRimZ` 严丝合缝贴合，支持 `合缝间隙 (mm)` 微调与 `--keep-relative` 一键切换。
- **水密参数化外壳生成**：基于凹/凸异形板框 1:1 平行外扩生成无 T 型接缝的严格 2-流形底壳，带定位螺丝柱与接口开孔，一键导出 Binary/ASCII `.stl` 与 AutoCAD R12 `.dxf`。
- **WebGL 3D 交互工作台**：零外链 `RoomEnvironment` PBR 环境反射、`/api/models/:assetKey` 紧凑二进制 `E3DM` 流式下发并按 `assetKey` 复用共享 GPU `BufferGeometry`、ENIG 沉金实焊盘、器件点击拾取与实测详情面板、底栏「真实 3D / 线框包络」「底视」「丝印标签」「碰撞坐标标记」一键切换。

---

## 双向系统架构

```mermaid
flowchart LR
    A[".eprj3 / .epcb2 工程"] --> B["@eprj-mcad/parser<br/>日志归并 + DEVICE 3D Transform 解码<br/>4 级 OBJ 解析器 + 保守体素碰撞代理"]
    M3D["本地 models/ · 磁盘缓存 · LCSC 公开 OBJ"] --> B
    B --> C["BoardGeometry IR (mm, Y-up, CCW)<br/>含真实 topHeight / bottomProtrusion / pads / modelAssets"]

    EXT["外部 3D 外壳 .STL<br/>(单壳 / 分体多壳 Binary & ASCII)"] --> S["@eprj-mcad/enclosure<br/>parseStl + Auto-Align + 分体 Auto-Mate"]

    C --> E["@eprj-mcad/enclosure (正向)<br/>多边形外扩 + 水密 2-流形网格"]
    C & S --> R["@eprj-mcad/rules<br/>螺帽禁布 / 板边接口 / 顶底限高<br/>+ 两阶段 BVH & Tri-vs-Tri SAT 实体碰撞"]

    E --> OUT1["二进制/ASCII .STL + R12 .DXF"]
    R --> OUT2["CLI 文本 / JSON 报告 (含 modelLoadingStats)"]
    C & R & E & S --> V["@eprj-mcad/viewer<br/>E3DM 二进制复用 + RoomEnvironment PBR<br/>局部穿模亮红 + 3D 位号与坐标标尺"]
    R & E --> M["eprj-mcad mcp<br/>3 个 AI Agent 工具"]
```

### 模块职责

| Workspace 包 | 正向能力（ECAD → MCAD） | 反向与 3D 实模能力（MCAD ↔ ECAD） |
| --- | --- | --- |
| [`packages/parser`](packages/parser) | 原生解析 `.eprj3`/`.epcb2`（`\|\|` 日志最终一致性归并、`BOARD`/`POLY`/`LINE`/`ARC` 板框、`LAYER_PHYS` 板厚、`PAD`/`BOSS` 安装孔与沉金实焊盘），详见 [docs/EPRJ3_MAPPING.md](docs/EPRJ3_MAPPING.md) | 解析 `DEVICE` 3D 绑定与 `3D Model Transform`、嘉立创内联 MTL `.obj`（兼容 `d 0.0` 透明反转与标准 Wavefront）、4 级 `Model3DResolver`、提取精确 `topHeightMm`/`bottomProtrusionMm` 与 `modelLoadingStats` |
| [`packages/enclosure`](packages/enclosure) | 凸/凹多边形 1:1 平行外扩、无 T 型接缝封闭 2-流形底壳与螺丝柱、窗型/U 型接口开孔、Binary/ASCII `.stl` 与 AutoCAD R12 `.dxf` 导出 | `parseStl()` 兼容 Binary/ASCII STL；`transformMesh()` 刚体旋转平移；`computeAutoAlignTransform()` 自动落位；`computeSplitShellAutoMate()` 分体上下壳角色识别与分型面自动合缝 |
| [`packages/rules`](packages/rules) | ① 螺帽禁布区（精确 2D OBB-圆 + 偏心中心 + 最小避让位移）；② 板边接口真实外探与法向对齐校验；③ 顶面限高 + 通孔针脚/底层穿板下探限高检查 | `EXTERNAL_SHELL_COLLISION`：两阶段 AABB-BVH + OBB 初筛 + **真实 3D 网格 Tri-vs-Tri SAT 精检**（支持 `--obb-only` 对比切换），输出侵入深度、碰撞中心、`collidingTriangleIndices`、所属文件名与避让方向 |
| [`packages/viewer`](packages/viewer) | 本地 Vite + Three.js 3D 工作台、透明参数化外壳叠加与 `.stl`/`.dxf` 下载、器件点击实测详情面板、「真实 3D / 线框包络」与「底视」快捷视角 | `GET /api/models/:assetKey` 二进制 `E3DM` 下发 + 共享 GPU `BufferGeometry` + `RoomEnvironment` PBR；多 STL 拖拽/显隐/微调/删除、Auto-Mate 合缝与局部碰撞三角面亮红描边高亮 |
| [`packages/cli`](packages/cli) | `check`、`shell`、`preview`、`mcp`（`check_mechanical_interference`、`generate_enclosure_stl`），支持 `--offline`、`--models-dir`、`--cache-dir`、`--obb-only` | `check` / `preview` 支持多 `--shell` 路径、`--auto-mate` / `--keep-relative` / `--seam-gap`、`--offset`、`--rot`、`--clearance`；MCP 提供 `check_external_shell_interference` 并输出 `modelLoadingStats` |

---

## CLI 使用示例与新增参数说明

### 1. 正向机电预检与外壳导出

```bash
# 机电预检（螺帽禁布 / 板边接口 / 顶底限高），--json 显式汇总 modelLoadingStats 与每颗器件实测高度
npx eprj-mcad check examples/case-1-screw-collision --offline
npx eprj-mcad check examples/case-1-screw-collision/fixed --offline --json

# 导出水密可 3D 打印外壳 (.stl) 与二维开孔图纸 (.dxf)
npx eprj-mcad shell examples/case-2-typec-sensor-shell --offline \
  -o out/sensor-case.stl \
  --dxf out/sensor-case.dxf

# 启动 3D 可视化工作台（真实工程自动拉取并缓存 LCSC 3D .obj 模型）
npx eprj-mcad preview <your-board.eprj3> --port 4173
```

### 2. 反向外部 STL 装配检测、离线实模与 `--obb-only` 选项

```bash
# 纯离线使用内置 examples/models/ 实模执行二级 Tri-vs-Tri SAT 碰撞检测
npx eprj-mcad check examples/case-4-external-shell-collision \
  --offline \
  --shell examples/case-4-external-shell-collision/external-shell-collision.stl \
  --clearance 0.2

# 指定自定义本地 .obj 模型目录或切换纯 OBB 包络对比验证
npx eprj-mcad check <your-board.eprj3> \
  --models-dir ./my-3d-models \
  --shell <external-case.stl> \
  --obb-only

# 多 STL 分体上下壳联合检测（双壳原始 Z 重叠 > 50% 时默认自动触发 Auto-Mate 合缝）
npx eprj-mcad check <your-board.eprj3> \
  --shell <bottom_case.stl> \
  --shell <top_case.stl> \
  --seam-gap 0

# 启动 3D 工作台并预加载多壳 STL（自动加载真实多材质 3D 器件 + 局部穿模亮红 + 坐标标尺）
npx eprj-mcad preview examples/case-4-external-shell-collision \
  --offline \
  --shell examples/case-4-external-shell-collision/external-shell-collision.stl \
  --port 4176
```

### 常用 3D 模型与碰撞控制参数

| CLI 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--offline` | `false` | 禁用 LCSC 在线 `.obj` 拉取，仅使用项目本地 `models/`、`--models-dir`、本地缓存与程序化 3D 降级模型（适合离线/CI/赛事评审环境） |
| `--models-dir <dir>` | 无 | 额外指定本地 `.obj` 模型目录（按 `<3D Model UUID>.obj` / `<LCSC 编号>.obj` / `<封装名>.obj` 匹配） |
| `--cache-dir <dir>` | `~/.eprj-mcad/models-cache` | 指定在线拉取 LCSC `.obj` 的持久化缓存目录（亦可通过环境变量 `EPRJ_MCAD_CACHE_DIR` 配置） |
| `--obb-only` | `false` | 强制外部 STL 碰撞仅使用 13 轴 OBB 包络检测，跳过真实 3D 网格二级 Tri-vs-Tri SAT 精检（用于性能或保守包络对比） |
| `--auto-mate` / `--keep-relative` | 自动判断 | 多壳原始 Z 重叠 > 50% 时自动启用分体分型面合缝；`--keep-relative` 强制保留 CAD 原始相对坐标 |

### JSON 报告中的 `modelLoadingStats` 与实测尺寸字段

使用 `eprj-mcad check --json` 或调用 MCP 工具时，输出结构均显式包含 3D 模型加载统计与逐器件实测尺寸：

```json
{
  "modelLoadingStats": {
    "totalComponents": 7,
    "uniqueAssets": 7,
    "localObj": 7,
    "lcscObj": 0,
    "edaCliObj": 0,
    "procedural": 0,
    "box": 0,
    "failedFetches": 0
  },
  "components": [
    {
      "designator": "CE1",
      "footprint": "CAP-ELEC-10x10.5",
      "widthMm": 10,
      "depthMm": 10,
      "topHeightMm": 10.5,
      "bottomProtrusionMm": 0,
      "sizeSource": "3d-model",
      "heightSource": "3d-model",
      "modelSource": "local-obj"
    }
  ]
}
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
| `check_mechanical_interference` | 正向确定性机电预检（螺帽禁布 / 板边接口 / 顶底限高），返回 `modelLoadingStats` 与逐器件实测尺寸 | `{ "projectPath": "examples/case-1-screw-collision", "maxHeightMm": 12, "offline": true }` |
| `generate_enclosure_stl` | 正向生成水密 2-流形 `.stl` 外壳与可选 `.dxf` 开孔图 | `{ "projectPath": "examples/case-2-typec-sensor-shell", "outputStlPath": "out/case.stl", "outputDxfPath": "out/case.dxf", "offline": true }` |
| `check_external_shell_interference` | 反向外部单/多 `.stl` 3D 实体网格装配碰撞检测（支持自动对齐、分体 Auto-Mate、`offline`、`modelsDir`、`obbOnly`） | `{ "projectPath": "examples/case-4-external-shell-collision", "shellStlPath": "examples/case-4-external-shell-collision/external-shell-collision.stl", "clearanceMm": 0.2, "offline": true }` |

---

## 4 个内置赛事验收案例对比（100% 离线实模）

仓库内置 [`examples/models/`](examples/models)（15 款轻量多材质 `.obj` 器件模型，共 121.2 KB），全部 5 份 `.epcb2` 均嵌入规范 `DEVICE` 3D 绑定并通过嘉立创 EDA 官方 `validate-source.js` 零错误校验（`ok: true, error: 0, warning: 0`）。运行 `npm run verify` 可在纯离线环境下复现全部结果：

| 案例目录 | 方向 | 离线 3D 实模命中 | 板卡 / 外壳特征 | 预检与 3D 碰撞验证结果 |
| --- | --- | --- | --- | --- |
| [`examples/case-1-screw-collision`](examples/case-1-screw-collision) | 正向 | **6/6 `local-obj`**（+ `fixed/` 6/6） | 60×40mm 矩形板，4×M3 孔，`C1(0603)`、`U1(SOT-23)` 撞螺帽 + `fixed/` 对照版 | 原版 **FAIL（2 Error）**并给出最小平移向量；`fixed/` **PASS（0 Error）**并导出水密 `.stl` + `.dxf` |
| [`examples/case-2-typec-sensor-shell`](examples/case-2-typec-sensor-shell) | 正向 | **9/9 `local-obj`** | 52×34mm R2 圆角板，4×M2 孔，金属 Type-C + 侧按开关（实模推杆 `+0.80mm`）+ OLED 4P 排母 | **PASS（0 Error, 0 Warn）**，导出水密 `.stl`（1612 面，4×M2 螺丝柱，2 处精准开孔）+ `.dxf` |
| [`examples/case-3-complex-board`](examples/case-3-complex-board) | 正向 | **9/9 `local-obj`** | 7 顶点倒角 L 型凹多边形，3×M3 + 2×M2.5，铝电解电容 `CE1` + 屏蔽电感 `L1` + LQFP-48 + 弯排针 + 内缩 Type-C | 12mm 限高下 **FAIL（3 Error）**：`CE1`/`L1` 超高 + `J1` 内缩顶壳；导出 7 顶点凹多边形水密 2-流形 `.stl`（1212 面） |
| [`examples/case-4-external-shell-collision`](examples/case-4-external-shell-collision) | 反向 | **7/7 `local-obj`** | 56×38mm 控制板（圆柱铝电解 `CE1` 10.5mm + 4P 排母 `J2` 8.5mm + 金属 Type-C）配内部加强筋外部 `.stl` | 二级 Tri-vs-Tri SAT 精准命中 `CE1`（62 面）与 `J2`（29 面，共 91 个真实穿模三角面）；修正版 **PASS（0 碰撞面）** |

---

## Roadmap（版本演进与后续规划）

- [x] **v0.1.0 — 正向 ECAD → MCAD 确定性预检与参数化外壳**：原生 `.eprj3`/`.epcb2` 解析、螺帽禁布/板边接口/限高规则、凹多边形水密 `.stl`/`.dxf` 生成与 WebGL 3D 视口。
- [x] **v0.2.0 — 反向多 STL 装配碰撞与分体自动合缝**：Binary/ASCII STL 导入、AABB-BVH + 13 轴 SAT 碰撞、多壳管理、分体上下壳分型面 Auto-Mate、3D 位号丝印与碰撞坐标标尺。
- [x] **v0.3.0 — 真实多材质 3D 器件模型加载与实体网格复核**：`DEVICE` 3D Transform 解析、4 级 `.obj` 解析与立创缓存、离线 `examples/models/` 模型库、通孔穿板深度提取、二级 Tri-vs-Tri SAT 碰撞、`E3DM` 二进制 GPU 复用与 `RoomEnvironment` PBR 渲染。
- [ ] **多体自定义装配（Multi-Body Assembly）**：从双壳分体合缝扩展至 3 个及以上结构件（底壳 + 中框 + 上盖 + 按键帽 / 导光柱），支持参考面点选配对、层级联动与装配配置保存。
- [ ] **工程化结构特征与 STEP 导出**：正向参数化外壳补充卡扣、热熔螺母盲孔、散热格栅及 STEP（AP214/AP242）B-Rep 实体导出，方便导入 SolidWorks / Fusion 二次精修。
- [ ] **跨 EDA 可插拔 Adapter 生态**：基于已有 `BoardAdapter` 接口扩展 KiCad（`.kicad_pcb`）等格式解析，复用同一套规则与 3D 装配检测管线。

---

## 相关文档与开源协议

- `.eprj3` / `.epcb2` 官方字段映射表与可插拔 Adapter 说明：[docs/EPRJ3_MAPPING.md](docs/EPRJ3_MAPPING.md)
- 赛事目标验收表与全量实测矩阵：[ACCEPTANCE.md](ACCEPTANCE.md)
- 多模型实测验证记录模板（DeepSeek / Gemini 等）：[docs/model-verification.md](docs/model-verification.md)
- 开源协议：[MIT License](LICENSE)
