# KaPlugin Editor MCP 工具目录

共 278 个工具，由声明自动生成。长度 mm，旋转 XYZ 度，稳定 ID 为目标。命令是否可组合、别名和返回值见每项的执行说明，也可调用 kap_tool_search。

## kap_scene_query

【单独调用】AI 编辑优先入口：分页读取当前工程的紧凑零件索引、毫米坐标、真实包围盒、模块及连接/步骤引用，不返回贴图或完整工程。省略 projectId 使用活动工程。query 按名称/编号不区分大小写搜索；partIds、codes、moduleId 等过滤条件取交集。按编号精确查询遇到重号会返回候选 ID，请用 ID 消歧。includeEdges:true 获取插接边的索引、中心、外法线和角度。includeGeometry:true 才返回所有轮廓和孔洞。读取 revision 后以 expectedRevision 小步编辑，每层完成后观察。

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [],
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "query": {
      "type": "string",
      "maxLength": 1024
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "uniqueItems": true
    },
    "codes": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "uniqueItems": true
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "folderId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "description": "只查看该层级文件夹及子目录里的零件。由 kap_folder_list 获取 ID。"
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ],
      "description": "按物理板材筛选，null 为默认板材。"
    },
    "includeEdges": {
      "type": "boolean"
    },
    "includeJoints": {
      "type": "boolean"
    },
    "selectedOnly": {
      "type": "boolean"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0,
      "description": "翻页时传入起始 revision，防止查询跨版本。"
    },
    "includeGeometry": {
      "type": "boolean"
    }
  }
}
```

## kap_tool_search

【单独调用】按关键词或 names 找工具，返回必填参数、可否放入阶段或批处理、as 和命名输出。默认只返回 12 项。includeSchema:true 取精确参数。无需工程。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "query": {
      "type": "string",
      "maxLength": 256,
      "description": "按工具名、用途或中英文关键词筛选，空格分隔。"
    },
    "names": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "uniqueItems": true,
      "minItems": 1
    },
    "stageable": {
      "type": "boolean"
    },
    "batchable": {
      "type": "boolean"
    },
    "readOnly": {
      "type": "boolean"
    },
    "includeSchema": {
      "type": "boolean"
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1
    }
  },
  "required": []
}
```

## kap_get_state

【单独调用】读取工程、选择、视图与播放状态。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {},
  "required": []
}
```

## kap_get_capabilities

【单独调用】查询当前工具目录及事务能力。无参数保留完整 Schema，建议优先 kap_tool_search。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "query": {
      "type": "string",
      "maxLength": 256,
      "description": "按工具名、用途或中英文关键词筛选，空格分隔。"
    },
    "names": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "uniqueItems": true,
      "minItems": 1
    },
    "stageable": {
      "type": "boolean"
    },
    "batchable": {
      "type": "boolean"
    },
    "readOnly": {
      "type": "boolean"
    },
    "includeSchema": {
      "type": "boolean"
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1
    }
  },
  "required": []
}
```

## kap_project_create

【单独调用】新建空白毫米工程并激活。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": []
}
```

## kap_project_list

【单独调用】列出已打开工程。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {},
  "required": []
}
```

## kap_project_get

【单独调用】读取指定工程的完整数据。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_project_update

