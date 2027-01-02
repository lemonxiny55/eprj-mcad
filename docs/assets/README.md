# Visual Assets (`docs/assets/`)

本目录存放 `README.md` 引用的 `v0.3.0` 1920×1080 高清实机效果截图：

| 文件名 | 展示场景 | 复现命令 |
| --- | --- | --- |
| `real3d-iso-overview.png` | 真实多材质 3D 器件全景：35/35 器件自动加载立创真实 `.obj`（复用 11 资产），零外链 `RoomEnvironment` PBR 渲染金属 Type-C、5 颗机械轴、STM32 与 4P 排针，左侧展示实测尺寸与穿板下探深度 | `npx eprj-mcad preview <your-board.eprj3>` |
| `real3d-closeup-usbc-stm32.png` | 局部近景特写：Type-C 不锈钢屏蔽壳、STM32 LQFP-48 48 根弯曲翼形引脚与 SOT-23-5 器件与 ENIG 沉金焊盘 1:1 精确对准 | `npx eprj-mcad preview <your-board.eprj3>` |
| `case4-collision.png` | 纯离线内置示例 `case-4` 外部 STL 装配检测：100% 离线加载 `examples/models/` 实模（圆柱电解电容 `CE1`、金属 Type-C `J1`、4P 排母 `J2`、QFN-32 `U1`），二级 Tri-vs-Tri SAT 精准命中 91 个内部加强筋穿模面 | `npx eprj-mcad preview examples/case-4-external-shell-collision --offline --shell examples/case-4-external-shell-collision/external-shell-collision.stl` |
| `split-auto-mate.png` | 多 STL 分体自动合缝（Auto-Mate）：真实多材质 3D 器件与双独立原点分体上下壳自动识别分型面严丝合缝，精准识别轴体卡扣 1.00mm 过盈接触与板边接口落位 | `npx eprj-mcad preview <your-board.eprj3> --shell <bottom_case.stl> --shell <top_case.stl>` |
