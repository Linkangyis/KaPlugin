import type { ToolDefinition } from '../core/types';
const id = { type: 'string', minLength: 1, maxLength: 256 };
export const SCENE_QUERY_TOOLS: ToolDefinition[] = [
  {
    name: 'kap_scene_query',
    description:
      'AI 编辑优先入口：分页读取当前工程的紧凑零件索引、毫米坐标、真实包围盒、模块及连接/步骤引用，不返回贴图或完整工程。省略 projectId 使用活动工程。query 按名称/编号不区分大小写搜索；partIds、codes、moduleId 等过滤条件取交集。按编号精确查询遇到重号会返回候选 ID，请用 ID 消歧。includeEdges:true 获取插接边的索引、中心、外法线和角度。includeGeometry:true 才返回所有轮廓和孔洞。读取 revision 后以 expectedRevision 小步编辑，每层完成后观察。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {
        projectId: id,
        query: { type: 'string', maxLength: 1024 },
        partIds: { type: 'array', items: id, uniqueItems: true },
        codes: { type: 'array', items: { type: 'string' }, uniqueItems: true },
        moduleId: id,
        folderId: { ...id, description: '只查看该层级文件夹及子目录里的零件。由 kap_folder_list 获取 ID。' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        stockId: { anyOf: [id, { type: 'null' }], description: '按物理板材筛选，null 为默认板材。' },
        includeEdges: { type: 'boolean' },
        includeJoints: { type: 'boolean' },
        selectedOnly: { type: 'boolean' },
        expectedRevision: {
          type: 'integer',
          minimum: 0,
          description: '翻页时传入起始 revision，防止查询跨版本。',
        },
        includeGeometry: { type: 'boolean' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];