【可入阶段/批处理】更新工程名称、制造/物理参数或排版数据。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "manufacturing": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "process": {
              "enum": [
                "die-cut",
                "laser"
              ]
            },
            "sheetWidth": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 3000
            },
            "sheetHeight": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 3000
            },
            "margin": {
              "type": "number",
              "minimum": 0
            },
            "spacing": {
              "type": "number",
              "minimum": 0
            },
            "bleed": {
              "type": "number",
              "minimum": 0
            },
            "kerf": {
              "type": "number",
              "minimum": 0
            },
            "fitClearance": {
              "type": "number",
              "minimum": 0
            },
            "minFeature": {
              "type": "number",
              "minimum": 0
            },
            "minBridge": {
              "type": "number",
              "minimum": 0
            },
            "printDpi": {
              "type": "integer",
              "minimum": 72,
              "maximum": 600
            },
            "duplexFlip": {
              "enum": [
                "long-edge",
                "short-edge"
              ]
            },
            "registrationMarks": {
              "type": "boolean"
            },
            "allowRotation": {
              "type": "boolean"
            },
            "materialName": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "materialThickness": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "partLabels": {
              "type": "boolean"
            },
            "labelFontSizeMm": {
              "type": "number",
              "minimum": 1.5,
              "maximum": 8
            }
          },
          "required": [
            "process",
            "sheetWidth",
            "sheetHeight",
            "margin",
            "spacing",
            "bleed",
            "kerf",
            "fitClearance",
            "minFeature",
            "minBridge",
            "printDpi",
            "duplexFlip",
            "registrationMarks",
            "allowRotation",
            "materialName",
            "materialThickness"
          ]
        },
        "layout": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "placements": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "partId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "sheet": {
                    "type": "integer",
                    "minimum": 0
                  },
                  "x": {
                    "type": "number"
                  },
                  "y": {
                    "type": "number"
                  },
                  "rotation": {
                    "enum": [
                      0,
                      90
                    ]
                  }
                },
                "required": [
                  "partId",
                  "sheet",
                  "x",
                  "y",
                  "rotation"
                ]
              },
              "minItems": 0
            },
            "sheetCount": {
              "type": "integer",
              "minimum": 0
            },
            "sourceRevision": {
              "type": "integer",
              "minimum": 0
            },
            "sheetStockIds": {
              "type": "array",
              "items": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "minItems": 0
            }
          },
          "required": [
            "placements",
            "sheetCount",
            "sourceRevision"
          ]
        },
        "physics": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "durationSec": {
              "type": "number",
              "minimum": 0.5,
              "maximum": 10,
              "description": "重力模拟时长（秒）。"
            },
            "displacementThresholdMm": {
              "type": "number",
              "minimum": 0.1,
              "maximum": 100,
              "description": "全程任一纸片外轮廓点相对设计位置的最大位移阈值，mm。"
            },
            "dropThresholdMm": {
              "type": "number",
              "minimum": 0.1,
              "maximum": 100,
              "description": "全程最大向下掉落距离阈值，mm。"
            },
            "rotationThresholdDeg": {
              "type": "number",
              "minimum": 1,
              "maximum": 180,
              "description": "全程相对设计姿态的转动阈值，度。"
            },
            "groundYmm": {
              "type": "number",
              "minimum": -100000,
              "maximum": 100000,
              "description": "支承地面Y高度，mm；不会自动把悬空物体视为有支撑。"
            },
            "friction": {
              "type": "number",
              "minimum": 0,
              "maximum": 2,
              "description": "纸片与地面的接触摩擦系数。"
            },
            "densityKgM3": {
              "type": "number",
              "minimum": 50,
              "maximum": 3000,
              "description": "用于按真实体积计算刚体质量的统一密度，kg/m³。"
            },
            "mechanismLoadMode": {
              "type": "string",
              "enum": [
                "duration",
                "full-cycle"
              ],
              "description": "机构受载范围：duration 按设定时长（默认），full-cycle 正反完整输入周期。"
            },
            "mechanismDurationSec": {
              "type": "number",
              "exclusiveMinimum": 0,
              "description": "按时长模式每个方向的模拟秒数，默认 1 秒，无上限；不是计算超时。"
            }
          },
          "required": [
            "durationSec",
            "displacementThresholdMm",
            "dropThresholdMm",
            "rotationThresholdDeg",
            "groundYmm",
            "friction",
            "densityKgM3"
          ]
        },
        "extensions": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "requiredChecks": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 0,
              "uniqueItems": true
            },
            "recipes": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "provider": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "version": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "command": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "parameters": {
                    "type": "object"
                  },
                  "partIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "fingerprint": {
                    "type": "string"
                  }
                },
                "required": [
                  "id",
                  "provider",
                  "version",
                  "command",
                  "parameters",
                  "partIds",
                  "fingerprint"
                ]
              },
              "minItems": 0
            }
          },
          "required": []
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "changes"
  ]
}
```

## kap_project_activate

【单独调用】激活指定工程。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_project_close

【单独调用】关闭指定工程；未保存状态由调用方提示。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_project_import_data

【单独调用】载入现有完整工程数据，保留工程与实体ID；同ID工程需要明确replace。整包一次出现，不用于默认逐层建模；创建产品优先按层调用kap_edit_stage。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "project": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "schemaVersion": {
          "const": 1
        },
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "revision": {
          "type": "integer",
          "minimum": 0
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "settings": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "tutorial": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "templateId"
              ],
              "properties": {
                "templateId": {
                  "type": "string",
                  "pattern": "^(builtin|[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}:[A-Za-z][A-Za-z0-9_.-]{0,80})$",
                  "description": "builtin 或 kap_tutorial_templates 返回的完整 ID。"
                },
                "paperId": {
                  "type": "string",
                  "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$",
                  "description": "仅限所选模板的 papers[].id，省略使用该模板第一项。纸张尺寸由模板定义。"
                },
                "parameters": {
                  "type": "object",
                  "propertyNames": {
                    "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$"
                  },
                  "additionalProperties": {
                    "anyOf": [
                      {
                        "type": "string"
                      },
                      {
                        "type": "number"
                      },
                      {
                        "type": "boolean"
                      }
                    ]
                  },
                  "description": "只传所选模板声明的参数，省略项使用模板默认值。"
                }
              }
            },
            "units": {
              "const": "mm"
            },
            "defaultThickness": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "clearance": {
              "type": "number",
              "minimum": 0
            },
            "gridSize": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "snap": {
              "type": "boolean"
            },
            "background": {
              "type": "string",
              "pattern": "^#[0-9a-fA-F]{6}$"
            }
          },
          "required": [
            "units",
            "defaultThickness",
            "clearance",
            "gridSize",
            "snap",
            "background"
          ]
        },
        "parts": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "code": {
                "type": "string"
              },
              "outline": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 2,
                  "maxItems": 2
                },
                "minItems": 3,
                "maxItems": 10000
              },
              "holes": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 2,
                    "maxItems": 2
                  },
                  "minItems": 3,
                  "maxItems": 10000
                },
                "minItems": 0,
                "maxItems": 1000
              },
              "thickness": {
                "type": "number",
                "exclusiveMinimum": 0
              },
              "position": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "rotation": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "moduleId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "materialId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "stockId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "visible": {
                "type": "boolean"
              },
              "locked": {
                "type": "boolean"
              },
              "notes": {
                "type": "string"
              },
              "flipPrint": {
                "type": "boolean"
              },
              "printFeatures": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "type": {
                      "enum": [
                        "beam",
                        "line"
                      ]
                    },
                    "from": {
                      "type": "array",
                      "items": {
                        "type": "number"
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "to": {
                      "type": "array",
                      "items": {
                        "type": "number"
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "width": {
                      "type": "number",
                      "exclusiveMinimum": 0
                    },
                    "color": {
                      "type": "string",
                      "pattern": "^#[0-9a-fA-F]{6}$"
                    }
                  },
                  "required": [
                    "type",
                    "from",
                    "to",
                    "width"
                  ]
                },
                "minItems": 0
              }
            },
            "required": [
              "id",
              "name",
              "code",
              "outline",
              "holes",
              "thickness",
              "position",
              "rotation",
              "moduleId",
              "materialId",
              "visible",
              "locked",
              "notes"
            ]
          },
          "minItems": 0
        },
        "folders": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256,
                "pattern": "\\S"
              },
              "parentId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "partIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "minItems": 0,
                "uniqueItems": true
              }
            },
            "required": [
              "id",
              "name",
              "parentId",
              "partIds"
            ]
          },
          "minItems": 0
        },
        "projections": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "partA": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "partB": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "jointIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "minItems": 0,
                "uniqueItems": true
              },
              "roots": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 2,
                    "maxItems": 2
                  },
                  "minItems": 2,
                  "maxItems": 2
                },
                "minItems": 1
              },
              "shapes": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 2,
                    "maxItems": 2
                  },
                  "minItems": 3,
                  "maxItems": 10000
                },
                "minItems": 0,
                "maxItems": 1000
              },
              "voids": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "number"
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "minItems": 3,
                    "maxItems": 10000
                  },
                  "minItems": 0,
                  "maxItems": 1000
                },
                "minItems": 0
              },
              "relative": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "position": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 3,
                    "maxItems": 3
                  },
                  "rotation": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 3,
                    "maxItems": 3
                  }
                },
                "required": [
                  "position",
                  "rotation"
                ]
              },
              "sourceThickness": {
                "type": "number",
                "exclusiveMinimum": 0
              },
              "hostThickness": {
                "type": "number",
                "exclusiveMinimum": 0
              },
              "clearance": {
                "type": "number",
                "minimum": 0
              },
              "stockFit": {
                "type": "boolean"
              },
              "stockKey": {
                "type": "string"
              },
              "edge": {
                "type": "boolean"
              },
              "relief": {
                "type": "boolean"
              },
              "referenceOnly": {
                "type": "boolean"
              },
              "positioned": {
                "type": "boolean"
              },
              "cuts": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 2,
                    "maxItems": 2
                  },
                  "minItems": 3,
                  "maxItems": 10000
                },
                "minItems": 0,
                "maxItems": 1000
              },
              "edgeBefore": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 2,
                  "maxItems": 2
                },
                "minItems": 3,
                "maxItems": 10000
              },
              "edgeAfter": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 2,
                  "maxItems": 2
                },
                "minItems": 3,
                "maxItems": 10000
              }
            },
            "required": [
              "id",
              "partA",
              "partB",
              "jointIds",
              "roots",
              "shapes",
              "voids",
              "relative",
              "sourceThickness",
              "hostThickness",
              "clearance",
              "stockFit",
              "stockKey",
              "edge",
              "relief",
              "referenceOnly",
              "positioned",
              "cuts"
            ]
          },
          "minItems": 0
        },
        "modules": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "partIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "minItems": 0,
                "uniqueItems": true
              },
              "notes": {
                "type": "string"
              }
            },
            "required": [
              "id",
              "name",
              "color",
              "partIds",
              "notes"
            ]
          },
          "minItems": 0
        },
        "joints": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "type": {
                "enum": [
                  "tab-slot",
                  "cross-lap",
                  "glue"
                ]
              },
              "partA": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "partB": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "anchorA": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "anchorB": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "clearance": {
                "type": "number",
                "minimum": 0
              },
              "notes": {
                "type": "string"
              },
              "tab": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "width": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  },
                  "depth": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  },
                  "direction": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 2,
                    "maxItems": 2
                  }
                },
                "required": [
                  "width",
                  "depth",
                  "direction"
                ]
              }
            },
            "required": [
              "id",
              "name",
              "type",
              "partA",
              "partB",
              "anchorA",
              "anchorB",
              "clearance",
              "notes"
            ]
          },
          "minItems": 0
        },
        "materials": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "type": {
                "enum": [
                  "paper",
                  "wood",
                  "brick",
                  "plaster",
                  "stone",
                  "roof",
                  "tile",
                  "image"
                ]
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "backColor": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "edgeColor": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "roughness": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "textureAssetId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "backTextureAssetId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "textureScale": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "textureRotation": {
                "type": "number"
              },
              "textureOffset": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "backTextureScale": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "backTextureOffset": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "backTextureRotation": {
                "type": "number"
              },
              "textureFilters": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "brightness": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 3
                  },
                  "contrast": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 3
                  },
                  "saturation": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 3
                  }
                },
                "required": []
              },
              "backTextureFilters": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "brightness": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 3
                  },
                  "contrast": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 3
                  },
                  "saturation": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 3
                  }
                },
                "required": []
              },
              "presetId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "backPresetId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "texturePeriodMm": {
                "type": "array",
                "items": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "minItems": 2,
                "maxItems": 2
              },
              "backTexturePeriodMm": {
                "type": "array",
                "items": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "minItems": 2,
                "maxItems": 2
              },
              "metalness": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "backRoughness": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "backMetalness": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "textureLayers": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "id": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "name": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "assetId": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "visible": {
                      "type": "boolean"
                    },
                    "opacity": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 1
                    },
                    "position": {
                      "type": "array",
                      "items": {
                        "type": "number"
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "size": {
                      "type": "array",
                      "items": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "rotation": {
                      "type": "number"
                    },
                    "flipX": {
                      "type": "boolean"
                    },
                    "flipY": {
                      "type": "boolean"
                    },
                    "fit": {
                      "enum": [
                        "contain",
                        "cover",
                        "stretch"
                      ]
                    }
                  },
                  "required": [
                    "id",
                    "name",
                    "assetId",
                    "visible",
                    "opacity",
                    "position",
                    "size",
                    "rotation",
                    "flipX",
                    "flipY",
                    "fit"
                  ]
                },
                "minItems": 0,
                "maxItems": 32
              },
              "backTextureLayers": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "id": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "name": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "assetId": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "visible": {
                      "type": "boolean"
                    },
                    "opacity": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 1
                    },
                    "position": {
                      "type": "array",
                      "items": {
                        "type": "number"
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "size": {
                      "type": "array",
                      "items": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "minItems": 2,
                      "maxItems": 2
                    },
                    "rotation": {
                      "type": "number"
                    },
                    "flipX": {
                      "type": "boolean"
                    },
                    "flipY": {
                      "type": "boolean"
                    },
                    "fit": {
                      "enum": [
                        "contain",
                        "cover",
                        "stretch"
                      ]
                    }
                  },
                  "required": [
                    "id",
                    "name",
                    "assetId",
                    "visible",
                    "opacity",
                    "position",
                    "size",
                    "rotation",
                    "flipX",
                    "flipY",
                    "fit"
                  ]
                },
                "minItems": 0,
                "maxItems": 32
              },
              "normalMap": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "source": {
                    "enum": [
                      "auto",
                      "normal",
                      "height",
                      "off"
                    ]
                  },
                  "assetId": {
                    "anyOf": [
                      {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "strength": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 4
                  },
                  "convention": {
                    "enum": [
                      "opengl",
                      "directx"
                    ]
                  },
                  "heightMm": {
                    "type": "number",
                    "minimum": 0.01,
                    "maximum": 10
                  },
                  "printEnabled": {
                    "type": "boolean"
                  },
                  "printStrength": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1
                  },
                  "lightAzimuth": {
                    "type": "number",
                    "minimum": -180,
                    "maximum": 180
                  },
                  "lightElevation": {
                    "type": "number",
                    "minimum": 5,
                    "maximum": 90
                  }
                },
                "required": []
              },
              "backNormalMap": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "source": {
                    "enum": [
                      "auto",
                      "normal",
                      "height",
                      "off"
                    ]
                  },
                  "assetId": {
                    "anyOf": [
                      {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "strength": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 4
                  },
                  "convention": {
                    "enum": [
                      "opengl",
                      "directx"
                    ]
                  },
                  "heightMm": {
                    "type": "number",
                    "minimum": 0.01,
                    "maximum": 10
                  },
                  "printEnabled": {
                    "type": "boolean"
                  },
                  "printStrength": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1
                  },
                  "lightAzimuth": {
                    "type": "number",
                    "minimum": -180,
                    "maximum": 180
                  },
                  "lightElevation": {
                    "type": "number",
                    "minimum": 5,
                    "maximum": 90
                  }
                },
                "required": []
              }
            },
            "required": [
              "id",
              "name",
              "type",
              "color",
              "backColor",
              "edgeColor",
              "roughness",
              "textureAssetId",
              "backTextureAssetId",
              "textureScale",
              "textureRotation"
            ]
          },
          "minItems": 0
        },
        "assets": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "mime": {
                "enum": [
                  "image/png",
                  "image/jpeg",
                  "image/webp"
                ]
              },
              "dataUrl": {
                "type": "string",
                "maxLength": 30000000,
                "pattern": "^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$"
              }
            },
            "required": [
              "id",
              "name",
              "mime",
              "dataUrl"
            ]
          },
          "minItems": 0
        },
        "steps": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "partIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "minItems": 0,
                "uniqueItems": true
              },
              "direction": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "distance": {
                "type": "number",
                "minimum": 0
              },
              "duration": {
                "type": "number",
                "exclusiveMinimum": 0
              },
              "notes": {
                "type": "string"
              },
              "cameraId": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "id",
              "name",
              "partIds",
              "direction",
              "distance",
              "duration",
              "notes",
              "cameraId"
            ]
          },
          "minItems": 0
        },
        "cameras": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "position": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "target": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 3,
                "maxItems": 3
              },
              "projection": {
                "enum": [
                  "perspective",
                  "orthographic"
                ]
              },
              "zoom": {
                "type": "number",
                "exclusiveMinimum": 0
              }
            },
            "required": [
              "id",
              "name",
              "position",
              "target",
              "projection",
              "zoom"
            ]
          },
          "minItems": 0
        },
        "manufacturing": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "process": {
              "enum": [
                "die-cut",
                "laser"
              ]
            },
            "sheetWidth": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 3000
            },
            "sheetHeight": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 3000
            },
            "margin": {
              "type": "number",
              "minimum": 0
            },
            "spacing": {
              "type": "number",
              "minimum": 0
            },
            "bleed": {
              "type": "number",
              "minimum": 0
            },
            "kerf": {
              "type": "number",
              "minimum": 0
            },
            "fitClearance": {
              "type": "number",
              "minimum": 0
            },
            "minFeature": {
              "type": "number",
              "minimum": 0
            },
            "minBridge": {
              "type": "number",
              "minimum": 0
            },
            "printDpi": {
              "type": "integer",
              "minimum": 72,
              "maximum": 600
            },
            "duplexFlip": {
              "enum": [
                "long-edge",
                "short-edge"
              ]
            },
            "registrationMarks": {
              "type": "boolean"
            },
            "allowRotation": {
              "type": "boolean"
            },
            "materialName": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "materialThickness": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "partLabels": {
              "type": "boolean"
            },
            "labelFontSizeMm": {
              "type": "number",
              "minimum": 1.5,
              "maximum": 8
            }
          },
          "required": [
            "process",
            "sheetWidth",
            "sheetHeight",
            "margin",
            "spacing",
            "bleed",
            "kerf",
            "fitClearance",
            "minFeature",
            "minBridge",
            "printDpi",
            "duplexFlip",
            "registrationMarks",
            "allowRotation",
            "materialName",
            "materialThickness"
          ]
        },
        "stocks": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "manufacturing": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "process": {
                    "enum": [
                      "die-cut",
                      "laser"
                    ]
                  },
                  "sheetWidth": {
                    "type": "number",
                    "exclusiveMinimum": 0,
                    "maximum": 3000
                  },
                  "sheetHeight": {
                    "type": "number",
                    "exclusiveMinimum": 0,
                    "maximum": 3000
                  },
                  "margin": {
                    "type": "number",
                    "minimum": 0
                  },
                  "spacing": {
                    "type": "number",
                    "minimum": 0
                  },
                  "bleed": {
                    "type": "number",
                    "minimum": 0
                  },
                  "kerf": {
                    "type": "number",
                    "minimum": 0
                  },
                  "fitClearance": {
                    "type": "number",
                    "minimum": 0
                  },
                  "minFeature": {
                    "type": "number",
                    "minimum": 0
                  },
                  "minBridge": {
                    "type": "number",
                    "minimum": 0
                  },
                  "printDpi": {
                    "type": "integer",
                    "minimum": 72,
                    "maximum": 600
                  },
                  "duplexFlip": {
                    "enum": [
                      "long-edge",
                      "short-edge"
                    ]
                  },
                  "registrationMarks": {
                    "type": "boolean"
                  },
                  "allowRotation": {
                    "type": "boolean"
                  },
                  "materialName": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "materialThickness": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  },
                  "partLabels": {
                    "type": "boolean"
                  },
                  "labelFontSizeMm": {
                    "type": "number",
                    "minimum": 1.5,
                    "maximum": 8
                  }
                },
                "required": [
                  "process",
                  "sheetWidth",
                  "sheetHeight",
                  "margin",
                  "spacing",
                  "bleed",
                  "kerf",
                  "fitClearance",
                  "minFeature",
                  "minBridge",
                  "printDpi",
                  "duplexFlip",
                  "registrationMarks",
                  "allowRotation",
                  "materialName",
                  "materialThickness"
                ]
              }
            },
            "required": [
              "id",
              "name",
              "manufacturing"
            ]
          },
          "minItems": 0
        },
        "layout": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "placements": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "partId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "sheet": {
                    "type": "integer",
                    "minimum": 0
                  },
                  "x": {
                    "type": "number"
                  },
                  "y": {
                    "type": "number"
                  },
                  "rotation": {
                    "enum": [
                      0,
                      90
                    ]
                  }
                },
                "required": [
                  "partId",
                  "sheet",
                  "x",
                  "y",
                  "rotation"
                ]
              },
              "minItems": 0
            },
            "sheetCount": {
              "type": "integer",
              "minimum": 0
            },
            "sourceRevision": {
              "type": "integer",
              "minimum": 0
            },
            "sheetStockIds": {
              "type": "array",
              "items": {
                "anyOf": [
                  {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "minItems": 0
            }
          },
          "required": [
            "placements",
            "sheetCount",
            "sourceRevision"
          ]
        },
        "physics": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "durationSec": {
              "type": "number",
              "minimum": 0.5,
              "maximum": 10,
              "description": "重力模拟时长（秒）。"
            },
            "displacementThresholdMm": {
              "type": "number",
              "minimum": 0.1,
              "maximum": 100,
              "description": "全程任一纸片外轮廓点相对设计位置的最大位移阈值，mm。"
            },
            "dropThresholdMm": {
              "type": "number",
              "minimum": 0.1,
              "maximum": 100,
              "description": "全程最大向下掉落距离阈值，mm。"
            },
            "rotationThresholdDeg": {
              "type": "number",
              "minimum": 1,
              "maximum": 180,
              "description": "全程相对设计姿态的转动阈值，度。"
            },
            "groundYmm": {
              "type": "number",
              "minimum": -100000,
              "maximum": 100000,
              "description": "支承地面Y高度，mm；不会自动把悬空物体视为有支撑。"
            },
            "friction": {
              "type": "number",
              "minimum": 0,
              "maximum": 2,
              "description": "纸片与地面的接触摩擦系数。"
            },
            "densityKgM3": {
              "type": "number",
              "minimum": 50,
              "maximum": 3000,
              "description": "用于按真实体积计算刚体质量的统一密度，kg/m³。"
            },
            "mechanismLoadMode": {
              "type": "string",
              "enum": [
                "duration",
                "full-cycle"
              ],
              "description": "机构受载范围：duration 按设定时长（默认），full-cycle 正反完整输入周期。"
            },
            "mechanismDurationSec": {
              "type": "number",
              "exclusiveMinimum": 0,
              "description": "按时长模式每个方向的模拟秒数，默认 1 秒，无上限；不是计算超时。"
            }
          },
          "required": [
            "durationSec",
            "displacementThresholdMm",
            "dropThresholdMm",
            "rotationThresholdDeg",
            "groundYmm",
            "friction",
            "densityKgM3"
          ]
        },
        "mechanics": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "schemaVersion": {
              "const": 1
            },
            "requiredFeatures": {
              "type": "array",
              "items": {
                "enum": [
                  "external-spur",
                  "board-shaft",
                  "slider-crank",
                  "rack-pinion",
                  "internal-spur",
                  "planetary",
                  "cam-follower",
                  "linkage"
                ]
              },
              "minItems": 0,
              "uniqueItems": true
            },
            "bodies": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "partIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 1,
                    "uniqueItems": true
                  },
                  "referencePartId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "role": {
                    "enum": [
                      "frame",
                      "rotor",
                      "link",
                      "slider"
                    ]
                  },
                  "fixedSourceJointIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  }
                },
                "required": [
                  "id",
                  "name",
                  "partIds",
                  "referencePartId",
                  "role",
                  "fixedSourceJointIds"
                ]
              },
              "minItems": 0
            },
            "shafts": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "bodyId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "axis": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "originMm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "axisUnit": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "zeroDirectionUnit": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      }
                    },
                    "required": [
                      "originMm",
                      "axisUnit",
                      "zeroDirectionUnit"
                    ]
                  },
                  "journalPartIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "corePartIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "hubPartIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "collarPartIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "initialAngleRad": {
                    "type": "number"
                  }
                },
                "required": [
                  "id",
                  "name",
                  "bodyId",
                  "axis",
                  "journalPartIds",
                  "corePartIds",
                  "hubPartIds",
                  "collarPartIds",
                  "initialAngleRad"
                ]
              },
              "minItems": 0
            },
            "gears": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "type": {
                    "const": "external-spur"
                  },
                  "partId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "shaftId": {
                    "anyOf": [
                      {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "phaseRad": {
                    "type": "number"
                  },
                  "parameters": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "teeth": {
                        "type": "integer",
                        "minimum": 3,
                        "maximum": 9007199254740991
                      },
                      "moduleMm": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "pressureAngleDeg": {
                        "type": "number",
                        "minimum": 14.5,
                        "maximum": 30
                      },
                      "profileShift": {
                        "type": "number",
                        "minimum": -0.5,
                        "maximum": 0.5
                      },
                      "backlashMm": {
                        "type": "number",
                        "minimum": 0
                      },
                      "boreDiameterMm": {
                        "type": "number",
                        "minimum": 0
                      },
                      "chordToleranceMm": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      }
                    },
                    "required": [
                      "teeth",
                      "moduleMm",
                      "pressureAngleDeg",
                      "profileShift",
                      "backlashMm",
                      "boreDiameterMm",
                      "chordToleranceMm"
                    ]
                  },
                  "generation": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "generatorVersion": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "geometryDigest": {
                        "type": "string",
                        "pattern": "^[0-9a-f]{64}$"
                      },
                      "recipeDigest": {
                        "type": "string",
                        "pattern": "^[0-9a-f]{64}$"
                      },
                      "attachment": {
                        "enum": [
                          "parametric",
                          "detached"
                        ]
                      }
                    },
                    "required": [
                      "generatorVersion",
                      "geometryDigest",
                      "recipeDigest",
                      "attachment"
                    ]
                  }
                },
                "required": [
                  "id",
                  "name",
                  "type",
                  "partId",
                  "shaftId",
                  "phaseRad",
                  "parameters",
                  "generation"
                ]
              },
              "minItems": 0
            },
            "meshes": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "type": {
                    "const": "external"
                  },
                  "gearAId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "gearBId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "phaseSumRad": {
                    "type": "number"
                  }
                },
                "required": [
                  "id",
                  "name",
                  "type",
                  "gearAId",
                  "gearBId",
                  "phaseSumRad"
                ]
              },
              "minItems": 0
            },
            "motionJoints": {
              "type": "array",
              "items": {
                "oneOf": [
                  {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "bodyAId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "bodyBId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "anchorAmm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "anchorBmm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "type": {
                        "const": "fixed"
                      },
                      "sourceJointIds": {
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        },
                        "minItems": 0,
                        "uniqueItems": true
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "bodyAId",
                      "bodyBId",
                      "anchorAmm",
                      "anchorBmm",
                      "type",
                      "sourceJointIds"
                    ]
                  },
                  {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "bodyAId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "bodyBId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "anchorAmm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "anchorBmm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "type": {
                        "const": "revolute"
                      },
                      "axisAUnit": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "axisBUnit": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "limitsRad": {
                        "anyOf": [
                          {
                            "type": "array",
                            "items": {
                              "type": "number"
                            },
                            "minItems": 2,
                            "maxItems": 2
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "bearingSeats": {
                        "type": "array",
                        "items": {
                          "type": "object",
                          "additionalProperties": false,
                          "properties": {
                            "supportPartId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "holeIndex": {
                              "type": "integer",
                              "minimum": 0
                            },
                            "journalPartIds": {
                              "type": "array",
                              "items": {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              "minItems": 0,
                              "uniqueItems": true
                            },
                            "radialClearanceMm": {
                              "type": "number",
                              "minimum": 0
                            }
                          },
                          "required": [
                            "supportPartId",
                            "holeIndex",
                            "journalPartIds",
                            "radialClearanceMm"
                          ]
                        },
                        "minItems": 0
                      },
                      "axialStops": {
                        "type": "array",
                        "items": {
                          "type": "object",
                          "additionalProperties": false,
                          "properties": {
                            "direction": {
                              "enum": [
                                "negative",
                                "positive"
                              ]
                            },
                            "movingPartId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "supportPartId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "allowanceMm": {
                              "type": "number",
                              "minimum": 0
                            }
                          },
                          "required": [
                            "direction",
                            "movingPartId",
                            "supportPartId",
                            "allowanceMm"
                          ]
                        },
                        "minItems": 0
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "bodyAId",
                      "bodyBId",
                      "anchorAmm",
                      "anchorBmm",
                      "type",
                      "axisAUnit",
                      "axisBUnit",
                      "limitsRad",
                      "bearingSeats",
                      "axialStops"
                    ]
                  },
                  {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "bodyAId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "bodyBId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "anchorAmm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "anchorBmm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "type": {
                        "const": "prismatic"
                      },
                      "axisAUnit": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "axisBUnit": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 3,
                        "maxItems": 3
                      },
                      "limitsMm": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 2,
                        "maxItems": 2
                      },
                      "guidePartIds": {
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        },
                        "minItems": 0,
                        "uniqueItems": true
                      },
                      "movingPartIds": {
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        },
                        "minItems": 0,
                        "uniqueItems": true
                      },
                      "runningClearanceMm": {
                        "type": "number",
                        "minimum": 0
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "bodyAId",
                      "bodyBId",
                      "anchorAmm",
                      "anchorBmm",
                      "type",
                      "axisAUnit",
                      "axisBUnit",
                      "limitsMm",
                      "guidePartIds",
                      "movingPartIds",
                      "runningClearanceMm"
                    ]
                  }
                ]
              },
              "minItems": 0
            },
            "drives": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "type": {
                    "const": "revolute-velocity"
                  },
                  "shaftId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "jointId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "angularVelocityRadPerSec": {
                    "type": "number"
                  },
                  "torqueLimitNmm": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  },
                  "velocityGainPerSec": {
                    "type": "number",
                    "exclusiveMinimum": 0,
                    "description": "P速度控制响应 s^-1；省略沿用40且不改写旧工程。响应更高会更积极追踪目标速度，但实际扭矩仍受torqueLimitNmm约束，不能保证实际rpm。"
                  }
                },
                "required": [
                  "id",
                  "name",
                  "type",
                  "shaftId",
                  "jointId",
                  "angularVelocityRadPerSec",
                  "torqueLimitNmm"
                ]
              },
              "minItems": 0
            },
            "sliderCranks": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "crankShaftId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "rodBodyId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "sliderBodyId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "crankPinJointId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "sliderPinJointId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "sliderGuideJointId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "crankRadiusMm": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  },
                  "rodLengthMm": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  },
                  "offsetMm": {
                    "type": "number"
                  },
                  "branch": {
                    "enum": [
                      "positive",
                      "negative"
                    ]
                  }
                },
                "required": [
                  "id",
                  "name",
                  "crankShaftId",
                  "rodBodyId",
                  "sliderBodyId",
                  "crankPinJointId",
                  "sliderPinJointId",
                  "sliderGuideJointId",
                  "crankRadiusMm",
                  "rodLengthMm",
                  "offsetMm",
                  "branch"
                ]
              },
              "minItems": 0
            },
            "mechanisms": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "bodyIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "shaftIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "gearIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "meshIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "motionJointIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "driveIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "sliderCrankIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "generatedModuleIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "frameBodyIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "internalGearIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "rackIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "camIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "fixedGearBindingIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "internalMeshIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "rackMeshIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "planetaryIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "camFollowerIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "fourBarIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  }
                },
                "required": [
                  "id",
                  "name",
                  "bodyIds",
                  "shaftIds",
                  "gearIds",
                  "meshIds",
                  "motionJointIds",
                  "driveIds",
                  "sliderCrankIds",
                  "generatedModuleIds",
                  "frameBodyIds"
                ]
              },
              "minItems": 0
            },
            "generatedModules": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "recipe": {
                    "oneOf": [
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "shaft-stack"
                          },
                          "diameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "discCount": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 9007199254740991
                          },
                          "collarDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "diameterMm",
                          "discCount",
                          "collarDiameterMm",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      },
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "bearing-support"
                          },
                          "widthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "heightMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "boreDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "shaftLengthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "radialClearanceMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "axialClearanceMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "baseWidthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "baseDepthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "widthMm",
                          "heightMm",
                          "boreDiameterMm",
                          "shaftLengthMm",
                          "radialClearanceMm",
                          "axialClearanceMm",
                          "baseWidthMm",
                          "baseDepthMm",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      },
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "ring"
                          },
                          "purpose": {
                            "enum": [
                              "hub",
                              "washer",
                              "collar"
                            ]
                          },
                          "outerDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "boreDiameterMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "discCount": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 9007199254740991
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "purpose",
                          "outerDiameterMm",
                          "boreDiameterMm",
                          "discCount",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      },
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "square-pin"
                          },
                          "widthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "journalDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "discCount": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 9007199254740991
                          },
                          "collarDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "widthMm",
                          "journalDiameterMm",
                          "discCount",
                          "collarDiameterMm",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      },
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "crank"
                          },
                          "radiusMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "armWidthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "hubBoreDiameterMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "pinHoleDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "radiusMm",
                          "armWidthMm",
                          "hubBoreDiameterMm",
                          "pinHoleDiameterMm",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      },
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "connecting-rod"
                          },
                          "pinDistanceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "widthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "pinHoleDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "pinDistanceMm",
                          "widthMm",
                          "pinHoleDiameterMm",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      },
                      {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "type": {
                            "const": "slider-guide"
                          },
                          "travelMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "initialPositionMm": {
                            "type": "number"
                          },
                          "sliderWidthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "sliderLengthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "railWidthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "clearanceMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "verticalClearanceMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "pinHoleDiameterMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stopWidthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "stockId": {
                            "anyOf": [
                              {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "type",
                          "travelMm",
                          "initialPositionMm",
                          "sliderWidthMm",
                          "sliderLengthMm",
                          "railWidthMm",
                          "clearanceMm",
                          "verticalClearanceMm",
                          "pinHoleDiameterMm",
                          "stopWidthMm",
                          "stockId",
                          "chordToleranceMm"
                        ]
                      }
                    ]
                  },
                  "partIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 1,
                    "uniqueItems": true
                  },
                  "referencePartId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "moduleId": {
                    "anyOf": [
                      {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "sourceJointIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "generatorVersion": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "partGeometryDigests": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "additionalProperties": false,
                      "properties": {
                        "partId": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        },
                        "geometryDigest": {
                          "type": "string",
                          "pattern": "^[0-9a-f]{64}$"
                        }
                      },
                      "required": [
                        "partId",
                        "geometryDigest"
                      ]
                    },
                    "minItems": 1
                  },
                  "attachment": {
                    "enum": [
                      "parametric",
                      "detached"
                    ]
                  }
                },
                "required": [
                  "id",
                  "name",
                  "recipe",
                  "partIds",
                  "referencePartId",
                  "moduleId",
                  "sourceJointIds",
                  "generatorVersion",
                  "partGeometryDigests",
                  "attachment"
                ]
              },
              "minItems": 0
            },
            "migrationWarnings": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "jointId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "code": {
                    "const": "LEGACY_NAME_BASED_LOCK"
                  },
                  "source": {
                    "const": "glue-groups-name-rule"
                  },
                  "originalJointDigest": {
                    "type": "string",
                    "pattern": "^[0-9a-f]{64}$"
                  },
                  "confirmationSourceDigest": {
                    "anyOf": [
                      {
                        "type": "string",
                        "pattern": "^[0-9a-f]{64}$"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "state": {
                    "enum": [
                      "unreviewed",
                      "confirmed-contact",
                      "replaced-explicitly"
                    ]
                  },
                  "replacementMotionJointId": {
                    "anyOf": [
                      {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "jointId",
                  "code",
                  "source",
                  "originalJointDigest",
                  "confirmationSourceDigest",
                  "state",
                  "replacementMotionJointId"
                ]
              },
              "minItems": 0
            },
            "g2": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "schemaVersion": {
                  "const": 1
                },
                "internalGears": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "internal-spur"
                      },
                      "partId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "stockId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "shaftId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "fixedBodyId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "phaseRad": {
                        "type": "number"
                      },
                      "generation": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "generatorVersion": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          "geometryDigest": {
                            "type": "string",
                            "pattern": "^[0-9a-f]{64}$"
                          },
                          "recipeDigest": {
                            "type": "string",
                            "pattern": "^[0-9a-f]{64}$"
                          },
                          "attachment": {
                            "enum": [
                              "parametric",
                              "detached"
                            ]
                          }
                        },
                        "required": [
                          "generatorVersion",
                          "geometryDigest",
                          "recipeDigest",
                          "attachment"
                        ]
                      },
                      "parameters": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "teeth": {
                            "type": "integer",
                            "minimum": 3,
                            "maximum": 9007199254740991
                          },
                          "moduleMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "pressureAngleDeg": {
                            "type": "number",
                            "minimum": 14.5,
                            "maximum": 30
                          },
                          "profileShift": {
                            "const": 0
                          },
                          "backlashMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "minimumFeatureMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "minimumBridgeMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "rimWidthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "teeth",
                          "moduleMm",
                          "pressureAngleDeg",
                          "profileShift",
                          "backlashMm",
                          "minimumFeatureMm",
                          "minimumBridgeMm",
                          "chordToleranceMm",
                          "rimWidthMm"
                        ]
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "partId",
                      "stockId",
                      "shaftId",
                      "fixedBodyId",
                      "phaseRad",
                      "generation",
                      "parameters"
                    ]
                  },
                  "minItems": 0
                },
                "racks": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "rack"
                      },
                      "partId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "stockId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "bodyId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "prismaticJointId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "parameters": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "teeth": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 100000
                          },
                          "moduleMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "pressureAngleDeg": {
                            "type": "number",
                            "minimum": 14.5,
                            "maximum": 30
                          },
                          "profileShift": {
                            "const": 0
                          },
                          "backlashMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "minimumFeatureMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "minimumBridgeMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "backingDepthMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "mountingHoles": {
                            "type": "array",
                            "items": {
                              "type": "object",
                              "additionalProperties": false,
                              "properties": {
                                "center": {
                                  "type": "array",
                                  "items": {
                                    "type": "number"
                                  },
                                  "minItems": 2,
                                  "maxItems": 2
                                },
                                "diameterMm": {
                                  "type": "number",
                                  "exclusiveMinimum": 0
                                }
                              },
                              "required": [
                                "center",
                                "diameterMm"
                              ]
                            },
                            "minItems": 0
                          }
                        },
                        "required": [
                          "teeth",
                          "moduleMm",
                          "pressureAngleDeg",
                          "profileShift",
                          "backlashMm",
                          "minimumFeatureMm",
                          "minimumBridgeMm",
                          "chordToleranceMm",
                          "backingDepthMm",
                          "mountingHoles"
                        ]
                      },
                      "generation": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "generatorVersion": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          "geometryDigest": {
                            "type": "string",
                            "pattern": "^[0-9a-f]{64}$"
                          },
                          "recipeDigest": {
                            "type": "string",
                            "pattern": "^[0-9a-f]{64}$"
                          },
                          "attachment": {
                            "enum": [
                              "parametric",
                              "detached"
                            ]
                          }
                        },
                        "required": [
                          "generatorVersion",
                          "geometryDigest",
                          "recipeDigest",
                          "attachment"
                        ]
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "partId",
                      "stockId",
                      "bodyId",
                      "prismaticJointId",
                      "parameters",
                      "generation"
                    ]
                  },
                  "minItems": 0
                },
                "cams": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "inline-roller-cam"
                      },
                      "partId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "stockId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "shaftId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "fixedBodyId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "phaseRad": {
                        "type": "number"
                      },
                      "generation": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "generatorVersion": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          "geometryDigest": {
                            "type": "string",
                            "pattern": "^[0-9a-f]{64}$"
                          },
                          "recipeDigest": {
                            "type": "string",
                            "pattern": "^[0-9a-f]{64}$"
                          },
                          "attachment": {
                            "enum": [
                              "parametric",
                              "detached"
                            ]
                          }
                        },
                        "required": [
                          "generatorVersion",
                          "geometryDigest",
                          "recipeDigest",
                          "attachment"
                        ]
                      },
                      "parameters": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "baseRadiusMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "liftMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "rollerRadiusMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "riseAngleDeg": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "highDwellAngleDeg": {
                            "type": "number",
                            "minimum": 0
                          },
                          "returnAngleDeg": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "lowDwellAngleDeg": {
                            "type": "number",
                            "minimum": 0
                          },
                          "boreDiameterMm": {
                            "type": "number",
                            "minimum": 0
                          },
                          "maximumPressureAngleDeg": {
                            "type": "number",
                            "exclusiveMinimum": 0,
                            "exclusiveMaximum": 90
                          },
                          "minimumBridgeMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          },
                          "chordToleranceMm": {
                            "type": "number",
                            "exclusiveMinimum": 0
                          }
                        },
                        "required": [
                          "baseRadiusMm",
                          "liftMm",
                          "rollerRadiusMm",
                          "riseAngleDeg",
                          "highDwellAngleDeg",
                          "returnAngleDeg",
                          "lowDwellAngleDeg",
                          "boreDiameterMm",
                          "maximumPressureAngleDeg",
                          "minimumBridgeMm",
                          "chordToleranceMm"
                        ]
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "partId",
                      "stockId",
                      "shaftId",
                      "fixedBodyId",
                      "phaseRad",
                      "generation",
                      "parameters"
                    ]
                  },
                  "minItems": 0
                },
                "fixedGearBindings": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "fixed-external-gear"
                      },
                      "gearId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "fixedBodyId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "gearId",
                      "fixedBodyId"
                    ]
                  },
                  "minItems": 0
                },
                "internalMeshes": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "internal"
                      },
                      "pinionGearId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "internalGearId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "phaseDifferenceRad": {
                        "type": "number"
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "pinionGearId",
                      "internalGearId",
                      "phaseDifferenceRad"
                    ]
                  },
                  "minItems": 0
                },
                "rackMeshes": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "rack-pinion"
                      },
                      "pinionGearId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "rackId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "travelSign": {
                        "enum": [
                          1,
                          -1
                        ]
                      },
                      "phaseInvariantRad": {
                        "type": "number"
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "pinionGearId",
                      "rackId",
                      "travelSign",
                      "phaseInvariantRad"
                    ]
                  },
                  "minItems": 0
                },
                "planetaries": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "standard-planetary"
                      },
                      "sunGearId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "ringGearId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "carrierBodyId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "carrierShaftId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "carrierAxisJointId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "inputMember": {
                        "enum": [
                          "sun",
                          "ring",
                          "carrier"
                        ]
                      },
                      "fixedMember": {
                        "enum": [
                          "sun",
                          "ring",
                          "carrier"
                        ]
                      },
                      "planets": {
                        "type": "array",
                        "items": {
                          "type": "object",
                          "additionalProperties": false,
                          "properties": {
                            "gearId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "shaftId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "carrierJointId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "carrierSupportPartId": {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 256
                            },
                            "carrierHoleIndex": {
                              "type": "integer",
                              "minimum": 0
                            }
                          },
                          "required": [
                            "gearId",
                            "shaftId",
                            "carrierJointId",
                            "carrierSupportPartId",
                            "carrierHoleIndex"
                          ]
                        },
                        "minItems": 1
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "sunGearId",
                      "ringGearId",
                      "carrierBodyId",
                      "carrierShaftId",
                      "carrierAxisJointId",
                      "inputMember",
                      "fixedMember",
                      "planets"
                    ]
                  },
                  "minItems": 0
                },
                "camFollowers": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "inline-roller-follower"
                      },
                      "camId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "followerBodyId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "guideJointId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "rollerBodyId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "rollerPartIds": {
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        },
                        "minItems": 1,
                        "uniqueItems": true
                      },
                      "rollerShaftId": {
                        "anyOf": [
                          {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 256
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "rollerJointId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "rollerSpin": {
                        "enum": [
                          "free",
                          "ideal-no-slip"
                        ]
                      },
                      "closure": {
                        "oneOf": [
                          {
                            "type": "object",
                            "additionalProperties": false,
                            "properties": {
                              "type": {
                                "const": "unassigned"
                              }
                            },
                            "required": [
                              "type"
                            ]
                          },
                          {
                            "type": "object",
                            "additionalProperties": false,
                            "properties": {
                              "type": {
                                "const": "gravity"
                              },
                              "gravityDirectionWorldUnit": {
                                "type": "array",
                                "items": {
                                  "type": "number"
                                },
                                "minItems": 3,
                                "maxItems": 3
                              }
                            },
                            "required": [
                              "type",
                              "gravityDirectionWorldUnit"
                            ]
                          },
                          {
                            "type": "object",
                            "additionalProperties": false,
                            "properties": {
                              "type": {
                                "const": "closed-track"
                              },
                              "trackBodyId": {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 256
                              },
                              "trackPartIds": {
                                "type": "array",
                                "items": {
                                  "type": "string",
                                  "minLength": 1,
                                  "maxLength": 256
                                },
                                "minItems": 1,
                                "uniqueItems": true
                              },
                              "slots": {
                                "type": "array",
                                "items": {
                                  "type": "object",
                                  "additionalProperties": false,
                                  "properties": {
                                    "partId": {
                                      "type": "string",
                                      "minLength": 1,
                                      "maxLength": 256
                                    },
                                    "holeIndex": {
                                      "type": "integer",
                                      "minimum": 0
                                    }
                                  },
                                  "required": [
                                    "partId",
                                    "holeIndex"
                                  ]
                                },
                                "minItems": 1
                              }
                            },
                            "required": [
                              "type",
                              "trackBodyId",
                              "trackPartIds",
                              "slots"
                            ]
                          }
                        ]
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "camId",
                      "followerBodyId",
                      "guideJointId",
                      "rollerBodyId",
                      "rollerPartIds",
                      "rollerShaftId",
                      "rollerJointId",
                      "rollerSpin",
                      "closure"
                    ]
                  },
                  "minItems": 0
                },
                "fourBars": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "type": {
                        "const": "four-bar"
                      },
                      "frameBodyId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "inputShaftId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "couplerBodyId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "outputShaftId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "inputFrameJointId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "inputCouplerJointId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "couplerOutputJointId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "outputFrameJointId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "groundLengthMm": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "inputLengthMm": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "couplerLengthMm": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "outputLengthMm": {
                        "type": "number",
                        "exclusiveMinimum": 0
                      },
                      "branch": {
                        "enum": [
                          "positive",
                          "negative"
                        ]
                      },
                      "inputAngleRangeRad": {
                        "type": "array",
                        "items": {
                          "type": "number"
                        },
                        "minItems": 2,
                        "maxItems": 2
                      }
                    },
                    "required": [
                      "id",
                      "name",
                      "type",
                      "frameBodyId",
                      "inputShaftId",
                      "couplerBodyId",
                      "outputShaftId",
                      "inputFrameJointId",
                      "inputCouplerJointId",
                      "couplerOutputJointId",
                      "outputFrameJointId",
                      "groundLengthMm",
                      "inputLengthMm",
                      "couplerLengthMm",
                      "outputLengthMm",
                      "branch",
                      "inputAngleRangeRad"
                    ]
                  },
                  "minItems": 0
                }
              },
              "required": [
                "schemaVersion",
                "internalGears",
                "racks",
                "cams",
                "fixedGearBindings",
                "internalMeshes",
                "rackMeshes",
                "planetaries"
              ]
            }
          },
          "required": [
            "schemaVersion",
            "requiredFeatures",
            "bodies",
            "shafts",
            "gears",
            "meshes",
            "motionJoints",
            "drives",
            "sliderCranks",
            "mechanisms",
            "generatedModules",
            "migrationWarnings"
          ]
        },
        "extensions": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "requiredChecks": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 0,
              "uniqueItems": true
            },
            "recipes": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "provider": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "version": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "command": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "parameters": {
                    "type": "object"
                  },
                  "partIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "fingerprint": {
                    "type": "string"
                  }
                },
                "required": [
                  "id",
                  "provider",
                  "version",
                  "command",
                  "parameters",
                  "partIds",
                  "fingerprint"
                ]
              },
              "minItems": 0
            }
          },
          "required": []
        }
      },
      "required": [
        "schemaVersion",
        "id",
        "name",
        "revision",
        "createdAt",
        "updatedAt",
        "settings",
        "parts",
        "modules",
        "joints",
        "materials",
        "assets",
        "steps",
        "cameras"
      ]
    },
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "replace": {
      "type": "boolean"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "project"
  ]
}
```

