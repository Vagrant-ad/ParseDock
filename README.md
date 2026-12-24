# ParseDock

**多源异构文档解析智能体与桌面复核工作台**

ParseDock 将 PDF、Office 文档、表格、演示文稿、图片及纯文本/Markdown/HTML 等多源异构文件统一解析为版本化的标准中间表示（**IR 1.0**），完整保留**来源定位锚点**、**外置结构化资产**与**质量自评疑点**，并通过桌面双栏工作台与标准化 HTTP API 支撑原文对照、人工复核、运行追溯、回放恢复及下游智能体交接。

---

## 核心功能

- **多源异构格式解析**：支持数字/扫描/混合 PDF、常见位图图片、现代及旧版 Office 文档、电子表格与标记文本；内置扫描页 0°/90°/180°/270° 四向自动纠偏、中英文断行清理与数学符号规范化。
- **统一 IR 1.0 与来源可追溯**：所有解析结果统一输出为 `heading`、`paragraph`、`list`、`code`、`image`、`table`、`formula` 七类内容块，按 `read_order` 与标题树组织，每块绑定精确来源锚点（`PAGE` 归一化框、`GRID` 工作表 A1 区间、`NODE` DOM 路径或行区间）。
- **资产外置与引用校验**：图片、表格（CSV）与公式（LaTeX/PNG）独立落盘并以 `[[asset:N]]` 占位符关联正文，发布前严格校验结构、路径与引用完整性，杜绝断链和孤儿资产。
- **受控智能体工作流**：基于 LangGraph 固化「探测 → 路由 → 分批解析 → 组装 → 硬校验 → 质量自评 → 有限自动重试 → 择优交付」链路；默认纯确定性执行不调用大模型，仅在异常冲突且策略授权时才按 `OFF / LOCAL / EXTERNAL` 策略调用受限模型做脱敏决策。
- **桌面原文对照工作台**：左右双栏独立滚动，支持原文全量连续预览与定位高亮、按类型与疑点筛选内容块、资产内联预览与大图查看、历史版本切换、任务实时进度与取消，以及完整 ZIP（含 SHA-256 清单）与单项导出。
- **运行追溯与版本治理**：记录每一步执行摘要与输入快照，支持单步只读回放对比及基于历史版本或步骤快照创建新版本（保留历史不可变）。
- **标准化集成与回归评测**：对外暴露统一 `/v1` HTTP 接口、服务清单（`/v1/manifest`）与表格/图表专项交接接口；内置面向管理员的权限治理、运行策略配置与回归评测框架。

### 支持格式与定位方式

| 格式类别 | 支持扩展名 | 默认路线 | 锚点类型 | 说明 |
| --- | --- | --- | --- | --- |
| PDF | `.pdf` | `AUTO`（按页分流 `TEXT` / `OCR`） | `PAGE` | 数字页直抽文本与版面，扫描/图像页走本地 OCR 与自动纠偏 |
| 图片 | `.png`, `.jpg`, `.jpeg`, `.bmp`, `.tif`, `.tiff`, `.webp` | `OCR` | `PAGE` | 支持图像质量检测、方向纠偏与版面/表格识别 |
| Word | `.docx`, `.doc` | `NATIVE` | `NODE` | 保留标题层级、段落、表格与内嵌图片；`.doc` 需可选转换依赖 |
| PowerPoint | `.pptx`, `.ppt` | `NATIVE` | `PAGE` | 提取文本、表格、图片、矢量示意图与公式；`.ppt` 需可选转换依赖 |
| 电子表格 | `.xlsx`, `.xls`, `.csv` | `NATIVE` | `GRID` | 保留工作表名、合并区域与 A1 行列区间；`.xls` 需可选转换依赖 |
| 文本与网页 | `.md`, `.markdown`, `.txt`, `.html`, `.htm` | `NATIVE` | `NODE` | Markdown 支持 GFM 表格与 `$$` 公式块提取；HTML 基于 DOM 路径定位 |

---

## 系统架构与技术栈

ParseDock 采用前后端与解析引擎解耦的三层架构：**Java 业务服务**独占对外 API、鉴权与 MySQL 写权限；**Python 解析服务**专注于内网文档解析、工作流编排与只读回放，不直接访问业务数据库；**桌面 Web 工作台**仅与 Java 服务通信。

