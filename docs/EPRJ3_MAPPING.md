# EasyEDA Pro `.eprj3` / `.epcb2` 机电几何字段映射规范

本文档记录 `eprj-mcad` 解析器（`@eprj-mcad/parser`）与嘉立创 EDA 专业版（EasyEDA Pro 3.x）官方 `.eprj3` 工程格式的确定性字段映射关系，确保离线工程与在线导出工程均可无缝对接。

## 1. 工程目录与文件发现

标准 `.eprj3` 为文件夹式工程：

```text
<ProjectName>/
├── <ProjectName>.eprj3       # 工程元数据/清单（JSON 或日志行）
├── pcb/
│   └── <BoardName>.epcb2     # PCB 源码文档（多 DOCHEAD 日志流，含 PCB 与内嵌 FOOTPRINT）
├── sch/                      # 原理图目录（机电预检阶段按需扩展）
└── lib/                      # 可选独立封装库文件（.efoo / .epcb2）
```

解析器支持直接传入：
1. `.eprj3` 工程根目录（自动发现 `pcb/*.epcb2` 或 `*.epcb2`）；
2. 指向 `<ProjectName>.eprj3` 清单文件的路径（自动解析其所在目录）；
3. 单个 `.epcb2` PCB 源码文件；
4. 可插拔中间表示 `.board.json`（由 `BoardJsonAdapter` 处理，便于跨 EDA 适配与单元测试）。

## 2. 行日志格式与最终一致性归并

`.epcb2` 每条记录遵循 EasyEDA Pro 3.x 格式：

```text
{"type":"<TYPE>","id":"<ID>","ticket":<N>}||{<JSON_PAYLOAD>}|
```

- **分隔符**：外壳与载荷以 `||` 分隔，记录间以 `|\n`（LF）分隔（最后一条可不带尾 `|`）。
- **文档分段**：每遇到 `type === "DOCHEAD"` 开启新文档段（`docType` 如 `PCB`、`FOOTPRINT`、`BOARD`、`DEVICE`）。
- **最终一致性规则**：同一文档段内，按归一化 `id` 归并历史记录：
  1. `ticket` 较大者胜出；
  2. `ticket` 相等时，所属 `DOCHEAD.client` 字典序较大者胜出；
  3. 胜出记录载荷为空串（`""`）视为原子已删除；
  4. 文档含 `DELETE_DOC` 且 `{"isDelete": true}` 视为整份文档已删除。

## 3. 单位与坐标系换算

| 数据项 | `.epcb2` 盘上单位 | 坐标系约定 | `BoardGeometry` IR 单位 | 换算公式 |
| --- | --- | --- | --- | --- |
| 坐标 / 尺寸 / 线宽 / 孔径 | `mil` | Y 轴向上，角度逆时针为正 | `mm` | `mm = mil × 0.0254` |
| `LAYER_PHYS.thickness` | `0.1 mm` | 叠层物理厚度 | `mm` | `mm = diskValue / 10` |
| `COMPONENT.angle` | 度（°） | 逆时针为正 | 度（°） | 原值保留并归一化至 `[0, 360)` |

## 4. 核心图元到 `BoardGeometry` IR 映射表

| IR 字段 | `.epcb2` 图元类型 | 关键字段与层号 | 解析与回退策略 |
| --- | --- | --- | --- |
| `outline` / `cutouts` | `BOARD` (`id="BOARD"`) | `path: TPcbComplexPolygon` | 优先取 `BOARD.path[0]` 作为外轮廓（标准化为 CCW），其余子路径作为内挖槽；支持 `["R",x,y,w,h,rot,r]`、`["CIRCLE",cx,cy,r]` 及 `L`/`ARC`/`CARC` 折线弧段。无 `BOARD` 时回退至 `POLY(polyType="BOARD_OUTLINE" \| layerId=11)` 或闭合 `LINE`/`ARC(layerId=11)`。 |
| `thicknessMm` | `LAYER_PHYS` | `id=["LAYER_PHYS", layerId]`, `thickness` | 累加所有有效 `LAYER_PHYS.thickness / 10`；若未定义则默认 `1.6 mm`。 |
| `mountingHoles` | `PAD` / `BOSS` | `PAD`: `layerId=12` (Multi), `hole: {holeType,width,height}`, `plated`, `defaultPad`; `BOSS`: `centerX, centerY, specification, holeDiameter` | 检出独立焊盘或安装孔位号（`H*`/`MH*`）且孔径 ≥ 1.5 mm 的圆孔/槽孔，结合 `plated` 与孔径自动匹配 ISO/DIN 螺丝规格（M2/M2.5/M3/M4）。 |
| `components` | `COMPONENT` + `ATTR` | `COMPONENT`: `id, x, y, angle, layerId(1=TOP,2=BOTTOM), attrs`; `ATTR`: `parentId, key, value` | 按 `ATTR.parentId === COMPONENT.id` 聚合 `Designator`、`Name`、`Value`、`Footprint`、`HEIGHT`/`Height`、`3D Model Transform` 等属性。 |
| 器件 3D 包围盒 (`widthMm`, `depthMm`, `heightMm`) | `FOOTPRINT` 文档 / `ATTR` / 查表库 | `FOOTPRINT` 内 `PAD` 及 `layerId=48(COMPONENT_SHAPE)/9/10/3/4` 图元；`3D Model Transform` 9元组 | 优先级：① 同工程 `FOOTPRINT` 实测几何包络（宽高）；② `3D Model Transform` 尺寸（三轴非全零时）；③ 确定性内置封装尺寸/高度查表库（`footprint-db.ts`）；④ `HEIGHT` 显式属性覆盖高度。 |
| `edgeConnectors` | `COMPONENT` + `ATTR` + `outline` | 封装名/器件名/自定义属性 `MCAD_CONNECTOR` | 识别 Type-C/USB/排针/排母/侧按开关/DC 口/SD 卡槽等接口器件，结合元件旋转角与局部朝向向量计算对插法向，并投影到最近板框边得到外探量 `protrusionMm` 与法向偏角 `alignmentAngleDeg`。 |

## 5. 可插拔 Adapter 扩展机制

`@eprj-mcad/parser` 暴露 `BoardAdapter` 接口与 `registerAdapter()` 注册表：
- `Eprj3Adapter`（默认内置）：原生解析 `.eprj3` 目录与 `.epcb2` 源码。
- `BoardJsonAdapter`（默认内置）：解析 `.board.json` 标准化 IR 文件。
- 未来可零侵入扩展 KiCad (`.kicad_pcb`)、Altium 或 EasyEDA Cloud 导出 Adapter，直接复用全部规则引擎、外壳生成与 3D 预览管线。
