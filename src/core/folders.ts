import { newId } from './defaults';
import { EditorError, type LayerFolder, type Project } from './types';

export function folderIndex(project: Project) {
  const byId = new Map<string, LayerFolder>();
  const children = new Map<string | null, LayerFolder[]>();
  const owner = new Map<string, string>();
  for (const folder of project.folders ?? []) {
    byId.set(folder.id, folder);
    const siblings = children.get(folder.parentId) ?? [];
    siblings.push(folder);
    children.set(folder.parentId, siblings);
    for (const id of folder.partIds) {
      owner.set(id, folder.id);
    }
  }
  const requireFolder = (id: string) => {
    const folder = byId.get(id);
    if (!folder) {
      throw new EditorError('NOT_FOUND', '文件夹不存在', { folderId: id });
    }
    return folder;
  };
  const descendants = (id: string) => {
    const stack = [requireFolder(id)];
    const result: LayerFolder[] = [];
    while (stack.length) {
      const folder = stack.pop()!;
      result.push(folder);
      for (const child of children.get(folder.id) ?? []) {
        stack.push(child);
      }
    }
    return result;
  };
  return { byId, children, owner, requireFolder, descendants };
}

// Validate imported data without recursing down an untrusted tree.
export function folderIssue(project: Project): string | undefined {
  if (!project.folders?.length) {
    return;
  }
  const { byId } = folderIndex(project);
  const known = new Set(project.parts.map((p) => p.id));
  const assigned = new Set<string>();
  const checked = new Set<string>();
  for (const folder of project.folders) {
    for (const partId of folder.partIds) {
      if (!known.has(partId)) {
        return '文件夹引用了不存在的零件';
      }
      if (assigned.has(partId)) {
        return '同一零件不能同时属于多个层级文件夹';
      }
      assigned.add(partId);
    }
    const path = new Set<string>();
    let current: string | null = folder.id;
    while (current !== null && !checked.has(current)) {
      if (path.has(current)) {
        return '文件夹不能移入自己或自己的子目录';
      }
      path.add(current);
      const node = byId.get(current);
      if (!node) {
        return '上级文件夹不存在';
      }
      current = node.parentId;
    }
    for (const id of path) {
      checked.add(id);
    }
  }
}

export function listFolders(project: Project) {
  const { owner } = folderIndex(project);
  return {
    folders: project.folders ?? [],
    rootPartIds: project.parts.filter((p) => !owner.has(p.id)).map((p) => p.id),
  };
}

export function mutateFolder(project: Project, command: string, args: Record<string, any>) {
  const index = folderIndex(project);
  const target: LayerFolder | undefined =
    args.parentId == null ? undefined : index.requireFolder(args.parentId);
  const parentId = target?.id ?? null;
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  function movable(ids: string[]) {
    for (const id of ids) {
      const part = parts.get(id);
      if (!part) {
        throw new EditorError('NOT_FOUND', '零件不存在', { partId: id });
      }
      if (part.locked) {
        throw new EditorError('LOCKED', '请先解锁零件 ' + part.code, { partId: id });
      }
    }
  }
  function move(ids: string[], destination?: LayerFolder) {
    movable(ids);
    const set = new Set(ids);
    for (const folder of project.folders ?? []) {
      folder.partIds = folder.partIds.filter((id) => !set.has(id));
    }
    if (destination) {
      destination.partIds = destination.partIds.concat(ids);
    }
  }
  if (command === 'kap_folder_create') {
    const folder: LayerFolder = { id: newId('folder'), name: args.name.trim(), parentId, partIds: [] };
    if (args.partIds?.length) {
      move(args.partIds, folder);
    }
    (project.folders ??= []).push(folder);
    return { id: folder.id, folder, partIds: folder.partIds };
  }
  if (command === 'kap_folder_move') {
    if (!!args.folderId === !!args.partIds) {
      throw new EditorError('INVALID_ARGUMENT', '请选择要移动的文件夹或零件');
    }
    if (args.partIds) {
      move(args.partIds, target);
      return { partIds: args.partIds, parentId };
    }
    const subtree = index.descendants(args.folderId);
    if (subtree.some((node) => node.id === parentId)) {
      throw new EditorError('INVALID_REFERENCE', '文件夹不能移入自己或自己的子目录');
    }
    movable(subtree.flatMap((node) => node.partIds));
    subtree[0].parentId = parentId;
    return { id: subtree[0].id, parentId };
  }
  const folder = index.requireFolder(args.folderId);
  switch (command) {
    case 'kap_folder_update':
      folder.name = args.name.trim();
      return { id: folder.id, folder };
    case 'kap_folder_delete': {
      const parent = folder.parentId === null ? undefined : index.requireFolder(folder.parentId);
      movable(folder.partIds);
      if (parent) {
        parent.partIds = parent.partIds.concat(folder.partIds);
      }
      for (const child of index.children.get(folder.id) ?? []) {
        child.parentId = folder.parentId;
      }
      project.folders = project.folders!.filter((f) => f !== folder);
      if (!project.folders.length) {
        delete project.folders;
      }
      return { id: folder.id, deleted: true, partIds: folder.partIds, parentId: folder.parentId };
    }
    case 'kap_folder_set_state': {
      if ((args.visible === undefined) === (args.locked === undefined)) {
        throw new EditorError('INVALID_ARGUMENT', '请选择显示状态或锁定状态');
      }
      const key = args.visible !== undefined ? 'visible' : 'locked';
      const ids = index
        .descendants(folder.id)
        .flatMap((node) => node.partIds)
        .filter((id) => parts.get(id)?.[key] !== args[key]);
      if (key === 'visible') {
        movable(ids);
      }
      for (const id of ids) {
        parts.get(id)![key] = args[key];
      }
      return { id: folder.id, changedPartIds: ids };
    }
    default:
      throw new EditorError('NOT_FOUND', '未知层级命令');
  }
}