```mermaid
flowchart LR
    Web["桌面 Web 工作台<br/>React 19 · TypeScript · Tailwind 4"] -->|HTTP /v1 + Session/CSRF| Server["Java 业务服务<br/>Spring Boot 3.5 · MyBatis-Plus"]
    Client["上游系统 / 评测脚本"] -->|HTTP /v1| Server
    Server --> DB[("MySQL 8<br/>15 张核心业务表")]
    Server --> Store[("本地对象存储<br/>原件 · 资产 · 预览 · 快照")]
    Server -->|内网 /internal/v1 + Bearer Token| Agent["Python 解析服务<br/>FastAPI · LangGraph · Docling · RapidOCR"]
    Agent -.->|可选 · 策略授权| LLM["本地 / 外部 LLM<br/>仅传脱敏诊断"]
```

| 模块 | 目录 | 技术栈 | 职责 |
| --- | --- | --- | --- |
| 桌面前端 | `web/` | React 19、TypeScript 5.9、Vite 7、Tailwind CSS 4、Radix UI、Motion 15 | 桌面工作台、文档与任务管理、原文对照、追溯回放、接口调试、系统管理与评测 |
| 业务服务 | `server/` | Java 21、Spring Boot 3.5.7、Spring Security、MyBatis-Plus 3.5.14、Flyway、MySQL 8 | 认证与 RBAC、文件预检与存储、异步任务调度、事务发布、版本导出、下游交接、评测调度 |
| 解析智能体 | `agent/` | Python 3.11–3.13、FastAPI、LangGraph、LangChain、Docling、RapidOCR、PyPDFium2 | 多格式解析引擎、质量自评、异常局部重试、受控模型冲突决策、候选包与快照回放 |
| 契约与评测 | `contracts/`, `evaluation/` | OpenAPI 3.1、JSON Schema 2020-12、Python 校验与评测脚本 | 统一接口规范、IR Schema 校验、合成评测数据集与指标计算 |

---

## 项目结构

```text
ParseDock/
├── web/                        # React 桌面 Web 工作台
│   ├── src/
│   │   ├── api/                # 统一 HTTP 客户端（Cookie / CSRF / 错误映射）
│   │   ├── components/         # 通用组件与布局壳
│   │   ├── pages/              # 文档库、任务、追溯、接口集成、管理与评测页面
│   │   ├── workbench/          # 原文对照工作台（原文预览、内容块、资产、质量、导出）
│   │   └── types/              # 与 OpenAPI / IR 契约对齐的 TypeScript 类型
│   ├── package.json
│   └── vite.config.ts
├── server/                     # Java 业务服务（Spring Boot + Maven Wrapper）
│   ├── src/main/java/org/parsedock/
│   ├── src/main/resources/
│   │   ├── application.yml
│   │   └── db/migration/       # Flyway V1–V6 增量建表与迁移脚本
│   ├── src/test/               # JUnit 集成验收测试
│   ├── mvnw / mvnw.cmd
│   └── pom.xml
├── agent/                      # Python 解析智能体（FastAPI + LangGraph）
│   ├── app/                    # HTTP 服务入口、配置加载与 Bearer 鉴权
│   ├── workflow/               # LangGraph 状态机、重试策略、模型决策、快照与回放
│   ├── skills/                 # 多格式解析技能（PDF / OCR / Office / 表格 / 文本）
│   ├── tests/                  # 解析与工作流单元测试
│   ├── pyproject.toml
│   └── uv.lock
├── contracts/                  # 版本化接口与数据契约
│   ├── openapi.json            # OpenAPI 3.1 规范（42 个外部接口 + 内部接口）
│   ├── ir.schema.json          # IR 1.0 JSON Schema
│   ├── examples.json           # 联调样例
│   ├── index.html              # 离线可读接口手册
│   └── check.py                # 契约一致性校验脚本
├── evaluation/                 # 回归评测数据集、标注、脚本与指标定义
├── deploy/                     # 环境配置模板（.env.example）
└── docs/                       # UI/UX 规范、交互原型、数据库参考与归档文档
```

---

## 运行依赖

### 必要依赖

