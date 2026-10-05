# KaPlugin Editor MCP 工具目录

共 126 个工具，由声明自动生成。长度 mm，旋转 XYZ 度，稳定 ID 为目标。

## kap_scene_query

AI 编辑优先入口：分页读取当前工程的紧凑零件索引、毫米坐标、真实包围盒、模块及连接/步骤引用，不返回贴图或完整工程。省略 projectId 使用活动工程。query 按名称/编号不区分大小写搜索；partIds、codes、moduleId 等过滤条件取交集。按编号精确查询遇到重号会返回候选 ID，请用 ID 消歧。只有 includeGeometry:true 才返回二维轮廓和孔洞。读取 revision 后以 expectedRevision 小步编辑，每层完成后观察。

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
    "offset": {
      "type": "integer",
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    },
    "includeGeometry": {
      "type": "boolean"
    }
  }
}
```

## kap_get_state

读取工程、选择、视图与播放状态。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {},
  "required": []
}
```

## kap_get_capabilities

读取由当前命令实现生成的领域工具目录。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {},
  "required": []
}
```

## kap_project_create

新建空白毫米工程并激活。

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

列出已打开工程。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {},
  "required": []
}
```

## kap_project_get

读取指定工程的完整数据。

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

更新工程名称、制造/物理参数或排版数据。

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

激活指定工程。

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

关闭指定工程；未保存状态由调用方提示。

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

载入现有完整工程数据，保留工程与实体ID；同ID工程需要明确replace。整包一次出现，不用于默认逐层建模；创建产品优先按层调用kap_edit_stage。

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

检查工程结构、轮廓、引用和连接。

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

创建矩形、圆形或任意多边形薄板；角度为XYZ欧拉度。stockId 指定物理生产板材，省略/null 使用默认板材；省略 thickness 时随所选板材厚度，materialId 仅控制外观。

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

列出工程中的part对象。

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

读取指定part对象。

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

删除指定part，检查或清理关联引用。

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

列出工程中的module对象。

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

读取指定module对象。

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

删除指定module，检查或清理关联引用。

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

列出工程中的joint对象。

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

读取指定joint对象。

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

删除指定joint，检查或清理关联引用。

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

列出工程中的material对象。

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

读取指定material对象。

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

删除指定material，检查或清理关联引用。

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

列出工程中的asset对象。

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

读取指定asset对象。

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

删除指定asset，检查或清理关联引用。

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

列出工程中的step对象。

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

读取指定step对象。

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

删除指定step，检查或清理关联引用。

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

列出工程中的camera对象。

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

读取指定camera对象。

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

删除指定camera，检查或清理关联引用。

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

更新零件属性；锁定零件仅允许单独解锁。修改 stockId 时自动同步所选生产板材厚度，除非同时明确 thickness；孔槽/连接不自动修改，生产前需重新检查。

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

列出工程生产板材、完整制造参数及已分配零件。第一项 id:null 表示工程默认板材；外观材质球与物理板材相互独立。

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

读取一款生产板材及已分配零件；stockId:null 读取工程默认板材。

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

创建独立生产板材，manufacturing 可部分指定，未指定项从工程默认板材复制，后续互不联动。name 与 manufacturing.materialName 同步；返回 id 可供阶段别名引用。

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

更新板材名称或部分制造参数；stockId:null 编辑默认板材。默认同步已绑定零件的实际厚度，syncThickness:false 保留现有厚度并由生产检查检查匹配。影响锁定零件时整体拒绝；不改变孔槽、接头或位置，厚度变化后需重检连接。旧排版失效。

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

给已有零件分配物理生产板材；stockId:null 使用默认板材。partIds 或 moduleId 二选一；moduleId 仅作用于当前模块成员，不影响未来加入的零件。默认同步实际厚度，syncThickness:false 保留厚度供预检；不改孔槽/接头/位置，有锁定成员整体失败，旧排版失效。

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

删除自定义板材；被零件引用时必须明确 replacementStockId（null 为默认板材），先原子重分配并默认同步实际厚度，再删除。不能删除默认板材，有锁定引用零件时失败；syncThickness:false 保留厚度供生产预检。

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

复制零件并生成新ID。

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

设置或增量修改位姿；增量旋转按world/local空间组合。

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

按包围盒缩放轮廓、孔洞和接头本地锚点，板厚单独指定。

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

替换外轮廓和可选孔洞。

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