## kap_project_validate

【单独调用】检查工程结构、轮廓、引用和连接。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_part_create

【可入阶段/批处理，可用 as】创建矩形、圆形或任意多边形薄板；角度为XYZ欧拉度。stockId 指定物理生产板材，省略/null 使用默认板材；省略 thickness 时随所选板材厚度，materialId 仅控制外观。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "code": {
      "type": "string"
    },
    "outline": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "number"
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 3,
      "maxItems": 10000
    },
    "holes": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 3,
        "maxItems": 10000
      },
      "minItems": 0,
      "maxItems": 1000
    },
    "thickness": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "visible": {
      "type": "boolean"
    },
    "locked": {
      "type": "boolean"
    },
    "notes": {
      "type": "string"
    },
    "flipPrint": {
      "type": "boolean"
    },
    "printFeatures": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "type": {
            "enum": [
              "beam",
              "line"
            ]
          },
          "from": {
            "type": "array",
            "items": {
              "type": "number"
            },
            "minItems": 2,
            "maxItems": 2
          },
          "to": {
            "type": "array",
            "items": {
              "type": "number"
            },
            "minItems": 2,
            "maxItems": 2
          },
          "width": {
            "type": "number",
            "exclusiveMinimum": 0
          },
          "color": {
            "type": "string",
            "pattern": "^#[0-9a-fA-F]{6}$"
          }
        },
        "required": [
          "type",
          "from",
          "to",
          "width"
        ]
      },
      "minItems": 0
    },
    "shape": {
      "enum": [
        "rectangle",
        "circle",
        "polygon"
      ]
    },
    "width": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "height": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "radius": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "segments": {
      "type": "integer",
      "minimum": 8,
      "maximum": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_part_list

【单独调用】列出工程中的part对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_part_get

【单独调用】读取指定part对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_part_delete

【可入阶段/批处理】删除指定part，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_module_list

【单独调用】列出工程中的module对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_module_get

【单独调用】读取指定module对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "moduleId"
  ]
}
```

## kap_module_delete

【可入阶段/批处理】删除指定module，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "moduleId"
  ]
}
```

## kap_joint_list

【单独调用】列出工程中的joint对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_joint_get

【单独调用】读取指定joint对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "jointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "jointId"
  ]
}
```

## kap_joint_delete

【可入阶段/批处理】删除指定joint，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "jointId"
  ]
}
```

## kap_material_list

【单独调用】列出工程中的material对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_material_get

【单独调用】读取指定material对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "materialId"
  ]
}
```

## kap_material_delete

【可入阶段/批处理】删除指定material，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "materialId"
  ]
}
```

## kap_asset_list

【单独调用】列出工程中的asset对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_asset_get

【单独调用】读取指定asset对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "assetId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "assetId"
  ]
}
```

## kap_asset_delete

【可入阶段/批处理】删除指定asset，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "assetId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "assetId"
  ]
}
```

## kap_step_list

【单独调用】列出工程中的step对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_step_get

【单独调用】读取指定step对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "stepId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "stepId"
  ]
}
```

## kap_step_delete

【可入阶段/批处理】删除指定step，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stepId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "stepId"
  ]
}
```

## kap_camera_list

【单独调用】列出工程中的camera对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_camera_get

【单独调用】读取指定camera对象。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cameraId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "cameraId"
  ]
}
```

## kap_camera_delete

【可入阶段/批处理】删除指定camera，检查或清理关联引用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "cameraId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "cameraId"
  ]
}
```

## kap_part_update

【可入阶段/批处理】更新零件属性；锁定零件仅允许单独解锁。修改 stockId 时自动同步所选生产板材厚度，除非同时明确 thickness；孔槽/连接不自动修改，生产前需重新检查。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "code": {
          "type": "string"
        },
        "outline": {
          "type": "array",
          "items": {
            "type": "array",
            "items": {
              "type": "number"
            },
            "minItems": 2,
            "maxItems": 2
          },
          "minItems": 3,
          "maxItems": 10000
        },
        "holes": {
          "type": "array",
          "items": {
            "type": "array",
            "items": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 2,
              "maxItems": 2
            },
            "minItems": 3,
            "maxItems": 10000
          },
          "minItems": 0,
          "maxItems": 1000
        },
        "thickness": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "rotation": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "moduleId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "materialId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "stockId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "visible": {
          "type": "boolean"
        },
        "locked": {
          "type": "boolean"
        },
        "notes": {
          "type": "string"
        },
        "flipPrint": {
          "type": "boolean"
        },
        "printFeatures": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "type": {
                "enum": [
                  "beam",
                  "line"
                ]
              },
              "from": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "to": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "width": {
                "type": "number",
                "exclusiveMinimum": 0
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              }
            },
            "required": [
              "type",
              "from",
              "to",
              "width"
            ]
          },
          "minItems": 0
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "partId",
    "changes"
  ]
}
```

## kap_stock_list

【单独调用】列出工程生产板材、完整制造参数及已分配零件。第一项 id:null 表示工程默认板材；外观材质球与物理板材相互独立。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_stock_get

【单独调用】读取一款生产板材及已分配零件；stockId:null 读取工程默认板材。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "projectId",
    "stockId"
  ]
}
```

## kap_stock_create

【可入阶段/批处理，可用 as】创建独立生产板材，manufacturing 可部分指定，未指定项从工程默认板材复制，后续互不联动。name 与 manufacturing.materialName 同步；返回 id 可供阶段别名引用。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "manufacturing": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "process": {
          "enum": [
            "die-cut",
            "laser"
          ]
        },
        "sheetWidth": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 3000
        },
        "sheetHeight": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 3000
        },
        "margin": {
          "type": "number",
          "minimum": 0
        },
        "spacing": {
          "type": "number",
          "minimum": 0
        },
        "bleed": {
          "type": "number",
          "minimum": 0
        },
        "kerf": {
          "type": "number",
          "minimum": 0
        },
        "fitClearance": {
          "type": "number",
          "minimum": 0
        },
        "minFeature": {
          "type": "number",
          "minimum": 0
        },
        "minBridge": {
          "type": "number",
          "minimum": 0
        },
        "printDpi": {
          "type": "integer",
          "minimum": 72,
          "maximum": 600
        },
        "duplexFlip": {
          "enum": [
            "long-edge",
            "short-edge"
          ]
        },
        "registrationMarks": {
          "type": "boolean"
        },
        "allowRotation": {
          "type": "boolean"
        },
        "materialName": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "materialThickness": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "partLabels": {
          "type": "boolean"
        },
        "labelFontSizeMm": {
          "type": "number",
          "minimum": 1.5,
          "maximum": 8
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_stock_update

【可入阶段/批处理】更新板材名称或部分制造参数；stockId:null 编辑默认板材。默认同步已绑定零件的实际厚度，syncThickness:false 保留现有厚度并由生产检查检查匹配。影响锁定零件时整体拒绝；不改变孔槽、接头或位置，厚度变化后需重检连接。旧排版失效。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "manufacturing": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "process": {
              "enum": [
                "die-cut",
                "laser"
              ]
            },
            "sheetWidth": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 3000
            },
            "sheetHeight": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 3000
            },
            "margin": {
              "type": "number",
              "minimum": 0
            },
            "spacing": {
              "type": "number",
              "minimum": 0
            },
            "bleed": {
              "type": "number",
              "minimum": 0
            },
            "kerf": {
              "type": "number",
              "minimum": 0
            },
            "fitClearance": {
              "type": "number",
              "minimum": 0
            },
            "minFeature": {
              "type": "number",
              "minimum": 0
            },
            "minBridge": {
              "type": "number",
              "minimum": 0
            },
            "printDpi": {
              "type": "integer",
              "minimum": 72,
              "maximum": 600
            },
            "duplexFlip": {
              "enum": [
                "long-edge",
                "short-edge"
              ]
            },
            "registrationMarks": {
              "type": "boolean"
            },
            "allowRotation": {
              "type": "boolean"
            },
            "materialName": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "materialThickness": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "partLabels": {
              "type": "boolean"
            },
            "labelFontSizeMm": {
              "type": "number",
              "minimum": 1.5,
              "maximum": 8
            }
          },
          "required": []
        }
      },
      "required": []
    },
    "syncThickness": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "stockId",
    "changes"
  ]
}
```

## kap_stock_assign

【可入阶段/批处理】给已有零件分配物理生产板材；stockId:null 使用默认板材。partIds 或 moduleId 二选一；moduleId 仅作用于当前模块成员，不影响未来加入的零件。默认同步实际厚度，syncThickness:false 保留厚度供预检；不改孔槽/接头/位置，有锁定成员整体失败，旧排版失效。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "syncThickness": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "stockId"
  ]
}
```

## kap_stock_delete

【可入阶段/批处理】删除自定义板材；被零件引用时必须明确 replacementStockId（null 为默认板材），先原子重分配并默认同步实际厚度，再删除。不能删除默认板材，有锁定引用零件时失败；syncThickness:false 保留厚度供生产预检。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stockId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "replacementStockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "syncThickness": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "stockId"
  ]
}
```

## kap_part_duplicate

【可入阶段/批处理，可用 as】复制零件并生成新ID。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "offset": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_part_transform

【可入阶段/批处理】设置或增量修改位姿；增量旋转按world/local空间组合。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "relative": {
      "type": "boolean"
    },
    "space": {
      "enum": [
        "world",
        "local"
      ]
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_part_resize

【可入阶段/批处理】按包围盒缩放轮廓、孔洞和接头本地锚点，板厚单独指定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "width": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "height": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "thickness": {
      "type": "number",
      "exclusiveMinimum": 0
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_profile_set

【可入阶段/批处理】替换外轮廓和可选孔洞。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "outline": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "number"
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 3,
      "maxItems": 10000
    },
    "holes": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 3,
        "maxItems": 10000
      },
      "minItems": 0,
      "maxItems": 1000
    }
  },
  "required": [
    "projectId",
    "partId",
    "outline"
  ]
}
```

## kap_profile_vertex_add

【可入阶段/批处理】插入轮廓顶点。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "ring": {
      "enum": [
        "outline",
        "hole"
      ]
    },
    "holeIndex": {
      "type": "integer",
      "minimum": 0
    },
    "index": {
      "type": "integer",
      "minimum": 0
    },
    "point": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    }
  },
  "required": [
    "projectId",
    "partId",
    "index",
    "point"
  ]
}
```

## kap_profile_vertex_update

【可入阶段/批处理】更新轮廓顶点。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "ring": {
      "enum": [
        "outline",
        "hole"
      ]
    },
    "holeIndex": {
      "type": "integer",
      "minimum": 0
    },
    "index": {
      "type": "integer",
      "minimum": 0
    },
    "point": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    }
  },
  "required": [
    "projectId",
    "partId",
    "index",
    "point"
  ]
}
```

## kap_profile_vertex_remove

【可入阶段/批处理】删除轮廓顶点。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "ring": {
      "enum": [
        "outline",
        "hole"
      ]
    },
    "holeIndex": {
      "type": "integer",
      "minimum": 0
    },
    "index": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId",
    "partId",
    "index"
  ]
}
```

## kap_profile_hole_add

【可入阶段/批处理】增加严格位于外轮廓内的孔。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "outline": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "number"
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 3,
      "maxItems": 10000
    }
  },
  "required": [
    "projectId",
    "partId",
    "outline"
  ]
}
```

## kap_profile_hole_update

【可入阶段/批处理】替换孔洞轮廓。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "holeIndex": {
      "type": "integer",
      "minimum": 0
    },
    "outline": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "number"
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 3,
      "maxItems": 10000
    }
  },
  "required": [
    "projectId",
    "partId",
    "holeIndex",
    "outline"
  ]
}
```

## kap_profile_hole_delete

【可入阶段/批处理】删除孔洞。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "holeIndex": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId",
    "partId",
    "holeIndex"
  ]
}
```

## kap_profile_boolean

【可入阶段/批处理】对二维轮廓进行并集或差集；拒绝分离零件。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "operation": {
      "enum": [
        "union",
        "difference"
      ]
    },
    "polygon": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "number"
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 3,
      "maxItems": 10000
    }
  },
  "required": [
    "projectId",
    "partId",
    "operation",
    "polygon"
  ]
}
```

## kap_profile_tab_add

【可入阶段/批处理】将矩形插舌与零件并为一片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "center": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "width": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "depth": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "angle": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "partId",
    "center",
    "width",
    "depth"
  ]
}
```

## kap_profile_slot_add

【可入阶段/批处理】用矩形差集生成内部槽或边缘半槽。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "center": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "width": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "depth": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "angle": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "partId",
    "center",
    "width",
    "depth"
  ]
}
```

## kap_module_create

【可入阶段/批处理，可用 as】创建module并生成稳定ID。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "color": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}$"
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "notes": {
      "type": "string"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_module_update

【可入阶段/批处理】更新module属性。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "color": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "notes": {
          "type": "string"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "moduleId",
    "changes"
  ]
}
```

## kap_joint_create

【可入阶段/批处理，可用 as】记录两个零件间的已有连接或点胶，不修改几何。新开孔并生成插舌用 kap_connector_create。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "enum": [
        "tab-slot",
        "cross-lap",
        "glue"
      ]
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "anchorA": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "anchorB": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    },
    "notes": {
      "type": "string"
    },
    "tab": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "width": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "depth": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "direction": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        }
      },
      "required": [
        "width",
        "depth",
        "direction"
      ]
    }
  },
  "required": [
    "projectId",
    "partA",
    "partB"
  ]
}
```

## kap_joint_update

【可入阶段/批处理】更新joint属性。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "enum": [
            "tab-slot",
            "cross-lap",
            "glue"
          ]
        },
        "partA": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "partB": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "anchorA": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "anchorB": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "clearance": {
          "type": "number",
          "minimum": 0
        },
        "notes": {
          "type": "string"
        },
        "tab": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "width": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "depth": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "direction": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 2,
              "maxItems": 2
            }
          },
          "required": [
            "width",
            "depth",
            "direction"
          ]
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "jointId",
    "changes"
  ]
}
```

## kap_material_create