| 依赖 | 版本要求 | 用途 |
| --- | --- | --- |
| **JDK** | 21+ | 编译并运行 `server/` 业务服务（自带 Maven Wrapper，无需单独安装 Maven） |
| **Node.js & npm** | Node 20+（推荐 22/24） | 安装、构建并运行 `web/` 桌面工作台 |
| **Python & uv** | Python 3.11–3.13、`uv` | 管理 `agent/` 虚拟环境与锁定的解析依赖（`agent/uv.lock`） |
| **MySQL** | 8.0.16+（InnoDB，`utf8mb4`） | 存储用户、文档、任务、解析版本、步骤与评测记录；启动时由 Flyway 自动迁移 |
| **桌面浏览器** | 现代 Chromium / Firefox / Edge | 目标为桌面端分辨率（推荐 ≥ 1360×850），不支持移动端布局 |

### 可选依赖

| 依赖 | 适用场景 | 说明 |
| --- | --- | --- |
| **视觉模型权重缓存** | PDF / 图片解析 | 首次运行 Docling 时会自动从 HuggingFace 下载版面分析（`docling-layout-heron`，约 174 MB）与表格结构模型（`docling-models`，约 332 MB）至 `~/.cache/huggingface/hub/`；RapidOCR 中文 ONNX 模型（约 30 MB）随依赖内置。缓存完成后可配置 `HF_HUB_OFFLINE=1` 与 `TRANSFORMERS_OFFLINE=1` 离线运行 |
| **Microsoft Office（Windows）** | 旧版 `.doc` / `.xls` / `.ppt` 及高保真 PPTX 渲染 | Windows 下借助 `pywin32` 调用本机 Office COM 完成旧版二进制 Office 隔离转换与 PPTX 原版幻灯片/OLE 公式导出；无 Office 环境仍可正常解析 `.pdf`、`.docx`、`.xlsx`、`.pptx`（文本与内嵌图）、`.csv`、`.md`、`.html`、`.txt` 及图片 |
| **本地或外部 LLM** | 异常分支冲突决策 | 默认 `MODEL_MODE=OFF` 无需模型。启用 `LOCAL` 时需提供局域网/本机 OpenAI 兼容端点（如 Ollama / vLLM）；启用 `EXTERNAL` 时需配置 `ALLOW_EXTERNAL=true`、兼容 HTTPS 端点及 `MODEL_API_KEY` |

---

## 快速开始

以下命令均在**仓库根目录**执行。

### 1. 克隆仓库并创建数据库

```bash
git clone https://github.com/Vagrant-ad/ParseDock.git
cd ParseDock
```

在 MySQL 中创建业务库（如需运行服务端集成测试，建议同时创建独立测试库 `parsedock_test`）：

```sql
CREATE DATABASE IF NOT EXISTS parsedock
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;
```

### 2. 配置环境变量

复制配置模板并填写本地参数：

```powershell
# Windows PowerShell
Copy-Item deploy\.env.example deploy\.env
```

```bash
# Linux / macOS
cp deploy/.env.example deploy/.env
```

编辑 `deploy/.env`（该文件已被 `.gitignore` 忽略，请勿提交到版本库）：

```dotenv
# 基础服务与鉴权
SERVER_PORT=8080
AGENT_URL=http://127.0.0.1:8000
AGENT_TOKEN=replace-with-a-random-shared-token

# 数据库与本地对象目录
MYSQL_URL=jdbc:mysql://127.0.0.1:3306/parsedock
MYSQL_USER=your_mysql_user
MYSQL_PASSWORD=your_mysql_password
OBJECT_ROOT=./runtime/objects

# 首次启动初始化管理员账号（可选，创建后可关闭）
BOOTSTRAP_ADMIN_ENABLED=true
BOOTSTRAP_ADMIN_USERNAME=admin
BOOTSTRAP_ADMIN_PASSWORD=replace-with-strong-password

# 模型策略（默认关闭，仅在需要 LLM 异常冲突决策时开启）
MODEL_MODE=OFF
ALLOW_EXTERNAL=false
MODEL_VER=
MODEL_BASE_URL=
MODEL_API_KEY=

# 评测配置（可选；建议指向 agent 虚拟环境中的 python 可执行文件）
EVALUATION_ROOT=./evaluation
EVALUATION_PYTHON=python
EVALUATION_METRIC_VERSIONS=1
EVALUATION_SCRIPT_VERSIONS=1
EVALUATION_PARSER_VERSIONS=1
EVALUATION_ENABLED=true
```