插入轮廓顶点。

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

更新轮廓顶点。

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

删除轮廓顶点。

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

增加严格位于外轮廓内的孔。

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

替换孔洞轮廓。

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

删除孔洞。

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

对二维轮廓进行并集或差集；拒绝分离零件。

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

将矩形插舌与零件并为一片。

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

用矩形差集生成内部槽或边缘半槽。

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

创建module并生成稳定ID。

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

更新module属性。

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

创建joint并生成稳定ID。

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

更新joint属性。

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

创建material并生成稳定ID。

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

更新material属性。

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

创建step并生成稳定ID。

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

更新step属性。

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

创建camera并生成稳定ID。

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

更新camera属性。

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

## kap_module_assign

将零件分配到模块，null表示移出模块。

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

复制模块、其零件与内部接头。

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

整体移动或旋转模块所有零件。rotation 是世界 XYZ 增量角度；先绕 pivot 旋转再加 translation，pivot 默认实际世界几何包围盒中心。保留零件本地轮廓和接头锚点；有锁定成员时整体失败，外部连接需重新检查。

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

移动一端使连接锚点重合，可选择对齐装配方向。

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

检查连接锚点、方向以及可用的插舌截面。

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

给指定零件应用材质。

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

列出离线内置材质球。可按 category 分类和 search 关键词组合筛选；搜索“真实贴图 泥地”“实景 木板”可优先获取内置CC0实景PBR资源。search 匹配名称、ID、分类、用途说明、标签，空格分隔多个关键词且全部匹配，不区分大小写。返回稳定 id（用作 presetId）、用途/标签、毫米周期、粗糙度/金属度；实景资源还返回source来源许可及scan原始图尺寸/SHA，不含图片字节，不需要工程。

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

将内置材质基底应用于指定零件的物理正面、背面或双面（默认 both）；自动独立共享材质，保留图片图层和原始资源，重置所选面的基础贴图与 UV/滤镜及显式法线设置，恢复自动使用新基底法线。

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

读取零件物理正面或背面的完整法线设置（默认 front），包含默认值、共享材质 ID 和 normalAvailable（是否已配置可用法线来源）；不返回图片字节。auto 若基底没有内置法线则 normalAvailable:false。法线只改变表面光照，printEnabled:true 且来源可用才将固定方向光影烘焙进印刷图，纸板不会变成真实浮雕。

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

更新零件所选物理面的法线设置，自动独立共享材质、保留另一面。source:auto 复用内置扫描材质法线；normal 必须提供已导入的 assetId；height 可用灰度资产或 assetId:null 从基底亮度估算；off 关闭。auto/off 保留但不使用 assetId，仍保护资源引用；明确 assetId:null 可解除。strength 0–4；convention 区分 OpenGL/DirectX；heightMm 0.01–10 为虚拟高度。printEnabled 默认 false，仅开启后按 printStrength、lightAzimuth、lightElevation 烘焙固定光影；方位角 0 为页面上方、90 为右方、-45 为左上，仰角 5–90 度。不改变孔槽、几何和物理检测。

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

列出零件物理正面或背面的图片图层（默认 front），数组从底到顶；返回元数据，不返回图片字节。位置/尺寸为相对于该面中心的毫米，X 向右、Y 向上，旋转顺时针。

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

在零件指定物理面顶部添加不重复的图片图层；自动独立共享材质。默认位置 [0,0] mm、尺寸 [40,40] mm、contain、可见、不透明；每面最多 32 层，返回新图层 id，可用于阶段别名。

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

更新一个图片图层的内容、毫米位置/尺寸、顺时针角度、镜像、可见性或不透明度；保留其他图层，自动独立共享材质。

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

复制指定图片图层到其上方，生成新 ID；默认偏移 [3,-3] mm，offset 可覆盖。自动独立共享材质，返回新 id，可用于阶段别名。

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

删除指定图片图层，保留原始图片资源；自动独立共享材质。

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

按从底到顶的顺序重排图片图层；layerIds 必须包含此物理面全部图层 ID 且各一次。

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

创建本地内嵌PNG/JPEG/WebP图像资源。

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

以全部步骤ID重排顺序，不改变步骤ID。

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

设置当前工程的选择。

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

更新显示模式、操作柄与视图设置。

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

更新装配播放状态；time单位为秒。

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

测量零件尺寸、净面积、体积或两世界坐标点距离。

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