【可入阶段/批处理，可用 as】创建material并生成稳定ID。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "enum": [
        "paper",
        "wood",
        "brick",
        "plaster",
        "stone",
        "roof",
        "tile",
        "image"
      ]
    },
    "color": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}$"
    },
    "backColor": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}$"
    },
    "edgeColor": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}$"
    },
    "roughness": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    },
    "textureAssetId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "backTextureAssetId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "textureScale": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "textureRotation": {
      "type": "number"
    },
    "textureOffset": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "backTextureScale": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "backTextureOffset": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "backTextureRotation": {
      "type": "number"
    },
    "textureFilters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "brightness": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        },
        "contrast": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        },
        "saturation": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        }
      },
      "required": []
    },
    "backTextureFilters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "brightness": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        },
        "contrast": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        },
        "saturation": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        }
      },
      "required": []
    },
    "presetId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "backPresetId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "texturePeriodMm": {
      "type": "array",
      "items": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "minItems": 2,
      "maxItems": 2
    },
    "backTexturePeriodMm": {
      "type": "array",
      "items": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "minItems": 2,
      "maxItems": 2
    },
    "metalness": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    },
    "backRoughness": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    },
    "backMetalness": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    },
    "textureLayers": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "assetId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "visible": {
            "type": "boolean"
          },
          "opacity": {
            "type": "number",
            "minimum": 0,
            "maximum": 1
          },
          "position": {
            "type": "array",
            "items": {
              "type": "number"
            },
            "minItems": 2,
            "maxItems": 2
          },
          "size": {
            "type": "array",
            "items": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "minItems": 2,
            "maxItems": 2
          },
          "rotation": {
            "type": "number"
          },
          "flipX": {
            "type": "boolean"
          },
          "flipY": {
            "type": "boolean"
          },
          "fit": {
            "enum": [
              "contain",
              "cover",
              "stretch"
            ]
          }
        },
        "required": [
          "id",
          "name",
          "assetId",
          "visible",
          "opacity",
          "position",
          "size",
          "rotation",
          "flipX",
          "flipY",
          "fit"
        ]
      },
      "minItems": 0,
      "maxItems": 32
    },
    "backTextureLayers": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "assetId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "visible": {
            "type": "boolean"
          },
          "opacity": {
            "type": "number",
            "minimum": 0,
            "maximum": 1
          },
          "position": {
            "type": "array",
            "items": {
              "type": "number"
            },
            "minItems": 2,
            "maxItems": 2
          },
          "size": {
            "type": "array",
            "items": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "minItems": 2,
            "maxItems": 2
          },
          "rotation": {
            "type": "number"
          },
          "flipX": {
            "type": "boolean"
          },
          "flipY": {
            "type": "boolean"
          },
          "fit": {
            "enum": [
              "contain",
              "cover",
              "stretch"
            ]
          }
        },
        "required": [
          "id",
          "name",
          "assetId",
          "visible",
          "opacity",
          "position",
          "size",
          "rotation",
          "flipX",
          "flipY",
          "fit"
        ]
      },
      "minItems": 0,
      "maxItems": 32
    },
    "normalMap": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "source": {
          "enum": [
            "auto",
            "normal",
            "height",
            "off"
          ]
        },
        "assetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "strength": {
          "type": "number",
          "minimum": 0,
          "maximum": 4
        },
        "convention": {
          "enum": [
            "opengl",
            "directx"
          ]
        },
        "heightMm": {
          "type": "number",
          "minimum": 0.01,
          "maximum": 10
        },
        "printEnabled": {
          "type": "boolean"
        },
        "printStrength": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "lightAzimuth": {
          "type": "number",
          "minimum": -180,
          "maximum": 180
        },
        "lightElevation": {
          "type": "number",
          "minimum": 5,
          "maximum": 90
        }
      },
      "required": []
    },
    "backNormalMap": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "source": {
          "enum": [
            "auto",
            "normal",
            "height",
            "off"
          ]
        },
        "assetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "strength": {
          "type": "number",
          "minimum": 0,
          "maximum": 4
        },
        "convention": {
          "enum": [
            "opengl",
            "directx"
          ]
        },
        "heightMm": {
          "type": "number",
          "minimum": 0.01,
          "maximum": 10
        },
        "printEnabled": {
          "type": "boolean"
        },
        "printStrength": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "lightAzimuth": {
          "type": "number",
          "minimum": -180,
          "maximum": 180
        },
        "lightElevation": {
          "type": "number",
          "minimum": 5,
          "maximum": 90
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_material_update

【可入阶段/批处理】更新material属性。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "enum": [
            "paper",
            "wood",
            "brick",
            "plaster",
            "stone",
            "roof",
            "tile",
            "image"
          ]
        },
        "color": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "backColor": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "edgeColor": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "roughness": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "textureAssetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "backTextureAssetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "textureScale": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "textureRotation": {
          "type": "number"
        },
        "textureOffset": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "backTextureScale": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "backTextureOffset": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "backTextureRotation": {
          "type": "number"
        },
        "textureFilters": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "brightness": {
              "type": "number",
              "minimum": 0,
              "maximum": 3
            },
            "contrast": {
              "type": "number",
              "minimum": 0,
              "maximum": 3
            },
            "saturation": {
              "type": "number",
              "minimum": 0,
              "maximum": 3
            }
          },
          "required": []
        },
        "backTextureFilters": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "brightness": {
              "type": "number",
              "minimum": 0,
              "maximum": 3
            },
            "contrast": {
              "type": "number",
              "minimum": 0,
              "maximum": 3
            },
            "saturation": {
              "type": "number",
              "minimum": 0,
              "maximum": 3
            }
          },
          "required": []
        },
        "presetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "backPresetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "texturePeriodMm": {
          "type": "array",
          "items": {
            "type": "number",
            "exclusiveMinimum": 0
          },
          "minItems": 2,
          "maxItems": 2
        },
        "backTexturePeriodMm": {
          "type": "array",
          "items": {
            "type": "number",
            "exclusiveMinimum": 0
          },
          "minItems": 2,
          "maxItems": 2
        },
        "metalness": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "backRoughness": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "backMetalness": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "textureLayers": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "assetId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "visible": {
                "type": "boolean"
              },
              "opacity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "position": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "size": {
                "type": "array",
                "items": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "minItems": 2,
                "maxItems": 2
              },
              "rotation": {
                "type": "number"
              },
              "flipX": {
                "type": "boolean"
              },
              "flipY": {
                "type": "boolean"
              },
              "fit": {
                "enum": [
                  "contain",
                  "cover",
                  "stretch"
                ]
              }
            },
            "required": [
              "id",
              "name",
              "assetId",
              "visible",
              "opacity",
              "position",
              "size",
              "rotation",
              "flipX",
              "flipY",
              "fit"
            ]
          },
          "minItems": 0,
          "maxItems": 32
        },
        "backTextureLayers": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "assetId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "visible": {
                "type": "boolean"
              },
              "opacity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "position": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "size": {
                "type": "array",
                "items": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "minItems": 2,
                "maxItems": 2
              },
              "rotation": {
                "type": "number"
              },
              "flipX": {
                "type": "boolean"
              },
              "flipY": {
                "type": "boolean"
              },
              "fit": {
                "enum": [
                  "contain",
                  "cover",
                  "stretch"
                ]
              }
            },
            "required": [
              "id",
              "name",
              "assetId",
              "visible",
              "opacity",
              "position",
              "size",
              "rotation",
              "flipX",
              "flipY",
              "fit"
            ]
          },
          "minItems": 0,
          "maxItems": 32
        },
        "normalMap": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "source": {
              "enum": [
                "auto",
                "normal",
                "height",
                "off"
              ]
            },
            "assetId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "strength": {
              "type": "number",
              "minimum": 0,
              "maximum": 4
            },
            "convention": {
              "enum": [
                "opengl",
                "directx"
              ]
            },
            "heightMm": {
              "type": "number",
              "minimum": 0.01,
              "maximum": 10
            },
            "printEnabled": {
              "type": "boolean"
            },
            "printStrength": {
              "type": "number",
              "minimum": 0,
              "maximum": 1
            },
            "lightAzimuth": {
              "type": "number",
              "minimum": -180,
              "maximum": 180
            },
            "lightElevation": {
              "type": "number",
              "minimum": 5,
              "maximum": 90
            }
          },
          "required": []
        },
        "backNormalMap": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "source": {
              "enum": [
                "auto",
                "normal",
                "height",
                "off"
              ]
            },
            "assetId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "strength": {
              "type": "number",
              "minimum": 0,
              "maximum": 4
            },
            "convention": {
              "enum": [
                "opengl",
                "directx"
              ]
            },
            "heightMm": {
              "type": "number",
              "minimum": 0.01,
              "maximum": 10
            },
            "printEnabled": {
              "type": "boolean"
            },
            "printStrength": {
              "type": "number",
              "minimum": 0,
              "maximum": 1
            },
            "lightAzimuth": {
              "type": "number",
              "minimum": -180,
              "maximum": 180
            },
            "lightElevation": {
              "type": "number",
              "minimum": 5,
              "maximum": 90
            }
          },
          "required": []
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "materialId",
    "changes"
  ]
}
```

## kap_step_create

【可入阶段/批处理，可用 as】创建step并生成稳定ID。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "direction": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "distance": {
      "type": "number",
      "minimum": 0
    },
    "duration": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "notes": {
      "type": "string"
    },
    "cameraId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_step_update

【可入阶段/批处理】更新step属性。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stepId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "partIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "direction": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "distance": {
          "type": "number",
          "minimum": 0
        },
        "duration": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "notes": {
          "type": "string"
        },
        "cameraId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "stepId",
    "changes"
  ]
}
```

## kap_camera_create

【可入阶段/批处理，可用 as】创建camera并生成稳定ID。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "target": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "projection": {
      "enum": [
        "perspective",
        "orthographic"
      ]
    },
    "zoom": {
      "type": "number",
      "exclusiveMinimum": 0
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_camera_update

【可入阶段/批处理】更新camera属性。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "cameraId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "target": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "projection": {
          "enum": [
            "perspective",
            "orthographic"
          ]
        },
        "zoom": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "cameraId",
    "changes"
  ]
}
```

## kap_folder_list

【单独调用】列出层级树的文件夹、上级 ID、直接成员 partIds 及根目录零件 rootPartIds。层级与生产模块独立。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_folder_create

【可入阶段/批处理，可用 as】创建层级文件夹，parentId 为空时建在根目录。传入 partIds 可直接将零件编组，不改变模块和装配。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S"
    },
    "parentId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "name"
  ]
}
```

## kap_folder_update

【可入阶段/批处理】重命名层级文件夹。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "folderId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S"
    }
  },
  "required": [
    "projectId",
    "folderId",
    "name"
  ]
}
```

## kap_folder_move

【可入阶段/批处理】将 folderId 所指的整个文件夹，或 partIds 中的零件移到 parentId 指定的目录。二选一，parentId 为 null 时移至根目录。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "folderId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "parentId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "projectId",
    "parentId"
  ]
}
```

## kap_folder_delete

【可入阶段/批处理】解散文件夹。其直属零件和子文件夹移回上一级，所有零件保留。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "folderId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "folderId"
  ]
}
```

## kap_folder_set_state

【可入阶段/批处理】整组显示、隐藏、锁定或解锁，包含全部子文件夹。一次仅指定 visible 或 locked。锁定零件需要先解锁才能修改可见性。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "folderId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "visible": {
      "type": "boolean"
    },
    "locked": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "folderId"
  ]
}
```

## kap_module_assign

【可入阶段/批处理】将零件分配到模块，null表示移出模块。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "moduleId",
    "partIds"
  ]
}
```

## kap_module_duplicate

【可入阶段/批处理，可用 as】复制模块、其零件与内部接头。

可引用输出　id、partIds

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "offset": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "moduleId"
  ]
}
```

## kap_module_transform

【可入阶段/批处理】整体移动或旋转模块所有零件。rotation 是世界 XYZ 增量角度；先绕 pivot 旋转再加 translation，pivot 默认实际世界几何包围盒中心。保留零件本地轮廓和接头锚点；有锁定成员时整体失败，外部连接需重新检查。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "moduleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "translation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "pivot": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "moduleId"
  ]
}
```

## kap_joint_align

【可入阶段/批处理】移动一端使连接锚点重合，可选择对齐装配方向。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "movingPart": {
      "enum": [
        "A",
        "B"
      ]
    },
    "alignRotation": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "jointId"
  ]
}
```

## kap_joint_check

【单独调用】检查连接锚点、方向以及可用的插舌截面。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "jointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_material_assign

【可入阶段/批处理】给指定零件应用材质。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "materialId",
    "partIds"
  ]
}
```

## kap_material_preset_list

【单独调用】列出离线内置材质球。可按 category 分类和 search 关键词组合筛选；搜索“真实贴图 泥地”“实景 木板”可优先获取内置CC0实景PBR资源。search 匹配名称、ID、分类、用途说明、标签，空格分隔多个关键词且全部匹配，不区分大小写。返回稳定 id（用作 presetId）、用途/标签、毫米周期、粗糙度/金属度；实景资源还返回source来源许可及scan原始图尺寸/SHA，不含图片字节，不需要工程。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "category": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "search": {
      "type": "string",
      "maxLength": 256
    }
  },
  "required": []
}
```

## kap_material_preset_apply

【可入阶段/批处理】将内置材质基底应用于指定零件的物理正面、背面或双面（默认 both）；自动独立共享材质，保留图片图层和原始资源，重置所选面的基础贴图与 UV/滤镜及显式法线设置，恢复自动使用新基底法线。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "presetId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "side": {
      "enum": [
        "front",
        "back",
        "both"
      ]
    }
  },
  "required": [
    "projectId",
    "presetId",
    "partIds"
  ]
}
```

## kap_part_normal_get

【单独调用】读取零件物理正面或背面的完整法线设置（默认 front），包含默认值、共享材质 ID 和 normalAvailable（是否已配置可用法线来源）；不返回图片字节。auto 若基底没有内置法线则 normalAvailable:false。法线只改变表面光照，printEnabled:true 且来源可用才将固定方向光影烘焙进印刷图，纸板不会变成真实浮雕。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_part_normal_set

【可入阶段/批处理】更新零件所选物理面的法线设置，自动独立共享材质、保留另一面。source:auto 复用内置扫描材质法线；normal 必须提供已导入的 assetId；height 可用灰度资产或 assetId:null 从基底亮度估算；off 关闭。auto/off 保留但不使用 assetId，仍保护资源引用；明确 assetId:null 可解除。strength 0–4；convention 区分 OpenGL/DirectX；heightMm 0.01–10 为虚拟高度。printEnabled 默认 false，仅开启后按 printStrength、lightAzimuth、lightElevation 烘焙固定光影；方位角 0 为页面上方、90 为右方、-45 为左上，仰角 5–90 度。不改变孔槽、几何和物理检测。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "source": {
          "enum": [
            "auto",
            "normal",
            "height",
            "off"
          ]
        },
        "assetId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "strength": {
          "type": "number",
          "minimum": 0,
          "maximum": 4
        },
        "convention": {
          "enum": [
            "opengl",
            "directx"
          ]
        },
        "heightMm": {
          "type": "number",
          "minimum": 0.01,
          "maximum": 10
        },
        "printEnabled": {
          "type": "boolean"
        },
        "printStrength": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "lightAzimuth": {
          "type": "number",
          "minimum": -180,
          "maximum": 180
        },
        "lightElevation": {
          "type": "number",
          "minimum": 5,
          "maximum": 90
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "partId",
    "changes"
  ]
}
```

## kap_texture_layer_list

【单独调用】列出零件物理正面或背面的图片图层（默认 front），数组从底到顶；返回元数据，不返回图片字节。位置/尺寸为相对于该面中心的毫米，X 向右、Y 向上，旋转顺时针。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    }
  },
  "required": [
    "projectId",
    "partId"
  ]
}
```

## kap_texture_layer_add

【可入阶段/批处理，可用 as】在零件指定物理面顶部添加不重复的图片图层；自动独立共享材质。默认位置 [0,0] mm、尺寸 [40,40] mm、contain、可见、不透明；每面最多 32 层，返回新图层 id，可用于阶段别名。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "assetId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "visible": {
      "type": "boolean"
    },
    "opacity": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "size": {
      "type": "array",
      "items": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "minItems": 2,
      "maxItems": 2
    },
    "rotation": {
      "type": "number"
    },
    "flipX": {
      "type": "boolean"
    },
    "flipY": {
      "type": "boolean"
    },
    "fit": {
      "enum": [
        "contain",
        "cover",
        "stretch"
      ]
    }
  },
  "required": [
    "projectId",
    "partId",
    "assetId"
  ]
}
```

## kap_texture_layer_update

【可入阶段/批处理】更新一个图片图层的内容、毫米位置/尺寸、顺时针角度、镜像、可见性或不透明度；保留其他图层，自动独立共享材质。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    },
    "layerId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "assetId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "visible": {
          "type": "boolean"
        },
        "opacity": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "size": {
          "type": "array",
          "items": {
            "type": "number",
            "exclusiveMinimum": 0
          },
          "minItems": 2,
          "maxItems": 2
        },
        "rotation": {
          "type": "number"
        },
        "flipX": {
          "type": "boolean"
        },
        "flipY": {
          "type": "boolean"
        },
        "fit": {
          "enum": [
            "contain",
            "cover",
            "stretch"
          ]
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "partId",
    "layerId",
    "changes"
  ]
}
```

## kap_texture_layer_duplicate

【可入阶段/批处理，可用 as】复制指定图片图层到其上方，生成新 ID；默认偏移 [3,-3] mm，offset 可覆盖。自动独立共享材质，返回新 id，可用于阶段别名。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    },
    "layerId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "offset": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    }
  },
  "required": [
    "projectId",
    "partId",
    "layerId"
  ]
}
```

## kap_texture_layer_delete

【可入阶段/批处理】删除指定图片图层，保留原始图片资源；自动独立共享材质。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    },
    "layerId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "partId",
    "layerId"
  ]
}
```

## kap_texture_layer_reorder

【可入阶段/批处理】按从底到顶的顺序重排图片图层；layerIds 必须包含此物理面全部图层 ID 且各一次。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "side": {
      "enum": [
        "front",
        "back"
      ]
    },
    "layerIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "partId",
    "layerIds"
  ]
}
```

## kap_asset_create

【可入阶段/批处理，可用 as】创建本地内嵌PNG/JPEG/WebP图像资源。

可引用输出　id

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "mime": {
      "enum": [
        "image/png",
        "image/jpeg",
        "image/webp"
      ]
    },
    "dataUrl": {
      "type": "string",
      "maxLength": 30000000,
      "pattern": "^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$"
    }
  },
  "required": [
    "projectId",
    "name",
    "mime",
    "dataUrl"
  ]
}
```

## kap_step_reorder

【可入阶段/批处理】以全部步骤ID重排顺序，不改变步骤ID。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stepIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "stepIds"
  ]
}
```

## kap_selection_set

【单独调用】设置当前工程的选择。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "partIds"
  ]
}
```

## kap_view_set

【单独调用】更新显示模式、操作柄与视图设置。mechanismGuides显示当前预览机构（或首个机构）的名义分度/基/顶/根圆、实际轴线、中心距及名义啮合区；是瞬态辅助显示，不改变板件、制造坐标或编辑历史。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "mode": {
          "enum": [
            "3d",
            "2d",
            "split"
          ]
        },
        "tool": {
          "enum": [
            "select",
            "translate",
            "rotate",
            "scale"
          ]
        },
        "space": {
          "enum": [
            "world",
            "local"
          ]
        },
        "materialMode": {
          "enum": [
            "printed",
            "paper",
            "modules"
          ]
        },
        "explosion": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "labels": {
          "type": "boolean"
        },
        "grid": {
          "type": "boolean"
        },
        "cameraId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "autoSelect": {
          "type": "boolean"
        },
        "showTransform": {
          "type": "boolean"
        },
        "mechanismGuides": {
          "type": "boolean"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "changes"
  ]
}
```

## kap_playback_set

【单独调用】更新装配播放状态；time单位为秒。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "playing": {
          "type": "boolean"
        },
        "time": {
          "type": "number",
          "minimum": 0
        },
        "stepId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "changes"
  ]
}
```

## kap_measure

【单独调用】测量零件尺寸、净面积、体积或两世界坐标点距离。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "pointA": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "pointB": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_history_get

【单独调用】读取可撤销和重做记录。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_history_undo

【单独调用】撤销最近完整事务，revision继续递增。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_history_redo

【单独调用】重做最近撤销事务，revision继续递增。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_batch

【单独调用】以单事务执行多条领域命令；任意失败完整回滚、成功后一次刷新。as 为本条新建对象设置别名，后续参数可使用 {"$ref":"别名"} 或 {"$ref":"别名.id"}。制作产品请按模块分次调用 kap_edit_stage，避免整个产品放入一次大批处理。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "requestId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S",
      "description": "可选的工程内事务标识。断线后用 kap_stage_status 确认结果，不要盲目重放。"
    },
    "dryRun": {
      "type": "boolean",
      "description": "只在草稿上计算，不提交，不触发编辑 Hook，试算 ID 不可用于正式请求。"
    },
    "compact": {
      "type": "boolean",
      "description": "精简回执。阶段默认精简，批处理默认保留各命令原始结果。"
    },
    "commands": {
      "type": "array",
      "minItems": 1,
      "maxItems": 1000,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256,
            "description": "使用 kap_tool_search({stageable:true}) 查询可嵌入的工具。命令名保留 kap_ 前缀。"
          },
          "args": {
            "type": "object",
            "description": "省略子命令 projectId 和 expectedRevision 即沿用外层。用 {\"$ref\":\"wall\"} 引用此前创建的对象，{\"$ref\":\"joint.partA\"} 取命名输出，{\"$code\":\"P01\"} 按唯一零件编号取 ID。不得引用未来命令或任意属性。"
          },
          "as": {
            "type": "string",
            "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$",
            "description": "为本条命令新建的对象 ID 命名，仅供后续命令引用；同一事务内不可重复。"
          }
        },
        "required": [
          "name",
          "args"
        ]
      }
    }
  },
  "required": [
    "projectId",
    "commands"
  ]
}
```

## kap_edit_stage

【单独调用】一次提交一个建模阶段，按模块分层。最多 50 条，失败整体回滚，成功可一次撤销。支持同层建板、kap_connector_create、上色和最后拼板。通过 as、$ref、$code 引用对象。先用 kap_stage_preview 试算，用 requestId 查询提交回执。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "requestId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S",
      "description": "可选的工程内事务标识。断线后用 kap_stage_status 确认结果，不要盲目重放。"
    },
    "dryRun": {
      "type": "boolean",
      "description": "只在草稿上计算，不提交，不触发编辑 Hook，试算 ID 不可用于正式请求。"
    },
    "compact": {
      "type": "boolean",
      "description": "精简回执。阶段默认精简，批处理默认保留各命令原始结果。"
    },
    "label": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S"
    },
    "commands": {
      "type": "array",
      "minItems": 1,
      "maxItems": 50,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256,
            "description": "使用 kap_tool_search({stageable:true}) 查询可嵌入的工具。命令名保留 kap_ 前缀。"
          },
          "args": {
            "type": "object",
            "description": "省略子命令 projectId 和 expectedRevision 即沿用外层。用 {\"$ref\":\"wall\"} 引用此前创建的对象，{\"$ref\":\"joint.partA\"} 取命名输出，{\"$code\":\"P01\"} 按唯一零件编号取 ID。不得引用未来命令或任意属性。"
          },
          "as": {
            "type": "string",
            "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$",
            "description": "为本条命令新建的对象 ID 命名，仅供后续命令引用；同一事务内不可重复。"
          }
        },
        "required": [
          "name",
          "args"
        ]
      }
    }
  },
  "required": [
    "projectId",
    "expectedRevision",
    "label",
    "commands"
  ]
}
```

## kap_stage_preview

【单独调用】用与 kap_edit_stage 相同的几何、锁定、引用和版本校验试算整层，不修改工程、历史、选择或文件。当前 revision 可作正式提交的 expectedRevision。预览不运行扩展否决和生产门禁。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "label": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "commands": {
      "type": "array",
      "minItems": 1,
      "maxItems": 50,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256,
            "description": "使用 kap_tool_search({stageable:true}) 查询可嵌入的工具。命令名保留 kap_ 前缀。"
          },
          "args": {
            "type": "object",
            "description": "省略子命令 projectId 和 expectedRevision 即沿用外层。用 {\"$ref\":\"wall\"} 引用此前创建的对象，{\"$ref\":\"joint.partA\"} 取命名输出，{\"$code\":\"P01\"} 按唯一零件编号取 ID。不得引用未来命令或任意属性。"
          },
          "as": {
            "type": "string",
            "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$",
            "description": "为本条命令新建的对象 ID 命名，仅供后续命令引用；同一事务内不可重复。"
          }
        },
        "required": [
          "name",
          "args"
        ]
      }
    }
  },
  "required": [
    "projectId",
    "commands"
  ]
}
```

## kap_stage_status

