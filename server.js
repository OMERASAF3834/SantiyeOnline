
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

const rooms = new Map();

app.use(express.json());

// Ana sayfa: Oyunu yayınla
app.use(express.static(__dirname));

app.get("/health", (req, res) => {
    res.send("SantiyeOnline sunucusu çalışıyor!");
});

// Oda listesini getir
app.get("/api/rooms", (req, res) => {
    const list = [];

    for (const room of rooms.values()) {
        if (room.info && room.info.open) {
            list.push(room.info);
        }
    }

    res.json({ rooms: list });
});

// Yeni oda oluştur
app.post("/api/rooms", (req, res) => {
    let code;

    do {
        code = crypto.randomBytes(3).toString("hex").toUpperCase();
    } while (rooms.has(code));

    const room = {
        code,
        key: crypto.randomBytes(20).toString("hex"),
        clients: new Map(),
        nextId: 1,
        info: null,
        host: null
    };

    rooms.set(code, room);

    res.json({
        code: room.code,
        key: room.key
    });
});

// WebSocket bağlantıları
server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://localhost");
    const match = url.pathname.match(/^\/api\/room\/([A-Z0-9]+)$/);

    if (!match) {
        socket.destroy();
        return;
    }

    const room = rooms.get(match[1]);

    if (!room) {
        socket.destroy();
        return;
    }

    const key = url.searchParams.get("key");
    const host = key === room.key;

    if (!host && room.clients.size >= 8) {
        socket.destroy();
        return;
    }

    if (host && room.host) {
        socket.destroy();
        return;
    }

    wss.handleUpgrade(req, socket, head, ws => {
        const id = host ? 0 : room.nextId++;

        if (host) {
            room.host = ws;
        }

        room.clients.set(id, ws);

        ws.send(JSON.stringify({
            t: "hi",
            id
        }));

        if (!host && room.host) {
            room.host.send(JSON.stringify({
                t: "join",
                id
            }));
        }

        ws.on("message", data => {
            const message = data.toString();

            if (message === ".") return;

            let msg;

            try {
                msg = JSON.parse(message);
            } catch {
                return;
            }

            if (msg.t === "info" && host) {
                room.info = {
                    ...msg.d,
                    code: room.code
                };
            }

            if (msg.t === "rel" || msg.t === "sig") {
                const target = room.clients.get(msg.to);

                if (target && target.readyState === WebSocket.OPEN) {
                    target.send(JSON.stringify({
                        ...msg,
                        from: id
                    }));
                }
            }

            if (msg.t === "kick" && host) {
                const target = room.clients.get(msg.id);

                if (target) {
                    target.close();
                    room.clients.delete(msg.id);
                }
            }
        });

        ws.on("close", () => {
            room.clients.delete(id);

            if (host) {
                for (const client of room.clients.values()) {
                    client.close();
                }

                rooms.delete(room.code);
            } else if (
                room.host &&
                room.host.readyState === WebSocket.OPEN
            ) {
                room.host.send(JSON.stringify({
                    t: "left",
                    id
                }));
            }
        });
    });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
    console.log("SantiyeOnline hazır! Port:", PORT);
});
