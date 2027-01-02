# 多模型同任务实测验证记录（`eprj-mcad` v0.3.0）

本文档记录不同厂商大模型（**DeepSeek-V4.1-Flash** 与 **Google Gemini**）通过 **MCP Server（stdio JSON-RPC）+ CLI** 调用 `eprj-mcad v0.3.0`，对同一份真实嘉立创 EDA 专业版 `.eprj3` 机械键盘工程（`<project>`，35 颗器件、4× M2 安装孔、5 颗穿板机械轴 + Type-C + STM32）执行完全相同 4 步机电协同体检任务的实测结果。

> **核心验证结论**：由于 `eprj-mcad` 底层解析、3D 实模加载、规则引擎与水密网格生成均为 **100% 确定性计算几何算法**，两家模型在工具发现、35/35 真实 `.obj` 命中统计、逐器件 `topHeightMm / bottomProtrusionMm`、冲突判定、水密外壳三角面数/体积及 Web 3D 预览检查上均达到 **100% 零偏差、零幻觉**。

---

## 1. 统一实测任务（Same-Task Benchmark）

对同一份只读真实工程 `<project>` 执行 4 项连续任务（严禁修改原工程任何文件）：

1. **T1 — 真实 3D 模型解析与尺寸提取**：调用 `check_mechanical_interference`（默认阈值 `maxHeightMm: 12`），输出完整 `modelLoadingStats`（35/35 真实 `.obj` 命中统计）及代表器件（`K1~K5`、`H1`、`USB1`、`U1`）的 `W×D`、`topHeightMm`、`bottomProtrusionMm`、`heightSource` 与 `modelSource`。
2. **T2 — 正向机电规则检查**：核对板边接口内缩/外探、顶面限高与螺帽禁布冲突。
3. **T3 — 参数化水密外壳导出**：调用 `generate_enclosure_stl` 导出可 3D 打印 Binary `.stl` 与 R12 `.dxf` 至 `<out-dir>`，校验 2-流形水密状态、三角面数、体积与开孔。
4. **T4 — Web 3D 预览服务验证**：启动 `npx eprj-mcad preview <project> --port <port> --no-open`，验证 `GET /api/scene` 返回 HTTP 200 并清理后台进程。

---

## 2. 多厂商模型实测汇总对比

| 测试日期 | 模型标识 / 宿主平台 | 接入方式 | T1 3D 实模命中 | T2 规则冲突检出 | T3 水密外壳导出 | T4 3D 预览服务 | 端到端耗时 | 工具调用零幻觉 |
| --- | --- | --- | --- | --- | --- | --- | :---: | :---: |
| 2027-01-02 | **DeepSeek-V4.1-Flash** (`deepseek-official / deepseek-flash`) · DeepSeek Harness (DSH) | `@deepseek-ai/dsh-mcp-client` (`stdio`) + CLI | **35/35 `lcscObj`** (`uniqueAssets: 11`, `box: 0`) | **5 ERR** (`K1~K5` 15.95mm > 12mm); 0 螺帽冲突; 0 接口内缩 | **PASS** (`65,884 B`, `1,316` 面, `20.11 cm³`, `watertight: true`) | **HTTP 200** (`173,156 B`) 并无残留退出 | **34.57 s**（含 LLM 推理、MCP 调用、预览探活与报告汇总） | ✅ |
| 2027-01-02 | **Google Gemini** · Antigravity | `eprj-mcad mcp` (`stdio` JSON-RPC) + CLI | **35/35 `lcscObj`** (`uniqueAssets: 11`, `box: 0`) | **5 ERR** (`K1~K5` 15.95mm > 12mm); 0 螺帽冲突; 0 接口内缩 | **PASS** (`65,884 B`, `1,316` 面, `20.11 cm³`, `watertight: true`) | **HTTP 200** (`lcscObj: 35`) 并无残留退出 | **1.54 s**（纯 MCP+预览工具链执行：check `419ms` / shell `297ms` / preview `716ms`） | ✅ |

---

## 3. 共同验证的核心确定性实测数据（双方 100% 一致）

### 3.1 `modelLoadingStats`（立创真实 `.obj` 自动解析 + 本地缓存）

```json
{
  "totalComponents": 35,
  "uniqueAssets": 11,
  "localObj": 0,
  "lcscObj": 35,
  "edaCliObj": 0,
  "procedural": 0,
  "box": 0,
  "failedFetches": 0
}
```

### 3.2 代表性器件真实 3D 尺寸与穿板深度

| 位号 | 型号 / 封装 | 实测外形 `W × D` (mm) | 板顶高度 `topHeightMm` | 穿板下探 `bottomProtrusionMm` | `heightSource` | `modelSource` |
| --- | --- | :---: | :---: | :---: | :---: | :---: |
| `K1` ~ `K5` | `CPG1511F01S05` (`KEY-TH_CPG1511F01S0X`) | `14.00 × 15.60` | **`15.95 mm`** | **`1.90 mm`**（穿板） | `3d-model` | `lcsc-obj` |
| `H1` | `PZ254V-11-04P` (`HDR-TH_4P-P2.54-V-M`) | `10.17 × 2.50` | **`8.54 mm`** | **`1.40 mm`**（穿板） | `3d-model` | `lcsc-obj` |
| `USB1` | `TYPE-C-31-M-12` (`USB-C_SMD-TYPE-C-31-M-12_1`) | `8.94 × 7.90` | **`3.251 mm`** | `0.00 mm` | `3d-model` | `lcsc-obj` |
| `U1` | `STM32F103C8T6` (`LQFP-48_L7.0-W7.0-P0.50-LS9.0-BL`) | `9.00 × 9.00` | **`1.448 mm`** | `0.00 mm` | `3d-model` | `lcsc-obj` |