【单独调用】用 requestId 查询本次会话当前工程中最近的阶段或批处理提交回执。found=false 仅表示没有记录。若 stale 请重新查询工程。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "requestId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "\\S",
      "description": "可选的工程内事务标识。断线后用 kap_stage_status 确认结果，不要盲目重放。"
    }
  },
  "required": [
    "projectId",
    "requestId"
  ]
}
```

## kap_connector_create

【可入阶段/批处理，可用 as】两片正交板原子生成真实插舌、贯穿槽及连接。先按接触面定位，输入 edgeCenter 或 edgeIndex。可在阶段内用 as 绑定接头 ID。

可引用输出　id、jointId、partA、partB、partIds

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "description": "插舌板 ID"
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "description": "承接板 ID，使用此板材的默认间隙"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "edgeCenter": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2,
      "description": "A 局部 XY 插舌根部中心，单位 mm。与 edgeIndex 二选一。"
    },
    "edgeIndex": {
      "type": "integer",
      "minimum": 0,
      "description": "A 局部外轮廓边的序号，从 0 开始，按规范化逆时针顺序。"
    },
    "offset": {
      "type": "number",
      "description": "仅用于 edgeIndex，从边起点沿边量到插舌中心的毫米数。省略则居中。"
    },
    "angle": {
      "type": "number",
      "description": "A 局部 XY 插入方向，+X 为 0 度，+Y 为 90 度。可省略并按外法线推导。"
    },
    "width": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "depth": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    }
  },
  "required": [
    "projectId",
    "partA",
    "partB",
    "width",
    "depth"
  ]
}
```

## kap_connector_preview

【单独调用】只读检查两片板间的正交插接。选边和参数与 kap_connector_create 一致，返回孔位、角度、截面与配合信息，接触偏差给出世界平移向量。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "description": "插舌板 ID"
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "description": "承接板 ID，使用此板材的默认间隙"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "edgeCenter": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2,
      "description": "A 局部 XY 插舌根部中心，单位 mm。与 edgeIndex 二选一。"
    },
    "edgeIndex": {
      "type": "integer",
      "minimum": 0,
      "description": "A 局部外轮廓边的序号，从 0 开始，按规范化逆时针顺序。"
    },
    "offset": {
      "type": "number",
      "description": "仅用于 edgeIndex，从边起点沿边量到插舌中心的毫米数。省略则居中。"
    },
    "angle": {
      "type": "number",
      "description": "A 局部 XY 插入方向，+X 为 0 度，+Y 为 90 度。可省略并按外法线推导。"
    },
    "width": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "depth": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId",
    "partA",
    "partB",
    "width",
    "depth"
  ]
}
```

## kap_manufacturing_set

【可入阶段/批处理】设置默认或指定 stockId 的制造参数。显式 stockId（null 表示默认板）按板材更新，可设置 syncThickness，省略 stockId 保留只改默认参数的行为。模切刀缝必须为 0。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "syncThickness": {
      "type": "boolean"
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "process": {
          "enum": [
            "die-cut",
            "laser"
          ]
        },
        "sheetWidth": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 3000
        },
        "sheetHeight": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 3000
        },
        "margin": {
          "type": "number",
          "minimum": 0
        },
        "spacing": {
          "type": "number",
          "minimum": 0
        },
        "bleed": {
          "type": "number",
          "minimum": 0
        },
        "kerf": {
          "type": "number",
          "minimum": 0
        },
        "fitClearance": {
          "type": "number",
          "minimum": 0
        },
        "minFeature": {
          "type": "number",
          "minimum": 0
        },
        "minBridge": {
          "type": "number",
          "minimum": 0
        },
        "printDpi": {
          "type": "integer",
          "minimum": 72,
          "maximum": 600
        },
        "duplexFlip": {
          "enum": [
            "long-edge",
            "short-edge"
          ]
        },
        "registrationMarks": {
          "type": "boolean"
        },
        "allowRotation": {
          "type": "boolean"
        },
        "materialName": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "materialThickness": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "partLabels": {
          "type": "boolean"
        },
        "labelFontSizeMm": {
          "type": "number",
          "minimum": 1.5,
          "maximum": 8
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "changes"
  ]
}
```

## kap_physics_settings_set

【可入阶段/批处理】更新当前工程物理检查参数，单位为 mm、秒和度。实际检查需在提交后独立调用。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "durationSec": {
          "type": "number",
          "minimum": 0.5,
          "maximum": 10,
          "description": "重力模拟时长（秒）。"
        },
        "displacementThresholdMm": {
          "type": "number",
          "minimum": 0.1,
          "maximum": 100,
          "description": "全程任一纸片外轮廓点相对设计位置的最大位移阈值，mm。"
        },
        "dropThresholdMm": {
          "type": "number",
          "minimum": 0.1,
          "maximum": 100,
          "description": "全程最大向下掉落距离阈值，mm。"
        },
        "rotationThresholdDeg": {
          "type": "number",
          "minimum": 1,
          "maximum": 180,
          "description": "全程相对设计姿态的转动阈值，度。"
        },
        "groundYmm": {
          "type": "number",
          "minimum": -100000,
          "maximum": 100000,
          "description": "支承地面Y高度，mm；不会自动把悬空物体视为有支撑。"
        },
        "friction": {
          "type": "number",
          "minimum": 0,
          "maximum": 2,
          "description": "纸片与地面的接触摩擦系数。"
        },
        "densityKgM3": {
          "type": "number",
          "minimum": 50,
          "maximum": 3000,
          "description": "用于按真实体积计算刚体质量的统一密度，kg/m³。"
        },
        "mechanismLoadMode": {
          "type": "string",
          "enum": [
            "duration",
            "full-cycle"
          ],
          "description": "机构受载范围：duration 按设定时长（默认），full-cycle 正反完整输入周期。"
        },
        "mechanismDurationSec": {
          "type": "number",
          "exclusiveMinimum": 0,
          "description": "按时长模式每个方向的模拟秒数，默认 1 秒，无上限；不是计算超时。"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "changes"
  ]
}
```

## kap_layout_pack

【可入阶段/批处理，须最后】按板材分别自动拼板，返回 sheetStockIds。放在批处理或阶段最后一条，使用本次全部修改。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_layout_set

【可入阶段/批处理，须最后】手动拼板。多板材提供每张板的 sheetStockIds，板号从 0 开始，校验板材、边界和补偿间距。必须为阶段最后一条。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "placements": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "partId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "sheet": {
            "type": "integer",
            "minimum": 0
          },
          "x": {
            "type": "number"
          },
          "y": {
            "type": "number"
          },
          "rotation": {
            "enum": [
              0,
              90
            ]
          }
        },
        "required": [
          "partId",
          "sheet",
          "x",
          "y",
          "rotation"
        ]
      },
      "minItems": 0
    },
    "sheetCount": {
      "type": "integer",
      "minimum": 1
    },
    "sheetStockIds": {
      "type": "array",
      "items": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          {
            "type": "null"
          }
        ]
      },
      "minItems": 0
    }
  },
  "required": [
    "projectId",
    "placements",
    "sheetCount"
  ]
}
```

## kap_settings_update

【可入阶段/批处理】更新工程设置。changes.tutorial 整体替换说明书模板、模板支持的 paperId 和参数。先用 kap_tutorial_templates 查询，仅传 {templateId:"builtin"} 恢复默认。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "tutorial": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "templateId"
          ],
          "properties": {
            "templateId": {
              "type": "string",
              "pattern": "^(builtin|[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}:[A-Za-z][A-Za-z0-9_.-]{0,80})$",
              "description": "builtin 或 kap_tutorial_templates 返回的完整 ID。"
            },
            "paperId": {
              "type": "string",
              "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$",
              "description": "仅限所选模板的 papers[].id，省略使用该模板第一项。纸张尺寸由模板定义。"
            },
            "parameters": {
              "type": "object",
              "propertyNames": {
                "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$"
              },
              "additionalProperties": {
                "anyOf": [
                  {
                    "type": "string"
                  },
                  {
                    "type": "number"
                  },
                  {
                    "type": "boolean"
                  }
                ]
              },
              "description": "只传所选模板声明的参数，省略项使用模板默认值。"
            }
          }
        },
        "units": {
          "const": "mm"
        },
        "defaultThickness": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "clearance": {
          "type": "number",
          "minimum": 0
        },
        "gridSize": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "snap": {
          "type": "boolean"
        },
        "background": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "changes"
  ]
}
```

## kap_tab_detect

【单独调用】识别板件局部 XY 外轮廓中的插舌，返回可创建插舌的直边 straightEdges 和每条已有插舌边 edges（局部方向、名称及 tabIds）以及各舌的宽、深、板厚、中心距和间距。异形舌可给出有向根部两端。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "roots": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 1,
      "description": "A 局部毫米根部端点对，按外轮廓逆时针顺序沿舌尖行进。"
    }
  },
  "required": [
    "projectId",
    "partA"
  ]
}
```

## kap_projection_preview

【单独调用】只读。传 newTab 预览新插舌，省略则使用已有插舌。A 插舌沿 B 法向投影为全厚度直切孔，返回入口、出口、截面、包络、装入扫掠及问题。默认当前姿态。placement.point 为 B 局部中面毫米坐标，inclination 为板间角，rotation 为根部边在 B 内的方向角。edge 允许开边，relief 沿插入方向让位。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "roots": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 1,
      "description": "A 局部毫米根部端点对，按外轮廓逆时针顺序沿舌尖行进。"
    },
    "tabIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true,
      "description": "取本次 tab_detect 返回的某条插舌边 edges[i].tabIds，或其中部分 ID。切换 A 板插舌边时用 placement 试装，face 仅指定 B 的正面或背面。"
    },
    "placement": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "point": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "face": {
          "enum": [
            "front",
            "back"
          ]
        },
        "inclination": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 90
        },
        "rotation": {
          "type": "number"
        },
        "reverse": {
          "type": "boolean"
        }
      },
      "required": [
        "point"
      ]
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    },
    "stockFit": {
      "type": "boolean"
    },
    "edge": {
      "type": "boolean"
    },
    "relief": {
      "type": "boolean"
    },
    "newTab": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "edgeIndex": {
          "type": "integer",
          "minimum": 0
        },
        "offset": {
          "type": "number"
        },
        "width": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "depth": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "count": {
          "type": "integer",
          "minimum": 1
        },
        "pitch": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "pattern": "\\S"
        }
      },
      "required": [
        "edgeIndex",
        "width",
        "depth"
      ],
      "description": "创建矩形插舌和对应槽。edgeIndex 取 tab_detect 的 straightEdges，offset 是从直边中点沿 start 到 end 的有符号距离。count 大于 1 时必填中心距 pitch。不得同时指定 roots、tabIds 或已有投影。"
    },
    "projectionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "useCurrent": {
      "type": "boolean"
    },
    "section": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_projection_apply

【可入阶段/批处理，可用 as】按最新几何重新计算后原子开孔，默认只切 B、保留关联。传 newTab 同时在 A 加舌，需试装通过，不可仅保留参考。moveSource 同步摆放 A，connect 在已对齐并验证配合时建立连接，referenceOnly 只留参考。需先预览核对。

可引用输出　id、jointIds、partIds

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "roots": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 1,
      "description": "A 局部毫米根部端点对，按外轮廓逆时针顺序沿舌尖行进。"
    },
    "tabIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true,
      "description": "取本次 tab_detect 返回的某条插舌边 edges[i].tabIds，或其中部分 ID。切换 A 板插舌边时用 placement 试装，face 仅指定 B 的正面或背面。"
    },
    "placement": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "point": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "face": {
          "enum": [
            "front",
            "back"
          ]
        },
        "inclination": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 90
        },
        "rotation": {
          "type": "number"
        },
        "reverse": {
          "type": "boolean"
        }
      },
      "required": [
        "point"
      ]
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    },
    "stockFit": {
      "type": "boolean"
    },
    "edge": {
      "type": "boolean"
    },
    "relief": {
      "type": "boolean"
    },
    "moveSource": {
      "type": "boolean"
    },
    "connect": {
      "type": "boolean"
    },
    "linked": {
      "type": "boolean"
    },
    "referenceOnly": {
      "type": "boolean"
    },
    "newTab": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "edgeIndex": {
          "type": "integer",
          "minimum": 0
        },
        "offset": {
          "type": "number"
        },
        "width": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "depth": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "count": {
          "type": "integer",
          "minimum": 1
        },
        "pitch": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "pattern": "\\S"
        }
      },
      "required": [
        "edgeIndex",
        "width",
        "depth"
      ],
      "description": "创建矩形插舌和对应槽。edgeIndex 取 tab_detect 的 straightEdges，offset 是从直边中点沿 start 到 end 的有符号距离。count 大于 1 时必填中心距 pitch。不得同时指定 roots、tabIds 或已有投影。"
    }
  },
  "required": [
    "projectId",
    "partA",
    "partB",
    "expectedRevision"
  ]
}
```

## kap_projection_update

【可入阶段/批处理】先用 projection_preview 指定 projectionId 查看差异，按关联重算并替换原投影孔。useCurrent 跟随当前姿态，默认使用保存的相对定位。手工冲突拒绝覆盖。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "roots": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 1,
      "description": "A 局部毫米根部端点对，按外轮廓逆时针顺序沿舌尖行进。"
    },
    "tabIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true,
      "description": "取本次 tab_detect 返回的某条插舌边 edges[i].tabIds，或其中部分 ID。切换 A 板插舌边时用 placement 试装，face 仅指定 B 的正面或背面。"
    },
    "placement": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "point": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "face": {
          "enum": [
            "front",
            "back"
          ]
        },
        "inclination": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 90
        },
        "rotation": {
          "type": "number"
        },
        "reverse": {
          "type": "boolean"
        }
      },
      "required": [
        "point"
      ]
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    },
    "stockFit": {
      "type": "boolean"
    },
    "edge": {
      "type": "boolean"
    },
    "relief": {
      "type": "boolean"
    },
    "moveSource": {
      "type": "boolean"
    },
    "connect": {
      "type": "boolean"
    },
    "linked": {
      "type": "boolean"
    },
    "referenceOnly": {
      "type": "boolean"
    },
    "projectionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "useCurrent": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "projectionId",
    "expectedRevision"
  ]
}
```

## kap_projection_detach

【可入阶段/批处理】解除投影及其派生连接，保留实际孔槽与板件位置。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "projectionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "projectionId",
    "expectedRevision"
  ]
}
```

## kap_projection_list

【单独调用】按插舌板、承接板或关联 ID 返回投影状态和连接。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "projectionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_projection_check

【单独调用】复核投影关联的切割与装入，也可按 partA 和 partB 检查拟开孔及试装结果。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partA": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partB": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "roots": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "minItems": 2,
        "maxItems": 2
      },
      "minItems": 1,
      "description": "A 局部毫米根部端点对，按外轮廓逆时针顺序沿舌尖行进。"
    },
    "tabIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true,
      "description": "取本次 tab_detect 返回的某条插舌边 edges[i].tabIds，或其中部分 ID。切换 A 板插舌边时用 placement 试装，face 仅指定 B 的正面或背面。"
    },
    "placement": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "point": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "face": {
          "enum": [
            "front",
            "back"
          ]
        },
        "inclination": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 90
        },
        "rotation": {
          "type": "number"
        },
        "reverse": {
          "type": "boolean"
        }
      },
      "required": [
        "point"
      ]
    },
    "clearance": {
      "type": "number",
      "minimum": 0
    },
    "stockFit": {
      "type": "boolean"
    },
    "edge": {
      "type": "boolean"
    },
    "relief": {
      "type": "boolean"
    },
    "newTab": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "edgeIndex": {
          "type": "integer",
          "minimum": 0
        },
        "offset": {
          "type": "number"
        },
        "width": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "depth": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "count": {
          "type": "integer",
          "minimum": 1
        },
        "pitch": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "pattern": "\\S"
        }
      },
      "required": [
        "edgeIndex",
        "width",
        "depth"
      ],
      "description": "创建矩形插舌和对应槽。edgeIndex 取 tab_detect 的 straightEdges，offset 是从直边中点沿 start 到 end 的有符号距离。count 大于 1 时必填中心距 pitch。不得同时指定 roots、tabIds 或已有投影。"
    },
    "projectionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "useCurrent": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_gear_preview

【单独调用】只读预览真实可切渐开线齿轮，返回尺寸、曲线误差与诊断；includeGeometry=true 才返回刀模点，不创建工程或硬件。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "teeth": {
          "type": "integer",
          "minimum": 3,
          "maximum": 9007199254740991
        },
        "moduleMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "pressureAngleDeg": {
          "type": "number",
          "minimum": 14.5,
          "maximum": 30
        },
        "profileShift": {
          "type": "number",
          "minimum": -0.5,
          "maximum": 0.5
        },
        "backlashMm": {
          "type": "number",
          "minimum": 0
        },
        "boreDiameterMm": {
          "type": "number",
          "minimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": [
        "teeth",
        "moduleMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_gear_create

【可入阶段/批处理，可用 as】创建参数齿轮及对应真实板件，厚度来自实际板材；允许未绑定轴的草稿，保存草稿不代表可运行或可生产。

可引用输出　id、gearId、partId、shaftId、bodyId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "code": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "teeth": {
          "type": "integer",
          "minimum": 3,
          "maximum": 9007199254740991
        },
        "moduleMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "pressureAngleDeg": {
          "type": "number",
          "minimum": 14.5,
          "maximum": 30
        },
        "profileShift": {
          "type": "number",
          "minimum": -0.5,
          "maximum": 0.5
        },
        "backlashMm": {
          "type": "number",
          "minimum": 0
        },
        "boreDiameterMm": {
          "type": "number",
          "minimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": [
        "teeth",
        "moduleMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "shaftId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "phaseRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_gear_update

【可入阶段/批处理】原子更新齿轮配方/绑定并重建同一板件刀模与 SHA-256 摘要；已解除关联的齿轮须明确 regenerate=true，锁定板件拒绝修改。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "gearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "parameters": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "teeth": {
              "type": "integer",
              "minimum": 3,
              "maximum": 9007199254740991
            },
            "moduleMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "pressureAngleDeg": {
              "type": "number",
              "minimum": 14.5,
              "maximum": 30
            },
            "profileShift": {
              "type": "number",
              "minimum": -0.5,
              "maximum": 0.5
            },
            "backlashMm": {
              "type": "number",
              "minimum": 0
            },
            "boreDiameterMm": {
              "type": "number",
              "minimum": 0
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": []
        },
        "shaftId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "phaseRad": {
          "type": "number"
        },
        "stockId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "materialId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "rotation": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        }
      },
      "required": []
    },
    "regenerate": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "gearId",
    "changes"
  ]
}
```

## kap_gear_detach

【可入阶段/批处理】明确解除齿轮参数关联后允许手改刀模，保留来源配方；解除后的形状不能作为已验证参数齿轮运行。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "gearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "gearId"
  ]
}
```

## kap_gear_delete

【可入阶段/批处理】删除齿轮逻辑，默认保留真实板件；依赖默认拒绝，cascade=true 才删除逻辑依赖，deleteParts=true 才删除实际板件。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "gearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    },
    "deleteParts": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "gearId"
  ]
}
```

## kap_gear_list

【单独调用】分页读取齿轮，默认不返回轮廓/图片，includeGeometry=true 显式请求真实刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_gear_get

【单独调用】读取一个齿轮的配方、绑定、实际板件摘要；includeGeometry=true 才读取轮廓，摘要不替代运行制造检查。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "gearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "gearId"
  ]
}
```

## kap_body_create

【可入阶段/批处理，可用 as】建立板件刚体，只引用真实板件和明确约束，名称不构成固定证据。

可引用输出　id、bodyId、partIds

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "referencePartId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "role": {
      "enum": [
        "frame",
        "rotor",
        "link",
        "slider"
      ]
    },
    "fixedSourceJointIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "partIds"
  ]
}
```

## kap_body_update

【可入阶段/批处理】修改板件刚体；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "bodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "partIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 1,
          "uniqueItems": true
        },
        "referencePartId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "role": {
          "enum": [
            "frame",
            "rotor",
            "link",
            "slider"
          ]
        },
        "fixedSourceJointIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "bodyId",
    "changes"
  ]
}
```

## kap_body_delete

【可入阶段/批处理】删除板件刚体逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "bodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "bodyId"
  ]
}
```

## kap_body_get

【单独调用】读取板件刚体；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "bodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "bodyId"
  ]
}
```

## kap_body_list

【单独调用】分页读取板件刚体，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_shaft_create

【可入阶段/批处理，可用 as】建立板件轴系，只引用真实板件和明确约束，名称不构成固定证据。

可引用输出　id、shaftId、bodyId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "bodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "axis": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "originMm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "axisUnit": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "zeroDirectionUnit": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        }
      },
      "required": [
        "originMm",
        "axisUnit",
        "zeroDirectionUnit"
      ]
    },
    "journalPartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "corePartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "hubPartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "collarPartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "initialAngleRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "bodyId",
    "axis"
  ]
}
```

## kap_shaft_update

【可入阶段/批处理】修改板件轴系；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "shaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "axis": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "originMm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "axisUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "zeroDirectionUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            }
          },
          "required": [
            "originMm",
            "axisUnit",
            "zeroDirectionUnit"
          ]
        },
        "journalPartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "corePartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "hubPartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "collarPartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "initialAngleRad": {
          "type": "number"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "shaftId",
    "changes"
  ]
}
```

## kap_shaft_delete

【可入阶段/批处理】删除板件轴系逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "shaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "shaftId"
  ]
}
```

## kap_shaft_get

【单独调用】读取板件轴系；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "shaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "shaftId"
  ]
}
```

## kap_shaft_list

【单独调用】分页读取板件轴系，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_gear_mesh_create

【可入阶段/批处理，可用 as】建立外齿啮合关系，只引用真实板件和明确约束，名称不构成固定证据。

可引用输出　id、meshId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "external"
    },
    "gearAId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "gearBId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "phaseSumRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "gearAId",
    "gearBId"
  ]
}
```

## kap_gear_mesh_update

【可入阶段/批处理】修改外齿啮合关系；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "meshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "external"
        },
        "gearAId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "gearBId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "phaseSumRad": {
          "type": "number"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "meshId",
    "changes"
  ]
}
```

## kap_gear_mesh_delete

【可入阶段/批处理】删除外齿啮合关系逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "meshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "meshId"
  ]
}
```

## kap_gear_mesh_get

