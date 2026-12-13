# AI Chat Studio：实践《实践论》的高级前端项目

一个可本地运行的 React + TypeScript + Node.js AI 对话工程练习。后端默认使用模拟模型输出，方便先研究流式协议、断线恢复和消息持久化；真实模型 API 可在后续替换。

## 1. 环境要求

- Node.js 20+
- npm 10+

## 2. 启动

```bash
npm install
npm run dev
```

打开 http://localhost:5173

- 前端：Vite + React + TypeScript
- 后端：Express，默认端口 3001
- 数据：`server/data.json`，服务端本地 JSON 文件持久化

## 3. 项目目录

```text
ai-chat-studio/
├── client/
│   ├── index.html
│   ├── vite.config.ts
│   ├── tsconfig.json
│   └── src/
│       ├── App.tsx
│       ├── api.ts
│       ├── main.tsx
│       ├── styles.css
│       └── types.ts
├── server/
│   ├── index.js
│   └── store.js
└── package.json
```

## 4. 端到端请求流程

1. 用户提交消息，前端 `POST /api/chat`。
2. 后端校验对话，保存 user message 和 assistant message。
3. 后端创建 stream 状态，并启动生成任务。
4. 前端收到 assistant message ID，打开 `EventSource`。
5. 后端将生成的文本切成 delta 事件，每个事件有递增 `sequence`。
6. 前端只处理 `cursor + 1`；小于等于 cursor 的事件视为重复并丢弃。
7. SSE 断开时，前端指数退避重连：`GET /events?after=<lastSequence>`。
8. 后端回放序号大于 after 的事件，再订阅实时事件。
9. 收到 done/error 后关闭连接并更新 UI。

## 5. 关键协议

```ts
interface StreamEvent {
  messageId: string;
  sequence: number;
  type: "delta" | "done" | "error";
  content?: string;
  error?: string;
  status?: "done" | "cancelled" | "error";
}
```

- `messageId`：标识一轮 assistant 回复。
- `sequence`：标识该回复中的事件顺序。
- `after`：客户端最后已应用的事件序号。
- `delta`：文本片段。
- `done`：正常结束或取消结束。
- `error`：生成失败。

## 6. 实践步骤（按《实践论》）

### 第一步：实践——运行最小系统

先正常发送消息，观察逐块输出；刷新页面，观察历史恢复。

### 第二步：调查——制造故障

- 在生成过程中刷新浏览器。
- 在 DevTools Network 中切换 Offline，再切回 Online。
- 在 `server/index.js` 中临时加入重复事件，观察前端去重。
- 手动将某个事件 sequence 改成跳号，观察客户端触发重连。
- 点击停止，检查状态是否变为 cancelled。

### 第三步：认识——分析问题

问自己：

- 为什么只重新发起模型请求会导致回答重复？
- 为什么事件需要序号，而不只是文本？
- 为什么必须持久化事件，而不是只保存在内存？
- SSE 的 `Last-Event-ID` 能否替代业务层的 `after`？什么时候需要自己管理？
- 如果服务端在写入事件后、推送前崩溃，会发生什么？

### 第四步：再实践——改进系统

1. 将 JSON 文件存储替换为 SQLite/PostgreSQL。
2. 将模拟生成器替换为真实 LLM provider。
3. 增加服务端鉴权和 conversation ownership 校验。
4. 增加消息级幂等键，防止重复 POST 创建两轮回答。
5. 增加过期事件策略和最大重连窗口。
6. 增加单元测试、集成测试和端到端测试。

## 7. 重要的工程边界

这个项目是学习用的最小实现，不是生产级服务：

- JSON 文件适合单进程开发，不适合多实例并发写入。
- 当前生成任务保存在进程内；服务器重启后不会自动恢复未完成生成。
- 当前示例没有鉴权、限流、用户隔离和配额。
- SSE 代理层需要关闭缓冲，生产环境应验证 Nginx/CDN 的超时与 buffering 设置。
- 浏览器 `EventSource` 只支持 GET；所以先 POST 创建消息，再 GET 订阅事件。
- 生产级断线续传通常需要数据库事务、持久化事件、任务队列和明确的过期/重试策略。

## 8. 运行构建

```bash
npm run build
```

构建前端产物到 `dist/`。生产部署时需配置后端服务和静态文件服务器。