读取可撤销和重做记录。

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

撤销最近完整事务，revision继续递增。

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

重做最近撤销事务，revision继续递增。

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

以单事务执行多条领域命令；任意失败完整回滚、成功后一次刷新。as 为本条新建对象设置别名，后续参数可使用 {"$ref":"别名"} 或 {"$ref":"别名.id"}。制作产品请按模块分次调用 kap_edit_stage，避免整个产品放入一次大批处理。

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
            "maxLength": 256
          },
          "args": {
            "type": "object",
            "description": "领域命令参数。引用前序新建对象时使用仅含 $ref 的对象，例如 moduleId:{\"$ref\":\"wallModule\"} 或 partId:{\"$ref\":\"wall.id\"}；只允许别名或别名.id，不支持任意路径、前向引用或代码执行。"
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

提交一个可见的建模阶段（如底座、墙体、屋顶），最多 50 条领域写操作。阶段内原子执行并形成一条撤销记录；成功返回后再创建下一层。必须传当前 expectedRevision；as / $ref 支持引用本阶段前序新建对象。返回精简 ID 映射与变化零件；不支持嵌套阶段、导入、生命周期、视图和文件操作。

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
            "maxLength": 256
          },
          "args": {
            "type": "object",
            "description": "领域命令参数。引用前序新建对象时使用仅含 $ref 的对象，例如 moduleId:{\"$ref\":\"wallModule\"} 或 partId:{\"$ref\":\"wall.id\"}；只允许别名或别名.id，不支持任意路径、前向引用或代码执行。"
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

## kap_settings_update

更新毫米工程设置。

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

## kap_diagnostics_read

读取本机持久诊断日志的最近记录及日志目录；无需工程。由原生服务处理，即使编辑器页面掉线也能读取。仅含脱敏操作/错误/运行指标；默认100条，最大300条。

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

将本机已轮转的诊断日志保存为ZIP，返回真实本地路径。只打包日志，不包含工程、贴图或WebView转储；默认不覆盖，明确overwrite:true才覆盖。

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

从明确本机 PNG/JPEG/WebP 路径一次添加多张独立图片图层，保留原材质基底与其他图层。side 为物理正反面；多图默认网格分布、保持比例。导入作为一个原子事务；单图20 MiB/6400万像素，本批128 MiB，每面最多32层。后续用 texture_layer_* 精确编辑。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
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

将用户正在看的编辑器镜头聚焦到指定零件、模块或整个当前工程，并等待实际绘制；不是另建预览图。目标工程须已激活。每层创建后用此工具检查取景。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

从明确本地 JSON/ZIP/KAPROJ 路径打开工程，保留稳定 ID。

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

保存当前工程为包含全部图像资源的 KAPROJ/ZIP 或 JSON；返回实际本机路径。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

从本地 SVG 导入闭合卡纸轮廓；SVG 坐标数值按 mm 解释，可指定缩放。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

导入本地 PNG/JPEG/WebP 为工程图像资源，供材质引用。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

将明确本地图片直接贴到指定纸片的正面或背面；自动隔离共享材质，不修改其他纸片。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

原子导入本地 PNG/JPEG/WebP 法线图（source:normal，默认）或灰度高度图（source:height）到纸片指定物理面，保留原彩色贴图并隔离共享材质。20 MiB/6400万像素；支持撤销。随后用 kap_part_normal_set 调强度、OpenGL/DirectX及可选印刷明暗；默认法线只影响3D外观，不改变刀线/板厚/物理，也不会直接印出蓝紫色法线图。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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
    },
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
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

明确请求将指定纸片的正面或背面裁切贴图预览返回给 AI，保留真实外轮廓和孔洞透明区。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

导出1:1原始轮廓草稿SVG，带编号和100mm尺；不是生产放行。正式制造请用经过完整预检的kap_export_sheet或kap_export_production。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

导出 UTF-8 CSV 零件清单，含模块、尺寸、厚度、材质。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

导出当前装配姿态为 GLB 三维模型。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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

