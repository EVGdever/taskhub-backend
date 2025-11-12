// app.js
// TaskHub backend (file-based JSON DB). Endpoints under /api/*
// Swagger UI at /api/docs

const express = require("express");
const cors = require("cors");
const { randomUUID } = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const swaggerUi = require("swagger-ui-express");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || "/data/taskhub.json";

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// ---------------- File DB helpers ----------------
async function ensureDirFor(filePath) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
}

async function initDB() {
    await ensureDirFor(DATA_FILE);
    try {
        await fsp.access(DATA_FILE, fs.constants.F_OK);
    } catch {
        const seed = {
            users: [{ id: "u1", name: "Demo User", email: "demo@taskhub.dev", password: "demo" }],
            tokens: [], // [{ token, userId }]
            boards: [{ id: "b1", title: "Demo Board", createdAt: Date.now(), ownerId: "u1" }],
            columns: [
                { id: "c1", boardId: "b1", title: "To Do", order: 0 },
                { id: "c2", boardId: "b1", title: "In Progress", order: 1 },
                { id: "c3", boardId: "b1", title: "Done", order: 2 },
            ],
            tasks: [
                {
                    id: "t1",
                    columnId: "c1",
                    title: "Set up project",
                    description: "Initialize repo and install deps",
                    priority: "medium",
                    deadline: null,
                    createdAt: Date.now(),
                },
                {
                    id: "t2",
                    columnId: "c2",
                    title: "Build auth form",
                    description: "Email/password + validation",
                    priority: "high",
                    deadline: null,
                    createdAt: Date.now(),
                },
            ],
        };
        await fsp.writeFile(DATA_FILE, JSON.stringify(seed, null, 2), "utf8");
    }
}

// сериализация записей чтобы не было гонок
let writeQueue = Promise.resolve();
function readDBSync() {
    // быстрое чтение актуального состояния
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    return JSON.parse(raw);
}
async function readDB() {
    const raw = await fsp.readFile(DATA_FILE, "utf8");
    return JSON.parse(raw);
}
function writeDB(db) {
    writeQueue = writeQueue.then(async () => {
        await fsp.writeFile(DATA_FILE, JSON.stringify(db, null, 2), "utf8");
    });
    return writeQueue;
}