> 关键环境变量说明：`AGENT_TOKEN` 用于 Java 与 Python 内网接口鉴权，两端必须保持一致；`AGENT_RUN_ROOT`（默认 `agent/runtime/runs`）用于保存解析运行态与快照，请保持 Python 服务单进程独占该目录。

### 3. 安装依赖

```powershell
# 1) Python 解析服务依赖
uv sync --directory agent --frozen

# 2) 桌面前端依赖
npm --prefix web ci

# 3) 验证 Java 项目与 Maven Wrapper（首次运行会自动下载 Maven 与依赖）
.\server\mvnw.cmd -f server/pom.xml -DskipTests compile
```

> Linux / macOS 将 `.\server\mvnw.cmd` 替换为 `./server/mvnw`。

### 4. 按顺序启动服务

打开三个终端窗口，依次加载 `deploy/.env` 并启动 **Python 解析服务（8000）→ Java 业务服务（8080）→ 桌面 Web 前端（5173）**。

#### 终端 1：启动 Python 解析服务

Windows PowerShell：

```powershell
Get-Content deploy\.env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim(), 'Process')
  }
}
# 若本地已缓存 Docling 模型权重，可取消下面两行注释实现完全离线启动：
# $env:HF_HUB_OFFLINE = '1'
# $env:TRANSFORMERS_OFFLINE = '1'
uv run --directory agent --frozen uvicorn app.main:create_production_app --factory --host 127.0.0.1 --port 8000
```

Linux / macOS：

```bash
set -a && source deploy/.env && set +a
uv run --directory agent --frozen uvicorn app.main:create_production_app --factory --host 127.0.0.1 --port 8000
```

#### 终端 2：启动 Java 业务服务

Windows PowerShell：

```powershell
Get-Content deploy\.env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim(), 'Process')
  }
}
.\server\mvnw.cmd -f server/pom.xml spring-boot:run
```

Linux / macOS：

```bash
set -a && source deploy/.env && set +a
./server/mvnw -f server/pom.xml spring-boot:run
```

启动后访问 `http://127.0.0.1:8080/v1/health`，返回 `{"ready":true,...}` 表示数据库、对象存储与 Python 解析服务均已就绪。

#### 终端 3：启动桌面 Web 前端

```bash
npm --prefix web run dev
```

Vite 默认监听 `http://127.0.0.1:5173`，并自动将 `/v1` 请求代理至 `http://127.0.0.1:8080`。

---

## 基本使用流程

### 桌面工作台操作

1. **注册或登录**：打开 `http://127.0.0.1:5173`，注册普通用户或使用初始化的管理员账号登录。
2. **上传并新建解析**：进入「新建解析」，拖入文档触发格式与路线预检；确认解析路线（`AUTO` / `TEXT` / `OCR` / `MIXED` / `NATIVE`）后提交任务。
3. **跟踪进度与取消**：在任务进度页实时查看解析阶段与完成度，支持随时取消排队中或运行中的任务，或在「解析任务」列表中查看历史运行。
4. **原文对照与结果复核**：进入工作台后，左侧浏览原文档并高亮来源定位框，右侧按内容块、外置资产（图片/表格/公式）与质量疑点核查；支持版本切换、单栏最大化、专注模式，以及完整 ZIP 或单项（IR / 正文 Markdown / 资产 / 质量报告 / 步骤 / 清单）导出。
5. **运行追溯与回放恢复**：在「运行追溯」页输入或选择请求编号，查看各阶段步骤变更，执行单步只读回放对比，或基于历史版本/步骤快照生成新版本。
6. **接口集成与专项交接**：在「接口集成」页查看注册清单（`/v1/manifest`），自动填入已解析文档样本测试表格/图表交接接口，并复制 HTTP / cURL / Python 调用代码。
7. **系统运维与评测（管理员）**：管理员可在「用户管理」「运行配置」「回归评测」中启停账号、切换模型运行策略、锁定评测方案并对比多版本解析器指标。

### HTTP API 调用示例

所有写操作基于 Session Cookie 与 CSRF Token，创建解析任务需携带 `Idempotency-Key` 作为 `request_no`：

