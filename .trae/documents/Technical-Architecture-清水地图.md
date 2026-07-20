# 清水地图 - 技术架构文档

## 1. 架构设计

```mermaid
flowchart TB
    subgraph "浏览器端"
        A["index.html + main.js + style.css"]
        B["高德 JSAPI 2.0 Loader"]
        C["地图实例 / 图层管理"]
        D["定位服务 GPS + IP 兜底"]
        E["路线规划服务"]
        F["导航指引引擎"]
        G["UI 控件层"]
        H["localStorage 缓存"]
        I["域名白名单校验"]
    end
    subgraph "高德云服务"
        J["JSAPI 地图与插件"]
        K["Web 服务 API"]
    end
    A --> B
    B --> C
    A --> D
    A --> E
    A --> F
    A --> G
    A --> H
    A --> I
    D --> K
    E --> J
    E --> K
    C --> J
    F --> C
    F --> G
```

## 2. 技术选型

- **前端框架**：无第三方框架，原生 HTML5 + CSS3 + ES2020 JavaScript。
- **地图 SDK**：高德 JSAPI 2.0（通过官方 Loader 以 script 方式加载）。
- **定位能力**：
  - 主：`navigator.geolocation.watchPosition` 高频持续获取 GPS 坐标。
  - 备：高德 Web 服务 IP 定位 API（key: `596d806711a164a21af67d5aa35bec2a`）。
- **路线规划**：高德 JSAPI 2.0 官方插件 `AMap.Driving`、`AMap.Walking`、`AMap.Transfer`。
- **缓存**：`localStorage` 持久化地图瓦片与 3D 模型资源索引（按 URL hash）。
- **构建工具**：无需构建工具，单 HTML 文件直接部署；如需要本地预览，可使用任意静态服务器。

## 3. 安全策略

- **域名白名单**：页面加载时读取 `location.hostname`，与允许域名列表比对，不在列表内则阻止高德 API 加载并提示。
- **a 标签拦截**：全局监听 `document` 级 `click` 事件，命中 `<a>` 时调用 `preventDefault()`。
- **API Key 保护**：JS 地图 Key 与安全密钥按高德官方要求通过 Loader 配置注入；服务端可通过 Referer 限制进一步加强。
- **数据隐私**：不上报位置、不埋点、无广告脚本，所有数据仅存本地。

## 4. 核心模块设计

### 4.1 地图初始化模块

- 使用 `AMapLoader.load({ key, securityConfig, plugins, Loca })` 加载 JSAPI。
- 配置 `mapStyle: 'amap://styles/dark'` 固定夜间模式。
- 开启 `buildingAnimation`、`viewMode: '3D'`、`pitch: 45`。
- 禁用默认 MapType、Scale 等官方控件，所有控件由自定义 UI 层实现。

### 4.2 定位服务模块

- `startHighAccuracyLocation()`：调用 `watchPosition`，启用 `enableHighAccuracy: true`、`maximumAge: 0`、`timeout: 5000`。
- 监听 `error`：当错误码为 `PERMISSION_DENIED` / `POSITION_UNAVAILABLE` / `TIMEOUT` 持续超过阈值，自动切换至 IP 定位。
- `fetchIpLocation()`：通过服务端代理或符合 CORS 的高德 Web 服务 IP 定位接口获取大致坐标。
- 位置更新后触发 `onLocationUpdate(position)` 事件，供导航引擎消费。

### 4.3 路线规划模块

- 根据当前模式（drive/walk/bus）初始化对应插件实例。
- 每次算路前调用 `clearRouteLayers()`：移除旧路线 Polyline、起点/终点/途经 Marker、路口箭头 Marker。
- 成功回调中解析 `routes[0]`，提取步骤数组、距离、时间、红绿灯数量、路径坐标串。
- 使用 `AMap.Polyline` 绘制亮绿色高亮路线（`strokeColor: '#00e676'`，`strokeWeight: 10`，`lineJoin: 'round'`）。
- 其余道路由地图夜间样式统一灰度淡化，无需额外绘制。

### 4.4 导航引擎模块

