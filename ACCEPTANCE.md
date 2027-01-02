# `eprj-mcad` v0.3.0 双向 ECAD-MCAD 与真实 3D 实模赛事目标验收表（ACCEPTANCE.md）

本验收表覆盖「正向参数化外壳生成」「反向外部多 STL 3D 装配干涉检测」与「**v0.3.0 真实多材质 3D 器件实模加载及二级实体网格碰撞**」全部功能、性能与零回归验收项。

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
| A1 | `.eprj3` 格式合规与映射 | 对齐 EasyEDA Pro 3.x 官方规范，提供 `BoardGeometry` IR、可插拔 Adapter 与映射文档 | [docs/EPRJ3_MAPPING.md](docs/EPRJ3_MAPPING.md) 明确映射；5 份内置 `.epcb2`（均含标准 `DEVICE` 3D 绑定）全部通过官方 `validate-source.js` 校验（`ok: true, error: 0, warning: 0`） | PASS |
| A2 | 解析器 (`@eprj-mcad/parser`) | 提取板框、安装孔、沉金实焊盘、元器件 3D 实模外形与板边接口朝向/真实外探量 | `npm test` 通过日志最终一致性归并、`R`/`L`/`ARC` mil→mm 解码与 `.eprj3` 目录解析全部单测 | PASS |
| A3 | 正向规则：螺帽禁布区 | M2/M2.5/M3/M4 标准螺帽外径 + 安全余量，支持偏心实模中心并输出最小避让位移 | `case-1-screw-collision` 检出 `C1`/`U1` 红灯并返回避让向量；`fixed/` 0 错误全绿 | PASS |
| A4 | 正向规则：板边接口干涉 | 基于真实 3D 网格最前端顶点校验 Type-C / 侧按开关 / 弯排针法向对齐度与内缩顶壳风险 | `case-2` 接口对齐通过（`SW1` 实模推杆 `+0.80mm`）；`case-3` 精准检出内缩 `-1.45mm` 的 `J1(USB-C-16P)` 顶壳报错 | PASS |
| A5 | 正向规则：顶底限高与穿板检查 | 支持 `maxHeightMm` 顶面限高与 `maxBottomHeightMm` 通孔穿板/底层器件下探限高 | `case-3` 12mm 下检出 `CE1(14.5mm)` 与 `L1(13.2mm)`，调至 16mm 清零；单测验证通孔机械轴/排针穿板下探超限告警 | PASS |
| A6 | 正向参数化外壳生成 | 导出可 3D 打印水密 `.stl` 与 R12 `.dxf`，含螺丝柱与接口开孔 | Case 1/2/3 导出 `.stl` 均通过严格 2-流形自检（0 边界边、0 非流形边、0 退化面、正体积、字节长度精确）；同步导出 `AC1009` `.dxf` | PASS |
| A7 | 反向外部 STL 解析、自动对齐与分体 Auto-Mate | 兼容 Binary/ASCII STL、多壳刚体变换、自动落位及双独立原点上下壳分型面自动合缝 | `@eprj-mcad/enclosure` 单测验证 Binary/ASCII 双格式解析、螺丝柱/内底面落位与双重叠分体壳 `bottomRimZ/topRimZ` 严丝合缝 | PASS |
| A8 | 反向两阶段 BVH + Tri-vs-Tri SAT 实体碰撞（v0.3.0） | 第一阶段 AABB-BVH + 13 轴 OBB 初筛，第二阶段对真实 3D 器件网格执行精确 Tri-vs-Tri SAT（支持 `--obb-only` 对比），消除台阶/圆柱包络误报 | `@eprj-mcad/rules` 单测验证台阶实模防 OBB 误报且精准命中真实穿模面；`case-4` 命中圆柱 `CE1`（62 面）与 `J2`（29 面，共 91 面），修正版 0 碰撞 | PASS |
| A9 | **四级 3D 模型解析与离线内置模型库（v0.3.0）** | 解析 `DEVICE` 3D 绑定与 `3D Model Transform`，兼容嘉立创 `d 0.0` 透明度语义反转；支持 `examples/models/` 纯离线、本地缓存、LCSC 限流拉取（并发 4 / 6s 超时）与程序化降级 | `@eprj-mcad/parser` 单测验证 `d 0.0` 反转、9 元组 `3D Model Transform` 穿板计算、保守体素代理及 5 个内置示例 `--offline` 模式下 **100% `local-obj`**（0 占位块、0 联网失败） | PASS |
| A10 | **真实多材质 WebGL 3D 工作台（v0.3.0）** | `GET /api/models/:assetKey` 二进制 `E3DM` 下发 + 共享 GPU `BufferGeometry`、`RoomEnvironment` 零外链 PBR 光照、ENIG 焊盘、点击器件实测详情面板、「真实 3D / 线框包络」「底视」切换 | `vite build` 打包通过；集成测试验证 `/api/scene` 剔除重顶点、`/api/models/:assetKey` 返回合法 `E3DM` 二进制帧；真实机械键盘 `.eprj3` 工程 4 视角实机渲染 35/35 实模 0 报错 | PASS |
| A11 | **CLI 与 MCP 扩展（v0.3.0）** | 新增 `--offline`、`--models-dir`、`--cache-dir`、`--obb-only`；CLI JSON 与 MCP 返回显式汇总 `modelLoadingStats` 与每颗器件 `topHeightMm` / `bottomProtrusionMm` / `heightSource` / `modelSource` | 集成测试验证多 `--shell`、Auto-Mate、`--keep-relative`、MCP 3 工具 JSON-RPC 端到端调用与 `modelLoadingStats` 字段完整输出 | PASS |
| A12 | 全量零回归验证 | 全部单测与 4 个正反向验收案例 100% 通过 | `npm run build` 0 错、`npm test` **24 / 24 PASS**、`npm run verify` **4 / 4 PASS** | PASS |

## 3. 验收产物清单

- 离线内置多材质 3D 器件模型库（`examples/models/`，共 15 款 `.obj`，121.2 KB）：
  - `res-0603.obj`, `cap-0603.obj`, `cap-0805.obj`, `sot-23.obj`, `qfn-32.obj`, `soic-8.obj`, `lqfp-48.obj`, `to-252.obj`, `usb-c-16p.obj`, `side-tact-switch.obj`, `oled-096-4p.obj`, `hdr-m-254-1x4-ra.obj`, `cap-elec-10x10.5.obj`, `cap-elec-10x14.5.obj`, `ind-smd-12x12x13.2.obj`
- 正向外壳导出产物（运行 `npm run verify` 生成于 `out/`）：
  - `out/case-1-fixed-shell.stl` & `out/case-1-fixed-shell.dxf`
  - `out/case-2-typec-sensor-shell.stl` & `out/case-2-typec-sensor-shell.dxf`
  - `out/case-3-complex-board.stl` & `out/case-3-complex-board.dxf`
- 反向外部外壳测试夹具（位于 `examples/case-4-external-shell-collision/`）：
  - `examples/case-4-external-shell-collision/external-shell-collision.stl`（带下探内部加强筋的碰撞版外壳）
  - `examples/case-4-external-shell-collision/external-shell-fixed.stl`（抬高加强筋避让的无碰撞修正版外壳）
- 多模型交叉实测记录模板：[docs/model-verification.md](docs/model-verification.md)
