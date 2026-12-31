import { EditorError, type Project } from '../core/types';
import { cloneData } from '../core/clone-data';
import { requireTool } from './catalog';
import { StageCommandReferences } from '../core/command-references';
import { validateToolArguments } from '../core/schema';
type Args = Record<string, any>;

export function resolveStep(
  project: Project,
  command: Args,
  refs: StageCommandReferences,
  outer: Args,
  index: number,
) {
  const { name, as } = command;
  if (name.startsWith('kap_ext_')) {
    throw new EditorError('INVALID_ARGUMENT', '扩展命令需要独立调用，不能加入工程事务。', {
      standalone: true,
    });
  }
  const policy = requireTool(name)._meta!['kaplugin/editor'];
  if (!policy.stageable) {
    throw new EditorError(
      'INVALID_ARGUMENT',
      name + ' 需要独立调用。先提交可组合的写入，再用新 revision 调用此工具。',
      { standalone: true, route: policy.route },
    );
  }
  if (policy.lastOnly && index !== outer.commands.length - 1) {
    throw new EditorError('INVALID_ARGUMENT', '拼板必须是阶段最后一步，避免后续编辑使本次拼板失效。', {
      lastOnly: true,
    });
  }
  if (as && refs.has(as)) {
    throw new EditorError('INVALID_ARGUMENT', '事务中的别名不可重复', { alias: as });
  }
  if (as && !policy.acceptsAlias) {
    throw new EditorError('INVALID_ARGUMENT', '该命令没有可引用的创建结果，请移除 as。', { alias: as });
  }
  const sub = refs.resolve(command.args);
  if (!sub || typeof sub !== 'object' || Array.isArray(sub)) {
    throw new EditorError('INVALID_ARGUMENT', '命令参数必须为对象。请把 $ref 或 $code 放在具体参数字段中。');
  }
  if (sub.projectId !== undefined && sub.projectId !== project.id) {
    throw new EditorError('INVALID_ARGUMENT', '批处理不能跨工程写入');
  }
  sub.projectId = project.id;
  if (
    policy.revision !== 'unsupported' &&
    outer.expectedRevision !== undefined &&
    sub.expectedRevision === undefined
  ) {
    sub.expectedRevision = outer.expectedRevision;
  }
  validateToolArguments(name, sub);
  return sub;
}
export function stepError(cause: unknown, project: Project, index: number, command: Args, preview: boolean) {
  const e = cause as { code?: string; message?: string; details?: any };
  const name = command.name;
  const hint: Record<string, string> = {
    UNKNOWN_TOOL: '使用 kap_tool_search 检查名称，不会自动替换命令。',
    CONNECTOR_EDGE: '用 kap_scene_query 的 includeEdges 核对外边序号、长度和方向。',
    CONNECTOR_CONTACT:
      '核对 cause.requiredWorldTranslation。在本阶段先调整插舌板，再用 kap_stage_preview 试算。',
    CONNECTOR_ALIGNMENT: '检查两块板是否正交、插舌外法线是否沿承接板法向。斜面用 kap_projection_preview。',
    CONNECTOR_DEPTH: '按承接板实际厚度调整插舌深度。',
    CONNECTOR_SLOT_CONFLICT: '检查承接板已有孔位和边界，移动插接点后重新试算。',
    CONNECTOR_CONFLICT: '检查插舌轮廓是否与既有孔或相邻插舌重叠。',
    REVISION_CONFLICT: '重新读取 kap_scene_query 的 revision，核对工程改动后再提交。',
    AMBIGUOUS_CODE: '使用候选列表中的真实 partId，避免重号歧义。',
    NOT_FOUND: '用 kap_scene_query 核对工程及零件，试算生成的 ID 不能用于提交。',
    LOCKED: '检查锁定状态，确认允许编辑后再解锁。',
  };
  const detail = e?.details;
  const path = Array.isArray(detail) ? detail[0]?.path : detail?.path;
  const displayPath =
    typeof path === 'string'
      ? path.startsWith('args')
        ? path.slice(4)
        : path.replaceAll('/', '.')
      : undefined;
  const message = e?.message ?? String(cause);
  return new EditorError(e?.code ?? 'EXECUTION_ERROR', `第 ${index + 1} 条 ${name} 失败，${message}`, {
    projectId: project.id,
    revision: project.revision,
    committed: false,
    dryRun: preview,
    index,
    number: index + 1,
    name,
    ...(command.as ? { as: command.as } : {}),
    ...(displayPath !== undefined ? { path: `commands[${index}].args` + displayPath } : {}),
    cause: detail,
    ...(detail?.kind === 'UNKNOWN_TOOL' ? { kind: 'UNKNOWN_TOOL' } : {}),
    ...(detail?.suggestions ? { suggestions: detail.suggestions } : {}),
    ...(detail?.requiredWorldTranslation
      ? { requiredWorldTranslation: detail.requiredWorldTranslation }
      : {}),
    hint:
      hint[detail?.kind === 'UNKNOWN_TOOL' ? 'UNKNOWN_TOOL' : (e?.code ?? '')] ??
      (detail?.standalone || detail?.lastOnly
        ? message
        : '检查该命令的参数及引用，用 kap_tool_search 查看 Schema。本次事务未提交。'),
  });
}
/** A whole-draft error can involve more than one step. Never blame the final command by default. */
export function validationError(
  cause: unknown,
  project: Project,
  commands: Args[],
  results: Args[],
  dryRun: boolean,
  phase: 'validation' | 'beforeCommit',
) {
  const e = cause as { code?: string; message?: string; details?: Args | Args[] };
  const diagnostics = Array.isArray(e?.details) ? e.details : [e?.details];
  const affected = new Set(
    diagnostics.flatMap((d) => [d?.partId, d?.relatedPartId, d?.jointId, d?.moduleId]).filter(Boolean),
  );
  const relatedCommands = results.flatMap((result, index) => {
    const ids = [result.id, result.jointId, ...(result.changedPartIds ?? []), ...(result.partIds ?? [])];
    return ids.some((id) => affected.has(id))
      ? [{ index, number: index + 1, name: commands[index].name, as: commands[index].as }]
      : [];
  });
  return new EditorError(e?.code ?? 'EXECUTION_ERROR', e?.message ?? String(cause), {
    projectId: project.id,
    revision: project.revision,
    committed: false,
    dryRun,
    phase,
    relatedCommands,
    cause: e?.details,
    hint:
      phase === 'validation'
        ? '整层校验失败，未提交。核对相关命令及诊断后重新试算。'
        : '提交前检查未放行，未写入任何零件。',
  });
}
export function stageChanges(before: Project, after: Project) {
  const parts = new Map(before.parts.map((p) => [p.id, p]));
  const live = new Set(after.parts.map((p) => p.id));
  const materials = new Map(before.materials.map((m) => [m.id, JSON.stringify(m)]));
  const changed = new Set(
    after.materials.filter((m) => materials.get(m.id) !== JSON.stringify(m)).map((m) => m.id),
  );
  const previousJoints = new Map(before.joints.map((j) => [j.id, j]));
  const nowJoints = new Set(after.joints.map((j) => j.id));
  return {
    createdPartIds: after.parts.filter((p) => !parts.has(p.id)).map((p) => p.id),
    changedPartIds: after.parts
      .filter((p) => changed.has(p.materialId) || JSON.stringify(p) !== JSON.stringify(parts.get(p.id)))
      .map((p) => p.id),
    deletedPartIds: before.parts.filter((p) => !live.has(p.id)).map((p) => p.id),
    createdJointIds: after.joints.filter((j) => !previousJoints.has(j.id)).map((j) => j.id),
    changedJointIds: after.joints
      .filter((j) => JSON.stringify(j) !== JSON.stringify(previousJoints.get(j.id)))
      .map((j) => j.id),
    deletedJointIds: before.joints.filter((j) => !nowJoints.has(j.id)).map((j) => j.id),
    counts: {
      parts: after.parts.length,
      modules: after.modules.length,
      joints: after.joints.length,
      steps: after.steps.length,
      stocks: 1 + (after.stocks?.length ?? 0),
    },
  };
}
// Record only identifiers and revisions. Never keep geometry, commands, images or file bytes in receipts.
export class TransactionReceipts {
  private records = new Map<string, Map<string, Args>>();
  clear(projectId?: string) {
    if (projectId === undefined) {
      this.records.clear();
    } else {
      this.records.delete(projectId);
    }
  }
  status(project: Project, requestId: string) {
    const receipt = this.records.get(project.id)?.get(requestId);
    return {
      projectId: project.id,
      revision: project.revision,
      requestId,
      found: !!receipt,
      ...(receipt
        ? { receipt: cloneData(receipt), stale: receipt.revision !== project.revision }
        : {
            hint: '当前会话没有该回执。先用 kap_scene_query 和 kap_history_get 核对工程，不要直接重复写入。',
          }),
    };
  }
  guard(project: Project, requestId: string) {
    if (this.records.get(project.id)?.has(requestId)) {
      throw new EditorError(
        'REQUEST_ALREADY_COMMITTED',
        '此 requestId 已提交，本次未重复执行。请核对回执和当前版本。',
        this.status(project, requestId),
      );
    }
  }
  record(project: Project, requestId: string, name: string, result: Args) {
    const entries = this.records.get(project.id) ?? new Map<string, Args>();
    entries.set(requestId, {
      requestId,
      command: name,
      committed: true,
      revision: project.revision,
      label: result.label,
      idMap: { ...result.idMap },
      results: result.results.map(({ id, as: alias, outputRefs }: Args, index: number) => ({
        index,
        id,
        as: alias,
        outputRefs: outputRefs ? cloneData(outputRefs) : undefined,
      })),
    });
    while (entries.size > 100) {
      entries.delete(entries.keys().next().value!);
    }
    this.records.set(project.id, entries);
  }
}
