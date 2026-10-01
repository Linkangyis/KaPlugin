import type {MaterialPreset} from './presets';
import type {MaterialType,Vec2} from '../core/types';

function material(category:string,id:string,label:string,pattern:MaterialPreset['pattern'],colors:MaterialPreset['colors'],tileSizeMm:Vec2,seed:number,description:string,tags:string[],finish:{type?:MaterialType;roughness?:number;metalness?:number}={}):MaterialPreset{
  return {id,label,category,pattern,colors,tileSizeMm,seed,description,tags:['二战','WWII','战场','做旧',...tags],type:finish.type||'image',color:colors[1],backColor:colors[1],edgeColor:colors[0],roughness:finish.roughness??.98,metalness:finish.metalness??0};
}
const ground=(...args:Parameters<typeof material> extends [string,...infer Rest]?Rest:never)=>material('战场地面',...args);
const floor=(...args:Parameters<typeof material> extends [string,...infer Rest]?Rest:never)=>material('废墟地坪',...args);
const surface=(...args:Parameters<typeof material> extends [string,...infer Rest]?Rest:never)=>material('战损表面',...args);

/** Stable IDs are stored in projects. Pattern colour is evaluated at the requested print resolution. */
export const BATTLEFIELD_MATERIAL_PRESETS:ReadonlyArray<MaterialPreset>=[
  ground('wet-trench-mud','战壕湿泥','soil',['#25251d','#65553e','#a2916b'],[120,100],401,'深色湿泥、浅积水与翻搅土块，适合战壕和雨后场景底板。',['泥地','湿泥','积水','战壕','底板'],{roughness:.76}),
  ground('dry-earth','龟裂干土','soil',['#514332','#97815a','#c2af80'],[100,100],409,'细碎龟裂和尘土颗粒，适合干旱战场及乡间道路。',['泥地','干土','裂纹','土路']),
  ground('churned-clay','翻搅黄泥','soil',['#4c3c2b','#937049','#c5a578'],[100,90],419,'大颗泥团、刨开的沟洼与黄褐土层，适合工事附近地面。',['泥地','黏土','泥团','工事']),
  ground('tank-track-mud','履带压痕泥地','tracks',['#302d23','#786249','#b29a71'],[160,180],431,'两条宽履带及横向履齿压痕；沿纹理方向铺设车辆经过的泥路。',['履带','坦克','泥路','车痕','道路'],{roughness:.88}),
  ground('wheel-rut-earth','车辙土路','tracks',['#403a2c','#8c7956','#bda77c'],[130,160],443,'两道细车轮沟痕与松散路肩，适合军用运输车辆道路。',['车辙','卡车','车轮','土路','道路']),
  ground('desert-sand','沙场黄沙','sand',['#89713f','#c2a265','#e5ce94'],[100,100],457,'细黄沙、稀疏砂砾与浅风纹，适合北非沙漠和沙场底板。',['沙场','沙漠','北非','黄沙','沙地']),
  ground('windblown-dunes','风积沙纹','sand',['#8f7246','#c9a86d','#efd8a3'],[150,120],463,'连续柔和沙波及风向纹理，适合开阔荒漠地形。',['沙场','沙漠','沙丘','风纹','沙地']),
  ground('beach-sand','海滩粗沙','sand',['#736a53','#b0a283','#dbcfb0'],[90,90],479,'灰米色粗砂、细卵石与暗湿斑，适合登陆滩头和沿岸工事。',['海滩','登陆','粗沙','滩头','沙地']),
  ground('shell-crater-earth','弹坑焦土','crater',['#2f2e26','#74664e','#ad9871'],[180,150],487,'不规则弹坑、翻起的坑缘与暗色坑心，适合炮击后的场景底板。',['弹坑','炮击','焦土','爆炸','底板']),
  ground('scorched-earth','烧焦灰烬地','soil',['#202321','#56554b','#918977'],[100,100],499,'灰黑炭化泥土、灰烬与零散浅色砂石，适合燃烧后的地面。',['焦土','火烧','灰烬','烧焦']),
  ground('muddy-snow','融雪泥地','soil',['#4b4639','#a09d8d','#e9e9de'],[130,120],503,'脏白残雪与裸露泥土交错，适合冬季战场和融雪道路。',['雪地','冬季','融雪','泥地','东线']),
  ground('grass-earth','枯草泥地','soil',['#434334','#7f8056','#b5ab77'],[120,100],521,'稀疏枯草、苔色土块与裸露泥斑，适合村庄边缘和野外场景。',['枯草','草地','泥地','乡村','野外']),

  floor('rubble-brick','红砖瓦砾','rubble',['#484138','#966c50','#c1ae88'],[100,90],541,'棱角红砖碎块混合砂灰，适合倒塌房屋周边和街道废墟。',['废墟','碎砖','瓦砾','残墙','地板'],{type:'brick'}),
  floor('rubble-concrete','混凝土碎砾','rubble',['#4a4c47','#939286','#c9c5b1'],[110,100],547,'不同大小的灰色混凝土碎块、裂面与粉尘，适合城市瓦砾堆。',['废墟','混凝土','碎石','瓦砾'],{type:'stone'}),
  floor('rubble-charred','焦黑瓦砾','rubble',['#232723','#625f50','#a59677'],[100,100],557,'烧黑碎块混合浅色落灰，适合轰炸和火灾后的建筑地面。',['废墟','烧焦','瓦砾','灰烬','地板']),
  floor('gravel-road','碎石土路','gravel',['#4d4c3e','#8f8870','#c3bca0'],[85,85],563,'细碎灰褐石子和紧实路基，适合乡村碎石路与院落。',['碎石','砂砾','土路','道路'],{type:'stone'}),
  floor('ballast-stone','铁路道砟','gravel',['#3c4442','#7b8581','#b8beb3'],[100,90],571,'较粗而锋利的灰色石砟，适合铁路、仓库和工业场景底板。',['铁路','道砟','碎石','工业'],{type:'stone'}),
  floor('ruined-cobbles','破旧石板街','cobbles',['#353e3a','#81867b','#b8b5a1'],[95,75],587,'不规则旧街石、深色接缝和局部缺损，适合欧洲小镇街道。',['石板','鹅卵石','街道','欧洲','道路','地板'],{type:'stone'}),
  floor('mossy-cobbles','苔痕旧街石','cobbles',['#364132','#777e5a','#b4b69b'],[95,75],593,'石缝积泥和斑驳苔痕，适合潮湿巷道、庭院及残破建筑入口。',['石板','苔藓','潮湿','街道','地板'],{type:'stone'}),
  floor('cracked-asphalt','龟裂沥青','damaged-paving',['#252b2a','#565b56','#95968b'],[130,110],607,'暗色沥青、细颗粒和分叉裂缝，适合受损公路及军用机场周边。',['沥青','公路','裂缝','道路']),
  floor('broken-concrete','破裂水泥地坪','damaged-paving',['#494c43','#96998a','#c7cabb'],[140,120],613,'水泥板缝、断裂边缘和磨损粉尘，适合厂房、地堡和仓库地板。',['混凝土','水泥','厂房','地堡','地板'],{type:'stone'}),
  floor('damaged-checker-tile','脏旧黑白地砖','damaged-paving',['#343933','#969b8e','#dddccc'],[72,72],617,'旧黑白方砖、崩边裂纹与积灰，适合被毁住宅和室内地板。',['黑白','棋盘','瓷砖','地板','室内'],{type:'tile',roughness:.82}),
  floor('broken-terracotta','破损红陶地砖','damaged-paving',['#4e4032','#a17453','#c8ab7b'],[90,90],631,'红陶砖铺地、磨掉的砖角和泥灰接缝，适合旧宅院落及室内地板。',['红陶','地砖','地板','院落'],{type:'tile'}),
  floor('debris-plaster','石膏碎灰地','rubble',['#676456','#bab5a0','#e1dbc7'],[90,90],641,'浅色墙灰、石膏碎片和粉末，适合残墙脚、楼板和建筑内部废墟。',['石膏','灰泥','碎灰','废墟','地板'],{type:'plaster'}),

  surface('dirty-floorboards','脏旧木地板','weathered-boards',['#38372d','#80705a','#b5a184'],[120,65],653,'不齐旧木板、钉孔、木纹和黑色积垢，适合欧洲旧屋楼板。',['旧地板','木地板','地板','木板','室内'],{type:'wood'}),
  surface('charred-floorboards','烧焦断木板','weathered-boards',['#202421','#554f40','#94806a'],[120,65],659,'炭化木纹、深裂纹和剥落焦皮，适合烧毁房屋的楼板与屋架。',['旧地板','木地板','地板','木板','烧焦','断木'],{type:'wood'}),
  surface('damp-cellar-boards','潮湿地下室木板','weathered-boards',['#303b32','#69735b','#a6a68a'],[115,65],673,'潮湿木板、暗水渍和霉绿色边缝，适合地下室或破旧码头。',['旧地板','木地板','地板','木板','潮湿','霉斑'],{type:'wood',roughness:.88}),
  surface('chipped-white-boards','剥漆旧木板','weathered-boards',['#575548','#b2b1a0','#e1dfce'],[120,65],677,'破碎的白漆层露出旧木纹，适合废墟门板、百叶窗和楼板。',['旧地板','木地板','地板','木板','白漆','剥落'],{type:'wood'}),
  surface('burned-plaster','烟熏剥落墙皮','damaged-plaster',['#363a32','#979282','#d4cdb9'],[120,130],691,'烟熏污斑、起皮边缘和浅灰底层，适合受损室内墙面。',['烟熏','墙皮','灰泥','墙面','火烧'],{type:'plaster'}),
  surface('exposed-brick-plaster','脱灰露砖墙','damaged-plaster',['#49443a','#b5a487','#ddd4be'],[120,110],701,'大片脱落的灰泥露出红砖与砂浆，适合欧洲城镇断墙。',['墙皮','露砖','砖墙','灰泥','残墙'],{type:'plaster'}),
  surface('damp-bunker-concrete','地堡渗水水泥','damaged-plaster',['#354237','#858b73','#bdbca8'],[110,140],709,'灰绿混凝土、竖向渗水和霉斑，适合地堡与地下工事内壁。',['地堡','水泥','混凝土','水渍','墙面'],{type:'stone'}),
  surface('chipped-olive-steel','军绿掉漆铁板','worn-steel',['#343b2e','#777b4c','#b0a978'],[100,85],719,'军绿漆层、边缘掉漆与红褐锈斑，适合军用箱体和金属门板。',['军绿','掉漆','金属','铁板','锈蚀'],{roughness:.86,metalness:.22}),
  surface('rusted-corrugated-steel','锈蚀波纹铁皮','worn-steel',['#363b35','#916c48','#bd9561'],[85,100],727,'纵向波纹、锈斑和裸露暗铁，适合仓棚、工事屋顶及工业废墟。',['波纹','铁皮','金属','屋顶','锈蚀'],{roughness:.94,metalness:.18}),
  surface('dirty-sandbags','积灰卡其沙袋','sandbags',['#4d4b35','#9c9062','#c6b689'],[100,70],739,'错缝码放的卡其沙袋、袋口缝线和积灰，适合防御工事外观。',['沙袋','麻袋','战壕','掩体','工事']),
  surface('oil-stained-steel','油污磨损铁板','worn-steel',['#232f2c','#647068','#9ca397'],[100,100],743,'暗色油渍、细划痕与磨亮金属，适合维修厂和工业场景。',['油污','铁板','金属','厂房','地板'],{roughness:.59,metalness:.35}),
  surface('wet-sandbags','泥水浸旧沙袋','sandbags',['#37392b','#6e6a49','#a49a73'],[100,70],757,'泥水浸黑的沙袋、粗布纹理和潮湿污斑，适合雨后战壕。',['沙袋','麻袋','湿泥','潮湿','工事'],{roughness:.92})
];