【单独调用】读取外齿啮合关系；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "meshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "meshId"
  ]
}
```

## kap_gear_mesh_list

【单独调用】分页读取外齿啮合关系，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_motion_joint_create

【可入阶段/批处理，可用 as】建立明确运动副，只引用真实板件和明确约束，名称不构成固定证据。

可引用输出　id、motionJointId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "bodyAId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "bodyBId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "anchorAmm": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "anchorBmm": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "type": {
      "enum": [
        "fixed",
        "revolute",
        "prismatic"
      ]
    },
    "sourceJointIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "axisAUnit": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "axisBUnit": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "limitsRad": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        {
          "type": "null"
        }
      ]
    },
    "bearingSeats": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "supportPartId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "holeIndex": {
            "type": "integer",
            "minimum": 0
          },
          "journalPartIds": {
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "minItems": 0,
            "uniqueItems": true
          },
          "radialClearanceMm": {
            "type": "number",
            "minimum": 0
          }
        },
        "required": [
          "supportPartId",
          "holeIndex",
          "journalPartIds",
          "radialClearanceMm"
        ]
      },
      "minItems": 0
    },
    "axialStops": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "direction": {
            "enum": [
              "negative",
              "positive"
            ]
          },
          "movingPartId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "supportPartId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "allowanceMm": {
            "type": "number",
            "minimum": 0
          }
        },
        "required": [
          "direction",
          "movingPartId",
          "supportPartId",
          "allowanceMm"
        ]
      },
      "minItems": 0
    },
    "limitsMm": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "guidePartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "movingPartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "runningClearanceMm": {
      "type": "number",
      "minimum": 0
    }
  },
  "required": [
    "projectId",
    "type",
    "bodyAId",
    "bodyBId"
  ],
  "oneOf": [
    {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "projectId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "expectedRevision": {
          "type": "integer",
          "minimum": 0
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyAId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyBId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "anchorAmm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "anchorBmm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "type": {
          "const": "fixed"
        },
        "sourceJointIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        }
      },
      "required": [
        "projectId",
        "type",
        "bodyAId",
        "bodyBId",
        "sourceJointIds"
      ]
    },
    {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "projectId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "expectedRevision": {
          "type": "integer",
          "minimum": 0
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyAId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyBId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "anchorAmm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "anchorBmm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "type": {
          "const": "revolute"
        },
        "axisAUnit": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "axisBUnit": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "limitsRad": {
          "anyOf": [
            {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 2,
              "maxItems": 2
            },
            {
              "type": "null"
            }
          ]
        },
        "bearingSeats": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "supportPartId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "holeIndex": {
                "type": "integer",
                "minimum": 0
              },
              "journalPartIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "minItems": 0,
                "uniqueItems": true
              },
              "radialClearanceMm": {
                "type": "number",
                "minimum": 0
              }
            },
            "required": [
              "supportPartId",
              "holeIndex",
              "journalPartIds",
              "radialClearanceMm"
            ]
          },
          "minItems": 0
        },
        "axialStops": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "direction": {
                "enum": [
                  "negative",
                  "positive"
                ]
              },
              "movingPartId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "supportPartId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "allowanceMm": {
                "type": "number",
                "minimum": 0
              }
            },
            "required": [
              "direction",
              "movingPartId",
              "supportPartId",
              "allowanceMm"
            ]
          },
          "minItems": 0
        }
      },
      "required": [
        "projectId",
        "type",
        "bodyAId",
        "bodyBId"
      ]
    },
    {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "projectId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "expectedRevision": {
          "type": "integer",
          "minimum": 0
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyAId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyBId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "anchorAmm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "anchorBmm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "type": {
          "const": "prismatic"
        },
        "axisAUnit": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "axisBUnit": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "limitsMm": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        },
        "guidePartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "movingPartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "runningClearanceMm": {
          "type": "number",
          "minimum": 0
        }
      },
      "required": [
        "projectId",
        "type",
        "bodyAId",
        "bodyBId",
        "limitsMm"
      ]
    }
  ]
}
```

## kap_motion_joint_update

【可入阶段/批处理】修改明确运动副；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "motionJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "name": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "bodyAId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "bodyBId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "anchorAmm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "anchorBmm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "type": {
              "const": "fixed"
            },
            "sourceJointIds": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 0,
              "uniqueItems": true
            }
          },
          "required": []
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "name": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "bodyAId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "bodyBId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "anchorAmm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "anchorBmm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "type": {
              "const": "revolute"
            },
            "axisAUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "axisBUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "limitsRad": {
              "anyOf": [
                {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 2,
                  "maxItems": 2
                },
                {
                  "type": "null"
                }
              ]
            },
            "bearingSeats": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "supportPartId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "holeIndex": {
                    "type": "integer",
                    "minimum": 0
                  },
                  "journalPartIds": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    "minItems": 0,
                    "uniqueItems": true
                  },
                  "radialClearanceMm": {
                    "type": "number",
                    "minimum": 0
                  }
                },
                "required": [
                  "supportPartId",
                  "holeIndex",
                  "journalPartIds",
                  "radialClearanceMm"
                ]
              },
              "minItems": 0
            },
            "axialStops": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "direction": {
                    "enum": [
                      "negative",
                      "positive"
                    ]
                  },
                  "movingPartId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "supportPartId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "allowanceMm": {
                    "type": "number",
                    "minimum": 0
                  }
                },
                "required": [
                  "direction",
                  "movingPartId",
                  "supportPartId",
                  "allowanceMm"
                ]
              },
              "minItems": 0
            }
          },
          "required": []
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "name": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "bodyAId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "bodyBId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "anchorAmm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "anchorBmm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "type": {
              "const": "prismatic"
            },
            "axisAUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "axisBUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            },
            "limitsMm": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 2,
              "maxItems": 2
            },
            "guidePartIds": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 0,
              "uniqueItems": true
            },
            "movingPartIds": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 0,
              "uniqueItems": true
            },
            "runningClearanceMm": {
              "type": "number",
              "minimum": 0
            }
          },
          "required": []
        }
      ]
    }
  },
  "required": [
    "projectId",
    "motionJointId",
    "changes"
  ]
}
```

## kap_motion_joint_delete

【可入阶段/批处理】删除明确运动副逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "motionJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "motionJointId"
  ]
}
```

## kap_motion_joint_get

【单独调用】读取明确运动副；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "motionJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "motionJointId"
  ]
}
```

## kap_motion_joint_list

【单独调用】分页读取明确运动副，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_drive_create

【可入阶段/批处理，可用 as】建立有限输入驱动，只引用真实板件和明确约束，名称不构成固定证据。 velocityGainPerSec可配置P速度响应（s^-1，有限正数）；省略使用40。实际速度由载荷和有限扭矩决定，不强制rpm。

可引用输出　id、driveId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "revolute-velocity"
    },
    "shaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "jointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "angularVelocityRadPerSec": {
      "type": "number"
    },
    "torqueLimitNmm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "velocityGainPerSec": {
      "type": "number",
      "exclusiveMinimum": 0,
      "description": "P速度控制响应 s^-1；省略沿用40且不改写旧工程。响应更高会更积极追踪目标速度，但实际扭矩仍受torqueLimitNmm约束，不能保证实际rpm。"
    }
  },
  "required": [
    "projectId",
    "shaftId",
    "jointId",
    "angularVelocityRadPerSec",
    "torqueLimitNmm"
  ]
}
```

## kap_drive_update

【可入阶段/批处理】修改有限输入驱动；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。 velocityGainPerSec可配置P速度响应（s^-1，有限正数）；省略使用40。实际速度由载荷和有限扭矩决定，不强制rpm。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "driveId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "revolute-velocity"
        },
        "shaftId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "jointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "angularVelocityRadPerSec": {
          "type": "number"
        },
        "torqueLimitNmm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "velocityGainPerSec": {
          "type": "number",
          "exclusiveMinimum": 0,
          "description": "P速度控制响应 s^-1；省略沿用40且不改写旧工程。响应更高会更积极追踪目标速度，但实际扭矩仍受torqueLimitNmm约束，不能保证实际rpm。"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "driveId",
    "changes"
  ]
}
```

## kap_drive_delete

【可入阶段/批处理】删除有限输入驱动逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "driveId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "driveId"
  ]
}
```

## kap_drive_get

【单独调用】读取有限输入驱动；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。 velocityGainPerSec可配置P速度响应（s^-1，有限正数）；省略使用40。实际速度由载荷和有限扭矩决定，不强制rpm。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "driveId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "driveId"
  ]
}
```

## kap_drive_list

【单独调用】分页读取有限输入驱动，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_mechanism_create

【可入阶段/批处理，可用 as】建立机构，只引用真实板件和明确约束，名称不构成固定证据。

可引用输出　id、mechanismId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "bodyIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "shaftIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "gearIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "meshIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "motionJointIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "driveIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "sliderCrankIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "generatedModuleIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "frameBodyIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "internalGearIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "rackIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "camIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "fixedGearBindingIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "internalMeshIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "rackMeshIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "planetaryIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "camFollowerIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    },
    "fourBarIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 0,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_mechanism_update

【可入阶段/批处理】修改机构；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "bodyIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "shaftIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "gearIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "meshIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "motionJointIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "driveIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "sliderCrankIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "generatedModuleIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "frameBodyIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "internalGearIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "rackIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "camIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "fixedGearBindingIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "internalMeshIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "rackMeshIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "planetaryIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "camFollowerIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        },
        "fourBarIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 0,
          "uniqueItems": true
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "mechanismId",
    "changes"
  ]
}
```

## kap_mechanism_delete

【可入阶段/批处理】删除机构逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ]
}
```

## kap_mechanism_get

【单独调用】读取机构；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ]
}
```

## kap_mechanism_list

【单独调用】分页读取机构，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_slider_crank_create

【可入阶段/批处理，可用 as】建立曲柄滑块关系，只引用真实板件和明确约束，名称不构成固定证据。

可引用输出　id、sliderCrankId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "crankShaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rodBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "sliderBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "crankPinJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "sliderPinJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "sliderGuideJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "crankRadiusMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "rodLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "offsetMm": {
      "type": "number"
    },
    "branch": {
      "enum": [
        "positive",
        "negative"
      ]
    }
  },
  "required": [
    "projectId",
    "crankShaftId",
    "rodBodyId",
    "sliderBodyId",
    "crankPinJointId",
    "sliderPinJointId",
    "sliderGuideJointId",
    "crankRadiusMm",
    "rodLengthMm"
  ]
}
```

## kap_slider_crank_update

【可入阶段/批处理】修改曲柄滑块关系；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "sliderCrankId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "crankShaftId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "rodBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "sliderBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "crankPinJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "sliderPinJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "sliderGuideJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "crankRadiusMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "rodLengthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "offsetMm": {
          "type": "number"
        },
        "branch": {
          "enum": [
            "positive",
            "negative"
          ]
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "sliderCrankId",
    "changes"
  ]
}
```

## kap_slider_crank_delete

【可入阶段/批处理】删除曲柄滑块关系逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "sliderCrankId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "sliderCrankId"
  ]
}
```

## kap_slider_crank_get

【单独调用】读取曲柄滑块关系；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "sliderCrankId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "sliderCrankId"
  ]
}
```

## kap_slider_crank_list

【单独调用】分页读取曲柄滑块关系，默认不含轮廓/图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_mechanism_query_graph

【单独调用】读取机构成员、明确连接、传动关系与草稿缺项；不更改 Part、不把分组当作实物连接。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ]
}
```

## kap_mechanism_sample

【单独调用】只读采样共享机构运行时，真实局部轴/关节/初始曲柄姿态与UI一致，返回角度/rpm/曲柄及世界销点。inputAngleDeltaRad是相对设计初态的输入角增量；旧inputAngleRad同义且两者互斥。partIds可请求少量实际位姿，否则不返回全量pose。理想运动学不计算受载摩擦或制造放行。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "timeSec": {
      "type": "number"
    },
    "inputAngleDeltaRad": {
      "type": "number"
    },
    "inputAngleRad": {
      "type": "number"
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ]
}
```

## kap_body_transform

【可入阶段/批处理】整体变换刚体的全部真实板件。translation是世界mm增量，rotation是世界XYZ度增量；默认绕材料包络中心，可指定世界pivot。跨边界实体连接/运动关系或部分生成模组明确拒绝，局部轴和关节锚点保持不变；全归属装配步骤方向同步旋转，镜头保持并提示重新取景。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "bodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "translation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "pivot": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "bodyId"
  ]
}
```

## kap_body_transform_preview

【单独调用】只读查询刚体的实际整体变换范围、关联板件/轴副、锁定或外部关系及预测位姿。可不传增量仅查询范围；不写Part或历史，不将变换可执行视为生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "bodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "translation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "pivot": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "bodyId"
  ]
}
```

## kap_mechanism_transform

【可入阶段/批处理】整体变换机构的全部真实板件。translation是世界mm增量，rotation是世界XYZ度增量；默认绕材料包络中心，可指定世界pivot。跨边界实体连接/运动关系或部分生成模组明确拒绝，局部轴和关节锚点保持不变；全归属装配步骤方向同步旋转，镜头保持并提示重新取景。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "translation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "pivot": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ]
}
```

## kap_mechanism_transform_preview

【单独调用】只读查询机构的实际整体变换范围、关联板件/轴副、锁定或外部关系及预测位姿。可不传增量仅查询范围；不写Part或历史，不将变换可执行视为生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "translation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "pivot": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ]
}
```

## kap_board_mechanism_module_preview

【单独调用】只读预览可切板件构件配方及真实叠片数量/连接接口；不会隐藏生成圆柱或把滑块焊到机架。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "recipe": {
      "oneOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "shaft-stack"
            },
            "diameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "discCount": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            },
            "collarDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "bearing-support"
            },
            "widthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "heightMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "boreDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "shaftLengthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "radialClearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "axialClearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "baseWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "baseDepthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "ring"
            },
            "purpose": {
              "enum": [
                "hub",
                "washer",
                "collar"
              ]
            },
            "outerDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "boreDiameterMm": {
              "type": "number",
              "minimum": 0
            },
            "discCount": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "square-pin"
            },
            "widthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "journalDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "discCount": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            },
            "collarDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "crank"
            },
            "radiusMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "armWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "hubBoreDiameterMm": {
              "type": "number",
              "minimum": 0
            },
            "pinHoleDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "connecting-rod"
            },
            "pinDistanceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "widthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "pinHoleDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "slider-guide"
            },
            "travelMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "initialPositionMm": {
              "type": "number"
            },
            "sliderWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "sliderLengthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "railWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "clearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "verticalClearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "pinHoleDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stopWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        }
      ]
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "recipe"
  ]
}
```

## kap_board_mechanism_module_create

【可入阶段/批处理，可用 as】按实际板材厚度展开轴、孔座、环片、方芯销、曲柄、连杆或滑轨为真实板件与明确胶接；返回逐片ID、胶接组和连接接口，供AI继续分阶段建立运动副。

可引用输出　id、generatedModuleId、moduleId、referencePartId、partIds、jointIds、bodyIds、bodyId、frameBodyId、sliderBodyId、rotorBodyId、linkBodyId、journalPartIds、corePartIds、collarPartIds、supportPartIds、guidePartIds、movingPartIds、negativeStopPartId、positiveStopPartId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "recipe": {
      "oneOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "shaft-stack"
            },
            "diameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "discCount": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            },
            "collarDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "bearing-support"
            },
            "widthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "heightMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "boreDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "shaftLengthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "radialClearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "axialClearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "baseWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "baseDepthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "ring"
            },
            "purpose": {
              "enum": [
                "hub",
                "washer",
                "collar"
              ]
            },
            "outerDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "boreDiameterMm": {
              "type": "number",
              "minimum": 0
            },
            "discCount": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "square-pin"
            },
            "widthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "journalDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "discCount": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            },
            "collarDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "crank"
            },
            "radiusMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "armWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "hubBoreDiameterMm": {
              "type": "number",
              "minimum": 0
            },
            "pinHoleDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "connecting-rod"
            },
            "pinDistanceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "widthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "pinHoleDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "slider-guide"
            },
            "travelMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "initialPositionMm": {
              "type": "number"
            },
            "sliderWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "sliderLengthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "railWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "clearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "verticalClearanceMm": {
              "type": "number",
              "minimum": 0
            },
            "pinHoleDiameterMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stopWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "stockId": {
              "anyOf": [
                {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                {
                  "type": "null"
                }
              ]
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": [
            "type"
          ]
        }
      ]
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "createBodies": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "recipe"
  ]
}
```

## kap_board_mechanism_module_get

【单独调用】读取构件配方、真实逐片清单与当前放置下的连接接口；解除关联或摘要失配时保留可修复诊断。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "generatedModuleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "generatedModuleId"
  ]
}
```

## kap_board_mechanism_module_list

【单独调用】分页读取板件构件配方与真实片件ID，默认不返回轮廓。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_board_mechanism_module_update

【可入阶段/批处理】原子重建参数构件，保留同语义板件ID并从当前基准板件推导放置；外部连接引用阻止移除其材料，手改构件须明确regenerate=true。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "generatedModuleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "recipe": {
          "anyOf": [
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "shaft-stack"
                },
                "diameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "discCount": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 9007199254740991
                },
                "collarDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "bearing-support"
                },
                "widthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "heightMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "boreDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "shaftLengthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "radialClearanceMm": {
                  "type": "number",
                  "minimum": 0
                },
                "axialClearanceMm": {
                  "type": "number",
                  "minimum": 0
                },
                "baseWidthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "baseDepthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "ring"
                },
                "purpose": {
                  "enum": [
                    "hub",
                    "washer",
                    "collar"
                  ]
                },
                "outerDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "boreDiameterMm": {
                  "type": "number",
                  "minimum": 0
                },
                "discCount": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 9007199254740991
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "square-pin"
                },
                "widthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "journalDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "discCount": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 9007199254740991
                },
                "collarDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "crank"
                },
                "radiusMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "armWidthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "hubBoreDiameterMm": {
                  "type": "number",
                  "minimum": 0
                },
                "pinHoleDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "connecting-rod"
                },
                "pinDistanceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "widthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "pinHoleDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "slider-guide"
                },
                "travelMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "initialPositionMm": {
                  "type": "number"
                },
                "sliderWidthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "sliderLengthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "railWidthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "clearanceMm": {
                  "type": "number",
                  "minimum": 0
                },
                "verticalClearanceMm": {
                  "type": "number",
                  "minimum": 0
                },
                "pinHoleDiameterMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stopWidthMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "stockId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 256
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "chordToleranceMm": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": []
            }
          ]
        },
        "materialId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        }
      },
      "required": []
    },
    "regenerate": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "generatedModuleId",
    "changes"
  ]
}
```

## kap_board_mechanism_module_detach

【可入阶段/批处理】明确解除整组板件的参数关联，允许手改刀模并保留配方来源；来源接口不等于已验证连接。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "generatedModuleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "generatedModuleId"
  ]
}
```

## kap_board_mechanism_module_delete

【可入阶段/批处理】删除参数构件记录；默认保留物理Part，cascade=true 清理逻辑依赖，deleteParts=true 才删除真实板件与内部胶接。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "generatedModuleId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    },
    "deleteParts": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "generatedModuleId"
  ]
}
```

## kap_internal_gear_preview

【单独调用】只读预览真实内齿圈的可切轮廓、板材阈值与诊断；不创建Part，预览不代表可运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "teeth": {
          "type": "integer",
          "minimum": 3,
          "maximum": 9007199254740991
        },
        "moduleMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "pressureAngleDeg": {
          "type": "number",
          "minimum": 14.5,
          "maximum": 30
        },
        "profileShift": {
          "const": 0
        },
        "backlashMm": {
          "type": "number",
          "minimum": 0
        },
        "minimumFeatureMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "minimumBridgeMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "rimWidthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": [
        "teeth",
        "moduleMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_internal_gear_create

【可入阶段/批处理，可用 as】创建真实内齿圈配方及唯一真实Part，板厚和最小制造特征来自实际板材；允许未绑定的可保存草稿，不生成隐藏轴或胶接。

可引用输出　id、internalGearId、partId、shaftId、bodyId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "code": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "teeth": {
          "type": "integer",
          "minimum": 3,
          "maximum": 9007199254740991
        },
        "moduleMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "pressureAngleDeg": {
          "type": "number",
          "minimum": 14.5,
          "maximum": 30
        },
        "profileShift": {
          "const": 0
        },
        "backlashMm": {
          "type": "number",
          "minimum": 0
        },
        "minimumFeatureMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "minimumBridgeMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "rimWidthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": [
        "teeth",
        "moduleMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "shaftId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "fixedBodyId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "phaseRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_internal_gear_update

【可入阶段/批处理】原子重建真实内齿圈的同一实际Part与SHA摘要；手改/解除关联后需明确regenerate=true才覆盖刀模，全部受影响实体检查锁定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "parameters": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "teeth": {
              "type": "integer",
              "minimum": 3,
              "maximum": 9007199254740991
            },
            "moduleMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "pressureAngleDeg": {
              "type": "number",
              "minimum": 14.5,
              "maximum": 30
            },
            "profileShift": {
              "const": 0
            },
            "backlashMm": {
              "type": "number",
              "minimum": 0
            },
            "minimumFeatureMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "minimumBridgeMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "rimWidthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": []
        },
        "stockId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "materialId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "rotation": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "shaftId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "fixedBodyId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "phaseRad": {
          "type": "number"
        }
      },
      "required": []
    },
    "regenerate": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "internalGearId",
    "changes"
  ]
}
```

## kap_internal_gear_detach

【可入阶段/批处理】明确解除真实内齿圈参数关联并保留来源配方；解除后可手改实际刀模，不能据旧配方运行。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "internalGearId"
  ]
}
```

## kap_internal_gear_delete

【可入阶段/批处理】删除真实内齿圈记录，默认保留真实Part；依赖默认拒绝，cascade=true清理逻辑依赖，deleteParts=true才删真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    },
    "deleteParts": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "internalGearId"
  ]
}
```

## kap_internal_gear_get

【单独调用】读取真实内齿圈的真实Part与配方SHA关联诊断；includeGeometry=true才返回实际刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "internalGearId"
  ]
}
```

## kap_internal_gear_list

【单独调用】分页读取真实内齿圈，默认不返回轮廓或图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_rack_preview

【单独调用】只读预览真实齿条的可切轮廓、板材阈值与诊断；不创建Part，预览不代表可运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "teeth": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100000
        },
        "moduleMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "pressureAngleDeg": {
          "type": "number",
          "minimum": 14.5,
          "maximum": 30
        },
        "profileShift": {
          "const": 0
        },
        "backlashMm": {
          "type": "number",
          "minimum": 0
        },
        "minimumFeatureMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "minimumBridgeMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "backingDepthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "mountingHoles": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "center": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "diameterMm": {
                "type": "number",
                "exclusiveMinimum": 0
              }
            },
            "required": [
              "center",
              "diameterMm"
            ]
          },
          "minItems": 0
        }
      },
      "required": [
        "teeth",
        "moduleMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_rack_create

【可入阶段/批处理，可用 as】创建真实齿条配方及唯一真实Part，板厚和最小制造特征来自实际板材；允许未绑定的可保存草稿，不生成隐藏轴或胶接。

可引用输出　id、rackId、partId、bodyId、prismaticJointId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "code": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "teeth": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100000
        },
        "moduleMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "pressureAngleDeg": {
          "type": "number",
          "minimum": 14.5,
          "maximum": 30
        },
        "profileShift": {
          "const": 0
        },
        "backlashMm": {
          "type": "number",
          "minimum": 0
        },
        "minimumFeatureMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "minimumBridgeMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "backingDepthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "mountingHoles": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "center": {
                "type": "array",
                "items": {
                  "type": "number"
                },
                "minItems": 2,
                "maxItems": 2
              },
              "diameterMm": {
                "type": "number",
                "exclusiveMinimum": 0
              }
            },
            "required": [
              "center",
              "diameterMm"
            ]
          },
          "minItems": 0
        }
      },
      "required": [
        "teeth",
        "moduleMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "bodyId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "prismaticJointId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_rack_update

【可入阶段/批处理】原子重建真实齿条的同一实际Part与SHA摘要；手改/解除关联后需明确regenerate=true才覆盖刀模，全部受影响实体检查锁定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "parameters": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "teeth": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100000
            },
            "moduleMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "pressureAngleDeg": {
              "type": "number",
              "minimum": 14.5,
              "maximum": 30
            },
            "profileShift": {
              "const": 0
            },
            "backlashMm": {
              "type": "number",
              "minimum": 0
            },
            "minimumFeatureMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "minimumBridgeMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "backingDepthMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "mountingHoles": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "center": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 2,
                    "maxItems": 2
                  },
                  "diameterMm": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  }
                },
                "required": [
                  "center",
                  "diameterMm"
                ]
              },
              "minItems": 0
            }
          },
          "required": []
        },
        "stockId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "materialId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "rotation": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "bodyId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "prismaticJointId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": []
    },
    "regenerate": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "rackId",
    "changes"
  ]
}
```

## kap_rack_detach

【可入阶段/批处理】明确解除真实齿条参数关联并保留来源配方；解除后可手改实际刀模，不能据旧配方运行。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "rackId"
  ]
}
```

