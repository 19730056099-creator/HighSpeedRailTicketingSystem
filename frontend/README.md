# 高铁购票系统 · 前端

Vue 3 + Vite + vue-router（hash 路由）。**已接真实后端**（INT-01，2026-12-08 学员确认）：
统一请求层 `src/api/index.js` 默认走真实后端 `http://localhost:8080/api`（契约见 `backend/API_Spec.md`），
页面代码不感知数据来源；**当后端不可用（网络失败/超时）或后端数据库未正常运行（HTTP 5xx）时，
请求层会自动降级到 `src/api/mock.js` 的本地 Mock 演示数据**（localStorage，`store.mockMode=true`），
页面顶部显示黄色提示条并提供“重试连接后端”按钮；业务错误（4xx：座位冲突/权限/状态不允许等）
不会降级，仍按原错误码返回页面。降级一旦触发即锁定 mock 模式；**若当前会话是 mock 假凭证
（`token='mock-local'`），刷新后继续直接走 mock、不会把假凭证发给真实后端**（修复 BUG-23：
后端活着但数据库断开时刷新页面被 401 清会话登出）。点击提示条“重试连接后端”会先探测
`/api/health`：仍不可用则保持 mock 会话；真实后端已恢复则清掉 mock 假凭证并刷新，重新走真实链路
（mock 会话需重新用真实账号登录，真实 JWT 会话则保留）。

依据：`design/PRD.md`、`design/design-spec.md`、`design/ui-flow.md`、`design/ui-prototype.html`（UI 验收已通过）。
给后端的接口需求见工作区根目录 `frontend-api-needs.md`。

## 运行

```bash
# 1. 先启动后端（见 backend/RUNBOOK.md §2/§3，必须导出 .env）
cd backend && set -a && . ./.env && set +a && ./mvnw spring-boot:run

# 2. 再启动前端
cd frontend
npm install        # 已装好可跳过
npm run dev        # http://localhost:5173（后端 CORS 已放行该来源）
npm run build      # 产出 dist/
npm run preview    # 预览 build 产物（非 5173 端口需加进后端 .env 的 CORS_ORIGINS）
```

演示账号：乘客 `passenger / 123456`，管理员 `admin / 123456`；也可注册新账号（乘客角色）。
登录返回 JWT（24 小时），存 localStorage 会话；401 自动跳登录页并带回原地址。

## 自检

```bash
npm run check:rules   # 纯业务规则：区间冲突/首尾相接/退票释放（含已改签）/区间票价/退票分档
npm run check:smoke   # 演示层（mock）全流程回归：登录→查票→冲突→下单→支付→退票→候补兑现→超时→改签→管理端
                      # 含 BUG-01/02/03/06/08/10 与 Q1（开车后不可退票）回归用例
                      # 时间无关：退票/候补用例用“明天”的车，任何时刻跑都成立（2026-12-08 修复）
node scripts/fallback-check.mjs   # 作业 1-2：模拟后端不可用，验证请求层自动降级 mock 并能跑通全流程
node scripts/integration-check.mjs # 可选：真实后端全链路联调（需先启动后端；Node 用 VITE_API_BASE 指定地址）
```

注意：`check:rules` / `check:smoke` / `fallback-check` 跑的是 mock 参考实现（Node + localStorage 垫片），验证业务规则与降级链路；
**真实后端链路由测试岗的接口/并发脚本取证**（test-scripts/）。

## 目录

```
src/
  api/index.js      统一请求层（真实后端 fetch + token + 错误码转 ApiError）
  api/mock.js       本地 Mock 演示层：后端/数据库不可用时自动降级使用；check:smoke / fallback-check 回归用
  rules.js          纯业务规则（无浏览器依赖，可单测）
  utils.js          金额/日期/脱敏等格式化（design-spec §10 文案规范）
  store.js          全局状态：登录会话、Toast、跨页横幅、sweepTick 刷新信号
  router.js         hash 路由 + 登录/角色守卫（越权 → 403）
  composables.js    列表加载四态（骨架屏超 300ms 才出现）
  components/       顶栏/弹窗/抽屉/座位图/占用表/退票弹窗/状态胶囊等复用组件
  views/            14 个界面（乘客 9 + 管理 5 + 403，另含抽屉/弹窗）
  styles/base.css   设计规范 CSS 变量与组件样式（颜色字号间距照规范取值）
scripts/            规则自检与冒烟测试
```

## 数据与刷新机制

- 数据来自后端 MySQL 种子（G1/G9/D3 运营中、G2 已停运；G1 的 3车05A 被张*/李*/王* 三段买走，05C 已退票释放）。重置演示数据见 `backend/RUNBOOK.md §5`。
- 超时取消/候补作废/兑现由**后端 30 秒定时巡检**完成；前端每 5 秒 bump `store.sweepTick`，订单/候补列表 watch 重取、选座页刷新座位图（BUG-06 机制）。
- 支付倒计时归零即调取消接口立即释放区间（design-spec §8.5「归零即执行」），后端巡检兜底。
- 抢座冲突**真实触发**：开两个浏览器窗口选同一座位先后提交，后提交的收到红色冲突横幅（后端事务 + 行锁点名座位/区间/订单号）。
- 演示开关（原型控制台）已按原计划接后端后整体退役；列表四态由真实加载/空/错误条件呈现。

## 已补齐的原型简化（ui-flow §11.3）

- 改签重新进入选座页选座，确认后释放原区间（占用表灰线标「已改签」）、占用新区间、差价多退少补。
- 候补兑现由退票/取消/超时释放区间时后端自动触发（按登记顺序），不再靠按钮。
- 订单列表"加载更多"分页；路由守卫 + 403；登录态持久化，刷新不丢。
- 新增/编辑车次真实写库：新增走 POST（重名 → BAD_TRAIN 拒绝，绝不静默覆盖），编辑走 PUT。
- **Q1 拍板（2026-12-08）：开车后不可退票**——已发车订单界面无退票入口（显示"已发车，不可退票"），后端报价/退票均 409 拒绝。

## 边界（留给后端/测试）

- 并发不超卖（A2/A3）由后端事务 + 行锁保证，前端只做防连点与冲突反馈；证据以测试岗并发脚本为准。
- 查询性能（A4）、单元测试（A5）以后端实现为准；本仓库 `scripts/` 两个自检只覆盖前端演示层规则。
- 密码加盐哈希（BCrypt）、身份证脱敏、操作日志均由后端实现（A8）。