- **镜头跟随**：`map.setRotation(heading)` 使车头朝上；`map.setCenter(position, true)` 平滑移动；`map.setPitch(45)` 禁止正俯视。
- **偏离检测**：计算当前位置到规划路线 polyline 的最短距离，超过阈值（默认 50 米）且持续 2 秒触发重算。
- **路口提醒**：根据剩余距离动态选择提示文本（如 200 米、100 米、50 米、即将到达），并更新顶部面板。
- **进度计算**：当前已行驶距离 / 总距离，映射到右侧进度条蓝色圆点位置。

### 4.5 UI 控件层

- 顶部面板、左侧控件、右侧进度条、底部面板、路线步骤弹窗均为绝对定位 DOM。
- 使用 CSS 变量统一颜色与间距。
- 按钮点击触发对应模块方法：刷新按钮重置定位与路线；搜索按钮弹出目的地输入框；底部按钮弹出完整步骤列表。

### 4.6 缓存模块

- 监听高德瓦片与模型请求，通过 `localStorage` 存储 URL → Blob/DataURL 映射。
- 提供 `tileCache.get(url)` / `tileCache.set(url, data)` 接口。
- 预留离线瓦片加载接口 `offlineTileLoader.enable()`，当前不启用。

## 5. 接口定义

### 5.1 高德 JSAPI 插件

| 插件 | 用途 |
|------|------|
| `AMap.Map` | 地图核心实例 |
| `AMap.Driving` | 驾车路线规划 |
| `AMap.Walking` | 步行路线规划 |
| `AMap.Transfer` | 公交路线规划 |
| `AMap.Polyline` | 规划路线高亮绘制 |
| `AMap.Marker` | 起点、终点、当前位置、路口箭头 |
| `AMap.Geolocation` | 高德原生定位插件（备用） |

### 5.2 内部模块接口

```javascript
// 定位服务
interface LocationService {
  start(options: { onUpdate, onError }): number; // 返回 watchId
  stop(watchId: number): void;
  fallbackToIp(): Promise<{ lat, lng, accuracy }>;
}

// 路线规划
interface RoutePlanner {
  plan(mode: 'drive'|'walk'|'bus', from, to): Promise<RouteResult>;
  clear(): void;
  render(route: RouteResult): void;
}

// 导航引擎
interface NavigationEngine {
  start(route: RouteResult): void;
  stop(): void;
  onLocationUpdate(position): void;
  isDeviated(): boolean;
  getCurrentStep(): Step;
  getProgress(): number; // 0-1
}

// UI 控制器
interface UIController {
  updateTopPanel(step, distance): void;
  updateBottomPanel(time, distance, eta, lights): void;
  updateSpeed(speed): void;
  updateProgress(ratio): void;
  updateCompass(heading): void;
  showSteps(steps): void;
}
```

## 6. 数据模型

### 6.1 路线结果 RouteResult

```javascript
{
  mode: 'drive' | 'walk' | 'bus',
  distance: number,        // 总距离（米）
  duration: number,        // 总时间（秒）
  trafficLights: number,   // 红绿灯数量
  polyline: [LngLat],      // 路径坐标数组
  steps: [{
    instruction: string,   // 行驶指令文本
    road: string,          // 道路名
    distance: number,      // 步骤距离
    action: string,        // 转弯动作（turn-left、turn-right、straight 等）
    coordinate: LngLat,    // 步骤起点
    arrowIcon?: string     // 箭头 SVG 类型
  }]
}
```

### 6.2 定位数据 Location

```javascript
{
  lat: number,
  lng: number,
  accuracy: number,
  heading: number | null,
  speed: number | null,
  timestamp: number,
  source: 'gps' | 'ip'
}
```

## 7. 部署与运行

- 单 HTML 文件可直接部署到任意静态服务器。
- 本地开发可使用 `python -m http.server` 或 `npx serve`。
- 因高德 Key 已绑定域名白名单，本地预览可能需配置 host 为允许域名，或在本地测试时放宽校验（仅限开发模式）。

## 8. 预留扩展接口

- `MapCameraFollow.toggle(boolean)`：开启/关闭镜头跟随。
- `OfflineTileLoader.enable()` / `disable()`：离线瓦片加载。
- `SpeedCameraLayer.add(cameras)` / `clear()`：测速、电子眼图层。
- `CustomRouteLayer.add(lines)`：自定义线路图层（如地铁线），独立 `zIndex` 避免与导航路线冲突。
