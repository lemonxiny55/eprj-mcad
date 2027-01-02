import type { CheckReport } from './types.js';

export function formatReportText(report: CheckReport): string {
  const lines: string[] = [];
  const statusTag = report.passed ? '[PASS]' : '[FAIL]';

  lines.push(`====================================================================`);
  lines.push(` eprj-mcad 机电协同预检报告  ${statusTag}`);
  lines.push(`====================================================================`);
  lines.push(`工程名称 : ${report.projectName} (${report.boardName})`);
  lines.push(`源文件路径: ${report.sourcePath}`);
  lines.push(
    `统计概览 : 器件 ${report.summary.totalComponents} 个 | 安装孔 ${report.summary.totalMountingHoles} 个 | 板边接口 ${report.summary.totalEdgeConnectors} 个 | 最高器件 ${report.summary.maxComponentHeightMm.toFixed(2)}mm${report.summary.tallestDesignator ? ` (${report.summary.tallestDesignator})` : ''}`,
  );
  lines.push(
    `检查阈值 : 顶面限高 ${report.config.maxHeightMm}mm | 螺帽余量 +${report.config.screwSafetyMarginMm}mm | 假设壁厚 ${report.config.enclosureWallThicknessMm}mm + 间隙 ${report.config.enclosureClearanceMm}mm`,
  );
  lines.push(
    `检查结果 : ERROR ${report.summary.errorCount} | WARNING ${report.summary.warningCount} | INFO ${report.summary.infoCount}`,
  );
  if (report.modelLoadingStats) {
    const ms = report.modelLoadingStats;
    lines.push(
      `3D 模型   : 本地OBJ ${ms.localObj} | LCSC实模 ${ms.lcscObj} | EDA导出 ${ms.edaCliObj} | 程序化 ${ms.procedural} | 占位块 ${ms.box} (去重资产 ${ms.uniqueAssets} 个${ms.failedFetches > 0 ? `, 拉取降级 ${ms.failedFetches}` : ''})`,
    );
  }
  if (report.externalShells && report.externalShells.length > 1) {
    const modeTag = report.externalShell?.collisionMode === 'two-stage-mesh' ? ' [两阶段真实网格SAT]' : '';
    lines.push(
      `外部外壳 : 共 ${report.externalShells.length} 个联合装配 | 总面数 ${report.externalShell?.totalShellTriangles ?? 0} | 总命中碰撞面 ${report.externalShell?.collidingTriangleCount ?? 0} 个 | 安全余量 ${report.externalShell?.clearanceMm ?? 0.2}mm | BVH+SAT 耗时 ${((report.externalShell?.bvhBuildMs ?? 0) + (report.externalShell?.queryMs ?? 0)).toFixed(2)}ms${modeTag}`,
    );
    for (const s of report.externalShells) {
      lines.push(
        `           - ${s.shellName} (${s.totalShellTriangles} 面) : 命中碰撞面 ${s.collidingTriangleCount} 个 / 冲突 ${s.collidingItemCount} 处`,
      );
    }
  } else if (report.externalShell) {
    const modeTag = report.externalShell.collisionMode === 'two-stage-mesh' ? ' [两阶段真实网格SAT]' : '';
    lines.push(
      `外部外壳 : ${report.externalShell.shellName} (${report.externalShell.totalShellTriangles} 三角面) | 命中碰撞面 ${report.externalShell.collidingTriangleCount} 个 | 安全余量 ${report.externalShell.clearanceMm}mm | BVH+SAT 耗时 ${(report.externalShell.bvhBuildMs + report.externalShell.queryMs).toFixed(2)}ms${modeTag}`,
    );
  }
  lines.push(`--------------------------------------------------------------------`);

  if (report.violations.length === 0) {
    lines.push(`全部机电预检规则通过，未检出干涉或限高异常。`);
  } else {
    for (const v of report.violations) {
      const badge = v.severity === 'error' ? '[ERROR]' : v.severity === 'warning' ? '[WARN ]' : '[INFO ]';
      lines.push(`${badge} ${v.id} | ${v.ruleName} (${v.ruleId})`);
      lines.push(`        问题: ${v.message}`);
      lines.push(`        建议: ${v.suggestion}`);
    }
  }

  lines.push(`====================================================================`);
  return lines.join('\n');
}