```http
# 1. 获取 CSRF Token（建立会话）
GET /v1/csrf HTTP/1.1

# 2. 登录（登录后需重新 GET /v1/csrf 刷新令牌）
POST /v1/login HTTP/1.1
Content-Type: application/json
X-CSRF-TOKEN: <token>

{"username":"your_username","password":"your_password"}

# 3. 一步上传并提交异步解析任务
POST /v1/parse HTTP/1.1
Idempotency-Key: REQ-DEMO-0001
X-CSRF-TOKEN: <token>
Content-Type: multipart/form-data

# 表单字段：file=@sample.pdf, schema_ver=1.0, config={"route":"AUTO"}

# 4. 轮询运行状态直至 DONE / WARNED，再拉取指定版本 IR
GET /v1/runs/REQ-DEMO-0001 HTTP/1.1
GET /v1/runs/REQ-DEMO-0001/revisions/1 HTTP/1.1
```

完整 42 个对外接口及请求/响应结构请参阅 [OpenAPI 规范](contracts/openapi.json) 或在浏览器中直接打开 [离线接口手册](contracts/index.html)。

---

## 测试方法

### 契约与 IR 校验

```bash
uv run --directory agent --frozen python ../contracts/check.py
uv run --directory agent --frozen python ../evaluation/scripts/validate_ir.py
uv run --directory agent --frozen python ../evaluation/scripts/evaluate.py --self-test
```

### 前端测试与生产构建

```bash
npm --prefix web test
npm --prefix web exec -- tsc -p web/tsconfig.json --noEmit
npm --prefix web run build
```

### Python 智能体单元测试

```bash
# 运行全部离线单元测试（模型决策测试使用离线替身，无需外部密钥）
uv run --directory agent --frozen python -m pytest -q

# 按模块运行（工作流与重试 / 快照与回放 / 解析技能）
uv run --directory agent --frozen python -m pytest -q tests/test_workflow.py tests/test_retry.py
uv run --directory agent --frozen python -m pytest -q tests/test_snapshots.py tests/test_replay.py
uv run --directory agent --frozen python -m pytest -q tests/test_document_skills.py
```

### Java 业务服务集成测试

集成测试使用真实 MySQL，**请使用独立测试库 `parsedock_test`**，避免影响开发库数据：

```sql
CREATE DATABASE IF NOT EXISTS parsedock_test
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;
```

Windows PowerShell：

```powershell
$env:TEST_MYSQL_URL = 'jdbc:mysql://127.0.0.1:3306/parsedock_test?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC'
$env:TEST_MYSQL_USER = 'your_mysql_user'
$env:TEST_MYSQL_PASSWORD = 'your_mysql_password'
$env:PARSEDOCK_PYTHON = "$PWD\agent\.venv\Scripts\python.exe"
.\server\mvnw.cmd -f server/pom.xml test
```

Linux / macOS：

```bash
TEST_MYSQL_URL="jdbc:mysql://127.0.0.1:3306/parsedock_test?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC" \
TEST_MYSQL_USER="your_mysql_user" \
TEST_MYSQL_PASSWORD="your_mysql_password" \
PARSEDOCK_PYTHON="$PWD/agent/.venv/bin/python" \
./server/mvnw -f server/pom.xml test
```

---

## 相关文档

| 文档 | 说明 |
| --- | --- |
| [OpenAPI 3.1 规范](contracts/openapi.json) | 全部对外 `/v1` 与内部接口定义 |
| [离线接口手册](contracts/index.html) | 浏览器直接打开的交互式接口文档 |
| [IR 1.0 Schema](contracts/ir.schema.json) | 标准中间表示结构、锚点、资产与质量字段约束 |
| [联调样例](contracts/examples.json) | 请求、IR、交接与定位脱敏示例数据 |
| [前端 UI/UX 规范](docs/frontend-uiux-spec.md) | 桌面工作台视觉 Token、布局比例与交互约定 |
| [桌面交互原型](docs/prototypes/prototype.html) | 独立可打开的桌面工作台交互原型 |
| [数据库设计参考](docs/references/database-reference.pdf) | 核心表结构与字段约束说明 |
| [评测体系与指标口径](evaluation/metrics.md) | 准确率、CER、阅读顺序、标题树与资产回链等指标定义 |
| [评测交付与复现说明](evaluation/README.md) | 评测数据集、标注模板与命令行评测说明 |
| [服务端验收测试说明](server/src/test/README.md) | JUnit 验收测试结构与环境变量参考 |
| [原版 README 归档](docs/archive/README-original.md) | 完整保留的原始项目开发手册备份 |