实际渲染并保存 PNG/JPEG/WebP 图片，返回本机路径、尺寸、姿态与可见零件；默认 1600×1200 PNG、自动全景、完整装配、无编号。outputPath 指定保存文件，默认不覆盖。current 镜头/姿态仅可用于活动工程；partIds 与 moduleId 互斥。PNG/WebP 可透明，JPEG 须不透明。若要让 AI 直接看到图片，用 kap_preview_image。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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
    "pose": {
      "type": "string",
      "enum": [
        "assembled",
        "current"
      ],
      "description": "默认 assembled 完整装配；current 使用活动工程当前姿态。与 time、stepId 互斥。"
    },
    "time": {
      "type": "number",
      "minimum": 0,
      "description": "渲染指定秒数的装配动画帧，包括 0 秒初始帧。"
    },
    "stepId": {
      "type": "string",
      "description": "渲染指定装配步骤的开始姿态。与 time、pose 互斥。"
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
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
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

按固定时间逐帧渲染装配动画为 MP4，帧率不受实时预览卡顿影响。默认 1280×720、30 fps、12 Mbps、完整时间轴；宽高须为偶数，范围 0≤startTime<endTime≤总时长。AI 建议 background:true 立即返回 jobId，之后用 kap_export_video_status 查询，避免客户端长调用超时；同步默认 false。cameraId 省略自动全景，current为当前视口，其他为保存镜头ID。导出使用调用时工程快照，全应用同时仅一个视频任务；只有 completed/result 才表示保存成功。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "outputPath": {
      "type": "string"
    },
    "overwrite": {
      "type": "boolean"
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
      "type": "number",
      "minimum": 0
    },
    "endTime": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "cameraId": {
      "type": "string"
    },
    "background": {
      "type": "boolean"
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

## kap_export_video_cancel

取消指定工程正在进行的视频导出，立即返回被取消任务数；未运行时返回 0。仅终止导出，不修改工程或其他文件。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_video_status

查询视频导出作业的阶段、进度和耗时；完成后提供真实保存路径，失败提供原因。jobId省略时返回该工程最新任务；只保留最近20个已完成记录。可在导出期间立即查询，不等待普通写命令。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "jobId": {
      "type": "string"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_preview_image

实际渲染 PNG 并以 MCP ImageContent 返回给 AI，可直接检查外观/装配；不是文件路径或 JSON 中的图片。默认 1000×750、自动全景、完整装配。可选 current/保存镜头、指定零件或模块、时间/步骤、透明背景、编号；参数与 kap_export_image 一致。无落盘且不修改当前视角或播放状态。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
    },
    "cameraId": {
      "type": "string",
      "description": "auto（默认）自动全景，current 保留当前视口构图，或已保存镜头 ID。"
    },
    "pose": {
      "type": "string",
      "enum": [
        "assembled",
        "current"
      ],
      "description": "默认 assembled 完整装配；current 使用活动工程当前姿态。与 time、stepId 互斥。"
    },
    "time": {
      "type": "number",
      "minimum": 0,
      "description": "渲染指定秒数的装配动画帧，包括 0 秒初始帧。"
    },
    "stepId": {
      "type": "string",
      "description": "渲染指定装配步骤的开始姿态。与 time、pose 互斥。"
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
    "expectedRevision": {
      "type": "integer",
      "minimum": 0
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

## kap_export_tutorial

根据工程当前模块和步骤生成带编号、箭头的离线 HTML 或 A3 PDF 拼装教程。

```json
{
  "type": "object",
  "properties": {
    "projectId": {
      "type": "string"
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
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_load_example

载入独立示例工程：ruins为未通过当前完整预检的旧结构参考；validated-house为完整预检通过的六片胶接生产样件。默认ruins，现有工程保持可用。

```json
{
  "type": "object",
  "properties": {
    "preset": {
      "type": "string",
      "enum": [
        "ruins",
        "validated-house"
      ]
    }
  },
  "required": [],
  "additionalProperties": false
}
```

## kap_manufacturing_get

读取默认或指定stockId板材的工艺、板幅、刀缝、出血、双面配准及旁注编号设置。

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

## kap_manufacturing_set

设置制造参数。省略stockId保留旧默认设置方式；显式stockId（null为默认板）按板材更新，可用syncThickness控制绑定零件厚度同步（默认true）。不同板材参数相互独立。编号在留白处，模切刀缝必须0。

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
    },
    "syncThickness": {
      "type": "boolean"
    },
    "changes": {
      "type": "object",
      "properties": {
        "process": {
          "type": "string",
          "enum": [
            "die-cut",
            "laser"
          ]
        },
        "sheetWidth": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "sheetHeight": {
          "type": "number",
          "exclusiveMinimum": 0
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
          "type": "string",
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
          "type": "string"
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
      "required": [],
      "additionalProperties": false
    }
  },
  "required": [
    "projectId",
    "changes"
  ],
  "additionalProperties": false
}
```

## kap_layout_pack

按板材stockId分别自动拼板，不同板材（即使同厚度）绝不混板。每页使用该板材的板幅、出血、边距、补偿和编号空间；返回sheetStockIds映射，每件只出现一次。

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

## kap_layout_get

读取当前生产拼板坐标。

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

## kap_layout_set

编辑生产拼板；多板材必须提供与sheetCount等长的sheetStockIds（null代表默认板）。逐页检查板材匹配、边界、重复和实际补偿间距。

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
    "placements": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "partId": {
            "type": "string"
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
            "type": "integer",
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
        ],
        "additionalProperties": false
      }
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
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      }
    }
  },
  "required": [
    "projectId",
    "placements",
    "sheetCount"
  ],
  "additionalProperties": false
}
```

## kap_connector_create

在已正确定位的两片正交卡纸上原子生成插舌、承接槽和连接。A边缘需位于B朝向插舌的一侧板面。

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
    "partA": {
      "type": "string"
    },
    "partB": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "edgeCenter": {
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
    "edgeCenter",
    "width",
    "depth",
    "angle"
  ],
  "additionalProperties": false
}
```