## kap_rack_delete

【可入阶段/批处理】删除真实齿条记录，默认保留真实Part；依赖默认拒绝，cascade=true清理逻辑依赖，deleteParts=true才删真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    },
    "deleteParts": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "rackId"
  ]
}
```

## kap_rack_get

【单独调用】读取真实齿条的真实Part与配方SHA关联诊断；includeGeometry=true才返回实际刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "rackId"
  ]
}
```

## kap_rack_list

【单独调用】分页读取真实齿条，默认不返回轮廓或图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_cam_preview

【单独调用】只读预览真实滚轮凸轮的可切轮廓、板材阈值与诊断；不创建Part，预览不代表可运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "baseRadiusMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "liftMm": {
          "type": "number",
          "minimum": 0
        },
        "rollerRadiusMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "riseAngleDeg": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "highDwellAngleDeg": {
          "type": "number",
          "minimum": 0
        },
        "returnAngleDeg": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "lowDwellAngleDeg": {
          "type": "number",
          "minimum": 0
        },
        "boreDiameterMm": {
          "type": "number",
          "minimum": 0
        },
        "maximumPressureAngleDeg": {
          "type": "number",
          "exclusiveMinimum": 0,
          "exclusiveMaximum": 90
        },
        "minimumBridgeMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": [
        "baseRadiusMm",
        "liftMm",
        "rollerRadiusMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_cam_create

【可入阶段/批处理，可用 as】创建真实滚轮凸轮配方及唯一真实Part，板厚和最小制造特征来自实际板材；允许未绑定的可保存草稿，不生成隐藏轴或胶接。

可引用输出　id、camId、partId、shaftId、bodyId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "code": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "baseRadiusMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "liftMm": {
          "type": "number",
          "minimum": 0
        },
        "rollerRadiusMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "riseAngleDeg": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "highDwellAngleDeg": {
          "type": "number",
          "minimum": 0
        },
        "returnAngleDeg": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "lowDwellAngleDeg": {
          "type": "number",
          "minimum": 0
        },
        "boreDiameterMm": {
          "type": "number",
          "minimum": 0
        },
        "maximumPressureAngleDeg": {
          "type": "number",
          "exclusiveMinimum": 0,
          "exclusiveMaximum": 90
        },
        "minimumBridgeMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "chordToleranceMm": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      },
      "required": [
        "baseRadiusMm",
        "liftMm",
        "rollerRadiusMm"
      ]
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "materialId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "moduleId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "position": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "rotation": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 3,
      "maxItems": 3
    },
    "shaftId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "fixedBodyId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "phaseRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "parameters"
  ]
}
```

## kap_cam_update

【可入阶段/批处理】原子重建真实滚轮凸轮的同一实际Part与SHA摘要；手改/解除关联后需明确regenerate=true才覆盖刀模，全部受影响实体检查锁定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "parameters": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "baseRadiusMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "liftMm": {
              "type": "number",
              "minimum": 0
            },
            "rollerRadiusMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "riseAngleDeg": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "highDwellAngleDeg": {
              "type": "number",
              "minimum": 0
            },
            "returnAngleDeg": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "lowDwellAngleDeg": {
              "type": "number",
              "minimum": 0
            },
            "boreDiameterMm": {
              "type": "number",
              "minimum": 0
            },
            "maximumPressureAngleDeg": {
              "type": "number",
              "exclusiveMinimum": 0,
              "exclusiveMaximum": 90
            },
            "minimumBridgeMm": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "chordToleranceMm": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          },
          "required": []
        },
        "stockId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "materialId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "position": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "rotation": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "shaftId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "fixedBodyId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "phaseRad": {
          "type": "number"
        }
      },
      "required": []
    },
    "regenerate": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "camId",
    "changes"
  ]
}
```

## kap_cam_detach

【可入阶段/批处理】明确解除真实滚轮凸轮参数关联并保留来源配方；解除后可手改实际刀模，不能据旧配方运行。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "camId"
  ]
}
```

## kap_cam_delete

【可入阶段/批处理】删除真实滚轮凸轮记录，默认保留真实Part；依赖默认拒绝，cascade=true清理逻辑依赖，deleteParts=true才删真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    },
    "deleteParts": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "camId"
  ]
}
```

## kap_cam_get

【单独调用】读取真实滚轮凸轮的真实Part与配方SHA关联诊断；includeGeometry=true才返回实际刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "camId"
  ]
}
```

## kap_cam_list

【单独调用】分页读取真实滚轮凸轮，默认不返回轮廓或图片。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_fixed_gear_binding_create

【可入阶段/批处理，可用 as】建立固定外齿轮实体绑定，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。

可引用输出　id、fixedGearBindingId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "fixed-external-gear"
    },
    "gearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "fixedBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    }
  },
  "required": [
    "projectId",
    "gearId",
    "fixedBodyId"
  ]
}
```

## kap_fixed_gear_binding_update

【可入阶段/批处理】修改固定外齿轮实体绑定的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "fixedGearBindingId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "fixed-external-gear"
        },
        "gearId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "fixedBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "fixedGearBindingId",
    "changes"
  ]
}
```

## kap_fixed_gear_binding_delete

【可入阶段/批处理】删除固定外齿轮实体绑定逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "fixedGearBindingId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "fixedGearBindingId"
  ]
}
```

## kap_fixed_gear_binding_get

【单独调用】读取固定外齿轮实体绑定及真实引用；includeGeometry=true才返回关联Part刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "fixedGearBindingId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "fixedGearBindingId"
  ]
}
```

## kap_fixed_gear_binding_list

【单独调用】分页读取固定外齿轮实体绑定，保存记录不代表运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_internal_mesh_create

【可入阶段/批处理，可用 as】建立内齿啮合，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。

可引用输出　id、internalMeshId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "internal"
    },
    "pinionGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "internalGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "phaseDifferenceRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "pinionGearId",
    "internalGearId"
  ]
}
```

## kap_internal_mesh_update

【可入阶段/批处理】修改内齿啮合的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalMeshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "internal"
        },
        "pinionGearId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "internalGearId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "phaseDifferenceRad": {
          "type": "number"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "internalMeshId",
    "changes"
  ]
}
```

## kap_internal_mesh_delete

【可入阶段/批处理】删除内齿啮合逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalMeshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "internalMeshId"
  ]
}
```

## kap_internal_mesh_get

【单独调用】读取内齿啮合及真实引用；includeGeometry=true才返回关联Part刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "internalMeshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "internalMeshId"
  ]
}
```

## kap_internal_mesh_list

【单独调用】分页读取内齿啮合，保存记录不代表运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_rack_mesh_create

【可入阶段/批处理，可用 as】建立齿条小齿轮啮合，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。

可引用输出　id、rackMeshId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "rack-pinion"
    },
    "pinionGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rackId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "travelSign": {
      "enum": [
        1,
        -1
      ]
    },
    "phaseInvariantRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId",
    "pinionGearId",
    "rackId"
  ]
}
```

## kap_rack_mesh_update

【可入阶段/批处理】修改齿条小齿轮啮合的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackMeshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "rack-pinion"
        },
        "pinionGearId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "rackId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "travelSign": {
          "enum": [
            1,
            -1
          ]
        },
        "phaseInvariantRad": {
          "type": "number"
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "rackMeshId",
    "changes"
  ]
}
```

## kap_rack_mesh_delete

【可入阶段/批处理】删除齿条小齿轮啮合逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackMeshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "rackMeshId"
  ]
}
```

## kap_rack_mesh_get

【单独调用】读取齿条小齿轮啮合及真实引用；includeGeometry=true才返回关联Part刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "rackMeshId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "rackMeshId"
  ]
}
```

## kap_rack_mesh_list

【单独调用】分页读取齿条小齿轮啮合，保存记录不代表运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_planetary_create

【可入阶段/批处理，可用 as】建立全板件行星组，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。

可引用输出　id、planetaryId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "standard-planetary"
    },
    "sunGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "ringGearId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "carrierBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "carrierShaftId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "carrierAxisJointId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "inputMember": {
      "enum": [
        "sun",
        "ring",
        "carrier"
      ]
    },
    "fixedMember": {
      "enum": [
        "sun",
        "ring",
        "carrier"
      ]
    },
    "planets": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "gearId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "shaftId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "carrierJointId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "carrierSupportPartId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "carrierHoleIndex": {
            "type": "integer",
            "minimum": 0
          }
        },
        "required": [
          "gearId",
          "shaftId",
          "carrierJointId",
          "carrierSupportPartId",
          "carrierHoleIndex"
        ]
      },
      "minItems": 1
    }
  },
  "required": [
    "projectId",
    "sunGearId",
    "ringGearId",
    "carrierBodyId",
    "inputMember",
    "fixedMember",
    "planets"
  ]
}
```

## kap_planetary_update

【可入阶段/批处理】修改全板件行星组的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "planetaryId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "standard-planetary"
        },
        "sunGearId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "ringGearId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "carrierBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "carrierShaftId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "carrierAxisJointId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "inputMember": {
          "enum": [
            "sun",
            "ring",
            "carrier"
          ]
        },
        "fixedMember": {
          "enum": [
            "sun",
            "ring",
            "carrier"
          ]
        },
        "planets": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "gearId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "shaftId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "carrierJointId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "carrierSupportPartId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "carrierHoleIndex": {
                "type": "integer",
                "minimum": 0
              }
            },
            "required": [
              "gearId",
              "shaftId",
              "carrierJointId",
              "carrierSupportPartId",
              "carrierHoleIndex"
            ]
          },
          "minItems": 1
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "planetaryId",
    "changes"
  ]
}
```

## kap_planetary_delete

【可入阶段/批处理】删除全板件行星组逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "planetaryId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "planetaryId"
  ]
}
```

## kap_planetary_get

【单独调用】读取全板件行星组及真实引用；includeGeometry=true才返回关联Part刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "planetaryId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "planetaryId"
  ]
}
```

## kap_planetary_list

【单独调用】分页读取全板件行星组，保存记录不代表运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_cam_follower_create

【可入阶段/批处理，可用 as】建立全板件凸轮滚轮从动机构，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。

可引用输出　id、camFollowerId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "inline-roller-follower"
    },
    "camId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "followerBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "guideJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rollerBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rollerPartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "rollerShaftId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "rollerJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rollerSpin": {
      "enum": [
        "free",
        "ideal-no-slip"
      ]
    },
    "closure": {
      "oneOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "unassigned"
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "gravity"
            },
            "gravityDirectionWorldUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            }
          },
          "required": [
            "type",
            "gravityDirectionWorldUnit"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "closed-track"
            },
            "trackBodyId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "trackPartIds": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 1,
              "uniqueItems": true
            },
            "slots": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "partId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "holeIndex": {
                    "type": "integer",
                    "minimum": 0
                  }
                },
                "required": [
                  "partId",
                  "holeIndex"
                ]
              },
              "minItems": 1
            }
          },
          "required": [
            "type",
            "trackBodyId",
            "trackPartIds",
            "slots"
          ]
        }
      ]
    }
  },
  "required": [
    "projectId",
    "camId",
    "followerBodyId",
    "guideJointId",
    "rollerBodyId",
    "rollerPartIds",
    "rollerJointId"
  ]
}
```

## kap_cam_follower_update

【可入阶段/批处理】修改全板件凸轮滚轮从动机构的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camFollowerId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "inline-roller-follower"
        },
        "camId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "followerBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "guideJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "rollerBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "rollerPartIds": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          },
          "minItems": 1,
          "uniqueItems": true
        },
        "rollerShaftId": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            {
              "type": "null"
            }
          ]
        },
        "rollerJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "rollerSpin": {
          "enum": [
            "free",
            "ideal-no-slip"
          ]
        },
        "closure": {
          "oneOf": [
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "unassigned"
                }
              },
              "required": [
                "type"
              ]
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "gravity"
                },
                "gravityDirectionWorldUnit": {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 3,
                  "maxItems": 3
                }
              },
              "required": [
                "type",
                "gravityDirectionWorldUnit"
              ]
            },
            {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "type": {
                  "const": "closed-track"
                },
                "trackBodyId": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "trackPartIds": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "minItems": 1,
                  "uniqueItems": true
                },
                "slots": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "partId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 256
                      },
                      "holeIndex": {
                        "type": "integer",
                        "minimum": 0
                      }
                    },
                    "required": [
                      "partId",
                      "holeIndex"
                    ]
                  },
                  "minItems": 1
                }
              },
              "required": [
                "type",
                "trackBodyId",
                "trackPartIds",
                "slots"
              ]
            }
          ]
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "camFollowerId",
    "changes"
  ]
}
```

## kap_cam_follower_delete

【可入阶段/批处理】删除全板件凸轮滚轮从动机构逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camFollowerId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "camFollowerId"
  ]
}
```

## kap_cam_follower_get

【单独调用】读取全板件凸轮滚轮从动机构及真实引用；includeGeometry=true才返回关联Part刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "camFollowerId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "camFollowerId"
  ]
}
```

## kap_cam_follower_list

【单独调用】分页读取全板件凸轮滚轮从动机构，保存记录不代表运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_cam_follower_preview

【单独调用】只读预览全板件凸轮滚轮从动机构的真实引用及草稿缺项；不创建零件、固定关系或运行时姿态，不把未解自由度和未验完整工作域当作通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "inline-roller-follower"
    },
    "camId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "followerBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "guideJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rollerBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rollerPartIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "rollerShaftId": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        {
          "type": "null"
        }
      ]
    },
    "rollerJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "rollerSpin": {
      "enum": [
        "free",
        "ideal-no-slip"
      ]
    },
    "closure": {
      "oneOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "unassigned"
            }
          },
          "required": [
            "type"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "gravity"
            },
            "gravityDirectionWorldUnit": {
              "type": "array",
              "items": {
                "type": "number"
              },
              "minItems": 3,
              "maxItems": 3
            }
          },
          "required": [
            "type",
            "gravityDirectionWorldUnit"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "closed-track"
            },
            "trackBodyId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "trackPartIds": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "minItems": 1,
              "uniqueItems": true
            },
            "slots": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "partId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256
                  },
                  "holeIndex": {
                    "type": "integer",
                    "minimum": 0
                  }
                },
                "required": [
                  "partId",
                  "holeIndex"
                ]
              },
              "minItems": 1
            }
          },
          "required": [
            "type",
            "trackBodyId",
            "trackPartIds",
            "slots"
          ]
        }
      ]
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "camId",
    "followerBodyId",
    "guideJointId",
    "rollerBodyId",
    "rollerPartIds",
    "rollerJointId"
  ]
}
```

## kap_four_bar_create

【可入阶段/批处理，可用 as】建立全板件四杆机构，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。

可引用输出　id、fourBarId

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "four-bar"
    },
    "frameBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "inputShaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "couplerBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "outputShaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "inputFrameJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "inputCouplerJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "couplerOutputJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "outputFrameJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "groundLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "inputLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "couplerLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "outputLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "branch": {
      "enum": [
        "positive",
        "negative"
      ]
    },
    "inputAngleRangeRad": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    }
  },
  "required": [
    "projectId",
    "frameBodyId",
    "inputShaftId",
    "couplerBodyId",
    "outputShaftId",
    "inputFrameJointId",
    "inputCouplerJointId",
    "couplerOutputJointId",
    "outputFrameJointId",
    "groundLengthMm",
    "inputLengthMm",
    "couplerLengthMm",
    "outputLengthMm"
  ]
}
```

## kap_four_bar_update

【可入阶段/批处理】修改全板件四杆机构的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "fourBarId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "changes": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "type": {
          "const": "four-bar"
        },
        "frameBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "inputShaftId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "couplerBodyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "outputShaftId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "inputFrameJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "inputCouplerJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "couplerOutputJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "outputFrameJointId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "groundLengthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "inputLengthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "couplerLengthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "outputLengthMm": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "branch": {
          "enum": [
            "positive",
            "negative"
          ]
        },
        "inputAngleRangeRad": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 2,
          "maxItems": 2
        }
      },
      "required": []
    }
  },
  "required": [
    "projectId",
    "fourBarId",
    "changes"
  ]
}
```

## kap_four_bar_delete

【可入阶段/批处理】删除全板件四杆机构逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "fourBarId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "cascade": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "fourBarId"
  ]
}
```

## kap_four_bar_get

【单独调用】读取全板件四杆机构及真实引用；includeGeometry=true才返回关联Part刀模。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "fourBarId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "fourBarId"
  ]
}
```

## kap_four_bar_list

【单独调用】分页读取全板件四杆机构，保存记录不代表运行或生产通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ]
}
```

## kap_four_bar_preview

【单独调用】只读预览全板件四杆机构的真实引用及草稿缺项；不创建零件、固定关系或运行时姿态，不把未解自由度和未验完整工作域当作通过。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "type": {
      "const": "four-bar"
    },
    "frameBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "inputShaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "couplerBodyId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "outputShaftId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "inputFrameJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "inputCouplerJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "couplerOutputJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "outputFrameJointId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "groundLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "inputLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "couplerLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "outputLengthMm": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "branch": {
      "enum": [
        "positive",
        "negative"
      ]
    },
    "inputAngleRangeRad": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "minItems": 2,
      "maxItems": 2
    },
    "includeGeometry": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "frameBodyId",
    "inputShaftId",
    "couplerBodyId",
    "outputShaftId",
    "inputFrameJointId",
    "inputCouplerJointId",
    "couplerOutputJointId",
    "outputFrameJointId",
    "groundLengthMm",
    "inputLengthMm",
    "couplerLengthMm",
    "outputLengthMm"
  ]
}
```

## kap_export_formats