// --------------- Helpers / Middleware ---------------
async function authRequired(req, res, next) {
    const auth = req.header("authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    const db = readDBSync();
    const tk = db.tokens.find((t) => t.token === token);
    if (!tk) return res.status(401).json({ error: "Unauthorized" });
    const user = db.users.find((u) => u.id === tk.userId);
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    req.user = user;
    next();
}

function paginate(array, page = 1, limit = 50) {
    const p = Math.max(1, Number(page) || 1);
    const l = Math.min(100, Math.max(1, Number(limit) || 50));
    const start = (p - 1) * l;
    const end = start + l;
    return { page: p, limit: l, total: array.length, items: array.slice(start, end) };
}

// --------------- OpenAPI (Swagger) ----------------
const openapi = {
    openapi: "3.0.3",
    info: {
        title: "TaskHub API (study)",
        version: "1.1.0",
        description:
            "Учебный backend для TaskHub. Хранение — в JSON-файле. Авторизация — Bearer token.\n\nSeed-пользователь: `demo@taskhub.dev` / `demo`",
    },
    servers: [{ url: "/api", description: "Base API path" }],
    components: {
        securitySchemes: {
            bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
        schemas: {
            User: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, email: { type: "string", format: "email" } } },
            AuthLoginBody: { type: "object", required: ["email", "password"], properties: { email: { type: "string" }, password: { type: "string" } } },
            AuthRegisterBody: {
                type: "object",
                required: ["email", "password"],
                properties: { name: { type: "string" }, email: { type: "string" }, password: { type: "string" } },
            },
            AuthResponse: { type: "object", properties: { token: { type: "string" }, user: { $ref: "#/components/schemas/User" } } },
            Board: {
                type: "object",
                properties: { id: { type: "string" }, title: { type: "string" }, createdAt: { type: "integer" }, ownerId: { type: "string" } },
            },
            Column: { type: "object", properties: { id: { type: "string" }, boardId: { type: "string" }, title: { type: "string" }, order: { type: "integer" } } },
            Task: {
                type: "object",
                properties: {
                    id: { type: "string" },
                    columnId: { type: "string" },
                    title: { type: "string" },
                    description: { type: "string" },
                    priority: { type: "string", enum: ["low", "medium", "high"] },
                    deadline: { type: ["string", "null"], format: "date-time" },
                    createdAt: { type: "integer" },
                },
            },
            PaginatedBoards: {
                type: "object",
                properties: { page: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, items: { type: "array", items: { $ref: "#/components/schemas/Board" } } },
            },
            PaginatedTasks: {
                type: "object",
                properties: { page: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, items: { type: "array", items: { $ref: "#/components/schemas/Task" } } },
            },
        },
    },
    security: [{ bearerAuth: [] }],
    paths: {
        "/health": { get: { tags: ["System"], summary: "Health", security: [], responses: { 200: { description: "OK" } } } },
        "/auth/register": {
            post: {
                tags: ["Auth"],
                summary: "Register",
                security: [],
                requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/AuthRegisterBody" } } } },
                responses: { 200: { description: "OK", content: { "application/json": { schema: { $ref: "#/components/schemas/AuthResponse" } } } }, 409: { description: "Email exists" } },
            },
        },
        "/auth/login": {
            post: {
                tags: ["Auth"],
                summary: "Login",
                security: [],
                requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/AuthLoginBody" } } } },
                responses: { 200: { description: "OK", content: { "application/json": { schema: { $ref: "#/components/schemas/AuthResponse" } } } }, 401: { description: "Invalid credentials" } },
            },
        },
        "/auth/me": { get: { tags: ["Auth"], summary: "Current user", responses: { 200: { description: "OK" }, 401: { description: "Unauthorized" } } } },
        "/auth/logout": { post: { tags: ["Auth"], summary: "Logout", responses: { 200: { description: "OK" }, 401: { description: "Unauthorized" } } } },
        "/boards": {
            get: {
                tags: ["Boards"],
                summary: "List my boards",
                parameters: [
                    { in: "query", name: "page", schema: { type: "integer" } },
                    { in: "query", name: "limit", schema: { type: "integer" } },
                ],
                responses: { 200: { description: "OK", content: { "application/json": { schema: { $ref: "#/components/schemas/PaginatedBoards" } } } }, 401: { description: "Unauthorized" } },
            },
            post: {
                tags: ["Boards"],
                summary: "Create board",
                requestBody: {
                    required: true,
                    content: { "application/json": { schema: { type: "object", required: ["title"], properties: { title: { type: "string" } } } } },
                },
                responses: { 201: { description: "Created" }, 401: { description: "Unauthorized" } },
            },
        },
        "/boards/{boardId}": {
            get: {
                tags: ["Boards"],
                summary: "Get board (with columns & tasks)",
                parameters: [{ in: "path", name: "boardId", required: true, schema: { type: "string" } }],
                responses: { 200: { description: "OK" }, 401: { description: "Unauthorized" }, 404: { description: "Not found" } },
            },
            put: { tags: ["Boards"], summary: "Update board", parameters: [{ in: "path", name: "boardId", required: true, schema: { type: "string" } }], responses: { 200: { description: "OK" }, 404: { description: "Not found" } } },
            delete: { tags: ["Boards"], summary: "Delete board", parameters: [{ in: "path", name: "boardId", required: true, schema: { type: "string" } }], responses: { 200: { description: "OK" }, 404: { description: "Not found" } } },
        },
        "/boards/{boardId}/columns": {
            get: { tags: ["Columns"], summary: "List columns", parameters: [{ in: "path", name: "boardId", required: true, schema: { type: "string" } }], responses: { 200: { description: "OK" }, 404: { description: "Not found" } } },
            post: {
                tags: ["Columns"],
                summary: "Create column",
                parameters: [{ in: "path", name: "boardId", required: true, schema: { type: "string" } }],
                requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["title"], properties: { title: { type: "string" } } } } } },
                responses: { 201: { description: "Created" }, 404: { description: "Not found" } },
            },
        },
        "/columns/{columnId}": {
            put: {
                tags: ["Columns"],
                summary: "Update column",
                parameters: [{ in: "path", name: "columnId", required: true, schema: { type: "string" } }],
                requestBody: { content: { "application/json": { schema: { type: "object", properties: { title: { type: "string" }, order: { type: "integer" } } } } } },
                responses: { 200: { description: "OK" }, 404: { description: "Not found" } },
            },
            delete: { tags: ["Columns"], summary: "Delete column", parameters: [{ in: "path", name: "columnId", required: true, schema: { type: "string" } }], responses: { 200: { description: "OK" }, 404: { description: "Not found" } } },
        },
        "/tasks": {
            get: {
                tags: ["Tasks"],
                summary: "List tasks with filters",
                parameters: [
                    { in: "query", name: "columnId", schema: { type: "string" } },
                    { in: "query", name: "boardId", schema: { type: "string" } },
                    { in: "query", name: "q", schema: { type: "string" } },
                    { in: "query", name: "priority", schema: { type: "string" } },
                    { in: "query", name: "deadlineFrom", schema: { type: "string", format: "date-time" } },
                    { in: "query", name: "deadlineTo", schema: { type: "string", format: "date-time" } },
                    { in: "query", name: "page", schema: { type: "integer" } },
                    { in: "query", name: "limit", schema: { type: "integer" } },
                ],
                responses: { 200: { description: "OK" } },
            },
        },
        "/columns/{columnId}/tasks": {
            post: {
                tags: ["Tasks"],
                summary: "Create task",
                parameters: [{ in: "path", name: "columnId", required: true, schema: { type: "string" } }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["title"],
                                properties: {
                                    title: { type: "string" },
                                    description: { type: "string" },
                                    priority: { type: "string", enum: ["low", "medium", "high"], default: "medium" },
                                    deadline: { type: ["string", "null"], format: "date-time" },
                                },
                            },
                        },
                    },
                },
                responses: { 201: { description: "Created" }, 404: { description: "Not found" } },
            },
        },
        "/tasks/{taskId}": {
            put: {
                tags: ["Tasks"],
                summary: "Update task",
                parameters: [{ in: "path", name: "taskId", required: true, schema: { type: "string" } }],
                requestBody: {
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                properties: {
                                    title: { type: "string" },
                                    description: { type: "string" },
                                    priority: { type: "string", enum: ["low", "medium", "high"] },
                                    deadline: { type: ["string", "null"], format: "date-time" },
                                },
                            },
                        },
                    },
                },
                responses: { 200: { description: "OK" }, 404: { description: "Not found" } },
            },
            delete: { tags: ["Tasks"], summary: "Delete task", parameters: [{ in: "path", name: "taskId", required: true, schema: { type: "string" } }], responses: { 200: { description: "OK" }, 404: { description: "Not found" } } },
        },
        "/tasks/{taskId}/move": {
            post: {
                tags: ["Tasks"],
                summary: "Move task to another column (same board)",
                parameters: [{ in: "path", name: "taskId", required: true, schema: { type: "string" } }],
                requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["toColumnId"], properties: { toColumnId: { type: "string" } } } } } },
                responses: { 200: { description: "OK" }, 400: { description: "Bad request" }, 404: { description: "Not found" } },
            },
        },
    },
};