## kap_production_preflight

完整生产门禁：实体穿模（含胶接组）、真实孔槽和全件连接、逐片装入路径、编号/步骤/印刷/刀线/拼板及重力稳定性；结构失败时不会用物理通过代替。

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

## kap_assembly_check

独立检查所有片件真实穿模、连接与孔槽、连通性和连续直线装配路径，无需先拼板；返回零件对、步骤及修复定位信息。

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

读取重力模拟时长、位移/掉落/转动阈值、地面和摩擦参数。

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

## kap_physics_settings_set

设置工程物理检查参数，单位mm、秒与度；生产前检查始终包含物理模拟。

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
    "changes": {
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
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  "required": [
    "projectId",
    "changes"
  ],
  "additionalProperties": false
}
```

## kap_physics_check

在隔离的真实刚体世界检查所有纸片（含隐藏/锁定项）掉落和全程最大位移；不改变工程姿态。真实孔槽靠接触摩擦，只有有效胶接记录按已涂胶并固化计算；glueAssumptions列明依赖胶水的片件，实物未涂胶时须纠正连接记录。contactQuality复核末态穿模和地面支承；PHYSICS_CONTACT_QUALITY_ERROR表示数值结果不可靠，位移仅供诊断，不能解释为实物松脱或放行生产。自动精度档位从原始姿态重算，并在adaptivePrecision中报告各档和相邻档一致性；不挑选较好结果。numerics返回实际积分步长。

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

导出完整生产ZIP。多板材按stock标识分文件夹，每组独立正反PDF、BOM、工艺和校准条；各sheets/NNN内有CUT.svg/CUT.dxf/CUT.ai（AI5兼容矢量）/CUT.cdr（CorelDRAW兼容CDRX，32位CMX/CCX交换格式，非现代原生CDR）和全尺寸print-front.tif/print-back.tif（RGB无损，与PDF同像素/DPI/背翻/出血）。CDR仅含实际CUT刀线，无文字或套准标记，保留真实板幅和刀缝补偿；完全离线，无需外部转换软件。顶层提供板材索引、完整工程与说明书；存在error拒绝导出。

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
    "includeTutorial": {
      "type": "boolean"
    }
  },
  "required": [
    "projectId"
  ],
  "additionalProperties": false
}
```

## kap_export_calibration

导出指定stockId（省略/null为默认板）的名义槽宽试插条SVG，以实测板材和机器校准配合。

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

按全局板号（从0开始）导出生产切割SVG、DXF、AI或CDR。真实毫米板幅，激光模式自动补偿刀缝；AI/CDR只含CUT刀线，无旁注编号和套准标记。CDR通过内置TS转换器输出RIFF/CDRX（32位CMX/CCX交换格式），供CorelDRAW兼容打开，不是现代原生CDR；format:cdr，outputPath以.cdr结尾。无需外部软件。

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
      "enum": [
        "svg",
        "dxf",
        "ai",
        "cdr"
      ]
    }
  },
  "required": [
    "projectId",
    "sheet"
  ],
  "additionalProperties": false
}
```