【单独调用】实时查询可用的导出格式、扩展来源及缺项，生产或单板导出前先调用。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "scope": {
      "type": "string",
      "enum": [
        "sheet",
        "production",
        "project",
        "image",
        "media",
        "all"
      ]
    },
    "includeUnavailable": {
      "type": "boolean"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_tutorial_templates

【单独调用】列出说明书模板、参数、各自支持的 papers 与当前纸张。用 kap_settings_update 的 changes.tutorial 提交 templateId、paperId 及参数。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "includeUnavailable": {
      "type": "boolean"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_import_formats

【单独调用】查询内置及扩展导入格式。使用 kap_project_open 传入本地文件路径，按后缀分派。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "scope": {
      "type": "string",
      "enum": [
        "sheet",
        "production",
        "project",
        "image",
        "media",
        "all"
      ]
    },
    "includeUnavailable": {
      "type": "boolean"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_extension_list

【单独调用】列出本机扩展、启用及运行状态。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_extension_get

【单独调用】按 ID 查看扩展详情、贡献点和权限。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

## kap_extension_commands

【单独调用】列出允许 AI 调用的扩展命令。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "id": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_extension_tools

【单独调用】列出扩展 MCP 工具及参数。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "id": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_extension_invoke

【单独调用】按清单调用已授权公开命令，修改时传 expectedRevision。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "id": {
      "type": "string"
    },
    "command": {
      "type": "string"
    },
    "args": {
      "type": "object"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "id",
    "command"
  ],
  "additionalProperties": false
}
```

## kap_extension_diagnostics

【单独调用】查询扩展运行指标和最近错误。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "id": {
      "type": "string"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_diagnostics_read

【单独调用】读取本机持久诊断日志的最近记录及日志目录；无需工程。由原生服务处理，即使编辑器页面掉线也能读取。仅含脱敏操作/错误/运行指标；默认100条，最大300条。

```json
{
  "type": "object",
  "properties": {
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 300
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_diagnostics_export

【单独调用】将本机已轮转的诊断日志保存为ZIP，返回真实本地路径。只打包日志，不包含工程、贴图或WebView转储；默认不覆盖，明确overwrite:true才覆盖。

```json
{
  "type": "object",
  "properties": {
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_texture_layer_import

【单独调用】从明确本机 PNG/JPEG/WebP 路径一次添加多张独立图片图层，保留原材质基底与其他图层。side 为物理正反面；多图默认网格分布、保持比例。导入作为一个原子事务；单图20 MiB/6400万像素，本批128 MiB，每面最多32层。后续用 texture_layer_* 精确编辑。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string"
    },
    "side": {
      "type": "string",
      "enum": [
        "front",
        "back"
      ]
    },
    "inputPaths": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "minItems": 1,
      "maxItems": 32
    }
  },
  "required": [
    "projectId",
    "partId",
    "inputPaths"
  ],
  "additionalProperties": false
}
```

## kap_view_focus

【单独调用】将用户正在看的编辑器镜头聚焦到指定零件、模块或整个当前工程，并等待实际绘制；不是另建预览图。目标工程须已激活。每层创建后用此工具检查取景。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "moduleId": {
      "type": "string"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_project_open

【单独调用】从本地 JSON/ZIP/KAPROJ 路径打开工程，保留稳定 ID。也可按后缀调用已启用的导入器，先用 kap_import_formats 核对格式。

```json
{
  "type": "object",
  "properties": {
    "inputPath": {
      "type": "string"
    },
    "replace": {
      "type": "boolean"
    }
  },
  "required": [
    "inputPath"
  ],
  "additionalProperties": false
}
```

## kap_project_save

【单独调用】将指定工程及图像资源保存为 KAPROJ 或 JSON，返回实际路径和保存版本。可传 expectedRevision 防止版本误写。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "format": {
      "type": "string",
      "enum": [
        "kaproj",
        "zip",
        "json"
      ]
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_import_svg

【单独调用】从本地 SVG 导入闭合卡纸轮廓；SVG 坐标数值按 mm 解释，可指定缩放。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "inputPath": {
      "type": "string"
    },
    "scale": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "thickness": {
      "type": "number",
      "exclusiveMinimum": 0
    }
  },
  "required": [
    "projectId",
    "inputPath"
  ],
  "additionalProperties": false
}
```

## kap_import_image

【单独调用】导入本地 PNG/JPEG/WebP 为工程图像资源，供材质引用。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "inputPath": {
      "type": "string"
    },
    "name": {
      "type": "string"
    }
  },
  "required": [
    "projectId",
    "inputPath"
  ],
  "additionalProperties": false
}
```

## kap_part_texture_import

【单独调用】将明确本地图片直接贴到指定纸片的正面或背面；自动隔离共享材质，不修改其他纸片。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string"
    },
    "inputPath": {
      "type": "string"
    },
    "side": {
      "type": "string",
      "enum": [
        "front",
        "back"
      ]
    }
  },
  "required": [
    "projectId",
    "partId",
    "inputPath"
  ],
  "additionalProperties": false
}
```

## kap_part_normal_import

【单独调用】原子导入本地 PNG/JPEG/WebP 法线图（source:normal，默认）或灰度高度图（source:height）到纸片指定物理面，保留原彩色贴图并隔离共享材质。20 MiB/6400万像素；支持撤销。随后用 kap_part_normal_set 调强度、OpenGL/DirectX及可选印刷明暗；默认法线只影响3D外观，不改变刀线/板厚/物理，也不会直接印出蓝紫色法线图。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string"
    },
    "inputPath": {
      "type": "string"
    },
    "side": {
      "type": "string",
      "enum": [
        "front",
        "back"
      ]
    },
    "source": {
      "type": "string",
      "enum": [
        "normal",
        "height"
      ]
    }
  },
  "required": [
    "projectId",
    "partId",
    "inputPath"
  ],
  "additionalProperties": false
}
```

## kap_preview_texture

【单独调用】明确请求将指定纸片的正面或背面裁切贴图预览返回给 AI，保留真实外轮廓和孔洞透明区。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partId": {
      "type": "string"
    },
    "side": {
      "type": "string",
      "enum": [
        "front",
        "back"
      ]
    },
    "maxPixels": {
      "type": "integer",
      "minimum": 128,
      "maximum": 1600
    }
  },
  "required": [
    "projectId",
    "partId"
  ],
  "additionalProperties": false
}
```

## kap_export_cut_svg

【单独调用】导出1:1原始轮廓草稿SVG，带编号和100mm尺；不是生产放行。正式制造请用经过完整预检的kap_export_sheet或kap_export_production。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "sheetWidth": {
      "type": "number",
      "minimum": 100,
      "maximum": 3000
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_bom

【单独调用】导出 UTF-8 CSV 零件清单，含模块、尺寸、厚度、材质。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_glb

【单独调用】导出当前装配姿态为 GLB 三维模型。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_image

【单独调用】实际渲染并保存 PNG/JPEG/WebP 图片，返回本机路径、尺寸、姿态与可见零件；默认 1600×1200 PNG、自动全景、完整装配、无编号。outputPath 指定保存文件，默认不覆盖。current 镜头/姿态仅可用于活动工程；partIds 与 moduleId 互斥。PNG/WebP 可透明，JPEG 须不透明。若要让 AI 直接看到图片，用 kap_preview_image。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "cameraId": {
      "type": "string",
      "description": "auto（默认）自动全景，current 保留当前视口构图，或已保存镜头 ID。"
    },
    "poseMode": {
      "type": "string",
      "enum": [
        "assembly",
        "mechanism"
      ],
      "description": "默认assembly装配；mechanism使用共享真实轴副运行时。pose:current省略模式时跟随当前视口模式。"
    },
    "mechanismId": {
      "type": "string",
      "description": "机制姿态需要已有机构ID；current可使用当前活动机构，显式ID须与当前机构一致。"
    },
    "timeSec": {
      "type": "number",
      "minimum": 0,
      "description": "机构模式的非负秒数，相对真实设计初态；不能与装配time/stepId或current混用。"
    },
    "inputAngleDeltaRad": {
      "type": "number",
      "description": "机构模式相对设计初态的输入轴角增量rad；与timeSec/current互斥。"
    },
    "pose": {
      "type": "string",
      "enum": [
        "assembled",
        "current"
      ],
      "description": "默认完整装配；current读取活动工程实际装配或机构姿态。与指定time/timeSec/stepId/输入角增量互斥。"
    },
    "time": {
      "type": "number",
      "minimum": 0,
      "description": "仅装配模式：指定装配动画秒数，包括0秒初始帧。"
    },
    "stepId": {
      "type": "string",
      "description": "仅装配模式：指定步骤开始姿态。与time、pose互斥。"
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "moduleId": {
      "type": "string"
    },
    "transparent": {
      "type": "boolean"
    },
    "background": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}$"
    },
    "labels": {
      "type": "boolean"
    },
    "width": {
      "type": "integer",
      "minimum": 16,
      "maximum": 4096
    },
    "height": {
      "type": "integer",
      "minimum": 16,
      "maximum": 4096
    },
    "format": {
      "type": "string",
      "enum": [
        "png",
        "jpeg",
        "webp"
      ]
    },
    "quality": {
      "type": "number",
      "minimum": 0.01,
      "maximum": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_video

【单独调用】确定性逐帧渲染装配或机构运转为MP4，实际帧率不依赖实时预览卡顿。默认1280×720/30fps/12Mbps；poseMode默认assembly，范围在装配时间轴内；mechanism须有mechanismId，startTime/endTime为机构秒数，可显式导出区间，未指定endTime时使用共享运行时完整姿态周期或明确驱动周期；有限行程默认导出真实完整有符号时间范围，正反端点不伪循环。真实Part/SHA不变，每帧只采样运行位姿；固定镜头一次适配解析保守完整运动包络，不能用稀疏取帧截断运动。cameraId保留方向与投影，current取当前视口方向。推荐background:true立即返回jobId并status/cancel；只有completed/result表示真实文件保存成功。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "poseMode": {
      "type": "string",
      "enum": [
        "assembly",
        "mechanism"
      ]
    },
    "mechanismId": {
      "type": "string"
    },
    "width": {
      "type": "integer",
      "minimum": 256,
      "maximum": 3840,
      "multipleOf": 2
    },
    "height": {
      "type": "integer",
      "minimum": 256,
      "maximum": 2160,
      "multipleOf": 2
    },
    "fps": {
      "type": "integer",
      "minimum": 1,
      "maximum": 60
    },
    "bitrateMbps": {
      "type": "number",
      "minimum": 1,
      "maximum": 50
    },
    "startTime": {
      "type": "number"
    },
    "endTime": {
      "type": "number"
    },
    "cameraId": {
      "type": "string"
    },
    "background": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_video_cancel

【单独调用】取消指定工程的视频任务。可传 jobId 精确匹配，已开始写入的任务不可取消。未运行返回 0。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_video_status

【单独调用】查询视频导出作业的阶段、进度和耗时；完成后提供真实保存路径，失败提供原因。jobId省略时返回该工程最新任务；只保留最近20个已完成记录。可在导出期间立即查询，不等待普通写命令。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_preview_image

【单独调用】实际渲染 PNG 并以 MCP ImageContent 返回给 AI，可直接检查外观/装配；不是文件路径或 JSON 中的图片。默认 1000×750、自动全景、完整装配。可选 current/保存镜头、指定零件或模块、时间/步骤、透明背景、编号；参数与 kap_export_image 一致。无落盘且不修改当前视角或播放状态。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "cameraId": {
      "type": "string",
      "description": "auto（默认）自动全景，current 保留当前视口构图，或已保存镜头 ID。"
    },
    "poseMode": {
      "type": "string",
      "enum": [
        "assembly",
        "mechanism"
      ],
      "description": "默认assembly装配；mechanism使用共享真实轴副运行时。pose:current省略模式时跟随当前视口模式。"
    },
    "mechanismId": {
      "type": "string",
      "description": "机制姿态需要已有机构ID；current可使用当前活动机构，显式ID须与当前机构一致。"
    },
    "timeSec": {
      "type": "number",
      "minimum": 0,
      "description": "机构模式的非负秒数，相对真实设计初态；不能与装配time/stepId或current混用。"
    },
    "inputAngleDeltaRad": {
      "type": "number",
      "description": "机构模式相对设计初态的输入轴角增量rad；与timeSec/current互斥。"
    },
    "pose": {
      "type": "string",
      "enum": [
        "assembled",
        "current"
      ],
      "description": "默认完整装配；current读取活动工程实际装配或机构姿态。与指定time/timeSec/stepId/输入角增量互斥。"
    },
    "time": {
      "type": "number",
      "minimum": 0,
      "description": "仅装配模式：指定装配动画秒数，包括0秒初始帧。"
    },
    "stepId": {
      "type": "string",
      "description": "仅装配模式：指定步骤开始姿态。与time、pose互斥。"
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "moduleId": {
      "type": "string"
    },
    "transparent": {
      "type": "boolean"
    },
    "background": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}$"
    },
    "labels": {
      "type": "boolean"
    },
    "width": {
      "type": "integer",
      "minimum": 16,
      "maximum": 1600
    },
    "height": {
      "type": "integer",
      "minimum": 16,
      "maximum": 1600
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_preview_tutorial

【单独调用】按工程模板预览指定页，返回 PNG、实际毫米宽高、预览 DPI 和总页数，页码从 1 开始。可用 tutorial 试排，既不写文件也不更改工程。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "tutorial": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "templateId"
      ],
      "properties": {
        "templateId": {
          "type": "string",
          "pattern": "^(builtin|[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}:[A-Za-z][A-Za-z0-9_.-]{0,80})$",
          "description": "builtin 或 kap_tutorial_templates 返回的完整 ID。"
        },
        "paperId": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$",
          "description": "仅限所选模板的 papers[].id，省略使用该模板第一项。纸张尺寸由模板定义。"
        },
        "parameters": {
          "type": "object",
          "propertyNames": {
            "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$"
          },
          "additionalProperties": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "number"
              },
              {
                "type": "boolean"
              }
            ]
          },
          "description": "只传所选模板声明的参数，省略项使用模板默认值。"
        }
      }
    },
    "page": {
      "type": "integer",
      "minimum": 1
    },
    "includeModules": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_tutorial

【单独调用】按工程模板导出离线 HTML 或 PDF 说明书。可用 tutorial 临时覆盖模板、纸张与参数，不影响工程。先用 kap_tutorial_templates 查参数。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "format": {
      "type": "string",
      "enum": [
        "html",
        "pdf"
      ]
    },
    "tutorial": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "templateId"
      ],
      "properties": {
        "templateId": {
          "type": "string",
          "pattern": "^(builtin|[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}:[A-Za-z][A-Za-z0-9_.-]{0,80})$",
          "description": "builtin 或 kap_tutorial_templates 返回的完整 ID。"
        },
        "paperId": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$",
          "description": "仅限所选模板的 papers[].id，省略使用该模板第一项。纸张尺寸由模板定义。"
        },
        "parameters": {
          "type": "object",
          "propertyNames": {
            "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,80}$"
          },
          "additionalProperties": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "number"
              },
              {
                "type": "boolean"
              }
            ]
          },
          "description": "只传所选模板声明的参数，省略项使用模板默认值。"
        }
      }
    },
    "includeModules": {
      "type": "boolean"
    },
    "dpi": {
      "type": "integer",
      "minimum": 72,
      "maximum": 240
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_load_example

【单独调用】建立独立示例工程，现有工程保持可用。projection 是五舌待开孔练习，先调用 kap_projection_preview。默认ruins是旧结构参考；validated-house是六片胶接生产样件。gear-slider为107全板件6:1齿轮滑块，gear-internal/rack/planetary/fourbar/cam为真实公共机架的内齿/齿条/行星/四杆/凸轮。机构示例通过真实kap_edit_stage逐层生成Part/stock/胶面/轴副/配方及每片装配步骤，界面显示阶段，不整包import冒充建模。返回真实IDs/阶段及装配证据；理想运动/软件资料不等于整机受载或实物生产通过。AI常规建模仍使用edit_stage分阶段操作。

```json
{
  "type": "object",
  "properties": {
    "preset": {
      "type": "string",
      "enum": [
        "ruins",
        "validated-house",
        "projection",
        "gear-slider",
        "gear-internal",
        "gear-rack",
        "gear-planetary",
        "gear-fourbar",
        "gear-cam"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_manufacturing_get

【单独调用】读取默认或指定stockId板材的工艺、板幅、刀缝、出血、双面配准及旁注编号设置。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_layout_get

【单独调用】读取当前生产拼板坐标。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_production_preflight

【单独调用】完整生产门禁：实体穿模（含胶接组）、真实孔槽和全件连接、逐片装入路径、编号/步骤/印刷/刀线/拼板；静态产品检查重力稳定性，机构产品检查完整材料周期及工程配置的正反自由机架受载：physics.mechanismLoadMode=duration（默认）时每向physics.mechanismDurationSec秒（默认1秒，无上限），full-cycle则核验完整输入周期。短时通过只代表所列受载时段。机构全部真实板件必须纳入同一受载模型；尚无完整后端、取消或覆盖不足会明确阻止生产。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "background": {
      "type": "boolean",
      "description": "默认false保留同步结果；true在捕获真实工程快照后立即返回jobId，后续查询status或cancel。"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_assembly_check

【单独调用】独立检查所有片件真实穿模、连接与孔槽、连通性和连续直线装配路径，无需先拼板；返回零件对、步骤及修复定位信息。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_physics_settings_get

【单独调用】读取重力模拟时长、位移/掉落/转动阈值、地面和摩擦参数。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_physics_check

【单独调用】在隔离的真实刚体世界检查所有纸片（含隐藏/锁定项）掉落和全程最大位移；不改变工程姿态。真实孔槽靠接触摩擦，只有有效胶接记录按已涂胶并固化计算；glueAssumptions列明依赖胶水的片件，实物未涂胶时须纠正连接记录。contactQuality复核末态穿模和地面支承；PHYSICS_CONTACT_QUALITY_ERROR表示数值结果不可靠，位移仅供诊断，不能解释为实物松脱或放行生产。numerics返回实际积分步长。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "settings": {
      "type": "object",
      "properties": {
        "durationSec": {
          "type": "number",
          "minimum": 0.5,
          "maximum": 10,
          "description": "重力模拟时长（秒）。"
        },
        "displacementThresholdMm": {
          "type": "number",
          "minimum": 0.1,
          "maximum": 100,
          "description": "全程任一纸片外轮廓点相对设计位置的最大位移阈值，mm。"
        },
        "dropThresholdMm": {
          "type": "number",
          "minimum": 0.1,
          "maximum": 100,
          "description": "全程最大向下掉落距离阈值，mm。"
        },
        "rotationThresholdDeg": {
          "type": "number",
          "minimum": 1,
          "maximum": 180,
          "description": "全程相对设计姿态的转动阈值，度。"
        },
        "groundYmm": {
          "type": "number",
          "minimum": -100000,
          "maximum": 100000,
          "description": "支承地面Y高度，mm；不会自动把悬空物体视为有支撑。"
        },
        "friction": {
          "type": "number",
          "minimum": 0,
          "maximum": 2,
          "description": "纸片与地面的接触摩擦系数。"
        },
        "densityKgM3": {
          "type": "number",
          "minimum": 50,
          "maximum": 3000,
          "description": "用于按真实体积计算刚体质量的统一密度，kg/m³。"
        },
        "mechanismLoadMode": {
          "type": "string",
          "enum": [
            "duration",
            "full-cycle"
          ],
          "description": "机构受载范围：duration 按设定时长（默认），full-cycle 正反完整输入周期。"
        },
        "mechanismDurationSec": {
          "type": "number",
          "exclusiveMinimum": 0,
          "description": "按时长模式每个方向的模拟秒数，默认 1 秒，无上限；不是计算超时。"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_production

【单独调用】导出按板材分组的生产 ZIP。调用 kap_export_formats(scope=production) 查询刀线和印刷扩展。requiredFormats 指定必须生成的格式 ID。默认生成所有可用默认格式，缺项在 manifest.cutting.missing 列出。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "background": {
      "type": "boolean",
      "description": "默认false保留同步结果；true在捕获真实工程快照后立即返回jobId，后续查询status或cancel。"
    },
    "outputPath": {
      "type": "string",
      "minLength": 1,
      "description": "可选保存路径，原样交给现有文件保存服务；省略时沿用现有保存位置策略。"
    },
    "overwrite": {
      "type": "boolean",
      "description": "只有显式true才允许现有文件服务覆盖同名文件；任务失败或通信中断不会自动重写。"
    },
    "includeTutorial": {
      "type": "boolean"
    },
    "requiredFormats": {
      "type": "array",
      "items": {
        "type": "string",
        "pattern": "^[a-z][a-z0-9]{0,15}$"
      },
      "uniqueItems": true
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_calibration

【单独调用】导出指定stockId（省略/null为默认板）的名义槽宽试插条SVG，以实测板材和机器校准配合。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "stockId": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_sheet

【单独调用】按全局板号导出单板刀线，先查询 kap_export_formats(scope=sheet)，默认 svg。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
    },
    "sheet": {
      "type": "integer",
      "minimum": 0
    },
    "format": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9]{0,15}$"
    }
  },
  "required": [
    "projectId",
    "sheet"
  ],
  "additionalProperties": false
}
```

## kap_production_preflight_status

【单独调用】查询指定或当前工程最新生产预检任务的源版本、stale、阶段进度及耗时。includeResult:true仅在completed时返回完整检查结果；completed不代表valid:true。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0,
      "description": "匹配任务捕获的sourceRevision；当前工程改变时仍可查询旧任务并读取stale。"
    },
    "includeResult": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_production_preflight_cancel

【单独调用】立即请求取消指定或当前工程最新生产预检，不排队等待普通编辑命令。cancelling表示计算尚未确认退出，cancelled不会返回成功结果。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0,
      "description": "匹配任务捕获的sourceRevision；当前工程改变时仍可查询旧任务并读取stale。"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_production_status

【单独调用】查询指定或当前工程最新生产包任务；includeResult:true仅在完成且写出返回后提供结果。writing不可取消；failed且writeStarted:true时须检查目标文件，禁止自动重试写入。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0,
      "description": "匹配任务捕获的sourceRevision；当前工程改变时仍可查询旧任务并读取stale。"
    },
    "includeResult": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_production_cancel

【单独调用】立即取消尚未写出的生产包任务。返回cancelling时保留任务占用直到计算退出，防止再次导出双写；已开始写出则保持writing且cancellable:false，不谎报撤销文件。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0,
      "description": "匹配任务捕获的sourceRevision；当前工程改变时仍可查询旧任务并读取stale。"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_check

【单独调用】在独立Worker核验真实板件、胶面、轴承孔、止推挡圈、滑轨和啮合。默认stage=full-cycle完成构造及正反完整姿态周期、驱动周期或真实有限工作范围的连续材料证明。stage=construction对G1单独核验构造；G2同时联合核验原始板件/板材SHA、真实连接/机构方程与完整世界材料范围。默认background=true立即返回jobId，用status查进度/报告、cancel终止。几何检查不等于负载物理、材料强度或生产放行。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1
    },
    "background": {
      "type": "boolean"
    },
    "stage": {
      "type": "string",
      "enum": [
        "construction",
        "full-cycle"
      ]
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_check_status

【单独调用】读取指定或最新机构检查任务，返回进度、源revision及stale。includeReport=true取得逐项真实板件证据与可定位诊断，不返回贴图或逐帧位姿。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    },
    "includeReport": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_check_cancel

【单独调用】终止指定或最新机构检查Worker，保留任务状态与进度；已返回的完整报告仍可查询。取消或计算未完成绝不会视为通过，不改变工程。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_start

【单独调用】在活动工程三维视口开始共享理想机构预览。direction仅改变瞬态方向，playbackRate仅改变瞬态倍速，不写驱动配方/Part/历史。只核验可运行的真实构造，不能替代生产检查。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1
    },
    "direction": {
      "type": "string",
      "enum": [
        "forward",
        "reverse"
      ]
    },
    "playbackRate": {
      "type": "number",
      "exclusiveMinimum": 0
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_pause

【单独调用】暂停当前机构预览或取消正在准备的预览，保留当前姿态，速度读数变为0。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_reverse

【单独调用】反转当前预览的瞬态方向，保持当前位置；不修改工程声明的驱动转速。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_seek

【单独调用】跳到timeSec或inputAngleDeltaRad指定的设计初态相对位置并暂停，两者必须选一个。timeSec按声明驱动解释，输入角保持未折叠值。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "timeSec": {
      "type": "number"
    },
    "inputAngleDeltaRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_step

【单独调用】按deltaTimeSec或deltaAngleRad单步并暂停，两者必须选一个。秒数按工程声明的驱动解释，独立于当前反向/倍率。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "deltaTimeSec": {
      "type": "number"
    },
    "deltaAngleRad": {
      "type": "number"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_reset

【单独调用】结束预览并恢复装配显示、释放运行态缓存，不改变真实制造姿态。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_playback_status

【单独调用】读取当前预览源版本、正反方向、倍率、输入角、循环时间、轴rpm与滑块位置。默认不返回所有片件姿态；partIds可请求指定实际片件。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "partIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1,
      "uniqueItems": true
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_physics_check

【单独调用】独立Worker执行真实板件受载。mode=supported-frame（默认）为理想外部机架支撑；mode=free-ground为6自由度机架、实际齿面与地面联合接触，摩擦/密度/稳定性门槛取project.physics。只驱动输入，无强迫齿比或自动精度重算；每接受步核验材料、连续轨迹和能量。当前free-ground后端覆盖平行轴外齿/曲柄滑块、双转轴内齿对与四个真实板销闭合的四杆；实际结果以本次完整报告为准，机架需实际胶接，其他结构明确未完成。未传时长时默认正反完整周期；durationSec可设为1秒且无上限，明确时长且未传minimumInputTurns时只检查该时段，不强制完整圈数。minimumInputTurns可额外明确覆盖圈数。driveReaction仅free-ground使用，frame是输入与机架的内部反力，external-world是外部手摇力矩；不生成额外硬件。所有passed均限声明的理想孔轴/导轨与未经实物标定的材料条件，不代表木料胶水强度或自动生产放行。默认background=true返回jobId，用status/cancel；report省略轮廓/贴图。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "mechanismId": {
      "type": "string",
      "minLength": 1
    },
    "mode": {
      "type": "string",
      "enum": [
        "supported-frame",
        "free-ground"
      ]
    },
    "driveReaction": {
      "type": "string",
      "enum": [
        "frame",
        "external-world"
      ]
    },
    "direction": {
      "type": "string",
      "enum": [
        "forward",
        "reverse",
        "both"
      ]
    },
    "durationSec": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "minimumInputTurns": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "background": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId",
    "mechanismId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_physics_status

【单独调用】读取指定或最新受载任务的模式、源版本、stale、进度与限定范围结果。includeReport=true保留接触/轨迹/能量账本和来源板件ID，省略材料轮廓与贴图。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    },
    "includeReport": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_mechanism_physics_cancel

【单独调用】终止指定或最新受载Worker，无需等待普通命令；取消不算通过、不改真实工程，已有完整结果仍保留。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
    },
    "jobId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```