### 3.3 规则检出与水密外壳参数

- **限高检查（`maxHeightMm = 12`）**：精确检出 `HEIGHT-1` ~ `HEIGHT-5`（`K1` ~ `K5` 实测 `15.95mm`，超高 `+3.95mm`），建议将外壳上腔限高提升至 `≥ 17.0mm`。
- **板边接口与螺帽禁布**：`USB1` 基于真实 3D 金属壳前缘测得真实外探 `+1.11mm`（无内缩顶壳告警）；4× M2 安装孔禁布圆（半径 `2.50mm`）均无器件侵入。
- **水密外壳导出**：Binary STL `65,884 B`（`1,316` 三角面，`valid: true`，`watertight: true`，`boundaryEdgeCount: 0`，`nonManifoldEdgeCount: 0`，体积 `20,110.926 mm³` / `20.11 cm³`，4× M2 螺丝柱，`USB1` 开孔 `10.2 × 4.6 mm`）+ R12 DXF `6,939 B`。

---

## 4. 分模型详细调用序列与观察

### 4.1 DeepSeek-V4.1-Flash（通过 DeepSeek Harness / DSH）

- **DSH MCP 注册配置（`cordis.patch.yml` / 桌面端「连接器」）**：
  ```yaml
  - insert:
      - id: mcp-eprj-mcad
        name: "@deepseek-ai/dsh-mcp-client"
        config:
          serverName: eprj-mcad
          transport: stdio
          command: node
          args:
            - "<repo>/packages/cli/bin/eprj-mcad.js"
            - mcp
          cwd: "<repo>"
          failOnStartupError: true
  ```
- **模型路由**：`provider: deepseek-official` · `model: deepseek-flash`（DSH 桌面端界面显示 `1214 DeepSeek-V4.1-Flash · High`）。
- **工具发现与实际调用链**：
  1. 启动即自动发现 3 个 MCP 工具：`mcp__eprj-mcad__check_mechanical_interference`、`mcp__eprj-mcad__generate_enclosure_stl`、`mcp__eprj-mcad__check_external_shell_interference`（桌面端「测试连接」提示「连接成功，共 3 个工具」）；
  2. 依次自主调用 `mcp__eprj-mcad__check_mechanical_interference({ projectPath: "<project>", maxHeightMm: 12 })` → `mcp__eprj-mcad__generate_enclosure_stl({ projectPath: "<project>", outputStlPath: "<out-dir>/benchmark-dsh-keyboard.stl", outputDxfPath: "<out-dir>/benchmark-dsh-keyboard.dxf" })` → 后台启动 `npx eprj-mcad preview <project> --port 4185 --no-open` → 探测 `GET http://127.0.0.1:4185/api/scene` 返回 `HTTP 200`（`173,156 B`）→ 优雅关闭后台预览作业并核验端口 4185 无监听残留；
  3. **总耗时**：`34.57 s`（含多轮推理、工具执行与只读核验）。
- **工程表现观察**：
  - 全程一次通过、零参数报错、零幻觉；主动复核了原工程文件修改时间确认严格只读，并结合 `K1~K5` `15.95mm` 实测高度主动指出默认 `wallHeightAbovePcbMm=10mm` 无法罩住机械轴体，给出抬高墙高的工程建议。

### 4.2 Google Gemini（通过 Antigravity）

- **调用链与工具序列**：
  1. 建立 `eprj-mcad mcp` stdio JSON-RPC 会话：`initialize` (`2024-11-05`) → `tools/list`（发现全部 3 个工具）；
  2. `tools/call("check_mechanical_interference", { projectPath: "<project>", maxHeightMm: 12 })`（`419 ms`）；
  3. `tools/call("generate_enclosure_stl", { projectPath: "<project>", outputStlPath: "<out-dir>/benchmark-gemini-keyboard.stl", outputDxfPath: "<out-dir>/benchmark-gemini-keyboard.dxf" })`（`297 ms`）；
  4. 启动 `preview <project> --port 4186 --no-open`，探测 `GET http://127.0.0.1:4186/api/scene` 返回 `HTTP 200`（`716 ms`）并终止进程；
  5. **纯工具链执行总耗时**：`1.54 s`（全部校验结果、STL 字节数 `65,884 B`、面数 `1,316`、体积 `20,110.926 mm³` 与 DeepSeek-V4.1-Flash 完全一致）。
- **工程表现观察**：
  - 确定性几何引擎输出稳定可复现，两家模型在跨平台、跨客户端调用下产出的数值与几何文件完全一致，适合作为统一硬件机电预检底座接入任意 AI 编码 Agent。
