# `eprj-mcad` v0.2.0 双向 ECAD-MCAD 赛事目标验收表（ACCEPTANCE.md）

本验收表覆盖「正向参数化外壳生成」与「反向外部 STL 真实 3D 装配干涉检测（v0.2.0）」全部功能、性能与零回归验收项。

## 1. 一键验收命令

```bash
npm install
npm run build
npm test
npm run verify
```

## 2. 全量验收矩阵

| 编号 | 验收维度 | 目标要求 | 验证方式 / 断言条件 | 状态 |
| --- | --- | --- | --- | --- |
| A1 | `.eprj3` 格式合规与映射 | 对齐 EasyEDA Pro 3.x 官方规范，提供 `BoardGeometry` IR、可插拔 Adapter 与映射文档 | [docs/EPRJ3_MAPPING.md](docs/EPRJ3_MAPPING.md) 明确映射；5 份内置 `.epcb2`（Case 1 原版/修复版、Case 2、Case 3、Case 4）全部通过官方 `validate-source.js` 校验（`ok: true, error: 0, warning: 0`） | PASS |
| A2 | 解析器 (`@eprj-mcad/parser`) | 提取板框、安装孔、元器件 3D 包围盒、板边接口朝向与外探量 | `npm test` 通过日志最终一致性归并、`R`/`L`/`ARC` mil→mm 解码与 `.eprj3` 目录解析全部单测 | PASS |
| A3 | 正向规则：螺帽禁布区 | M2/M2.5/M3/M4 标准螺帽外径 + 安全余量，输出最小避让位移 | `case-1-screw-collision` 检出 `C1`/`U1` 红灯并返回避让向量；`fixed/` 0 错误全绿 | PASS |
| A4 | 正向规则：板边接口干涉 | 校验 Type-C / 开关 / 排针法向对齐度与内缩顶壳风险 | `case-2` 接口对齐通过；`case-3` 精准检出内缩 `-1.45mm` 的 `J1(USB-C-16P)` 顶壳报错 | PASS |
| A5 | 正向规则：限高与包络 | 支持 `maxHeight` 自定义限高，标出超高器件 | `case-3` 在 12mm 下检出 `CE1(14.5mm)` 与 `L1(13.2mm)`；调至 16mm 后限高告警清零 | PASS |
| A6 | 正向参数化外壳生成 | 导出可 3D 打印水密 `.stl` 与 R12 `.dxf`，含螺丝柱与接口开孔 | Case 1/2/3 导出 `.stl` 均通过严格 2-流形自检（0 边界边、0 非流形边、0 退化面、正体积、字节长度精确）；同步导出 `AC1009` `.dxf` | PASS |
| A7 | **反向外部 STL 解析与自动对齐（v0.2.0）** | 兼容 Binary/ASCII STL、刚体平移/旋转变换、自动居中并贴合 PCB 底面/螺丝柱支撑面 | `@eprj-mcad/enclosure` 单测验证 Binary/ASCII 双格式解析、旋转平移及螺丝柱/内底面自动识别贴合 `z=0` | PASS |
| A8 | **反向 3D 网格精确碰撞（v0.2.0）** | AABB-BVH 剪枝 + 13 轴 SAT 三角面 vs OBB 精确碰撞（非粗外框），输出侵入深度、碰撞中心与命中三角面索引 | `@eprj-mcad/rules` 单测验证 45° 旋转 OBB 角点防误报与 4050 面网格毫秒级 BVH+SAT 精确命中；`case-4` 检出内部加强筋压到 `CE1` 与 `J2` 的具体三角面，修正版 0 碰撞 | PASS |
| A9 | **双向 WebGL 3D 工作台（v0.2.0）** | 双模式 Tab 切换、拖拽/点击上传 `.stl`、`--shell` 预加载、自动对齐 + X/Y/Z/RX/RY/RZ 微调、局部碰撞三角面亮红高亮 | `vite build` 打包通过；集成测试验证 `/api/scene`、`/api/external-scene`、`POST /api/external-shell`、局部 `collidingTriangleIndices` 返回及上传修正版清零碰撞 | PASS |
| A10 | **CLI 与 MCP 双向扩展（v0.2.0）** | `check --shell`（含 `--offset`/`--rot`/`--clearance`）、`preview --shell`、MCP `check_external_shell_interference` | 集成测试验证 `check --shell` 碰撞返回码 1、修正版/偏移避让返回码 0；MCP stdio JSON-RPC 验证 3 个工具注册与 `check_external_shell_interference` 端到端调用 | PASS |
| A11 | 零回归与全案例验收 | 原有 3 案例与 10 项测试 100% 保持通过，新增 `case-4` 接入 `npm run verify` | `npm test` 全部通过，`npm run verify` 串联跑通全部 4 个正反向案例 | PASS |

## 3. 验收产物清单

- 正向外壳导出产物（运行 `npm run verify` 生成于 `out/`）：
  - `out/case-1-fixed-shell.stl` & `out/case-1-fixed-shell.dxf`
  - `out/case-2-typec-sensor-shell.stl` & `out/case-2-typec-sensor-shell.dxf`
  - `out/case-3-complex-board.stl` & `out/case-3-complex-board.dxf`
- 反向外部外壳测试夹具（位于 `examples/case-4-external-shell-collision/`）：
  - `examples/case-4-external-shell-collision/external-shell-collision.stl`（带下探内部加强筋的碰撞版外壳）
  - `examples/case-4-external-shell-collision/external-shell-fixed.stl`（抬高加强筋避让的无碰撞修正版外壳）
