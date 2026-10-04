# 单工程多板材与分类生产

同一工程可同时使用不同名称、厚度、板幅和工艺的板材，例如2 mm灰板纸墙与3 mm木底座。生产板材独立于外观材质球；两片可以使用同一印刷图案，但分属不同实体板材。

## 设置与分配

1. 打开 **生产 → 板材管理**。旧工程原有制造参数就是“默认板材”，无需迁移。
2. 新增板材或复制当前板材参数，分别设置名称、实测厚度、板幅、模切/激光、刀缝、出血、DPI、编号和背面翻纸方式。新增时复制参数，后续各自独立。
3. 应用到所选零件或某模块当前的全部成员。零件属性页也能选择生产板材。模块分配只影响现有成员，之后加入的零件仍应明确选材。
4. 分配板材或修改板厚默认同步零件真实厚度，并使旧排版失效。位置、插舌和槽孔不自动改动，请重新检查连接，再自动拼板。锁定零件受保护；引用中的板材只有明确指定替换板材才能删除。

不同板材ID绝不会放到同一张生产板上，即使它们厚度相同。预检逐片、逐页使用对应板材的厚度、刀缝、尺寸、出血、间距、DPI和桥宽；板材不匹配或厚度不符时阻止生产导出。

## 生产包目录

多板材或使用自定义板材时，每种实际用到的板材均有独立文件夹，根目录不另生成混合板材的两份总PDF：

```text
stock-index.json / stock-index.csv  ← 板材标识、名称、厚度、工艺、用量和目录
stock-BOM.csv                      ← 板材采购用量
BOM.csv                            ← 全部零件（区分实体板材和外观材质）
stocks/
  default/                         ← 默认板材
    print-front.pdf
    print-back.pdf
    BOM.csv
    manufacturing.json
    calibration.svg
    sheets/NNN/
      CUT.ai / CUT.svg / CUT.dxf
      print-front.tif / print-back.tif
      print-front-preview.png
      print-back-preview.png
  stock-<板材ID>/                   ← 另一种板材，具有同样的一套独立文件
    ...
project.kaproj / project.json
tutorial/assembly.pdf
production-checks.json / physics-report.json / manifest.json
```

`NNN` 为工程全局板号。每个板材文件夹中的正反PDF按同一顺序编号；索引和 `manifest.sheets` 的 `localPage` 把组内PDF页码对应到全局板号。SVG、校准条本身也注明所属板材ID、名称、厚度及工艺，方便文件被单独取出后辨认。每种板材独立使用自己的尺寸、DPI和背面翻转轴。

工厂应先看 `stock-index.csv`，确认每个文件夹对应的实际板材，再按组印刷、切割与校准。不能混用校准条。特殊或过长的导入ID会转换为安全文件夹标识，原ID和映射仍在索引中；不同板材不会因文件名冲突被合并。

只有默认板材的旧工程仍保留根目录 `print-front.pdf`、`print-back.pdf` 和原刀线目录，以兼容已有流程，同时会附上板材索引。

## MCP

新增6个工具：`kap_stock_list`、`kap_stock_get`、`kap_stock_create`、`kap_stock_update`、`kap_stock_assign`、`kap_stock_delete`。默认板材用 `stockId:null`；自定义板材使用创建返回的稳定ID。

```json
{"name":"kap_stock_create","arguments":{"projectId":"工程ID","name":"3mm 桦木胶合板","manufacturing":{"materialThickness":3,"process":"laser","kerf":0.2,"sheetWidth":420,"sheetHeight":297,"printDpi":100}}}
{"name":"kap_stock_assign","arguments":{"projectId":"工程ID","stockId":"返回的板材ID","moduleId":"底座模块ID","expectedRevision":12}}
{"name":"kap_layout_pack","arguments":{"projectId":"工程ID"}}
```

上面仅是接口示例，厚度、刀缝和印刷参数以实际材料及工厂要求为准。`syncThickness:false` 可明确保留原几何厚度，但不匹配时预检仍会报错。`kap_manufacturing_get/set` 也支持指定stockId；手动 `kap_layout_set` 对多板材须提供与sheetCount等长的 `sheetStockIds`。

板材变更支持版本校验、锁定、原子批处理、阶段别名、撤销重做和工程保存重开。改变厚度不会自动修正接头，检查通过仍不能替代每种板材的实际首板试插。

## 实际验证

已用2 mm A4模切纸墙与3 mm A3激光木底座建立真实胶接结构，完成连接、穿模、装入路径与重力预检。两组分别输出150/100 DPI、X/Y背翻；检验四份独立PDF的实际纸张尺寸和图像像素、正红背蓝印刷、分组BOM、刀线、校准条及全部板材ID映射。另覆盖同厚不同材不混板、非法手工混板拒绝、厚度不符、锁定、删除替换及保存重开。


交付示例：[可编辑工程](../examples/multi-stock-demo.kaproj)、[实际分类生产包](../examples/multi-stock-production.zip)、[界面预览](../examples/multi-stock-preview.png)。

新增每板AI与TIFF的详细规格及CDR状态见[生产文件说明](production-art-files.md)。
