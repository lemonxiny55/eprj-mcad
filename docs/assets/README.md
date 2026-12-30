# Visual Assets (`docs/assets/`)

本目录存放 `README.md` 首屏引用的 1920×1080 高清实机效果截图：

| 文件名 | 展示场景 | 复现命令 |
| --- | --- | --- |
| `case4-collision.png` | 反向外部 STL 装配检测：BVH + 13 轴 SAT 命中隐藏加强筋穿模三角面（`CE1` 3.10mm、`J2` 1.10mm）+ 亮红描边与 3D 坐标标尺 | `npx eprj-mcad preview examples/case-4-external-shell-collision --shell examples/case-4-external-shell-collision/external-shell-collision.stl` |
| `split-auto-mate.png` | 多 STL 分体自动合缝（Auto-Mate）：双独立原点分体外壳自动识别分型面贴合（0 碰撞）并精准检出板边 `USB1` 内缩 `-0.29mm` | `npx eprj-mcad preview <your-board.eprj3> --shell <bottom_case.stl> --shell <top_case.stl>` |