app.get("/api/openapi.json", (req, res) => res.json(openapi));
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openapi, { explorer: true }));

// --------------- Health ----------------
app.get("/api/health", (req, res) => res.json({ ok: true, time: new Date().toISOString(), dataFile: DATA_FILE }));

// --------------- Auth -------------------
app.post("/api/auth/register", async (req, res) => {
    const { name, email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: "email and password required" });
    const db = await readDB();
    if (db.users.some((u) => u.email === email)) return res.status(409).json({ error: "email already exists" });
    const user = { id: randomUUID(), name: name || email.split("@")[0], email, password };
    db.users.push(user);
    const token = randomUUID();
    db.tokens.push({ token, userId: user.id });
    await writeDB(db);
    res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
});

app.post("/api/auth/login", async (req, res) => {
    const { email, password } = req.body || {};
    const db = await readDB();
    const user = db.users.find((u) => u.email === email && u.password === password);
    if (!user) return res.status(401).json({ error: "invalid credentials" });
    const token = randomUUID();
    db.tokens.push({ token, userId: user.id });
    await writeDB(db);
    res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
});

app.get("/api/auth/me", authRequired, async (req, res) => {
    const { id, name, email } = req.user;
    res.json({ id, name, email });
});

app.post("/api/auth/logout", authRequired, async (req, res) => {
    const auth = req.header("authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    const db = await readDB();
    if (token) db.tokens = db.tokens.filter((t) => t.token !== token);
    await writeDB(db);
    res.json({ ok: true });
});

// --------------- Boards -----------------
app.get("/api/boards", authRequired, async (req, res) => {
    const { page, limit } = req.query;
    const db = await readDB();
    const list = db.boards.filter((b) => b.ownerId === req.user.id);
    res.json(paginate(list, page, limit));
});

app.post("/api/boards", authRequired, async (req, res) => {
    const { title } = req.body || {};
    if (!title) return res.status(400).json({ error: "title required" });
    const db = await readDB();
    const board = { id: randomUUID(), title, createdAt: Date.now(), ownerId: req.user.id };
    db.boards.push(board);
    const defaults = ["To Do", "In Progress", "Done"].map((t, idx) => ({
        id: randomUUID(),
        boardId: board.id,
        title: t,
        order: idx,
    }));
    db.columns.push(...defaults);
    await writeDB(db);
    res.status(201).json({ board, columns: defaults });
});

app.get("/api/boards/:boardId", authRequired, async (req, res) => {
    const db = await readDB();
    const board = db.boards.find((b) => b.id === req.params.boardId && b.ownerId === req.user.id);
    if (!board) return res.status(404).json({ error: "board not found" });
    const columns = db.columns.filter((c) => c.boardId === board.id).sort((a, b) => a.order - b.order);
    const colIds = new Set(columns.map((c) => c.id));
    const tasks = db.tasks.filter((t) => colIds.has(t.columnId));
    res.json({ board, columns, tasks });
});

app.put("/api/boards/:boardId", authRequired, async (req, res) => {
    const { title } = req.body || {};
    const db = await readDB();
    const board = db.boards.find((b) => b.id === req.params.boardId && b.ownerId === req.user.id);
    if (!board) return res.status(404).json({ error: "board not found" });
    if (typeof title === "string") board.title = title;
    await writeDB(db);
    res.json(board);
});

app.delete("/api/boards/:boardId", authRequired, async (req, res) => {
    const db = await readDB();
    const idx = db.boards.findIndex((b) => b.id === req.params.boardId && b.ownerId === req.user.id);
    if (idx === -1) return res.status(404).json({ error: "board not found" });
    const boardId = db.boards[idx].id;
    db.boards.splice(idx, 1);
    const colIds = db.columns.filter((c) => c.boardId === boardId).map((c) => c.id);
    db.columns = db.columns.filter((c) => c.boardId !== boardId);
    db.tasks = db.tasks.filter((t) => !colIds.includes(t.columnId));
    await writeDB(db);
    res.json({ ok: true });
});

// --------------- Columns ----------------
app.get("/api/boards/:boardId/columns", authRequired, async (req, res) => {
    const db = await readDB();
    const board = db.boards.find((b) => b.id === req.params.boardId && b.ownerId === req.user.id);
    if (!board) return res.status(404).json({ error: "board not found" });
    const columns = db.columns.filter((c) => c.boardId === board.id).sort((a, b) => a.order - b.order);
    res.json(columns);
});

app.post("/api/boards/:boardId/columns", authRequired, async (req, res) => {
    const { title } = req.body || {};
    const db = await readDB();
    const board = db.boards.find((b) => b.id === req.params.boardId && b.ownerId === req.user.id);
    if (!board) return res.status(404).json({ error: "board not found" });
    if (!title) return res.status(400).json({ error: "title required" });
    const order = Math.max(-1, ...db.columns.filter((c) => c.boardId === board.id).map((c) => c.order)) + 1;
    const column = { id: randomUUID(), boardId: board.id, title, order };
    db.columns.push(column);
    await writeDB(db);
    res.status(201).json(column);
});

app.put("/api/columns/:columnId", authRequired, async (req, res) => {
    const { title, order } = req.body || {};
    const db = await readDB();
    const column = db.columns.find((c) => c.id === req.params.columnId);
    if (!column) return res.status(404).json({ error: "column not found" });
    const board = db.boards.find((b) => b.id === column.boardId);
    if (board.ownerId !== req.user.id) return res.status(403).json({ error: "forbidden" });
    if (typeof title === "string") column.title = title;
    if (Number.isFinite(order)) column.order = Number(order);
    await writeDB(db);
    res.json(column);
});

app.delete("/api/columns/:columnId", authRequired, async (req, res) => {
    const db = await readDB();
    const idx = db.columns.findIndex((c) => c.id === req.params.columnId);
    if (idx === -1) return res.status(404).json({ error: "column not found" });
    const column = db.columns[idx];
    const board = db.boards.find((b) => b.id === column.boardId);
    if (board.ownerId !== req.user.id) return res.status(403).json({ error: "forbidden" });
    db.columns.splice(idx, 1);
    db.tasks = db.tasks.filter((t) => t.columnId !== column.id);
    await writeDB(db);
    res.json({ ok: true });
});

// --------------- Tasks ------------------
app.get("/api/tasks", authRequired, async (req, res) => {
    const { columnId, boardId, q, priority, deadlineFrom, deadlineTo, page, limit } = req.query;
    const db = await readDB();
    let scope = db.tasks.slice();

    if (columnId) {
        scope = scope.filter((t) => t.columnId === String(columnId));
    } else if (boardId) {
        const cols = db.columns.filter((c) => c.boardId === String(boardId)).map((c) => c.id);
        scope = scope.filter((t) => cols.includes(t.columnId));
    }

    if (q) {
        const s = String(q).toLowerCase();
        scope = scope.filter((t) => t.title.toLowerCase().includes(s) || (t.description || "").toLowerCase().includes(s));
    }

    if (priority) {
        const pset = new Set(String(priority).split(",").map((x) => x.trim()));
        scope = scope.filter((t) => pset.has(t.priority));
    }

    if (deadlineFrom) {
        const from = Date.parse(deadlineFrom);
        if (!Number.isNaN(from)) scope = scope.filter((t) => t.deadline && Date.parse(t.deadline) >= from);
    }
    if (deadlineTo) {
        const to = Date.parse(deadlineTo);
        if (!Number.isNaN(to)) scope = scope.filter((t) => t.deadline && Date.parse(t.deadline) <= to);
    }

    res.json(paginate(scope, page, limit));
});

app.post("/api/columns/:columnId/tasks", authRequired, async (req, res) => {
    const { title, description, priority = "medium", deadline = null } = req.body || {};
    if (!title) return res.status(400).json({ error: "title required" });
    const db = await readDB();
    const column = db.columns.find((c) => c.id === req.params.columnId);
    if (!column) return res.status(404).json({ error: "column not found" });
    const board = db.boards.find((b) => b.id === column.boardId);
    if (board.ownerId !== req.user.id) return res.status(403).json({ error: "forbidden" });

    const task = { id: randomUUID(), columnId: column.id, title, description: description || "", priority, deadline, createdAt: Date.now() };
    db.tasks.push(task);
    await writeDB(db);
    res.status(201).json(task);
});

app.put("/api/tasks/:taskId", authRequired, async (req, res) => {
    const { title, description, priority, deadline } = req.body || {};
    const db = await readDB();
    const task = db.tasks.find((t) => t.id === req.params.taskId);
    if (!task) return res.status(404).json({ error: "task not found" });
    const column = db.columns.find((c) => c.id === task.columnId);
    const board = db.boards.find((b) => b.id === column.boardId);
    if (board.ownerId !== req.user.id) return res.status(403).json({ error: "forbidden" });

    if (typeof title === "string") task.title = title;
    if (typeof description === "string") task.description = description;
    if (typeof priority === "string") task.priority = priority;
    if (deadline === null || typeof deadline === "string") task.deadline = deadline;
    await writeDB(db);
    res.json(task);
});

app.delete("/api/tasks/:taskId", authRequired, async (req, res) => {
    const db = await readDB();
    const idx = db.tasks.findIndex((t) => t.id === req.params.taskId);
    if (idx === -1) return res.status(404).json({ error: "task not found" });
    const task = db.tasks[idx];
    const column = db.columns.find((c) => c.id === task.columnId);
    const board = db.boards.find((b) => b.id === column.boardId);
    if (board.ownerId !== req.user.id) return res.status(403).json({ error: "forbidden" });
    db.tasks.splice(idx, 1);
    await writeDB(db);
    res.json({ ok: true });
});

app.post("/api/tasks/:taskId/move", authRequired, async (req, res) => {
    const { toColumnId } = req.body || {};
    if (!toColumnId) return res.status(400).json({ error: "toColumnId required" });
    const db = await readDB();
    const task = db.tasks.find((t) => t.id === req.params.taskId);
    if (!task) return res.status(404).json({ error: "task not found" });
    const fromColumn = db.columns.find((c) => c.id === task.columnId);
    const toColumn = db.columns.find((c) => c.id === toColumnId);
    if (!toColumn) return res.status(400).json({ error: "toColumnId invalid" });
    const fromBoard = db.boards.find((b) => b.id === fromColumn.boardId);
    const toBoard = db.boards.find((b) => b.id === toColumn.boardId);
    if (fromBoard.ownerId !== req.user.id || toBoard.ownerId !== req.user.id) return res.status(403).json({ error: "forbidden" });
    if (fromColumn.boardId !== toColumn.boardId) return res.status(400).json({ error: "cannot move across different boards in this simple API" });

    task.columnId = toColumnId;
    await writeDB(db);
    res.json(task);
});

// --------------- Start -------------------
initDB().then(() => {
    app.listen(PORT, "0.0.0.0", () => {
        console.log(`TaskHub API running on http://localhost:${PORT}/api/docs  (api: /api)`);
        console.log(`DB file: ${DATA_FILE}`);
    });
});
